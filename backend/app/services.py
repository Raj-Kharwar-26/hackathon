import hashlib
import json
from sqlalchemy import delete, select
from .errors import DomainError
from .models import Audit, Consent, Idempotency, Report, Transaction, now


def application_view(app):
    from .guidance import STEPS
    step = STEPS.get(app.state, STEPS["NEEDS_REVIEW"])
    return dict(id=app.id, state=app.state, version=app.version, data_version=app.data_version,
                next_step={"en": step[0], "hi": step[1]},
                intake=app.intake, data_confirmed=app.data_confirmed, coverage=app.coverage,
                created_at=app.created_at.isoformat(), updated_at=app.updated_at.isoformat(),
                completed_at=app.completed_at.isoformat() if app.completed_at else None,
                mode="real", completion_means="Screened application only; no lender approval or disbursal.")


def audit(db, app, event):
    db.add(Audit(application_id=app.id, event=event, data_version=app.data_version))


def require_consent(db, app, *scopes):
    consents = db.scalars(select(Consent).where(Consent.application_id == app.id, Consent.revoked_at.is_(None), Consent.expires_at > now())).all()
    allowed = {scope for consent in consents for scope in consent.scopes}
    if not set(scopes) <= allowed:
        raise DomainError("CONSENT_REQUIRED", "Grant active consent for this processing purpose first.", 403)


def mutable(app):
    if app.state in {"APPLICATION_COMPLETED", "CANCELLED"}:
        raise DomainError("APPLICATION_LOCKED", "Create a new application to change a completed or cancelled record.", 409)


def change(app, expected_version):
    if app.version != expected_version:
        raise DomainError("STALE_VERSION", "Application changed. Reload and review before retrying.", 409)
    app.version += 1
    app.updated_at = now()


def invalidate(app, state="NEEDS_REVIEW", clear_confirmation=True):
    app.data_version += 1
    app.state = state
    if clear_confirmation:
        app.data_confirmed = False


def transactions(db, app):
    rows = db.scalars(select(Transaction).where(Transaction.application_id == app.id)
                      .order_by(Transaction.date, Transaction.source_page, Transaction.source_row, Transaction.external_ref)).all()
    return [{"id": r.id, "external_ref": r.external_ref, "date": r.date, "description": r.description,
             "direction": r.direction, "amount_paise": r.amount_paise, "balance_paise": r.balance_paise,
             "category": r.category, "source_page": r.source_page, "source_row": r.source_row,
             "document_id": r.document_id, "correction_note": r.correction_note} for r in rows]


def confirmed_data(db, app):
    require_consent(db, app, "TRANSACTION_ANALYSIS")
    if not app.data_confirmed or not app.coverage:
        raise DomainError("DATA_REVIEW_REQUIRED", "Confirm transaction rows and complete history coverage first.", 409)
    rows = transactions(db, app)
    if not rows:
        raise DomainError("NO_TRANSACTIONS", "Upload and confirm transaction history first.", 409)
    return rows


def store_report(db, app, kind, result):
    report = Report(application_id=app.id, kind=kind, data_version=app.data_version, result=result)
    db.add(report)
    db.flush()
    audit(db, app, f"{kind.upper()}_GENERATED")
    return report_view(report, app)


def report_view(report, app):
    return dict(id=report.id, kind=report.kind, data_version=report.data_version,
                stale=report.data_version != app.data_version, result=report.result, created_at=report.created_at.isoformat())


def get_report(db, app, report_id, kind):
    report = db.scalar(select(Report).where(Report.id == report_id, Report.application_id == app.id, Report.kind == kind))
    if not report:
        raise DomainError("NOT_FOUND", "Report not found.", 404)
    if report.data_version != app.data_version:
        raise DomainError("STALE_REPORT", "Data changed. Recalculate before using this report.", 409)
    return report


def replay(db, app, request, payload):
    key = request.headers.get("idempotency-key", "")
    if not 8 <= len(key) <= 100:
        raise DomainError("IDEMPOTENCY_KEY_REQUIRED", "Send an Idempotency-Key of 8 to 100 characters.")
    route = request.url.path
    request_hash = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    old = db.scalar(select(Idempotency).where(Idempotency.application_id == app.id, Idempotency.route == route, Idempotency.key == key))
    if old and old.request_hash != request_hash:
        raise DomainError("IDEMPOTENCY_CONFLICT", "This key was already used with different input.", 409)
    return old.response if old else None, (key, route, request_hash)


def remember(db, app, receipt, response):
    key, route, request_hash = receipt
    db.add(Idempotency(application_id=app.id, route=route, key=key, request_hash=request_hash, response=response))
    db.flush()
    return response
