"""Tests for optional OAuth 2.0 BFF, CSRF protection, PII masking, and per-user preference isolation."""

from __future__ import annotations

import time

from fastapi.testclient import TestClient

from app.auth import PreferencesStore
from app.config import Settings
from app.main import create_app
from app.security import generate_csrf_token, sign_payload


def test_oauth_disabled_does_not_interfere_with_anonymous_users(client: TestClient):
    cfg = client.get("/api/auth/config")
    assert cfg.status_code == 200
    assert cfg.json() == {"oauth_enabled": False, "providers": []}

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["authenticated"] is False
    assert me.json()["oauth_enabled"] is False

    # Login endpoint cleanly returns 404 when disabled
    assert client.get("/api/auth/login/google", follow_redirects=False).status_code == 404

    # Preferences cloud endpoint returns 404 when disabled
    assert client.put("/api/preferences", json={"theme": "dark"}).status_code == 404


def test_oauth_enabled_login_pkce_csrf_and_user_isolation(tmp_path):
    secret = "test-ephemeral-secret-for-unit-tests-only-32bytes"
    db_path = tmp_path / "oauth_users.db"
    settings = Settings(
        environment="test",
        public_base_url="http://127.0.0.1:8000",
        rate_limit_enabled=False,
        database_path=db_path,
        session_secret=secret,
        google_client_id="g-id",
        google_client_secret="g-secret",
        github_client_id="gh-id",
        github_client_secret="gh-secret",
    )
    app = create_app(settings)
    client = TestClient(app)

    # 1. Config advertises both providers
    cfg = client.get("/api/auth/config").json()
    assert cfg["oauth_enabled"] is True
    assert set(cfg["providers"]) == {"google", "github"}

    # 2. Login starts PKCE flow and sets HttpOnly state cookie
    login = client.get("/api/auth/login/google", follow_redirects=False)
    assert login.status_code == 302
    loc = login.headers["location"]
    assert "accounts.google.com" in loc
    assert "code_challenge_method=S256" in loc
    assert "soulscript_oauth_state" in login.cookies

    # 3. Seed two distinct users directly in PreferencesStore and verify strict isolation
    store = PreferencesStore(db_path)
    user_a = store.upsert_user("google", "sub-a", "Alice", "alice.dev@example.com", "https://lh3.googleusercontent.com/a.png")
    user_b = store.upsert_user("github", "sub-b", "Bob", "bob.smith@example.com", "https://avatars.githubusercontent.com/b.png")

    def make_client_for(user_id: str, provider: str) -> tuple[TestClient, str]:
        c = TestClient(app)
        token = sign_payload({"sub": user_id, "provider": provider, "exp": int(time.time()) + 3600}, secret)
        csrf = generate_csrf_token()
        c.cookies.set("soulscript_session", token)
        c.cookies.set("soulscript_csrf", csrf)
        return c, csrf

    client_a, csrf_a = make_client_for(user_a.id, "google")
    client_b, csrf_b = make_client_for(user_b.id, "github")

    # 4. PII email masking on /api/auth/me
    me_a = client_a.get("/api/auth/me").json()
    assert me_a["authenticated"] is True
    assert me_a["user"]["display_name"] == "Alice"
    assert me_a["user"]["email_masked"] == "a***v@example.com"
    assert "alice.dev@example.com" not in str(me_a)

    # 5. CSRF is strictly enforced on PUT /api/preferences
    no_csrf = client_a.put("/api/preferences", json={"theme": "dark", "stroke_width": 24})
    assert no_csrf.status_code == 403

    # 6. User A saves dark theme + 26px stroke; User B saves light theme + 12px stroke
    ok_a = client_a.put(
        "/api/preferences",
        json={"theme": "dark", "stroke_width": 26, "nib_style": "calligraphy"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert ok_a.status_code == 200

    ok_b = client_b.put(
        "/api/preferences",
        json={"theme": "light", "stroke_width": 12, "nib_style": "mono"},
        headers={"X-CSRF-Token": csrf_b},
    )
    assert ok_b.status_code == 200

    # Verify strict data isolation between User A and User B
    assert client_a.get("/api/auth/me").json()["preferences"]["stroke_width"] == 26
    assert client_b.get("/api/auth/me").json()["preferences"]["stroke_width"] == 12

    # 7. Tampered session cookie fails closed
    tampered = TestClient(app)
    tampered.cookies.set("soulscript_session", "invalid.signature")
    assert tampered.get("/api/auth/me").json()["authenticated"] is False

    # 8. Logout enforces CSRF and returns Clear-Site-Data
    assert client_a.post("/api/auth/logout").status_code == 403
    out_a = client_a.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a})
    assert out_a.status_code == 200
    assert '"cookies"' in out_a.headers.get("clear-site-data", "")
