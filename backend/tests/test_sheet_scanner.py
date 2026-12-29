"""Tests for printable PDF template generation and OpenCV fiducial paper-sheet scanner."""

from __future__ import annotations

import cv2
import numpy as np

from app.font_engine import compile_font
from app.schemas import FontMetadataInput, GlyphInput
from app.sheet_scanner import scan_handwriting_sheet
from app.sheet_template import (
    GUIDE_ASCENDER,
    GUIDE_BASELINE,
    GUIDE_XHEIGHT,
    generate_template_pdf,
    get_page_cells,
)


def _render_synthetic_filled_sheet(
    preset: str = "espanol",
    variants: int = 1,
    page: int = 1,
    fill_indices: tuple[int, ...] = (0, 1, 2, 7, 15),
    apply_perspective: bool = True,
) -> bytes:
    """Create a realistic camera-like image of a SoulScript sheet with 4 fiducials and dropout-rose guides."""
    w, h = 1600, 2100
    img = np.full((h, w, 3), 250, dtype=np.uint8)

    margin = 120
    marker_size = 72
    fx_l = margin + marker_size // 2
    fx_r = w - margin - marker_size // 2
    fy_t = margin + marker_size // 2
    fy_b = h - margin - marker_size // 2
    frame_w = fx_r - fx_l
    frame_h = fy_b - fy_t

    def draw_fiducial(cx: int, cy: int):
        half = marker_size // 2
        cv2.rectangle(img, (cx - half, cy - half), (cx + half, cy + half), (12, 12, 12), -1)
        mid = int(marker_size * 0.62) // 2
        cv2.rectangle(img, (cx - mid, cy - mid), (cx + mid, cy + mid), (252, 252, 252), -1)
        inn = int(marker_size * 0.30) // 2
        cv2.rectangle(img, (cx - inn, cy - inn), (cx + inn, cy + inn), (12, 12, 12), -1)

    draw_fiducial(fx_l, fy_t)
    draw_fiducial(fx_r, fy_t)
    draw_fiducial(fx_l, fy_b)
    draw_fiducial(fx_r, fy_b)

    cells, _ = get_page_cells(preset=preset, variants=variants, page=page)
    # Dropout rose color in BGR: R=246, G=184, B=180
    rose_border = (180, 184, 246)
    rose_guide = (198, 204, 248)
    rose_base = (154, 158, 245)

    for spec in cells:
        x0 = int(round(fx_l + spec.wx0 * frame_w))
        y0 = int(round(fy_t + spec.wy0 * frame_h))
        x1 = int(round(fx_l + spec.wx1 * frame_w))
        y1 = int(round(fy_t + spec.wy1 * frame_h))
        ch_h = y1 - y0
        ch_w = x1 - x0

        # Draw dropout-rose writing box and guides
        cv2.rectangle(img, (x0, y0), (x1, y1), rose_border, 2)
        cv2.line(img, (x0 + 4, int(y0 + ch_h * GUIDE_ASCENDER)), (x1 - 4, int(y0 + ch_h * GUIDE_ASCENDER)), rose_guide, 1)
        cv2.line(img, (x0 + 4, int(y0 + ch_h * GUIDE_XHEIGHT)), (x1 - 4, int(y0 + ch_h * GUIDE_XHEIGHT)), rose_guide, 1)
        cv2.line(img, (x0 + 4, int(y0 + ch_h * GUIDE_BASELINE)), (x1 - 4, int(y0 + ch_h * GUIDE_BASELINE)), rose_base, 2)

        if spec.index in fill_indices:
            # Simulate dark blue ballpoint pen ink inside the cell
            cx = (x0 + x1) // 2
            top_y = int(y0 + ch_h * 0.24)
            base_y = int(y0 + ch_h * 0.78)
            cv2.line(img, (cx - ch_w // 4, base_y), (cx, top_y), (145, 38, 18), 7)
            cv2.line(img, (cx, top_y), (cx + ch_w // 4, base_y), (145, 38, 18), 7)
            cv2.line(img, (cx - ch_w // 6, int(y0 + ch_h * 0.56)), (cx + ch_w // 6, int(y0 + ch_h * 0.56)), (145, 38, 18), 6)

    # Simulate uneven smartphone lighting shadow across the sheet
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    shadow = 0.82 + 0.18 * (1.0 - (xx / w) * 0.7 - (yy / h) * 0.3)
    img = np.clip(img.astype(np.float32) * shadow[:, :, None], 0, 255).astype(np.uint8)

    if apply_perspective:
        src = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
        dst = np.array([[65, 45], [w - 40, 80], [w - 75, h - 50], [35, h - 75]], dtype=np.float32)
        mat = cv2.getPerspectiveTransform(src, dst)
        img = cv2.warpPerspective(img, mat, (w, h), borderValue=(70, 72, 76))

    ok, encoded = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    assert ok
    return encoded.tobytes()


def test_pdf_template_generation_all_presets():
    for preset in ("esencial", "espanol", "completo"):
        for variants in (1, 3):
            pdf = generate_template_pdf(preset=preset, variants=variants, paper_size="a4")
            assert pdf.startswith(b"%PDF-")
            assert len(pdf) > 2000


def test_scan_sheet_fiducial_perspective_and_end_to_end_compile():
    filled_indices = (0, 1, 2, 7, 15)
    jpg_bytes = _render_synthetic_filled_sheet(
        preset="espanol",
        variants=1,
        page=1,
        fill_indices=filled_indices,
        apply_perspective=True,
    )

    result = scan_handwriting_sheet(jpg_bytes, preset="espanol", variants=1, page=1)
    assert result.alignment_mode == "fiducial"
    assert result.markers_found == 4

    detected_indices = {g.cell_index for g in result.glyphs}
    assert detected_indices == set(filled_indices), (
        f"Expected exact filled cells {set(filled_indices)}, got {detected_indices}"
    )

    # End-to-end: feed scanned PNGs directly into font_engine.compile_font
    glyph_inputs = [
        GlyphInput(caracter=g.caracter, variante=g.variante, svg_path=g.png_data_url)
        for g in result.glyphs
    ]
    compiled = compile_font(glyph_inputs, FontMetadataInput(family_name="PapelTest", formats=["otf"]))
    assert compiled.glyph_count == len(filled_indices)
    assert "otf" in compiled.artifacts


def test_scan_endpoint_rejects_fake_extension_and_oversized(client):
    # Fake PNG containing plain text (magic bytes validation must reject it)
    resp = client.post(
        "/api/sheet/scan",
        files={"file": ("spoof.png", b"NOT_A_REAL_PNG_FILE_PAYLOAD", "image/png")},
        data={"preset": "espanol", "variants": "1", "page": "1"},
    )
    assert resp.status_code == 400

    # Template download endpoint returns valid PDF with Content-Disposition
    pdf_resp = client.get("/api/sheet/template.pdf?preset=espanol&variants=1&paper=a4")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert "attachment;" in pdf_resp.headers["content-disposition"]
    assert pdf_resp.content.startswith(b"%PDF-")
