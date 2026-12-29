"""Application configuration loaded exclusively from environment variables."""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
import os
from pathlib import Path
import secrets

logger = logging.getLogger("soulscript.config")


def _parse_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


def _resolve_session_secret() -> str:
    """Resolve session signing secret without hardcoded literal fallbacks."""
    env_secret = os.getenv("SESSION_SECRET", "").strip()
    if env_secret:
        return env_secret

    secret_file = os.getenv("SESSION_SECRET_FILE", "").strip()
    if secret_file:
        path = Path(secret_file)
        if path.is_file():
            content = path.read_text(encoding="utf-8").strip()
            if content:
                return content

    # Ephemeral fallback for single-instance Render free tier / local testing.
    # Sessions invalidate across restarts unless SESSION_SECRET is configured.
    logger.warning(
        "SESSION_SECRET is not set; generating an ephemeral per-process secret. "
        "Configure SESSION_SECRET in production for persistent sessions across restarts."
    )
    return secrets.token_hex(32)


@dataclass(frozen=True)
class Settings:
    app_name: str = "SoulScript API"
    environment: str = field(default_factory=lambda: os.getenv("ENVIRONMENT", "production").strip().lower())
    static_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv("STATIC_DIR", str(Path(__file__).resolve().parent.parent / "static"))
        ).resolve()
    )
    allowed_origins: list[str] = field(default_factory=list)
    public_base_url: str = field(default_factory=lambda: os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/"))

    # Compilation & upload guardrails
    max_glyphs_per_request: int = 450
    max_stroke_points: int = 12000
    max_image_base64_bytes: int = 2_500_000
    max_sheet_upload_bytes: int = 10 * 1024 * 1024
    max_sheet_pixels: int = 36_000_000
    max_concurrent_compiles: int = 2

    # Rate limits (requests per minute per client IP)
    rate_limit_enabled: bool = True
    rate_limit_compile_rpm: int = 25
    rate_limit_scan_rpm: int = 20
    rate_limit_api_rpm: int = 180

    # Optional OAuth 2.0 (Google / GitHub) — cleanly inactive unless configured
    session_secret: str = field(default_factory=_resolve_session_secret)
    session_ttl_seconds: int = 60 * 60 * 24 * 7  # 7 days
    database_path: Path = field(
        default_factory=lambda: Path(
            os.getenv("DATABASE_PATH", str(Path(__file__).resolve().parent.parent / "data" / "soulscript.db"))
        ).resolve()
    )
    google_client_id: str = field(default_factory=lambda: os.getenv("GOOGLE_CLIENT_ID", "").strip())
    google_client_secret: str = field(default_factory=lambda: os.getenv("GOOGLE_CLIENT_SECRET", "").strip())
    github_client_id: str = field(default_factory=lambda: os.getenv("GITHUB_CLIENT_ID", "").strip())
    github_client_secret: str = field(default_factory=lambda: os.getenv("GITHUB_CLIENT_SECRET", "").strip())

    @property
    def google_oauth_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def github_oauth_enabled(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret)

    @property
    def enabled_oauth_providers(self) -> list[str]:
        providers: list[str] = []
        if self.google_oauth_enabled:
            providers.append("google")
        if self.github_oauth_enabled:
            providers.append("github")
        return providers

    @property
    def oauth_enabled(self) -> bool:
        return len(self.enabled_oauth_providers) > 0


def load_settings() -> Settings:
    raw_origins = os.getenv("ALLOWED_ORIGINS", "").strip()
    env = os.getenv("ENVIRONMENT", "production").strip().lower()
    if raw_origins:
        origins = [o for o in _parse_csv(raw_origins) if o != "*"]
    elif env in {"development", "dev", "test"}:
        origins = [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        ]
    else:
        render_url = os.getenv("RENDER_EXTERNAL_URL", "").strip().rstrip("/")
        origins = [render_url] if render_url else []

    public_url = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if not public_url:
        public_url = os.getenv("RENDER_EXTERNAL_URL", "").strip().rstrip("/")

    rate_limit_enabled = os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower() not in {"0", "false", "no"}

    return Settings(
        environment=env,
        allowed_origins=origins,
        public_base_url=public_url,
        rate_limit_enabled=rate_limit_enabled,
        max_concurrent_compiles=max(1, int(os.getenv("MAX_CONCURRENT_COMPILES", "2"))),
    )
