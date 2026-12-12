// r6-vf: viewfinder controls. No on-screen arrow buttons anywhere; the look range and the zoom range are wide;
// desktop: moving the mouse steers the view (edge = range limit), the wheel zooms, a left click takes the photo;
// phone (390x844 touch): one finger drags, two fingers pinch, the gyro (deviceorientation) moves the view relative to
// the pose at open, iOS-style permission is requested once from the open path, a gyro toggle remembers its choice,
// and a denied permission falls back silently to drag. Run `npm run build` first. PASS / FAIL lines, no baseline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('viewfinder-controls');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ---- static: the old arrow-button code, css and strings are gone; the new ranges are wide
const VF = JSON.parse(read('src/ui/viewfinder/spots.json'));
const overlay = read('src/ui/viewfinder/overlay.ts');
const css = read('src/styles/viewfinder.css');
const en = read('src/ui/strings-en.ts');
t.ok('no vf-pad in overlay.ts', !/vf-pad|padHeld|padVec/.test(overlay));
t.ok('no vf-pad in viewfinder.css', !/vf-pad/.test(css));
t.ok('no move-button strings left in strings-en.ts', !/往上移|往左移|往下移|往右移/.test(en));
t.ok('look range is wider than the old +-1 on both axes', VF.range.yaw >= 2 && VF.range.pitch >= 2, JSON.stringify(VF.range));
t.ok('zoom range allows zooming in', VF.zoom.min === 1 && VF.zoom.max >= 2.5, JSON.stringify(VF.zoom));

const OPEN = (spot) => window.__TAO_RPG__.viewfinder.open(spot);
const ST = () => window.__TAO_RPG__.viewfinder.state();
const until = (page, fn, ...a) => page.waitForFunction(fn, { timeout: 8000, polling: 80 }, ...a).then(() => true, () => false);
const buttons = () => [...document.querySelectorAll('#viewfinder button')].filter((b) => !b.hidden && getComputedStyle(b).display !== 'none').map((b) => b.className);

