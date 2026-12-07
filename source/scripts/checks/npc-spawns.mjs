// Baseline: NPC spawn overlap after load (redesign 0.7 / 0.8). Reports the closest NPC pairs and how many pairs
// stand closer than 1 m, right after a new game starts (before any NPC moves).
import { withGame } from './_lib.mjs';

await withGame('npc-spawns', 8884, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const all = g.npcSys.actors.map((n) => ({ id: n.def.id, x: n.x, z: n.z }));
    const pairs = [];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const d = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
        pairs.push({ a: all[i].id, b: all[j].id, d: Math.round(d * 100) / 100 });
      }
    }
    pairs.sort((p, q) => p.d - q.d);
    // every spawn and every period post must be somewhere an NPC body can stand (not water, not inside a building, not a cliff)
    const notStandable = [];
    for (const a of g.npcSys.actors) {
      if (!g.canStandNpcAt(a.x, a.z)) notStandable.push(a.def.id + '@spawn');
      for (const period of ['day', 'dusk', 'night', 'dawn']) {
        g.setTime(period);
        for (const w of a.waypoints || []) if (!g.canStandNpcAt(w.x, w.z)) notStandable.push(a.def.id + '@' + period);
      }
    }
    return { npcs: all.length, pairsUnder1m: pairs.filter((p) => p.d < 1).length, closest: pairs.slice(0, 8), notStandable: [...new Set(notStandable)] };
  });
});
