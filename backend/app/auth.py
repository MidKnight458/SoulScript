"""Optional OAuth 2.0 + PKCE BFF (Google & GitHub) and parameterized SQLite preferences store."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import secrets
import sqlite3
import threading
import time
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
import httpx

from .config import Settings
from .schemas import UserPreferences
from .security import (
    cookie_name,
    generate_csrf_token,
    is_https_request,
    mask_email,
    sign_payload,
    validate_csrf,
    verify_signed_payload,
)


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    provider: str
    display_name: str
    email: str | None
    avatar_url: str | None


class PreferencesStore:
    """Thread-safe parameterized SQLite persistence for optional OAuth users and preferences."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.Lock()
        self._initialized = False

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        return conn

    def _ensure_schema(self, conn: sqlite3.Connection) -> None:
        if self._initialized:
            return
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                provider_sub TEXT NOT NULL,
                display_name TEXT NOT NULL,
                email TEXT,
                avatar_url TEXT,
                updated_at INTEGER NOT NULL,
                UNIQUE(provider, provider_sub)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_preferences (
                user_id TEXT PRIMARY KEY,
                preferences_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
            )
            """
        )
        conn.commit()
        self._initialized = True

    def upsert_user(
        self,
        provider: str,
        provider_sub: str,
        display_name: str,
        email: str | None,
        avatar_url: str | None,
    ) -> AuthenticatedUser:
        user_id = f"{provider}:{provider_sub}"
        safe_avatar = avatar_url if (avatar_url and avatar_url.startswith("https://")) else None
        safe_name = (display_name or "Usuario").strip()[:60]
        now = int(time.time())
        with self._lock:
            with self._connect() as conn:
                self._ensure_schema(conn)
                conn.execute(
                    """
                    INSERT INTO users (user_id, provider, provider_sub, display_name, email, avatar_url, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET
                        display_name = excluded.display_name,
                        email = excluded.email,
                        avatar_url = excluded.avatar_url,
                        updated_at = excluded.updated_at
                    """,
                    (user_id, provider, provider_sub, safe_name, email, safe_avatar, now),
                )
                conn.commit()
        return AuthenticatedUser(
            id=user_id,
            provider=provider,
            display_name=safe_name,
            email=email,
            avatar_url=safe_avatar,
        )

    def get_user(self, user_id: str) -> AuthenticatedUser | None:
        with self._lock:
            with self._connect() as conn:
                self._ensure_schema(conn)
                row = conn.execute(
                    "SELECT user_id, provider, display_name, email, avatar_url FROM users WHERE user_id = ?",
                    (user_id,),
                ).fetchone()
        if not row:
            return None
        return AuthenticatedUser(
            id=row["user_id"],
            provider=row["provider"],
            display_name=row["display_name"],
            email=row["email"],
            avatar_url=row["avatar_url"],
        )

    def get_preferences(self, user_id: str) -> UserPreferences | None:
        with self._lock:
            with self._connect() as conn:
                self._ensure_schema(conn)
                row = conn.execute(
                    "SELECT preferences_json FROM user_preferences WHERE user_id = ?",
                    (user_id,),
                ).fetchone()
        if not row:
            return None
        try:
            return UserPreferences.model_validate(json.loads(row["preferences_json"]))
        except Exception:
            return None

    def save_preferences(self, user_id: str, prefs: UserPreferences) -> UserPreferences:
        now = int(time.time())
        serialized = prefs.model_dump_json()
        with self._lock:
            with self._connect() as conn:
                self._ensure_schema(conn)
                conn.execute(
                    """
                    INSERT INTO user_preferences (user_id, preferences_json, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET
                        preferences_json = excluded.preferences_json,
                        updated_at = excluded.updated_at
                    """,
                    (user_id, serialized, now),
                )
                conn.commit()
        return prefs


def _pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _callback_url(request: Request, settings: Settings, provider: str) -> str:
    if settings.public_base_url:
        return f"{settings.public_base_url}/api/auth/callback/{provider}"
    return str(request.base_url).rstrip("/") + f"/api/auth/callback/{provider}"


def _set_auth_cookies(
    response: Response,
    user: AuthenticatedUser,
    settings: Settings,
    https: bool,
) -> str:
    session_token = sign_payload(
        {
            "sub": user.id,
            "provider": user.provider,
            "exp": int(time.time()) + settings.session_ttl_seconds,
        },
        settings.session_secret,
    )
    csrf_token = generate_csrf_token()

    response.set_cookie(
        key=cookie_name("soulscript_session", https),
        value=session_token,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        secure=https,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        key=cookie_name("soulscript_csrf", https),
        value=csrf_token,
        max_age=settings.session_ttl_seconds,
        httponly=False,
        secure=https,
        samesite="lax",
        path="/",
    )
    return csrf_token


def _current_session_user_id(request: Request, settings: Settings) -> str | None:
    https = is_https_request(request)
    token = request.cookies.get(cookie_name("soulscript_session", https))
    if not token:
        return None
    data = verify_signed_payload(token, settings.session_secret)
    if not data or not isinstance(data.get("sub"), str):
        return None
    return data["sub"]


def build_auth_router(settings: Settings, store: PreferencesStore) -> APIRouter:
    router = APIRouter(prefix="/api", tags=["auth"])

    @router.get("/auth/config")
    def auth_config():
        return {
            "oauth_enabled": settings.oauth_enabled,
            "providers": settings.enabled_oauth_providers,
        }

    @router.get("/auth/me")
    def auth_me(request: Request):
        if not settings.oauth_enabled:
            return {
                "oauth_enabled": False,
                "authenticated": False,
                "user": None,
                "preferences": None,
            }

        user_id = _current_session_user_id(request, settings)
        if not user_id:
            return {
                "oauth_enabled": True,
                "authenticated": False,
                "user": None,
                "preferences": None,
            }

        user = store.get_user(user_id)
        if not user:
            return {
                "oauth_enabled": True,
                "authenticated": False,
                "user": None,
                "preferences": None,
            }

        prefs = store.get_preferences(user.id)
        https = is_https_request(request)
        return {
            "oauth_enabled": True,
            "authenticated": True,
            "user": {
                "id": user.id,
                "provider": user.provider,
                "display_name": user.display_name,
                "email_masked": mask_email(user.email),
                "avatar_url": user.avatar_url,
            },
            "preferences": prefs.model_dump() if prefs else None,
            "csrf_cookie_name": cookie_name("soulscript_csrf", https),
        }

    @router.get("/auth/login/{provider}")
    def auth_login(provider: str, request: Request):
        if provider not in settings.enabled_oauth_providers:
            raise HTTPException(status_code=404, detail="Proveedor OAuth no habilitado.")

        state = secrets.token_urlsafe(24)
        verifier = secrets.token_urlsafe(48)
        challenge = _pkce_challenge(verifier)
        redirect_uri = _callback_url(request, settings, provider)

        if provider == "google":
            params = urlencode(
                {
                    "client_id": settings.google_client_id,
                    "redirect_uri": redirect_uri,
                    "response_type": "code",
                    "scope": "openid profile email",
                    "state": state,
                    "code_challenge": challenge,
                    "code_challenge_method": "S256",
                    "prompt": "select_account",
                }
            )
            auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{params}"
        else:
            params = urlencode(
                {
                    "client_id": settings.github_client_id,
                    "redirect_uri": redirect_uri,
                    "scope": "read:user user:email",
                    "state": state,
                    "code_challenge": challenge,
                    "code_challenge_method": "S256",
                }
            )
            auth_url = f"https://github.com/login/oauth/authorize?{params}"

        https = is_https_request(request)
        state_cookie = sign_payload(
            {
                "state": state,
                "verifier": verifier,
                "provider": provider,
                "exp": int(time.time()) + 600,
            },
            settings.session_secret,
        )
        resp = RedirectResponse(url=auth_url, status_code=302)
        resp.set_cookie(
            key=cookie_name("soulscript_oauth_state", https),
            value=state_cookie,
            max_age=600,
            httponly=True,
            secure=https,
            samesite="lax",
            path="/",
        )
        return resp

    @router.get("/auth/callback/{provider}")
    async def auth_callback(provider: str, request: Request, code: str = "", state: str = ""):
        if provider not in settings.enabled_oauth_providers:
            raise HTTPException(status_code=404, detail="Proveedor OAuth no habilitado.")

        https = is_https_request(request)
        state_cookie_key = cookie_name("soulscript_oauth_state", https)
        raw_state_cookie = request.cookies.get(state_cookie_key, "")
        parsed = verify_signed_payload(raw_state_cookie, settings.session_secret)
        if (
            not parsed
            or not code
            or parsed.get("provider") != provider
            or not secrets.compare_digest(str(parsed.get("state", "")), state)
        ):
            raise HTTPException(status_code=400, detail="Estado OAuth inválido o expirado.")

        verifier = str(parsed.get("verifier", ""))
        redirect_uri = _callback_url(request, settings, provider)

        async with httpx.AsyncClient(timeout=15.0) as client:
            if provider == "google":
                token_resp = await client.post(
                    "https://oauth2.googleapis.com/token",
                    data={
                        "client_id": settings.google_client_id,
                        "client_secret": settings.google_client_secret,
                        "code": code,
                        "code_verifier": verifier,
                        "grant_type": "authorization_code",
                        "redirect_uri": redirect_uri,
                    },
                )
                if token_resp.status_code != 200:
                    raise HTTPException(status_code=502, detail="No se pudo completar el inicio de sesión con Google.")
                access_token = token_resp.json().get("access_token", "")
                profile_resp = await client.get(
                    "https://openidconnect.googleapis.com/v1/userinfo",
                    headers={"Authorization": f"Bearer {access_token}"},
                )
                if profile_resp.status_code != 200:
                    raise HTTPException(status_code=502, detail="No se pudo consultar el perfil de Google.")
                prof = profile_resp.json()
                user = store.upsert_user(
                    provider="google",
                    provider_sub=str(prof.get("sub", "")),
                    display_name=str(prof.get("name") or prof.get("given_name") or "Usuario Google"),
                    email=prof.get("email"),
                    avatar_url=prof.get("picture"),
                )
            else:
                token_resp = await client.post(
                    "https://github.com/login/oauth/access_token",
                    headers={"Accept": "application/json"},
                    data={
                        "client_id": settings.github_client_id,
                        "client_secret": settings.github_client_secret,
                        "code": code,
                        "code_verifier": verifier,
                        "redirect_uri": redirect_uri,
                    },
                )
                if token_resp.status_code != 200:
                    raise HTTPException(status_code=502, detail="No se pudo completar el inicio de sesión con GitHub.")
                access_token = token_resp.json().get("access_token", "")
                profile_resp = await client.get(
                    "https://api.github.com/user",
                    headers={
                        "Authorization": f"Bearer {access_token}",
                        "Accept": "application/vnd.github+json",
                    },
                )
                if profile_resp.status_code != 200:
                    raise HTTPException(status_code=502, detail="No se pudo consultar el perfil de GitHub.")
                prof = profile_resp.json()
                user = store.upsert_user(
                    provider="github",
                    provider_sub=str(prof.get("id", "")),
                    display_name=str(prof.get("name") or prof.get("login") or "Usuario GitHub"),
                    email=prof.get("email"),
                    avatar_url=prof.get("avatar_url"),
                )

        resp = RedirectResponse(url="/", status_code=302)
        resp.delete_cookie(key=state_cookie_key, path="/")
        _set_auth_cookies(resp, user, settings, https)
        return resp

    @router.post("/auth/logout")
    def auth_logout(request: Request, response: Response):
        https = is_https_request(request)
        if _current_session_user_id(request, settings) and not validate_csrf(request, https):
            raise HTTPException(status_code=403, detail="Token CSRF inválido.")
        response.delete_cookie(key=cookie_name("soulscript_session", https), path="/")
        response.delete_cookie(key=cookie_name("soulscript_csrf", https), path="/")
        response.headers["Clear-Site-Data"] = '"cookies", "storage", "cache"'
        return {"status": "logged_out"}

    @router.put("/preferences")
    def update_preferences(prefs: UserPreferences, request: Request):
        if not settings.oauth_enabled:
            raise HTTPException(status_code=404, detail="Preferencias en la nube desactivadas.")
        https = is_https_request(request)
        user_id = _current_session_user_id(request, settings)
        if not user_id:
            raise HTTPException(status_code=401, detail="Autenticación requerida.")
        if not validate_csrf(request, https):
            raise HTTPException(status_code=403, detail="Token CSRF inválido.")
        if not store.get_user(user_id):
            raise HTTPException(status_code=401, detail="Sesión inválida.")

        saved = store.save_preferences(user_id, prefs)
        return {"status": "saved", "preferences": saved.model_dump()}

    return router
