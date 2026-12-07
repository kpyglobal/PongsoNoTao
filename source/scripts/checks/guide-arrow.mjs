// Baseline: guide-arrow angle / position for a target that is just off-screen, from several camera yaws and distances.
// Known bug (redesign 0.1): an off-screen target close to the camera can make the arrow point the wrong way.
// This records what the arrow does today (DOM transform + --ga angle); it does not fail on it.
import { withGame } from './_lib.mjs';

await withGame('guide-arrow', 8882, async (page, ev) => {
  const target = await ev(() => {
    const g = window.__TAO_RPG__;
    g.v016.setGuide(true);
    // the first quest(s) are silent / have no spot: finish them until the tracker has something to point at
    const finished = [];
    for (let i = 0; i < 8 && !g.v016.guide().target; i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
      finished.push(next);
    }
    g.closeAll();
    return { ...g.v016.guide(), finished };
  });
  if (!target.target) return { note: 'no guide target at the start of a new game', guide: target };
  const cases = [];
  // camera yaw sweep × player-to-target distance; the player stands `d` units from the target on the +x side
  for (const dist of [8, 14, 30]) {
    for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (const camDist of [4, 12]) {
        const r = await ev((o) => {
          const g = window.__TAO_RPG__;
          const t = g.v016.guide().target;
          g.closeAll();
          g.teleport(t.x + o.dist, t.z);
          g.setCamera({ yaw: o.yaw, dist: o.camDist, snap: true });
          g.v016.sync();
          g.v016.stepAuto(0.016, 2); // runs frame016 → updateGuideArrow, no rendering
          const el = document.getElementById('guide-arrow');
          const pos = g.playerPos();
          return {
            hidden: el.hidden,
            transform: el.style.transform,
            deg: el.style.getPropertyValue('--ga'),
            near: el.classList.contains('near'),
            label: document.getElementById('guide-dist')?.textContent,
            player: { x: Math.round(pos.x * 10) / 10, z: Math.round(pos.z * 10) / 10 },
          };
        }, { dist, yaw, camDist });
        cases.push({ dist, yawDeg: Math.round((yaw * 180) / Math.PI), camDist, ...r });
      }
    }
  }
  return { finishedFirst: target.finished, target: { x: Math.round(target.target.x * 10) / 10, z: Math.round(target.target.z * 10) / 10 }, cases };
});
