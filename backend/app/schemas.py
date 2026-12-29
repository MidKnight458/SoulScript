"""Strict Pydantic v2 schemas for API requests and responses."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrokePoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float = Field(ge=-200.0, le=5000.0)
    y: float = Field(ge=-200.0, le=5000.0)
    pressure: float = Field(default=0.5, ge=0.0, le=1.0)


class StrokeData(BaseModel):
    model_config = ConfigDict(extra="forbid")

    points: list[StrokePoint] = Field(min_length=1, max_length=4000)
    width: float = Field(default=18.0, ge=2.0, le=96.0)
    tool: Literal["pen", "eraser"] = "pen"
    nib: Literal["mono", "calligraphy", "marker"] = "mono"
    angle: float = Field(default=35.0, ge=0.0, le=180.0)


class GlyphInput(BaseModel):
    """Accepts either vector strokes (preferred) or raster base64 PNG (scanner/legacy)."""

    model_config = ConfigDict(extra="ignore")

    caracter: str = Field(min_length=1, max_length=1)
    variante: int = Field(default=0, ge=0, le=5)
    strokes: list[StrokeData] | None = Field(default=None, max_length=300)
    canvas_width: float = Field(default=500.0, ge=64.0, le=4096.0)
    canvas_height: float = Field(default=500.0, ge=64.0, le=4096.0)
    svg_path: str | None = Field(default=None, max_length=3_000_000)

    @field_validator("caracter")
    @classmethod
    def validate_character(cls, value: str) -> str:
        cp = ord(value)
        if cp < 0x20 or (0x7F <= cp <= 0x9F):
            raise ValueError("Control characters are not allowed")
        return value

    @model_validator(mode="after")
    def validate_has_drawing_payload(self) -> "GlyphInput":
        has_strokes = bool(self.strokes)
        has_image = bool(self.svg_path and self.svg_path.strip())
        if not has_strokes and not has_image and self.caracter != " ":
            raise ValueError("Glyph must contain either vector strokes or image data")
        return self


FontFormat = Literal["otf", "ttf", "woff2"]


class FontMetadataInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    family_name: str = Field(default="SoulScript", min_length=1, max_length=48)
    designer: str = Field(default="", max_length=64)
    letter_spacing: int = Field(default=55, ge=0, le=200)
    space_width: int = Field(default=320, ge=150, le=700)
    smoothing: float = Field(default=0.5, ge=0.0, le=1.0)
    size_scale: float = Field(default=1.0, ge=0.75, le=1.40)
    enable_calt: bool = True
    formats: list[FontFormat] = Field(default_factory=lambda: ["otf"], min_length=1, max_length=3)

    @field_validator("formats")
    @classmethod
    def deduplicate_formats(cls, value: list[FontFormat]) -> list[FontFormat]:
        seen: list[FontFormat] = []
        for fmt in value:
            if fmt not in seen:
                seen.append(fmt)
        return seen


class GenerateFontPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    letras: list[GlyphInput] = Field(min_length=1, max_length=450)
    metadata: FontMetadataInput = Field(default_factory=FontMetadataInput)


class CompiledFontArtifact(BaseModel):
    format: FontFormat
    filename: str
    mime_type: str
    data_base64: str
    size_bytes: int


class GenerateFontResponse(BaseModel):
    # Backwards-compatible top-level keys alongside structured multi-format response
    font_file: str
    filename: str
    family_name: str
    glyph_count: int
    variant_glyph_count: int
    calt_enabled: bool
    artifacts: dict[str, CompiledFontArtifact]
    warnings: list[str] = Field(default_factory=list)


class UserPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme: Literal["system", "light", "dark"] = "system"
    stroke_width: int = Field(default=18, ge=4, le=48)
    nib_style: Literal["mono", "calligraphy", "marker"] = "mono"
    nib_angle: int = Field(default=35, ge=0, le=180)
    show_guidelines: bool = True
    show_ghost_letter: bool = True
    show_onion_skin: bool = True
    charset_preset: Literal["esencial", "espanol", "completo"] = "espanol"
    default_family_name: str = Field(default="SoulScript", min_length=1, max_length=40)
    letter_spacing: int = Field(default=55, ge=0, le=200)
    space_width: int = Field(default=320, ge=150, le=700)
    smoothing: float = Field(default=0.5, ge=0.0, le=1.0)
    size_scale: float = Field(default=1.0, ge=0.75, le=1.40)


class ScannedGlyph(BaseModel):
    caracter: str
    variante: int
    png_data_url: str
    ink_ratio: float
    page: int
    cell_index: int


class SheetScanResponse(BaseModel):
    preset: str
    page: int
    total_pages: int
    alignment_mode: Literal["fiducial", "fallback"]
    markers_found: int
    glyphs: list[ScannedGlyph]
    warnings: list[str] = Field(default_factory=list)
