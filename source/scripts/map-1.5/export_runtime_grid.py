"""Runtime export: grid-smooth.npz (u_mix, VE 2x) + land mask -> compact binary for src/world/height.ts.
Output: src/world/data/lanyu-grid-1.5.bin (uint16 little-endian, row-major [iz, ix], 1.0 u cells)
        src/world/data/lanyu-grid-1.5.json (meta)
Value 0 = sea (not land). Land cell = round(u_mix * 2000) + 1, so height_u = (v - 1) / 2000.
Run: /Users/larryslai/miniforge3/bin/python3 scripts/map-1.5/export_runtime_grid.py
"""
import json, os
import numpy as np
here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, '..', '..', 'src', 'world', 'data')
os.makedirs(src, exist_ok=True)
s = np.load(os.path.join(here, 'grid-smooth.npz'))
e = np.load(os.path.join(here, 'grid-elev.npz'))
meta = json.load(open(os.path.join(here, 'grid-meta.json')))
STEP = 2  # 0.5 u -> 1.0 u cells (smoothing sigma >= 60 m = 2.8 u, so no real loss)
u = s['u_mix'][::STEP, ::STEP]
land = e['land'][::STEP, ::STEP].astype(bool)
v = np.where(land, np.rint(np.clip(u, 0, 30) * 2000).astype(np.int64) + 1, 0).astype('<u2')
v.tofile(os.path.join(src, 'lanyu-grid-1.5.bin'))
out = {
  'what': 'u_mix (coast-aware smooth, VE 2x) at 23.52 u/km, land-masked; see scripts/map-1.5/README.md',
  'encoding': 'uint16 LE row-major [iz, ix]; 0 = not land; else height_u = (v - 1) / 2000',
  'shape': [int(v.shape[0]), int(v.shape[1])],
  'nx': int(v.shape[1]), 'nz': int(v.shape[0]),
  'x0_u': meta['x0_u'], 'z0_u': meta['z0_u'], 'cell_u': meta['cell_u'] * STEP,
  'u_per_km': meta['u_per_km'], 'map_scale_equiv': meta['map_scale_equiv'],
  'land_cells': int(land.sum()), 'max_u': float(u[land].max()),
}
json.dump(out, open(os.path.join(src, 'lanyu-grid-1.5.json'), 'w'), indent=1)
print(out, v.nbytes, 'bytes')
