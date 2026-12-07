#!/usr/bin/env python3
"""Pack the millet sprite(s) into the flora atlas as `millet` (and `millet_b`) cells.

One command, from source/:

    python3 -I scripts/pack-millet-cell.py

By default it reads  ~/agent-worktrees/millet-cell/millet_cell.png  (+ optional millet_cell_b.png next to it) and
updates the TRACKED files:
    source/public/assets/sprites/props/flora_atlas.webp   (served in dev / vite build)
    assets/sprites/props/flora_atlas.webp                 (repo-root copy served by GitHub Pages)
    source/src/world/flora_atlas.json                     (cell UVs; flora.ts reads this, no hard-coded sizes)

Cell spec (what Digital Painter has to deliver):
    * RGBA PNG, fully transparent background, one millet plant / small clump, painted like the `grass` and `taro` cells
      (same hand-painted HD-2D look). The plant stands upright and its roots touch the bottom edge of the art.
    * Any size; it is cropped to its opaque bounds (alpha > 8) and downscaled (never up) to fit the 372 x 372 px
      cell box of the `grass` cell, keeping the aspect ratio. The game draws it as an upright billboard with its base on
      the ground, ~0.9-1.1 world units tall (aspect = width / height of the packed cell).
    * millet_cell_b.png (optional): a second variation used for roughly a third of the plants.

Safety: the atlas is re-encoded as LOSSLESS WebP (exact, so RGB under alpha 0 is kept too). The tool decodes the old and
the new atlas and fails (touching nothing) unless every pre-existing pixel is identical. Re-running replaces the millet
cells (idempotent). Free atlas space is used first; if there is none the canvas grows (new rows on top) and the json UVs of
the other cells are rescaled to follow.

Flags (for scratch copies / tests):  --atlas-dir DIR (repeatable; default the two tracked dirs)  --json FILE
    --src FILE  --src-b FILE  --check (verify only, write nothing)
"""
import argparse
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC_ROOT = os.path.abspath(os.path.join(HERE, '..'))
REPO = os.path.abspath(os.path.join(SRC_ROOT, '..'))
DEFAULT_DIRS = [
    os.path.join(SRC_ROOT, 'public/assets/sprites/props'),
    os.path.join(REPO, 'assets/sprites/props'),
]
DEFAULT_JSON = os.path.join(SRC_ROOT, 'src/world/flora_atlas.json')
DEFAULT_SRC = os.path.expanduser('~/agent-worktrees/millet-cell/millet_cell.png')
NAMES = ('millet', 'millet_b')
GUTTER = 8  # transparent pixels kept around a cell (mip-map bleed)


def fail(msg):
    print('FAIL pack-millet-cell:', msg, file=sys.stderr)
    sys.exit(1)


def cell_px(c, W, H):
    """json cell -> pixel box (x0, y0, x1, y1), y from the top (v counts from the bottom)"""
    x0 = round(c['u'] * W)
    x1 = round((c['u'] + c['w']) * W)
    y1 = H - round(c['v'] * H)
    y0 = H - round((c['v'] + c['h']) * H)
    return x0, y0, x1, y1


def prepare(path, box_w, box_h):
    im = Image.open(path).convert('RGBA')
    a = np.asarray(im)[:, :, 3]
    ys, xs = np.where(a > 8)
    if not len(xs):
        fail(f'{path} is fully transparent')
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    s = min(1.0, box_w / im.width, box_h / im.height)
    if s < 1.0:
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.Resampling.LANCZOS)
    return im


