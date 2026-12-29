"""Backwards-compatible ASGI entrypoint for `uvicorn server:app`."""

from app.main import app, create_app

__all__ = ["app", "create_app"]
