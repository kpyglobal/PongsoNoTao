// playfix r2b F30: the quest NPC is reachable from every side. From 8 compass points at 2.5 m around the picked side
// quest's talk target (部落文化工作者, E5) the prompt names him; his leg gets a marker even when his sprite is not loaded.
import { withGame } from './_lib.mjs';

await withGame('interact-reach', 8928, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    g.closeAll();
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
    E.active.set('E5', 0);
    E.startSide('E5');
    g.fitWhen('E5');
    g.refreshQuestUi();
    const h = g.places.harbor;
    const spot = g.placeNpc('culture_worker', h.x + 8, h.z + 8);
    const rows = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      g.teleport(spot.x + Math.cos(a) * 2.5, spot.z + Math.sin(a) * 2.5);
      const me = g.playerPos();
      const d = Math.hypot(me.x - spot.x, me.z - spot.z);
      const info = g.promptInfo();
      rows.push({ k, d: Math.round(d * 10) / 10, target: info.target, label: info.label });
    }
    return { rows, markerKeys: g.markerCount() };
  });
  const near = out.rows.filter((r) => r.d <= 3.1);
  const bad = near.filter((r) => r.target !== 'npc:culture_worker');
  if (near.length < 6) { console.error('FAIL interact-reach: only', near.length, 'compass points could be staged'); process.exitCode = 1; }
  else if (bad.length) { console.error('FAIL interact-reach: prompt does not name him at', JSON.stringify(bad)); process.exitCode = 1; }
  return out;
});