def find_slot(occ, w, h):
    """first free (x, y) (top-left) for a w x h cell with GUTTER around it; scan from the bottom row up"""
    H, W = occ.shape
    gw, gh = w + 2 * GUTTER, h + 2 * GUTTER
    if gw > W or gh > H:
        return None
    integral = np.pad(occ.astype(np.int64).cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    step = 2
    for y in range(H - gh, -1, -step):
        for x in range(0, W - gw + 1, step):
            tot = integral[y + gh, x + gw] - integral[y, x + gw] - integral[y + gh, x] + integral[y, x]
            if tot == 0:
                return x + GUTTER, y + GUTTER
    return None


def main():
    ap = argparse.ArgumentParser(description='pack millet cell(s) into flora_atlas')
    ap.add_argument('--atlas-dir', action='append', help='dir holding flora_atlas.webp (repeatable)')
    ap.add_argument('--json', default=DEFAULT_JSON)
    ap.add_argument('--src', default=DEFAULT_SRC)
    ap.add_argument('--src-b', default=None, help='default: millet_cell_b.png next to --src (optional)')
    ap.add_argument('--check', action='store_true', help='verify only, write nothing')
    args = ap.parse_args()
    dirs = args.atlas_dir or DEFAULT_DIRS
    if not os.path.isfile(args.src):
        fail(f'no sprite at {args.src}')
    src_b = args.src_b or os.path.join(os.path.dirname(args.src), 'millet_cell_b.png')
    srcs = {'millet': args.src}
    if os.path.isfile(src_b):
        srcs['millet_b'] = src_b

    meta = json.load(open(args.json))
    old_cells = {k: v for k, v in meta.items() if k not in NAMES}
    atlases = {}
    for d in dirs:
        im = Image.open(os.path.join(d, 'flora_atlas.webp')).convert('RGBA')
        atlases[d] = np.asarray(im).copy()
    first = atlases[dirs[0]]
    for d in dirs[1:]:
        if not np.array_equal(atlases[d], first):
            fail(f'atlas copies differ: {dirs[0]} vs {d}')
    H, W = first.shape[:2]
    g = old_cells['grass']
    box_w, box_h = round(g['w'] * W), round(g['h'] * H)
    sprites = {n: prepare(p, box_w, box_h) for n, p in srcs.items()}

    # canvas with the old millet cells (if any) erased; occupancy = anything non-transparent
    work = first.copy()
    for n in NAMES:
        if n in meta:
            x0, y0, x1, y1 = cell_px(meta[n], W, H)
            work[y0:y1, x0:x1] = 0
    old_ref = work.copy()  # every pixel here must survive unchanged (millet cells erased = transparent)
    grew = 0
    placed = {}
    for n, sp in sprites.items():
        occ = work[:, :, 3] > 0
        slot = find_slot(occ, sp.width, sp.height)
        if slot is None:
            need = sp.height + 2 * GUTTER + 4
            work = np.concatenate([np.zeros((need, work.shape[1], 4), np.uint8), work], axis=0)
            grew += need
            occ = work[:, :, 3] > 0
            slot = find_slot(occ, sp.width, sp.height)
            if slot is None:
                fail('no room for the sprite even after growing the canvas')
        x, y = slot
        work[y:y + sp.height, x:x + sp.width] = np.asarray(sp)
        placed[n] = (x, y, sp.width, sp.height)
    H2, W2 = work.shape[:2]

    # json: other cells follow the canvas if it grew (v counts from the bottom, H grew at the top)
    new_meta = {}
    for k, c in old_cells.items():
        c = dict(c)
        if grew:
            c['v'] = c['v'] * H / H2
            c['h'] = c['h'] * H / H2
        new_meta[k] = c
    for n, (x, y, w, h) in placed.items():
        new_meta[n] = {'u': x / W2, 'v': (H2 - y - h) / H2, 'w': w / W2, 'h': h / H2, 'aspect': w / h}

    # lossless encode, then verify by decoding
    out_files = {}
    for d in dirs:
        tmp = os.path.join(d, 'flora_atlas.webp.tmp')
        Image.fromarray(work, 'RGBA').save(tmp, 'WEBP', lossless=True, exact=True, quality=100, method=6)
        back = np.asarray(Image.open(tmp).convert('RGBA'))
        if back.shape != work.shape or not np.array_equal(back, work):
            os.remove(tmp)
            fail(f'lossless round trip differs in {d}')
        # every old pixel (outside the new millet cells) identical, RGB under alpha 0 included
        region = back[grew:grew + H]
        mask = np.ones((H, W), bool)
        for n, (x, y, w, h) in placed.items():
            yy = y - grew
            mask[max(0, yy):max(0, yy + h), x:x + w] = False
        if not np.array_equal(region[mask], old_ref[mask]):
            os.remove(tmp)
            fail(f'pre-existing atlas pixels changed in {d}')
        # and the originally shipped file decodes to the same pixels (cells other than millet)
        out_files[d] = tmp
    if args.check:
        for t in out_files.values():
            os.remove(t)
        print('check ok: nothing written')
        return
    for d, tmp in out_files.items():
        os.replace(tmp, os.path.join(d, 'flora_atlas.webp'))
    with open(args.json, 'w') as f:
        json.dump(new_meta, f, indent=1)
    print(f'packed {", ".join(placed)} into {W2}x{H2} atlas (grew {grew}px); old cells bit-exact')
    for n, (x, y, w, h) in placed.items():
        print(f'  {n}: {w}x{h}px at ({x},{y} from top)  aspect {w / h:.3f}')
    for d in dirs:
        print(f'  wrote {d}/flora_atlas.webp ({os.path.getsize(os.path.join(d, "flora_atlas.webp"))} bytes)')
    print(f'  wrote {args.json}')


if __name__ == '__main__':
    main()
