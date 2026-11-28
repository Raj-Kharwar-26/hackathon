import argparse
import time
from datetime import timedelta
from uuid import uuid4
from sqlalchemy import delete, or_, select, update
from .db import SessionLocal
from .models import Application, Audit, Consent, Document, Idempotency, Job, Proposal, RateBucket, Report, Session, Transaction, now
from .services import audit, require_consent
from .errors import DomainError
from .documents import storage_path
from .providers import run_model_task
from .config import settings


def revoke_data(db, app):
    for consent in db.scalars(select(Consent).where(Consent.application_id == app.id, Consent.revoked_at.is_(None))):
        consent.revoked_at = now()
    db.execute(update(Job).where(Job.application_id == app.id, Job.kind == "OCR", Job.status.in_(["QUEUED", "RUNNING"])).values(status="CANCELLED", lease_token=None))
    for model in (Report, Proposal, Transaction, Idempotency):
        db.execute(delete(model).where(model.application_id == app.id))
    for doc in db.scalars(select(Document).where(Document.application_id == app.id)):
        doc.extraction = {}
        doc.status = "DELETION_PENDING"
    app.coverage = {}
    app.data_confirmed = False
    app.data_version += 1
    app.version += 1
    app.state = "CONSENT_WITHDRAWN"
    app.completed_at = None
    db.add(Job(application_id=app.id, kind="DELETE_DATA"))
    audit(db, app, "CONSENT_REVOKED_PROCESSING_BLOCKED")


def cleanup_expired():
    with SessionLocal() as db:
        app_ids = db.scalars(select(Consent.application_id).where(Consent.expires_at <= now(), Consent.revoked_at.is_(None)).distinct()).all()
        for app_id in app_ids:
            app = db.scalar(select(Application).where(Application.id == app_id).with_for_update())
            # A new active grant does not silently extend retention of older uploaded records.
            revoke_data(db, app)
        db.execute(delete(Session).where(Session.expires_at <= now()))
        db.execute(delete(RateBucket).where(RateBucket.expires_at < now()))
        db.execute(delete(Audit).where(Audit.created_at < now() - timedelta(days=settings.audit_retention_days)))
        # Interrupted upload/transcription files have no DB reference. Sweep only generated private filenames.
        referenced = set(db.scalars(select(Document.object_key)))
        cutoff = time.time() - 86400
        if settings.storage_dir.exists():
            for path in settings.storage_dir.iterdir():
                if path.is_file() and path.name not in referenced and path.stat().st_mtime < cutoff:
                    try:
                        storage_path(path.name).unlink(missing_ok=True)
                    except DomainError:
                        continue
        db.commit()


def process_one():
    token = str(uuid4())
    with SessionLocal() as db:
        eligible = or_(Job.status == "QUEUED", (Job.status == "RUNNING") & (Job.lease_until < now()))
        job = db.scalar(select(Job).where(eligible, Job.attempts < 3).order_by(Job.created_at).with_for_update(skip_locked=True).limit(1))
        if not job:
            return False
        result = db.execute(update(Job).where(Job.id == job.id, eligible).values(
            status="RUNNING", lease_token=token, lease_until=now()+timedelta(seconds=settings.model_timeout_seconds+60), attempts=Job.attempts+1))
        if result.rowcount != 1:
            db.rollback()
            return False
        job_id, app_id, kind, document_id = job.id, job.application_id, job.kind, job.document_id
        doc = db.get(Document, document_id) if document_id else None
        object_key = doc.object_key if doc else None
        db.commit()
    extraction, failure = None, None
    try:
        if kind == "OCR":
            extraction = run_model_task("ocr", {"object_key": object_key})
        elif kind == "DELETE_DATA":
            with SessionLocal() as db:
                keys = db.scalars(select(Document.object_key).where(Document.application_id == app_id)).all()
            for key in keys:
                storage_path(key).unlink(missing_ok=True)
    except DomainError as error:
        failure = error.code
    except OSError:
        failure = "STORAGE_CLEANUP_FAILED"
    with SessionLocal() as db:
        app = db.scalar(select(Application).where(Application.id == app_id).with_for_update())
        job = db.get(Job, job_id)
        if not job or job.status != "RUNNING" or job.lease_token != token:
            return True  # Consent revocation/cancellation won the race.
        if kind == "OCR":
            try:
                require_consent(db, app, "DOCUMENT_PROCESSING")
            except DomainError:
                job.status, job.lease_token = "CANCELLED", None
                db.commit()
                return True
            doc = db.get(Document, document_id)
            if failure:
                doc.status = "FAILED"
                app.state = "PROCESSING_FAILED"
            else:
                doc.extraction = extraction
                doc.status = "NEEDS_REVIEW"
                app.state = "NEEDS_REVIEW"
        elif not failure:
            # Delete dependent job links before removing document rows.
            db.execute(update(Job).where(Job.application_id == app_id).values(document_id=None))
            db.execute(delete(Document).where(Document.application_id == app_id))
        job.status = "FAILED" if failure else "SUCCEEDED"
        job.error_code = failure
        job.lease_token = None
        app.version += 1
        audit(db, app, f"{kind}_{job.status}")
        db.commit()
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    while True:
        cleanup_expired()
        processed = process_one()
        if args.once:
            return
        if not processed:
            time.sleep(2)


if __name__ == "__main__":
    main()
