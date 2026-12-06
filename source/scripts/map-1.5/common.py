"""Shared constants and helpers for the map 1.5x offline prototype (no live-game imports)."""
import gzip
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DEM_DIR = os.environ.get("MAP15_DEM_DIR", os.path.expanduser("~/agent-worktrees/dem"))

# Same projection as source/src/world/outline.ts geo()
LON0, LAT0 = 121.550013, 22.043844
KM_PER_DEG_LON, KM_PER_DEG_LAT = 103.1822, 110.5740
M_PER_DEG_LON, M_PER_DEG_LAT = KM_PER_DEG_LON * 1000.0, KM_PER_DEG_LAT * 1000.0

U_PER_KM_014 = 11.2
MAP_SCALE_LIVE = 1.4  # live game, informational only
U_PER_KM_LIVE = U_PER_KM_014 * MAP_SCALE_LIVE  # 15.68
MAP_SCALE_15 = 2.1  # proposed for the 1.5x integration (not applied anywhere)
U_PER_KM_15 = U_PER_KM_014 * MAP_SCALE_15  # 23.52
VE = 2.0

# Crop (lon, lat): both 蘭嶼 and 小蘭嶼
LON_MIN, LON_MAX = 121.47, 121.64
LAT_MIN, LAT_MAX = 21.92, 22.11

CELL_U = 0.5  # grid cell size in game units
HGT_N = 3601


def geo(lon, lat, u_per_km=U_PER_KM_15):
    """lon/lat -> game x/z (+x east, +z south), same formula as outline.ts geo()."""
    return ((lon - LON0) * KM_PER_DEG_LON * u_per_km, -(lat - LAT0) * KM_PER_DEG_LAT * u_per_km)


def load_hgt(name):
    with gzip.open(os.path.join(DEM_DIR, name + ".hgt.gz"), "rb") as f:
        a = np.frombuffer(f.read(), dtype=">i2")
    assert a.size == HGT_N * HGT_N, (name, a.size)
    return a.reshape(HGT_N, HGT_N).astype(np.int16)


def stacked_dem():
    """Stack N22E121 over N21E121 (drop the duplicate overlap row). Returns (arr, lat_top, lon_left)."""
    n22 = load_hgt("N22E121")
    n21 = load_hgt("N21E121")
    assert np.array_equal(n22[-1], n21[0]), "overlap row mismatch"
    return np.vstack([n22, n21[1:]]), 23.0, 121.0


def outline_014():
    """OSM outline of 蘭嶼 at the 0.1.4 scale (11.2 u/km), parsed from source/src/world/outline.ts. [n, 2] array."""
    import re
    src = open(os.path.join(HERE, "../../src/world/outline.ts"), encoding="utf-8").read()
    mo = re.search(r"OUTLINE_014: readonly number\[\] = \[([^\]]*)\]", src)
    if mo is None:
        raise SystemExit("OUTLINE_014 not found in outline.ts")
    return np.array([float(v) for v in mo.group(1).split(",")]).reshape(-1, 2)


def out_path(name):
    return os.path.join(HERE, name)


def read_meta():
    with open(out_path("grid-meta.json")) as f:
        return json.load(f)
