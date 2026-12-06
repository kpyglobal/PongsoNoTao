// Baseline: which target the interact key would pick (nearest NPC / quest spot / gather node / decor) when the
// player stands on each named place and 3 m to each side of it. Known issue (redesign 0.4): the choice is
// "nearest wins", not "tracked quest first". Records today's choice; does not fail on it.
import { withGame } from './_lib.mjs';

await withGame('interact-target', 8883, async (page, ev) => {
  const names = await ev(() => Object.keys(window.__TAO_RPG__.places).sort());
  // part 1 runs from the start of a new game (Q01 active, nothing finished)
  const out = {};
  for (const name of names) {
    out[name] = await ev((n) => {
      const g = window.__TAO_RPG__;
      const p = g.places[n];
      const res = {};
      for (const [label, dx, dz] of [['at', 0, 0], ['east3', 3, 0], ['north3', 0, -3]]) {
        g.closeAll();
        g.teleport(p.x + dx, p.z + dz);
        g.v016.sync();
        g.tickNpcs(0.1, 1);
        res[label] = g.v016.nearestTarget();
      }
      return res;
    }, name);
  }
  // and standing on the tracked quest's own target
  const tracked = await ev(() => {
    const g = window.__TAO_RPG__;
    for (let i = 0; i < 8 && !g.trackedQuest(); i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const id = g.trackedQuest();
    const t = id ? g.questTarget(id) : null;
    if (!t) return { quest: id, target: null };
    g.closeAll();
    g.teleport(t.x, t.z);
    g.v016.sync();
    return { quest: id, targetKind: t.kind, picked: g.v016.nearestTarget() };
  });
  return { places: names.length, tracked, picks: out };
});
