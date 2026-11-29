from pathlib import Path
import os
import shutil
import sys
from urllib.parse import urlparse

from pydantic import field_validator
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "sqlite:///./data/loansaathi.db"
    storage_dir: Path = Path("./data/private")
    allowed_origins: list[str] = [
        "http://127.0.0.1:3000", "http://localhost:3000",
        "http://127.0.0.1:3001", "http://localhost:3001",
        "http://127.0.0.1:3002", "http://localhost:3002",
        "http://127.0.0.1:8000", "http://localhost:8000", "http://testserver"
    ]
    cookie_secure: bool = False
    session_hours: int = 24
    upload_max_bytes: int = 10 * 1024 * 1024
    max_pdf_pages: int = 30
    consent_days: int = 7
    audit_retention_days: int = 30
    tesseract_cmd: str = shutil.which("tesseract") or (
        str(Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Tesseract-OCR/tesseract.exe")
        if os.name == "nt" else "tesseract")
    ocr_languages: str = "eng+hin"
    whisper_model_path: str = ("./models/whisper-small" if Path("./models/whisper-small/model.bin").is_file()
                               else "./models/whisper-base")
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen2.5:0.5b"
    embedding_model_path: str = "./models/multilingual-e5-small"
    piper_cmd: str = shutil.which("piper") or str(Path(sys.executable).with_name("piper.exe" if os.name == "nt" else "piper"))
    tts_voice_en: str = "./models/voices/en/en_US/lessac/medium/en_US-lessac-medium.onnx"
    tts_voice_hi: str = "./models/voices/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx"
    model_timeout_seconds: int = 120
    generation_timeout_seconds: int = 300
    hf_token: SecretStr = SecretStr("")
    hf_model: str = "moonshotai/Kimi-K3:deepinfra"
    hf_timeout_seconds: int = 90
    nemotron_api_key: SecretStr = SecretStr("")
    nemotron_base_url: str = "https://integrate.api.nvidia.com/v1"
    nemotron_model: str = "nvidia/nemotron-3.5-lightning-30b-a3b"
    nemotron_timeout_seconds: int = 45

    @field_validator("ollama_url")
    @classmethod
    def local_inference_only(cls, value: str) -> str:
        parsed = urlparse(value)
        if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "ollama", "host.docker.internal"}:
            raise ValueError("Only a local HTTP model server is supported.")
        return value.rstrip("/")

    @field_validator("nemotron_base_url")
    @classmethod
    def safe_nemotron_base_url(cls, value: str) -> str:
        parsed = urlparse(value)
        if parsed.scheme != "https" and not (
            parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "host.docker.internal"}
        ):
            raise ValueError("Nemotron API must use HTTPS or a local HTTP endpoint.")
        return value.rstrip("/")


settings = Settings()
