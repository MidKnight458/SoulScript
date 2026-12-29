"""Printable PDF handwriting template generator with fiducial markers and dropout-rose guidelines."""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
import math

from reportlab.lib.colors import Color, black, white
from reportlab.lib.pagesizes import A4, LETTER
from reportlab.pdfgen import canvas as pdf_canvas

from .charset import PRESETS

# Shared normalized grid geometry relative to the rectangle spanned by the 4 fiducial centers.
# Both sheet_template.py (PDF generation) and sheet_scanner.py (OpenCV extraction) import these!
GRID_COLS = 7
GRID_ROWS = 8
CELLS_PER_PAGE = GRID_COLS * GRID_ROWS  # 56 cells per page

# Normalized coordinates inside fiducial frame [0..1] x [0..1] (origin top-left for scanner)
GRID_LEFT = 0.025
GRID_RIGHT = 0.975
GRID_TOP = 0.085
GRID_BOTTOM = 0.965
CELL_GAP_X = 0.012
CELL_GAP_Y = 0.010

# Inside each cell, top 21% is the character label header; bottom 79% is the writing box
CELL_LABEL_RATIO = 0.21

# Typographic guide positions inside the writing box (matches digital canvas & font_engine.py!)
GUIDE_ASCENDER = 0.17
GUIDE_XHEIGHT = 0.35
GUIDE_BASELINE = 0.78

# Dropout rose/coral color: R~246 (invisible in Red channel), clearly visible to human eyes!
DROPOUT_ROSE_BORDER = Color(0.965, 0.72, 0.70)
DROPOUT_ROSE_GUIDE = Color(0.975, 0.80, 0.78)
DROPOUT_ROSE_BASELINE = Color(0.960, 0.62, 0.60)
LABEL_BG_ROSE = Color(0.985, 0.93, 0.925)
TEXT_MUTED = Color(0.32, 0.34, 0.38)

PAGE_SIZES = {
    "a4": A4,
    "letter": LETTER,
}


@dataclass(frozen=True)
class SheetCellSpec:
    index: int
    row: int
    col: int
    caracter: str
    variante: int
    # Normalized writing box in top-left fiducial frame [0..1]
    wx0: float
    wy0: float
    wx1: float
    wy1: float


def build_sheet_entries(preset: str = "espanol", variants: int = 1) -> list[tuple[str, int]]:
    """Return ordered list of (character, variant_index) cells for the chosen preset."""
    chars = PRESETS.get(preset, PRESETS["espanol"])
    v_count = max(1, min(3, int(variants)))
    entries: list[tuple[str, int]] = []
    for ch in chars:
        for v in range(v_count):
            entries.append((ch, v))
    return entries


def total_pages_for_preset(preset: str = "espanol", variants: int = 1) -> int:
    entries = build_sheet_entries(preset, variants)
    return max(1, math.ceil(len(entries) / CELLS_PER_PAGE))


def get_page_cells(preset: str = "espanol", variants: int = 1, page: int = 1) -> tuple[list[SheetCellSpec], int]:
    """Compute exact normalized writing-box rectangles for a given page (1-indexed)."""
    entries = build_sheet_entries(preset, variants)
    total_pages = max(1, math.ceil(len(entries) / CELLS_PER_PAGE))
    clamped_page = max(1, min(total_pages, page))
    start = (clamped_page - 1) * CELLS_PER_PAGE
    page_entries = entries[start : start + CELLS_PER_PAGE]

    usable_w = GRID_RIGHT - GRID_LEFT
    usable_h = GRID_BOTTOM - GRID_TOP
    cell_w = (usable_w - CELL_GAP_X * (GRID_COLS - 1)) / GRID_COLS
    cell_h = (usable_h - CELL_GAP_Y * (GRID_ROWS - 1)) / GRID_ROWS

    specs: list[SheetCellSpec] = []
    for idx, (ch, var) in enumerate(page_entries):
        row = idx // GRID_COLS
        col = idx % GRID_COLS
        cx0 = GRID_LEFT + col * (cell_w + CELL_GAP_X)
        cy0 = GRID_TOP + row * (cell_h + CELL_GAP_Y)
        cx1 = cx0 + cell_w
        cy1 = cy0 + cell_h
        wy0 = cy0 + cell_h * CELL_LABEL_RATIO
        specs.append(
            SheetCellSpec(
                index=idx,
                row=row,
                col=col,
                caracter=ch,
                variante=var,
                wx0=cx0,
                wy0=wy0,
                wx1=cx1,
                wy1=cy1,
            )
        )
    return specs, total_pages


def _draw_fiducial(c: pdf_canvas.Canvas, cx: float, cy: float, size: float) -> None:
    """Draw a high-contrast concentric black-white-black square bullseye marker."""
    half = size / 2.0
    c.setFillColor(black)
    c.rect(cx - half, cy - half, size, size, stroke=0, fill=1)

    mid = size * 0.62
    c.setFillColor(white)
    c.rect(cx - mid / 2.0, cy - mid / 2.0, mid, mid, stroke=0, fill=1)

    inner = size * 0.30
    c.setFillColor(black)
    c.rect(cx - inner / 2.0, cy - inner / 2.0, inner, inner, stroke=0, fill=1)


