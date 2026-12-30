// Camera occlusion check: spring-arm vs hills, see-through trees / roofs enabled, party ghost present.
// Run `npm run build` first, then `node scripts/checks/camera-occlusion.mjs`. Asserts (exit 1 on a failure) and
// writes the usual snapshot baseline (numbers rounded; the asserts are the real contract).
// Fixed game-time steps let the camera and fade settle regardless of the host's rendering speed.
import { withGame, round } from './_lib.mjs';

if (process.argv.includes('--update')) process.env.UPDATE_BASELINE = '1';

await withGame('camera-occlusion', 4195, async (page, ev, clock) => {
  const sleep = (ms) => clock.sleep(ms);
  const out = { fails: [] };
  const expect = (ok, msg) => { if (!ok) out.fails.push(msg); };
  // withGame pauses the sim loop (no camera update, no render); this check needs real frames
  await ev(() => window.__TAO_RPG__.pauseSim?.(false));
  // the first frames after the pause are slow (shader / flora warm-up); wait until the loop really flows
  const f0 = await ev(() => window.__TAO_RPG__.renderInfo().frame);
  let warmed = false;
  for (let i = 0; i < 100 && !warmed; i++) {
    await sleep(200);
    warmed = await ev((f) => window.__TAO_RPG__.renderInfo().frame > f + 6, f0);
  }
  expect(warmed, 'start: the game loop renders frames after resuming');
  await sleep(1500);

  const pose = (x, z, yaw, pitch, dist) => ev((a) => {
    const g = window.__TAO_RPG__;
    g.closeAll(); g.clearFocus?.();
    g.teleport(a.x, a.z); g.gatherParty?.();
    g.setCamera({ yaw: a.yaw, pitch: a.pitch, dist: a.dist, snap: true });
    return g.camArm();
  }, { x, z, yaw, pitch, dist });

  // 1. open ground (Iranmeylek beach): nothing to do, one cheap pass
  const open = await pose(33, -39, 2.0, 0.3, 19);
  out.open = { active: open.active, share: round(open.share), passes: open.passes, clear: open.clear };
  expect(!open.active && open.share === 1 && open.passes === 1 && open.clear, 'open ground: boom must stay untouched (1 pass)');

  // 2. behind a hill (hutou slope, camera swung uphill): boom shortens and / or pitch rises, line is clear, boom ≥ 7
  // (map 1.5 smoothed the banks, so yaw 1.18 no longer sees a blocker: use the most blocked yaw at the same spot)
  let hillYaw = 1.18;
  let hillBest = 2;
  for (let i = 0; i < 16; i++) {
    const yy = (i / 16) * Math.PI * 2;
    const r = await pose(-70, -4, yy, 0.4, 28);
    const sc = r.share - r.pitchAdd * 0.1;
    if (r.active && sc < hillBest) { hillBest = sc; hillYaw = yy; }
  }
  const hill = await pose(-70, -4, hillYaw, 0.4, 28);
  out.hill = { yaw: round(hillYaw), active: hill.active, share: round(hill.share), pitchAdd: round(hill.pitchAdd), dist: round(hill.dist, 1), clear: hill.clear, passes: hill.passes };
  expect(hill.active && (hill.share < 0.98 || hill.pitchAdd > 0.05), 'hill: the arm must shorten the boom or raise the pitch');
  expect(hill.clear, 'hill: the camera line must be clear of terrain');
  expect(hill.dist >= 6.9, 'hill: boom never below the minimum distance');

  // 3. orbit all the way round three blocked spots: always clear, never closer than the minimum
  let worstShare = 1;
  let allClear = true;
  let minDist = 99;
  let maxPasses = 0;
  for (const [x, z] of [[-70, -4], [-86, -51], [-50, -87]]) {
    for (let i = 0; i < 16; i++) {
      const r = await pose(x, z, (i / 16) * Math.PI * 2, 0.3, 26);
      worstShare = Math.min(worstShare, r.share);
      allClear = allClear && r.clear;
      minDist = Math.min(minDist, r.dist);
      maxPasses = Math.max(maxPasses, r.passes);
    }
  }
  out.orbit = { worstShare: round(worstShare), allClear, minDist: round(minDist, 1), maxPasses };
  expect(allClear, 'orbit: every yaw around the blocked spots must leave a clear line');
  expect(minDist >= 6.9, 'orbit: boom never below the minimum distance');
  expect(maxPasses <= 20, 'orbit: resolve stays cheap (≤ 20 terrain passes)');

  // 4. ease back out: turn the camera away from the hill and let frames run, the boom returns to the asked length
  await pose(-70, -4, hillYaw, 0.4, 28);
  await ev((y) => window.__TAO_RPG__.setCamera({ yaw: y + Math.PI, pitch: 0.5, dist: 26 }), hillYaw);
  await sleep(6000);
  const back = await ev(() => window.__TAO_RPG__.camArm());
  out.back = { active: back.active, share: round(back.share), pitchAdd: round(back.pitchAdd) };
  expect(back.share > 0.97 && back.pitchAdd < 0.03, 'release: boom eases back to the asked orbit once the hill is behind');

  // 5. effects are on in play: tree / roof fade strength, one ghost per party sprite
  const fx = await ev(() => window.__TAO_RPG__.camArm());
  out.fx = { fadeOn: fx.fade > 0.8, ghosts: fx.ghosts }; // (fade strength itself ramps with frame timing: 0.84..0.87)
  expect(fx.fade > 0.8, 'fade: occluder fade is enabled during play');
  expect(fx.ghosts >= 5, 'ghost: the party sprites carry a see-through ghost quad');

  out.ok = out.fails.length === 0;
  if (!out.ok) process.exitCode = 1;
  return out;
}, { controlled: true });
