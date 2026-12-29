"""SoulScript typographic engine: vector stroke rendering, cubic Bézier fitting, OpenType calt, OTF/TTF/WOFF2."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import math
import os
import subprocess
import sys
import tempfile

import cv2
from fontTools.ttLib import TTFont
import numpy as np
import ufoLib2

from .charset import (
    NARROW_PUNCTUATION,
    glyph_base_name,
    glyph_variant_name,
    sanitize_filename_stem,
    sanitize_font_family,
)
from .schemas import CompiledFontArtifact, FontMetadataInput, GenerateFontResponse, GlyphInput, StrokeData

UNITS_PER_EM = 1000
CANVAS_EM_UNITS = 1200.0  # Maps full canvas height to 1200 font units for 1:1 12pt cap-height matching
ASCENDER = 800
DESCENDER = -200
X_HEIGHT = 520
CAP_HEIGHT = 730
BASELINE_RATIO = 0.78  # Matches UI guide line at 78% from top (17% -> 732 cap, 35% -> 516 x-height)

RASTER_SIZE = 1024  # High-resolution supersampled canvas for clean stroke unioning

MIME_TYPES = {
    "otf": "font/otf",
    "ttf": "font/ttf",
    "woff2": "font/woff2",
}


# ---------------------------------------------------------------------------
# 1. Raster / Vector Stroke Input -> Binary Ink Mask
# ---------------------------------------------------------------------------

def _validate_image_magic(raw: bytes) -> bool:
    if len(raw) < 12:
        return False
    is_png = raw.startswith(b"\x89PNG\r\n\x1a\n")
    is_jpeg = raw.startswith(b"\xff\xd8\xff")
    is_webp = raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return is_png or is_jpeg or is_webp


def _catmull_rom_samples(points: np.ndarray, step_px: float = 1.5) -> np.ndarray:
    """Upsample a polyline smoothly using centripetal Catmull-Rom interpolation."""
    n = len(points)
    if n <= 1:
        return points
    if n == 2:
        dist = float(np.hypot(points[1, 0] - points[0, 0], points[1, 1] - points[0, 1]))
        steps = max(2, int(math.ceil(dist / step_px)))
        t = np.linspace(0.0, 1.0, steps)[:, None]
        return points[0] * (1.0 - t) + points[1] * t

    padded = np.vstack([points[0:1], points, points[-1:]])
    out: list[np.ndarray] = []

    for i in range(1, len(padded) - 2):
        p0, p1, p2, p3 = padded[i - 1], padded[i], padded[i + 1], padded[i + 2]
        seg_len = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
        steps = max(2, min(120, int(math.ceil(seg_len / step_px))))
        t = np.linspace(0.0, 1.0, steps, endpoint=(i == len(padded) - 3))
        t2 = t * t
        t3 = t2 * t
        # Standard Catmull-Rom basis on (x, y, pressure)
        c = 0.5 * (
            (2.0 * p1)[None, :]
            + (-p0 + p2)[None, :] * t[:, None]
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3)[None, :] * t2[:, None]
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3)[None, :] * t3[:, None]
        )
        out.append(c)

    return np.vstack(out) if out else points


def render_strokes_to_mask(
    strokes: list[StrokeData],
    canvas_width: float,
    canvas_height: float,
    raster_size: int = RASTER_SIZE,
) -> np.ndarray:
    """Render vector strokes onto a supersampled binary ink mask (255 = ink, 0 = background)."""
    scale_x = raster_size / max(1.0, canvas_width)
    scale_y = raster_size / max(1.0, canvas_height)
    scale_w = (scale_x + scale_y) * 0.5

    mask = np.zeros((raster_size, raster_size), dtype=np.uint8)

    for stroke in strokes:
        color = 0 if stroke.tool == "eraser" else 255
        pts = np.array(
            [[p.x * scale_x, p.y * scale_y, p.pressure] for p in stroke.points],
            dtype=np.float64,
        )
        base_r = max(1.5, (stroke.width * scale_w) * 0.5)

        if len(pts) == 1:
            cx, cy, pr = pts[0]
            rad = max(1, int(round(base_r * (0.65 + 0.7 * pr))))
            if stroke.nib == "calligraphy":
                axes = (max(1, int(round(rad * 1.25))), max(1, int(round(rad * 0.42))))
                cv2.ellipse(mask, (int(round(cx)), int(round(cy))), axes, -stroke.angle, 0, 360, color, -1)
            else:
                cv2.circle(mask, (int(round(cx)), int(round(cy))), rad, color, -1)
            continue

        sampled = _catmull_rom_samples(pts, step_px=max(1.2, base_r * 0.25))
        if stroke.nib == "calligraphy":
            angle_deg = -stroke.angle
            for x, y, pr in sampled:
                factor = 0.70 + 0.60 * float(np.clip(pr, 0.0, 1.0))
                rx = max(1, int(round(base_r * factor * 1.25)))
                ry = max(1, int(round(base_r * factor * 0.40)))
                cv2.ellipse(mask, (int(round(x)), int(round(y))), (rx, ry), angle_deg, 0, 360, color, -1)
        elif stroke.nib == "marker":
            # Soft rectangular chisel / broad marker feel
            angle_deg = -stroke.angle
            for x, y, pr in sampled:
                factor = 0.85 + 0.30 * float(np.clip(pr, 0.0, 1.0))
                rx = max(1, int(round(base_r * factor * 1.15)))
                ry = max(1, int(round(base_r * factor * 0.68)))
                cv2.ellipse(mask, (int(round(x)), int(round(y))), (rx, ry), angle_deg, 0, 360, color, -1)
        else:
            # Mono / pressure-sensitive round nib using capsules between consecutive samples
            for idx in range(len(sampled)):
                x, y, pr = sampled[idx]
                factor = 0.65 + 0.70 * float(np.clip(pr, 0.0, 1.0))
                r = max(1, int(round(base_r * factor)))
                cv2.circle(mask, (int(round(x)), int(round(y))), r, color, -1)
                if idx > 0:
                    px, py, _ = sampled[idx - 1]
                    cv2.line(
                        mask,
                        (int(round(px)), int(round(py))),
                        (int(round(x)), int(round(y))),
                        color,
                        thickness=max(1, r * 2),
                        lineType=cv2.LINE_8,
                    )

    # Gentle morphological smoothing to eliminate stair-stepping without losing detail
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    return mask


def decode_raster_to_mask(data_url: str, max_bytes: int = 2_500_000) -> np.ndarray:
    """Decode base64 PNG/JPEG/WebP data URL into a clean binary ink mask preserving baseline height."""
    encoded = data_url.split(",", 1)[1] if "," in data_url else data_url
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) > max_bytes:
        raise ValueError("Glyph image exceeds maximum allowed size")
    if not _validate_image_magic(raw):
        raise ValueError("Unsupported or invalid glyph image format")

    arr = np.frombuffer(raw, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if img is None or img.size == 0:
        raise ValueError("Unable to decode glyph image")

    h, w = img.shape[:2]
    if h < 16 or w < 16 or h * w > 16_000_000:
        raise ValueError("Glyph image dimensions out of bounds")

    # Composite alpha cleanly over white background if RGBA
    if img.ndim == 3 and img.shape[2] == 4:
        alpha = img[:, :, 3:4].astype(np.float32) / 255.0
        bgr = img[:, :, :3].astype(np.float32)
        composited = (bgr * alpha + 255.0 * (1.0 - alpha)).astype(np.uint8)
        gray = cv2.cvtColor(composited, cv2.COLOR_BGR2GRAY)
    elif img.ndim == 3:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    else:
        gray = img.copy()

    # Check if canvas is completely blank/near-white before thresholding
    if int(np.min(gray)) > 235:
        return np.zeros((h, w), dtype=np.uint8)

    # Upscale small raster inputs so contour fitting has crisp sub-pixel precision
    if max(h, w) < 600:
        scale_up = 600.0 / max(h, w)
        gray = cv2.resize(
            gray,
            (int(round(w * scale_up)), int(round(h * scale_up))),
            interpolation=cv2.INTER_CUBIC,
        )

    blurred = cv2.GaussianBlur(gray, (3, 3), 0)
    # Use Otsu when contrast is clear, guarded against washed-out noise
    otsu_thresh, thresh = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    if otsu_thresh > 230:
        _, thresh = cv2.threshold(blurred, 200, 255, cv2.THRESH_BINARY_INV)

    # Mask out a tiny 2px outer border WITHOUT slicing/shrinking h (preserves exact 80% baseline!)
    border = max(2, min(4, thresh.shape[0] // 200))
    thresh[:border, :] = 0
    thresh[-border:, :] = 0
    thresh[:, :border] = 0
    thresh[:, -border:] = 0

    return thresh


# ---------------------------------------------------------------------------
# 2. Cubic Bézier Fitting (Schneider's Algorithm with Corner Detection)
# ---------------------------------------------------------------------------

def _signed_area(pts: np.ndarray) -> float:
    x = pts[:, 0]
    y = pts[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def _smooth_closed_polyline(pts: np.ndarray, iterations: int = 2, corner_mask: np.ndarray | None = None) -> np.ndarray:
    """Laplacian-Taubin shrinkage-free smoothing for closed contours while pinning sharp corners."""
    if len(pts) < 6 or iterations <= 0:
        return pts.copy()
    cur = pts.astype(np.float64).copy()
    lam = 0.35
    mu = -0.36  # Taubin inflation step prevents contour shrinkage
    for _ in range(iterations):
        for factor in (lam, mu):
            prev_p = np.roll(cur, 1, axis=0)
            next_p = np.roll(cur, -1, axis=0)
            avg = 0.5 * (prev_p + next_p)
            updated = cur + factor * (avg - cur)
            if corner_mask is not None:
                updated[corner_mask] = cur[corner_mask]
            cur = updated
    return cur


def _resample_closed_contour(pts: np.ndarray, spacing: float) -> np.ndarray:
    """Resample a closed polygon at roughly uniform arc-length intervals."""
    if len(pts) < 4:
        return pts
    closed = np.vstack([pts, pts[0:1]])
    diffs = np.diff(closed, axis=0)
    seg_lens = np.hypot(diffs[:, 0], diffs[:, 1])
    total = float(np.sum(seg_lens))
    if total < spacing * 3:
        return pts

    n_samples = max(8, min(320, int(round(total / spacing))))
    cum = np.concatenate([[0.0], np.cumsum(seg_lens)])
    targets = np.linspace(0.0, total, n_samples, endpoint=False)
    xs = np.interp(targets, cum, closed[:, 0])
    ys = np.interp(targets, cum, closed[:, 1])
    return np.column_stack([xs, ys])


def _detect_corners(pts: np.ndarray, angle_threshold_deg: float = 52.0) -> list[int]:
    """Detect sharp corner indices on a closed uniformly-sampled contour."""
    n = len(pts)
    if n < 8:
        return []
    window = max(2, min(4, n // 12))
    angles = np.zeros(n, dtype=np.float64)

    for i in range(n):
        v1 = pts[i] - pts[(i - window) % n]
        v2 = pts[(i + window) % n] - pts[i]
        n1 = float(np.hypot(v1[0], v1[1]))
        n2 = float(np.hypot(v2[0], v2[1]))
        if n1 < 1e-6 or n2 < 1e-6:
            continue
        cos_a = float(np.clip(np.dot(v1, v2) / (n1 * n2), -1.0, 1.0))
        angles[i] = math.degrees(math.acos(cos_a))

    corners: list[int] = []
    min_sep = max(3, window + 1)
    for i in range(n):
        if angles[i] < angle_threshold_deg:
            continue
        # Local maximum within neighborhood
        is_peak = True
        for offset in range(-window, window + 1):
            if offset == 0:
                continue
            if angles[(i + offset) % n] > angles[i]:
                is_peak = False
                break
        if is_peak:
            if not corners or (i - corners[-1]) >= min_sep:
                corners.append(i)

    # Check wrap-around proximity between last and first corner
    if len(corners) >= 2 and (n - corners[-1] + corners[0]) < min_sep:
        if angles[corners[0]] >= angles[corners[-1]]:
            corners.pop()
        else:
            corners.pop(0)
    return corners


def _normalize(v: np.ndarray) -> np.ndarray:
    norm = float(np.hypot(v[0], v[1]))
    if norm < 1e-9:
        return np.array([1.0, 0.0], dtype=np.float64)
    return v / norm


def _chord_length_parameterize(pts: np.ndarray) -> np.ndarray:
    diffs = np.diff(pts, axis=0)
    dists = np.hypot(diffs[:, 0], diffs[:, 1])
    u = np.concatenate([[0.0], np.cumsum(dists)])
    if u[-1] > 1e-9:
        u /= u[-1]
    return u


def _eval_cubic(bez: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray], u: np.ndarray) -> np.ndarray:
    p0, p1, p2, p3 = bez
    om = 1.0 - u
    return (
        (om**3)[:, None] * p0
        + (3.0 * (om**2) * u)[:, None] * p1
        + (3.0 * om * (u**2))[:, None] * p2
        + (u**3)[:, None] * p3
    )


def _generate_cubic_bezier(
    pts: np.ndarray, u: np.ndarray, t_hat1: np.ndarray, t_hat2: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Least-squares cubic Bézier fit (Philip Schneider, Graphics Gems 1990)."""
    p0 = pts[0]
    p3 = pts[-1]
    om = 1.0 - u
    b0 = om**3
    b1 = 3.0 * (om**2) * u
    b2 = 3.0 * om * (u**2)
    b3 = u**3

    a1 = b1[:, None] * t_hat1[None, :]
    a2 = b2[:, None] * t_hat2[None, :]

    c00 = float(np.sum(a1 * a1))
    c01 = float(np.sum(a1 * a2))
    c11 = float(np.sum(a2 * a2))

    tmp = pts - ((b0 + b1)[:, None] * p0 + (b2 + b3)[:, None] * p3)
    x0 = float(np.sum(a1 * tmp))
    x1 = float(np.sum(a2 * tmp))

    det_c0_c1 = c00 * c11 - c01 * c01
    det_c0_x = c00 * x1 - c01 * x0
    det_x_c1 = x0 * c11 - x1 * c01

    alpha_l = 0.0 if abs(det_c0_c1) < 1e-9 else det_x_c1 / det_c0_c1
    alpha_r = 0.0 if abs(det_c0_c1) < 1e-9 else det_c0_x / det_c0_c1

    seg_len = float(np.hypot(p3[0] - p0[0], p3[1] - p0[1]))
    eps = 1e-6 * seg_len
    if alpha_l < eps or alpha_r < eps or alpha_l > seg_len * 1.5 or alpha_r > seg_len * 1.5:
        dist = seg_len / 3.0
        return p0, p0 + t_hat1 * dist, p3 + t_hat2 * dist, p3

    return p0, p0 + t_hat1 * alpha_l, p3 + t_hat2 * alpha_r, p3


