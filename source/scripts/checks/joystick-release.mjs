// Regression check: the iPhone virtual stick must always let go (long press / cancelled touch / app switch must not leave
// the character walking). Run `npm run build` first, then `node scripts/checks/joystick-release.mjs`.
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('joystick-release');

await withMobileGame(4291, IPHONE, async ({ page, ev, client }) => {
  const mv = () => ev(() => window.__TAO_RPG__.moveVec());
  const padPoint = async () =>
    ev(() => {
      const r = document.getElementById('vpad').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2 + 30), y: Math.round(r.top + r.height / 2), vis: getComputedStyle(document.getElementById('vpad')).display };
    });
  const touch = (type, pts) => client.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  // The guard runs once per drawn frame. Under SwiftShader a frame can take longer than 600 ms, so wait for
  // drawn frames (and up to 8 s) instead of a fixed wall-clock window. The assertion itself is unchanged.
  const frames = () => ev(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const tick = () => { n++; if (n >= 3 || performance.now() - t0 > 4000) res(n); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); }));
  const zero = async (label) => {
    let m = await mv();
    const t0 = Date.now();
    for (let i = 0; i < 40 && (m.active || m.x !== 0 || m.z !== 0) && Date.now() - t0 < 8000; i++) { await frames(); m = await mv(); }
    t.ok(label, !m.active && m.x === 0 && m.z === 0, JSON.stringify(m));
  };
  // record the real pointer id of the touch (needed for lostpointercapture)
  await ev(() => {
    window.__lastPid = null;
    window.addEventListener('pointerdown', (e) => { window.__lastPid = e.pointerId; }, true);
  });

  const p = await padPoint();
  t.ok('pad visible on the phone', p.vis === 'block', p.vis);

  const hold = async () => {
    await touch('touchStart', [{ x: p.x, y: p.y, id: 1 }]);
    await sleep(120);
    const m = await mv();
    t.ok('stick engaged while held', m.active && Math.abs(m.x) > 0.1, JSON.stringify(m));
  };

  // (a) cancelled touch (iOS gesture steals the touch)
  await hold();
  await touch('touchCancel', []);
  await zero('(a) touchcancel releases the stick');
  // (a2) synthetic pointercancel on the pad
  await hold();
  await ev(() => document.getElementById('vpad').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__lastPid, bubbles: true })));
  await zero('(a2) pointercancel releases the stick');
  await touch('touchEnd', []);
  await sleep(100);

  // (b) long press 700ms: contextmenu + selectstart are default-prevented, no selection, pad still releases
  await hold();
  await sleep(700);
  const lp = await ev(() => {
    const pad = document.getElementById('vpad');
    const fire = (type) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      pad.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const cs = getComputedStyle(pad);
    return {
      contextmenu: fire('contextmenu'),
      selectstart: fire('selectstart'),
      bodyCtx: (() => { const e = new Event('contextmenu', { bubbles: true, cancelable: true }); document.getElementById('hud').dispatchEvent(e); return e.defaultPrevented; })(),
      sel: window.getSelection().toString(),
      userSelect: cs.userSelect,
      webkitUserSelect: cs.webkitUserSelect,
      callout: cs.webkitTouchCallout,
    };
  });
  t.ok('(b) contextmenu default-prevented', lp.contextmenu && lp.bodyCtx, JSON.stringify(lp));
  t.ok('(b) selectstart default-prevented', lp.selectstart);
  t.ok('(b) no text selection', lp.sel === '');
  t.ok('(b) pad user-select none', lp.userSelect === 'none' && (lp.webkitUserSelect ?? 'none') === 'none');
  const stillHeld = await mv();
  t.ok('(b) still held after the long press', stillHeld.active);
  await touch('touchEnd', []);
  await zero('(b) pointerup after the long press releases');

  // (c) window blur while held
  await hold();
  await ev(() => window.dispatchEvent(new Event('blur')));
  await zero('(c) window blur releases');
  await touch('touchEnd', []);
  await sleep(100);

  // (d) page hidden
  await hold();
  await ev(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await zero('(d) visibilitychange hidden releases');
  await ev(() => { delete document.visibilityState; });
  await touch('touchEnd', []);
  await sleep(100);

  // (e) lost pointer capture
  await hold();
  await ev(() => document.getElementById('vpad').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: window.__lastPid, bubbles: false })));
  await zero('(e) lostpointercapture releases');
  await touch('touchEnd', []);
  await sleep(100);

  // (f) safety net: movement claims to be held but nothing touches the pad
  await ev(() => window.__TAO_RPG__.forcePad(1, 0, true));
  await zero('(f) per-frame guard clears a ghost stick');
  const knob = await ev(() => {
    const pad = document.getElementById('vpad').getBoundingClientRect();
    const k = document.getElementById('vpad-knob').getBoundingClientRect();
    return { dx: (k.left + k.width / 2) - (pad.left + pad.width / 2), dy: (k.top + k.height / 2) - (pad.top + pad.height / 2) };
  });
  t.ok('(f) knob back at centre', Math.abs(knob.dx) <= 1 && Math.abs(knob.dy) <= 1, JSON.stringify(knob));

  // (g) lost touchend: finger lifted but only the window ever heard about it (touch ghost) -> guard
  await hold();
  await ev(() => { window.__fakeLive = true; });
  await touch('touchEnd', []);
  await zero('(g) plain touchend releases');

  // (h) a second finger lifting elsewhere must not release the stick
  await hold();
  const other = await ev(() => ({ x: Math.round(window.innerWidth * 0.6), y: Math.round(window.innerHeight * 0.3) }));
  await touch('touchStart', [{ x: p.x, y: p.y, id: 1 }, { x: other.x, y: other.y, id: 2 }]);
  await sleep(80);
  // CDP touchEnd lists the touch points that END: lift only finger 2
  await touch('touchEnd', [{ x: other.x, y: other.y, id: 2 }]);
  await sleep(150);
  const m2 = await mv();
  t.ok('(h) other finger lifting keeps the stick held', m2.active, JSON.stringify(m2));
  await touch('touchEnd', [{ x: p.x, y: p.y, id: 1 }]);
  await zero('(h) last finger lifting releases');
});
t.done();
setTimeout(() => process.exit(process.exitCode ?? 0), 500);
