FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /service
COPY requirements.lock ./
RUN pip install --no-cache-dir -r requirements.lock
COPY app ./app
COPY migrations ./migrations
COPY alembic.ini ./
RUN useradd --uid 10001 --create-home api && mkdir -p /service/data/private /service/models && chown -R api:api /service
USER api
CMD ["sh", "-c", "alembic upgrade head && (python -m app.worker &) && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000} --no-access-log"]
