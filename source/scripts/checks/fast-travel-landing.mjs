// Baseline: fast travel must not land the player on an NPC (redesign 0.8). For every place id: travel there and
// report the distance to the nearest NPC. `under1m` should stay empty.
import { withGame } from './_lib.mjs';

await withGame('fast-travel-landing', 8885, async (_page, ev) => {
  const ids = await ev(() => Object.keys(window.__TAO_RPG__.places).sort());
  const rows = {};
  for (const id of ids) {
    rows[id] = await ev((pid) => {
      const g = window.__TAO_RPG__;
      g.closeAll();
      g.fastTravel(pid);
      g.v016.sync();
      const me = g.playerPos();
      let d = Infinity;
      for (const n of g.v016.npcsNear(1e9)) d = Math.min(d, Math.hypot(n.x - me.x, n.z - me.z));
      return Math.round(d * 10) / 10;
    }, id);
  }
  const under1m = Object.entries(rows).filter(([, d]) => d < 1).map(([id]) => id);
  return { places: ids.length, under1m, nearest: rows };
});
