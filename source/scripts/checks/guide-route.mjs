// S2 2.1 regression: the far guide arrow follows the baked road / footpath network.
// Records the route between pairs of places (length vs straight line, point count) and that the edge arrow is
// shown (not hidden) for a far target from several camera yaws.
import { withGame } from './_lib.mjs';

await withGame('guide-route', 8887, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const round = (n) => Math.round(n * 10) / 10;
    const ids = ['yayo', 'iraraley', 'iranmeylek', 'ivalino', 'imorod', 'iratay', 'harbor', 'airport'].filter((id) => g.places[id]);
    const graph = g.roadGraphInfo();
    const routes = [];
    let missing = 0;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = g.places[ids[i]];
        const b = g.places[ids[j]];
        const r = g.roadRoute(a.x, a.z, b.x, b.z);
        const straight = Math.hypot(a.x - b.x, a.z - b.z);
        if (!r) { missing++; routes.push({ pair: `${ids[i]}>${ids[j]}`, route: null, straight: round(straight) }); continue; }
        let len = 0;
        for (let k = 1; k < r.length; k++) len += Math.hypot(r[k].x - r[k - 1].x, r[k].z - r[k - 1].z);
        // guideRoute uses the road only when length <= 2.2 x straight + 20 (else it points straight)
        routes.push({ pair: `${ids[i]}>${ids[j]}`, straight: round(straight), length: round(len), ratio: round(len / Math.max(1, straight)), points: r.length, usedByGuide: len <= straight * 2.2 + 20 });
      }
    }
    // far arrow always shown: put the player 40 u from the first guide target, sweep the camera yaw
    g.v016.setGuide(true);
    for (let i = 0; i < 8 && !g.v016.guide().target; i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const t = g.v016.guide().target;
    const arrows = [];
    if (t) {
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        g.teleport(t.x + 40, t.z);
        g.setCamera({ yaw, dist: 12, snap: true });
        g.v016.sync();
        g.v016.stepAuto(0.016, 2);
        const el = document.getElementById('guide-arrow');
        arrows.push({ yawDeg: Math.round((yaw * 180) / Math.PI), hidden: el.hidden });
      }
    }
    return { graph, pairs: routes.length, missing, routes, farArrowAlwaysShown: arrows.length > 0 && arrows.every((a) => !a.hidden), arrows };
  });
});
