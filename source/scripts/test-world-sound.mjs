// World sound effects and haptics, against the production build.
// Usage (from source/): npm run build && node scripts/test-world-sound.mjs
// SHOTS=/some/folder saves mobile and desktop screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { startStaticServer, launchBrowser, debugUrl } from './lib/harness.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Drive animation frames at a fixed 50 ms step from inside the page.
// performance.now stays real, so world-sound ticks still see elapsed time.
function installFrameClock() {
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const pending = new Map();
  const ids = new Map();
  let manual = false;
  let nid = 0;
  let timer = 0;
  window.requestAnimationFrame = (cb) => {
    const id = ++nid;
    if (manual) pending.set(id, cb);
    else ids.set(id, raf((t) => {
      ids.delete(id);
      if (manual) pending.set(id, cb);
      else cb(t);
    }));
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    pending.delete(id);
    if (ids.has(id)) { caf(ids.get(id)); ids.delete(id); }
  };
  window.__frameClock = {
    start() {
      manual = true;
      if (timer) return;
      timer = window.setInterval(() => {
        const cbs = [...pending.values()];
        pending.clear();
        const t = performance.now();
        for (const cb of cbs) cb(t);
      }, 50);
    },
  };
}
const srv = await startStaticServer({ root: path.resolve(process.env.DIST_DIR || 'dist'), port: Number(process.env.PORT || 9212) });
const fails = [];
const ok = (c, m, extra = '') => {
  if (!c) fails.push(m);
  console.log((c ? 'ok   ' : 'FAIL ') + m + (extra !== '' ? ' ' + JSON.stringify(extra) : ''));
};
const L = {
  sand: { x: -98, z: -40, dx: 0, dz: 1 },
  grass: { x: -89, z: -84, dx: 1, dz: 0 },
  road: { x: -89, z: -90, dx: 1, dz: 0 },
  inland: { x: -26, z: -34 },
  coast: { x: -108, z: -105 },
};
const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
let browser;
const errors = [];

async function open(mobile, unsupported = false, extra = '') {
  const p = await browser.newPage();
  await p.evaluateOnNewDocument(installFrameClock);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.setViewport(mobile ? { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: 1440, height: 900 });
  await p.evaluateOnNewDocument((unsupported) => {
    window.__vib = [];
    if (unsupported) Object.defineProperty(navigator, 'vibrate', { value: undefined, configurable: true });
    else Object.defineProperty(navigator, 'vibrate', { value: (v) => { window.__vib.push(v); return true; }, configurable: true });
    const Native = window.AudioContext;
    window.__audio = { contexts: [], gains: [], silentStarts: 0 };
    class Wrapped extends Native {
      constructor(...args) { super(...args); window.__audio.contexts.push(this); }
      createGain() { const g = super.createGain(); window.__audio.gains.push(g); return g; }
      createBufferSource() {
        const s = super.createBufferSource();
        const start = s.start.bind(s);
        s.start = (...args) => { if (s.buffer && s.buffer.length === 1) window.__audio.silentStarts++; return start(...args); };
        return s;
      }
    }
    if (unsupported) {
      window.AudioContext = undefined;
      window.webkitAudioContext = Wrapped;
    } else window.AudioContext = Wrapped;
  }, unsupported);
  const loaded = [];
  p.on('request', (r) => { if (/worldSound-/.test(r.url())) loaded.push(r.url()); });
  await p.goto(debugUrl(srv.base, extra), { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
  return { p, ev: (f, a) => p.evaluate(f, a), loaded };
}

async function begin(t, mobile) {
  const { p, ev } = t;
  await ev(() => {
    const g = window.__TAO_RPG__; g.clearSave(); g.selectOrigin('yayo', 'm', 'boat');
  });
  await p.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 120000, polling: 200 });
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) g.closeAll(); });
  if (mobile) {
    // a real touch on the page, without activating any control
    await ev(() => {
      const el = document.createElement('div');
      el.id = 'test-unlock';
      el.style.cssText = 'position:fixed;left:0;top:0;width:12px;height:12px;z-index:99999';
      document.body.append(el);
    });
    await p.touchscreen.tap(5, 5);
    await ev(() => document.getElementById('test-unlock')?.remove());
  } else await p.keyboard.press('Shift');
  await p.waitForFunction(() => window.__worldSound?.running, { timeout: 60000, polling: 200 });
  await p.evaluate(() => window.__frameClock.start());
  t.spawn = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine; E.active = new Map(); E.tracked = null;
    g.closeAll();
    return g.playerPos();
  });
}

