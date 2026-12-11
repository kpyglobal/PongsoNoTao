/**
 * S5 6.1 / 6.3: the viewfinder overlay (DOM + Canvas 2D). The game keeps its 3D scene paused underneath.
 * The player slides the painted layers until they line up with the reference composition:
 *  - phone: drag a finger, pinch to zoom, tilt / pan the phone (gyro, on by default, falls back to drag);
 *  - desktop: move the mouse (the cursor position eases the view), wheel zooms, a click takes the photo;
 *  - keys (arrows / WASD, + / -) stay as an accessible fallback. No on-screen arrow buttons.
 * A dashed guide shows the aligned composition (marker + rule of thirds). When aligned the four corners turn gold AND
 * change shape (longer, solid frame, a tick badge); a short vibration is added where the device has one.
 * No time limit, no score: the shutter always works.
 */
import '../../styles/viewfinder.css';
import {
  RANGE,
  VF,
  alignDist,
  clampOffset,
  clampZoom,
  frameRegion,
  isAligned,
  layerShift,
  resolveMode,
  spotDef,
  startOffset,
  targetOffset,
  type LayerName,
  type VfMode,
  type VfShot,
} from './data';
import { drawScene, loadLayerSet, prescale, type LayerSet } from './render';
import { BubbleField } from './bubbles';
import { askGyroPermission, gyroPermission, gyroSupported, trackGyro, type GyroTracker } from './gyro';
import { readGyroPref, writeGyroPref } from './pref';

export interface VfOpenOpts {
  spot: string;
  mode?: VfMode;
  /** the spot's display name */
  name: string;
  /** shutter pressed: crop params of this shot (the overlay closes itself right after) */
  onShot: (shot: VfShot) => void;
  /** closed (shutter, close button, Esc): always called once */
  onClose: () => void;
}

export interface VfState {
  spot: string;
  mode: VfMode;
  offset: [number, number];
  start: [number, number];
  aligned: boolean;
  loaded: boolean;
  layers: LayerName[];
  missing: LayerName[];
  kind: 'parallax' | 'single';
  win: { w: number; h: number };
  frame: { x: number; y: number; w: number; h: number };
  scale: number;
  zoom: number;
  /** look range limits and zoom limits in force */
  range: { x: number; y: number };
  zoomRange: { min: number; max: number };
  /** the dashed alignment guide: marker centre in window px, shown / clamped to the window edge, plus the thirds */
  guide: { marker: boolean; edge: boolean; x: number; y: number; thirds: boolean };
  /** how the view is steered: touch or mouse, and the gyro */
  pointer: 'touch' | 'mouse';
  gyro: { available: boolean; on: boolean; live: boolean };
  /** bubbles in the underwater overlay (0 for parallax views) */
  bubbles: number;
}

export interface VfHandle {
  el: HTMLElement;
  close: () => void;
  shutter: () => void;
  setOffset: (o: [number, number]) => void;
  setZoom: (z: number) => void;
  state: () => VfState;
  ready: Promise<void>;
}

const SPEED = 1.4; // offset units per second while a key is held
const FINE = 0.25;
const MOUSE_TAU = 0.1; // seconds: how fast the view follows the cursor
const GUIDE_PAD = 16; // px kept between a clamped marker and the window edge
const ZOOM_STEP = 1.18; // one + / - key press

const coarsePointer = (): boolean => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  } catch {
    return false;
  }
};
const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const GYRO_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><rect x="8" y="3.5" width="8" height="14" rx="1.8" transform="rotate(-18 12 10.5)" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 20.5c3.4 1.6 10.6 1.6 14 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

