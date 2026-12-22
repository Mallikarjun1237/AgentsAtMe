from __future__ import annotations

import secrets
from pathlib import Path
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


_ROOT_DIR = _project_root()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SOVEREIGNFORGE_",
        env_file=(_ROOT_DIR / ".env", _ROOT_DIR / "backend" / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "SovereignForge Control Plane"
    app_version: str = "0.1.0"
    base_dir: Path = _ROOT_DIR
    data_dir: Path | None = None
    legal_dir: Path | None = None
    database_url: str | None = None
    secret_key: str | None = None
    airgap_mode: bool = True
    ollama_base_url: str = "http://127.0.0.1:11434"
    default_ollama_model: str = "qwen3:8b"
    heartbeat_lease_seconds: int = 15
    token_expire_minutes: int = 60 * 24 * 7

    # SMTP Email OTP Delivery (configured in .env)
    smtp_host: str = Field(
        default="smtp.gmail.com",
        validation_alias=AliasChoices("SOVEREIGNFORGE_SMTP_HOST", "SMTP_HOST", "MAIL_SERVER", "EMAIL_HOST"),
    )
    smtp_port: int = Field(
        default=587,
        validation_alias=AliasChoices("SOVEREIGNFORGE_SMTP_PORT", "SMTP_PORT", "MAIL_PORT", "EMAIL_PORT"),
    )
    smtp_username: str = Field(
        default="",
        validation_alias=AliasChoices(
            "SOVEREIGNFORGE_SMTP_USER",
            "SOVEREIGNFORGE_SMTP_USERNAME",
            "SMTP_USER",
            "SMTP_USERNAME",
            "SMTP_EMAIL",
            "EMAIL_USER",
            "MAIL_USERNAME",
            "EMAIL",
        ),
    )
    smtp_password: str = Field(
        default="",
        validation_alias=AliasChoices(
            "SOVEREIGNFORGE_SMTP_PASSWORD",
            "SMTP_PASSWORD",
            "SMTP_PASS",
            "EMAIL_PASSWORD",
            "EMAIL_PASS",
            "MAIL_PASSWORD",
            "APP_PASSWORD",
        ),
    )
    smtp_from_email: str = Field(
        default="",
        validation_alias=AliasChoices(
            "SOVEREIGNFORGE_SMTP_FROM",
            "SMTP_FROM",
            "SMTP_FROM_EMAIL",
            "MAIL_FROM",
            "EMAIL_FROM",
        ),
    )
    smtp_from_name: str = Field(
        default="SovereignForge Security",
        validation_alias=AliasChoices("SOVEREIGNFORGE_SMTP_FROM_NAME", "SMTP_FROM_NAME"),
    )
    smtp_use_tls: bool = Field(
        default=True,
        validation_alias=AliasChoices("SOVEREIGNFORGE_SMTP_USE_TLS", "SMTP_USE_TLS"),
    )
    smtp_use_ssl: bool = Field(
        default=False,
        validation_alias=AliasChoices("SOVEREIGNFORGE_SMTP_USE_SSL", "SMTP_USE_SSL"),
    )
    otp_dev_fallback: bool = Field(
        default=False,
        validation_alias=AliasChoices("SOVEREIGNFORGE_OTP_DEV_FALLBACK", "OTP_DEV_FALLBACK"),
    )

    @property
    def smtp_configured(self) -> bool:
        return bool(
            self.smtp_host.strip()
            and self.smtp_username.strip()
            and self.smtp_password.strip()
        )

    @property
    def resolved_smtp_from_email(self) -> str:
        return (self.smtp_from_email or self.smtp_username).strip()

    @property
    def resolved_data_dir(self) -> Path:
        path = self.data_dir if self.data_dir else self.base_dir / "data"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def resolved_legal_dir(self) -> Path:
        return self.legal_dir if self.legal_dir else self.base_dir / "legal"

    @property
    def resolved_uploads_dir(self) -> Path:
        path = self.resolved_data_dir / "uploads"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def resolved_duckdb_dir(self) -> Path:
        path = self.resolved_data_dir / "duckdb"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        db_file = self.resolved_data_dir / "sovereignforge.db"
        return f"sqlite+aiosqlite:///{db_file.as_posix()}"

    @property
    def resolved_secret_key(self) -> str:
        if self.secret_key:
            return self.secret_key
        key_file = self.resolved_data_dir / ".secret.key"
        if key_file.exists():
            return key_file.read_text(encoding="utf-8").strip()
        generated = secrets.token_urlsafe(48)
        key_file.write_text(generated, encoding="utf-8")
        return generated


settings = Settings()