// ---- desktop: mouse steers, wheel zooms, click shoots
await withMobileGame(8971, DESKTOP, async ({ page }) => {
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(300);
  const s0 = await page.evaluate(ST);
  t.ok('desktop: pointer mode is mouse', s0.pointer === 'mouse');
  t.ok('desktop: only close + shutter buttons are visible', (await page.evaluate(buttons)).sort().join() === 'vf-close,vf-shutter', (await page.evaluate(buttons)).join());
  t.ok('desktop: gyro toggle not shown', !s0.gyro.available);
  const r = await page.evaluate(() => {
    const b = document.querySelector('.vf-window').getBoundingClientRect();
    return { l: b.left, t: b.top, w: b.width, h: b.height };
  });
  // 1px inside the window so the cursor is really over it at the edges
  const at = (nx, ny) => [r.l + 1 + (r.w - 2) * ((nx + 1) / 2), r.t + 1 + (r.h - 2) * ((ny + 1) / 2)];
  const settle = (tx, ty) => until(page, (x, y) => { const o = window.__TAO_RPG__.viewfinder.state().offset; return Math.abs(o[0] - x) < 0.04 && Math.abs(o[1] - y) < 0.04; }, tx, ty);
  const R = s0.range;
  await page.mouse.move(...at(1, 0));
  await settle(R.x * 0.997, 0);
  let s = await page.evaluate(ST);
  t.ok('desktop: right edge reaches +range.x', s.offset[0] >= R.x - 0.05 && s.offset[0] <= R.x + 1e-6, String(s.offset[0]));
  await page.mouse.move(...at(-1, 0));
  await settle(-R.x * 0.997, 0);
  s = await page.evaluate(ST);
  t.ok('desktop: left edge reaches -range.x', s.offset[0] <= -R.x + 0.05 && s.offset[0] >= -R.x - 1e-6, String(s.offset[0]));
  await page.mouse.move(...at(0, -1));
  await settle(0, -R.y * 0.997);
  s = await page.evaluate(ST);
  t.ok('desktop: top edge reaches -range.y (look up)', s.offset[1] <= -R.y + 0.05 && s.offset[1] >= -R.y - 1e-6, String(s.offset[1]));
  await page.mouse.move(...at(0, 1));
  await settle(0, R.y * 0.997);
  s = await page.evaluate(ST);
  t.ok('desktop: bottom edge reaches +range.y (look down)', s.offset[1] >= R.y - 0.05 && s.offset[1] <= R.y + 1e-6, String(s.offset[1]));
  // easing: right after a big cursor jump the view has not arrived yet
  await page.mouse.move(...at(0, 0));
  await settle(0, 0);
  await page.mouse.move(...at(0.8, 0));
  const early = (await page.evaluate(ST)).offset[0];
  await settle(0.8 * R.x, 0);
  const late = (await page.evaluate(ST)).offset[0];
  t.ok('desktop: the view eases toward the cursor', early < late - 0.2 && Math.abs(late - 0.8 * R.x) < 0.08, `${early.toFixed(2)} -> ${late.toFixed(2)}`);
  // wheel zoom
  await page.mouse.move(...at(0, 0));
  await page.mouse.wheel({ deltaY: -400 });
  await sleep(150);
  const z1 = (await page.evaluate(ST)).zoom;
  t.ok('desktop: wheel up zooms in', z1 > 1.3, String(z1));
  for (let i = 0; i < 12; i++) await page.mouse.wheel({ deltaY: -600 });
  await sleep(150);
  const zMax = (await page.evaluate(ST)).zoom;
  t.ok('desktop: zoom stops at the max', Math.abs(zMax - VF.zoom.max) < 1e-6, String(zMax));
  for (let i = 0; i < 14; i++) await page.mouse.wheel({ deltaY: 600 });
  await sleep(150);
  const zMin = (await page.evaluate(ST)).zoom;
  t.ok('desktop: wheel down zooms back out to the widest view and stops', zMin === VF.zoom.min, String(zMin));
  await page.keyboard.press('+');
  t.ok('desktop: the + key zooms in (keyboard fallback)', (await page.evaluate(ST)).zoom > 1.1);
  await page.keyboard.press('-');
  // arrow keys still work as an accessible fallback
  const k0 = (await page.evaluate(ST)).offset[0];
  await page.mouse.move(...at(0, 0));
  await sleep(500);
  await page.keyboard.down('ArrowRight');
  await sleep(300);
  await page.keyboard.up('ArrowRight');
  t.ok('desktop: arrow keys still move the view (keyboard fallback)', (await page.evaluate(ST)).offset[0] > k0 - 1 && (await page.evaluate(ST)).offset[0] > 0.1);
  // a left click takes the photo (and closes the viewfinder)
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setZoom(2));
  const [cx, cy] = at(0, 0);
  await page.mouse.click(cx, cy);
  const closed = await until(page, () => !window.__TAO_RPG__.viewfinder.isOpen());
  const shots = await page.evaluate(() => window.__TAO_RPG__.viewfinder.shots());
  t.ok('desktop: left click took the photo and closed', closed && !!shots.ps_p01, JSON.stringify(shots.ps_p01 ?? null));
  t.ok('desktop: the shot remembers the zoom', shots.ps_p01 && shots.ps_p01.z === 2, String(shots.ps_p01?.z));
  // right click / mouse drag must not shoot
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(300);
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy + 10);
  await page.mouse.up();
  t.ok('desktop: right click and click-drag do not shoot', await page.evaluate(() => window.__TAO_RPG__.viewfinder.isOpen()));
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  // the shutter button still works
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(300);
  await page.click('.vf-shutter');
  t.ok('desktop: the shutter button takes the photo', await until(page, () => !window.__TAO_RPG__.viewfinder.isOpen()));
});

