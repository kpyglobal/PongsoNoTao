# map 1.5× offline data prototype

Offline only. **Nothing here is imported by the live game** (`source/src/world/*` is untouched; `MAP_SCALE` stays 1.4).
It prepares data for a later integration (plan items 8.3+, `MAP_SCALE` 2.1, `WORLD_REV=5`).

## Source and license

- Elevation: SRTM 1-arc-second tiles `N22E121` and `N21E121`, fetched from AWS Terrain Tiles (skadi). SRTM is a
  public-domain NASA/USGS product. See `~/agent-worktrees/dem/SOURCE.txt`.
- Coast / villages / landmarks: OpenStreetMap contributors (ODbL 1.0), as already used by `outline.ts` / `layout.ts`.
- Raw `.hgt.gz` files are **not** in the repo. Set `MAP15_DEM_DIR` to the folder holding them
  (default `~/agent-worktrees/dem`).

## Rebuild

Needs python3 with numpy, scipy, matplotlib (`/Users/larryslai/miniforge3/bin/python3`). From the repo root:

```
npm --prefix source run map-1.5
```

or run in order: `bake.py` (8.1), `smooth.py` (8.2), `layout_table.py` (layout table).

## Files

| file | what |
|---|---|
| `common.py` | constants (same projection as `outline.ts geo()`), DEM reader |
| `bake.py` | 8.1: resample to a game x/z grid at 23.52 u/km, 0.5 u cells (21.26 m); writes `grid-elev.npz`, `grid-meta.json` |
| `grid-elev.npz` | bands `elev_m` (unsmoothed metres), masks `land`, `main`, `xiao` |
| `grid-meta.json` | shape, cell size (u and m), bbox, origin, source, island stats |

| `smooth.py` | 8.2: land-aware Gaussian smoothing (σ 120 m inland, σ 60 m at shore, blended over 300 m) and VE 2×; writes `grid-smooth.npz`, `SMOOTH-REPORT.md`, `figures/hillshade-*.png` |
| `grid-smooth.npz` | metres bands `m_raw m_s120 m_s60 m_mix` (no VE); game-unit bands `u_raw u_s120 u_s60 u_mix` (VE 2× = m × 0.04704); `coast_dist_m` |
| `SMOOTH-REPORT.md` | peak heights vs 紅頭山 548 m, key places, walkability numbers |

| `export-current.ts` | read-only export of the live game's current layout numbers (esbuild bundle via `npm run map-1.5:export`, output in gitignored `.build/`); not part of `typecheck` |
| `layout_table.py` | proposed layout table at 23.52 u/km joined with real lon/lat parsed from `layout.ts` / `places.ts`; writes `layout-table.json`, `layout-table.csv`, `outline-1.5.json`, `LAYOUT-TABLE-REPORT.md` |
| `layout-table.json` / `.csv` | per row: id, kind, lon/lat, current x/z, OSM-at-live-scale, drift, blind ×1.5, **proposed x/z**, delta, rule, flags, source |
| `outline-1.5.json` | OSM outline of 蘭嶼 at the new scale (flat x,z) |
| `LAYOUT-TABLE-REPORT.md` | readable summary, big drifts, flags for integration |

The table is the handoff for integration (8.3+). Rules (`geo`, `coast`, `follow`, `dem`, `blind-1.5`, `inherit`) are explained at the top of `layout_table.py` and inside `layout-table.json`.

Grid axes: `array[iz, ix]`, `x = x0_u + ix*cell_u` (+x east), `z = z0_u + iz*cell_u` (+z south).

## Known data quirks

- The skadi tiles carry fake smooth "halo" heights over the sea around both islands (plus a ~150 m dome NW of
  小蘭嶼). So land is cut with a coast mask, not a height threshold: 蘭嶼 = inside the OSM outline polygon from
  `outline.ts`; 小蘭嶼 = DEM ≥ 20 m inside a hand-set box (≈0.9 km², real ≈1.5 km²; approximate).
- SRTM 30 m bilinear peak on 蘭嶼 is 534.9 m versus 紅頭山 548 m.
