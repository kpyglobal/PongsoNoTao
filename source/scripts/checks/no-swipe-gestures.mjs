// r6-swipe (edge): the iOS edge back / forward swipe must NOT open the 手札 (journal) and must NOT change the camera zoom.
// Edge-start touches (left and right, both directions) are swallowed on the canvas; history back / forward / popstate do nothing to the game;
// opening a panel pushes no history entry. A drag that starts inside still turns the view. The 圖鑑手札 button, pinch and wheel still work.
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('no-swipe-gestures');

await withMobileGame(8964, IPHONE, async ({ page, ev, client }) => {
  const cam = () => ev(() => window.__TAO_RPG__.cam());
  const journalOpen = () => ev(() => document.getElementById('journal-backdrop').classList.contains('open'));
  const touch = (type, pts) => client.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await ev(() => {
    window.__edge = [];
    window.addEventListener('touchstart', (e) => window.__edge.push({ x: Math.round(e.touches[0].clientX), prevented: e.defaultPrevented }), { passive: true });
  });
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
  // the guard really swallowed the edge starts, and left the inner starts alone
  const log = await ev(() => window.__edge);
  const edgeLog = log.filter((l) => l.x < 24 || l.x > 390 - 24), innerLog = log.filter((l) => l.x >= 24 && l.x <= 390 - 24);
  t.ok('edge-start touches (left and right) are preventDefault-ed', edgeLog.length >= 2 && edgeLog.every((l) => l.prevented), JSON.stringify(edgeLog));
  t.ok('inner-start touches are not prevented', innerLog.length >= 2 && innerLog.every((l) => !l.prevented), JSON.stringify(innerLog));

  // browser history back / forward / popstate / pageshow must not touch the game
  await ev(() => { history.pushState({ x: 1 }, ''); history.pushState({ x: 2 }, ''); });
  await ev(() => history.back());
  await sleep(500);
  await ev(() => history.forward());
  await sleep(500);
  await ev(() => {
    window.dispatchEvent(new PopStateEvent('popstate', { state: { taoOverlay: 1 } }));
    window.dispatchEvent(new Event('hashchange'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await sleep(800);
  t.ok('history back/forward/popstate: journal stays closed', !(await journalOpen()));
  const mh = await ev(() => window.__TAO_RPG__.mode());
  t.ok('history back/forward/popstate: mode stays explore', mh === 'explore', String(mh));
  t.ok('history back/forward/popstate: camera distance unchanged', (await cam()).dist === base.dist, `${base.dist} -> ${(await cam()).dist}`);
  const histA = await ev(() => history.length);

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
  const histB = await ev(() => history.length);
  t.ok('opening the journal pushes no history entry', histB === histA, `${histA} -> ${histB}`);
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