export function openViewfinder(opts: VfOpenOpts): VfHandle {
  const def = spotDef(opts.spot);
  const mode = resolveMode(opts.spot, opts.mode);
  const kind = def?.kind ?? 'parallax';
  const start = startOffset(opts.spot);
  const touchDevice = coarsePointer();
  /** the player's own offset (drag / keys / mouse); the gyro look is added on top */
  let ob: [number, number] = kind === 'single' ? [0, 0] : [...start];
  let gy: [number, number] = [0, 0];
  let o: [number, number] = [ob[0], ob[1]];
  /** mouse mode: the view eases toward this goal */
  let mouseGoal: [number, number] | null = null;
  let z = 1;
  const combine = (): void => {
    o = clampOffset([ob[0] + gy[0], ob[1] + gy[1]]);
  };
  let aligned = isAligned(opts.spot, o);
  let set: LayerSet | null = null;
  let closed = false;
  let dirty = true;
  const prevFocus = document.activeElement as HTMLElement | null;

  // ---- DOM
  const root = el('div', 'vf-root');
  root.id = 'viewfinder';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '取景器');
  root.dataset.spot = opts.spot;
  root.dataset.mode = mode;
  root.dataset.kind = kind;
  root.dataset.pointer = touchDevice ? 'touch' : 'mouse';

  const top = el('div', 'vf-top');
  const title = el('div', 'vf-title');
  title.append(el('span', 'vf-title-k', '取景器'), el('span', 'vf-title-sep', '｜'), el('span', 'vf-title-name', opts.name));
  const closeBtn = el('button', 'vf-close', '✕');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '關閉取景器');
  const gyroBtn = el('button', 'vf-gyro');
  gyroBtn.type = 'button';
  gyroBtn.hidden = true;
  gyroBtn.setAttribute('aria-label', '傾斜手機看四周');
  gyroBtn.setAttribute('aria-pressed', 'false');
  gyroBtn.innerHTML = GYRO_ICON;
  const topBtns = el('div', 'vf-top-btns');
  topBtns.append(gyroBtn, closeBtn);
  top.append(title, topBtns);

  const stage = el('div', 'vf-stage');
  const win = el('div', 'vf-window');
  const canvas = el('canvas', 'vf-canvas');
  const frame = el('div', 'vf-frame');
  for (const c of ['tl', 'tr', 'bl', 'br']) {
    const k = el('i', `vf-corner vf-c-${c}`);
    frame.append(k);
  }
  const badge = el('span', 'vf-badge', '✓');
  frame.append(badge);
  // the dashed guide: rule-of-thirds lines inside the photo frame + a marker for the aligned composition
  const thirds = el('div', 'vf-thirds');
  thirds.setAttribute('aria-hidden', 'true');
  for (const c of ['v1', 'v2', 'h1', 'h2']) thirds.append(el('i', `vf-third vf-t-${c}`));
  frame.append(thirds);
  const marker = el('div', 'vf-marker');
  marker.setAttribute('aria-hidden', 'true');
  marker.hidden = kind === 'single';
  const flash = el('div', 'vf-flash');
  win.append(canvas, frame, marker, flash);
  stage.append(win);

  const status = el('div', 'vf-status');
  status.setAttribute('aria-live', 'polite');

  const bar = el('div', 'vf-bar');
  const shutterBtn = el('button', 'vf-shutter');
  shutterBtn.type = 'button';
  shutterBtn.setAttribute('aria-label', '快門');
  shutterBtn.append(el('span', 'vf-shutter-ring'));
  bar.append(status, shutterBtn);
  root.append(top, stage, bar);
  document.body.append(root);

  // ---- layout
  const geo = { s: 1, winW: 0, winH: 0, frameX: 0, frameY: 0, frameW: 0, frameH: 0, dpr: 1 };
  function layout(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const portrait = vh > vw;
    const topH = 52;
    const barH = portrait ? 150 : 110;
    const availH = Math.max(160, vh - topH - barH - 12);
    const availW = vw * 0.96;
    const fr = frameRegion();
    const sFit = availW / VF.layer.w;
    let s = sFit;
    if (VF.layer.h * sFit < 380) s = Math.max(sFit, Math.min(availH / VF.layer.h, (availW * 0.8) / fr.w));
    s = Math.min(s, (0.9 * availH) / fr.h);
    geo.s = s;
    geo.winW = Math.round(Math.min(availW, VF.layer.w * s));
    geo.winH = Math.round(Math.min(availH, VF.layer.h * s));
    geo.frameW = fr.w * s;
    geo.frameH = fr.h * s;
    geo.frameX = (geo.winW - geo.frameW) / 2;
    geo.frameY = (geo.winH - geo.frameH) / 2;
    geo.dpr = Math.min(2, window.devicePixelRatio || 1);
    win.style.width = `${geo.winW}px`;
    win.style.height = `${geo.winH}px`;
    canvas.width = Math.round(geo.winW * geo.dpr);
    canvas.height = Math.round(geo.winH * geo.dpr);
    frame.style.left = `${geo.frameX}px`;
    frame.style.top = `${geo.frameY}px`;
    frame.style.width = `${geo.frameW}px`;
    frame.style.height = `${geo.frameH}px`;
    dirty = true;
  }
  layout();

  let drawSet: LayerSet | null = null;
  let scaledFor = '';
  /** (re)build the on-screen-size copies of the layers when the window size changed */
  function rescale(): void {
    if (!set) return;
    const k = geo.dpr * geo.s;
    const key = `${set.spot}:${set.mode}:${k.toFixed(4)}`;
    if (key === scaledFor) return;
    scaledFor = key;
    drawSet = prescale(set, k);
  }

  /** underwater single-layer views get a drifting bubble overlay (held still under reduced motion) */
  const bubbles = kind === 'single' ? new BubbleField(opts.spot) : null;

  function paint(t = 0): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#1b1712';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!set) return;
    const fr = frameRegion();
    // the window shows the layer around the frame centre; zoomed in, the view narrows around that centre.
    // Pre-scaled copies only fit the unzoomed view, so a zoomed view draws the full-size layers.
    drawScene(ctx, z > 1.001 ? set : (drawSet ?? set), o, { cx: fr.cx, cy: fr.cy, w: geo.winW / geo.s / z }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    bubbles?.draw(ctx, canvas.width, canvas.height, t);
  }

  /** the dashed marker sits where the aligned composition is on the painting right now (moves with the painting) */
  const guide = { marker: false, edge: false, x: 0, y: 0 };
  function placeGuide(): void {
    if (kind === 'single' || !set) {
      guide.marker = false;
      marker.hidden = true;
      return;
    }
    const [ax, ay] = layerShift('near', o);
    const [bx, by] = layerShift('near', targetOffset(opts.spot));
    const k = geo.s * z;
    const cx = geo.winW / 2 + (ax - bx) * k;
    const cy = geo.winH / 2 + (ay - by) * k;
    let w = geo.frameW * 0.46;
    let h = geo.frameH * 0.46;
    const inside = cx >= w / 2 && cx <= geo.winW - w / 2 && cy >= h / 2 && cy <= geo.winH - h / 2;
    let x = cx;
    let y = cy;
    if (!inside) {
      // off screen: a small dashed ring pinned to the window edge, on the side where the aligned view lies
      w = 26;
      h = 26;
      x = Math.min(geo.winW - GUIDE_PAD - w / 2, Math.max(GUIDE_PAD + w / 2, cx));
      y = Math.min(geo.winH - GUIDE_PAD - h / 2, Math.max(GUIDE_PAD + h / 2, cy));
    }
    guide.marker = true;
    guide.edge = !inside;
    guide.x = Math.round(x * 10) / 10;
    guide.y = Math.round(y * 10) / 10;
    marker.hidden = false;
    marker.classList.toggle('is-edge', !inside);
    marker.style.width = `${w}px`;
    marker.style.height = `${h}px`;
    marker.style.transform = `translate(${x - w / 2}px, ${y - h / 2}px)`;
  }

  const gyroState = { available: false, on: false, live: false };
  /** the status line: how to steer on this device */
  function hint(): string {
    if (kind === 'single') return '水下一景，慢慢移動，喜歡就按快門。';
    if (aligned) return '對齊了！隨時可以按快門。';
    if (!touchDevice) return '移動滑鼠看四周，滾輪縮放，點一下拍照，讓遠景、中景、近景對齊。';
    return gyroState.on
      ? '拖曳畫面或傾斜手機移動，雙指縮放，讓遠景、中景、近景對齊。'
      : '拖曳畫面移動，雙指縮放，讓遠景、中景、近景對齊。';
  }

  function refreshCue(): void {
    const was = aligned;
    aligned = isAligned(opts.spot, o, was);
    frame.classList.toggle('is-aligned', aligned && kind !== 'single');
    marker.classList.toggle('is-aligned', aligned);
    root.dataset.aligned = aligned ? '1' : '0';
    placeGuide();
    status.textContent = set ? hint() : '畫面載入中…';
    if (aligned && !was && kind !== 'single') {
      try {
        navigator.vibrate?.(30);
      } catch {
        /* no vibration here */
      }
    }
  }
  refreshCue();

  // ---- input
  const keys = new Set<string>();
  let fine = false;
  const KEYMAP: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    a: [-1, 0],
    d: [1, 0],
    w: [0, -1],
    s: [0, 1],
  };
  const setZoom = (v: number): void => {
    const nz = clampZoom(v);
    if (nz === z) return;
    z = nz;
    dirty = true;
  };
  /** move the player's own offset (drag / keys); the mouse goal moves with it so the two never fight */
  const nudge = (dx: number, dy: number): void => {
    ob = clampOffset([ob[0] + dx, ob[1] + dy]);
    if (mouseGoal) mouseGoal = clampOffset([mouseGoal[0] + dx, mouseGoal[1] + dy]);
    combine();
    dirty = true;
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (closed) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
      return;
    }
    if (k in KEYMAP) {
      e.preventDefault();
      e.stopImmediatePropagation();
      keys.add(k);
      fine = e.shiftKey;
    } else if (k === '+' || k === '=' || k === '-' || k === '_') {
      e.preventDefault();
      e.stopImmediatePropagation();
      setZoom(k === '+' || k === '=' ? z * ZOOM_STEP : z / ZOOM_STEP);
    } else if ((k === 'Enter' || k === ' ') && document.activeElement?.tagName !== 'BUTTON') {
      e.preventDefault();
      e.stopImmediatePropagation();
      shutter();
    } else e.stopImmediatePropagation(); // nothing else reaches the paused game
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys.delete(k);
    fine = e.shiftKey;
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);

  // touch / pen: one finger drags the painting, two fingers pinch to zoom.
  // mouse: moving the cursor steers the view, a click shoots, the wheel zooms.
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0; // last distance between the two fingers
  let click: { id: number; x: number; y: number; moved: boolean } | null = null;
  const pinchDist = (): number => {
    const [a, b] = [...touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  win.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') {
      if (e.button === 0) click = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) pinch = pinchDist();
    try {
      win.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
  });
  win.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') {
      if (click && Math.hypot(e.clientX - click.x, e.clientY - click.y) > 6) click.moved = true;
      const r = win.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      // cursor from the window centre to its edge sweeps the whole look range (right = look right, up = look up)
      mouseGoal = [nx * RANGE.x, ny * RANGE.y];
      dirty = true;
      return;
    }
    const prev = touches.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    if (touches.size >= 2) {
      const d = pinchDist();
      if (pinch > 0 && d > 0) setZoom(z * (d / pinch));
      pinch = d;
      return;
    }
    // grabbing the painting: it follows the finger, so the player offset goes the other way
    mouseGoal = null;
    nudge(-dx / (geo.winW * 0.3), -dy / (geo.winH * 0.3));
  });
  const endPtr = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') {
      if (e.type === 'pointerup' && click && click.id === e.pointerId && !click.moved && e.button === 0) shutter();
      click = null;
      return;
    }
    touches.delete(e.pointerId);
    pinch = touches.size === 2 ? pinchDist() : 0;
  };
  win.addEventListener('pointerup', endPtr);
  win.addEventListener('pointercancel', endPtr);
  win.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      setZoom(z * Math.exp(-px * 0.0016));
    },
    { passive: false },
  );

  // ---- gyro (phone tilt): on by default where the device has it; iOS asks permission on the open tap (systems/viewfinder.ts)
  let gyro: GyroTracker | null = null;
  const syncGyroUi = (): void => {
    gyroBtn.classList.toggle('on', gyroState.on);
    gyroBtn.setAttribute('aria-pressed', String(gyroState.on));
  };
  const startGyro = (): void => {
    if (gyro || closed) return;
    gyro = trackGyro(RANGE, () => {
      gyroState.live = true;
    });
    gyroState.on = true;
    syncGyroUi();
  };
  const stopGyro = (): void => {
    gyro?.stop();
    gyro = null;
    gyroState.on = false;
    gyroState.live = false;
    // keep the view where it is: fold the gyro look into the player's own offset
    ob = clampOffset([ob[0] + gy[0], ob[1] + gy[1]]);
    gy = [0, 0];
    combine();
    syncGyroUi();
  };
  const perm = gyroSupported() ? gyroPermission() : null;
  if (perm) {
    void perm.then((p) => {
      if (closed || p !== 'granted') return; // denied / unavailable: stay on touch drag, no toggle shown
      gyroState.available = true;
      gyroBtn.hidden = false;
      if (readGyroPref()) startGyro();
      syncGyroUi();
    });
  } else if (gyroSupported()) {
    // gyro was switched off before (nothing asked yet): show the toggle so it can be turned back on
    gyroState.available = true;
    gyroBtn.hidden = false;
  }
  gyroBtn.addEventListener('click', () => {
    if (gyroState.on) {
      writeGyroPref(false);
      stopGyro();
    } else {
      writeGyroPref(true);
      // a tap is a user gesture: iOS may ask for motion access here (once); denied -> the toggle goes away
      void askGyroPermission().then((p) => {
        if (closed) return;
        if (p === 'granted') {
          startGyro();
          gyro?.recenter();
        } else {
          gyroState.available = false;
          gyroBtn.hidden = true;
        }
        dirty = true;
      });
    }
    dirty = true;
  });

  closeBtn.addEventListener('click', () => close());
  shutterBtn.addEventListener('click', () => shutter());
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  const onResize = (): void => {
    layout();
    rescale();
  };
  window.addEventListener('resize', onResize);

  // ---- loop
  let raf = 0;
  let last = performance.now();
  function tick(now: number): void {
    if (closed) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let vx = 0;
    let vy = 0;
    for (const k of keys) {
      const v = KEYMAP[k];
      if (v) {
        vx += v[0];
        vy += v[1];
      }
    }
    if (vx || vy) {
      const sp = SPEED * (fine ? FINE : 1) * dt;
      nudge(Math.sign(vx) * sp, Math.sign(vy) * sp);
    }
    if (mouseGoal) {
      // the view eases toward the cursor goal (no easing under reduced motion)
      const f = reducedMotion() ? 1 : 1 - Math.exp(-dt / MOUSE_TAU);
      const nx = ob[0] + (mouseGoal[0] - ob[0]) * f;
      const ny = ob[1] + (mouseGoal[1] - ob[1]) * f;
      if (Math.abs(nx - ob[0]) > 1e-4 || Math.abs(ny - ob[1]) > 1e-4) {
        ob = clampOffset([nx, ny]);
        combine();
        dirty = true;
      }
    }
    if (gyro) {
      const g = gyro.read();
      if (Math.abs(g[0] - gy[0]) > 1e-4 || Math.abs(g[1] - gy[1]) > 1e-4) {
        gy = g;
        combine();
        dirty = true;
      }
    }
    if (dirty || (bubbles && !bubbles.still)) {
      refreshCue();
      paint(now / 1000);
      dirty = false;
    }
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);

  const ready = loadLayerSet(opts.spot, mode).then((s) => {
    if (closed) return;
    set = s;
    rescale();
    dirty = true;
    refreshCue();
    if (!s) status.textContent = '這張畫暫時打不開。';
  });

  function shutter(): void {
    if (closed) return;
    const shot: VfShot = { o: [Math.round(o[0] * 1000) / 1000, Math.round(o[1] * 1000) / 1000], m: mode };
    if (z > 1.001) shot.z = Math.round(z * 100) / 100;
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
    opts.onShot(shot);
    window.setTimeout(() => close(), 140);
    closed = true; // no second shot while the flash plays
    teardown();
  }

  function teardown(): void {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('resize', onResize);
    gyro?.stop();
    gyro = null;
  }

  let finished = false;
  function close(): void {
    if (finished) return;
    finished = true;
    closed = true;
    teardown();
    root.remove();
    try {
      prevFocus?.focus?.({ preventScroll: true });
    } catch {
      /* gone */
    }
    opts.onClose();
  }

  window.setTimeout(() => shutterBtn.focus({ preventScroll: true }), 0);

  return {
    el: root,
    close,
    shutter,
    ready,
    setOffset: (v) => {
      // exact view offset (checks / shots): the gyro look is folded out so the result is what was asked for
      mouseGoal = null;
      const w = clampOffset([v[0], v[1]]);
      ob = clampOffset([w[0] - gy[0], w[1] - gy[1]]);
      combine();
      dirty = true;
      refreshCue();
    },
    setZoom: (v) => {
      setZoom(v);
      refreshCue();
    },
    state: () => ({
      spot: opts.spot,
      mode,
      offset: [o[0], o[1]],
      start: [start[0], start[1]],
      aligned,
      loaded: !!set,
      layers: set ? [...set.order] : [],
      missing: set ? [...set.missing] : [],
      kind,
      win: { w: geo.winW, h: geo.winH },
      frame: { x: geo.frameX, y: geo.frameY, w: geo.frameW, h: geo.frameH },
      scale: geo.s,
      zoom: Math.round(z * 1000) / 1000,
      range: { ...RANGE },
      zoomRange: { ...VF.zoom },
      guide: { marker: guide.marker, edge: guide.edge, x: guide.x, y: guide.y, thirds: true },
      pointer: touchDevice ? 'touch' : 'mouse',
      gyro: { available: gyroState.available, on: gyroState.on, live: gyroState.live },
      bubbles: bubbles?.count ?? 0,
    }),
  };
}

export { alignDist };
