/**
 * S5 6.1 / 6.3: the viewfinder overlay (DOM + Canvas 2D). The game keeps its 3D scene paused underneath.
 * The player slides the painted layers (drag, arrow keys / WASD, on-screen pad) until they line up with the reference
 * composition. When aligned the four corners turn gold AND change shape (longer, solid frame, a tick badge); a short
 * vibration is added where the device has one. No time limit, no score: the shutter always works.
 */
import '../../styles/viewfinder.css';
import {
  VF,
  alignDist,
  clamp,
  frameRegion,
  isAligned,
  resolveMode,
  spotDef,
  startOffset,
  type LayerName,
  type VfMode,
  type VfShot,
} from './data';
import { drawScene, loadLayerSet, prescale, type LayerSet } from './render';
import { BubbleField } from './bubbles';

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
  /** bubbles in the underwater overlay (0 for parallax views) */
  bubbles: number;
}

export interface VfHandle {
  el: HTMLElement;
  close: () => void;
  shutter: () => void;
  setOffset: (o: [number, number]) => void;
  state: () => VfState;
  ready: Promise<void>;
}

const SPEED = 0.9; // full range per second while a key / pad button is held
const FINE = 0.25;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function openViewfinder(opts: VfOpenOpts): VfHandle {
  const def = spotDef(opts.spot);
  const mode = resolveMode(opts.spot, opts.mode);
  const kind = def?.kind ?? 'parallax';
  const start = startOffset(opts.spot);
  let o: [number, number] = kind === 'single' ? [0, 0] : [...start];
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

  const top = el('div', 'vf-top');
  const title = el('div', 'vf-title');
  title.append(el('span', 'vf-title-k', '取景器'), el('span', 'vf-title-sep', '｜'), el('span', 'vf-title-name', opts.name));
  const closeBtn = el('button', 'vf-close', '✕');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '關閉取景器');
  top.append(title, closeBtn);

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
  const flash = el('div', 'vf-flash');
  win.append(canvas, frame, flash);
  stage.append(win);

  const status = el('div', 'vf-status');
  status.setAttribute('aria-live', 'polite');

  const bar = el('div', 'vf-bar');
  const pad = el('div', 'vf-pad');
  const dirs: [string, string, number, number][] = [
    ['up', '↑', 0, -1],
    ['left', '←', -1, 0],
    ['down', '↓', 0, 1],
    ['right', '→', 1, 0],
  ];
  const padHeld = new Set<string>();
  const padVec = new Map<string, [number, number]>();
  for (const [id, glyph, dx, dy] of dirs) {
    const b = el('button', `vf-pad-btn vf-pad-${id}`, glyph);
    b.type = 'button';
    b.setAttribute('aria-label', { up: '往上移', left: '往左移', down: '往下移', right: '往右移' }[id] as string);
    padVec.set(id, [dx, dy]);
    const press = (e: Event): void => {
      e.preventDefault();
      padHeld.add(id);
    };
    const release = (): void => {
      padHeld.delete(id);
    };
    b.addEventListener('pointerdown', press);
    b.addEventListener('pointerup', release);
    b.addEventListener('pointerleave', release);
    b.addEventListener('pointercancel', release);
    pad.append(b);
  }
  if (kind === 'single') pad.classList.add('is-free');
  const shutterBtn = el('button', 'vf-shutter');
  shutterBtn.type = 'button';
  shutterBtn.setAttribute('aria-label', '快門');
  shutterBtn.append(el('span', 'vf-shutter-ring'));
  bar.append(pad, status, shutterBtn);
  root.append(top, stage, bar);
  document.body.append(root);

  // ---- layout
  const geo = { s: 1, winW: 0, winH: 0, frameX: 0, frameY: 0, frameW: 0, frameH: 0, dpr: 1 };
  function layout(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const portrait = vh > vw;
    const topH = 52;
    const barH = portrait ? 190 : 120;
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
    // the window shows the layer around the frame centre (pre-scaled layers: 1:1 blits while dragging)
    drawScene(ctx, drawSet ?? set, o, { cx: fr.cx, cy: fr.cy, w: geo.winW / geo.s }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    bubbles?.draw(ctx, canvas.width, canvas.height, t);
  }

  function refreshCue(): void {
    const was = aligned;
    aligned = isAligned(opts.spot, o, was);
    frame.classList.toggle('is-aligned', aligned && kind !== 'single');
    root.dataset.aligned = aligned ? '1' : '0';
    if (!set) status.textContent = '畫面載入中…';
    else if (kind === 'single') status.textContent = '水下一景，慢慢移動，喜歡就按快門。';
    else status.textContent = aligned ? '對齊了！隨時可以按快門。' : '拖曳畫面、方向鍵或按鈕移動，讓遠景、中景、近景對齊。';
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

  let drag: { id: number; x: number; y: number } | null = null;
  win.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      win.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
  });
  win.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    // grabbing the painting: it follows the finger, so the player offset goes the other way
    o = [clamp(o[0] - dx / (geo.winW * 0.3)), clamp(o[1] - dy / (geo.winH * 0.3))];
    dirty = true;
  });
  const endDrag = (e: PointerEvent): void => {
    if (drag && drag.id === e.pointerId) drag = null;
  };
  win.addEventListener('pointerup', endDrag);
  win.addEventListener('pointercancel', endDrag);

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
    for (const id of padHeld) {
      const v = padVec.get(id);
      if (v) {
        vx += v[0];
        vy += v[1];
      }
    }
    if (vx || vy) {
      const sp = SPEED * (fine ? FINE : 1) * dt;
      o = [clamp(o[0] + Math.sign(vx) * sp), clamp(o[1] + Math.sign(vy) * sp)];
      dirty = true;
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
      o = [clamp(v[0]), clamp(v[1])];
      dirty = true;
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
      bubbles: bubbles?.count ?? 0,
    }),
  };
}

export { alignDist };
