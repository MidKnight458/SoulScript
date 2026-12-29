"""Tests for the SoulScript typographic engine: Bezier outlines, metrics, space, Spanish chars, calt, OTF/TTF/WOFF2."""

from __future__ import annotations

import base64
from io import BytesIO

import cv2
from fontTools.ttLib import TTFont
import numpy as np

from app.font_engine import compile_font
from app.schemas import FontMetadataInput, GlyphInput, StrokeData, StrokePoint


def _stroke_letter_a(offset_x: float = 0.0, nib: str = "mono") -> list[StrokeData]:
    # Stroke width is 20px (radius ~10-12px), so centerline sits inside [95, 380]
    # so the outer ink edges kiss the 17% (y=85) cap-height and 78% (y=390) baseline guides.
    return [
        StrokeData(
            width=20,
            nib=nib,  # type: ignore[arg-type]
            points=[
                StrokePoint(x=140 + offset_x, y=380, pressure=0.5),
                StrokePoint(x=245 + offset_x, y=95, pressure=0.55),
                StrokePoint(x=355 + offset_x, y=380, pressure=0.5),
            ],
        ),
        StrokeData(
            width=18,
            nib=nib,  # type: ignore[arg-type]
            points=[
                StrokePoint(x=185 + offset_x, y=275, pressure=0.5),
                StrokePoint(x=315 + offset_x, y=275, pressure=0.5),
            ],
        ),
    ]


def _stroke_circle_o(offset_x: float = 0.0) -> list[StrokeData]:
    angles = np.linspace(0, 2 * np.pi, 28)
    pts = [
        StrokePoint(
            x=float(250 + offset_x + 95 * np.cos(a)),
            y=float(305 + 95 * np.sin(a)),
            pressure=0.65,
        )
        for a in angles
    ]
    return [StrokeData(width=20, nib="calligraphy", angle=35, points=pts)]


def _make_raster_png_data_url() -> str:
    img = np.full((300, 300, 3), 255, dtype=np.uint8)
    cv2.line(img, (90, 240), (150, 60), (10, 10, 10), 16)
    cv2.line(img, (150, 60), (210, 240), (10, 10, 10), 16)
    cv2.line(img, (112, 175), (188, 175), (10, 10, 10), 14)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def test_compile_all_formats_metrics_space_and_calt():
    glyphs = [
        GlyphInput(caracter="A", variante=0, strokes=_stroke_letter_a(0, "mono")),
        GlyphInput(caracter="A", variante=1, strokes=_stroke_letter_a(6, "calligraphy")),
        GlyphInput(caracter="A", variante=2, strokes=_stroke_letter_a(-5, "marker")),
        GlyphInput(caracter="a", variante=0, strokes=_stroke_circle_o(0)),
        GlyphInput(caracter="a", variante=1, strokes=_stroke_circle_o(5)),
        GlyphInput(caracter="a", variante=2, strokes=_stroke_circle_o(-5)),
        GlyphInput(caracter="ñ", variante=0, strokes=_stroke_circle_o(0)),
        GlyphInput(caracter="Á", variante=0, strokes=_stroke_letter_a(0)),
        GlyphInput(caracter="¿", variante=0, strokes=_stroke_circle_o(0)),
    ]
    meta = FontMetadataInput(
        family_name="Mi Fuente Test",
        designer="SoulScript QA",
        letter_spacing=60,
        space_width=340,
        smoothing=0.6,
        enable_calt=True,
        formats=["otf", "ttf", "woff2"],
    )

    res = compile_font(glyphs, meta)
    assert res.family_name == "Mi Fuente Test"
    assert res.glyph_count == 9
    assert res.variant_glyph_count == 4
    assert res.calt_enabled is True
    assert set(res.artifacts.keys()) == {"otf", "ttf", "woff2"}

    # Inspect OTF tables via fontTools
    otf_bytes = base64.b64decode(res.artifacts["otf"].data_base64)
    tt_otf = TTFont(BytesIO(otf_bytes))

    # 1. Space glyph exists with requested advance width
    cmap = tt_otf.getBestCmap()
    assert 0x0020 in cmap
    space_name = cmap[0x0020]
    assert tt_otf["hmtx"][space_name][0] == 340

    # 2. Spanish glyphs exist in cmap
    for ch in ("A", "a", "ñ", "Á", "¿"):
        assert ord(ch) in cmap, f"Missing {ch} in cmap"

    # 3. Balanced horizontal sidebearings (both LSB and RSB > 0)
    a_name = cmap[ord("A")]
    adv_w, lsb = tt_otf["hmtx"][a_name]
    assert lsb > 0
    assert adv_w > lsb + 100
    # Verify CFF glyph has right sidebearing > 0 via RecordingPen / BoundsPen
    from fontTools.pens.boundsPen import BoundsPen

    gs = tt_otf.getGlyphSet()
    bp = BoundsPen(gs)
    gs[a_name].draw(bp)
    assert bp.bounds is not None
    x_min, y_min, x_max, y_max = bp.bounds
    rsb = adv_w - x_max
    assert x_min > 0
    assert rsb >= 30, f"Expected balanced RSB > 0, got {rsb}"
    # Verify calibrated 12pt cap-height & baseline alignment (1000 UPM)
    cap_height = y_max - y_min
    assert -35 <= y_min <= 35, f"Expected baseline y_min near 0, got {y_min}"
    assert 690 <= cap_height <= 775, f"Expected cap-height in [690, 775], got {cap_height}"

    # 4. OpenType GSUB contains `calt` feature for organic variation
    assert "GSUB" in tt_otf
    feature_tags = [rec.FeatureTag for rec in tt_otf["GSUB"].table.FeatureList.FeatureRecord]
    assert "calt" in feature_tags

    # 5. Cubic Bézier curves were actually emitted (not pure polygon lineTo)
    from fontTools.pens.recordingPen import RecordingPen

    rp = RecordingPen()
    gs[cmap[ord("a")]].draw(rp)
    ops = [op for op, _ in rp.value]
    assert "curveTo" in ops, "Expected smooth cubic Bézier curveTo segments in compiled glyph"
    tt_otf.close()

    # 6. Verify TTF and WOFF2 parse cleanly too
    ttf_bytes = base64.b64decode(res.artifacts["ttf"].data_base64)
    tt_ttf = TTFont(BytesIO(ttf_bytes))
    assert "glyf" in tt_ttf
    tt_ttf.close()

    woff2_bytes = base64.b64decode(res.artifacts["woff2"].data_base64)
    assert woff2_bytes.startswith(b"wOF2")
    tt_w2 = TTFont(BytesIO(woff2_bytes))
    assert tt_w2.flavor == "woff2"
    tt_w2.close()


