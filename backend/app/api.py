import hashlib
import io
import json
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4
from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from argon2.exceptions import VerificationError
from sqlalchemy import delete, select
from . import schemas as S
from .config import settings
from .db import get_db
from .errors import DomainError
from .models import Application, Audit, Consent, Document, Job, Policy, Proposal, Report, Session, Transaction, User, now
from .security import COOKIE, DUMMY_HASH, csrf_for, current_user, digest, hasher, issue_session, owner_application, public_user
from .services import application_view, audit, change, confirmed_data, get_report, invalidate, mutable, remember, replay, report_view, require_consent, store_report, transactions
from .documents import save_file, storage_path, validate_upload
from .finance import amortize, cashflow, optimize_loan_envelope, project, reconcile, simulate_daily_sweep_repayment
from .providers import availability, intake_proposal, propose_document_rows, run_model_task
from .policies import active_policy, match_lenders, next_steps, retrieve, screen, with_readiness_floor
from .guidance import explain
from . import platform_rules

router = APIRouter(prefix="/api/real/v1")


@router.post("/assistant/chat")
def assistant_chat(body: S.AssistantChatRequest, user=Depends(current_user)):
    # Only the current message is sent; no account, application or transaction data is loaded.
    from .nemotron import answer
    return {"reply": answer(body.message, body.locale), "locale": body.locale,
            "model": settings.nemotron_model, "source": "nemotron"}


@router.post("/assistant/transcribe")
async def assistant_transcribe(file: UploadFile=File(...), language: str=Form("auto"),
                               accepted_local_processing: bool=Form(False), user=Depends(current_user)):
    if not accepted_local_processing:
        raise DomainError("VOICE_CONSENT_REQUIRED", "Confirm local audio transcription before recording.", 403)
    if language not in {"auto", "en", "hi"}:
        raise DomainError("INVALID_LANGUAGE", "Choose English or Hindi.")
    raw = await file.read(settings.upload_max_bytes + 1)
    await file.close()
    if not raw or len(raw) > settings.upload_max_bytes:
        raise DomainError("AUDIO_SIZE", "Use a recording smaller than 10 MiB.", 413)
    extension = Path(file.filename or "").suffix.lower()
    signatures = {".wav": raw.startswith(b"RIFF") and raw[8:12] == b"WAVE",
                  ".webm": raw.startswith(b"\x1aE\xdf\xa3"), ".ogg": raw.startswith(b"OggS"),
                  ".mp4": len(raw) >= 12 and raw[4:8] == b"ftyp",
                  ".mp3": raw.startswith(b"ID3") or raw[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}}
    if not signatures.get(extension):
        raise DomainError("AUDIO_FORMAT", "Use WAV, WebM, OGG or MP3 with matching file content.")
    key, _ = save_file(raw, extension)
    try:
        result = await run_in_threadpool(run_model_task, "whisper", {
            "path": str(storage_path(key)), "language": None if language == "auto" else language})
    finally:
        storage_path(key).unlink(missing_ok=True)
    return {"transcript": result["transcript"], "language": result["language"], "audio_retained": False}


@router.post("/assistant/speech")
def assistant_speech(body: S.SpeechRequest, user=Depends(current_user)):
    key = str(uuid4()) + ".wav"
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    path = storage_path(key)
    try:
        run_model_task("tts", {"text": body.text, "locale": body.locale, "output": str(path)})
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return FileResponse(path, media_type="audio/wav", filename="saathi-reply.wav",
                        headers={"X-AI-Generated": "true", "Cache-Control": "no-store"},
                        background=BackgroundTask(path.unlink, missing_ok=True))


@router.post("/applications/{app_id}/cashflow-explanation")
def cashflow_explanation(app_id: str, body: S.CashflowExplanation, user=Depends(current_user), db=Depends(get_db)):
    from .nemotron import explain_cashflow
    app = owner_application(db, user, app_id)
    require_consent(db, app, "AI_ASSISTANCE", "TRANSACTION_ANALYSIS")
    rows = confirmed_data(db, app)
    if app.version != body.expected_version:
        raise DomainError("STALE_VERSION", "Data changed. Refresh before requesting an explanation.", 409)
    if not app.intake:
        raise DomainError("INTAKE_REQUIRED", "Confirm loan assumptions first.", 409)
    old = db.scalars(select(Report).where(Report.application_id == app.id,
        Report.kind == "ai_cashflow", Report.data_version == app.data_version).order_by(Report.created_at.desc())).all()
    for report in old:
        if report.result.get("locale") == body.locale and report.result.get("model") == settings.nemotron_model:
            return report_view(report, app)
    assessment = cashflow(rows, app.intake, app.coverage)
    evidence = {**assessment, "monthly_obligations_paise": app.intake["obligations_paise"],
                "platform_readiness": platform_rules.evaluate(assessment)}
    version, data_version = app.version, app.data_version
    # Release the read transaction during the external request, then recheck consent and freshness.
    db.rollback()
    explanation = explain_cashflow(evidence, body.locale)
    db.expire_all()
    app = owner_application(db, user, app_id, True)
    require_consent(db, app, "AI_ASSISTANCE", "TRANSACTION_ANALYSIS")
    if app.version != version or app.data_version != data_version or not app.data_confirmed:
        raise DomainError("STALE_VERSION", "Data changed during analysis. Request a new explanation.", 409)
    return store_report(db, app, "ai_cashflow", {"explanation": explanation, "locale": body.locale,
        "model": settings.nemotron_model, "evidence": evidence, "external_processing_accepted": True,
        "disclaimer": "AI explanation of historical cash flow; not a loan approval or repayment guarantee."})


@router.post("/auth/register", status_code=201)
def register(body: S.Register, response: Response, db=Depends(get_db)):
    email = str(body.email).casefold()
    if db.scalar(select(User).where(User.email == email)):
        raise DomainError("ACCOUNT_UNAVAILABLE", "This account cannot be registered. Try signing in.", 409)
    user = User(email=email, name=body.name, password_hash=hasher.hash(body.password), locale=body.locale)
    db.add(user)
    db.flush()
    return issue_session(db, user, response)


@router.post("/auth/login")
def login(body: S.Login, response: Response, request: Request, db=Depends(get_db)):
    user = db.scalar(select(User).where(User.email == str(body.email).casefold()))
    try:
        hasher.verify(user.password_hash if user else DUMMY_HASH, body.password)
    except VerificationError:
        raise DomainError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401)
    if not user:
        raise DomainError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401)
    previous = request.cookies.get(COOKIE)
    if previous:
        db.execute(delete(Session).where(Session.token_hash == digest(previous)))
    return issue_session(db, user, response)


