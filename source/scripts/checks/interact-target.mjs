// Baseline: which target the interact key would pick (nearest NPC / quest spot / gather node / decor) when the
// player stands on each named place and 3 m to each side of it. Known issue (redesign 0.4): the choice is
// "nearest wins", not "tracked quest first". Records today's choice; does not fail on it.
import { withGame } from './_lib.mjs';

await withGame('interact-target', 8883, async (_page, ev) => {
  // One evaluate, no live ticks: a previous per-place tickNpcs + many round trips let leftover
  // Math.random / the render loop walk NPCs between samples, so the snapshot was not stable.
  return ev(() => {
    const g = window.__TAO_RPG__;
    g.pauseSim?.(true);
    g.closeAll();
    const names = Object.keys(g.places).sort();
    const picks = {};
    for (const n of names) {
      const p = g.places[n];
      const res = {};
      for (const [label, dx, dz] of [['at', 0, 0], ['east3', 3, 0], ['north3', 0, -3]]) {
        g.closeAll();
        g.teleport(p.x + dx, p.z + dz);
        g.v016.sync();
        res[label] = g.v016.nearestTarget();
      }
      picks[n] = res;
    }
    for (let i = 0; i < 8 && !g.trackedQuest(); i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const id = g.trackedQuest();
    const t = id ? g.questTarget(id) : null;
    let tracked;
    if (!t) tracked = { quest: id, target: null };
    else {
      g.closeAll();
      g.teleport(t.x, t.z);
      g.v016.sync();
      tracked = { quest: id, targetKind: t.kind, picked: g.v016.nearestTarget() };
    }
    return { places: names.length, tracked, picks };
  });
});
