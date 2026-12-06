// Baseline: how many times visible NPCs jump (stuck → snap) during 120 simulated seconds near the starting village.
// Known bug (redesign 0.5): ~100 snaps / minute, some on screen. This records today's count; it does not fail on it.
import { withGame } from './_lib.mjs';

await withGame('npc-teleports', 8881, async (page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const p = g.places.yayo || Object.values(g.places)[0];
    g.teleport(p.x, p.z);
    g.gatherParty?.();
    g.v016.sync();
    const DT = 0.1;
    const SECONDS = 120;
    const maxStep = g.npcSpeeds().walk * DT * 2 + 0.5; // anything faster than this in one tick is a snap
    const last = new Map();
    const jumps = {};
    const seen = new Set();
    let total = 0;
    let onScreen = 0;
    const cam = g.cam?.();
    for (let i = 0; i < SECONDS / DT; i++) {
      g.tickNpcs(DT, 1);
      for (const n of g.v016.npcsNear(1e9)) {
        seen.add(n.id);
        const l = last.get(n.id);
        if (l && Math.hypot(n.x - l.x, n.z - l.z) > maxStep) {
          total++;
          jumps[n.id] = (jumps[n.id] || 0) + 1;
          const s = g.v016.npcScreen(n.id);
          if (s && s.x > 0 && s.y > 0 && s.x < innerWidth && s.y < innerHeight) onScreen++;
        }
        last.set(n.id, { x: n.x, z: n.z });
      }
    }
    return {
      simulatedSeconds: SECONDS,
      dt: DT,
      snapThresholdUnits: Math.round(maxStep * 100) / 100,
      npcsSeen: seen.size,
      teleports: total,
      teleportsOnScreen: onScreen,
      teleportsPerMinute: Math.round((total / SECONDS) * 60 * 10) / 10,
      perNpc: Object.fromEntries(Object.entries(jumps).sort()),
      camDist: cam?.dist,
    };
  });
});
