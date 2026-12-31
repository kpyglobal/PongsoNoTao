/**
 * S5 6.1 / 6.3: the viewfinder overlay (DOM + Canvas 2D). The game keeps its 3D scene paused underneath.
 * The player slides the painted layers until they line up with the reference composition:
 *  - phone: drag a finger, pinch to zoom, tilt / pan the phone (gyro, on by default, falls back to drag);
 *  - desktop: move the mouse (the cursor position eases the view), wheel zooms, a click takes the photo;
 *  - keys (arrows / WASD, + / -) stay as an accessible fallback. No on-screen arrow buttons.
 * A dashed frame shows the EXPECTED SHOT FRAMING (target pan + target zoom) in the window's own coordinates: making the
 * window edges coincide with it is the shot. A zoom far from the target also blurs the painting a little (focus).
 * Faint rule-of-thirds lines sit on the window. When aligned the four corners turn gold AND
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
  panAligned,
  zoomAdvice,
  focusBlur,
  resolveMode,
  spotDef,
  startOffset,
  startZoom,
  targetFrame,
  viewCenter,
  targetZoom,
  type LayerName,
  type VfMode,
  type VfShot,
} from './data';
import { disposeLayerSet, drawScene, loadLayerSet, prescale, releaseLayerSet, type LayerSet } from './render';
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
  /** the zoom the view opened at */
  startZoom: number;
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
  /** the view centre in layer px (the spot's focus clamped inside the far layer; the frame centre without a focus) */
  view: { cx: number; cy: number };
  /**
   * the dashed expected framing in window px (may be bigger than the window); ratio = zoom / target zoom;
   * enclosed = it covers the whole window (corner brackets sit just inside the window corners, zoom-out hint shown);
   * blur = the focus blur on the painting, CSS px
   */
  guide: { frame: boolean; x: number; y: number; w: number; h: number; ratio: number; targetZoom: number; enclosed: boolean; thirds: boolean; blur: number };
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
const GUIDE_PAD = 7; // px kept between a corner bracket and the window edge
const BRACKET = 22; // corner bracket arm length (px)
const EXT = 14; // px of extra painting around the window (hidden by overflow) so the blur never shows a dark edge
const SVGNS = 'http://www.w3.org/2000/svg';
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
  let z = kind === 'single' ? 1 : startZoom(opts.spot);
  const combine = (): void => {
    o = clampOffset([ob[0] + gy[0], ob[1] + gy[1]]);
  };
  let aligned = isAligned(opts.spot, o, z);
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
  // faint rule-of-thirds lines on the window (the screen, not the target frame)
  const thirds = el('div', 'vf-thirds');
  thirds.setAttribute('aria-hidden', 'true');
  for (const c of ['v1', 'v2', 'h1', 'h2']) thirds.append(el('i', `vf-third vf-t-${c}`));
  // the expected shot framing: a dashed rectangle (+ corner brackets) in window coordinates, drawn as SVG so a frame bigger
  // than the window is simply clipped by it. Each stroke has a dark twin underneath so it reads on bright and dark art.
  const tf = document.createElementNS(SVGNS, 'svg');
  tf.setAttribute('class', 'vf-tf');
  tf.setAttribute('role', 'img');
  tf.setAttribute('aria-label', '預期取景的虛線框');
  tf.style.display = kind === 'single' ? 'none' : '';
  const svgEl = (tag: string, cls: string, parent: Element = tf): SVGElement => {
    const n = document.createElementNS(SVGNS, tag) as SVGElement;
    n.setAttribute('class', cls);
    parent.append(n);
    return n;
  };
  const tfRectUnder = svgEl('rect', 'vf-tf-under vf-tf-dash');
  const tfRect = svgEl('rect', 'vf-tf-line vf-tf-dash');
  const tfBrUnder = svgEl('path', 'vf-tf-under vf-tf-br');
  const tfBr = svgEl('path', 'vf-tf-line vf-tf-br');
  // zoom-out hint (a magnifier with a minus, no lettering): only while the frame swallows the whole window
  const tfHint = svgEl('g', 'vf-tf-hint');
  tfHint.setAttribute('visibility', 'hidden');
  svgEl('circle', 'vf-tf-under vf-tf-icon', tfHint).setAttribute('r', '9');
  svgEl('circle', 'vf-tf-line vf-tf-icon', tfHint).setAttribute('r', '9');
  svgEl('path', 'vf-tf-under vf-tf-icon', tfHint).setAttribute('d', 'M6.5 6.5L13 13M-5 0H5');
  svgEl('path', 'vf-tf-line vf-tf-icon', tfHint).setAttribute('d', 'M6.5 6.5L13 13M-5 0H5');
  const flash = el('div', 'vf-flash');
  win.append(canvas, thirds, tf, frame, flash);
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
    // the canvas reaches EXT px past the window on every side (the window clips it)
    canvas.style.left = `${-EXT}px`;
    canvas.style.top = `${-EXT}px`;
    canvas.style.width = `${geo.winW + 2 * EXT}px`;
    canvas.style.height = `${geo.winH + 2 * EXT}px`;
    canvas.width = Math.round((geo.winW + 2 * EXT) * geo.dpr);
    canvas.height = Math.round((geo.winH + 2 * EXT) * geo.dpr);
    tf.setAttribute('width', String(geo.winW));
    tf.setAttribute('height', String(geo.winH));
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
    releaseLayerSet(drawSet);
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
    const vc = viewCenter(opts.spot, z, o);
    // the window shows the layer around the view centre; zoomed in, the view narrows around that centre.
    // Pre-scaled copies only fit the unzoomed view, so a zoomed view draws the full-size layers.
    drawScene(ctx, z > 1.001 ? set : (drawSet ?? set), o, { cx: vc[0], cy: vc[1], w: (geo.winW + 2 * EXT) / geo.s / z },{ x: 0, y: 0, w: canvas.width, h: canvas.height });
    bubbles?.draw(ctx, canvas.width, canvas.height, t);
  }

  /**
   * the dashed frame = the expected shot framing (target pan + target zoom), sized and centred from the PHOTO WINDOW
   * (.vf-frame) but drawn in the painted window's own px (the SVG still covers .vf-window); a zoom far from the
   * target also blurs the painting (focus). Corner brackets are clamped inside the painted window so a frame that is
   * bigger than it (zoomed in too far) stays readable.
   */
  const guide = { frame: false, x: 0, y: 0, w: 0, h: 0, ratio: 1, targetZoom: 1, enclosed: false, blur: 0 };
  const r1 = (n: number): number => Math.round(n * 10) / 10;
  function placeGuide(): void {
    if (kind === 'single' || !set) {
      guide.frame = false;
      return;
    }
    const W = geo.winW;
    const H = geo.winH;
    const tz = targetZoom(opts.spot);
    const pw = { x: geo.frameX, y: geo.frameY, w: geo.frameW, h: geo.frameH };
    const f = targetFrame(opts.spot, o, z, pw, geo.s);
    // enclosed: the dashed frame swallows the whole photo window
    const e = 0.5;
    const enclosed = f.x <= pw.x + e && f.y <= pw.y + e && f.x + f.w >= pw.x + pw.w - e && f.y + f.h >= pw.y + pw.h - e;
    guide.frame = true;
    guide.x = r1(f.x);
    guide.y = r1(f.y);
    guide.w = r1(f.w);
    guide.h = r1(f.h);
    guide.ratio = Math.round((z / tz) * 1000) / 1000;
    guide.targetZoom = tz;
    guide.enclosed = enclosed;
    for (const n of [tfRectUnder, tfRect]) {
      n.setAttribute('x', String(guide.x));
      n.setAttribute('y', String(guide.y));
      n.setAttribute('width', String(guide.w));
      n.setAttribute('height', String(guide.h));
    }
    // corner brackets: each frame corner, clamped into the window (just inside it when the corner is off screen)
    const arm = Math.max(8, Math.min(BRACKET, f.w / 3, f.h / 3));
    const cl = (v: number, hi: number): number => Math.min(hi - GUIDE_PAD, Math.max(GUIDE_PAD, v));
    const corners: Array<[number, number, number, number]> = [
      [f.x, f.y, 1, 1],
      [f.x + f.w, f.y, -1, 1],
      [f.x, f.y + f.h, 1, -1],
      [f.x + f.w, f.y + f.h, -1, -1],
    ];
    let d = '';
    for (const [x, y, dx, dy] of corners) {
      const px = cl(x, W);
      const py = cl(y, H);
      d += `M${r1(px + dx * arm)} ${r1(py)}L${r1(px)} ${r1(py)}L${r1(px)} ${r1(py + dy * arm)}`;
    }
    tfBrUnder.setAttribute('d', d);
    tfBr.setAttribute('d', d);
    // the zoom-out icon only while the frame is clearly bigger than the photo window (not at the aligned framing)
    tfHint.setAttribute('visibility', enclosed && guide.ratio > 1.1 ? 'visible' : 'hidden');
    tfHint.setAttribute('transform', `translate(${r1(pw.x + pw.w / 2)} ${r1(pw.y + pw.h / 2)})`);
    tf.classList.toggle('is-enclosed', enclosed);
    tf.classList.toggle('is-aligned', aligned);
    // focus blur on the painting only (never the HUD / guide / shutter); the css value changes in coarse steps
    const b = focusBlur(z, tz);
    if (b !== guide.blur) {
      guide.blur = b;
      canvas.style.filter = b > 0 ? `blur(${b}px)` : '';
      root.dataset.blur = String(b);
    }
  }

  const gyroState = { available: false, on: false, live: false };
  /** the status line: how to steer on this device */
  function hint(): string {
    if (kind === 'single') return '水下一景，慢慢移動，喜歡就按快門。';
    if (aligned) return '對齊了！隨時可以按快門。';
    // the pan is right but the zoom is not: say which way (never "aligned")
    const advice = zoomAdvice(opts.spot, z);
    if (advice && panAligned(opts.spot, o, true)) return advice === 'in' ? '方向對了，再拉近一點。' : '方向對了，再拉遠一點。';
    if (!touchDevice) return '移動滑鼠看四周，滾輪縮放，點一下拍照，讓畫面邊緣對上虛線框。';
    return gyroState.on
      ? '拖曳畫面或傾斜手機移動，雙指縮放，讓畫面邊緣對上虛線框。'
      : '拖曳畫面移動，雙指縮放，讓畫面邊緣對上虛線框。';
  }

  function refreshCue(): void {
    const was = aligned;
    aligned = isAligned(opts.spot, o, z, was);
    frame.classList.toggle('is-aligned', aligned && kind !== 'single');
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

  const ready = loadLayerSet(opts.spot, mode, { retain: true }).then((s) => {
    if (closed) {
      disposeLayerSet(opts.spot, mode);
      return;
    }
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
    releaseLayerSet(drawSet);
    drawSet = null;
    set = null;
    disposeLayerSet(opts.spot, mode);
    canvas.width = 0;
    canvas.height = 0;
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
      startZoom: kind === 'single' ? 1 : startZoom(opts.spot),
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
      view: ((vc) => ({ cx: vc[0], cy: vc[1] }))(viewCenter(opts.spot, z, o)),
      guide: { frame: guide.frame, x: guide.x, y: guide.y, w: guide.w, h: guide.h, ratio: guide.ratio, targetZoom: guide.targetZoom, enclosed: guide.enclosed, thirds: true, blur: guide.blur },
      pointer: touchDevice ? 'touch' : 'mouse',
      gyro: { available: gyroState.available, on: gyroState.on, live: gyroState.live },
      bubbles: bubbles?.count ?? 0,
    }),
  };
}

export { alignDist };
