// S3 5.3 regression: "nearby doable things". At representative places and periods, once the open world is unlocked
// (Q04 done), there should be at least FLOOR things the player can do within RADIUS: quests with an open step whose
// time / season window is open (talk to someone, visit a spot, take a photo) plus live gather nodes. The floor is a
// measurable minimum (3), not a cap: more is fine, and nothing here adds content to pad the count. A place / period
// under the floor is listed in `below` so a regression shows up as a changed baseline (and in `worstBelow`).
import { withGame } from './_lib.mjs';

const FLOOR = 3;
// places / periods already known to be under the floor; the check reports anything else as `newBelow`
// all measured cells now meet the floor of 3 at 90 u; keep the list for any future known shortfalls
const KNOWN_BELOW = [];
// map 1.5: Larry picked Option A — radius 60 u → 90 u (same floor of 3; no new content).
const RADIUS = Number(process.env.NEARBY_RADIUS || 90);

await withGame('nearby-doable', 8895, async (_page, ev) => {
  return ev(({ FLOOR, RADIUS, KNOWN_BELOW }) => {
    const g = window.__TAO_RPG__;
    g.closeAll();
    const places = ['harbor', 'yayo', 'iraraley', 'iranmeylek', 'ivalino', 'imorod', 'iratay'].filter((p) => g.places[p]);
    const periods = ['dawn', 'day', 'dusk', 'night'];
    const measure = (season) => {
      const rows = [];
      for (const place of places) {
        g.teleport(g.places[place].x, g.places[place].z);
        for (const period of periods) {
          g.setTime(period);
          const d = g.doableNow();
          const near = (o) => Math.hypot(o.x - g.places[place].x, o.z - g.places[place].z) <= RADIUS;
          const q = d.quests.filter(near);
          const n = q.length + d.gather.filter(near).length;
          rows.push({ place, period, n, quests: q.length, tag: `${place}/${period}/${season}` });
        }
      }
      const counts = rows.map((r) => r.n);
      return {
        min: Math.min(...counts),
        max: Math.max(...counts),
        below: rows.filter((r) => r.n < FLOOR).map((r) => `${r.tag}=${r.n}`),
        rows: rows.map((r) => `${r.place}/${r.period}:${r.n}`),
      };
    };
    const out = { FLOOR, RADIUS };
    for (const id of ['Q01', 'Q02', 'Q03', 'Q04']) if (g.questEngine.get(id)) g.completeQuest(id);
    g.closeAll();
    for (const season of ['spring', 'summer', 'winter']) {
      g.setSeason(season);
      out[season] = measure(season);
    }
    out.newBelow = [...out.spring.below, ...out.summer.below, ...out.winter.below].filter((b) => !KNOWN_BELOW.includes(b));
    g.setTime('day');
    return out;
  }, { FLOOR, RADIUS, KNOWN_BELOW });
});
