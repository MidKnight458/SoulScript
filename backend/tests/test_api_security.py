"""Security, rate-limiting, path traversal, and multi-user concurrency isolation tests."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import secrets

from fastapi.testclient import TestClient
from fontTools.ttLib import TTFont

from app.config import Settings
from app.main import create_app


def _sample_compile_payload(family: str, char: str, space_w: int) -> dict:
    return {
        "letras": [
            {
                "caracter": char,
                "variante": 0,
                "canvas_width": 500,
                "canvas_height": 500,
                "strokes": [
                    {
                        "width": 20,
                        "tool": "pen",
                        "nib": "mono",
                        "angle": 35,
                        "points": [
                            {"x": 150, "y": 380, "pressure": 0.6},
                            {"x": 250, "y": 120, "pressure": 0.7},
                            {"x": 350, "y": 380, "pressure": 0.6},
                        ],
                    }
                ],
            }
        ],
        "metadata": {
            "family_name": family,
            "designer": f"Author {family}",
            "letter_spacing": 55,
            "space_width": space_w,
            "smoothing": 0.5,
            "enable_calt": True,
            "formats": ["otf"],
        },
    }


def test_security_headers_and_fetch_metadata(client: TestClient):
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert resp.headers["cross-origin-opener-policy"] == "same-origin-allow-popups"
    assert resp.headers["cross-origin-resource-policy"] == "same-origin"
    csp = resp.headers["content-security-policy"]
    assert "object-src 'none'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "'unsafe-inline'" not in csp
    assert "'unsafe-eval'" not in csp

    # Cross-site non-navigational API call must be rejected with 403
    blocked = client.post(
        "/api/fonts/compile",
        json=_sample_compile_payload("Evil", "A", 300),
        headers={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"},
    )
    assert blocked.status_code == 403


def test_rate_limit_enforcement(tmp_path: Path):
    settings = Settings(
        environment="test",
        rate_limit_enabled=True,
        rate_limit_api_rpm=3,
        database_path=tmp_path / "rl.db",
        session_secret=secrets.token_hex(32),
    )
    c = TestClient(create_app(settings))
    for _ in range(3):
        assert c.get("/api/charsets").status_code == 200
    fourth = c.get("/api/charsets")
    assert fourth.status_code == 429
    assert "retry-after" in fourth.headers


def test_spa_path_traversal_protection(tmp_path: Path):
    static_dir = tmp_path / "static"
    static_dir.mkdir()
    (static_dir / "index.html").write_text("<html><body>OK</body></html>", encoding="utf-8")
    secret_file = tmp_path / "secret.txt"
    secret_file.write_text("TOP_SECRET", encoding="utf-8")

    settings = Settings(
        environment="test",
        static_dir=static_dir,
        rate_limit_enabled=False,
        database_path=tmp_path / "spa.db",
        session_secret=secrets.token_hex(32),
    )
    c = TestClient(create_app(settings))
    r = c.get("/../secret.txt")
    assert "TOP_SECRET" not in r.text
    r2 = c.get("/%2e%2e/secret.txt")
    assert "TOP_SECRET" not in r2.text


def test_concurrent_users_have_zero_interference(client: TestClient):
    """Simulate 6 simultaneous users compiling distinct fonts concurrently."""
    jobs = [
        ("UserFontAlpha", "A", 240),
        ("UserFontBeta", "B", 310),
        ("UserFontGamma", "C", 380),
        ("UserFontDelta", "D", 450),
        ("UserFontEpsilon", "E", 520),
        ("UserFontZeta", "Ñ", 590),
    ]

    def run_job(job: tuple[str, str, int]):
        family, ch, sw = job
        resp = client.post("/api/fonts/compile", json=_sample_compile_payload(family, ch, sw))
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["family_name"] == family
        otf = base64.b64decode(body["artifacts"]["otf"]["data_base64"])
        tt = TTFont(BytesIO(otf))
        cmap = tt.getBestCmap()
        space_adv = tt["hmtx"][cmap[0x0020]][0]
        name_rec = tt["name"].getDebugName(1)
        tt.close()
        return family, ch, sw, (ord(ch) in cmap), space_adv, name_rec

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(run_job, jobs))

    for family, ch, sw, has_char, space_adv, name_rec in results:
        assert has_char is True, f"Glyph '{ch}' missing for {family}"
        assert space_adv == sw, f"Space width mismatch for {family}: expected {sw}, got {space_adv}"
        assert name_rec == family, f"Family name bleed: expected {family}, got {name_rec}"
