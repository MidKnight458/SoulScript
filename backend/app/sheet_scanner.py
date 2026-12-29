"""OpenCV paper-sheet scanner: detects corner fiducials, dewarps perspective, and segments handwritten glyphs."""

from __future__ import annotations

import base64

import cv2
import numpy as np

from .charset import PRESETS
from .schemas import ScannedGlyph, SheetScanResponse
from .sheet_template import get_page_cells

WARP_W = 1800
WARP_H = 2400
CELL_EXPORT_SIZE = 256


def _validate_upload_magic(raw: bytes) -> bool:
    if len(raw) < 12:
        return False
    is_png = raw.startswith(b"\x89PNG\r\n\x1a\n")
    is_jpeg = raw.startswith(b"\xff\xd8\xff")
    is_webp = raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return is_png or is_jpeg or is_webp


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 corner points as [top-left, top-right, bottom-right, bottom-left]."""
    pts = np.asarray(pts, dtype=np.float32)
    s = pts.sum(axis=1)
    diff = np.diff(pts, axis=1).reshape(-1)
    tl = pts[int(np.argmin(s))]
    br = pts[int(np.argmax(s))]
    tr = pts[int(np.argmin(diff))]
    bl = pts[int(np.argmax(diff))]
    return np.array([tl, tr, br, bl], dtype=np.float32)


def _detect_fiducial_markers(gray: np.ndarray) -> list[tuple[float, float]]:
    """
    Detect concentric 3-level black-white-black square bullseye markers in the 4 corners.
    Returns candidate (cx, cy) centers.
    """
    h, w = gray.shape[:2]
    img_area = float(h * w)

    # Adaptive threshold handles phone photos with uneven shadows or bright scanner scans
    block_size = max(21, (min(h, w) // 25) | 1)
    binary = cv2.adaptiveThreshold(
        cv2.GaussianBlur(gray, (5, 5), 0),
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        block_size,
        10,
    )

    contours, hierarchy = cv2.findContours(binary, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    if not contours or hierarchy is None:
        return []
    hierarchy = hierarchy[0]

    candidates: list[tuple[float, float, float]] = []  # (cx, cy, area)

    for i, cnt in enumerate(contours):
        # Must have a child (white ring) and a grandchild (inner black square)
        child = int(hierarchy[i][2])
        if child == -1:
            continue
        grandchild = int(hierarchy[child][2])
        if grandchild == -1:
            continue

        outer_area = cv2.contourArea(cnt)
        if outer_area < img_area * 0.00015 or outer_area > img_area * 0.03:
            continue

        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.06 * peri, True)
        if len(approx) < 4 or len(approx) > 6:
            continue

        _, _, bw, bh = cv2.boundingRect(cnt)
        aspect = bw / max(1.0, float(bh))
        if not (0.65 <= aspect <= 1.55):
            continue

        child_area = cv2.contourArea(contours[child])
        grand_area = cv2.contourArea(contours[grandchild])
        if outer_area <= 0 or child_area <= 0 or grand_area <= 0:
            continue

        # Concentric area ratios for our 1.0 / 0.62 / 0.30 bullseye squares:
        # child/outer ~ 0.38, grand/child ~ 0.23 (generous tolerances for perspective & blur)
        r1 = child_area / outer_area
        r2 = grand_area / child_area
        if not (0.15 <= r1 <= 0.72 and 0.08 <= r2 <= 0.60):
            continue

        m_out = cv2.moments(cnt)
        m_in = cv2.moments(contours[grandchild])
        if m_out["m00"] <= 0 or m_in["m00"] <= 0:
            continue

        ox, oy = m_out["m10"] / m_out["m00"], m_out["m01"] / m_out["m00"]
        ix, iy = m_in["m10"] / m_in["m00"], m_in["m01"] / m_in["m00"]
        dist = float(np.hypot(ox - ix, oy - iy))
        if dist > max(bw, bh) * 0.22:
            continue

        candidates.append((ix, iy, outer_area))

    if len(candidates) < 4:
        return [(cx, cy) for cx, cy, _ in candidates]

    # Pick the single best candidate closest to each of the 4 image corners
    corners = [(0.0, 0.0), (float(w), 0.0), (float(w), float(h)), (0.0, float(h))]
    selected: list[tuple[float, float]] = []
    used: set[int] = set()
    for corner_x, corner_y in corners:
        best_idx = -1
        best_dist = float("inf")
        for idx, (cx, cy, _) in enumerate(candidates):
            if idx in used:
                continue
            d = float(np.hypot(cx - corner_x, cy - corner_y))
            if d < best_dist:
                best_dist = d
                best_idx = idx
        if best_idx != -1:
            used.add(best_idx)
            selected.append((candidates[best_idx][0], candidates[best_idx][1]))

    return selected


def _fallback_page_quad(gray: np.ndarray) -> np.ndarray:
    """Fallback alignment when fiducials are missing: find largest bright page quad or use frame."""
    h, w = gray.shape[:2]
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 40, 140)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    min_area = float(h * w) * 0.35
    best_quad: np.ndarray | None = None
    best_area = 0.0

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < min_area or area <= best_area:
            continue
        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
        if len(approx) == 4:
            best_area = area
            best_quad = approx.reshape(4, 2).astype(np.float32)

    if best_quad is not None:
        return _order_quad_points(best_quad)

    # Margin-inset default if image is already a tight scan
    mx, my = w * 0.06, h * 0.05
    return np.array(
        [[mx, my], [w - mx, my], [w - mx, h - my], [mx, h - my]],
        dtype=np.float32,
    )


def _extract_ink_from_cell(cell_bgr: np.ndarray) -> tuple[np.ndarray, float]:
    """
    Extract clean black-on-white handwriting from a warped cell crop.
    Uses Red-channel illumination normalization so dropout-rose guidelines vanish
    while black, dark-blue, green, and pencil ink pop cleanly.
    """
    h, w = cell_bgr.shape[:2]
    # Trim a tiny 4% inset around the writing box border so edge borders never leak in
    ix = max(2, int(round(w * 0.04)))
    iy = max(2, int(round(h * 0.04)))
    cropped = cell_bgr[iy : max(iy + 8, h - iy), ix : max(ix + 8, w - ix)]

    # Red channel (index 2 in OpenCV BGR) drops out rose/coral guidelines completely!
    red = cropped[:, :, 2].astype(np.float32)

    # Illumination normalization removes uneven phone-camera shadows
    blur_k = max(15, (min(red.shape[:2]) // 3) | 1)
    bg = cv2.GaussianBlur(red, (blur_k, blur_k), 0)
    normalized = np.clip((red / np.maximum(bg, 1.0)) * 255.0, 0, 255).astype(np.uint8)

    # Also protect against very faint empty cells (low contrast variance)
    dark_p5 = float(np.percentile(normalized, 3))
    if dark_p5 > 218.0:
        return np.full((CELL_EXPORT_SIZE, CELL_EXPORT_SIZE), 255, dtype=np.uint8), 0.0

    # Combine fixed darkness floor with Otsu so shadows never flood empty space
    otsu_val, _ = cv2.threshold(normalized, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    thresh_val = min(float(otsu_val), 205.0)
    _, mask = cv2.threshold(normalized, thresh_val, 255, cv2.THRESH_BINARY_INV)

    # Clean isolated dust speckles while preserving punctuation dots (i, j, ñ, .)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    min_comp_area = max(6, int(mask.shape[0] * mask.shape[1] * 0.00018))
    clean_mask = np.zeros_like(mask)
    for lbl in range(1, num_labels):
        if int(stats[lbl, cv2.CC_STAT_AREA]) >= min_comp_area:
            clean_mask[labels == lbl] = 255

    ink_ratio = float(np.count_nonzero(clean_mask)) / float(max(1, clean_mask.size))
    if ink_ratio < 0.0025 or ink_ratio > 0.65:
        return np.full((CELL_EXPORT_SIZE, CELL_EXPORT_SIZE), 255, dtype=np.uint8), 0.0

    # Pad/letterbox horizontally to square while preserving vertical baseline ratio!
    # Vertical height of writing box maps directly to 0..CELL_EXPORT_SIZE (baseline stays at 80%!).
    ch, cw = clean_mask.shape[:2]
    scale = float(CELL_EXPORT_SIZE) / float(ch)
    new_w = min(CELL_EXPORT_SIZE, max(1, int(round(cw * scale))))
    resized_ink = cv2.resize(clean_mask, (new_w, CELL_EXPORT_SIZE), interpolation=cv2.INTER_AREA)
    _, resized_ink = cv2.threshold(resized_ink, 110, 255, cv2.THRESH_BINARY)

    square = np.full((CELL_EXPORT_SIZE, CELL_EXPORT_SIZE), 255, dtype=np.uint8)
    offset_x = (CELL_EXPORT_SIZE - new_w) // 2
    square[:, offset_x : offset_x + new_w][resized_ink > 0] = 0
    return square, round(ink_ratio, 4)


def scan_handwriting_sheet(
    raw_bytes: bytes,
    preset: str = "espanol",
    variants: int = 1,
    page: int = 1,
    max_bytes: int = 10 * 1024 * 1024,
    max_pixels: int = 36_000_000,
) -> SheetScanResponse:
    """Decode uploaded photo/scan of a SoulScript sheet and extract individual glyph PNGs."""
    if not raw_bytes:
        raise ValueError("El archivo subido está vacío.")
    if len(raw_bytes) > max_bytes:
        raise ValueError("La imagen supera el límite máximo permitido (10 MB).")
    if not _validate_upload_magic(raw_bytes):
        raise ValueError("Formato de imagen no permitido. Usa PNG, JPEG o WebP.")

    arr = np.frombuffer(raw_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise ValueError("No se pudo decodificar la imagen subida.")

    h, w = img.shape[:2]
    if h < 200 or w < 200:
        raise ValueError("La resolución de la imagen es demasiado baja para leer la plantilla.")
    if h * w > max_pixels:
        raise ValueError("La resolución de la imagen supera el límite de seguridad permitido.")

    if preset not in PRESETS:
        preset = "espanol"
    v_count = max(1, min(3, int(variants)))

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    markers = _detect_fiducial_markers(gray)
    warnings: list[str] = []

    if len(markers) == 4:
        src_quad = _order_quad_points(np.array(markers, dtype=np.float32))
        alignment_mode = "fiducial"
    else:
        src_quad = _fallback_page_quad(gray)
        alignment_mode = "fallback"
        warnings.append(
            f"Solo se detectaron {len(markers)}/4 marcas de esquina; se usó alineación automática aproximada. "
            "Para precisión máxima, asegúrate de que las 4 esquinas negras sean completamente visibles."
        )

    dst_quad = np.array(
        [[0.0, 0.0], [float(WARP_W), 0.0], [float(WARP_W), float(WARP_H)], [0.0, float(WARP_H)]],
        dtype=np.float32,
    )
    homography = cv2.getPerspectiveTransform(src_quad, dst_quad)
    warped = cv2.warpPerspective(img, homography, (WARP_W, WARP_H), flags=cv2.INTER_CUBIC)

    cells, total_pages = get_page_cells(preset=preset, variants=v_count, page=page)
    extracted: list[ScannedGlyph] = []

    for spec in cells:
        x0 = max(0, int(round(spec.wx0 * WARP_W)))
        y0 = max(0, int(round(spec.wy0 * WARP_H)))
        x1 = min(WARP_W, int(round(spec.wx1 * WARP_W)))
        y1 = min(WARP_H, int(round(spec.wy1 * WARP_H)))
        if x1 - x0 < 16 or y1 - y0 < 16:
            continue

        cell_crop = warped[y0:y1, x0:x1]
        glyph_img, ink_ratio = _extract_ink_from_cell(cell_crop)
        if ink_ratio <= 0.0:
            continue

        ok, encoded_png = cv2.imencode(".png", glyph_img)
        if not ok:
            continue

        data_url = "data:image/png;base64," + base64.b64encode(encoded_png.tobytes()).decode("ascii")
        extracted.append(
            ScannedGlyph(
                caracter=spec.caracter,
                variante=spec.variante,
                png_data_url=data_url,
                ink_ratio=ink_ratio,
                page=max(1, min(total_pages, page)),
                cell_index=spec.index,
            )
        )

    if not extracted:
        warnings.append(
            "No se detectaron trazos en ninguna casilla de esta hoja. Verifica el número de hoja y el contraste."
        )

    return SheetScanResponse(
        preset=preset,
        page=max(1, min(total_pages, page)),
        total_pages=total_pages,
        alignment_mode=alignment_mode,
        markers_found=len(markers),
        glyphs=extracted,
        warnings=warnings,
    )
