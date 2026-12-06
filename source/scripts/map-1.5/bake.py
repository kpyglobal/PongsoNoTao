"""8.1 Bake: resample SRTM 1" (N22E121 + N21E121) onto a regular game-x/z grid at the 1.5x scale (23.52 u/km).

Output: grid-elev.npz (band elev_m float32 unsmoothed metres, sea masked to 0, plus land/main/xiao masks)
        + grid-meta.json.
Run: /Users/larryslai/miniforge3/bin/python3 source/scripts/map-1.5/bake.py
"""
import json
import os
import re
import sys

import numpy as np
from matplotlib.path import Path
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

dem, lat_top, lon_left = C.stacked_dem()
voids = int((dem == -32768).sum())
demf = dem.astype(np.float32)
demf[dem == -32768] = 0.0
print(f"stacked DEM {dem.shape}, voids={voids}, min={dem.min()}, max={dem.max()}")

# grid bounds in game units from the crop bbox
x_min, z_min = C.geo(C.LON_MIN, C.LAT_MAX)  # west, north
x_max, z_max = C.geo(C.LON_MAX, C.LAT_MIN)  # east, south
x0 = np.floor(x_min / C.CELL_U) * C.CELL_U
z0 = np.floor(z_min / C.CELL_U) * C.CELL_U
nx = int(np.ceil((x_max - x0) / C.CELL_U)) + 1
nz = int(np.ceil((z_max - z0) / C.CELL_U)) + 1
xs = x0 + np.arange(nx) * C.CELL_U
zs = z0 + np.arange(nz) * C.CELL_U
X, Z = np.meshgrid(xs, zs)  # [nz, nx]

lon = C.LON0 + X / (C.KM_PER_DEG_LON * C.U_PER_KM_15)
lat = C.LAT0 - Z / (C.KM_PER_DEG_LAT * C.U_PER_KM_15)
col = (lon - lon_left) * 3600.0
row = (lat_top - lat) * 3600.0
elev = ndimage.map_coordinates(demf, [row, col], order=1, mode="nearest").astype(np.float32)
elev = np.clip(elev, 0, None)  # negative sea noise -> 0

# --- sea mask -------------------------------------------------------------------------------------------
# The skadi/SRTM tiles carry smooth fake "halo" heights over the sea around both islands (and a 150 m dome NW of
# 小蘭嶼). So land is cut with a coast mask instead of an elevation threshold:
#   蘭嶼   = inside the OSM outline polygon used by the live game (outline.ts OUTLINE_014, scaled to this grid)
#   小蘭嶼 = connected DEM area >= 20 m inside its own box (the DEM patch there is real; no polygon in the repo)
src = open(os.path.join(C.HERE, "../../src/world/outline.ts"), encoding="utf-8").read()
mo = re.search(r"OUTLINE_014: readonly number\[\] = \[([^\]]*)\]", src)
if mo is None:
    sys.exit("OUTLINE_014 not found in outline.ts")
poly = np.array([float(v) for v in mo.group(1).split(",")]).reshape(-1, 2) * C.MAP_SCALE_15
main = Path(poly).contains_points(np.c_[X.ravel(), Z.ravel()]).reshape(elev.shape)

XIAO_BOX_U = (136.0, 228.0, 172.0, 266.0)  # x0, z0, x1, z1 in game u at 23.52 u/km
box = (X >= XIAO_BOX_U[0]) & (X <= XIAO_BOX_U[2]) & (Z >= XIAO_BOX_U[1]) & (Z <= XIAO_BOX_U[3])
cand = box & (elev >= 20.0)
lab, n = ndimage.label(cand)
sizes = ndimage.sum(cand, lab, range(1, n + 1))
second = lab == (int(np.argmax(sizes)) + 1)
second = ndimage.binary_fill_holes(ndimage.binary_dilation(second, iterations=2))
land_mask = main | second
elev = np.where(land_mask, elev, 0.0).astype(np.float32)


def stats(mask):
    if not mask.any():
        return None
    ii = np.argwhere(mask)
    k = np.unravel_index(np.argmax(np.where(mask, elev, -1)), elev.shape)
    return {
        "cells": int(mask.sum()),
        "area_km2": round(float(mask.sum()) * (C.CELL_U / C.U_PER_KM_15) ** 2, 2),
        "min_m": round(float(elev[mask].min()), 1),
        "max_m": round(float(elev[mask].max()), 1),
        "max_at_xz_u": [round(float(xs[k[1]]), 2), round(float(zs[k[0]]), 2)],
        "bbox_xz_u": [round(float(xs[ii[:, 1].min()]), 1), round(float(zs[ii[:, 0].min()]), 1),
                      round(float(xs[ii[:, 1].max()]), 1), round(float(zs[ii[:, 0].max()]), 1)],
    }


meta = {
    "what": "map 1.5x offline prototype: SRTM 1-arcsec resampled to a game x/z grid (NOT used by the live game)",
    "source": "SRTM 1-arc-second via AWS Terrain Tiles (skadi), tiles N22E121 + N21E121; see README.md",
    "shape": [nz, nx],
    "axes": "array[iz, ix]; x = x0_u + ix*cell_u (+x east), z = z0_u + iz*cell_u (+z south)",
    "x0_u": float(x0), "z0_u": float(z0), "cell_u": C.CELL_U,
    "cell_m": round(C.CELL_U / C.U_PER_KM_15 * 1000, 3),
    "u_per_km": C.U_PER_KM_15, "map_scale_equiv": C.MAP_SCALE_15, "u_per_km_live": C.U_PER_KM_LIVE,
    "origin_lon_lat": [C.LON0, C.LAT0], "km_per_deg": [C.KM_PER_DEG_LON, C.KM_PER_DEG_LAT],
    "crop_lon_lat": [C.LON_MIN, C.LAT_MIN, C.LON_MAX, C.LAT_MAX],
    "bbox_xz_u": [float(xs[0]), float(zs[0]), float(xs[-1]), float(zs[-1])],
    "voids_filled": voids,
    "sea_mask_note": "raw skadi tiles have fake smooth halo heights over the sea; land is cut by the outline polygon "
                     "(蘭嶼) and a DEM box (小蘭嶼)",
    "main_island": stats(main),
    "second_island_xiao_lanyu": stats(second),
    "bands": {
        "elev_m": "float32 metres, bilinear resample, unsmoothed, sea masked to 0",
        "land": "uint8 land mask", "main": "uint8 蘭嶼 mask (outline polygon)",
        "xiao": "uint8 小蘭嶼 mask (DEM >= 20 m in box, dilated 2 cells)",
    },
}
np.savez_compressed(C.out_path("grid-elev.npz"), elev_m=elev, land=land_mask.astype(np.uint8),
                    main=main.astype(np.uint8), xiao=second.astype(np.uint8))
with open(C.out_path("grid-meta.json"), "w", encoding="utf-8") as f:
    json.dump(meta, f, indent=1, ensure_ascii=False)
print(json.dumps({k: meta[k] for k in ("shape", "cell_u", "cell_m", "bbox_xz_u", "main_island", "second_island_xiao_lanyu")}, indent=1))