async function restoreView(t) {
  await clear(t);
  await t.ev((s) => {
    const g = window.__TAO_RPG__;
    g.teleport(s.x, s.z);
    g.resetView();
  }, t.spawn);
  await sleep(1200);
  await clear(t);
}

const state = (t) => t.ev(() => {
  const { output, ...s } = window.__worldSound || {};
  return { ...s, pos: window.__TAO_RPG__.playerPos(), mode: window.__TAO_RPG__.mode() };
});
const clear = (t) => t.ev(() => {
  const g = window.__TAO_RPG__; g.closeAll();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const E = g.questEngine; E.flags.add('has_scooter'); E.flags.add('scooter_ridden');
});
const count = (s) => Object.values(s.footsteps).reduce((a, b) => a + b, 0);

async function place(t, at) {
  await clear(t);
  t.at = at;
  await t.ev((at) => window.__TAO_RPG__.teleport(at.x, at.z), at);
  await sleep(250);
  await clear(t);
}
// Press the movement keys that point along (dx, dz) for the current camera.
// Walk back and forth until the requested distance is covered (software rendering can be very slow).
async function move(t, at, ms, distance = 0) {
  const start = await state(t);
  // Steer every animation frame inside the page. Under parallel load the Node loop
  // can lag, and held keys then drift the walker off the narrow road.
  await t.ev(([spec, ms, distance]) => {
    const held = new Set();
    const setKeys = (want) => {
      for (const k of [...held]) if (!want.includes(k)) {
        window.dispatchEvent(new KeyboardEvent('keyup', { code: k, key: k, bubbles: true }));
        held.delete(k);
      }
      for (const k of want) if (!held.has(k)) {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: k, key: k, bubbles: true }));
        held.add(k);
      }
    };
    let direction = 1;
    let travelled = 0;
    let previous = window.__TAO_RPG__.playerPos();
    let maxHz = 0;
    const deadline = performance.now() + (distance ? Math.max(ms, 20000) : ms);
    window.__worldMove = { done: false, maxHz: 0, travelled: 0 };
    const tick = () => {
      const g = window.__TAO_RPG__;
      if (g.playerMode() === 'scooter') g.v016?.roadFollow?.(false);
      if (g.mode() !== 'explore') g.closeAll();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      let dx = (spec.dx ?? 0) * direction;
      let dz = (spec.dz ?? -1) * direction;
      const pos = g.playerPos();
      const ux = dx, uz = dz;
      const along = (pos.x - spec.x) * ux + (pos.z - spec.z) * uz;
      const tx = spec.x + ux * (along + 0.7 * direction) - pos.x;
      const tz = spec.z + uz * (along + 0.7 * direction) - pos.z;
      const len = Math.hypot(tx, tz) || 1;
      dx = tx / len; dz = tz / len;
      const { yaw } = g.cam();
      const forward = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
      const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
      const keys = [];
      if (forward > 0.38) keys.push('ArrowUp');
      if (forward < -0.38) keys.push('ArrowDown');
      if (right > 0.38) keys.push('ArrowRight');
      if (right < -0.38) keys.push('ArrowLeft');
      setKeys(keys);
      travelled += Math.hypot(pos.x - previous.x, pos.z - previous.z);
      previous = pos;
      maxHz = Math.max(maxHz, window.__worldSound?.engineHz || 0);
      const alongNow = (pos.x - spec.x) * (spec.dx ?? 0) + (pos.z - spec.z) * (spec.dz ?? -1);
      if (alongNow > 10) direction = -1;
      if (alongNow < -4) direction = 1;
      const finished = (distance && travelled >= distance) || performance.now() >= deadline;
      if (finished) {
        setKeys([]);
        window.__worldMove = { done: true, maxHz, travelled };
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [at, ms, distance]);
  const limit = distance ? Math.max(ms, 20000) : ms;
  await t.p.waitForFunction(() => window.__worldMove?.done, { timeout: limit + 30000, polling: 100 });
  const moved = await t.ev(() => window.__worldMove);
  return { start, end: await state(t), maxHz: moved.maxHz, travelled: +moved.travelled.toFixed(2) };
}
async function walk(t, ms = 1800, at = t.at || L.road) {
  const r = await move(t, at, ms, 5);
  await sleep(500);
  return r;
}
async function level(t, ms = 800) {
  return t.ev(async (ms) => {
    const c = window.__audio.contexts[0];
    if (!window.__meters) {
      const make = (node) => { const a = c.createAnalyser(); a.fftSize = 2048; node.connect(a); return a; };
      const world = window.__worldSound.output;
      // measure after the shared sound-effect bus, as the listener hears it
      window.__meters = { world: make(window.__audio.gains[1]), music: make(window.__audio.gains[0]), dry: make(world) };
    }
    const m = window.__meters;
    if (ms === 0) return null;
    const acc = { world: 0, music: 0, dry: 0 };
    const data = new Float32Array(2048);
    let n = 0;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      for (const k of Object.keys(m)) {
        m[k].getFloatTimeDomainData(data);
        let sum = 0; for (const v of data) sum += v * v;
        acc[k] += sum / data.length;
      }
      n++;
      await new Promise((r) => setTimeout(r, 40));
    }
    for (const k of Object.keys(acc)) acc[k] = +Math.sqrt(acc[k] / n).toFixed(5);
    acc.sfxGain = +window.__audio.gains[1].gain.value.toFixed(3);
    acc.musicGain = +window.__audio.gains[0].gain.value.toFixed(3);
    return acc;
  }, ms);
}
async function setSound(t, ch, value) {
  await t.ev(([ch, value]) => {
    const el = document.getElementById('ap-' + ch);
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, [ch, value]);
}

try {
  browser = await launchBrowser();
  let t = await open(true);
  await sleep(1200);
  ok(t.loaded.length === 0, 'title: world sound chunk not loaded');
  ok(await t.ev(() => window.__audio.contexts.length === 0), 'no audio context before the first gesture');
  await begin(t, true);
  ok(t.loaded.length === 1, 'first play: world sound chunk loaded once');
  const unlocked = await t.ev(() => ({ state: window.__audio.contexts[0]?.state, count: window.__audio.contexts.length, silent: window.__audio.silentStarts }));
  ok(unlocked.state === 'running' && unlocked.count === 1 && unlocked.silent > 0, 'touch unlocks the shared audio context with a silent buffer', unlocked);

  // avoid automatic arrival dialogue during the movement checks
  await t.ev(() => { const E = window.__TAO_RPG__.questEngine; E.active = new Map(); E.tracked = null; });
  await clear(t);

  for (const surface of ['sand', 'grass', 'road']) {
    await place(t, L[surface]);
    const r = await walk(t, 1800, L[surface]);
    const diff = Object.fromEntries(Object.keys(r.end.footsteps).map((k) => [k, r.end.footsteps[k] - r.start.footsteps[k]]));
    ok(diff[surface] >= 2, 'walking triggers ' + surface + ' footsteps', { ...diff, travelled: r.travelled, from: [+r.start.pos.x.toFixed(1), +r.start.pos.z.toFixed(1)], to: [+r.end.pos.x.toFixed(1), +r.end.pos.z.toFixed(1)] });
  }
  await sleep(400);
  let a = await state(t);
  await sleep(700);
  let b = await state(t);
  ok(count(a) === count(b), 'standing still: no footsteps');

  await t.ev(() => window.__TAO_RPG__.teleport(-26, -34));
  await sleep(300);
  // coast is sampled on world-sound ticks; under load a short wall wait can read the previous place
  await t.p.waitForFunction(() => window.__worldSound.coast > 40, { timeout: 8000, polling: 100 }).catch(() => {});
  b = await state(t);
  ok(count(a) === count(b), 'teleporting does not trigger footsteps');
  ok(b.coast > 40, 'inland position detected', { coast: +b.coast.toFixed(1), sea: b.sea, wind: b.wind });
  const inland = b;
  await place(t, L.coast);
  await t.p.waitForFunction(() => window.__worldSound.coast < 6, { timeout: 5000 }).catch(() => {});
  await sleep(300);
  b = await state(t);
  ok(b.coast < 6 && b.sea > inland.sea * 3 && inland.wind > 0, 'sea grows louder near the coast', { coast: +b.coast.toFixed(1), sea: b.sea, wind: b.wind, inlandWind: inland.wind });

  await place(t, L.road);
  await t.ev(() => { window.__vib.length = 0; window.__TAO_RPG__.toggleScooter(); });
  await t.p.waitForFunction(() => window.__worldSound.engine, { timeout: 5000 }).catch(() => {});
  a = await state(t);
  ok(a.engine && a.scooterStarts === 1, 'scooter starts', { starts: a.scooterStarts, hz: a.engineHz });
  const riding = await move(t, L.road, 1500, 6);
  const ride = riding.end;
  ok(riding.maxHz > a.engineHz + 3 && count(ride) === count(a), 'scooter pitch follows speed; no walking steps', { idle: a.engineHz, moving: +riding.maxHz.toFixed(1), travelled: riding.travelled, mode: ride.mode, player: ride.pos.mode });
  // the engine pitch only drops once the player has stopped for 2 drawn frames (or 1.5 s); under SwiftShader a
  // 600 ms wall wait can pass before a single frame is drawn, so wait for the drop, bounded at 6 s
  await sleep(600);
  let slow = await state(t);
  const slowT0 = Date.now();
  while (!(slow.engineHz < riding.maxHz) && Date.now() - slowT0 < 6000) { await sleep(150); slow = await state(t); }
  ok(slow.engineHz < riding.maxHz, 'scooter pitch falls when slowing down', { moving: +riding.maxHz.toFixed(1), slowed: +slow.engineHz.toFixed(1), waitedMs: 600 + Date.now() - slowT0 });
  await clear(t);
  if (!(await t.ev(() => window.__TAO_RPG__.playerPos().scooter))) await t.ev(() => window.__TAO_RPG__.setScooter(true));
  await sleep(200);
  await t.ev(() => window.__TAO_RPG__.toggleScooter());
  // the stop sound is counted on the next world-sound tick; under parallel load that 50 ms timer can lag past 400 ms
  await t.p.waitForFunction(() => window.__worldSound.scooterStops >= 1 && !window.__worldSound.engine, { timeout: 6000, polling: 100 }).catch(() => {});
  b = await state(t);
  ok(!b.engine && b.scooterStops >= 1, 'scooter stops', { starts: b.scooterStarts, stops: b.scooterStops });

  const canoe = await t.ev(() => window.__TAO_RPG__.setCanoe(true));
  await clear(t);
  a = await state(t);
  const cr = await walk(t, 800, L.road);
  ok(canoe && count(cr.end) === count(a) && !cr.end.engine, 'canoe: no footsteps and no scooter engine');
  await t.ev(() => window.__TAO_RPG__.setCanoe(false));

  await place(t, L.coast);
  // connect the analysers before settling; a newly connected analyser can read silence at first
  await level(t, 0);
  await sleep(1200);
  const normal = await level(t, 1500);
  ok(normal.dry > 0.0005, 'ambience produces an audio signal', normal);
  ok(normal.world < normal.music || normal.music === 0, 'ambience sits below the music', normal);

  await setSound(t, 'sfx', 25);
  await sleep(500);
  const half = await level(t, 800);
  ok(Math.abs(half.sfxGain - 0.25) < 0.01, 'sound effects follow the volume slider', half);
  await t.ev(() => document.querySelector('#audio-panel .ap-tg[data-ch=sfx]').click());
  await sleep(500);
  a = await state(t);
  const muted = await level(t, 500);
  await place(t, L.grass);
  await walk(t, 800);
  b = await state(t);
  ok(!a.running && muted.sfxGain < 0.001 && count(a) === count(b), 'sound effects off: world sounds stop', muted);
  await t.ev(() => document.querySelector('#audio-panel .ap-tg[data-ch=sfx]').click());
  await t.p.waitForFunction(() => window.__worldSound.running, { timeout: 5000 }).catch(() => {});
  ok((await state(t)).running, 'sound effects on: world sounds resume');
  await t.ev(() => document.querySelector('#audio-panel .ap-tg[data-ch=music]').click());
  await sleep(400);
  ok((await state(t)).running, 'turning music off leaves sound effects on');
  await t.ev(() => document.querySelector('#audio-panel .ap-tg[data-ch=music]').click());

  await place(t, L.road);
  const vib = () => t.ev(() => window.__vib.slice());
  const resetVib = async () => { await sleep(220); await t.ev(() => { window.__vib.length = 0; }); };
  await resetVib();
  await t.ev(() => { const g = window.__TAO_RPG__; g.talkTo(g.npcSys.actors.find((a) => a.def.id).def.id); });
  let v = await vib();
  ok(v.length > 0, 'talk vibrates', v);
  await clear(t);

  await resetVib();
  const gathered = await t.ev(() => {
    const g = window.__TAO_RPG__;
    const n = g.gatherSpots().find((n) => !n.blocked && n.kind !== 'observe');
    return n ? g.gather(n.id) : false;
  });
  v = await vib();
  if (!gathered) {
    await t.ev(() => {
      const E = window.__TAO_RPG__.questEngine;
      const item = Object.keys(window.__TAO_RPG__.items())[0] || 'fish';
      E.onGives({ items: [item] });
    });
  }
  ok((await vib()).length > 0, 'pickup vibrates', { gathered, vibrations: await vib() });

  await resetVib();
  await clear(t);
  await t.ev(() => window.__TAO_RPG__.toggleScooter());
  ok((await vib()).length > 0, 'scooter toggle vibrates', await vib());
  await t.ev(() => window.__TAO_RPG__.setScooter(false));

  await resetVib();
  const quest = await t.ev(() => {
    const g = window.__TAO_RPG__, E = g.questEngine;
    g.closeAll();
    g.startQuest('Q02', 0);
    return g.runQuest('Q02', { fitWhen: true }).done;
  });
  v = await vib();
  ok(v.some((x) => Array.isArray(x)), 'quest completion vibrates', { quest, vibrations: v });

  await restoreView(t);
  await t.ev(() => document.getElementById('btn-bgm').click());
  await sleep(500);
  if (shots) await t.p.screenshot({ path: path.join(shots, 'after-mobile.png') });
  const panel = await t.ev(() => {
    const p = document.getElementById('audio-panel'), r = p.getBoundingClientRect();
    const b = p.querySelector('[data-haptics]');
    return { open: !p.hidden, fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, label: b?.getAttribute('aria-label') };
  });
  ok(panel.open && panel.fits && panel.label === '震動：開', 'mobile settings contain the vibration toggle and fit', panel);
  await t.p.tap('#audio-panel [data-haptics]');
  await sleep(250);
  ok(await t.ev(() => localStorage.getItem('tao-rpg.haptics') === '0'), 'vibration off is saved');

  await resetVib();
  await clear(t);
  await t.ev(() => {
    const g = window.__TAO_RPG__;
    g.toggleScooter(); g.setScooter(false);
    g.questEngine.onGives({ items: [] });
    g.talkTo(g.npcSys.actors.find((a) => a.def.id).def.id);
  });
  ok((await vib()).length === 0, 'vibration off: interactions do not vibrate', await vib());
  await clear(t);
  await t.ev(() => {
    document.querySelector('#audio-panel .ap-x')?.click();
    window.__TAO_RPG__.openJournal();
  });
  await sleep(400);
  await t.ev(() => {
    document.getElementById('nb-settings-btn')?.click();
    document.querySelector('#journal-tabs [data-tab="save"]')?.click();
  });
  await sleep(400);
  await t.ev(() => document.querySelector('.nb-item[data-save="settings"]')?.click());
  await sleep(600);
  const nb = await t.ev(() => {
    const b = document.querySelector('.sound-rows [data-haptics]');
    b?.scrollIntoView({ block: 'center' });
    return b ? { text: b.closest('.hap-row').textContent, pressed: b.getAttribute('aria-pressed') } : null;
  });
  ok(nb && nb.pressed === 'false', 'notebook settings show the same vibration setting', nb);
  await sleep(200);
  if (shots) await t.p.screenshot({ path: path.join(shots, 'after-mobile-notebook.png') });
  if (nb) {
    await t.ev(() => document.querySelector('.sound-rows [data-haptics]').click());
    ok(await t.ev(() => document.querySelector('#audio-panel [data-haptics]').getAttribute('aria-pressed') === 'true'), 'both vibration toggles stay in sync');
  }

  // interruption: a later gesture resumes audio
  await clear(t);
  await t.ev(() => window.__audio.contexts[0].suspend());
  await t.p.keyboard.press('Shift');
  await sleep(500);
  ok(await t.ev(() => window.__audio.contexts[0].state === 'running' && window.__worldSound.running), 'a later gesture resumes interrupted audio');
  console.log('audio buffer bytes', (await state(t)).bufferBytes);
  await t.p.close();

  t = await open(false);
  await begin(t, false);
  await clear(t);
  await place(t, L.road);
  const dr = await walk(t, 1200);
  ok(count(dr.end) > count(dr.start), 'desktop: walking triggers footsteps', { footsteps: dr.end.footsteps, travelled: dr.travelled });
  await restoreView(t);
  await t.ev(() => {
    const b = document.querySelector('#audio-panel [data-haptics]');
    if (b.getAttribute('aria-pressed') === 'false') b.click();
    document.getElementById('btn-bgm').click();
  });
  await sleep(500);
  if (shots) await t.p.screenshot({ path: path.join(shots, 'after-desktop.png') });
  ok(await t.ev(() => {
    const p = document.getElementById('audio-panel'), r = p.getBoundingClientRect();
    return !p.hidden && r.bottom <= innerHeight && !!p.querySelector('[data-haptics]');
  }), 'desktop settings contain the vibration toggle');
  await t.p.close();

  // iOS Safari fallback: prefixed WebAudio and no vibration API
  t = await open(true, true, 'ui=en');
  await begin(t, true);
  await clear(t);
  await place(t, L.grass);
  const ir = await walk(t, 1200);
  ok(count(ir.end) > count(ir.start), 'webkitAudioContext fallback plays world sounds');
  await clear(t);
  const ios = await t.ev(() => {
    try {
      const g = window.__TAO_RPG__;
      g.toggleScooter(); g.toggleScooter();
      g.talkTo(g.npcSys.actors.find((a) => a.def.id).def.id);
      g.closeAll();
      const b = document.querySelector('#audio-panel [data-haptics]');
      b.click(); b.click();
      return { error: null, label: document.querySelector('#audio-panel .hap-row').textContent };
    } catch (e) { return { error: String(e) }; }
  });
  ok(!ios.error, 'no vibration API: interactions and settings still work', ios);
  await t.ev(()=>document.getElementById('btn-bgm').click());
  await sleep(300);
  const english = await t.ev(() => document.querySelector('#audio-panel .hap-row').textContent);
  ok(/Vibration/.test(english), 'vibration setting is translated into English', english);
  ok(errors.length === 0, 'no page errors', errors);
  await t.p.close();
} catch (e) {
  console.error(e);
  fails.push(String(e));
} finally {
  if (browser) await browser.close().catch(() => {});
  srv.server.closeAllConnections?.();
  await srv.close();
}
console.log(fails.length ? 'test-world-sound: ' + fails.length + ' FAILED' : 'test-world-sound: OK');
process.exitCode = fails.length ? 1 : 0;