// ---- phone: touch drag, pinch, gyro, toggle, permission
await withMobileGame(8972, IPHONE, async ({ page, client }) => {
  // iOS-like permission API that records its calls (the real one only exists on iOS Safari)
  await page.evaluate(() => {
    window.__perm = 0;
    window.DeviceOrientationEvent.requestPermission = () => {
      window.__perm++;
      return Promise.resolve('granted');
    };
  });
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(500);
  const s0 = await page.evaluate(ST);
  t.ok('phone: pointer mode is touch', s0.pointer === 'touch');
  t.ok('phone: no arrow buttons; only close, shutter and gyro toggle', (await page.evaluate(buttons)).map((c) => c.split(' ')[0]).sort().join() === 'vf-close,vf-gyro,vf-shutter', (await page.evaluate(buttons)).join());
  t.ok('phone: permission asked once from the open path', (await page.evaluate(() => window.__perm)) === 1);
  t.ok('phone: gyro is on by default after permission', s0.gyro.available && s0.gyro.on);
  t.ok('phone: gyro toggle has an aria label and no text', await page.evaluate(() => { const b = document.querySelector('.vf-gyro'); return !!b.getAttribute('aria-label') && b.textContent.trim() === ''; }));

  // drag with one finger (CDP touch)
  const win = await page.evaluate(() => { const b = document.querySelector('.vf-window').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width }; });
  const touch = (type, pts) => client.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
  await touch('touchStart', [[win.x, win.y]]);
  for (let i = 1; i <= 10; i++) await touch('touchMove', [[win.x - i * 12, win.y]]);
  await touch('touchEnd', []);
  await sleep(150);
  const d = (await page.evaluate(ST)).offset[0];
  t.ok('phone: dragging the finger left moves the view right (the painting follows the finger)', d > 0.2, d.toFixed(2));
  t.ok('phone: a touch drag never takes a photo', await page.evaluate(() => window.__TAO_RPG__.viewfinder.isOpen()));

  // pinch: two fingers spreading
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setZoom(1)); // r6-vf4c: spots open at their own start zoom
  const z0 = (await page.evaluate(ST)).zoom;
  await touch('touchStart', [[win.x - 30, win.y], [win.x + 30, win.y]]);
  for (let i = 1; i <= 10; i++) await touch('touchMove', [[win.x - 30 - i * 8, win.y], [win.x + 30 + i * 8, win.y]]);
  const zIn = (await page.evaluate(ST)).zoom;
  for (let i = 1; i <= 10; i++) await touch('touchMove', [[win.x - 110 + i * 8, win.y], [win.x + 110 - i * 8, win.y]]);
  await touch('touchEnd', []);
  const zOut = (await page.evaluate(ST)).zoom;
  t.ok('phone: pinch out zooms in', zIn > z0 * 1.8, `${z0} -> ${zIn}`);
  t.ok('phone: pinch in zooms back out', zOut < zIn * 0.7 && zOut >= VF.zoom.min, `${zIn} -> ${zOut}`);
  await touch('touchStart', [[win.x - 5, win.y], [win.x + 5, win.y]]);
  for (let i = 1; i <= 40; i++) await touch('touchMove', [[win.x - 5 - i * 6, win.y], [win.x + 5 + i * 6, win.y]]);
  await touch('touchEnd', []);
  t.ok('phone: pinch zoom is capped at the max', (await page.evaluate(ST)).zoom <= VF.zoom.max + 1e-9 && (await page.evaluate(ST)).zoom >= VF.zoom.max - 0.01);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setZoom(1));

  // gyro: relative to the pose at open; tilt / pan moves the view; drag keeps working on top
  const ori = (a, b, g) => page.evaluate((a, b, g) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: a, beta: b, gamma: g, absolute: false })), a, b, g);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
  await ori(100, 70, 0); // the pose at open: re-centre
  for (let i = 0; i < 20; i++) { await ori(100, 70, 0); await sleep(16); }
  const g0 = (await page.evaluate(ST)).offset;
  t.ok('phone: the first reading re-centres (no jump)', Math.abs(g0[0]) < 0.05 && Math.abs(g0[1]) < 0.05, JSON.stringify(g0));
  for (let i = 0; i < 25; i++) { await ori(85, 70, 0); await sleep(16); } // turned 15deg to the right
  const g1 = (await page.evaluate(ST)).offset;
  t.ok('phone: panning the phone right moves the view right', g1[0] > 0.7 && Math.abs(g1[1]) < 0.1, JSON.stringify(g1));
  for (let i = 0; i < 25; i++) { await ori(85, 85, 0); await sleep(16); } // tipped 15deg up
  const g2 = (await page.evaluate(ST)).offset;
  t.ok('phone: tilting the phone up moves the view up', g2[1] < -0.7, JSON.stringify(g2));
  for (let i = 0; i < 40; i++) { await ori(40, 70, 0); await sleep(16); } // far past the limit
  const g3 = (await page.evaluate(ST)).offset;
  t.ok('phone: a big turn stops at the look range', g3[0] <= s0.range.x + 1e-6 && g3[0] > s0.range.x - 0.05, JSON.stringify(g3));
  // touch drag still works together with the gyro
  await touch('touchStart', [[win.x, win.y]]);
  for (let i = 1; i <= 10; i++) await touch('touchMove', [[win.x + i * 10, win.y]]);
  await touch('touchEnd', []);
  t.ok('phone: touch drag works together with the gyro', (await page.evaluate(ST)).offset[0] < g3[0] - 0.1);

  // toggle off: tilt no longer moves; the pref is remembered
  await page.click('.vf-gyro');
  const before = (await page.evaluate(ST)).offset;
  for (let i = 0; i < 20; i++) { await ori(100, 70, 0); await sleep(16); }
  const after = (await page.evaluate(ST)).offset;
  t.ok('phone: toggle off keeps the view and ignores tilt', Math.abs(after[0] - before[0]) < 0.02 && !(await page.evaluate(ST)).gyro.on, `${before} / ${after}`);
  t.ok('phone: the choice is saved in localStorage', (await page.evaluate(() => localStorage.getItem('tao-vf-gyro'))) === 'off');
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  // reopen: still off, toggle shown so it can be turned back on
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(400);
  let s1 = await page.evaluate(ST);
  t.ok('phone: reopened with the gyro still off, toggle available', !s1.gyro.on && s1.gyro.available);
  await page.click('.vf-gyro');
  await sleep(100);
  s1 = await page.evaluate(ST);
  t.ok('phone: toggle back on works', s1.gyro.on && (await page.evaluate(() => localStorage.getItem('tao-vf-gyro'))) === 'on');
  t.ok('phone: permission was not asked again', (await page.evaluate(() => window.__perm)) === 1);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

  // portrait layout: window + status + shutter fit the screen, nothing overlaps the shutter
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(400);
  const lay = await page.evaluate(() => {
    const q = (s) => document.querySelector(s).getBoundingClientRect();
    const w = q('.vf-window'), sh = q('.vf-shutter'), st = q('.vf-status');
    return { winBottom: w.bottom, shTop: sh.top, shBottom: sh.bottom, vh: innerHeight, stBottom: st.bottom, shLeft: sh.left, shRight: sh.right, vw: innerWidth };
  });
  t.ok('phone: shutter is on screen and below the window', lay.shTop >= lay.winBottom - 1 && lay.shBottom <= lay.vh + 0.5 && lay.shLeft >= 0 && lay.shRight <= lay.vw, JSON.stringify(lay));
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
});

// ---- phone, permission denied (iOS: the player says no): silent fallback to drag, no toggle
await withMobileGame(8973, IPHONE, async ({ page, client }) => {
  await page.evaluate(() => {
    window.DeviceOrientationEvent.requestPermission = () => Promise.resolve('denied');
    localStorage.removeItem('tao-vf-gyro');
  });
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(500);
  const s = await page.evaluate(ST);
  t.ok('denied: no gyro, no toggle, no error toast', !s.gyro.on && !s.gyro.available && (await page.evaluate(buttons)).sort().join() === 'vf-close,vf-shutter');
  const win = await page.evaluate(() => { const b = document.querySelector('.vf-window').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: win.x, y: win.y, id: 0 }] });
  for (let i = 1; i <= 8; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: win.x - i * 14, y: win.y, id: 0 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(150);
  t.ok('denied: touch drag still moves the view', (await page.evaluate(ST)).offset[0] > 0.2);
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 10, beta: 50, gamma: 20 })));
  t.ok('denied: tilt events are ignored', (await page.evaluate(ST)).gyro.live === false);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
});

t.done();
