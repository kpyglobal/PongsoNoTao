#!/usr/bin/env python3
"""Batch-generate dark poster-soft album silhouette WebPs for all 34 photo spots.

Reads POSTER_SOFT_STRENGTH and SILHOUETTE_DARKEN from source/src/ui/silhouette.ts
so changing those constants and re-running this script regenerates all assets.

Usage:
  python3 source/scripts/silhouette-style/build_silhouettes.py [--strength light|medium|heavy] [--darken 0.68]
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

# Same deep ink as source/src/ui/silhouette.ts darkenDuotone
DEEP_INK = np.array([0x2A, 0x1C, 0x16], dtype=np.float32)
PAPER = np.array([253.0, 251.0, 247.0], dtype=np.float32)

sys.path.insert(0, str(HERE))
import make_silhouette  # noqa: E402


def read_ts_constants() -> tuple[str, float]:
    strength = "heavy"
    darken = 0.68
    if SILHOUETTE_TS.exists():
        text = SILHOUETTE_TS.read_text(encoding="utf-8")
        m = re.search(r"const\s+POSTER_SOFT_STRENGTH\b[^=\n]*=\s*['\"](light|medium|heavy)['\"]", text)
        if m:
            strength = m.group(1)
        d = re.search(r"const\s+SILHOUETTE_DARKEN\b[^=\n]*=\s*([0-9]*\.?[0-9]+)", text)
        if d:
            darken = float(d.group(1))
    return strength, darken


def apply_darken(im: Image.Image, amount: float) -> Image.Image:
    """Lower-contrast deep ink/brown duotone on top of poster-soft. amount 0 leaves the image unchanged."""
    if amount <= 0:
        return im
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    lum = np.clip((0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]) / 255.0, 0.0, 1.0)
    t = np.power(lum, 1.0 + 2.6 * amount)
    paper_w = 0.35 + 0.25 * (1.0 - amount)
    deep_w = 0.15 + 0.20 * (1.0 - amount)
    paper_dim = DEEP_INK * deep_w + PAPER * paper_w
    out = DEEP_INK[None, None, :] * (1.0 - t)[..., None] + paper_dim[None, None, :] * t[..., None]
    out *= 1.0 - 0.22 * amount
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")


def main() -> int:
    defaults = read_ts_constants()
    ap = argparse.ArgumentParser(description="Generate dark poster-soft WebP silhouettes for album photo spots.")
    ap.add_argument("--strength", choices=make_silhouette.STRENGTHS, default=None,
                    help="Override POSTER_SOFT_STRENGTH from source/src/ui/silhouette.ts")
    ap.add_argument("--darken", type=float, default=None,
                    help="Override SILHOUETTE_DARKEN from source/src/ui/silhouette.ts")
    args = ap.parse_args()
    strength = args.strength or defaults[0]
    darken = defaults[1] if args.darken is None else args.darken

    photos = sorted(PHOTOS_DIR.glob("*.webp"))
    if not photos:
        print(f"No source photos found in {PHOTOS_DIR}", file=sys.stderr)
        return 1

    for d in OUT_DIRS:
        d.mkdir(parents=True, exist_ok=True)

    total_bytes = 0
    for i, src in enumerate(photos, 1):
        with Image.open(src) as im:
            rendered = make_silhouette.render(im, "poster-soft", strength=strength)
        if rendered.size != OUT_SIZE:
            rendered = rendered.resize(OUT_SIZE, Image.Resampling.LANCZOS)
        rendered = apply_darken(rendered, darken)
        for d in OUT_DIRS:
            dst = d / src.name
            rendered.save(dst, format="WEBP", quality=WEBP_QUALITY, method=WEBP_METHOD)
        total_bytes += (OUT_DIRS[0] / src.name).stat().st_size
        if i == 1 or i % 10 == 0 or i == len(photos):
            print(f"[{i}/{len(photos)}] {src.name} (strength={strength}, darken={darken})")

    print(f"Done: {len(photos)} silhouettes ({total_bytes / 1024:.1f} KB per tree) -> {', '.join(str(d.relative_to(REPO_ROOT)) for d in OUT_DIRS)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
