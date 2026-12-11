// r6-swipe: a horizontal finger swipe on the game view must NOT open the 手札 (journal) and must NOT change the camera zoom.
// A one-finger drag only turns the view (yaw). The 圖鑑手札 button, two-finger pinch and the mouse wheel still work.
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('no-swipe-gestures');

await withMobileGame(8964, IPHONE, async ({ page, ev, client }) => {
  const cam = () => ev(() => window.__TAO_RPG__.cam());
  const journalOpen = () => ev(() => document.getElementById('journal-backdrop').classList.contains('open'));
  const touch = (type, pts) => client.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (x0, x1, y) => {
    await touch('touchStart', [[x0, y]]);
    const n = 14;
    for (let i = 1; i <= n; i++) { await touch('touchMove', [[x0 + ((x1 - x0) * i) / n, y]]); await sleep(16); }
    await touch('touchEnd', []);
    await sleep(500);
  };

  // the opening 文化聲明 dialogue pops up by itself a few seconds after the start (timer, not input): let it come and close it first
  // (under load it can take longer, so poll up to ~30 s for it, close it, then require a quiet explore stretch)
  let seen = false, quiet = 0;
  for (let i = 0; i < 100 && quiet < (seen ? 8 : 100); i++) {
    if ((await ev(() => window.__TAO_RPG__.mode())) !== 'explore') {
      seen = true; quiet = 0;
      await ev(() => {
        const g = window.__TAO_RPG__;
        if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); } else g.closeAll();
      });
    } else quiet++;
    await sleep(300);
  }
  await ev(() => window.__TAO_RPG__.zoomTo(30));
  await sleep(1500);
  const base = await cam();
  const mode0 = await ev(() => window.__TAO_RPG__.mode());
  t.ok('start: explore mode before any swipe', mode0 === 'explore', String(mode0));

  // swipes left and right, from the screen edges and from the middle, at a few heights
  for (const [x0, x1, y, label] of [[330, 60, 300, 'left'], [60, 330, 300, 'right'], [384, 120, 420, 'left from right edge'], [6, 280, 420, 'right from left edge']]) {
    await swipe(x0, x1, y);
    t.ok(`swipe ${label}: journal stays closed`, !(await journalOpen()));
    const m = await ev(() => window.__TAO_RPG__.mode());
    t.ok(`swipe ${label}: mode stays explore`, m === 'explore', String(m));
    const c = await cam();
    t.ok(`swipe ${label}: camera distance unchanged`, c.dist === base.dist, `${base.dist} -> ${c.dist}`);
  }
  // the one-finger drag still turns the view
  const yaw0 = (await cam()).yaw;
  await swipe(330, 90, 300);
  const afterYaw = (await cam()).yaw;
  t.ok('one-finger drag still turns the view', Math.abs(afterYaw - yaw0) > 0.3, `${yaw0} -> ${afterYaw}`);
  t.ok('drag does not change the zoom', (await cam()).dist === base.dist);
  t.ok('drag does not open the journal', !(await journalOpen()));

  // the 圖鑑手札 button still opens (and closes) the journal
  await page.tap('#btn-journal');
  await sleep(700);
  t.ok('圖鑑手札 button opens the journal', await journalOpen());
  await ev(() => window.__TAO_RPG__.closeJournal?.());
  await sleep(1200);
  t.ok('journal closed again', !(await journalOpen()));

  // two-finger pinch (fingers together) still zooms out; wheel still zooms
  await ev(() => window.__TAO_RPG__.zoomTo(30));
  await sleep(1200);
  const d0 = (await cam()).dist;
  await touch('touchStart', [[75, 300], [315, 300]]);
  for (let i = 1; i <= 12; i++) { const g = 240 - (200 * i) / 12; await touch('touchMove', [[195 - g / 2, 300], [195 + g / 2, 300]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(1500);
  const d1 = (await cam()).dist;
  t.ok('pinch together still zooms out', d1 > d0 + 1, `${d0} -> ${d1}`);
  await page.mouse.move(195, 300);
  for (let i = 0; i < 10; i++) await page.mouse.wheel({ deltaY: -200 });
  await sleep(800);
  t.ok('wheel still zooms in', (await cam()).dist < d1 - 1, `${d1} -> ${(await cam()).dist}`);
});
t.done();
