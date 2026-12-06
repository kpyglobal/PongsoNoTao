// Baseline: NPC spawn overlap after load (redesign 0.7 / 0.8). Reports the closest NPC pairs and how many pairs
// stand closer than 1 m, right after a new game starts (before any NPC moves).
import { withGame } from './_lib.mjs';

await withGame('npc-spawns', 8884, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const all = g.v016.npcsNear(1e9).map((n) => ({ id: n.id, x: n.x, z: n.z }));
    const pairs = [];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const d = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
        pairs.push({ a: all[i].id, b: all[j].id, d: Math.round(d * 100) / 100 });
      }
    }
    pairs.sort((p, q) => p.d - q.d);
    return { npcs: all.length, pairsUnder1m: pairs.filter((p) => p.d < 1).length, closest: pairs.slice(0, 8) };
  });
});
