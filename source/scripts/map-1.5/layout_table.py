"""Layout coordinate table (DATA ONLY) for the map 1.5x integration (plan 8.3+).

Joins:
  - current positions of the live game (export-current.ts -> .build/current.json, content/places.json,
    content/photoSpots/*.json)
  - real lon / lat parsed from source/src/world/layout.ts and places.ts (OpenStreetMap, as used by the live game)
and writes layout-table.json, layout-table.csv, outline-1.5.json, LAYOUT-TABLE-REPORT.md.

Nothing here is applied to layout.ts. Proposed numbers are at 23.52 u/km (MAP_SCALE 2.1).

Rules for the proposed position (column `rule`):
  geo        real lon/lat -> game x/z at the new scale (not current * 1.5).
  coast      like geo, then snapped to the NEW outline and kept the same distance from the shore as now
             (props and people keep their size, so the inset is NOT scaled). Used when the current spot is
             within 8 u of the current shore (villages, shore rocks, lighthouse ...).
  follow     no lon/lat in the repo: keeps its current offset (unscaled) from an anchor that has a proposed spot.
  dem        taken from the baked DEM (小蘭嶼 centroid).
  blind-1.5  no lon/lat and no obvious anchor: current * 1.5 about the origin. Needs a real OSM point; flagged.
"""
import csv
import glob
import json
import os
import re
import subprocess
import sys

import numpy as np
from matplotlib.path import Path
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

SRC = os.path.join(C.HERE, "../../src/world")
CONTENT = os.path.join(C.HERE, "../../content")
RATIO = C.U_PER_KM_15 / C.U_PER_KM_LIVE  # 1.5
COAST_RULE_MAX_U = 8.0
WALK_MAX_HEIGHT = 12.5

# ---- current numbers from the live code (read-only esbuild export) ---------------------------------------------
cur_json = C.out_path(".build/current.json")
if not os.path.exists(cur_json):
    subprocess.run(["npm", "run", "map-1.5:export"], cwd=os.path.join(C.HERE, "../.."), check=True)
cur = json.load(open(cur_json, encoding="utf-8"))
assert abs(cur["uPerKm"] - C.U_PER_KM_LIVE) < 1e-6, "live scale is not 15.68 u/km any more; re-check constants"

layout_src = open(os.path.join(SRC, "layout.ts"), encoding="utf-8").read()
places_src = open(os.path.join(SRC, "places.ts"), encoding="utf-8").read()
FLOAT = r"(-?\d+\.\d+)"

lonlat = {}   # id -> (lon, lat, source note)
ARC = {}      # id -> (anchor a lon/lat, anchor b lon/lat, fraction): rocks between two real neighbours on the shore
for m in re.finditer(r"mkCoast\(\{ id: '(\w+)', lon: " + FLOAT + ", lat: " + FLOAT + r", shift: (-?[\d.]+)", layout_src):
    lonlat[m.group(1)] = (float(m.group(2)), float(m.group(3)), f"layout.ts mkCoast; live shift {m.group(4)} m")
for m in re.finditer(r"\blm\('(\w+)', '[^']+', " + FLOAT + ", " + FLOAT, layout_src):
    lonlat[m.group(1)] = (float(m.group(2)), float(m.group(3)), "layout.ts lm()")
for m in re.finditer(r"shoreLm\('(\w+)', '[^']+', T\(" + FLOAT + ", " + FLOAT + r"\)", layout_src):
    lonlat[m.group(1)] = (float(m.group(2)), float(m.group(3)), "layout.ts shoreLm T(lon,lat)")
T_ANCHORS = {m.group(1): (float(m.group(2)), float(m.group(3)))
             for m in re.finditer(r"const (T_[A-Z]+) = T\(" + FLOAT + ", " + FLOAT + r"\)", layout_src)}
# rocks placed between two real neighbours on the shore (live: cwBetween on the coast arc); proposed = lon/lat blend
for m in re.finditer(r"shoreLm\('(\w+)', '[^']+', cwBetween\((T_\w+), (T_\w+), ([\d.]+)\)", layout_src):
    a, b, f = T_ANCHORS[m.group(2)], T_ANCHORS[m.group(3)], float(m.group(4))
    ARC[m.group(1)] = (a, b, f)
    lonlat[m.group(1)] = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f,
                          f"layout.ts cwBetween({m.group(2)},{m.group(3)},{f}); fraction f along the shore arc, 'not certain'")
