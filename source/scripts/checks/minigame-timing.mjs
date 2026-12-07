// playfix r2 F7: the timing mini-game judges by time: a press before the needle is on screen is not a try, a miss
// keeps the panel open with how far off it was and a 再試一次 button, and a press at the moment the needle is in the green
// wins even when the frame that handles it comes much later. Fails (exit 1) on any miss.
import { withGame } from './_lib.mjs';

await withGame('minigame-timing', 8923, async (page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.minigameStart('taro'); });
  // pressed before the needle was drawn: ignored
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 1));
  out.afterEarly = await ev(() => window.__TAO_RPG__.minigameInfo());
  // let two live frames run: the needle appears
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await page.waitForFunction(() => window.__TAO_RPG__.minigameInfo().armed, { timeout: 8000 });
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  const t0 = (await ev(() => window.__TAO_RPG__.minigameInfo())).t0;
  // a press 200 ms in is far left of the green: miss, panel stays, message + retry label
  await ev((at) => window.__TAO_RPG__.minigameHit(at), t0 + 200);
  out.afterMiss = await ev(() => window.__TAO_RPG__.minigameInfo());
  // retry: needle starts over
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 5));
  out.afterRetry = await ev(() => window.__TAO_RPG__.minigameInfo());
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await page.waitForFunction(() => window.__TAO_RPG__.minigameInfo().armed, { timeout: 8000 });
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  const t1 = (await ev(() => window.__TAO_RPG__.minigameInfo())).t0;
  // u = 0.08 + 0.85 * s  → the middle of the green (0.70) is at s = 0.729 s; judged at that time, not at frame time
  await ev((at) => window.__TAO_RPG__.minigameHit(at), t1 + 729);
  out.afterHit = await ev(() => window.__TAO_RPG__.minigameInfo());
  const bad = [];
  if (!out.afterEarly.open || out.afterEarly.armed) bad.push('early press changed state');
  if (!out.afterMiss.open || !out.afterMiss.frozen || !/偏左了/.test(out.afterMiss.msg) || out.afterMiss.label !== '再試一次') bad.push('miss feedback');
  if (!out.afterRetry.open || out.afterRetry.frozen || out.afterRetry.label !== '把握時機') bad.push('retry');
  if (out.afterHit.open) { /* closed on success */ } else out.won = true;
  if (!out.won) bad.push('timed hit did not win');
  if (bad.length) { console.error('FAIL minigame-timing:', bad.join(', ')); process.exitCode = 1; }
  return out;
});