def test_missing_base_variant_promotes_safely_and_raster_works():
    # User submits variant 1 and 2 without variant 0 (plus a legacy raster PNG)
    glyphs = [
        GlyphInput(caracter="B", variante=1, strokes=_stroke_letter_a(0)),
        GlyphInput(caracter="B", variante=2, strokes=_stroke_letter_a(8)),
        GlyphInput(caracter="A", variante=0, svg_path=_make_raster_png_data_url()),
    ]
    res = compile_font(glyphs, FontMetadataInput(family_name="PromoTest", formats=["otf"]))
    assert res.glyph_count == 3
    assert res.variant_glyph_count == 1
    assert res.calt_enabled is True

    tt = TTFont(BytesIO(base64.b64decode(res.artifacts["otf"].data_base64)))
    cmap = tt.getBestCmap()
    assert ord("A") in cmap
    assert ord("B") in cmap
    tt.close()


def test_size_scale_scales_glyph_height_proportionally():
    from fontTools.pens.boundsPen import BoundsPen

    glyphs = [GlyphInput(caracter="A", variante=0, strokes=_stroke_letter_a(0, "mono"))]

    def measure_height(scale_val: float) -> float:
        res = compile_font(
            glyphs,
            FontMetadataInput(family_name="ScaleTest", size_scale=scale_val, formats=["otf"]),
        )
        tt = TTFont(BytesIO(base64.b64decode(res.artifacts["otf"].data_base64)))
        gs = tt.getGlyphSet()
        bp = BoundsPen(gs)
        gs[tt.getBestCmap()[ord("A")]].draw(bp)
        tt.close()
        assert bp.bounds is not None
        return float(bp.bounds[3] - bp.bounds[1])

    h_base = measure_height(1.0)
    h_scaled = measure_height(1.2)
    ratio = h_scaled / h_base
    assert 1.15 <= ratio <= 1.25, f"Expected ~1.20x height scaling, got {ratio:.3f}"
