// playfix r2 F7: the timing mini-game judges by time: a press before the needle is on screen is not a try, a miss
// keeps the panel open with how far off it was and a 再試一次 button, and a press at the moment the needle is in the green
// wins even when the frame that handles it comes much later. Live loop => withMobileGame (desktop viewport).
import { withMobileGame, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('minigame-timing');

await withMobileGame(Number(process.env.PORT || 8923), DESKTOP, async ({ page, ev }) => {
  const info = () => ev(() => window.__TAO_RPG__.minigameInfo());
  const armed = () => page.waitForFunction(() => window.__TAO_RPG__.minigameInfo().armed, { timeout: 8000 });
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.pauseSim(true); g.minigameStart('taro'); });
  // pressed before the needle was drawn (loop stopped = no frame yet): ignored
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 1));
  const early = await info();
  t.ok('a press before the needle is drawn is ignored', early.open && !early.armed && !early.frozen, JSON.stringify(early));
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await armed();
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  const t0 = (await info()).t0;
  // a press 200 ms in is far left of the green: miss, panel stays, message + retry label
  await ev((at) => window.__TAO_RPG__.minigameHit(at), t0 + 200);
  const miss = await info();
  t.ok('a miss keeps the panel open and says how far off', miss.open && miss.frozen && /偏左了/.test(miss.msg) && miss.label === '再試一次', JSON.stringify(miss));
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 5));
  const retry = await info();
  t.ok('再試一次 restarts the needle', retry.open && !retry.frozen && retry.label === '把握時機', JSON.stringify(retry));
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await armed();
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  const t1 = (await info()).t0;
  // u = 0.08 + 0.85 * s: the middle of the green (0.70) is at s = 0.729 s; judged at that time, not at frame time
  await ev((at) => window.__TAO_RPG__.minigameHit(at), t1 + 729);
  const hit = await info();
  t.ok('a press at the moment the needle is in the green wins', !hit.open, JSON.stringify(hit));
  await sleep(100);
  t.done();
});
