import hashlib
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from uuid import uuid4
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm.exc import StaleDataError
from .api import router
from .config import settings
from .db import SessionLocal
from .errors import DomainError
from .models import RateBucket, User, now
from .providers import availability


class BodyLimitMiddleware:
    """Bound the entire request body before multipart parsing, including chunked uploads."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("method") in {"GET", "HEAD", "OPTIONS"}:
            return await self.app(scope, receive, send)
        chunks, size = [], 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            size += len(message.get("body", b""))
            if size > settings.upload_max_bytes + 65536:
                response = JSONResponse({"code": "BODY_TOO_LARGE", "message": "Request body exceeds the upload limit.",
                                         "request_id": str(uuid4()), "field_errors": {}}, status_code=413)
                return await response(scope, receive, send)
            chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                break
        delivered = False

        async def buffered_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": b"".join(chunks), "more_body": False}
            return await receive()
        await self.app(scope, buffered_receive, send)


app = FastAPI(title="LoanSaathi real-user API", version="1.0.0",
              description="Local document processing, voice intake, cash-flow screening and completed applications. No lender approval or money movement.")
app.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins, allow_credentials=True,
                   allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
                   allow_headers=["Content-Type", "X-CSRF-Token", "Idempotency-Key"])
app.add_middleware(BodyLimitMiddleware)


def error_response(request, code, message, status, fields=None):
    return JSONResponse({"code": code, "message": message, "request_id": getattr(request.state, "request_id", str(uuid4())),
                         "field_errors": fields or {}}, status_code=status)


@app.middleware("http")
async def request_controls(request: Request, call_next):
    request.state.request_id = str(uuid4())
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        if not origin and request.headers.get("referer"):
            p = urlparse(request.headers.get("referer"))
            if p.scheme and p.netloc:
                origin = f"{p.scheme}://{p.netloc}"
        if not origin and request.headers.get("x-forwarded-host"):
            proto = request.headers.get("x-forwarded-proto", "http")
            origin = f"{proto}://{request.headers.get('x-forwarded-host')}"
        client_host = request.client.host if request.client else None
        if not origin and client_host in {"127.0.0.1", "::1", "localhost", "testclient"}:
            origin = "http://127.0.0.1:3000"

        if origin not in settings.allowed_origins:
            return error_response(request, "ORIGIN_REJECTED", "Send a request from a configured application origin.", 403)

    if request.url.path.startswith("/api/") and request.method != "OPTIONS":
        auth_route = request.url.path.startswith("/api/real/v1/auth/") and request.method == "POST"
        model_route = any(word in request.url.path for word in ("/voice", "/speech", "/assistant/", "/extract-with-ai", "/guidance", "/search", "/cashflow-explanation"))
        limit = 10 if auth_route else 12 if model_route else 180
        ip = request.client.host if request.client else "unknown"
        bucket = int(time.time() // 60)
        # Do not trust forwarded IP headers from arbitrary clients.
        key = hashlib.sha256(f"{ip}:{auth_route}:{model_route}:{bucket}".encode()).hexdigest()
        try:
            with SessionLocal() as db:
                updated = db.execute(update(RateBucket).where(RateBucket.key == key).values(count=RateBucket.count+1))
                if not updated.rowcount:
                    db.add(RateBucket(key=key, count=1, expires_at=now()+timedelta(minutes=2)))
                db.commit()
                count = db.scalar(select(RateBucket.count).where(RateBucket.key == key))
                if count > limit:
                    response = error_response(request, "RATE_LIMITED", "Too many requests. Retry after a minute.", 429)
                    response.headers["Retry-After"] = "60"
                    return response
        except IntegrityError:
            return error_response(request, "RATE_LIMITED", "Concurrent request; retry shortly.", 429)
        except OperationalError:
            return error_response(request, "DATABASE_UNAVAILABLE", "Database is unavailable or migrations are missing.", 503)
    response = await call_next(request)
    response.headers.update({"X-Request-ID": request.state.request_id, "Cache-Control": "no-store",
                             "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})
    return response


@app.exception_handler(DomainError)
async def domain_error(request, exc):
    return error_response(request, exc.code, exc.message, exc.status, exc.fields)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # Never echo passwords, document text or audio request bodies in errors.
    fields = {".".join(str(p) for p in e["loc"]): e["msg"] for e in exc.errors()}
    return error_response(request, "VALIDATION_ERROR", "Check the submitted fields.", 400, fields)


@app.exception_handler(StaleDataError)
async def stale_error(request, exc):
    return error_response(request, "STALE_VERSION", "The application changed. Reload and retry.", 409)


@app.exception_handler(IntegrityError)
async def conflict_error(request, exc):
    return error_response(request, "CONFLICT", "This operation conflicts with an existing record. Reload and retry.", 409)


@app.exception_handler(OperationalError)
async def database_error(request, exc):
    return error_response(request, "DATABASE_UNAVAILABLE", "Database operation failed. Check the database service.", 503)


@app.exception_handler(Exception)
async def unexpected_error(request, exc):
    return error_response(request, "INTERNAL_ERROR", "The operation failed. Use the request ID when investigating.", 500)


@app.get("/health/live")
def live():
    return {"status": "alive", "service": "loansaathi-real", "demo_modified": False}


@app.get("/health/ready")
def ready():
    try:
        with SessionLocal() as db:
            db.execute(select(User.id).limit(1))
        settings.storage_dir.mkdir(parents=True, exist_ok=True)
        check = settings.storage_dir / f".health-{uuid4()}"
        try:
            check.write_text("ready")
        finally:
            check.unlink(missing_ok=True)
        return {"status": "ready", "database": "postgresql" if settings.database_url.startswith("postgresql") else "sqlite_local_single_worker",
                "ai_readiness": "Check /health/providers; core readiness does not imply model availability."}
    except Exception:
        return JSONResponse({"status": "not_ready", "message": "Run migrations and check database/private storage."}, status_code=503)


@app.get("/health/providers")
def providers():
    result = availability()
    result["nemotron"] = {"configured": bool(settings.nemotron_api_key.get_secret_value()),
                          "model": settings.nemotron_model,
                          "transport": "openai_compatible"}
    import httpx
    try:
        with httpx.Client(timeout=2, trust_env=False) as client:
            response = client.get(settings.ollama_url + "/api/tags")
            response.raise_for_status()
            installed = {m["name"] for m in response.json().get("models", [])}
            result["llm"]["status"] = "ready" if settings.ollama_model in installed else "model_missing"
    except (httpx.HTTPError, ValueError, KeyError):
        result["llm"]["status"] = "runtime_unavailable"
    return result


app.include_router(router)

from pathlib import Path
from fastapi.staticfiles import StaticFiles

app.mount("/", StaticFiles(directory=Path(__file__).with_name("portal"), html=True), name="portal")
