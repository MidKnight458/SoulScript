"""Canonical character sets and safe OpenType glyph naming helpers."""

from __future__ import annotations

import re

UPPERCASE_BASIC = list("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
UPPERCASE_SPANISH = ["Ñ", "Á", "É", "Í", "Ó", "Ú", "Ü"]
LOWERCASE_BASIC = list("abcdefghijklmnopqrstuvwxyz")
LOWERCASE_SPANISH = ["ñ", "á", "é", "í", "ó", "ú", "ü"]
DIGITS = list("0123456789")
PUNCTUATION = [
    ".", ",", "!", "¡", "?", "¿", "-", ":", ";", "'", '"',
    "(", ")", "[", "]", "{", "}", "+", "=", "/", "*",
    "@", "&", "%", "$", "#", "<", ">", "_", "^",
]

PRESETS: dict[str, list[str]] = {
    "esencial": UPPERCASE_BASIC + ["Ñ"] + LOWERCASE_BASIC + ["ñ"] + DIGITS + [".", ",", "!", "?", "-"],
    "espanol": (
        UPPERCASE_BASIC
        + UPPERCASE_SPANISH
        + LOWERCASE_BASIC
        + LOWERCASE_SPANISH
        + DIGITS
        + [".", ",", "!", "¡", "?", "¿", "-", ":", ";", "'", '"', "(", ")", "@"]
    ),
    "completo": (
        UPPERCASE_BASIC
        + UPPERCASE_SPANISH
        + LOWERCASE_BASIC
        + LOWERCASE_SPANISH
        + DIGITS
        + PUNCTUATION
    ),
}

# Small punctuation marks that deserve tighter default sidebearings
NARROW_PUNCTUATION = {".", ",", ":", ";", "!", "¡", "'", '"', "(", ")", "[", "]", "{", "}", "|"}


def glyph_base_name(char: str) -> tuple[str, int | None]:
    """Return an OpenType-safe glyph name and Unicode codepoint for a single character."""
    if len(char) != 1:
        cleaned = re.sub(r"[^A-Za-z0-9]", "", char)[:16] or "unknown"
        return f"g_{cleaned}", None
    cp = ord(char)
    if cp == 0x0020:
        return "space", cp
    if cp <= 0xFFFF:
        return f"uni{cp:04X}", cp
    return f"u{cp:05X}", cp


def glyph_variant_name(base_name: str, variant: int) -> str:
    """Return the glyph name for a variant index (0 = base, >=1 = .01, .02...)."""
    if variant <= 0:
        return base_name
    return f"{base_name}.{variant:02d}"


def sanitize_font_family(name: str) -> str:
    """Sanitize a user-provided font family name for OpenType tables and safe downloads."""
    cleaned = re.sub(r"[^A-Za-z0-9 \-]", "", name or "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)[:40].strip()
    return cleaned or "SoulScript"


def sanitize_filename_stem(family_name: str) -> str:
    """Convert a sanitized font family name into a safe ASCII filename stem."""
    stem = re.sub(r"[^A-Za-z0-9\-]+", "", family_name.replace(" ", ""))
    return (stem or "SoulScript")[:40]
