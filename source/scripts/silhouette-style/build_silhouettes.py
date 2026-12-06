#!/usr/bin/env python3
"""Batch-generate poster-soft album silhouette WebPs for all 34 photo spots.

Reads the default strength from source/src/ui/silhouette.ts (POSTER_SOFT_STRENGTH)
so changing that single constant and re-running this script regenerates all assets.

Usage:
  python3 source/scripts/silhouette-style/build_silhouettes.py [--strength light|medium|heavy]
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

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

sys.path.insert(0, str(HERE))
import make_silhouette  # noqa: E402


def read_default_strength() -> str:
    if SILHOUETTE_TS.exists():
        text = SILHOUETTE_TS.read_text(encoding="utf-8")
        m = re.search(r"const\s+POSTER_SOFT_STRENGTH\b[^=\n]*=\s*['\"](light|medium|heavy)['\"]", text)
        if m:
            return m.group(1)
    return "medium"


def main() -> int:
    ap = argparse.ArgumentParser(description="Generate poster-soft WebP silhouettes for album photo spots.")
    ap.add_argument("--strength", choices=make_silhouette.STRENGTHS, default=None,
                    help="Override POSTER_SOFT_STRENGTH from source/src/ui/silhouette.ts")
    args = ap.parse_args()
    strength = args.strength or read_default_strength()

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
        for d in OUT_DIRS:
            dst = d / src.name
            rendered.save(dst, format="WEBP", quality=WEBP_QUALITY, method=WEBP_METHOD)
        total_bytes += (OUT_DIRS[0] / src.name).stat().st_size
        if i == 1 or i % 10 == 0 or i == len(photos):
            print(f"[{i}/{len(photos)}] {src.name} (strength={strength})")

    print(f"Done: {len(photos)} silhouettes ({total_bytes / 1024:.1f} KB per tree) -> {', '.join(str(d.relative_to(REPO_ROOT)) for d in OUT_DIRS)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
