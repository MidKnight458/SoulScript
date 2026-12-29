"""FastAPI application entrypoint assembling font engine, paper sheet scanner, optional OAuth, and SPA."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
import threading

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from .auth import PreferencesStore, build_auth_router
from .charset import PRESETS
from .config import Settings, load_settings
from .font_engine import CompileConfig, compile_font
from .schemas import GenerateFontPayload, GenerateFontResponse, SheetScanResponse
from .security import SecurityHeadersMiddleware, SlidingWindowRateLimiter
from .sheet_scanner import scan_handwriting_sheet
from .sheet_template import generate_template_pdf, total_pages_for_preset

logger = logging.getLogger("soulscript.api")


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or load_settings()
    app = FastAPI(title=cfg.app_name, version="2.0.0")

    limiter = SlidingWindowRateLimiter()
    compile_semaphore = threading.BoundedSemaphore(cfg.max_concurrent_compiles)
    store = PreferencesStore(cfg.database_path)

    # Strict CORS allowlist (never wildcard when credentials are enabled)
    if cfg.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=cfg.allowed_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "OPTIONS"],
            allow_headers=["Content-Type", "X-CSRF-Token"],
        )

    app.add_middleware(SecurityHeadersMiddleware, settings=cfg, limiter=limiter)

    # Optional OAuth & user preferences router (gracefully inert when unconfigured)
    app.include_router(build_auth_router(cfg, store))

    @app.get("/health")
    def health_check():
        return {
            "status": "ok",
            "version": "2.0.0",
            "oauth_enabled": cfg.oauth_enabled,
        }

    @app.get("/api/charsets")
    def get_charsets():
        return {
            "presets": {
                name: {
                    "characters": chars,
                    "count": len(chars),
                    "pages_1x": total_pages_for_preset(name, 1),
                    "pages_3x": total_pages_for_preset(name, 3),
                }
                for name, chars in PRESETS.items()
            }
        }

    async def _run_compile(payload: GenerateFontPayload) -> GenerateFontResponse:
        if len(payload.letras) > cfg.max_glyphs_per_request:
            raise HTTPException(
                status_code=400,
                detail=f"Se excedió el máximo de {cfg.max_glyphs_per_request} glifos por solicitud.",
            )

        total_points = sum(
            sum(len(s.points) for s in g.strokes) for g in payload.letras if g.strokes
        )
        if total_points > cfg.max_stroke_points * 15:
            raise HTTPException(status_code=400, detail="Demasiados puntos vectoriales en la solicitud.")

        def _guarded_compile() -> GenerateFontResponse:
            with compile_semaphore:
                return compile_font(
                    payload.letras,
                    payload.metadata,
                    CompileConfig(max_image_bytes=cfg.max_image_base64_bytes),
                )

        try:
            return await asyncio.to_thread(_guarded_compile)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            logger.exception("Font compilation runtime error")
            raise HTTPException(status_code=500, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Unexpected font compilation failure")
            raise HTTPException(status_code=500, detail="No se pudo compilar la tipografía.") from exc

    @app.post("/api/fonts/compile", response_model=GenerateFontResponse)
    async def compile_font_endpoint(payload: GenerateFontPayload):
        return await _run_compile(payload)

    @app.post("/generar-fuente", response_model=GenerateFontResponse)
    async def legacy_generate_font_endpoint(payload: GenerateFontPayload):
        """Backwards-compatible route for existing clients."""
        return await _run_compile(payload)

    @app.get("/api/sheet/template.pdf")
    def download_sheet_template(
        preset: str = Query(default="espanol", pattern="^(esencial|espanol|completo)$"),
        variants: int = Query(default=1, ge=1, le=3),
        paper: str = Query(default="a4", pattern="^(a4|letter)$"),
    ):
        pdf_bytes = generate_template_pdf(preset=preset, variants=variants, paper_size=paper)
        filename = f"SoulScript-Plantilla-{preset}-{variants}x-{paper.upper()}.pdf"
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Cache-Control": "public, max-age=3600",
            },
        )

    @app.post("/api/sheet/scan", response_model=SheetScanResponse)
    async def scan_sheet_endpoint(
        file: UploadFile = File(...),
        preset: str = Form(default="espanol"),
        variants: int = Form(default=1),
        page: int = Form(default=1),
    ):
        if preset not in PRESETS:
            raise HTTPException(status_code=400, detail="Preset de plantilla no válido.")
        if not (1 <= variants <= 3):
            raise HTTPException(status_code=400, detail="El número de variantes debe estar entre 1 y 3.")
        if not (1 <= page <= 20):
            raise HTTPException(status_code=400, detail="Número de hoja fuera de rango.")

        # Read strictly bounded upload bytes to guard memory against oversized uploads
        raw = await file.read(cfg.max_sheet_upload_bytes + 1)
        if len(raw) > cfg.max_sheet_upload_bytes:
            raise HTTPException(status_code=413, detail="La imagen supera el límite máximo de 10 MB.")

        try:
            return await asyncio.to_thread(
                scan_handwriting_sheet,
                raw,
                preset,
                variants,
                page,
                cfg.max_sheet_upload_bytes,
                cfg.max_sheet_pixels,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Sheet scanning failed")
            raise HTTPException(status_code=500, detail="No se pudo procesar la imagen de la plantilla.") from exc

    # Static SPA serving with strict directory boundary validation (prevents path traversal)
    static_dir: Path = cfg.static_dir.resolve()
    static_prefix = str(static_dir) + "/"
    if static_dir.is_dir() and (static_dir / "index.html").is_file():
        assets_dir = static_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Endpoint no encontrado.")
            if full_path:
                candidate = (static_dir / full_path).resolve()
                if str(candidate).startswith(static_prefix) and candidate.is_file():
                    return FileResponse(candidate)
            return FileResponse(static_dir / "index.html")
    else:
        @app.get("/")
        def api_root():
            return {"service": cfg.app_name, "version": "2.0.0", "status": "ok"}

    return app


app = create_app()
