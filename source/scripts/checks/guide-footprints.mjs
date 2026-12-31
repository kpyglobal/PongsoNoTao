// S2 2.2 / 2.4 regression: the footprint trail (instanced decals, pool cap 20) and its setting.
// 'off': never. 'on': whenever the target is >= 8 u away (not near it). (default: 'off'). 'auto': only after the player stood
// still for 2.5 s (a wrong turn / blocked path have the same switch). The edge arrow is separate and stays on.
import { withGame } from './_lib.mjs';

await withGame('guide-footprints', 8888, async (_page, ev) => {
  return ev(async () => {
    const g = window.__TAO_RPG__;
    // simulated time: step the guide frame instead of waiting (frame rate in headless Chrome is low)
    const sleep = async (ms) => { g.v016.stepAuto(0.1, Math.round(ms / 100)); };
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
    const stand = (dist) => {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        g.teleport(t.x + Math.cos(a) * dist, t.z + Math.sin(a) * dist);
        const p = g.playerPos();
        if (Math.abs(Math.hypot(p.x - t.x, p.z - t.z) - dist) < 2) return;
      }
    };
    const read = (label, dist) => {
      const p = g.playerPos();
      return { label, dist, actual: Math.round(Math.hypot(p.x - t.x, p.z - t.z)), shown: fp.wanted, prints: fp.count, poolOk: fp.count <= 20 && fp.mesh.count <= 20 };
    };
    const out = { default: g.trailMode.get(), rows: [] };
    g.trailMode.set('off');
    stand(15);
    await sleep(3200);
    out.rows.push(read('off @15 after 3.2 s', 15));
    g.trailMode.set('on');
    out.storedKey = localStorage.getItem('tao-trail-mode');
    for (const d of [4, 10, 16, 22, 40]) {
      stand(d);
      await sleep(500);
      out.rows.push(read('on', d));
    }
    g.trailMode.set('auto');
    stand(15);
    await sleep(400);
    out.rows.push(read('auto @15 just arrived', 15));
    await sleep(3000);
    out.rows.push(read('auto @15 after standing 3.4 s', 15));
    stand(4);
    await sleep(500);
    out.rows.push(read('auto @4 (near)', 4));
    g.trailMode.set('auto');
    const by = (l) => out.rows.find((r) => r.label === l);
    // the three auto triggers on their own (pure state machine, 10 Hz): still, wrong turn, blocked, and the release
    const trig = {};
    const run = (name, frames, f) => {
      const a = new g.trailMode.Auto();
      let why = '';
      for (let i = 0; i < frames; i++) why = a.update(0.1, ...f(i));
      trig[name] = why;
      return a;
    };
    run('stillFor2s', 20, () => [0, 0, false, { x: 1, z: 0 }]);
    run('stillFor3s', 30, () => [0, 0, false, { x: 1, z: 0 }]);
    run('walkingRight', 60, (i) => [i * 0.15, 0, true, { x: 1, z: 0 }]);
    run('walkingAway1s', 10, (i) => [-i * 0.15, 0, true, { x: 1, z: 0 }]);
    run('walkingAway3s', 30, (i) => [-i * 0.15, 0, true, { x: 1, z: 0 }]);
    run('pushingAgainstWall1s', 10, () => [0, 0, true, { x: 1, z: 0 }]);
    run('pushingAgainstWall2s', 20, () => [0, 0, true, { x: 1, z: 0 }]);
    const rel = new g.trailMode.Auto();
    for (let i = 0; i < 30; i++) rel.update(0.1, -i * 0.15, 0, true, { x: 1, z: 0 });
    const upBefore = rel.why;
    for (let i = 0; i < 50; i++) rel.update(0.1, -4.5 + i * 0.15, 0, true, { x: 1, z: 0 });
    trig.releasedAfterTurningBack = upBefore === 'wrong' && rel.why === '';
    out.triggers = trig;
    out.ok = {
      triggersOk: trig.stillFor2s === '' && trig.stillFor3s === 'still' && trig.walkingRight === '' && trig.walkingAway1s === '' && trig.walkingAway3s === 'wrong' && trig.pushingAgainstWall1s === '' && trig.pushingAgainstWall2s === 'blocked' && trig.releasedAfterTurningBack === true,
      defaultOff: out.default === 'off',
      offNever: !by('off @15 after 3.2 s').shown,
      onMidAndFar: out.rows.filter((r) => r.label === 'on' && r.actual >= 8).every((r) => r.shown && r.prints > 0),
      onNotNear: out.rows.filter((r) => r.label === 'on' && r.actual < 8).every((r) => !r.shown),
      autoWaitsThenShows: !by('auto @15 just arrived').shown && by('auto @15 after standing 3.4 s').shown,
      autoNotNear: !by('auto @4 (near)').shown,
      poolCapped: out.rows.every((r) => r.poolOk),
    };
    return out;
  });
});