def _compute_max_error(
    pts: np.ndarray,
    bez: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray],
    u: np.ndarray,
) -> tuple[float, int]:
    evaluated = _eval_cubic(bez, u)
    sq_dists = np.sum((evaluated - pts) ** 2, axis=1)
    split_idx = int(np.argmax(sq_dists))
    if split_idx <= 0:
        split_idx = 1
    elif split_idx >= len(pts) - 1:
        split_idx = len(pts) - 2
    return float(sq_dists[split_idx]), split_idx


def _reparameterize(
    pts: np.ndarray,
    u: np.ndarray,
    bez: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray],
) -> np.ndarray:
    """One Newton-Raphson iteration to refine curve parameters u."""
    p0, p1, p2, p3 = bez
    q = _eval_cubic(bez, u)
    # First derivative
    d1_0, d1_1, d1_2 = 3.0 * (p1 - p0), 3.0 * (p2 - p1), 3.0 * (p3 - p2)
    om = 1.0 - u
    q1 = (om**2)[:, None] * d1_0 + (2.0 * om * u)[:, None] * d1_1 + (u**2)[:, None] * d1_2
    # Second derivative
    d2_0, d2_1 = 2.0 * (d1_1 - d1_0), 2.0 * (d1_2 - d1_1)
    q2 = om[:, None] * d2_0 + u[:, None] * d2_1

    diff = q - pts
    num = np.sum(diff * q1, axis=1)
    den = np.sum(q1 * q1, axis=1) + np.sum(diff * q2, axis=1)
    safe = np.abs(den) > 1e-9
    u_next = u.copy()
    u_next[safe] = u[safe] - num[safe] / den[safe]
    u_next[0] = 0.0
    u_next[-1] = 1.0
    return np.clip(u_next, 0.0, 1.0)


