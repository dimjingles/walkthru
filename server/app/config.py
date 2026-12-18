"""Settings, all from environment variables so the same image runs locally and in the cloud."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    return default if v is None else v.strip().lower() in ("1", "true", "yes", "on")


@dataclass
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("WALKTHRU_DATA", "data")).resolve())
    database_url: str = field(default_factory=lambda: os.environ.get("DATABASE_URL", ""))
    public_url: str = field(default_factory=lambda: os.environ.get("WALKTHRU_PUBLIC_URL", "http://localhost:8000"))
    # "local" keeps files under data_dir; "s3" uses any S3-compatible store (Cloudflare R2, AWS S3)
    storage: str = field(default_factory=lambda: os.environ.get("WALKTHRU_STORAGE", "local"))
    s3_bucket: str = field(default_factory=lambda: os.environ.get("WALKTHRU_S3_BUCKET", ""))
    s3_endpoint: str = field(default_factory=lambda: os.environ.get("WALKTHRU_S3_ENDPOINT", ""))
    # run processing jobs in a thread inside the API process (handy locally); production runs `python -m app.worker`
    inline_worker: bool = field(default_factory=lambda: _bool("WALKTHRU_INLINE_WORKER", True))
    # splat trainer: brush | opensplat | command | remote | none (see pipeline/splat.py); empty = decide from env
    splat_backend: str = field(default_factory=lambda: os.environ.get("WALKTHRU_SPLAT_BACKEND", ""))
    cors_origins: list[str] = field(default_factory=lambda: [o for o in os.environ.get(
        "WALKTHRU_CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",") if o])
    max_file_bytes: int = field(default_factory=lambda: int(os.environ.get("WALKTHRU_MAX_FILE_MB", "200")) * 1024 * 1024)
    max_listing_bytes: int = field(default_factory=lambda: int(os.environ.get("WALKTHRU_MAX_LISTING_GB", "8")) * 1024 ** 3)
    token_days: int = field(default_factory=lambda: int(os.environ.get("WALKTHRU_TOKEN_DAYS", "90")))
    job_attempts: int = 3
    # signs owner tour links; set WALKTHRU_SECRET in production (otherwise one is made and kept in data_dir)
    secret: str = field(default_factory=lambda: os.environ.get("WALKTHRU_SECRET", ""))
    view_link_hours: int = field(default_factory=lambda: int(os.environ.get("WALKTHRU_VIEW_LINK_HOURS", "24")))

    def signing_key(self) -> bytes:
        if self.secret:
            return self.secret.encode()
        f = self.data_dir / "secret.key"
        if not f.exists():
            import secrets
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(secrets.token_hex(32))
            f.chmod(0o600)
        return f.read_text().strip().encode()

    @property
    def db_url(self) -> str:
        return self.database_url or f"sqlite:///{self.data_dir / 'walkthru.db'}"


settings = Settings()


def reload_settings() -> Settings:
    """Re-read the environment (tests change it between cases)."""
    global settings
    settings = Settings()
    return settings
