// S2 2.2 / 2.4 regression: the footprint trail (instanced decals, pool cap 20) in the mid band.
// Records, for player-to-target distances inside / outside the mid band: print count, visibility and the pool cap.
import { withGame } from './_lib.mjs';

await withGame('guide-footprints', 8888, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    g.v016.setGuide(true);
    for (let i = 0; i < 8 && !g.v016.guide().target; i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const t = g.v016.guide().target;
    if (!t) return { note: 'no guide target' };
    const fp = g.footprints;
    const rows = [];
    for (const dist of [4, 7, 10, 16, 22, 30, 60]) {
      // find a standing spot at `dist` from the target: try a few directions
      let placed = null;
      for (let k = 0; k < 8 && !placed; k++) {
        const a = (k / 8) * Math.PI * 2;
        g.teleport(t.x + Math.cos(a) * dist, t.z + Math.sin(a) * dist);
        const p = g.playerPos();
        if (Math.abs(Math.hypot(p.x - t.x, p.z - t.z) - dist) < 2) placed = p;
      }
      for (let i = 0; i < 12; i++) g.v016.stepAuto(0.1, 1);
      const p = g.playerPos();
      rows.push({
        dist,
        actual: Math.round(Math.hypot(p.x - t.x, p.z - t.z)),
        prints: fp.count,
        visible: fp.wanted,
        poolOk: fp.count <= 20 && fp.mesh.count <= 20,
      });
    }
    return { rows, mid: rows.filter((r) => r.actual >= 8 && r.actual < 24).every((r) => r.visible && r.prints > 0), outside: rows.filter((r) => r.actual < 8 || r.actual >= 24).every((r) => !r.visible) };
  });
});