def _fit_cubic_recursive(
    pts: np.ndarray,
    t_hat1: np.ndarray,
    t_hat2: np.ndarray,
    max_error_sq: float,
    depth: int = 0,
) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Return list of (cp1, cp2, p3) cubic Bézier segments fitting pts."""
    if len(pts) <= 2:
        p0, p3 = pts[0], pts[-1]
        dist = float(np.hypot(p3[0] - p0[0], p3[1] - p0[1])) / 3.0
        return [(p0 + t_hat1 * dist, p3 + t_hat2 * dist, p3)]

    u = _chord_length_parameterize(pts)
    bez = _generate_cubic_bezier(pts, u, t_hat1, t_hat2)
    err_sq, split_idx = _compute_max_error(pts, bez, u)
    if err_sq <= max_error_sq or depth >= 8:
        return [(bez[1], bez[2], bez[3])]

    # Try Newton-Raphson reparameterization when error is moderately close
    if err_sq < max_error_sq * 16.0:
        for _ in range(3):
            u = _reparameterize(pts, u, bez)
            bez = _generate_cubic_bezier(pts, u, t_hat1, t_hat2)
            err_sq, split_idx = _compute_max_error(pts, bez, u)
            if err_sq <= max_error_sq:
                return [(bez[1], bez[2], bez[3])]

    # Split at point of worst error
    split_idx = max(1, min(len(pts) - 2, split_idx))
    v_left = pts[split_idx - 1] - pts[split_idx]
    v_right = pts[split_idx] - pts[split_idx + 1]
    t_center = _normalize((v_left + v_right) * 0.5)

    left = _fit_cubic_recursive(pts[: split_idx + 1], t_hat1, t_center, max_error_sq, depth + 1)
    right = _fit_cubic_recursive(pts[split_idx:], -t_center, t_hat2, max_error_sq, depth + 1)
    return left + right


def fit_closed_contour_to_beziers(
    font_pts: np.ndarray,
    smoothing: float = 0.5,
) -> tuple[tuple[float, float], list[tuple[tuple[float, float], tuple[float, float], tuple[float, float]]]]:
    """Fit a closed contour in font-coordinate space into smooth cubic Bézier segments."""
    spacing = 8.0 + smoothing * 8.0
    sampled = _resample_closed_contour(font_pts, spacing=spacing)
    n = len(sampled)
    if n < 4:
        start = (round(float(sampled[0, 0]), 1), round(float(sampled[0, 1]), 1))
        segs = []
        for idx in range(1, n + 1):
            p_prev = sampled[(idx - 1) % n]
            p_curr = sampled[idx % n]
            cp1 = p_prev + (p_curr - p_prev) / 3.0
            cp2 = p_prev + (p_curr - p_prev) * (2.0 / 3.0)
            segs.append(
                (
                    (round(float(cp1[0]), 1), round(float(cp1[1]), 1)),
                    (round(float(cp2[0]), 1), round(float(cp2[1]), 1)),
                    (round(float(p_curr[0]), 1), round(float(p_curr[1]), 1)),
                )
            )
        return start, segs

    corners = _detect_corners(sampled, angle_threshold_deg=48.0 + smoothing * 14.0)
    corner_mask = np.zeros(n, dtype=bool)
    for c in corners:
        corner_mask[c] = True

    smooth_iters = 1 + int(round(smoothing * 4))
    smoothed = _smooth_closed_polyline(sampled, iterations=smooth_iters, corner_mask=corner_mask)

    # Split closed loop into sub-chains
    if not corners:
        # Smooth loop (e.g. 'o', '0', dot): split at horizontal extrema so tangents are well-defined
        idx_min = int(np.argmin(smoothed[:, 0]))
        idx_max = int(np.argmax(smoothed[:, 0]))
        if idx_min == idx_max:
            idx_max = (idx_min + n // 2) % n
        split_points = sorted({idx_min, idx_max})
        is_smooth_join = True
    else:
        split_points = sorted(corners)
        is_smooth_join = False

    max_err = 3.0 + smoothing * 9.0
    max_err_sq = max_err * max_err

    all_beziers: list[tuple[tuple[float, float], tuple[float, float], tuple[float, float]]] = []
    start_pt = (round(float(smoothed[split_points[0], 0]), 1), round(float(smoothed[split_points[0], 1]), 1))

    num_splits = len(split_points)
    for s_idx in range(num_splits):
        i0 = split_points[s_idx]
        i1 = split_points[(s_idx + 1) % num_splits]
        if i1 > i0:
            chain = smoothed[i0 : i1 + 1]
        else:
            chain = np.vstack([smoothed[i0:], smoothed[: i1 + 1]])

        if len(chain) < 2:
            continue

        if is_smooth_join:
            t_start = _normalize(smoothed[(i0 + 1) % n] - smoothed[(i0 - 1) % n])
            t_end = _normalize(smoothed[(i1 - 1) % n] - smoothed[(i1 + 1) % n])
        else:
            t_start = _normalize(chain[1] - chain[0])
            t_end = _normalize(chain[-2] - chain[-1])

        fitted = _fit_cubic_recursive(chain, t_start, t_end, max_err_sq)
        for cp1, cp2, p3 in fitted:
            all_beziers.append(
                (
                    (round(float(cp1[0]), 1), round(float(cp1[1]), 1)),
                    (round(float(cp2[0]), 1), round(float(cp2[1]), 1)),
                    (round(float(p3[0]), 1), round(float(p3[1]), 1)),
                )
            )

    # Ensure exact closure onto start_pt
    if all_beziers:
        cp1, cp2, _ = all_beziers[-1]
        all_beziers[-1] = (cp1, cp2, start_pt)

    return start_pt, all_beziers


# ---------------------------------------------------------------------------
# 3. OpenType `calt` Contextual Alternates Builder (Non-Consecutive Cyclic!)
# ---------------------------------------------------------------------------

def build_calt_feature(
    base_glyphs: list[str],
    variants_by_base: dict[str, list[str]],
) -> str:
    """
    Build OpenType `calt` rules that vary characters organically across a word—
    both consecutively ("ll", "oo") and non-consecutively ("casa", "banana").
    """
    # Collect glyphs with >= 2 variants (3 total) and glyphs with 1 variant (2 total)
    c0: list[str] = []
    c1: list[str] = []
    c2: list[str] = []
    b0: list[str] = []
    b1: list[str] = []

    for base in base_glyphs:
        alts = variants_by_base.get(base, [])
        if len(alts) >= 2:
            c0.append(base)
            c1.append(alts[0])
            c2.append(alts[1])
        elif len(alts) == 1:
            b0.append(base)
            b1.append(alts[0])

    if not c0 and not b0:
        return ""

    non_variant_glyphs = [g for g in base_glyphs if not variants_by_base.get(g)]
    lines: list[str] = [
        "languagesystem DFLT dflt;",
        "languagesystem latn dflt;",
        "",
    ]

    if c0:
        lines.append(f"@c0 = [{' '.join(c0)}];")
        lines.append(f"@c1 = [{' '.join(c1)}];")
        lines.append(f"@c2 = [{' '.join(c2)}];")
    if b0:
        lines.append(f"@b0 = [{' '.join(b0)}];")
        lines.append(f"@b1 = [{' '.join(b1)}];")

    t0_members = ([] if not c0 else ["@c0"]) + ([] if not b0 else ["@b0"])
    t1_members = ([] if not c1 else ["@c1"]) + ([] if not b1 else ["@b1"])
    lines.append(f"@t0 = [{' '.join(t0_members)}];")
    lines.append(f"@t1 = [{' '.join(t1_members)}];")

    if non_variant_glyphs:
        lines.append(f"@nv = [{' '.join(non_variant_glyphs)}];")

    lines.append("")
    lines.append("feature calt {")

    # Lookup 1: Flowing cyclic rotation across consecutive & word-level letter runs
    lines.append("    lookup calt_cycle {")
    if c0:
        lines.append("        sub @t0 @c0' by @c1;")
        lines.append("        sub @t1 @c0' by @c2;")
    if b0:
        lines.append("        sub @t0 @b0' by @b1;")
    lines.append("    } calt_cycle;")

    # Lookup 2: Non-consecutive repeat protection when separated by non-variant glyphs
    if non_variant_glyphs:
        lines.append("    lookup calt_gap_cycle {")
        if c0:
            lines.append("        sub @c0 @nv @c0' by @c1;")
            lines.append("        sub @c1 @nv @c0' by @c2;")
            lines.append("        sub @c0 @nv @nv @c0' by @c1;")
            lines.append("        sub @c1 @nv @nv @c0' by @c2;")
        if b0:
            lines.append("        sub @b0 @nv @b0' by @b1;")
            lines.append("        sub @b0 @nv @nv @b0' by @b1;")
        lines.append("    } calt_gap_cycle;")

    lines.append("} calt;")
    lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# 4. Full Font Compilation Pipeline (UFO -> OTF / TTF / WOFF2)
# ---------------------------------------------------------------------------

def _create_notdef(font: ufoLib2.Font) -> None:
    glyph = font.newGlyph(".notdef")
    glyph.width = 500
    pen = glyph.getPen()
    # Outer CCW rectangle
    pen.moveTo((60, 0))
    pen.lineTo((440, 0))
    pen.lineTo((440, 700))
    pen.lineTo((60, 700))
    pen.closePath()
    # Inner CW hollow cutout
    pen.moveTo((110, 50))
    pen.lineTo((110, 650))
    pen.lineTo((390, 650))
    pen.lineTo((390, 50))
    pen.closePath()


def _create_space(font: ufoLib2.Font, width: int) -> None:
    glyph = font.newGlyph("space")
    glyph.unicodes = [0x0020]
    glyph.width = width


def _populate_glyph_from_mask(
    glyph: ufoLib2.objects.Glyph,
    mask: np.ndarray,
    char: str,
    letter_spacing: int,
    smoothing: float,
    size_scale: float = 1.0,
) -> bool:
    """Trace ink contours from binary mask into cubic Bézier outlines on `glyph`."""
    h, w = mask.shape[:2]
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_NONE)
    if not contours or hierarchy is None:
        glyph.width = 360
        return False

    hierarchy = hierarchy[0]
    min_contour_area = max(6.0, float(h * w) * 0.000025)

    valid_indices = [i for i, cnt in enumerate(contours) if cv2.contourArea(cnt) >= min_contour_area]
    if not valid_indices:
        glyph.width = 360
        return False

    all_points = np.vstack([contours[i] for i in valid_indices])
    min_x = float(np.min(all_points[:, :, 0]))
    max_x = float(np.max(all_points[:, :, 0]))
    orig_w = max_x - min_x

    scale = (CANVAS_EM_UNITS * size_scale) / float(h)
    baseline_y = float(h) * BASELINE_RATIO

    # Balanced left & right sidebearings, slightly tighter for narrow punctuation
    if char in NARROW_PUNCTUATION:
        lsb = max(20, int(round(letter_spacing * 0.65)))
        rsb = max(20, int(round(letter_spacing * 0.65)))
    else:
        lsb = letter_spacing
        rsb = letter_spacing

    pen = glyph.getPen()
    drawn_contours = 0

    for i in valid_indices:
        cnt = contours[i]
        depth = 0
        parent_idx = int(hierarchy[i][3])
        while parent_idx != -1:
            depth += 1
            parent_idx = int(hierarchy[parent_idx][3])
        is_hole = (depth % 2) != 0

        raw_pts = cnt[:, 0, :].astype(np.float64)
        fx = (raw_pts[:, 0] - min_x) * scale + float(lsb)
        fy = (baseline_y - raw_pts[:, 1]) * scale
        font_pts = np.column_stack([fx, fy])

        area = _signed_area(font_pts)
        if abs(area) < 12.0:
            continue

        # CFF/PostScript convention: outer contours CCW (area > 0), holes CW (area < 0)
        if (not is_hole and area < 0) or (is_hole and area > 0):
            font_pts = font_pts[::-1]

        start_pt, beziers = fit_closed_contour_to_beziers(font_pts, smoothing=smoothing)
        if not beziers:
            continue

        pen.moveTo(start_pt)
        for cp1, cp2, p3 in beziers:
            pen.curveTo(cp1, cp2, p3)
        pen.closePath()
        drawn_contours += 1

    if drawn_contours == 0:
        glyph.width = 360
        return False

    glyph.width = max(120, int(round(orig_w * scale)) + lsb + rsb)
    return True


def _normalize_glyph_inputs(items: list[GlyphInput]) -> list[tuple[str, int, GlyphInput]]:
    """
    Deduplicate glyphs per (char, variant) and ensure every character has a base variant (0)
    so OpenType `calt` feature compilation never references a missing base glyph.
    """
    grouped: dict[str, dict[int, GlyphInput]] = {}
    for item in items:
        if item.caracter == " ":
            continue
        grouped.setdefault(item.caracter, {})[item.variante] = item

    normalized: list[tuple[str, int, GlyphInput]] = []
    for char, var_map in grouped.items():
        ordered_variants = sorted(var_map.keys())
        # Re-index contiguously starting at 0 (0, 1, 2, ...) so missing base never crashes fontmake
        for new_idx, orig_idx in enumerate(ordered_variants):
            normalized.append((char, new_idx, var_map[orig_idx]))
    return normalized


@dataclass
class CompileConfig:
    max_image_bytes: int = 2_500_000


def compile_font(
    letras: list[GlyphInput],
    metadata: FontMetadataInput,
    config: CompileConfig | None = None,
) -> GenerateFontResponse:
    """Compile user-drawn glyphs into requested font formats (.otf, .ttf, .woff2)."""
    cfg = config or CompileConfig()
    family_name = sanitize_font_family(metadata.family_name)
    file_stem = sanitize_filename_stem(family_name)

    font = ufoLib2.Font()
    font.info.familyName = family_name
    font.info.styleName = "Regular"
    font.info.unitsPerEm = UNITS_PER_EM
    font.info.ascender = ASCENDER
    font.info.descender = DESCENDER
    font.info.xHeight = X_HEIGHT
    font.info.capHeight = CAP_HEIGHT
    font.info.openTypeHheaAscender = 900
    font.info.openTypeHheaDescender = -250
    font.info.openTypeHheaLineGap = 0
    font.info.openTypeOS2TypoAscender = 800
    font.info.openTypeOS2TypoDescender = -200
    font.info.openTypeOS2TypoLineGap = 200
    font.info.openTypeOS2WinAscent = 950
    font.info.openTypeOS2WinDescent = 260
    font.info.versionMajor = 2
    font.info.versionMinor = 0
    designer = (metadata.designer or "").strip()[:64]
    font.info.openTypeNameDesigner = designer or "SoulScript Studio"
    font.info.copyright = f"Created with SoulScript{f' by {designer}' if designer else ''}"

    _create_notdef(font)
    _create_space(font, width=metadata.space_width)

    normalized = _normalize_glyph_inputs(letras)
    base_glyphs: list[str] = []
    variants_by_base: dict[str, list[str]] = {}
    warnings: list[str] = []
    glyph_count = 0
    variant_count = 0

    for char, variant_idx, item in normalized:
        base_name, codepoint = glyph_base_name(char)
        glyph_name = glyph_variant_name(base_name, variant_idx)

        try:
            if item.strokes:
                mask = render_strokes_to_mask(
                    strokes=item.strokes,
                    canvas_width=item.canvas_width,
                    canvas_height=item.canvas_height,
                )
            elif item.svg_path:
                mask = decode_raster_to_mask(item.svg_path, max_bytes=cfg.max_image_bytes)
            else:
                continue
        except Exception as exc:
            warnings.append(f"Se omitió '{char}' (v{variant_idx + 1}): {exc}")
            continue

        glyph = font.newGlyph(glyph_name)
        if variant_idx == 0 and codepoint is not None:
            glyph.unicodes = [codepoint]

        ok = _populate_glyph_from_mask(
            glyph=glyph,
            mask=mask,
            char=char,
            letter_spacing=metadata.letter_spacing,
            smoothing=metadata.smoothing,
            size_scale=metadata.size_scale,
        )
        if not ok:
            # Remove empty variant glyphs so calt doesn't swap visible text to blank
            if variant_idx > 0:
                del font[glyph_name]
                warnings.append(f"Variante vacía omitida para '{char}' (v{variant_idx + 1}).")
                continue
            warnings.append(f"El carácter '{char}' parecía vacío; se conservó espacio por defecto.")

        glyph_count += 1
        if variant_idx == 0:
            base_glyphs.append(base_name)
            variants_by_base.setdefault(base_name, [])
        else:
            variant_count += 1
            variants_by_base.setdefault(base_name, []).append(glyph_name)

    if glyph_count == 0:
        raise ValueError("No se encontraron trazos válidos para compilar la fuente.")

    calt_text = ""
    if metadata.enable_calt and variant_count > 0:
        calt_text = build_calt_feature(base_glyphs, variants_by_base)
        if calt_text:
            font.features.text = calt_text

    requested_formats = list(metadata.formats)
    needs_otf = "otf" in requested_formats
    needs_ttf = "ttf" in requested_formats or "woff2" in requested_formats

    artifacts: dict[str, CompiledFontArtifact] = {}

    with tempfile.TemporaryDirectory(prefix="soulscript_") as tmpdir:
        ufo_path = os.path.join(tmpdir, f"{file_stem}.ufo")
        build_dir = os.path.join(tmpdir, "build")
        os.makedirs(build_dir, exist_ok=True)
        font.save(ufo_path, overwrite=True)

        fontmake_outputs: list[str] = []
        if needs_otf:
            fontmake_outputs.append("otf")
        if needs_ttf:
            fontmake_outputs.append("ttf")
        if not fontmake_outputs:
            fontmake_outputs = ["otf"]

        cmd = [
            sys.executable,
            "-m",
            "fontmake",
            "-u",
            ufo_path,
            "-o",
            *fontmake_outputs,
            "--output-dir",
            build_dir,
        ]
        result = subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=90)
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "Error desconocido de fontmake").strip()
            raise RuntimeError(f"Error al compilar la fuente: {detail[:500]}")

        def _find_built(ext: str) -> str | None:
            for fname in sorted(os.listdir(build_dir)):
                if fname.lower().endswith(f".{ext}"):
                    return os.path.join(build_dir, fname)
            return None

        otf_path = _find_built("otf")
        ttf_path = _find_built("ttf")

        if "otf" in requested_formats and otf_path:
            data = open(otf_path, "rb").read()
            artifacts["otf"] = CompiledFontArtifact(
                format="otf",
                filename=f"{file_stem}.otf",
                mime_type=MIME_TYPES["otf"],
                data_base64=base64.b64encode(data).decode("ascii"),
                size_bytes=len(data),
            )

        if "ttf" in requested_formats and ttf_path:
            data = open(ttf_path, "rb").read()
            artifacts["ttf"] = CompiledFontArtifact(
                format="ttf",
                filename=f"{file_stem}.ttf",
                mime_type=MIME_TYPES["ttf"],
                data_base64=base64.b64encode(data).decode("ascii"),
                size_bytes=len(data),
            )

        if "woff2" in requested_formats:
            source_path = ttf_path or otf_path
            if source_path:
                woff2_path = os.path.join(build_dir, f"{file_stem}.woff2")
                tt = TTFont(source_path)
                tt.flavor = "woff2"
                tt.save(woff2_path)
                tt.close()
                data = open(woff2_path, "rb").read()
                artifacts["woff2"] = CompiledFontArtifact(
                    format="woff2",
                    filename=f"{file_stem}.woff2",
                    mime_type=MIME_TYPES["woff2"],
                    data_base64=base64.b64encode(data).decode("ascii"),
                    size_bytes=len(data),
                )

    if not artifacts:
        raise RuntimeError("No se generó ningún archivo tipográfico.")

    primary = artifacts.get("otf") or artifacts.get("ttf") or next(iter(artifacts.values()))

    return GenerateFontResponse(
        font_file=primary.data_base64,
        filename=primary.filename,
        family_name=family_name,
        glyph_count=glyph_count,
        variant_glyph_count=variant_count,
        calt_enabled=bool(calt_text),
        artifacts=artifacts,
        warnings=warnings,
    )