@router.get("/auth/me")
def me(request: Request, user=Depends(current_user)):
    return {"user": public_user(user), "csrf_token": csrf_for(request.cookies[COOKIE]), "mode": "real"}


@router.post("/auth/logout")
def logout(request: Request, response: Response, user=Depends(current_user), db=Depends(get_db)):
    db.execute(delete(Session).where(Session.token_hash == digest(request.cookies[COOKIE])))
    response.delete_cookie(COOKIE, path="/api/real/v1")
    return {"signed_out": True}


@router.get("/consent-notice")
def consent_notice():
    notice = json.loads((Path(__file__).parent / "resources" / "notice.json").read_text(encoding="utf-8-sig"))
    return {"version": "v2", "wording": notice, "accepted_data": "synthetic_or_redacted_only", "expiry_days": settings.consent_days, "local_processing_only": False,
            "purposes": {"DOCUMENT_PROCESSING": "Read statements/passbooks and review extraction.",
                         "TRANSACTION_ANALYSIS": "Calculate cash flow and screen confirmed financial history.",
                         "REPAYMENT_FORECAST": "Project cash balances using confirmed assumptions.",
                         "VOICE_PROCESSING": "Transcribe speech locally; audio is removed after the request.",
                         "AI_ASSISTANCE": "Use Nemotron for optional cash-flow explanations and transaction-row suggestions. Cash-flow explanations send calculated aggregates. Transaction suggestions send OCR text from all statement pages in small batches, which may contain transaction descriptions and identifiers. Each external request requires separate confirmation. Use synthetic or properly redacted data."},
            "retention": "Uploaded documents and derived records are removed on withdrawal or consent expiry by the local worker. Raw audio is removed immediately after transcription. Minimal audit metadata is retained for the configured audit period. Account and intake remain until you delete the application or account.",
            "completion": "A completed screening application is not a bank approval or disbursal."}


@router.post("/applications", status_code=201)
def create_application(user=Depends(current_user), db=Depends(get_db)):
    app = Application(user_id=user.id)
    db.add(app)
    db.flush()
    audit(db, app, "APPLICATION_CREATED")
    return application_view(app)


@router.get("/applications")
def list_applications(offset: int=Query(0, ge=0), limit: int=Query(20, ge=1, le=100), user=Depends(current_user), db=Depends(get_db)):
    apps = db.scalars(select(Application).where(Application.user_id == user.id).order_by(Application.created_at.desc()).offset(offset).limit(limit)).all()
    return {"items": [application_view(a) for a in apps], "offset": offset, "limit": limit}


