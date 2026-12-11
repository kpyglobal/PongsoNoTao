// r6-toast2 zoom: the farthest camera zoom-out is 69 (1.5 x the old 46). Wheel and two-finger pinch still clamp to [16, 69],
// the same limit applies on foot and on the scooter, and the fog / NPC-stream radius grow with it (no empty edges).
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('camera-zoom-max');
const MIN = 16, MAX = 69;

await withMobileGame(8963, IPHONE, async ({ page, ev }) => {
  const dist = () => ev(() => window.__TAO_RPG__.cam().dist);
  const lim = await ev(() => window.__TAO_RPG__.camLimits());
  t.ok('limits are min 16 / max 69', lim.min === MIN && lim.max === MAX, JSON.stringify(lim));
  t.ok('max is 1.5x the old 46', Math.abs(lim.max / 46 - 1.5) < 1e-9);

  let pid = 100;
  const pinch = async (fromGap, toGap) => {
    pid += 2;
    await ev(([a, b, p]) => {
      const cv = document.querySelector('canvas');
      const fire = (type, id, x) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: 300, button: 0, bubbles: true, isPrimary: id === p }));
      fire('pointerdown', p, 195 - a / 2); fire('pointerdown', p + 1, 195 + a / 2);
      const n = 12;
      for (let i = 1; i <= n; i++) { const g = a + (b - a) * i / n; fire('pointermove', p, 195 - g / 2); fire('pointermove', p + 1, 195 + g / 2); }
      fire('pointerup', p, 195 - b / 2); fire('pointerup', p + 1, 195 + b / 2);
    }, [fromGap, toGap, pid]);
    // the pinch is consumed once per rendered frame; under load (headless, shared machine) frames can be slow.
    // Poll until the distance has left its start value and then stayed unchanged for several reads (or 10 s).
    const start = await dist();
    let last = start, stable = 0;
    for (let i = 0; i < 100 && stable < 4; i++) {
      await sleep(100);
      const d = await dist();
      if (d !== start && d === last) stable++; else stable = 0;
      last = d;
    }
  };
  const wheel = async (dy) => {
    await page.mouse.move(195, 300);
    for (let i = 0; i < 40; i++) await page.mouse.wheel({ deltaY: dy });
    await sleep(250);
  };

  for (const riding of [false, true]) {
    const tag = riding ? 'scooter' : 'foot';
    await ev((r) => { const g = window.__TAO_RPG__; g.questEngine.flags.add('has_scooter'); g.setScooter(r); g.zoomTo(25); }, riding);
    await sleep(300);
    await wheel(300); // zoom out hard
    t.ok(`${tag}: wheel out clamps to 69`, (await dist()) === MAX, String(await dist()));
    await wheel(-300);
    t.ok(`${tag}: wheel in clamps to 16`, (await dist()) === MIN, String(await dist()));
    await ev(() => window.__TAO_RPG__.zoomTo(40));
    await sleep(400);
    await pinch(300, 20); // fingers together = zoom out
    t.ok(`${tag}: pinch out clamps to 69`, (await dist()) === MAX, String(await dist()));
    await ev(() => window.__TAO_RPG__.zoomTo(40));
    await sleep(400);
    await pinch(40, 330); // fingers apart = zoom in
    t.ok(`${tag}: pinch in clamps to 16`, (await dist()) === MIN, String(await dist()));
    await ev(() => window.__TAO_RPG__.zoomTo(1000));
    t.ok(`${tag}: zoomTo(1000) clamps to 69`, (await dist()) === MAX);
    // fog covers the wider view: the camera eases to the new distance, fog far must stay beyond it
    await sleep(1500);
    const f = await ev(() => { const g = window.__TAO_RPG__; return { cur: g.camCur?.dist ?? g.cam().dist, far: g.scene?.fog?.far ?? null }; });
    t.ok(`${tag}: fog far is beyond the max camera distance`, f.far === null || f.far > MAX * 2, JSON.stringify(f));
  }
  await ev(() => window.__TAO_RPG__.setScooter(false));
});
t.done();