for m in re.finditer(r"shoreLm\('(\w+)', '[^']+', (T_[A-Z]+),", layout_src):
    a = T_ANCHORS[m.group(2)]
    lonlat[m.group(1)] = (a[0], a[1], f"layout.ts shoreLm at {m.group(2)}")
m = re.search(r"small_lake.*geo\(" + FLOAT + ", " + FLOAT, layout_src)
lonlat["small_lake"] = (float(m.group(1)), float(m.group(2)), "layout.ts mkLake geo()")
m = re.search(r"big_lake.*geo\(" + FLOAT + ", " + FLOAT, layout_src)
lonlat["big_lake"] = (float(m.group(1)), float(m.group(2)), "layout.ts mkLake geo(); live moves it to the nearest interior spot")
m = re.search(r"MANTOU_ROCK.*?T\(" + FLOAT + ", " + FLOAT, layout_src, re.S)
lonlat["mantou_rock"] = (float(m.group(1)), float(m.group(2)), "layout.ts MANTOU_ROCK T(lon,lat), 7 m off shore")
m = re.search(r"coastT\(" + FLOAT + ", " + FLOAT, places_src)
lonlat["hen_rock_bay"] = (float(m.group(1)), float(m.group(2)), "places.ts coastT(lon,lat), 2.6 m inset")

# ---- geometry helpers -----------------------------------------------------------------------------------------
o014 = C.outline_014()
outline_cur = o014 * (C.U_PER_KM_LIVE / C.U_PER_KM_014)
outline_new = o014 * (C.U_PER_KM_15 / C.U_PER_KM_014)
path_cur, path_new = Path(outline_cur), Path(outline_new)


def nearest_on_polyline(poly, p):
    best = (1e18, None, None)
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ab = b - a
        t = np.clip(np.dot(p - a, ab) / max(np.dot(ab, ab), 1e-12), 0, 1)
        q = a + ab * t
        d = float(np.hypot(*(p - q)))
        if d < best[0]:
            best = (d, q, ab / max(np.hypot(*ab), 1e-12))
    return best


def signed_shore_dist(poly, path, p):
    """+ inland, - at sea (game u)."""
    d, _, _ = nearest_on_polyline(poly, p)
    return d if path.contains_point(p) else -d


def snap_to_coast(poly, path, p, inset):
    """nearest shore point to p, then `inset` u inland (negative = offshore)."""
    d, q, tan = nearest_on_polyline(poly, p)
    nrm = np.array([-tan[1], tan[0]])
    if not path.contains_point(q + nrm * 0.3):
        nrm = -nrm
    return q + nrm * inset


