import hashlib
import hmac
import secrets
from datetime import timedelta
from fastapi import Depends, Request, Response
from argon2 import PasswordHasher
from sqlalchemy import select
from .config import settings
from .db import get_db
from .models import Session, User, now
from .errors import DomainError

COOKIE = "loansaathi_real_session"
hasher = PasswordHasher(time_cost=2, memory_cost=32768, parallelism=2)
DUMMY_HASH = hasher.hash("not-a-real-user-password")


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def csrf_for(token: str):
    return hmac.new(token.encode(), b"loansaathi-real-csrf-v1", hashlib.sha256).hexdigest()


def issue_session(db, user, response: Response):
    token = secrets.token_urlsafe(32)
    csrf = csrf_for(token)
    db.add(Session(token_hash=digest(token), user_id=user.id, csrf_hash=digest(csrf),
                   expires_at=now() + timedelta(hours=settings.session_hours)))
    response.set_cookie(COOKIE, token, httponly=True, secure=settings.cookie_secure,
                        samesite="lax", path="/api/real/v1", max_age=settings.session_hours * 3600)
    return {"user": public_user(user), "csrf_token": csrf}


def public_user(user):
    return {"id": user.id, "name": user.name, "email": user.email, "locale": user.locale}


def current_user(request: Request, db=Depends(get_db)):
    token = request.cookies.get(COOKIE, "")
    session = db.get(Session, digest(token)) if token else None
    if not session or session.expires_at <= now():
        raise DomainError("UNAUTHENTICATED", "Sign in to your real-user account.", 401)
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        supplied = request.headers.get("x-csrf-token", "")
        if not hmac.compare_digest(digest(supplied), session.csrf_hash):
            raise DomainError("CSRF_FAILED", "Refresh your session and retry the action.", 403)
    return db.get(User, session.user_id)


def owner_application(db, user, app_id, lock=False):
    from .models import Application
    query = select(Application).where(Application.id == app_id, Application.user_id == user.id)
    if lock:
        query = query.with_for_update()
    app = db.scalar(query)
    if not app:
        raise DomainError("NOT_FOUND", "Application not found.", 404)
    return app
