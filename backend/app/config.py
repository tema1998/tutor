from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(BACKEND_DIR / ".env", ROOT_DIR / ".env"), extra="ignore")

    app_name: str = "Skillio"
    environment: str = "development"
    database_url: str = "postgresql+asyncpg://app:app@localhost:5432/app"
    secret_key: str = "change-me-in-production"
    access_token_minutes: int = 15
    refresh_token_days: int = 30
    cookie_secure: bool = False
    google_client_id: str = ""
    terms_version: str = "2026-01-01"
    admin_email: str = ""
    admin_login: str = ""
    admin_password: str = ""
    public_url: str = "http://localhost:5173"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_ssl: bool = False
    email_token_hours: int = 24
    # false = register marks email verified, skips the letter and logs the user in immediately
    email_verification: bool = True
    reset_token_minutes: int = 30
    rate_limit_enabled: bool = True
    max_body_bytes: int = 64 * 1024
    trusted_hosts: str = ""
    max_failed_logins: int = 5
    lockout_minutes: int = 15
    max_sessions: int = 10
    b2_endpoint_url: str = ""
    b2_key_id: str = ""
    b2_application_key: str = ""
    b2_bucket: str = ""
    max_avatar_bytes: int = 256 * 1024
    max_parse_file_bytes: int = 20 * 1024 * 1024
    worker_queues: str = ""
    worker_concurrency: int = 4
    worker_poll_seconds: float = 1.0
    worker_shutdown_seconds: float = 25
    jobs_keep_days: int = 7
    failed_jobs_keep_days: int = 30
    activity_keep_days: int = 400
    # bepaid | fake | "" (= fake in development, billing disabled in production)
    billing_provider: str = ""
    billing_currency: str = "BYN"
    billing_reminder_days: int = 3
    bepaid_shop_id: str = ""
    bepaid_secret_key: str = ""
    bepaid_test: bool = True
    bepaid_checkout_url: str = "https://checkout.bepaid.by"
    bepaid_gateway_url: str = "https://gateway.bepaid.by"
    # AI explanations: "" = demo stub in development, disabled in production (add a provider in app/ai.py)
    ai_provider: str = ""
    # Groq (OpenAI-compatible): AI_PROVIDER=groq for explanations; the key alone enables AI task rewriting in the admin
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    groq_vision_model: str = "qwen/qwen3.8-27b"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    # cap on completion tokens per call; Groq's free tier allows 8000 tokens/min per request (prompt + this) — use ~5000
    groq_max_tokens: int = 16000
    max_children: int = 5

    @property
    def payment_provider(self) -> str:
        return self.billing_provider or ("" if self.is_prod else "fake")

    @property
    def ai(self) -> str:
        return self.ai_provider or ("" if self.is_prod else "stub")

    @property
    def b2_region(self) -> str:
        host = self.b2_endpoint_url.split("//")[-1]
        parts = host.split(".")
        return parts[1] if len(parts) > 2 and parts[0] == "s3" else "us-east-1"

    @property
    def is_prod(self) -> bool:
        return self.environment == "production"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.is_prod and s.secret_key == "change-me-in-production":
        raise RuntimeError("SECRET_KEY must be set in production")
    if s.is_prod and len(s.secret_key) < 32:
        raise RuntimeError("SECRET_KEY must be at least 32 characters in production")
    if s.is_prod and s.billing_provider == "fake":
        raise RuntimeError("BILLING_PROVIDER=fake grants paid plans for free and is not allowed in production")
    if s.billing_provider == "bepaid" and not (s.bepaid_shop_id and s.bepaid_secret_key):
        raise RuntimeError("BEPAID_SHOP_ID and BEPAID_SECRET_KEY must be set for BILLING_PROVIDER=bepaid")
    return s