def arc_point(poly, a_ll, b_ll, f, u_per_km):
    """point at fraction f of the shorter shore arc between the shore points nearest to two real places."""
    seg = np.hypot(*(np.roll(poly, -1, axis=0) - poly).T)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    total = cum[-1]

    def arc_s(ll):
        p = np.array(C.geo(ll[0], ll[1], u_per_km))
        best = (1e18, 0.0)
        for i in range(len(poly)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            ab = b - a
            t = float(np.clip(np.dot(p - a, ab) / max(np.dot(ab, ab), 1e-12), 0, 1))
            d = float(np.hypot(*(p - (a + ab * t))))
            if d < best[0]:
                best = (d, cum[i] + t * seg[i])
        return best[1]

    sa, sb = arc_s(a_ll), arc_s(b_ll)
    d = (sb - sa + total / 2) % total - total / 2  # signed shortest way from a to b
    s = (sa + d * f) % total
    i = int(np.searchsorted(cum, s, side="right") - 1) % len(poly)
    t = (s - cum[i]) / max(seg[i], 1e-12)
    return poly[i] + (poly[(i + 1) % len(poly)] - poly[i]) * t


def geo_cur(lon, lat):
    return np.array(C.geo(lon, lat, C.U_PER_KM_LIVE))


def geo_new(lon, lat):
    return np.array(C.geo(lon, lat, C.U_PER_KM_15))


# ---- new-scale DEM for validation --------------------------------------------------------------------------------
meta = C.read_meta()
land = np.load(C.out_path("grid-elev.npz"))
sm = np.load(C.out_path("grid-smooth.npz"))


def grid_at(arr, p, order=1):
    return float(ndimage.map_coordinates(arr, [[(p[1] - meta["z0_u"]) / meta["cell_u"]], [(p[0] - meta["x0_u"]) / meta["cell_u"]]], order=order, mode="nearest")[0])


def land_info(p):
    on = grid_at(land["land"].astype(np.float32), p, 0) > 0.5
    h = grid_at(sm["u_mix"], p)
    return on, round(h, 1)


xiao = np.argwhere(land["xiao"] > 0)
xiao_c = np.array([meta["x0_u"] + xiao[:, 1].mean() * meta["cell_u"], meta["z0_u"] + xiao[:, 0].mean() * meta["cell_u"]])

# ---- assemble rows -----------------------------------------------------------------------------------------------
rows = {}
order = []


def add(id_, kind, zh, cur_xz, rule, anchor=None, note="", src=""):
    rows[id_] = dict(id=id_, kind=kind, zh=zh, cur=np.array(cur_xz, dtype=float), rule=rule, anchor=anchor, note=note, src=src)
    order.append(id_)


for v in cur["villages"]:
    add(v["id"], "village", "", [v["x"], v["z"]], "geo", note="")
for l in cur["landmarks"]:
    add(l["id"], "landmark", l["zh"], [l["x"], l["z"]], "geo")
    if l["at"]:
        rows[l["id"]]["note"] = f"built landmark stands at live {l['at']['x']}, {l['at']['z']}; cur x/z is the player's spot"
for l in cur["lakes"]:
    add(l["id"], "lake", l["zh"], [l["x"], l["z"]], "geo", note=f"r {l['r']} u unscaled; lookout live at {l['view']['x']}, {l['view']['z']}")
add("mantou_rock", "landmark", "饅頭岩", [cur["mantouRock"]["x"], cur["mantouRock"]["z"]], "geo", note="decor only")
add("jimagaod", "island", "小蘭嶼", [cur["jimagaod"]["x"], cur["jimagaod"]["z"]], "dem",
    note="live brings it closer (real bearing, gap shortened to ~0.6 of real); proposed = centroid of the baked 小蘭嶼 "
         "DEM mask (the real spot, ~285 u from the origin). Integration may want to shorten the gap again.")

P = json.load(open(os.path.join(CONTENT, "places.json"), encoding="utf-8"))["places"]
FOLLOW = {  # place id -> anchor id (offset kept, unscaled)
    "harbor": "yayo", "taro_yayo": "yayo", "taro_iraraley": "iraraley", "taro_iranmeylek": "iranmeylek",
    "taro_ivalino": "ivalino", "taro_imorod": "imorod", "taro_iratay": "iratay",
    "fishzone_west": "yayo", "fishzone_east": "iranmeylek", "peak": "hongtoushan",
    "iranmeylek_beach": "iranmeylek", "iratay_shore": "iratay", "iratay_school": "iratay", "wakay_iratay": "iratay",
    "owl_road": "yayo", "hutou_slope": "yayo", "thatch_field": "yayo",
    "five_caves_view": "small_lake", "small_lake_view": "small_lake", "big_lake_view": "big_lake", "badai_view": "imorod",
}
BLIND = {"clinic": "no OSM point in repo", "airport": "no OSM point in repo (live: AIRPORT block in layout.ts)"}
for pid, p in P.items():
    if pid in rows or p["kind"] == "tribe":
        continue
    if pid in FOLLOW:
        add(pid, "place:" + p["kind"], p["zh"], [p["x"], p["z"]], "follow", anchor=FOLLOW[pid], src="content/places.json")
    elif pid in BLIND:
        add(pid, "place:" + p["kind"], p["zh"], [p["x"], p["z"]], "blind-1.5", note=BLIND[pid], src="content/places.json")
    elif pid == "jimagaod":
        continue
    else:
        raise SystemExit(f"place {pid} has no rule; add it to FOLLOW / BLIND")
# hen_rock_bay is computed in places.ts (no place entry in places.json); live position unknown here -> geo only
add("hen_rock_bay", "place:shore", "母雞岩下方海灣", [np.nan, np.nan], "geo", note="computed in places.ts (coast arc point, 2.6 m inset); no live x/z exported", src="places.ts")

# ---- compute proposed ---------------------------------------------------------------------------------------------
for id_ in order:
    r = rows[id_]
    r["lon"], r["lat"] = (lonlat[id_][0], lonlat[id_][1]) if id_ in lonlat else (None, None)
    if id_ in lonlat and not r["src"]:
        r["src"] = lonlat[id_][2]
    r["osm_cur"] = geo_cur(r["lon"], r["lat"]) if r["lon"] is not None else None
    r["osm_new"] = geo_new(r["lon"], r["lat"]) if r["lon"] is not None else None
    if id_ in ARC:  # shore arc, not a straight lon/lat blend (that cuts through the island)
        r["osm_cur"] = arc_point(outline_cur, *ARC[id_], C.U_PER_KM_LIVE)
        r["osm_new"] = arc_point(outline_new, *ARC[id_], C.U_PER_KM_15)
    r["blind"] = r["cur"] * RATIO

_missing = [i for i in order if rows[i]["rule"] == "geo" and rows[i]["lon"] is None and not i.startswith(("ps_", "cross_road_"))]
if _missing:
    raise SystemExit(f"no lon/lat parsed for: {_missing}")

for id_ in order:
    r = rows[id_]
    if r["rule"] == "geo":
        if np.isnan(r["cur"]).any():  # hen_rock_bay: coast item with the live inset
            r["rule"] = "coast"
            r["inset"] = 2.6
            r["prop"] = snap_to_coast(outline_new, path_new, r["osm_new"], 2.6)
            continue
        sd = signed_shore_dist(outline_cur, path_cur, r["cur"])
        r["shore_dist_cur"] = round(sd, 2)
        if abs(sd) <= COAST_RULE_MAX_U:
            r["rule"] = "coast"
            r["inset"] = sd
            r["prop"] = snap_to_coast(outline_new, path_new, r["osm_new"], sd)
        else:
            r["prop"] = r["osm_new"]
    elif r["rule"] == "dem":
        r["prop"] = xiao_c

for id_ in order:  # follow rules need anchors computed first (anchors are geo/coast rows)
    r = rows[id_]
    if r["rule"] == "follow":
        a = rows[r["anchor"]]
        r["prop"] = a["prop"] + (r["cur"] - a["cur"])
    elif r["rule"] == "blind-1.5":
        r["prop"] = r["blind"]

# photo spots inherit a place / landmark
PS = []
for f in sorted(glob.glob(os.path.join(CONTENT, "photoSpots/*.json"))):
    for s in json.load(open(f, encoding="utf-8"))["photoSpots"]:
        ref = s.get("place") or s.get("landmark")
        PS.append((s["id"], s["name"]["zh"] if isinstance(s.get("name"), dict) else "", ref, s.get("r")))
for sid, zh, ref, rad in PS:
    if ref is None or ref not in rows:
        add(sid, "photo_spot", zh, [np.nan, np.nan], "inherit", note=f"ref {ref!r}: " + ("no placed position (distance-only or computed)" if ref is None else "place not in the table"), src="content/photoSpots")
        rows[sid]["prop"] = np.array([np.nan, np.nan])
        rows[sid]["lon"] = rows[sid]["lat"] = None
        rows[sid]["osm_cur"] = rows[sid]["osm_new"] = None
        rows[sid]["blind"] = np.array([np.nan, np.nan])
        continue
    b = rows[ref]
    add(sid, "photo_spot", zh, b["cur"], "inherit", anchor=ref, note=f"stands at place {ref}; radius r={rad} u unscaled", src="content/photoSpots")
    rows[sid]["prop"] = b["prop"]
    rows[sid]["lon"], rows[sid]["lat"] = b["lon"], b["lat"]
    rows[sid]["osm_cur"], rows[sid]["osm_new"] = b["osm_cur"], b["osm_new"]
    rows[sid]["blind"] = b["blind"]

# cross road (中橫公路): real vertices
cr = cur["crossRoadRealLonLat"]
for i in range(0, len(cr), 2):
    add(f"cross_road_{i // 2:02d}", "road_vertex", "中橫公路 OSM way 106286207 vertex", [np.nan, np.nan], "geo",
        note="raw OSM vertex; the live road is rounded and joined to the villages (not these exact points)", src="layout.ts CROSS_REAL")
    r = rows[f"cross_road_{i // 2:02d}"]
    r["lon"], r["lat"] = cr[i], cr[i + 1]
    r["osm_cur"], r["osm_new"] = geo_cur(cr[i], cr[i + 1]), geo_new(cr[i], cr[i + 1])
    r["prop"] = r["osm_new"]
    r["blind"] = np.array([np.nan, np.nan])

# ---- validation + output -----------------------------------------------------------------------------------------
def rnd(v, k=1):
    return None if v is None or (isinstance(v, float) and np.isnan(v)) else round(float(v), k)


out_rows = []
for id_ in order:
    r = rows[id_]
    on, h = land_info(r["prop"]) if not np.isnan(r["prop"]).any() else (None, None)
    has_cur = not np.isnan(r["cur"]).any()
    d = (r["prop"] - r["cur"]) if has_cur and not np.isnan(r["prop"]).any() else None
    drift = float(np.hypot(*(r["cur"] - r["osm_cur"]))) if r["osm_cur"] is not None and has_cur else None
    flags = []
    if r["rule"] == "blind-1.5":
        flags.append("needs-osm-point")
    cur_on = bool(path_cur.contains_point(r["cur"])) if has_cur else None
    if on is False and cur_on:  # live spot is on land but the proposed one is not (offshore rocks / harbour are meant to be)
        flags.append("proposed-not-on-land")
    if drift is not None and drift > 8:
        flags.append(f"live-drifts-from-osm-{drift:.0f}u")
    if h is not None and h > WALK_MAX_HEIGHT:
        flags.append(f"height>{WALK_MAX_HEIGHT}u")
    out_rows.append({
        "id": id_, "kind": r["kind"], "zh": r["zh"], "lon": r["lon"], "lat": r["lat"],
        "cur_x": rnd(r["cur"][0]), "cur_z": rnd(r["cur"][1]),
        "osm_cur_x": rnd(r["osm_cur"][0]) if r["osm_cur"] is not None else None,
        "osm_cur_z": rnd(r["osm_cur"][1]) if r["osm_cur"] is not None else None,
        "drift_cur_vs_osm_u": rnd(drift),
        "blind15_x": rnd(r["blind"][0]), "blind15_z": rnd(r["blind"][1]),
        "prop_x": rnd(r["prop"][0]), "prop_z": rnd(r["prop"][1]),
        "delta_x": rnd(d[0]) if d is not None else None, "delta_z": rnd(d[1]) if d is not None else None,
        "delta_len_u": rnd(np.hypot(*d)) if d is not None else None,
        "prop_vs_blind15_u": rnd(np.hypot(*(r["prop"] - r["blind"]))) if has_cur else None,
        "rule": r["rule"], "anchor": r["anchor"], "prop_on_land": on, "prop_height_u": h,
        "flags": flags, "note": r["note"], "source": r["src"],
    })

with open(C.out_path("layout-table.json"), "w", encoding="utf-8") as f:
    json.dump({
        "what": "PROPOSED positions at 23.52 u/km (MAP_SCALE 2.1) for a later integration. NOT applied to layout.ts.",
        "scale": {"live_u_per_km": C.U_PER_KM_LIVE, "proposed_u_per_km": C.U_PER_KM_15, "ratio": RATIO},
        "origin_lon_lat": [C.LON0, C.LAT0],
        "rules": __doc__.split("Rules for the proposed position (column `rule`):")[1].strip(),
        "rows": out_rows,
    }, f, indent=1, ensure_ascii=False)
cols = list(out_rows[0].keys())
with open(C.out_path("layout-table.csv"), "w", encoding="utf-8", newline="") as f:
    w = csv.DictWriter(f, fieldnames=cols)
    w.writeheader()
    for r in out_rows:
        w.writerow({k: ("|".join(v) if isinstance(v, list) else ("" if v is None else v)) for k, v in r.items()})
with open(C.out_path("outline-1.5.json"), "w", encoding="utf-8") as f:
    json.dump({"scale_u_per_km": C.U_PER_KM_15, "note": "OSM outline (outline.ts OUTLINE_014) x 2.1; flat x,z pairs. Equals the live outline x 1.5.",
               "xz": [round(float(v), 2) for v in outline_new.ravel()]}, f)

# ---- report ------------------------------------------------------------------------------------------------------
L = ["# Layout coordinate table report (map 1.5×)\n",
     "Generated by `layout_table.py`. DATA ONLY: nothing is applied to `layout.ts`. Files: `layout-table.json`, `layout-table.csv`, `outline-1.5.json`.\n",
     f"Scale: live {C.U_PER_KM_LIVE:.2f} u/km (MAP_SCALE 1.4) → proposed {C.U_PER_KM_15:.2f} u/km (MAP_SCALE 2.1), ratio {RATIO:.2f}. "
     "Characters and items keep 2.65 u; offsets from an anchor and coast insets are NOT scaled.\n",
     f"{len(out_rows)} rows. Rules: " + ", ".join(f"{k} {sum(1 for r in out_rows if r['rule'] == k)}" for k in sorted({r['rule'] for r in out_rows})) + ".\n",
     "## Villages, landmarks, lakes, islands (cur → proposed)\n",
     "| id | kind | rule | cur x,z | proposed x,z | delta len | blind ×1.5 x,z | live drift from OSM | h u | flags |",
     "|---|---|---|---|---|---|---|---|---|---|"]
for r in out_rows:
    if r["kind"] in ("village", "landmark", "lake", "island"):
        L.append(f"| {r['id']} | {r['kind']} | {r['rule']} | {r['cur_x']}, {r['cur_z']} | {r['prop_x']}, {r['prop_z']} | {r['delta_len_u']} | "
                 f"{r['blind15_x']}, {r['blind15_z']} | {r['drift_cur_vs_osm_u']} | {r['prop_height_u']} | {', '.join(r['flags'])} |")
L.append("")
L.append("## Where the live game already drifts from OSM (> 8 u at the live scale)\n")
for r in sorted((r for r in out_rows if (r["drift_cur_vs_osm_u"] or 0) > 8), key=lambda r: -r["drift_cur_vs_osm_u"]):
    L.append(f"- `{r['id']}` {r['zh']}: {r['drift_cur_vs_osm_u']} u. A blind ×1.5 would miss the proposed spot by {r['prop_vs_blind15_u']} u. {r['note']}")
L.append("")
L.append("## Flags to resolve at integration\n")
for r in out_rows:
    fl = [x for x in r["flags"] if not x.startswith("live-drifts")]
    if fl and r["kind"] != "photo_spot":
        L.append(f"- `{r['id']}` ({r['rule']}): {', '.join(fl)}")
L.append("")
nl = [r["id"] for r in out_rows if r["prop_on_land"] is False]
L.append(f"Rows whose proposed point is off the baked land mask: {len(nl)}" + (": " + ", ".join(nl) if nl else "") + ".\n")
L.append("Notes:\n- `coast` rows are snapped to the NEW outline; the live `shift` nudges for villages (e.g. 椰油 18.6 m, 東清 −29 m) are NOT re-applied, "
         "because the larger map has more room. Re-add after the 8.5 overlap pass.\n"
         "- `follow` and `blind-1.5` rows are placeholders until real OSM points exist (airport, clinic) or village layouts are rebuilt.\n"
         "- Photo spots inherit their place. Spots with no placed position are listed with empty numbers.\n"
         "- Ring road, taro-field geometry and village structures are derived from the coast in code, so they regenerate; they are not in this table.\n")
with open(C.out_path("LAYOUT-TABLE-REPORT.md"), "w", encoding="utf-8") as f:
    f.write("\n".join(L))
print("\n".join(L))
