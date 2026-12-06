/**
 * READ-ONLY export of the live game's current layout numbers (source/src/world/*) to .build/current.json.
 * It imports the live modules but never changes them. layout_table.py joins this with real lon / lat.
 * Run via layout_table.py (esbuild bundle -> node), or by hand:
 *   npx esbuild scripts/map-1.5/export-current.ts --bundle --platform=node --format=esm --outfile=scripts/map-1.5/.build/export-current.mjs && node scripts/map-1.5/.build/export-current.mjs
 */
import fs from 'node:fs';
import { VILLAGE_DEFS, TARO_FIELDS, FACILITIES, JIMAGAOD, LANDMARKS, LAKES, MANTOU_ROCK, CROSS_ROAD, CROSS_ROAD_REAL } from '../../src/world/layout';
import { LANYU_OUTLINE, MAP_SCALE, OUTLINE_SCALE } from '../../src/world/outline';

const r2 = (n: number) => Math.round(n * 100) / 100;
const out = {
  mapScale: MAP_SCALE,
  uPerKm: OUTLINE_SCALE,
  villages: VILLAGE_DEFS.map((v) => ({ id: v.id, x: r2(v.cx), z: r2(v.cz), fx: r2(v.fx), fz: r2(v.fz) })),
  taro: TARO_FIELDS.map((f) => ({ id: f.id, x: r2(f.cx), z: r2(f.cz) })),
  landmarks: LANDMARKS.map((l) => ({
    id: l.id, zh: l.zh, x: l.x, z: l.z, build: l.build ?? null, at: l.at ?? null,
    rock: l.rock ? { x: l.rock.x, z: l.rock.z } : null,
  })),
  lakes: LAKES.map((l) => ({ id: l.id, zh: l.zh, x: l.x, z: l.z, r: l.r, view: l.view })),
  facilities: {
    harbor: FACILITIES.harbor, clinic: FACILITIES.clinic, terminal: FACILITIES.terminal,
    runway: { x: FACILITIES.runway.x, z: FACILITIES.runway.z },
  },
  jimagaod: JIMAGAOD,
  mantouRock: { x: MANTOU_ROCK.x, z: MANTOU_ROCK.z },
  crossRoad: CROSS_ROAD.map(([x, z]) => [r2(x), r2(z)]),
  crossRoadRealLonLat: Array.from(CROSS_ROAD_REAL),
  outline: Array.from(LANYU_OUTLINE),
};
fs.mkdirSync('scripts/map-1.5/.build', { recursive: true });
fs.writeFileSync('scripts/map-1.5/.build/current.json', JSON.stringify(out));
console.log('current.json written:', Object.keys(out).join(', '));