def generate_template_pdf(
    preset: str = "espanol",
    variants: int = 1,
    paper_size: str = "a4",
) -> bytes:
    """Generate a multi-page printable PDF template ready for pen-on-paper scanning."""
    if preset not in PRESETS:
        preset = "espanol"
    v_count = max(1, min(3, int(variants)))
    page_w, page_h = PAGE_SIZES.get(paper_size.lower(), A4)

    margin = 34.0  # ~12mm safe print margin
    marker_size = 24.0  # ~8.5mm bullseye fiducials

    # Fiducial center coordinates in PDF space (origin bottom-left)
    fx_left = margin + marker_size / 2.0
    fx_right = page_w - margin - marker_size / 2.0
    fy_top = page_h - margin - marker_size / 2.0
    fy_bottom = margin + marker_size / 2.0

    frame_w = fx_right - fx_left
    frame_h = fy_top - fy_bottom

    def to_pdf_x(nx: float) -> float:
        return fx_left + nx * frame_w

    def to_pdf_y(ny: float) -> float:
        # ny=0 is top (fy_top), ny=1 is bottom (fy_bottom)
        return fy_top - ny * frame_h

    total_pages = total_pages_for_preset(preset, v_count)
    buf = BytesIO()
    c = pdf_canvas.Canvas(buf, pagesize=(page_w, page_h))
    c.setTitle(f"SoulScript Plantilla ({preset})")
    c.setAuthor("SoulScript")

    usable_w = GRID_RIGHT - GRID_LEFT
    usable_h = GRID_BOTTOM - GRID_TOP
    cell_w = (usable_w - CELL_GAP_X * (GRID_COLS - 1)) / GRID_COLS
    cell_h = (usable_h - CELL_GAP_Y * (GRID_ROWS - 1)) / GRID_ROWS

    for page_num in range(1, total_pages + 1):
        cells, _ = get_page_cells(preset, v_count, page_num)

        # 4 corner fiducial markers
        _draw_fiducial(c, fx_left, fy_top, marker_size)
        _draw_fiducial(c, fx_right, fy_top, marker_size)
        _draw_fiducial(c, fx_left, fy_bottom, marker_size)
        _draw_fiducial(c, fx_right, fy_bottom, marker_size)

        # Header inside top strip between top fiducials
        header_x = fx_left + marker_size * 0.9
        c.setFillColor(black)
        c.setFont("Helvetica-Bold", 13)
        c.drawString(header_x, fy_top - 2, "SoulScript — Plantilla de Escritura a Mano")

        c.setFillColor(TEXT_MUTED)
        c.setFont("Helvetica", 8.2)
        c.drawString(
            header_x,
            fy_top - 15,
            "Usa boligrafo o rotulador negro/azul oscuro. No tapes los 4 cuadros negros de las esquinas al fotografiar.",
        )

        # Right-aligned page metadata
        meta_label = f"Set: {preset.upper()}  |  Var: {v_count}x  |  Hoja {page_num}/{total_pages}"
        c.setFont("Helvetica-Bold", 8.5)
        c.setFillColor(black)
        c.drawRightString(fx_right - marker_size * 0.9, fy_top - 4, meta_label)

        # Draw cells
        for spec in cells:
            cx0_n = GRID_LEFT + spec.col * (cell_w + CELL_GAP_X)
            cy0_n = GRID_TOP + spec.row * (cell_h + CELL_GAP_Y)
            cx1_n = cx0_n + cell_w
            cy1_n = cy0_n + cell_h

            x0 = to_pdf_x(cx0_n)
            x1 = to_pdf_x(cx1_n)
            y_top = to_pdf_y(cy0_n)
            y_bot = to_pdf_y(cy1_n)
            w_pt = x1 - x0
            h_pt = y_top - y_bot

            label_h = h_pt * CELL_LABEL_RATIO
            write_top = y_top - label_h
            write_h = write_top - y_bot

            # Header strip background (dropout rose)
            c.setFillColor(LABEL_BG_ROSE)
            c.rect(x0, write_top, w_pt, label_h, stroke=0, fill=1)

            # Cell outline in dropout rose so it disappears completely in Red-channel scan
            c.setStrokeColor(DROPOUT_ROSE_BORDER)
            c.setLineWidth(0.75)
            c.rect(x0, y_bot, w_pt, h_pt, stroke=1, fill=0)
            c.line(x0, write_top, x1, write_top)

            # Character label in top strip
            c.setFillColor(black)
            c.setFont("Helvetica-Bold", 10.5)
            label_text = spec.caracter if v_count == 1 else f"{spec.caracter}  v{spec.variante + 1}"
            c.drawCentredString(x0 + w_pt / 2.0, write_top + label_h * 0.28, label_text)

            # Typographic guidelines inside writing box (dropout rose)
            y_asc = write_top - write_h * GUIDE_ASCENDER
            y_xh = write_top - write_h * GUIDE_XHEIGHT
            y_base = write_top - write_h * GUIDE_BASELINE

            c.setStrokeColor(DROPOUT_ROSE_GUIDE)
            c.setLineWidth(0.55)
            c.setDash(2, 2)
            c.line(x0 + 2, y_asc, x1 - 2, y_asc)
            c.line(x0 + 2, y_xh, x1 - 2, y_xh)

            c.setDash()
            c.setStrokeColor(DROPOUT_ROSE_BASELINE)
            c.setLineWidth(0.85)
            c.line(x0 + 2, y_base, x1 - 2, y_base)

        # Footer note between bottom fiducials
        c.setFillColor(TEXT_MUTED)
        c.setFont("Helvetica", 7.5)
        c.drawCentredString(
            page_w / 2.0,
            fy_bottom - 3,
            "Sube una foto bien iluminada o escaneo en SoulScript -> Modo Papel para importar tus letras automaticamente.",
        )

        c.showPage()

    c.save()
    return buf.getvalue()
