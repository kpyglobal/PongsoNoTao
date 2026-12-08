// Baseline: guide-arrow angle / position for a target that is just off-screen, from several camera yaws and distances.
// Redesign 0.1 had a bug: an off-screen target close to the camera could make the arrow point the wrong way (it drew the
// "on screen" arrow, pointing down, for a target that was off screen). That is fixed; `ok.camDistConsistent` guards it:
// the same player spot and yaw seen from a close and a far camera must give the same edge-arrow direction.
// The rest records what the arrow does (DOM transform + --ga angle); a change against the baseline is a CHANGED diff.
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
  // same player spot + yaw, camera dist 4 vs 12: when both are edge arrows (deg != 180) they must point the same way (< 20 deg apart)
  const angDiff = (a, b) => { return Math.abs((((parseFloat(a) - parseFloat(b)) % 360) + 540) % 360 - 180); };
  const pairs = [];
  for (const dist of [8, 14, 30]) {
    for (const yawDeg of [0, 45, 90, 180, -90]) {
      const [c4, c12] = [4, 12].map((camDist) => cases.find((c) => c.dist === dist && c.yawDeg === yawDeg && c.camDist === camDist));
      if (parseFloat(c4.deg) === 180 || parseFloat(c12.deg) === 180) continue;
      pairs.push(angDiff(c4.deg, c12.deg) < 20);
    }
  }
  const ok = { camDistConsistent: pairs.length >= 8 && pairs.every(Boolean), edgePairsCompared: pairs.length };
  return { finishedFirst: target.finished, target: { x: Math.round(target.target.x * 10) / 10, z: Math.round(target.target.z * 10) / 10 }, cases, ok };
});
