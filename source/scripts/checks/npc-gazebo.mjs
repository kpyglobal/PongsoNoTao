// playfix r2b F4: the village 涼亭 and its approach stay free: in every period, no NPC except the elders stands within
// 3.4 m of a gazebo (tagakal). Fails (exit 1) on any intruder.
import { withGame } from './_lib.mjs';

await withGame('npc-gazebo', 8930, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    g.pauseSim?.(true);
    const gaz = g.gazebos();
    const bad = [];
    let samples = 0;
    for (const period of ['dawn', 'day', 'dusk', 'night']) {
      g.npcSys.applySchedule(period, g.clock().season, true);
      for (const a of g.npcSys.actors) {
        if (/^(elder|weaver_elder)/.test(a.def.kind ?? '')) continue;
        samples++;
        for (const s of gaz) if (Math.hypot(a.x - s.x, a.z - s.z) < 3.3) bad.push(`${period} ${a.def.id} ${Math.round(a.x)},${Math.round(a.z)}`);
      }
    }
    return { gazebos: gaz.length, samples, bad: bad.slice(0, 10) };
  });
  if (!out.gazebos || out.bad.length) { console.error('FAIL npc-gazebo:', out.gazebos ? out.bad.join('; ') : 'no gazebo found'); process.exitCode = 1; }
  return out;
});
