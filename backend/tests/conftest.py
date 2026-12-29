"""Shared pytest fixtures for SoulScript backend tests."""

from __future__ import annotations

from pathlib import Path
import secrets

from fastapi.testclient import TestClient
import pytest

from app.config import Settings
from app.main import create_app


@pytest.fixture()
def tmp_db_path(tmp_path: Path) -> Path:
    return tmp_path / "test_soulscript.db"


@pytest.fixture()
def app_anonymous(tmp_db_path: Path):
    settings = Settings(
        environment="test",
        allowed_origins=["http://127.0.0.1:5173"],
        rate_limit_enabled=False,
        database_path=tmp_db_path,
        session_secret=secrets.token_hex(32),
        google_client_id="",
        google_client_secret="",
        github_client_id="",
        github_client_secret="",
    )
    return create_app(settings)


@pytest.fixture()
def client(app_anonymous) -> TestClient:
    return TestClient(app_anonymous)


@pytest.fixture()
def app_with_oauth(tmp_db_path: Path):
    settings = Settings(
        environment="test",
        allowed_origins=["http://127.0.0.1:5173"],
        public_base_url="http://127.0.0.1:8000",
        rate_limit_enabled=False,
        database_path=tmp_db_path,
        session_secret=secrets.token_hex(32),
        google_client_id="test-google-client-id",
        google_client_secret="test-google-client-secret",
        github_client_id="test-github-client-id",
        github_client_secret="test-github-client-secret",
    )
    return create_app(settings)
