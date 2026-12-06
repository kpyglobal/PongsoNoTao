#!/usr/bin/env python3
"""Batch-generate warm poster-soft album silhouette WebPs for all 34 photo spots.

Reads POSTER_SOFT_STRENGTH, POSTER_SOFT_SCALE, POSTER_TONE_LEVELS, and
SILHOUETTE_DARKEN from source/src/ui/silhouette.ts so changing those
constants and re-running this script regenerates all assets.

Usage:
  python3 source/scripts/silhouette-style/build_silhouettes.py [--strength light|medium|heavy] [--darken 0.42]
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
SOURCE_DIR = HERE.parent.parent
REPO_ROOT = SOURCE_DIR.parent
SILHOUETTE_TS = SOURCE_DIR / "src" / "ui" / "silhouette.ts"
PHOTOS_DIR = SOURCE_DIR / "public" / "assets" / "cards" / "photos"
OUT_DIRS = [
    REPO_ROOT / "assets" / "cards" / "silhouettes",
    SOURCE_DIR / "public" / "assets" / "cards" / "silhouettes",
]
OUT_SIZE = (480, 360)
WEBP_QUALITY = 80
WEBP_METHOD = 6

# Must match source/src/ui/silhouette.ts darkenDuotone
WARM_INK = np.array([0x4C, 0x32, 0x26], dtype=np.float32)    # #4C3226 lifted mid-brown
WARM_PAPER = np.array([0xB4, 0x9E, 0x7C], dtype=np.float32)  # #B49E7C dim-drawer paper
TONE_GAMMA = 1.15
CONTRAST_SOFTEN = 0.20
SHADOW_LIFT = 0.05
HIGHLIGHT_TAME = 0.06

sys.path.insert(0, str(HERE))
import make_silhouette  # noqa: E402


def read_ts_constants() -> tuple[str, float, float, int]:
    strength = "heavy"
    darken = 0.42
    scale = 1.5
    tone_levels = 3
    if SILHOUETTE_TS.exists():
        text = SILHOUETTE_TS.read_text(encoding="utf-8")
        m = re.search(r"const\s+POSTER_SOFT_STRENGTH\b[^=\n]*=\s*['\"](light|medium|heavy)['\"]", text)
        if m:
            strength = m.group(1)
        d = re.search(r"const\s+SILHOUETTE_DARKEN\b[^=\n]*=\s*([0-9]*\.?[0-9]+)", text)
        if d:
            darken = float(d.group(1))
        s = re.search(r"const\s+POSTER_SOFT_SCALE\b[^=\n]*=\s*([0-9]*\.?[0-9]+)", text)
        if s:
            scale = float(s.group(1))
        t = re.search(r"const\s+POSTER_TONE_LEVELS\b[^=\n]*=\s*([0-9]+)", text)
        if t:
            tone_levels = int(t.group(1))
    return strength, darken, scale, tone_levels


def apply_darken(im: Image.Image, amount: float) -> Image.Image:
    """Warm mid-brown / aged-paper duotone on top of poster-soft. amount 0 leaves the image unchanged."""
    if amount <= 0:
        return im
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    lum = np.clip((0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]) / 255.0, 0.0, 1.0)
    t = np.power(lum, 1.0 + TONE_GAMMA * amount)
    t = 0.5 + (t - 0.5) * (1.0 - CONTRAST_SOFTEN * amount)
    lo = SHADOW_LIFT
    hi = 1.0 - HIGHLIGHT_TAME
    t = lo + np.clip(t, 0.0, 1.0) * (hi - lo)
    t = np.clip(t, 0.0, 1.0)
    out = WARM_INK[None, None, :] * (1.0 - t)[..., None] + WARM_PAPER[None, None, :] * t[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")


def main() -> int:
    defaults = read_ts_constants()
    ap = argparse.ArgumentParser(description="Generate warm poster-soft WebP silhouettes for album photo spots.")
    ap.add_argument("--strength", choices=make_silhouette.STRENGTHS, default=None,
                    help="Override POSTER_SOFT_STRENGTH from source/src/ui/silhouette.ts")
    ap.add_argument("--darken", type=float, default=None,
                    help="Override SILHOUETTE_DARKEN from source/src/ui/silhouette.ts")
    ap.add_argument("--scale", type=float, default=None,
                    help="Override POSTER_SOFT_SCALE from source/src/ui/silhouette.ts")
    ap.add_argument("--tone-levels", type=int, default=None,
                    help="Override POSTER_TONE_LEVELS from source/src/ui/silhouette.ts")
    args = ap.parse_args()
    strength = args.strength or defaults[0]
    darken = defaults[1] if args.darken is None else args.darken
    scale = defaults[2] if args.scale is None else args.scale
    tone_levels = defaults[3] if args.tone_levels is None else args.tone_levels

    photos = sorted(PHOTOS_DIR.glob("*.webp"))
    if not photos:
        print(f"No source photos found in {PHOTOS_DIR}", file=sys.stderr)
        return 1

    for d in OUT_DIRS:
        d.mkdir(parents=True, exist_ok=True)

    total_bytes = 0
    for i, src in enumerate(photos, 1):
        with Image.open(src) as im:
            rendered = make_silhouette.render(
                im, "poster-soft", strength=strength,
                scale=scale, tone_levels=tone_levels,
            )
        if rendered.size != OUT_SIZE:
            rendered = rendered.resize(OUT_SIZE, Image.Resampling.LANCZOS)
        rendered = apply_darken(rendered, darken)
        for d in OUT_DIRS:
            dst = d / src.name
            rendered.save(dst, format="WEBP", quality=WEBP_QUALITY, method=WEBP_METHOD)
        total_bytes += (OUT_DIRS[0] / src.name).stat().st_size
        if i == 1 or i % 10 == 0 or i == len(photos):
            print(f"[{i}/{len(photos)}] {src.name} (strength={strength}, scale={scale}, tones={tone_levels}, darken={darken})")

    print(f"Done: {len(photos)} silhouettes ({total_bytes / 1024:.1f} KB per tree) -> {', '.join(str(d.relative_to(REPO_ROOT)) for d in OUT_DIRS)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
