#!/usr/bin/env python3
"""Album-slot silhouette styles for Pongso no Tao.

Turn a photo-spot watercolor into a locked / un-photographed album-slot
picture. The pipeline is deterministic and uses only numpy, Pillow and
scipy (no generative models, no learned weights, no OpenCV).

Usage:
  python3 make_silhouette.py INPUT VARIANT OUTPUT.png
  python3 make_silhouette.py INPUT --all --outdir DIR [--id SPOT_ID]
  python3 make_silhouette.py --overview OUT.png --ids ps_p02,ps_p09,ps_p14 \\
      --photos /path/to/cards/photos

VARIANT (aliases in parentheses):
  ink         (a)  flat sepia landform on paper, soft watercolor edge
  wash        (b)  two-tone wash: light sky, dark land, pale sea
  poster      (c)  desaturated posterized sepia with paper texture
  poster-soft (d)  poster, then a soft blur and a light mosaic
                   (use --strength light|medium|heavy)

Paper is RGB 253,251,247. Ink is #3B2A20. Outputs keep the input size.
The art itself has no lettering; only the overview sheet is labelled.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from scipy import ndimage

# ---------------------------------------------------------------------------
# Palette (batch-1 paper and the agreed sepia ink)
# ---------------------------------------------------------------------------
PAPER = np.array([253, 251, 247], dtype=np.float32)
INK = np.array([0x3B, 0x2A, 0x20], dtype=np.float32)  # #3B2A20
# Mid and light washes mixed from the same ink, so the set stays monochrome.
WASH_DARK = INK * 0.82 + PAPER * 0.18
WASH_MID = INK * 0.42 + PAPER * 0.58
WASH_LIGHT = INK * 0.10 + PAPER * 0.90
SEA_TINT = INK * 0.16 + PAPER * 0.84  # slightly cooler later, still sepia
SKY_TINT = INK * 0.04 + PAPER * 0.96

VARIANTS = {
    "ink": "ink",
    "a": "ink",
    "silhouette": "ink",
    "wash": "wash",
    "b": "wash",
    "twotone": "wash",
    "two-tone": "wash",
    "poster": "poster",
    "c": "poster",
    "posterize": "poster",
    "poster-soft": "poster-soft",
    "poster_soft": "poster-soft",
    "d": "poster-soft",
    "soft": "poster-soft",
}
VARIANT_ORDER = ("ink", "wash", "poster")
STRENGTHS = ("light", "medium", "heavy")
# poster-soft: blur (px sigma) then a light mosaic, blended with the blur
# so even "heavy" stays soft, not chunky pixels. Blocks are small vs 960px.
POSTER_SOFT = {
    #        blur  block  mosaic blend
    "light":  {"blur": 2.2, "block": 6,  "mix": 0.28},
    "medium": {"blur": 3.8, "block": 8,  "mix": 0.40},
    "heavy":  {"blur": 6.0, "block": 12, "mix": 0.50},
}

PAPER_SEED = 20261206  # shared grain so a batch of slots sits on one paper


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------
def to_float(im: Image.Image) -> np.ndarray:
    return np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0


def to_uint8(rgb: np.ndarray) -> np.ndarray:
    return np.clip(np.round(rgb * 255.0 if rgb.max() <= 1.5 else rgb), 0, 255).astype(np.uint8)


def luminance(rgb: np.ndarray) -> np.ndarray:
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def local_std(gray: np.ndarray, k: int = 9) -> np.ndarray:
    x = ndimage.uniform_filter(gray, k)
    x2 = ndimage.uniform_filter(gray * gray, k)
    return np.sqrt(np.maximum(x2 - x * x, 0.0))


def rgb_to_hsv(rgb: np.ndarray):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    v = maxc
    s = np.where(maxc < 1e-6, 0.0, (maxc - minc) / np.maximum(maxc, 1e-6))
    denom = np.maximum(maxc - minc, 1e-6)
    rc, gc, bc = (maxc - r) / denom, (maxc - g) / denom, (maxc - b) / denom
    h = np.zeros_like(maxc)
    h = np.where((maxc == r) & (maxc != minc), (bc - gc) % 6.0, h)
    h = np.where((maxc == g) & (maxc != minc), 2.0 + rc - bc, h)
    h = np.where((maxc == b) & (maxc != minc), 4.0 + gc - rc, h)
    return h / 6.0, s, v


def mix(a: np.ndarray, b: np.ndarray, t) -> np.ndarray:
    t = np.asarray(t, dtype=np.float32)
    if t.ndim == 2:
        t = t[..., None]
    return a * (1.0 - t) + b * t


# ---------------------------------------------------------------------------
# Morphology helpers
# ---------------------------------------------------------------------------
def fill_small_holes(mask: np.ndarray, max_size: int) -> np.ndarray:
    """Fill enclosed False-components smaller than max_size."""
    holes = ~mask
    lab, n = ndimage.label(holes)
    if n == 0:
        return mask
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))
    edge.discard(0)
    sizes = ndimage.sum(holes, lab, index=range(1, n + 1))
    out = mask.copy()
    for i, sz in enumerate(sizes, 1):
        if i not in edge and sz <= max_size:
            out[lab == i] = True
    return out


def drop_tiny(mask: np.ndarray, other: np.ndarray, min_size: int):
    lab, n = ndimage.label(mask)
    if n == 0:
        return mask, other
    sizes = ndimage.sum(mask, lab, index=range(1, n + 1))
    drop = [i for i, sz in enumerate(sizes, 1) if sz < min_size]
    if not drop:
        return mask, other
    sel = np.isin(lab, drop)
    return mask & ~sel, other | sel


def flood_from_seeds(eligible: np.ndarray, seeds: np.ndarray, connectivity: int = 2) -> np.ndarray:
    structure = ndimage.generate_binary_structure(2, connectivity)
    use = seeds & eligible
    if not np.any(use):
        return np.zeros_like(eligible)
    lab, _ = ndimage.label(eligible, structure=structure)
    ids = set(np.unique(lab[use]))
    ids.discard(0)
    return np.isin(lab, list(ids)) if ids else np.zeros_like(eligible)


# ---------------------------------------------------------------------------
# Segmentation
# ---------------------------------------------------------------------------
def _horizon_row(gray: np.ndarray) -> tuple[int, float]:
    """Strongest consistent horizontal edge in the mid band, and its strength ratio."""
    h, w = gray.shape
    sm = ndimage.gaussian_filter(gray, 1.5)
    dy = np.abs(ndimage.sobel(sm, axis=0))
    wide = ndimage.uniform_filter(dy, size=(1, max(15, w // 20)))
    energy = wide.mean(axis=1)
    lo, hi = int(h * 0.28), int(h * 0.82)
    k = int(np.argmax(energy[lo:hi]))
    row = lo + k
    peak = float(energy[lo + k])
    med = float(np.median(energy))
    return row, peak / (med + 1e-6)


def _kmeans2(feat: np.ndarray, init_a: np.ndarray, init_b: np.ndarray, niter: int = 8):
    """Deterministic 2-class k-means with fixed initial centres."""
    ca = init_a.astype(np.float32).copy()
    cb = init_b.astype(np.float32).copy()
    lab = np.zeros(feat.shape[0], dtype=bool)
    for _ in range(niter):
        da = ((feat - ca) ** 2).sum(-1)
        db = ((feat - cb) ** 2).sum(-1)
        lab = da <= db
        if lab.any():
            ca = feat[lab].mean(0)
        if (~lab).any():
            cb = feat[~lab].mean(0)
    return lab, ca, cb


def _keep_touching_horizon(mask: np.ndarray, row: int, also_sides: bool = True) -> np.ndarray:
    """Keep only components that touch the horizon row (and optionally mid-frame sides)."""
    if not mask.any():
        return mask
    h, w = mask.shape
    lab, n = ndimage.label(mask)
    if n == 0:
        return mask
    r = int(np.clip(row, 0, h - 1))
    touch = set(np.unique(lab[r]))
    if also_sides:
        mid = int(h * 0.35)
        touch |= set(np.unique(lab[mid:, 0])) | set(np.unique(lab[mid:, -1]))
    touch.discard(0)
    return np.isin(lab, list(touch)) if touch else np.zeros_like(mask)


def _trim_short_columns(land: np.ndarray, sea_level: int, min_h: int = 22) -> np.ndarray:
    """Drop thin horizon bars (glow / dark water), keep real peaks and islets."""
    h, w = land.shape
    out = land.copy()
    for x in range(w):
        col = land[:sea_level, x]
        if not col.any():
            continue
        top = int(np.flatnonzero(col)[0])
        if (sea_level - top) < min_h:
            out[:sea_level, x] = False
    return out


def _cleanup_masks(sky: np.ndarray, sea: np.ndarray, land: np.ndarray, min_frac: float = 0.003):
    """Open/close, fill small holes, drop islands under min_frac of the frame."""
    cap = int(round(min_frac * land.size))
    land = ndimage.binary_opening(land, np.ones((3, 3)))
    land = ndimage.binary_closing(land, np.ones((5, 5)))
    sea = ndimage.binary_opening(sea, np.ones((3, 3)))
    sea = ndimage.binary_closing(sea, np.ones((5, 5)))
    land = fill_small_holes(land, cap)
    sea = fill_small_holes(sea, cap)
    sky = fill_small_holes(sky, cap)
    land = land & ~sky
    sea = sea & ~sky & ~land
    land, sea = drop_tiny(land, sea, cap)
    sea, land = drop_tiny(sea, land, cap)
    rem = ~(sky | sea | land)
    land |= rem & ndimage.binary_dilation(land, iterations=2)
    rem = ~(sky | sea | land)
    sea |= rem & ndimage.binary_dilation(sea, iterations=2)
    rem = ~(sky | sea | land)
    sky |= rem
    land = land & ~sky
    sea = ~sky & ~land
    return sky, sea, land


def _night_above(gray, blueness, sea_level, h, w):
    """Sky = everything above the horizon except a dark, compact rock silhouette."""
    rowmap = np.broadcast_to(np.arange(h, dtype=np.int32)[:, None], (h, w)).copy()
    above = rowmap < sea_level
    p80 = np.zeros(h, np.float32)
    for y in range(0, min(h, sea_level + 1)):
        p80[y] = float(np.percentile(gray[y], 80))
    if sea_level + 1 < h:
        p80[sea_level + 1 :] = p80[min(sea_level, h - 1)]
    p80 = ndimage.median_filter(p80, 7)
    sky_ref = p80[:, None]

    # Bright or blue-dominant pixels (Milky Way, stars, horizon glow) are sky.
    definitely_sky = above & (
        (gray >= sky_ref - 0.05)
        | ((blueness > 0.14) & (gray > 0.16))
        | (rowmap < int(h * 0.28))
    )
    # Land core: clearly darker than the sky in the same row, not in the upper frame.
    land = above & (gray < sky_ref - 0.10) & ~definitely_sky & (rowmap >= int(h * 0.28))
    land = _keep_touching_horizon(land, sea_level - 1)
    growable = above & ~definitely_sky & (gray < sky_ref - 0.06)
    for _ in range(10):
        new = ndimage.binary_dilation(land, np.ones((3, 3))) & growable
        if np.array_equal(new, land):
            break
        land = new
    land = _keep_touching_horizon(land, sea_level - 1)
    land = ndimage.binary_opening(land, np.ones((5, 5)))
    land = _keep_touching_horizon(land, sea_level - 1)
    land = ndimage.binary_closing(land, np.ones((5, 5)))
    land = fill_small_holes(land, max_size=800)
    land = _trim_short_columns(land, sea_level, min_h=22)
    land = _keep_touching_horizon(land, sea_level - 1)
    land &= rowmap >= (sea_level - int(h * 0.28))  # compact: cap how far a peak may rise
    sky = above & ~land
    return sky, land


def _night_below(gray, tex, blueness, sea_level, h, w, land_a):
    """Clean sea band plus a solid but limited foreground shore."""
    rowmap = np.broadcast_to(np.arange(h, dtype=np.int32)[:, None], (h, w)).copy()
    below = rowmap >= sea_level - 2
    bases = ndimage.binary_dilation(land_a, np.ones((5, 5))) & below
    rocky = (tex > 0.040) | ((tex > 0.028) & (blueness < 0.10))
    shore_zone = rowmap >= int(h * 0.82)
    shore_seed = np.zeros((h, w), dtype=bool)
    shore_seed[-6:] = below[-6:]
    shore_elig = shore_zone & (rocky | (rowmap >= int(h * 0.90)))
    shore = flood_from_seeds(shore_elig | shore_seed, shore_seed)
    tight = rowmap >= int(h * 0.86)
    shore = ndimage.binary_closing(shore | ~tight, np.ones((13, 13))) & tight & below
    shore = fill_small_holes(shore, 2500)
    # Smooth, fill-down shoreline so the foreground is one solid band, not steps
    tops = np.full(w, -1, dtype=np.int32)
    ys = np.arange(h)
    for x in range(w):
        col = shore[:, x]
        if col.any():
            tops[x] = int(ys[col].min())
    valid = tops >= 0
    if valid.any():
        if valid.sum() >= 2:
            tops[~valid] = np.round(
                np.interp(np.where(~valid)[0], np.where(valid)[0], tops[valid])
            ).astype(np.int32)
        elif valid.sum() == 1:
            tops[:] = tops[valid][0]
        # Raise notches to the local upper envelope, then smooth (avoids a broken wall)
        tops = ndimage.minimum_filter(tops.astype(np.float32), 81)
        tops = ndimage.median_filter(tops, 31).astype(np.int32)
        tops = np.clip(tops, int(h * 0.86), h - 1)
        shore = (rowmap >= tops[None, :]) & below
    land_b = (shore | bases) & below
    sea = below & ~land_b
    return sea, land_b


def _grow_dark_reef(land, sky, gray, blueness, greenness, sea_level):
    """Merge dark reef fragments into land; leave bright / cyan water as sea."""
    h, w = land.shape
    below = np.arange(h)[:, None] >= sea_level - 2
    dark = below & ~sky & (gray < 0.42) & (blueness < 0.06) & (greenness < 0.07)
    land = land | (ndimage.binary_dilation(land, np.ones((11, 11))) & dark)
    land = np.where(
        below,
        ndimage.binary_closing(land | ~below, np.ones((7, 7))) & below,
        land,
    )
    return land


def segment_landscape(rgb: np.ndarray) -> dict:
    """Split a landscape into exclusive sky / sea / land masks.

    Day scenes use a 2-class k-means above the waterline. Night scenes
    treat everything above the horizon as sky except a dark, compact
    rock silhouette (so a Milky Way cannot become land). Sea stays at
    or below the detected horizon.
    """
    h, w = rgb.shape[:2]
    med = np.stack([ndimage.median_filter(rgb[..., c], size=3) for c in range(3)], -1)
    gray = luminance(med)
    tex = local_std(gray, 11)
    hue, sat, val = rgb_to_hsv(med)
    blueness = med[..., 2] - 0.5 * (med[..., 0] + med[..., 1])
    greenness = med[..., 1] - 0.5 * (med[..., 0] + med[..., 2])
    rowmap = np.broadcast_to(np.arange(h, dtype=np.int32)[:, None], (h, w)).copy()

    horiz_row, horiz_ratio = _horizon_row(gray)
    has_horizon = horiz_ratio > 1.6

    # Sky sample: the top band, unless it is a dark cave / overhang
    ycut = max(8, int(h * 0.22))
    ugray = gray[:ycut]
    if float(np.median(ugray)) < 0.28 and float(np.percentile(gray[: int(h * 0.55)], 75)) > 0.35:
        thr = float(np.percentile(gray[: int(h * 0.55)], 75))
        sel = np.zeros((h, w), dtype=bool)
        sel[: int(h * 0.55)] = gray[: int(h * 0.55)] >= thr
        sky_color = np.median(med[sel].reshape(-1, 3), axis=0)
        top_med = float(np.median(gray[sel]))
        top_is_sky = False
    else:
        sky_color = np.median(med[:ycut].reshape(-1, 3), axis=0)
        top_med = float(np.median(ugray))
        top_is_sky = True
    sky_blue = float(sky_color[2] - 0.5 * (sky_color[0] + sky_color[1]))
    is_night = (top_med < 0.42) and (sky_blue > -0.04)
    sea_level = horiz_row if has_horizon else int(h * 0.55)

    veg = (hue > 0.18) & (hue < 0.47) & (sat > 0.18) & (greenness > 0.06)

    if is_night:
        sky, land_a = _night_above(gray, blueness, sea_level, h, w)
        sea, land_b = _night_below(gray, tex, blueness, sea_level, h, w, land_a)
        land = (land_a | land_b) & ~sky
        sea = sea & ~sky & ~land
        sky, sea, land = _cleanup_masks(sky, sea, land)
        return {
            "sky": sky,
            "sea": sea,
            "land": land,
            "is_night": True,
            "has_horizon": bool(has_horizon),
            "horizon_row": int(sea_level),
            "top_med": float(top_med),
            "top_is_sky": bool(top_is_sky),
            "gray": gray,
            "tex": tex,
        }

    # ----- day: 2-class k-means above the waterline -----
    feat = np.concatenate(
        [
            med.reshape(-1, 3),
            gray.reshape(-1, 1),
            blueness.reshape(-1, 1),
            greenness.reshape(-1, 1),
        ],
        1,
    )
    above = rowmap < sea_level
    init_sky = np.array(
        [
            *sky_color,
            top_med,
            sky_blue,
            float(sky_color[1] - 0.5 * (sky_color[0] + sky_color[2])),
        ],
        np.float32,
    )
    band = above & (rowmap >= sea_level - int(h * 0.22))
    if band.any():
        dark = band & (gray <= np.percentile(gray[band], 40))
        if int(dark.sum()) < 50:
            dark = band
        land_color = np.median(med[dark].reshape(-1, 3), axis=0)
        init_land = np.array(
            [
                *land_color,
                float(np.median(gray[dark])),
                float(np.median(blueness[dark])),
                float(np.median(greenness[dark])),
            ],
            np.float32,
        )
    else:
        init_land = init_sky * 0.4

    idx = np.flatnonzero(above.reshape(-1))
    if idx.size:
        lab, ca, cb = _kmeans2(feat[idx], init_sky, init_land, niter=8)
        if np.sum((ca - init_sky) ** 2) > np.sum((cb - init_sky) ** 2):
            lab = ~lab
        sky = np.zeros((h, w), dtype=bool)
        sky.reshape(-1)[idx] = lab
    else:
        sky = np.zeros((h, w), dtype=bool)

    land_a = above & ~sky
    land_a |= veg & above
    land_a = ndimage.binary_closing(land_a, np.ones((5, 5)))
    land_a = fill_small_holes(land_a, 600)
    sky = above & ~land_a

    # Recover a darker sunset wash parked in "land"
    sky_hue = (
        ((hue > 0.45) & (hue < 0.75))
        | (hue < 0.10)
        | (hue > 0.92)
        | (sat < 0.20)
    )
    seeds = np.zeros((h, w), dtype=bool)
    if top_is_sky:
        seeds[:4] = True
    seeds |= sky & (rowmap < int(h * 0.35))
    elig = (sky | (sky_hue & (tex < 0.060) & (greenness < 0.05))) & above & ~veg
    grown = flood_from_seeds(elig, seeds)
    grown &= ~((tex > 0.070) & (val < 0.50))
    sky |= grown
    land_a = above & ~sky

    # ----- sea: at or below the waterline only -----
    below = rowmap >= sea_level - 2
    rocky = tex > 0.050
    hue_water = (hue > 0.35) & (hue < 0.72)
    waterish = below & (tex < 0.075) & (greenness < 0.065)
    waterish &= (blueness > -0.05) | (hue_water & (sat > 0.10))
    foam = below & (val > 0.70) & (sat < 0.25) & (tex < 0.09) & (greenness < 0.05)

    ymax = int(h * 0.88)
    sea_seeds = np.zeros((h, w), dtype=bool)
    for col in range(0, 8):
        sea_seeds[:, col] = below[:, col] & waterish[:, col] & (rowmap[:, col] < ymax)
        sea_seeds[:, w - 1 - col] = (
            below[:, w - 1 - col] & waterish[:, w - 1 - col] & (rowmap[:, w - 1 - col] < ymax)
        )
    sea_seeds |= (rowmap >= sea_level - 2) & (rowmap <= sea_level + 12) & waterish & ~veg
    sea_seeds &= rowmap < ymax
    sea = flood_from_seeds((waterish | foam | sea_seeds) & below & ~veg, sea_seeds)
    sea = ndimage.binary_closing(sea, np.ones((7, 7)))
    sea = fill_small_holes(sea, 400)
    sea &= below

    glitter = below & (val > 0.62) & (tex < 0.10) & (greenness < 0.06) & (rowmap < ymax)
    if sea.any() and glitter.any():
        sea |= flood_from_seeds(glitter | sea, sea)

    shore = (rowmap >= int(h * 0.88)) & (rocky | veg | (tex > 0.03))
    sea &= ~shore
    land_below = below & ~sea

    land = (land_a | land_below) & ~sky
    land = _grow_dark_reef(land, sky, gray, blueness, greenness, sea_level)
    sea = below & ~land & ~sky
    sky, sea, land = _cleanup_masks(sky, sea, land)

    return {
        "sky": sky,
        "sea": sea,
        "land": land,
        "is_night": False,
        "has_horizon": bool(has_horizon),
        "horizon_row": int(sea_level),
        "top_med": float(top_med),
        "top_is_sky": bool(top_is_sky),
        "gray": gray,
        "tex": tex,
    }


# ---------------------------------------------------------------------------
# Paper grain and watercolor edges
# ---------------------------------------------------------------------------
def value_noise(h: int, w: int, seed: int, octaves: int = 5, base: int = 8) -> np.ndarray:
    """Deterministic fBm value noise in [0, 1], bilinear upsampling."""
    rng = np.random.RandomState(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    total = 0.0
    for o in range(octaves):
        gh = max(2, int(round(h / (base * (2 ** (octaves - 1 - o))))) + 1)
        gw = max(2, int(round(w / (base * (2 ** (octaves - 1 - o))))) + 1)
        grid = rng.rand(gh, gw).astype(np.float32)
        # bilinear upsample to (h, w)
        ys = np.linspace(0, gh - 1, h, dtype=np.float32)
        xs = np.linspace(0, gw - 1, w, dtype=np.float32)
        y0 = np.floor(ys).astype(np.int32)
        x0 = np.floor(xs).astype(np.int32)
        y1 = np.clip(y0 + 1, 0, gh - 1)
        x1 = np.clip(x0 + 1, 0, gw - 1)
        fy = (ys - y0)[:, None]
        fx = (xs - x0)[None, :]
        g00 = grid[y0[:, None], x0[None, :]]
        g01 = grid[y0[:, None], x1[None, :]]
        g10 = grid[y1[:, None], x0[None, :]]
        g11 = grid[y1[:, None], x1[None, :]]
        up = g00 * (1 - fy) * (1 - fx) + g01 * (1 - fy) * fx + g10 * fy * (1 - fx) + g11 * fy * fx
        acc += amp * up
        total += amp
        amp *= 0.55
    acc = acc / total
    # stretch to 0..1
    acc = (acc - acc.min()) / (acc.max() - acc.min() + 1e-8)
    return acc


def paper_texture(h: int, w: int, strength: float = 0.045) -> np.ndarray:
    """Warm paper RGB with a shared, deterministic grain."""
    n = value_noise(h, w, PAPER_SEED, octaves=5, base=10)
    n2 = value_noise(h, w, PAPER_SEED + 17, octaves=3, base=3)  # finer fibres
    grain = (n * 0.72 + n2 * 0.28) * 2.0 - 1.0
    paper = np.broadcast_to(PAPER / 255.0, (h, w, 3)).copy()
    paper = np.clip(paper + grain[..., None] * strength, 0.0, 1.0)
    return paper


def soft_mask(mask: np.ndarray, edge: float = 4.5, jitter: float = 3.2, seed: int = 0) -> np.ndarray:
    """Soft, slightly ragged watercolor edge from a binary mask."""
    mask_b = mask.astype(bool)
    if mask_b.all():
        return np.ones(mask_b.shape, dtype=np.float32)
    if not mask_b.any():
        return np.zeros(mask_b.shape, dtype=np.float32)
    dist_in = ndimage.distance_transform_edt(mask_b).astype(np.float32)
    dist_out = ndimage.distance_transform_edt(~mask_b).astype(np.float32)
    signed = dist_in - dist_out
    h, w = mask_b.shape
    noise = value_noise(h, w, PAPER_SEED + 101 + int(seed), octaves=4, base=12) * 2.0 - 1.0
    signed = signed + noise * jitter
    t = np.clip((signed + edge) / (max(edge, 0.1) * 2.0), 0.0, 1.0)
    # smoothstep
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


# ---------------------------------------------------------------------------
# Variants
# ---------------------------------------------------------------------------
def render_ink(rgb: np.ndarray, seg: dict) -> np.ndarray:
    """(a) Flat sepia landform on paper, soft watercolor edge."""
    h, w = rgb.shape[:2]
    paper = paper_texture(h, w, 0.04)
    land_a = soft_mask(seg["land"], edge=5.0, jitter=3.6, seed=1)
    sea_a = soft_mask(seg["sea"], edge=4.0, jitter=2.4, seed=2) * 0.18  # whisper of sea
    # a slightly larger, paler under-wash so the edge bleeds
    land_bleed = soft_mask(seg["land"], edge=9.0, jitter=5.0, seed=3) * 0.28

    out = paper.copy()
    out = mix(out, (WASH_MID / 255.0), sea_a)
    out = mix(out, (WASH_MID / 255.0), land_bleed)
    out = mix(out, (INK / 255.0), land_a)
    return out


def render_wash(rgb: np.ndarray, seg: dict) -> np.ndarray:
    """(b) Two-tone wash: light sky, dark land; sea a pale mid wash."""
    h, w = rgb.shape[:2]
    paper = paper_texture(h, w, 0.035)
    gray = seg["gray"]

    sky_a = soft_mask(seg["sky"], edge=5.5, jitter=3.0, seed=11)
    sea_a = soft_mask(seg["sea"], edge=5.0, jitter=2.8, seed=12)
    land_a = soft_mask(seg["land"], edge=4.5, jitter=3.2, seed=13)

    # Very slight luminance variation inside the land wash (still a wash, not a tracing)
    land_lum = gray.copy()
    land_lum = ndimage.gaussian_filter(land_lum, 1.2)
    # compress to a narrow range around the dark wash
    if seg["land"].any():
        lo, hi = np.percentile(land_lum[seg["land"]], [8, 92])
        n = np.clip((land_lum - lo) / (hi - lo + 1e-6), 0.0, 1.0)
    else:
        n = land_lum
    land_col = mix(WASH_DARK / 255.0, INK / 255.0, 0.35 + 0.45 * (1.0 - n))

    # Sky: almost paper, a faint warm wash (night: a slightly deeper wash)
    if seg["is_night"]:
        sky_col = mix(PAPER / 255.0, INK / 255.0, 0.10)
    else:
        sky_col = SKY_TINT / 255.0

    sea_col = SEA_TINT / 255.0

    out = paper.copy()
    out = mix(out, sky_col, sky_a * 0.85)
    out = mix(out, sea_col, sea_a)
    # pale under-bleed for the land
    land_bleed = soft_mask(seg["land"], edge=8.5, jitter=4.5, seed=14) * 0.25
    out = mix(out, WASH_MID / 255.0, land_bleed)
    out = mix(out, land_col, land_a)

    # a hairline of darker ink along the land silhouette (pen feel, kept light)
    edge = np.abs(ndimage.sobel(land_a, axis=0)) + np.abs(ndimage.sobel(land_a, axis=1))
    edge = ndimage.gaussian_filter(edge, 0.6)
    if edge.max() > 0:
        edge = np.clip(edge / (np.percentile(edge, 98) + 1e-6), 0, 1) ** 1.2
    out = mix(out, INK / 255.0, edge * 0.28 * land_a)
    return out


def _posterize(rgb: np.ndarray, seg: dict, *, n_levels: int = 4, region_mix: bool | None = None) -> np.ndarray:
    """Shared posterize (no paper grain). Used by poster and poster-soft.

    n_levels=4 is the original painter look. n_levels=3 flattens mid-tones
    toward a shape-and-sky silhouette (album v3.1). Default region_mix is
    on for 4-level and off for 3-level, so 3-level stays a flat shape.
    """
    gray = luminance(rgb)
    # gentle blur so poster levels don't pick up film-grain speckles
    g = ndimage.gaussian_filter(gray, 0.8, mode="reflect")
    if n_levels <= 3:
        levels = np.array([0.40, 0.68], dtype=np.float32)
        colors = np.stack([
            INK / 255.0,
            mix(INK / 255.0, PAPER / 255.0, 0.45),
            mix(PAPER / 255.0, INK / 255.0, 0.08),
        ], axis=0)
        width = 0.06
        if region_mix is None:
            region_mix = False
    else:
        levels = np.array([0.28, 0.48, 0.72], dtype=np.float32)
        colors = np.stack([
            INK / 255.0,
            WASH_DARK / 255.0,
            WASH_MID / 255.0,
            mix(PAPER / 255.0, WASH_LIGHT / 255.0, 0.35),
        ], axis=0)
        width = 0.05
        if region_mix is None:
            region_mix = True
    n = int(colors.shape[0])
    breaks = [0.0, *levels.tolist(), 1.0]
    weights = []
    for i in range(n):
        lo, hi = breaks[i], breaks[i + 1]
        if i == 0:
            wt = 1.0 - _smoothstep(g, hi - width, hi + width)
        elif i == n - 1:
            wt = _smoothstep(g, lo - width, lo + width)
        else:
            wt = _smoothstep(g, lo - width, lo + width) * (1.0 - _smoothstep(g, hi - width, hi + width))
        weights.append(wt)
    W = np.stack(weights, axis=-1)
    W = W / (W.sum(axis=-1, keepdims=True) + 1e-8)
    poster = (W[..., None] * colors.reshape(1, 1, n, 3)).sum(axis=2)

    if region_mix:
        sky_a = soft_mask(seg["sky"], edge=5.0, jitter=2.5, seed=21)
        land_a = soft_mask(seg["land"], edge=4.0, jitter=2.8, seed=22)
        sea_a = soft_mask(seg["sea"], edge=4.0, jitter=2.2, seed=23)
        poster = mix(poster, colors[-1], sky_a * 0.35)
        poster = mix(poster, colors[min(2, n - 1)], sea_a * 0.20)
        poster = mix(poster, colors[min(1, n - 1)], land_a * 0.18)
    return poster


def _apply_paper_grain(rgb: np.ndarray, strength: float = 0.055, mix_amt: float = 0.85) -> np.ndarray:
    h, w = rgb.shape[:2]
    paper = paper_texture(h, w, strength)
    grain = paper / (PAPER / 255.0 + 1e-6)
    multiplied = np.clip(rgb * (0.72 + 0.28 * grain), 0.0, 1.0)
    return mix(rgb, multiplied, mix_amt)


def render_poster(rgb: np.ndarray, seg: dict) -> np.ndarray:
    """(c) Desaturated posterized sepia with paper-texture overlay."""
    return _apply_paper_grain(_posterize(rgb, seg))


def _box_mosaic(rgb: np.ndarray, block: int) -> np.ndarray:
    """Box-downsample by `block`, bilinear-upsample back. Deterministic.

    Block edges stay soft (bilinear, not nearest), so this is a hint of
    mosaic rather than chunky pixels. `block` should divide both sides
    when it can; leftover is padded with edge values and cropped.
    """
    block = max(int(block), 1)
    h, w, c = rgb.shape
    ph = (block - h % block) % block
    pw = (block - w % block) % block
    padded = np.pad(rgb, ((0, ph), (0, pw), (0, 0)), mode="edge")
    H, W = padded.shape[:2]
    nh, nw = H // block, W // block
    small = padded.reshape(nh, block, nw, block, c).mean(axis=(1, 3))
    # bilinear upsample to the padded size
    ys = np.linspace(0, nh - 1, H, dtype=np.float64)
    xs = np.linspace(0, nw - 1, W, dtype=np.float64)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.clip(y0 + 1, 0, nh - 1)
    x1 = np.clip(x0 + 1, 0, nw - 1)
    fy = (ys - y0).astype(np.float32)[:, None, None]
    fx = (xs - x0).astype(np.float32)[None, :, None]
    g00 = small[y0[:, None], x0[None, :]]
    g01 = small[y0[:, None], x1[None, :]]
    g10 = small[y1[:, None], x0[None, :]]
    g11 = small[y1[:, None], x1[None, :]]
    up = g00 * (1 - fy) * (1 - fx) + g01 * (1 - fy) * fx + g10 * fy * (1 - fx) + g11 * fy * fx
    return up[:h, :w].astype(np.float32)


def render_poster_soft(
    rgb: np.ndarray,
    seg: dict,
    strength: str = "medium",
    *,
    scale: float = 1.0,
    tone_levels: int = 4,
    region_mix: bool | None = None,
    mix_amt: float | None = None,
) -> np.ndarray:
    """(d) Posterize, then a gaussian blur and a light mosaic.

    Paper grain is applied last so the grain stays fine, not blocky.
    `scale` multiplies the strength's blur sigma and mosaic block (album v3.1
    uses 1.5 on heavy). `tone_levels=3` flattens mid-tones to a shape and sky.
    Defaults keep the original painter light/medium/heavy look.
    """
    if strength not in POSTER_SOFT:
        raise ValueError(f"Unknown strength {strength!r}. Use light|medium|heavy.")
    p = POSTER_SOFT[strength]
    blur = p["blur"] * float(scale)
    block = max(1, int(round(p["block"] * float(scale))))
    mix_v = p["mix"] if mix_amt is None else float(mix_amt)
    poster = _posterize(rgb, seg, n_levels=tone_levels, region_mix=region_mix)
    blurred = ndimage.gaussian_filter(poster, sigma=(blur, blur, 0), mode="reflect")
    mosaicked = _box_mosaic(blurred, block)
    soft = mix(blurred, mosaicked, mix_v)
    return _apply_paper_grain(soft)


def _smoothstep(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


RENDER = {"ink": render_ink, "wash": render_wash, "poster": render_poster}


def render(im: Image.Image, variant: str, strength: str = "medium", **kwargs) -> Image.Image:
    name = VARIANTS[variant]
    rgb = to_float(im)
    seg = segment_landscape(rgb)
    if name == "poster-soft":
        out = render_poster_soft(rgb, seg, strength, **kwargs)
    else:
        out = RENDER[name](rgb, seg)
    return Image.fromarray(to_uint8(out * 255.0), "RGB")


def debug_mask(im: Image.Image) -> Image.Image:
    rgb = to_float(im)
    seg = segment_landscape(rgb)
    out = np.zeros(seg["sky"].shape + (3,), np.uint8)
    out[seg["sky"]] = (135, 190, 230)
    out[seg["sea"]] = (70, 140, 170)
    out[seg["land"]] = (90, 70, 40)
    return Image.fromarray(out, "RGB")


# ---------------------------------------------------------------------------
# Overview sheet
# ---------------------------------------------------------------------------
def _font(size: int):
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ):
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def make_overview(
    items: list[tuple[str, Image.Image, dict[str, Image.Image]]],
    thumb_w: int = 320,
) -> Image.Image:
    """items: (spot_id, original, {variant: image})"""
    font = _font(16)
    font_s = _font(13)
    n = len(items)
    # headers come from the first item's variant keys if not the default set
    first_keys = list(items[0][2].keys()) if items else list(VARIANT_ORDER)
    headers = ["original", *first_keys]
    cols = len(headers)
    pad = 16
    label_h = 28
    thumb_h = int(round(thumb_w * 720 / 960))
    cell_w, cell_h = thumb_w, thumb_h + label_h
    W = pad + cols * (cell_w + pad)
    H = pad + n * (cell_h + pad)
    sheet = Image.new("RGB", (W, H), tuple(int(x) for x in PAPER))
    draw = ImageDraw.Draw(sheet)
    ink = tuple(int(x) for x in INK)
    for r, (spot_id, orig, variants) in enumerate(items):
        y0 = pad + r * (cell_h + pad)
        for c, header in enumerate(headers):
            x0 = pad + c * (cell_w + pad)
            if c == 0:
                im = orig
                caption = f"{spot_id}  original"
            else:
                im = variants[header]
                caption = f"{spot_id}  {header}"
            thumb = im.convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
            sheet.paste(thumb, (x0, y0 + label_h))
            # thin rule under the caption, no box on the art
            draw.text((x0, y0 + 4), caption, font=font if c == 0 else font_s, fill=ink)
    return sheet


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def parse_args(argv=None):
    p = argparse.ArgumentParser(
        description="Make a deterministic album-slot silhouette from a photo-spot watercolor.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    p.add_argument("input", nargs="?", help="Source image (webp/png/jpg)")
    p.add_argument("variant", nargs="?", help="ink|wash|poster|poster-soft (or a|b|c|d)")
    p.add_argument("output", nargs="?", help="Output PNG path")
    p.add_argument("--all", action="store_true", help="Write all three base variants (ink, wash, poster)")
    p.add_argument("--outdir", type=Path, help="Directory for --all (and default overview)")
    p.add_argument("--id", dest="spot_id", help="Spot id used in output names (default: input stem)")
    p.add_argument("--strength", choices=STRENGTHS, default="medium",
                   help="poster-soft strength (default: medium)")
    p.add_argument("--overview", type=Path, help="Write a labelled comparison sheet")
    p.add_argument("--overview-poster-soft", type=Path,
                   help="Write original | poster | poster-soft light/medium/heavy")
    p.add_argument("--ids", help="Comma-separated spot ids for --overview")
    p.add_argument("--photos", type=Path, help="Directory of ps_*.webp sources for --overview")
    p.add_argument("--debug-mask", type=Path, help="Write the sky/sea/land mask (debug only)")
    return p.parse_args(argv)


def resolve_source(path: Path, photos: Path | None) -> Path:
    if path.exists():
        return path
    if photos is not None:
        for name in (path.name, path.stem + ".webp", path.stem + ".png"):
            cand = photos / name
            if cand.exists():
                return cand
    raise FileNotFoundError(f"Cannot find source image: {path}")


def main(argv=None) -> int:
    args = parse_args(argv)

    if args.overview_poster_soft:
        if not args.ids or args.photos is None:
            raise SystemExit("--overview-poster-soft needs --ids and --photos")
        items = []
        outdir = args.outdir
        for sid in [s.strip() for s in args.ids.split(",") if s.strip()]:
            src = resolve_source(Path(sid), args.photos)
            orig = Image.open(src).convert("RGB")
            variants = {}
            poster = render(orig, "poster")
            variants["poster"] = poster
            if outdir is not None:
                outdir.mkdir(parents=True, exist_ok=True)
                dest = outdir / f"{sid}_poster.png"
                poster.save(dest, "PNG")
                print(f"wrote {dest}")
            for st in STRENGTHS:
                im = render(orig, "poster-soft", strength=st)
                variants[f"poster-soft {st}"] = im
                if outdir is not None:
                    dest = outdir / f"{sid}_poster-soft_{st}.png"
                    im.save(dest, "PNG")
                    print(f"wrote {dest}")
            items.append((sid, orig, variants))
        # slightly smaller thumbs so five columns fit comfortably
        sheet = make_overview(items, thumb_w=280)
        args.overview_poster_soft.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(args.overview_poster_soft, "PNG")
        print(f"wrote {args.overview_poster_soft}")
        return 0

    if args.overview and args.ids:
        photos = args.photos
        if photos is None:
            raise SystemExit("--overview with --ids needs --photos DIR")
        items = []
        outdir = args.outdir
        for sid in [s.strip() for s in args.ids.split(",") if s.strip()]:
            src = resolve_source(Path(sid), photos)
            orig = Image.open(src).convert("RGB")
            variants = {}
            for v in VARIANT_ORDER:
                im = render(orig, v)
                variants[v] = im
                if outdir is not None:
                    outdir.mkdir(parents=True, exist_ok=True)
                    dest = outdir / f"{sid}_{v}.png"
                    im.save(dest, "PNG")
                    print(f"wrote {dest}")
            items.append((sid, orig, variants))
        sheet = make_overview(items)
        args.overview.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(args.overview, "PNG")
        print(f"wrote {args.overview}")
        return 0

    if not args.input:
        parse_args(["-h"])
        return 2

    src = Path(args.input)
    if not src.exists():
        raise SystemExit(f"Input not found: {src}")
    im = Image.open(src).convert("RGB")
    spot_id = args.spot_id or src.stem

    if args.debug_mask:
        debug_mask(im).save(args.debug_mask, "PNG")
        print(f"wrote {args.debug_mask}")

    if args.all:
        outdir = args.outdir or src.parent
        outdir.mkdir(parents=True, exist_ok=True)
        for v in VARIANT_ORDER:
            out = outdir / f"{spot_id}_{v}.png"
            render(im, v).save(out, "PNG")
            print(f"wrote {out}")
        return 0

    if not args.variant or not args.output:
        raise SystemExit("Usage: make_silhouette.py INPUT VARIANT OUTPUT.png   (or --all / --overview)")
    if args.variant not in VARIANTS:
        raise SystemExit(f"Unknown variant {args.variant!r}. Use ink|wash|poster|poster-soft.")
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    render(im, args.variant, strength=args.strength).save(out, "PNG")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