@router.get("/applications/{app_id}")
def read_application(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    return application_view(owner_application(db, user, app_id))


@router.patch("/applications/{app_id}/intake")
def confirm_intake(app_id: str, body: S.ConfirmIntake, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    mutable(app)
    change(app, body.expected_version)
    linked = {d.transaction_id for d in body.values.debts if d.transaction_id}
    if linked:
        eligible = set(db.scalars(select(Transaction.id).where(
            Transaction.application_id == app.id, Transaction.category == "debt", Transaction.direction == "DEBIT")))
        if not linked <= eligible:
            raise DomainError("INVALID_DEBT_MATCH", "Choose a reviewed debt payment from this application.")
    app.intake = body.values.model_dump(mode="json")
    invalidate(app, "DATA_CONFIRMED" if app.data_confirmed else "INTAKE_CONFIRMED", clear_confirmation=False)
    audit(db, app, "INTAKE_CONFIRMED_DERIVED_REPORTS_STALE")
    return remember(db, app, receipt, application_view(app))


@router.get("/applications/{app_id}/consents")
def list_consents(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    rows = db.scalars(select(Consent).where(Consent.application_id == app.id)).all()
    return {"items": [{"id": c.id, "scopes": c.scopes, "expires_at": c.expires_at,
                        "revoked_at": c.revoked_at, "active": c.revoked_at is None and c.expires_at > now()} for c in rows]}


@router.post("/applications/{app_id}/consents", status_code=201)
def consent(app_id: str, body: S.GrantConsent, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    if not app.intake and not set(body.scopes) <= {"VOICE_PROCESSING", "AI_ASSISTANCE"}:
        raise DomainError("INTAKE_REQUIRED", "Confirm intake before granting processing consent.", 409)
    if db.scalar(select(Job.id).where(Job.application_id == app.id, Job.kind == "DELETE_DATA", Job.status != "SUCCEEDED")):
        raise DomainError("CLEANUP_PENDING", "Complete data deletion before granting new consent.", 409)
    change(app, body.expected_version)
    grant = Consent(application_id=app.id, scopes=body.scopes, expires_at=now()+timedelta(days=settings.consent_days))
    db.add(grant)
    if app.state in {"INTAKE_CONFIRMED", "CONSENT_WITHDRAWN"}:
        app.state = "CONSENTED"
    audit(db, app, "CONSENT_GRANTED")
    db.flush()
    return {"application": application_view(app), "consent_id": grant.id, "expires_at": grant.expires_at}


@router.delete("/applications/{app_id}/consents", status_code=202)
def revoke(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    from .worker import revoke_data
    app = owner_application(db, user, app_id, True)
    revoke_data(db, app)
    return {"application": application_view(app), "processing_blocked": True, "cleanup": "QUEUED"}


@router.post("/applications/{app_id}/documents", status_code=202)
async def upload(app_id: str, expected_version: int=Form(...), file: UploadFile=File(...), document_type: str=Form("statement"), user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    if document_type not in {"statement", "identity", "business"}:
        raise DomainError("INVALID_DOCUMENT_TYPE", "Choose a statement, identity document or business proof.")
    raw = await file.read(settings.upload_max_bytes + 1)
    await file.close()
    extension, mime = await run_in_threadpool(validate_upload, raw, file.filename or "")
    sha = hashlib.sha256(raw).hexdigest()
    existing = db.scalar(select(Document).where(Document.application_id == app.id, Document.sha256 == sha))
    if existing:
        return {"document_id": existing.id, "duplicate": True, "application": application_view(app)}
    change(app, expected_version)
    if document_type == "statement":
        invalidate(app, "PROCESSING_DOCUMENTS")
    key, sha = save_file(raw, extension)
    doc = Document(application_id=app.id, object_key=key, sha256=sha, mime=mime, size_bytes=len(raw),
                   status="QUEUED" if document_type == "statement" else "UPLOADED",
                   extraction={"document_type": document_type})
    try:
        db.add(doc)
        db.flush()
        if document_type == "statement":
            job = Job(application_id=app.id, document_id=doc.id)
            db.add(job)
            db.flush()
    except Exception:
        storage_path(key).unlink(missing_ok=True)
        raise
    audit(db, app, "DOCUMENT_QUEUED" if document_type == "statement" else "SUPPORTING_DOCUMENT_UPLOADED")
    return {"document_id": doc.id, "job_id": job.id if document_type == "statement" else None,
            "document_type": document_type, "application": application_view(app)}


def owned_document(db, app, doc_id):
    doc = db.scalar(select(Document).where(Document.id == doc_id, Document.application_id == app.id))
    if not doc:
        raise DomainError("NOT_FOUND", "Document not found.", 404)
    return doc


@router.get("/applications/{app_id}/documents")
def list_documents(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    docs = db.scalars(select(Document).where(Document.application_id == app.id).order_by(Document.created_at)).all()
    failures = {job.document_id: job for job in db.scalars(select(Job).where(
        Job.application_id == app.id, Job.kind == "OCR", Job.status == "FAILED"))}
    return {"items": [{"id": d.id, "mime": d.mime, "size_bytes": d.size_bytes, "status": d.status,
                       "document_type": (d.extraction or {}).get("document_type", "statement"),
                       "details": (d.extraction or {}).get("confirmed_details"),
                       "pages": len((d.extraction or {}).get("pages", [])), "rows": len((d.extraction or {}).get("ai_proposed_rows") or (d.extraction or {}).get("rows", [])),
                       "created_at": d.created_at, "failed_job_id": failures[d.id].id if d.id in failures else None,
                       "error_code": failures[d.id].error_code if d.id in failures else None} for d in docs]}


@router.get("/applications/{app_id}/documents/{doc_id}")
def read_document(app_id: str, doc_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    doc = owned_document(db, app, doc_id)
    reviewed = None
    if doc.status == "REVIEWED":
        require_consent(db, app, "TRANSACTION_ANALYSIS")
        reviewed = []
        for row in transactions(db, app):
            if row["document_id"] == doc.id:
                values = {key: value for key, value in row.items() if key in S.TransactionRow.model_fields}
                values["external_ref"] = values["external_ref"].removeprefix(doc.id + ":")
                reviewed.append(values)
    return {"id": doc.id, "status": doc.status, "extraction": doc.extraction, "reviewed_rows": reviewed}


@router.patch("/applications/{app_id}/documents/{doc_id}/details")
def confirm_supporting_document_details(app_id: str, doc_id: str, body: S.SupportingDocumentDetails,
                                        user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    mutable(app)
    doc = owned_document(db, app, doc_id)
    extraction = dict(doc.extraction or {})
    if extraction.get("document_type") not in {"identity", "business"} or doc.status != "UPLOADED":
        raise DomainError("NOT_SUPPORTING_DOCUMENT", "Confirm details on an uploaded identity or business proof.")
    if app.version != body.expected_version:
        raise DomainError("STALE_VERSION", "Refresh the Documents page before confirming these details.", 409)
    change(app, body.expected_version)
    details = {"merchant_name": body.merchant_name, "business_name": body.business_name}
    doc.extraction = {**extraction, "confirmed_details": details}
    audit(db, app, "SUPPORTING_DOCUMENT_DETAILS_CONFIRMED")
    return {"id": doc.id, "details": details, "status": doc.status}


@router.post("/applications/{app_id}/documents/{doc_id}/remap")
def remap_statement(app_id: str, doc_id: str, body: S.Versioned, user=Depends(current_user), db=Depends(get_db)):
    from .documents import parse_reference_transaction_lines
    app = owner_application(db, user, app_id, True)
    mutable(app)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    doc = owned_document(db, app, doc_id)
    extraction = doc.extraction or {}
    if doc.status != "NEEDS_REVIEW" or extraction.get("rows") or extraction.get("ai_proposed_rows"):
        raise DomainError("REVIEW_STATE_REQUIRED", "Open the current extraction to review its rows.", 409)
    rows = []
    for page in extraction.get("pages", []):
        mapped = parse_reference_transaction_lines(page["text"], page["page"])
        if not mapped:
            raise DomainError("UNMAPPED_PAGE", "This layout still needs manual review or a CSV.")
        rows.extend(mapped)
    if not rows:
        raise DomainError("NO_ROWS", "Review the original file or upload an equivalent CSV.")
    change(app, body.expected_version)
    doc.extraction = {**extraction, "rows": rows, "warnings": ["Review all extracted rows against the original statement."]}
    audit(db, app, "STATEMENT_ROWS_REMAPPED")
    return {"row_count": len(rows)}


@router.get("/applications/{app_id}/documents/{doc_id}/file")
def get_file(app_id: str, doc_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "DOCUMENT_PROCESSING")
    doc = owned_document(db, app, doc_id)
    return FileResponse(storage_path(doc.object_key), media_type=doc.mime, filename=f"statement{Path(doc.object_key).suffix}",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.delete("/applications/{app_id}/documents/{doc_id}")
def remove_document(app_id: str, doc_id: str, body: S.Versioned, request: Request,
                    user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    doc = owned_document(db, app, doc_id)
    change(app, body.expected_version)
    object_key = doc.object_key
    db.execute(delete(Transaction).where(Transaction.document_id == doc.id, Transaction.application_id == app.id))
    for job in db.scalars(select(Job).where(Job.document_id == doc.id)).all():
        if job.status in {"QUEUED", "RUNNING"}:
            job.status, job.error_code = "CANCELLED", "DOCUMENT_REMOVED"
            job.lease_token, job.lease_until = None, None
        job.document_id = None
    db.flush()
    db.delete(doc)
    app.coverage = {}
    invalidate(app, "NEEDS_REVIEW")
    audit(db, app, "DOCUMENT_REMOVED")
    response = remember(db, app, receipt, application_view(app))
    db.commit()
    try:
        storage_path(object_key).unlink(missing_ok=True)
    except (OSError, DomainError):
        # The periodic storage cleanup removes any unreferenced orphan file.
        pass
    return response


@router.patch("/applications/{app_id}/documents/{doc_id}")
def review_document(app_id: str, doc_id: str, body: S.ReviewDocument, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    require_consent(db, app, "DOCUMENT_PROCESSING", "TRANSACTION_ANALYSIS")
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    mutable(app)
    doc = owned_document(db, app, doc_id)
    if doc.status not in {"NEEDS_REVIEW", "REVIEWED"}:
        raise DomainError("EXTRACTION_NOT_READY", "Wait for extraction or resolve the processing error first.", 409)
    change(app, body.expected_version)
    # Scope IDs to the source document, so common row numbers across uploads do not collide.
    page_count = len(doc.extraction.get("pages", [])) or 1
    if any(row.source_page is None or row.source_page > page_count or row.source_row is None for row in body.rows):
        raise DomainError("SOURCE_REQUIRED", "Each reviewed row must reference an existing source page and row.")
    originals = {r["external_ref"]: r for r in doc.extraction.get("rows", [])}
    db.execute(delete(Transaction).where(Transaction.document_id == doc.id, Transaction.application_id == app.id))
    for row in body.rows:
        values = row.model_dump(mode="json")
        original_ref = values.pop("external_ref")
        if len(original_ref) > 62:
            raise DomainError("ROW_ID_TOO_LONG", "Use row references of at most 62 characters.")
        db.add(Transaction(application_id=app.id, document_id=doc.id, external_ref=f"{doc.id}:{original_ref}",
                           original=originals.get(original_ref, {"manual_entry": True}), **values))
    doc.status = "REVIEWED"
    invalidate(app)
    audit(db, app, "DOCUMENT_ROWS_CONFIRMED")
    return remember(db, app, receipt, application_view(app))


@router.post("/applications/{app_id}/documents/{doc_id}/extract-with-ai")
def ai_document(app_id: str, doc_id: str, body: S.AIExtractionRequest, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    mutable(app)
    require_consent(db, app, "DOCUMENT_PROCESSING", "AI_ASSISTANCE")
    doc = owned_document(db, app, doc_id)
    if doc.status != "NEEDS_REVIEW":
        raise DomainError("REVIEW_STATE_REQUIRED", "AI extraction is only available for unconfirmed document review.", 409)
    if app.version != body.expected_version:
        raise DomainError("STALE_VERSION", "Statement changed. Refresh before requesting Nemotron extraction.", 409)
    version, data_version = app.version, app.data_version
    pages = doc.extraction.get("pages", [])
    db.rollback()
    rows = propose_document_rows(pages)
    db.expire_all()
    app = owner_application(db, user, app_id, True)
    mutable(app)
    db.refresh(app)
    require_consent(db, app, "DOCUMENT_PROCESSING", "AI_ASSISTANCE")
    doc = owned_document(db, app, doc_id)
    if app.version != version or app.data_version != data_version or doc.status != "NEEDS_REVIEW":
        raise DomainError("STALE_VERSION", "Statement changed during Nemotron extraction. Open it again and retry.", 409)
    change(app, body.expected_version)
    doc.extraction = {**doc.extraction, "ai_proposed_rows": rows,
                      "ai_scope": "OCR text from all statement pages was sent in small batches to the configured Nemotron provider after explicit confirmation. Suggestions require human review."}
    audit(db, app, "AI_EXTRACTION_PROPOSED_NOT_CONFIRMED")
    return {"rows": rows, "requires_confirmation": True, "model": settings.nemotron_model,
            "application": application_view(app)}


@router.get("/applications/{app_id}/transactions")
def read_transactions(app_id: str, offset: int=Query(0, ge=0), limit: int=Query(100, ge=1, le=1000), user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "TRANSACTION_ANALYSIS")
    rows = transactions(db, app)
    return {"items": rows[offset:offset+limit], "total": len(rows), "data_version": app.data_version, "confirmed": app.data_confirmed}


@router.post("/applications/{app_id}/transactions/confirm")
def confirm_history(app_id: str, body: S.ConfirmData, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    require_consent(db, app, "TRANSACTION_ANALYSIS", "DOCUMENT_PROCESSING")
    docs = db.scalars(select(Document).where(Document.application_id == app.id)).all()
    if not docs or any(d.status != "REVIEWED" for d in docs):
        raise DomainError("UNREVIEWED_DOCUMENTS", "Review all uploaded documents first.", 409)
    rows = transactions(db, app)
    if not rows or any(not body.period_start.isoformat() <= r["date"] <= body.period_end.isoformat() for r in rows):
        raise DomainError("INVALID_COVERAGE", "Coverage must include all confirmed transactions.")
    duplicates, seen = [], set()
    for row in rows:
        fingerprint = (row["date"], row["description"].casefold(), row["direction"], row["amount_paise"], row["balance_paise"])
        if fingerprint in seen:
            duplicates.append(row["external_ref"])
        seen.add(fingerprint)
    if duplicates:
        raise DomainError("POSSIBLE_DUPLICATES", "Review overlapping statements or duplicate transactions before analysis.", fields={"rows": duplicates[:20]})
    errors = []
    # Reconcile in source order within each statement, not lexical transaction-ID order.
    for doc in docs:
        doc_rows = sorted([r for r in rows if r["document_id"]==doc.id], key=lambda r:(r["date"], r["source_page"], r["source_row"]))
        errors.extend(reconcile(doc_rows))
    if errors:
        raise DomainError("BALANCE_MISMATCH", "Correct running-balance discrepancies before analysis.", fields={"rows": errors[:20]})
    change(app, body.expected_version)
    invalidate(app, "DATA_CONFIRMED", clear_confirmation=False)
    app.data_confirmed = True
    app.coverage = {"start": body.period_start.isoformat(), "end": body.period_end.isoformat(), "complete_history_confirmed": True}
    audit(db, app, "TRANSACTION_HISTORY_CONFIRMED")
    return application_view(app)


@router.get("/applications/{app_id}/loan-scenario")
def loan_scenario(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if not app.intake:
        raise DomainError("INTAKE_REQUIRED", "Confirm loan assumptions first.", 409)
    return amortize(app.intake)


@router.get("/applications/{app_id}/loan-optimization")
def loan_optimization(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if not app.intake:
        raise DomainError("INTAKE_REQUIRED", "Confirm loan assumptions first.", 409)

    assessment = confirmed_assessment(db, app)
    return optimize_loan_envelope(app.intake, assessment["metrics"]["median_surplus_paise"])


def confirmed_assessment(db, app):
    rows = confirmed_data(db, app)
    assessment = cashflow(rows, app.intake, app.coverage)
    if not assessment["sufficient"]:
        raise DomainError("INSUFFICIENT_HISTORY", " ".join(assessment["reasons"]), 409)
    return assessment


def latest_screening(db, app):
    return db.scalar(select(Report).where(
        Report.application_id == app.id, Report.kind == "screening",
        Report.data_version == app.data_version
    ).order_by(Report.created_at.desc(), Report.id.desc()).limit(1))


def offer_evidence(db, app):
    require_consent(db, app, "DOCUMENT_PROCESSING", "TRANSACTION_ANALYSIS", "REPAYMENT_FORECAST")
    docs = db.scalars(select(Document).where(Document.application_id == app.id)
                      .order_by(Document.created_at.desc(), Document.id.desc())).all()
    latest = {}
    for doc in docs:
        kind = (doc.extraction or {}).get("document_type")
        if kind in {"identity", "business"} and kind not in latest:
            latest[kind] = doc
    confirmed = {kind: doc for kind, doc in latest.items()
                 if doc.status == "UPLOADED" and (doc.extraction or {}).get("confirmed_details")}
    missing = sorted({"identity", "business"} - confirmed.keys())
    if missing:
        return {"outcome": "DOCUMENTS_NEEDED", "missing": missing, "offers": []}
    identity = confirmed["identity"].extraction["confirmed_details"]
    business = confirmed["business"].extraction["confirmed_details"]
    def same(field):
        return int(" ".join(identity.get(field, "").casefold().split()) ==
                   " ".join(business.get(field, "").casefold().split()))
    document_metrics = {"identity_proof_present": 1, "business_proof_present": 1,
                        "merchant_name_match": same("merchant_name"),
                        "business_name_match": same("business_name")}
    if not document_metrics["merchant_name_match"] or not document_metrics["business_name_match"]:
        return {"outcome": "DOCUMENT_MISMATCH", "missing": [], "offers": [],
                "document_checks": document_metrics}
    policy = db.scalar(select(Policy).where(Policy.kind == "BANK_POLICY", Policy.reviewed.is_(True),
        Policy.valid_from <= date.today().isoformat(), Policy.valid_until >= date.today().isoformat())
        .order_by(Policy.valid_from.desc(), Policy.version.desc()).limit(1))
    policy_id = policy.id if policy else platform_rules.VERSION
    policy_label = policy.label if policy else "LoanSaathi planning criteria · bank guides for reference only"
    projection = db.scalar(select(Report).where(Report.application_id == app.id,
        Report.kind == "projection", Report.data_version == app.data_version)
        .order_by(Report.created_at.desc(), Report.id.desc()).limit(1))
    if projection is None:
        return {"outcome": "PROJECTION_NEEDED", "missing": [], "policy_id": policy_id, "offers": []}
    rows = confirmed_data(db, app)
    assessment = cashflow(rows, app.intake, app.coverage)
    result = (screen(policy, assessment, projection.result, document_metrics) if policy else
              platform_rules.evaluate(assessment))
    document_ids = {kind: doc.id for kind, doc in confirmed.items()}
    evidence = {"outcome": result["outcome"], "policy_id": policy_id, "policy_label": policy_label,
                "policy_version": policy.version if policy else platform_rules.VERSION, "findings": result["findings"],
                "screening_scope": "bank_policy" if policy else "platform_planning_only",
                "next_steps": next_steps(result), "missing": [], "document_checks": document_metrics,
                "document_ids": document_ids, "projection_id": projection.id}
    if result["outcome"] != "MEETS_CHECKED_CRITERIA":
        return {**evidence, "offers": []}
    base_rate = Decimal(str(app.intake["annual_rate"]))
    rates = [str(min(Decimal("60"), base_rate + increment)) for increment in (0, 2, 4)]
    offers = []
    for index, rate in enumerate(dict.fromkeys(rates)):
        terms = {**app.intake, "annual_rate": rate}
        if index:
            option_assessment = cashflow(rows, terms, app.coverage)
            option_projection = project(rows, terms, app.coverage, projection.result["parameters"])
            option_result = (screen(policy, option_assessment, option_projection, document_metrics) if policy else
                             platform_rules.evaluate(option_assessment))
            if option_result["outcome"] != "MEETS_CHECKED_CRITERIA":
                continue
        offers.append({"id": f"illustrative-{index}", "label": f"Illustrative estimate {index + 1}",
                       "rate": rate, **amortize(terms)})
    selection = db.scalar(select(Report).where(Report.application_id == app.id,
        Report.kind == "offer_selection", Report.data_version == app.data_version)
        .order_by(Report.created_at.desc(), Report.id.desc()).limit(1))
    selected_offer_id = (selection.result.get("offer_id") if selection and
                         selection.result.get("policy_id") == policy_id and
                         selection.result.get("document_ids") == document_ids and
                         selection.result.get("projection_id") == projection.id else None)
    return {**evidence, "offers": offers, "selected_offer_id": selected_offer_id}


@router.get("/applications/{app_id}/offer-readiness")
def offer_readiness(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    return offer_evidence(db, app)


@router.post("/applications/{app_id}/offer-selection")
def select_illustrative_offer(app_id: str, body: S.OfferSelection, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    if app.version != body.expected_version:
        raise DomainError("STALE_VERSION", "Refresh the offer page before selecting an estimate.", 409)
    evidence = offer_evidence(db, app)
    if evidence["outcome"] != "MEETS_CHECKED_CRITERIA" or evidence.get("policy_id") != body.policy_id:
        raise DomainError("OFFER_NOT_READY", "Review documents, projection and policy findings before selecting.", 409)
    if body.offer_index >= len(evidence["offers"]):
        raise DomainError("OFFER_NOT_AVAILABLE", "This estimate no longer meets the checked criteria. Refresh the offers.", 409)
    selected = evidence["offers"][body.offer_index]
    change(app, body.expected_version)
    report = store_report(db, app, "offer_selection", {"offer_id": selected["id"],
        "policy_id": body.policy_id, "rate": selected["rate"], "emi_paise": selected["emi_paise"],
        "document_ids": evidence["document_ids"], "projection_id": evidence["projection_id"],
        "illustrative": True})
    return {"selection": report, "application": application_view(app)}


@router.post("/applications/{app_id}/repayment-forecast")
def selected_offer_repayment_forecast(app_id: str, body: S.RepaymentForecastRequest,
                                      user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "TRANSACTION_ANALYSIS", "REPAYMENT_FORECAST")
    if app.state != "APPLICATION_COMPLETED":
        raise DomainError("APPLICATION_NOT_COMPLETED", "Complete the application before opening its repayment plan.", 409)
    evidence = offer_evidence(db, app)
    selected = evidence.get("selected_offer_id")
    if evidence.get("outcome") != "MEETS_CHECKED_CRITERIA" or not selected:
        raise DomainError("OFFER_SELECTION_REQUIRED", "Select a current estimate that passes the checks first.", 409)
    selection = db.scalar(select(Report).where(Report.application_id == app.id,
        Report.kind == "offer_selection", Report.data_version == app.data_version)
        .order_by(Report.created_at.desc(), Report.id.desc()).limit(1))
    intake = {**app.intake, "annual_rate": selection.result["rate"]}
    loan = amortize(intake)
    rows = confirmed_data(db, app)
    parameters = {"as_of_date": body.as_of_date.isoformat(), "starting_balance_paise": body.starting_balance_paise,
        "horizon_days": body.horizon_days, "obligations_confirmed": True, "commitments": [],
        "reserve_undated_monthly_obligations": True, "lower_sales_percent": body.lower_sales_percent,
        "collection_delay_days": 7}
    forecast = project(rows, intake, app.coverage, parameters)
    return {"offer_id": selected, "rate": selection.result["rate"], "illustrative": True,
        "principal_paise": loan["principal_paise"], "emi_paise": loan["emi_paise"],
        "fee_paise": loan["fee_paise"], "interest_paise": loan["interest_paise"],
        "total_cost_paise": loan["total_cost_paise"], "schedule": loan["schedule"],
        "forecast": forecast, "disclaimer": "Planning estimate only. No lender offer, approval, loan account or disbursal exists."}


def require_progress(result):
    if result.get("outcome") != "MEETS_CHECKED_CRITERIA":
        raise DomainError("SCREENING_BLOCKED",
                          "This application cannot proceed yet. Review the screening findings and next steps.",
                          409, fields={"outcome": result.get("outcome"), "findings": result.get("findings", []),
                                       "next_steps": next_steps(result)})


@router.get("/applications/{app_id}/lender-matches")
def lender_matches(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if not app.intake:
        raise DomainError("INTAKE_REQUIRED", "Confirm loan assumptions first.", 409)

    assessment = confirmed_assessment(db, app)
    require_progress(platform_rules.evaluate(assessment))
    latest = latest_screening(db, app)
    if latest:
        require_progress(latest.result)
    months = assessment["months"]
    monthly_inflow = sum(month["inflow_paise"] for month in months) // len(months)
    return match_lenders(app.intake, assessment["metrics"]["median_surplus_paise"], monthly_inflow)


@router.get("/applications/{app_id}/daily-sweep-simulation")
def daily_sweep_simulation(app_id: str, sweep_percent: float = 0.08, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if not app.intake:
        raise DomainError("INTAKE_REQUIRED", "Confirm loan assumptions first.", 409)

    tx_rows = []
    try:
        tx_rows = confirmed_data(db, app)
    except Exception:
        tx_rows = []

    principal = int(app.intake.get("amount_paise", 15000000))
    return simulate_daily_sweep_repayment(tx_rows, principal, sweep_percent)


@router.post("/applications/{app_id}/readiness")
def readiness(app_id: str, body: S.Versioned, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    rows = confirmed_data(db, app)
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    mutable(app)
    change(app, body.expected_version)
    assessment = cashflow(rows, app.intake, app.coverage)
    readiness_result = platform_rules.evaluate(assessment)
    result = store_report(db, app, "readiness", {**assessment, "platform_readiness": readiness_result,
                                                 "next_steps": next_steps(readiness_result)})
    return remember(db, app, receipt, {"report": result, "application": application_view(app)})


@router.post("/applications/{app_id}/affordability-preview")
def affordability_preview(app_id: str, body: S.AffordabilityPreview, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "REPAYMENT_FORECAST")
    rows = confirmed_data(db, app)
    if app.version != body.expected_version:
        raise DomainError("STALE_VERSION", "Refresh your application before comparing scenarios.", 409)
    intake = {**app.intake, "amount_paise": body.amount_paise, "tenure_months": body.tenure_months}
    if intake["fee_paise"] >= body.amount_paise:
        raise DomainError("FEE_EXCEEDS_AMOUNT", "Choose an amount above the confirmed fee.")
    assessment = cashflow(rows, intake, app.coverage)
    if not assessment["sufficient"]:
        raise DomainError("MORE_INFORMATION_NEEDED", "Review statement history first.", fields={"reasons": assessment["reasons"]})
    parameters = body.model_dump(mode="json", exclude={"expected_version", "amount_paise", "tenure_months"})
    result = project(rows, intake, app.coverage, parameters)
    return {"emi": assessment["proposed_emi_paise"], "scenarios": [
        {"name": s["scenario"], "low": min(s["days"], key=lambda d: d["closing_balance_paise"]),
         "payments": [d for d in s["days"] if d["emi_paise"]]} for s in result["scenarios"][:2]]}


@router.post("/applications/{app_id}/projections")
def projections(app_id: str, body: S.ProjectionRequest, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    rows = confirmed_data(db, app)
    require_consent(db, app, "REPAYMENT_FORECAST")
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    mutable(app)
    assessment = cashflow(rows, app.intake, app.coverage)
    if not assessment["sufficient"]:
        raise DomainError("MORE_INFORMATION_NEEDED", "Review data quality before projecting EMI affordability.", fields={"reasons": assessment["reasons"]})
    change(app, body.expected_version)
    parameters = body.model_dump(mode="json", exclude={"expected_version"})
    invalidate(app, "DATA_CONFIRMED", clear_confirmation=False)
    result = store_report(db, app, "projection", project(rows, app.intake, app.coverage, parameters))
    # Projection advances the report version. Keep the readiness evidence for this same intake visible.
    store_report(db, app, "readiness", {**assessment, "platform_readiness": platform_rules.evaluate(assessment)})
    # Screening must be explicitly rerun against a newly generated projection.
    if app.state == "SCREENED":
        app.state = "DATA_CONFIRMED"
    return remember(db, app, receipt, {"report": result, "application": application_view(app)})


@router.get("/policies")
def list_policies(user=Depends(current_user), db=Depends(get_db)):
    today = date.today().isoformat()
    rows = db.scalars(select(Policy).where(Policy.reviewed.is_(True), Policy.valid_from <= today, Policy.valid_until >= today)).all()
    return {"items": [platform_rules.DESCRIPTION] + [{"id": p.id, "label": p.label, "kind": p.kind, "product": p.product, "version": p.version,
                        "source": p.source, "valid_from": p.valid_from, "valid_until": p.valid_until} for p in rows]}


@router.get("/applications/{app_id}/policies/{policy_id}/search")
def search_policy(app_id: str, policy_id: str, query: str=Query(min_length=2, max_length=500), semantic: bool=True, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if semantic:
        require_consent(db, app, "AI_ASSISTANCE")
    if policy_id == platform_rules.VERSION:
        return platform_rules.search(query, semantic)
    return retrieve(db, active_policy(db, policy_id), query, semantic=semantic)


@router.post("/applications/{app_id}/screening")
def screening(app_id: str, body: S.ScreenRequest, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    rows = confirmed_data(db, app)
    require_consent(db, app, "REPAYMENT_FORECAST")
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    mutable(app)
    projection = get_report(db, app, body.projection_id, "projection") if body.projection_id else None
    change(app, body.expected_version)
    selection = db.scalar(select(Report).where(Report.application_id == app.id,
        Report.kind == "offer_selection", Report.data_version == app.data_version)
        .order_by(Report.created_at.desc(), Report.id.desc()).limit(1))
    selected_rate = (selection.result.get("rate") if selection and projection and
        selection.result.get("policy_id") == body.policy_id and
        selection.result.get("projection_id") == projection.id else None)
    terms = {**app.intake, "annual_rate": selected_rate} if selected_rate else app.intake
    assessment = cashflow(rows, terms, app.coverage)
    forecast = project(rows, terms, app.coverage, projection.result["parameters"]) if selected_rate else (projection.result if projection else None)
    if body.policy_id == platform_rules.VERSION:
        result = platform_rules.evaluate(assessment, projection is not None)
    else:
        policy = active_policy(db, body.policy_id)
        if projection is None:
            raise DomainError("PROJECTION_REQUIRED", "Choose a current projection first.", 409)
        result = screen(policy, assessment, forecast, offer_evidence(db, app).get("document_checks"))
    if selected_rate:
        result["selected_offer_id"] = selection.result["offer_id"]
        result["selected_rate"] = selected_rate
    result["projection_id"] = projection.id if projection else None
    result["next_steps"] = next_steps(result)
    result["input_hash"] = hashlib.sha256(json.dumps({"rows": rows, "intake": app.intake, "coverage": app.coverage}, sort_keys=True).encode()).hexdigest()
    app.state = "SCREENED"
    report = store_report(db, app, "screening", result)
    return remember(db, app, receipt, {"report": report, "application": application_view(app)})


@router.post("/applications/{app_id}/screening-preview")
def screening_preview(app_id: str, body: S.ScreeningPreview, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "REPAYMENT_FORECAST")
    rows = confirmed_data(db, app)
    original = get_report(db, app, body.screening_report_id, "screening").result
    if not original.get("projection_id"):
        raise DomainError("PROJECTION_REQUIRED", "Generate a projection and screen the current application first.", 409)
    prior = get_report(db, app, original["projection_id"], "projection").result
    if body.amount_paise <= app.intake["fee_paise"]:
        raise DomainError("FEE_EXCEEDS_AMOUNT", "Choose an amount above the confirmed processing fee.")
    intake = {**app.intake, "amount_paise": body.amount_paise, "tenure_months": body.tenure_months}
    assessment = cashflow(rows, intake, app.coverage)
    forecast = project(rows, intake, app.coverage, prior["parameters"])
    policy_id = original["policy_id"]
    result = (platform_rules.evaluate(assessment) if policy_id == platform_rules.VERSION
              else screen(active_policy(db, policy_id), assessment, forecast))
    loan = amortize(intake)
    return {"outcome": result["outcome"], "score": result.get("score"), "emi_paise": loan["emi_paise"],
            "can_save": app.state not in {"APPLICATION_COMPLETED", "CANCELLED"},
            "total_cost_paise": loan["total_cost_paise"], "coverage": assessment["metrics"]["coverage"],
            "findings": result["findings"], "next_steps": next_steps(result)}


@router.get("/applications/{app_id}/reports")
def reports(app_id: str, kind: str=Query(pattern="^(readiness|projection|screening|ai_cashflow)$"), user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "TRANSACTION_ANALYSIS")
    if kind == "ai_cashflow":
        require_consent(db, app, "AI_ASSISTANCE")
    if kind in {"projection", "screening"}:
        require_consent(db, app, "REPAYMENT_FORECAST")
    rows = db.scalars(select(Report).where(Report.application_id == app.id, Report.kind == kind).order_by(Report.created_at.desc(), Report.id.desc()).limit(50)).all()
    items = [report_view(r, app) for r in rows]
    if kind == "screening":
        assessment = None
        for item in items:
            result = item["result"]
            if not item["stale"] and app.state == "SCREENED" and result["policy_id"] != platform_rules.VERSION and "score" not in result:
                if assessment is None:
                    assessment = cashflow(confirmed_data(db, app), app.intake, app.coverage)
                result = with_readiness_floor(result, assessment)
                item["result"] = {**result, "next_steps": next_steps(result)}
            if "next_steps" not in result:
                item["result"] = {**result, "next_steps": next_steps(result)}
    return {"items": items}


@router.post("/applications/{app_id}/complete")
def complete(app_id: str, body: S.CompleteRequest, request: Request, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    require_consent(db, app, "TRANSACTION_ANALYSIS", "REPAYMENT_FORECAST")
    cached, receipt = replay(db, app, request, body.model_dump(mode="json"))
    if cached:
        return cached
    report = get_report(db, app, body.screening_report_id, "screening")
    if report.result["policy_id"] != platform_rules.VERSION:
        active_policy(db, report.result["policy_id"])
    latest = latest_screening(db, app)
    if app.state != "SCREENED" or not latest or latest.id != report.id:
        raise DomainError("STALE_SCREENING", "Open the most recent screening result before continuing.", 409)
    require_progress(report.result)
    # Also enforce the readiness floor for reports produced before the combined check.
    if report.result.get("selected_offer_id"):
        evidence = offer_evidence(db, app)
        if evidence.get("selected_offer_id") != report.result["selected_offer_id"]:
            raise DomainError("STALE_OFFER_SELECTION", "Review your current selected estimate before completing.", 409)
        terms = {**app.intake, "annual_rate": report.result["selected_rate"]}
        require_progress(platform_rules.evaluate(cashflow(confirmed_data(db, app), terms, app.coverage)))
    else:
        require_progress(platform_rules.evaluate(confirmed_assessment(db, app)))
    latest_projection = db.scalar(select(Report).where(Report.application_id == app.id, Report.kind == "projection").order_by(Report.created_at.desc()).limit(1))
    if not latest_projection or latest_projection.id != report.result["projection_id"]:
        raise DomainError("STALE_SCREENING", "Screen the latest projection before completing this application.", 409)
    change(app, body.expected_version)
    app.state, app.completed_at = "APPLICATION_COMPLETED", now()
    audit(db, app, "APPLICATION_COMPLETED_NOT_LENDER_APPROVAL")
    return remember(db, app, receipt, application_view(app))


@router.post("/applications/{app_id}/cancel")
def cancel(app_id: str, body: S.Versioned, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    mutable(app)
    change(app, body.expected_version)
    app.state = "CANCELLED"
    for job in db.scalars(select(Job).where(Job.application_id == app.id, Job.kind == "OCR", Job.status.in_(["QUEUED", "RUNNING"]))):
        job.status, job.lease_token = "CANCELLED", None
    audit(db, app, "APPLICATION_CANCELLED")
    return application_view(app)


@router.get("/jobs/{job_id}")
def get_job(job_id: str, user=Depends(current_user), db=Depends(get_db)):
    job = db.get(Job, job_id)
    if not job:
        raise DomainError("NOT_FOUND", "Job not found.", 404)
    owner_application(db, user, job.application_id)
    return {"id": job.id, "status": job.status, "kind": job.kind, "attempts": job.attempts, "error_code": job.error_code}


@router.post("/jobs/{job_id}/retry")
def retry_job(job_id: str, body: S.Versioned, user=Depends(current_user), db=Depends(get_db)):
    job = db.get(Job, job_id)
    if not job:
        raise DomainError("NOT_FOUND", "Job not found.", 404)
    app = owner_application(db, user, job.application_id, True)
    if job.status not in {"FAILED", "RUNNING"} or (job.status == "RUNNING" and job.lease_until and job.lease_until > now()):
        raise DomainError("JOB_NOT_RETRYABLE", "Only failed or expired jobs may be retried.", 409)
    if job.kind == "OCR":
        mutable(app)
        require_consent(db, app, "DOCUMENT_PROCESSING")
    change(app, body.expected_version)
    job.status, job.attempts, job.error_code, job.lease_token = "QUEUED", 0, None, None
    if job.document_id:
        db.get(Document, job.document_id).status = "QUEUED"
        app.state = "PROCESSING_DOCUMENTS"
    return {"job_id": job.id, "application": application_view(app)}


@router.get("/applications/{app_id}/audit")
def audit_events(app_id: str, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    events = db.scalars(select(Audit).where(Audit.application_id == app.id).order_by(Audit.created_at.desc()).limit(100)).all()
    return {"items": [{"event": e.event, "data_version": e.data_version, "at": e.created_at} for e in events]}


@router.post("/applications/{app_id}/guidance")
def guidance(app_id: str, body: S.ChatRequest, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    if body.use_ai:
        require_consent(db, app, "AI_ASSISTANCE")
    if body.policy_id and body.use_ai:
        evidence = (platform_rules.search(body.message, True) if body.policy_id == platform_rules.VERSION
                    else retrieve(db, active_policy(db, body.policy_id), body.message, semantic=True))
        from .guidance import answer_from_evidence
        result = answer_from_evidence(evidence["citations"], body.message, body.locale)
        db.refresh(app)
        require_consent(db, app, "AI_ASSISTANCE")
        return result
    return explain(db, app, body.locale, body.message, body.use_ai)


@router.post("/applications/{app_id}/voice", status_code=201)
async def voice(app_id: str, file: UploadFile=File(...), language: str=Form("auto"), user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    mutable(app)
    require_consent(db, app, "VOICE_PROCESSING")
    if language not in {"auto", "en", "hi"}:
        raise DomainError("INVALID_LANGUAGE", "Choose auto, en or hi.")
    version = app.version
    raw = await file.read(settings.upload_max_bytes+1)
    await file.close()
    if not raw or len(raw)>settings.upload_max_bytes:
        raise DomainError("AUDIO_SIZE", "Use a recording smaller than 10 MiB.", 413)
    extension = Path(file.filename or "").suffix.lower()
    signatures = {".wav": raw.startswith(b"RIFF") and raw[8:12]==b"WAVE", ".webm": raw.startswith(b"\x1aE\xdf\xa3"),
                  ".ogg": raw.startswith(b"OggS"), ".mp3": raw.startswith(b"ID3") or raw[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}}
    if not signatures.get(extension):
        raise DomainError("AUDIO_FORMAT", "Use WAV, WebM, OGG or MP3 with matching file content.")
    key, _ = save_file(raw, extension)
    try:
        result = await run_in_threadpool(run_model_task, "whisper", {"path": str(storage_path(key)), "language": None if language=="auto" else language})
    finally:
        storage_path(key).unlink(missing_ok=True)
    db.refresh(app)
    require_consent(db, app, "VOICE_PROCESSING")
    change(app, version)
    proposal = Proposal(application_id=app.id, data_version=app.data_version, transcript=result["transcript"], fields={})
    db.add(proposal)
    db.flush()
    audit(db, app, "VOICE_TRANSCRIBED_REVIEW_REQUIRED")
    return {"proposal_id": proposal.id, **result, "application": application_view(app)}


def owned_proposal(db, app, proposal_id):
    p = db.scalar(select(Proposal).where(Proposal.id == proposal_id, Proposal.application_id == app.id))
    if not p:
        raise DomainError("NOT_FOUND", "Voice proposal not found.", 404)
    if p.data_version != app.data_version:
        raise DomainError("STALE_PROPOSAL", "Application data changed. Record or enter a new proposal.", 409)
    return p


@router.post("/applications/{app_id}/voice/{proposal_id}/extract")
def extract_voice_fields(app_id: str, proposal_id: str, body: S.Versioned, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    mutable(app)
    require_consent(db, app, "VOICE_PROCESSING", "AI_ASSISTANCE")
    proposal = owned_proposal(db, app, proposal_id)
    fields = intake_proposal(proposal.transcript)
    db.refresh(app)
    require_consent(db, app, "VOICE_PROCESSING", "AI_ASSISTANCE")
    change(app, body.expected_version)
    proposal.fields = fields
    return {"proposal_id": proposal.id, "transcript": proposal.transcript, "fields": fields,
            "requires_confirmation": True, "application": application_view(app)}


@router.post("/applications/{app_id}/voice/{proposal_id}/confirm")
def confirm_voice(app_id: str, proposal_id: str, body: S.ProposalConfirmation, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id, True)
    require_consent(db, app, "VOICE_PROCESSING")
    mutable(app)
    proposal = owned_proposal(db, app, proposal_id)
    if proposal.confirmed:
        raise DomainError("ALREADY_CONFIRMED", "This proposal has already been confirmed.", 409)
    change(app, body.expected_version)
    app.intake = body.values.model_dump(mode="json")
    proposal.confirmed = True
    invalidate(app, "DATA_CONFIRMED" if app.data_confirmed else "INTAKE_CONFIRMED", clear_confirmation=False)
    audit(db, app, "VOICE_FIELDS_CONFIRMED")
    return application_view(app)


@router.post("/applications/{app_id}/speech")
def speech(app_id: str, body: S.SpeechRequest, user=Depends(current_user), db=Depends(get_db)):
    app = owner_application(db, user, app_id)
    require_consent(db, app, "VOICE_PROCESSING")
    key = str(uuid4())+".wav"
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    path = storage_path(key)
    try:
        run_model_task("tts", {"text": body.text, "locale": body.locale, "output": str(path)})
        db.refresh(app)
        require_consent(db, app, "VOICE_PROCESSING")
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return FileResponse(path, media_type="audio/wav", filename="ai-voice.wav",
                        headers={"X-AI-Generated": "true", "Cache-Control": "no-store"},
                        background=BackgroundTask(path.unlink, missing_ok=True))
