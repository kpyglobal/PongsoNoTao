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
  // a press 200 ms in is far left of the green: miss, panel stays, message + retry label.
  // Under slow frames the needle can first appear more than 200 ms after t0, and a press before it is drawn is
  // ignored by design; press no earlier than the frame that drew it, while the needle is still left of the green.
  // the needle swings back and forth (triangle wave, period 2 / speed s); pick the first moment at or after both
  // t0 + 200 ms and the frame that drew the needle, when it is clearly outside the green zone
  const posAt = (i, at) => { const u = (0.08 + (Math.max(0, at - i.t0) / 1000) * i.speed) % 2; return u <= 1 ? u : 2 - u; };
  const missAt = (i) => {
    let at = Math.max(i.t0 + 200, i.armedAt ?? i.t0);
    for (let k = 0; k < 400; k++, at += 10) {
      const p = posAt(i, at);
      if (p < i.s0 - 0.05 || p > i.s1 + 0.05) return at;
    }
    throw new Error('no moment outside the green zone');
  };
  await ev((at) => window.__TAO_RPG__.minigameHit(at), missAt(await info()));
  const miss = await info();
  t.ok('a miss keeps the panel open and says how far off', miss.open && miss.frozen && /偏[左右]了/.test(miss.msg) && miss.label === '再試一次', JSON.stringify(miss));
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 5));
  const retry = await info();
  t.ok('再試一次 restarts the needle', retry.open && !retry.frozen && retry.label === '把握時機', JSON.stringify(retry));
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await armed();
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  const t1 = (await info()).t0;
  // u = 0.08 + speed * s: the middle of the green is at s = (mid - 0.08) / speed; judged at that time, not at frame time
  // (playfix r4 A2: window 0.55-0.85, speed 0.60 => middle 0.70 at 1.033 s; it was 0.62-0.78 at 0.85 => 0.729 s)
  const mi = await info();
  const mid = (mi.s0 + mi.s1) / 2;
  // same guard: a press stamped before the needle was drawn is ignored; if that frame came after the green
  // window, use the next sweep of the needle through the middle of the green (period 2 / speed)
  const period = 2000 / mi.speed;
  let hitAt = t1 + Math.round(((mid - 0.08) / mi.speed) * 1000);
  while (hitAt < (mi.armedAt ?? t1)) hitAt += period;
  await ev((at) => window.__TAO_RPG__.minigameHit(at), hitAt);
  const hit = await info();
  t.ok('a press at the moment the needle is in the green wins', !hit.open, JSON.stringify(hit));
  await sleep(100);

  // r6-p0 I20: after 2 misses in a row the panel offers 「這個時機太難？關閉時機綠區」, which flips the setting and finishes the game
  await ev(() => { localStorage.removeItem('tao-timing-window'); const g = window.__TAO_RPG__; g.closeAll(); g.pauseSim(true); g.minigameStart('taro'); });
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await armed();
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  // press now, but only at a moment the needle is clearly outside the green
  const missNow = () => ev(async () => {
    const g = window.__TAO_RPG__;
    for (let i = 0; i < 400; i++) {
      const now = performance.now(); const m = g.minigameInfo();
      const u = (0.08 + ((now - m.t0) / 1000) * m.speed) % 2; const pos = u <= 1 ? u : 2 - u;
      if (pos < m.s0 - 0.05 || pos > m.s1 + 0.05) { g.minigameHit(now); return; }
      await new Promise((r) => setTimeout(r, 25));
    }
  });
  await missNow();
  const m1 = await info();
  t.ok('one miss does not show the ease link', m1.frozen && m1.ease === false && m1.misses === 1, JSON.stringify(m1));
  await ev(() => window.__TAO_RPG__.minigameHit(performance.now() + 5)); // 再試一次
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await armed();
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  await missNow();
  const m2 = await info();
  t.ok('two misses in a row show the ease link', m2.frozen && m2.ease === true && m2.misses === 2, JSON.stringify(m2));
  const linkText = await ev(() => document.querySelector('#mg-ease')?.textContent ?? '');
  t.ok('the link reads 這個時機太難？關閉時機綠區', linkText === '這個時機太難？關閉時機綠區', linkText);
  const soliBefore = await ev(() => window.__TAO_RPG__.itemCount('soli'));
  await ev(() => document.querySelector('#mg-ease').click());
  const after = await ev(() => ({ open: window.__TAO_RPG__.minigameInfo().open, key: localStorage.getItem('tao-timing-window'), soli: window.__TAO_RPG__.itemCount('soli') }));
  t.ok('clicking it turns the timing window off (same switch as settings) and the game succeeds', !after.open && after.key === 'off' && after.soli === soliBefore + 1, JSON.stringify(after));
  // the fish mini-game explains the green zone like the others, and no title carries a Tao word
  const texts = await ev(() => {
    const g = window.__TAO_RPG__; localStorage.removeItem('tao-timing-window'); g.closeAll();
    const out = {};
    for (const k of ['taro', 'fish', 'reef', 'clear', 'plant', 'mend']) { g.minigameStart(k); out[k] = { title: document.querySelector('#mg-title').textContent, desc: document.querySelector('#mg-desc').textContent }; g.closeAll(); }
    return out;
  });
  t.ok('every mini-game desc explains the green zone', Object.values(texts).every((x) => /綠色區間/.test(x.desc)), JSON.stringify(texts));
  t.ok('no mini-game title carries a Tao word', Object.values(texts).every((x) => !/[A-Za-z]/.test(x.title)), JSON.stringify(texts));
  await ev(() => localStorage.removeItem('tao-timing-window'));
  t.done();
});
