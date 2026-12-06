// S2 2.3 regression: near guidance (<= 8 u from the tracked person): bouncing arrow stays, the name pops,
// other NPCs around the tracked person dim to 60 %, and everything resets when the player walks away.
import { withGame } from './_lib.mjs';

await withGame('guide-near', 8889, async (_page, ev) => {
  return ev(async () => {
    const g = window.__TAO_RPG__;
    const sys = g.npcSys;
    g.v016.setGuide(true);
    for (let i = 0; i < 8 && !g.v016.guide().target; i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const t = g.v016.guide().target;
    if (!t) return { note: 'no guide target' };
    // is the target a person? find the tracked NPC standing on it
    const tracked = sys.actors.find((a) => Math.hypot(a.x - t.x, a.z - t.z) < 1.5);
    if (!tracked) return { note: 'tracked target is not a person here', target: { x: Math.round(t.x), z: Math.round(t.z) } };
    // two bystanders next to the tracked person, one far away
    const others = sys.actors.filter((a) => a !== tracked && a.def.role !== 'passerby').slice(0, 3);
    sys.place(others[0].def.id, t.x + 2.5, t.z + 1);
    sys.place(others[1].def.id, t.x - 2.5, t.z + 1);
    const farId = others[2].def.id;
    sys.place(farId, t.x + 30, t.z);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const snap = async (dist) => {
      let placed = false;
      for (let k = 0; k < 8 && !placed; k++) {
        const a = (k / 8) * Math.PI * 2;
        g.teleport(t.x + Math.cos(a) * dist, t.z + Math.sin(a) * dist);
        const p = g.playerPos();
        placed = Math.abs(Math.hypot(p.x - t.x, p.z - t.z) - dist) < 2;
      }
      g.setCamera({ yaw: 0, dist: 12, snap: true });
      g.v016.sync();
      await sleep(900); // the game's own frames refresh the tracked people twice a second
      g.v016.stepAuto(0.016, 2);
      const el = document.getElementById('guide-arrow');
      return {
        arrowHidden: el.hidden,
        near: el.classList.contains('near'),
        label: document.getElementById('guide-dist')?.textContent || '',
        dimmedBystanders: sys.actors.filter((a) => a.dimTarget < 1).map((a) => a.def.id).sort(),
        trackedDimmed: tracked.dimTarget < 1,
        farBystanderDimmed: sys.byId(farId).dimTarget < 1,
      };
    };
    return { tracked: tracked.def.id, at6: await snap(6), at3: await snap(3), at12: await snap(12), at1: await snap(1.5) };
  });
});
