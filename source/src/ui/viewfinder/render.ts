/**
 * S5: lazy layer loader + Canvas 2D drawing for the viewfinder and for polaroids rebuilt from saved crop params.
 * Loaded on demand (dynamic import), never part of the first bundle. A missing layer file is skipped, not fatal.
 *
 * Memory management: on 順暢 (and narrow-phone 標準), layers are decoded/downscaled to phone-sized canvases
 * (<=1024×430, 75% less RGBA RAM) and the full 2048×860 HTMLImageElement is released immediately.
 * Call disposeLayerSet() when the viewfinder closes (and releaseLayerSet() on prescaled sets) to free GPU/RAM.
 */
import { quality } from '../../core/quality';
import {
  VF,
  frameRegion,
  layerShift,
  layerUrl,
  modePlan,
  planLayers,
  viewCenter,
  type LayerName,
  type VfMode,
  type VfModePlan,
  type VfShot,
} from './data';

export interface LayerSet {
  spot: string;
  mode: VfMode;
  /** back to front, only layers that really loaded */
  order: LayerName[];
  img: Partial<Record<LayerName, CanvasImageSource>>;
  /** layers the data lists but whose file failed to load */
  missing: LayerName[];
}

const setCache = new Map<string, Promise<LayerSet | null>>();
const activeKeys = new Set<string>();

function loadRawImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}

function releaseSource(src: CanvasImageSource | undefined): void {
  if (!src) return;
  if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) {
    src.width = 0;
    src.height = 0;
  } else if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    src.removeAttribute('src');
    src.src = '';
  } else if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) {
    src.close();
  }
}

/** Release all offscreen canvases/bitmaps held by a LayerSet (e.g. prescaled drag buffers). */
export function releaseLayerSet(set: LayerSet | null | undefined): void {
  if (!set) return;
  for (const n of set.order) {
    releaseSource(set.img[n]);
    delete set.img[n];
  }
  set.order.length = 0;
}

/** multiply a tint and/or downscale to maxWidth into a compact canvas, then release the source image */
function bakeLayer(im: HTMLImageElement, maxWidth: number, tint?: [number, number, number]): CanvasImageSource {
  const natW = im.naturalWidth || VF.layer.w;
  const natH = im.naturalHeight || VF.layer.h;
  const needsScale = maxWidth > 0 && natW > maxWidth;
  if (!needsScale && !tint) return im;
  const scale = needsScale ? maxWidth / natW : 1;
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  if (!x) return im;
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(im, 0, 0, w, h);
  if (tint) {
    x.globalCompositeOperation = 'multiply';
    x.fillStyle = `rgb(${tint.map((v) => Math.round(v * 255)).join(',')})`;
    x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(im, 0, 0, w, h);
  }
  // Free the full-resolution decoded HTMLImageElement immediately
  im.removeAttribute('src');
  im.src = '';
  return c;
}

function buildSet(spot: string, mode: VfMode, plan: VfModePlan, maxWidth: number): Promise<LayerSet | null> {
  const names = planLayers(plan);
  return Promise.all(names.map((n) => loadRawImage(layerUrl(plan[n] as string)))).then((ims) => {
    const set: LayerSet = { spot, mode, order: [], img: {}, missing: [] };
    names.forEach((n, i) => {
      const im = ims[i];
      if (!im) {
        set.missing.push(n);
        return;
      }
      set.order.push(n);
      const t = plan.tint && (n === 'mid' || n === 'near') ? plan.tint : undefined;
      set.img[n] = bakeLayer(im, maxWidth, t);
    });
    return set.order.length ? set : null;
  });
}

/** load (and cache while open) every layer of a spot for one mode */
export function loadLayerSet(spot: string, mode: VfMode, opts?: { maxWidth?: number; retain?: boolean }): Promise<LayerSet | null> {
  const plan = modePlan(spot, mode);
  if (!plan) return Promise.resolve(null);
  const maxW = opts?.maxWidth ?? quality().viewfinderMaxWidth;
  const k = `${spot}:${mode}:${maxW}`;
  if (opts?.retain) activeKeys.add(k);
  let p = setCache.get(k);
  if (!p) {
    p = buildSet(spot, mode, plan, maxW);
    setCache.set(k, p);
    void p.then((s) => {
      if (!s || s.missing.length) setCache.delete(k);
    });
  }
  return p;
}

/** Evict and dispose a spot's cached layers when the viewfinder closes. */
export function disposeLayerSet(spot: string, mode: VfMode): void {
  const prefix = `${spot}:${mode}:`;
  for (const [k, p] of [...setCache.entries()]) {
    if (!k.startsWith(prefix)) continue;
    activeKeys.delete(k);
    setCache.delete(k);
    void p.then((s) => releaseLayerSet(s));
  }
}

export interface View {
  /** view centre + width in layer pixels (height follows the destination aspect) */
  cx: number;
  cy: number;
  w: number;
}

export interface Dest {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** paint every loaded layer through a view onto a destination rectangle; offsets o shift them by parallax */
export function drawScene(ctx: CanvasRenderingContext2D, set: LayerSet, o: [number, number], view: View, dest: Dest): void {
  const k = dest.w / view.w;
  const viewH = dest.h / k;
  const x0 = view.cx - view.w / 2;
  const y0 = view.cy - viewH / 2;
  const W = VF.layer.w;
  const H = VF.layer.h;
  const S = VF.scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(dest.x, dest.y, dest.w, dest.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const n of set.order) {
    const im = set.img[n];
    if (!im) continue;
    const [sx, sy] = layerShift(n, o);
    const lx = (W / 2) * (1 - S) + sx;
    const ly = (H / 2) * (1 - S) + sy;
    ctx.drawImage(im, dest.x + (lx - x0) * k, dest.y + (ly - y0) * k, W * S * k, H * S * k);
  }
  ctx.restore();
}

/**
 * pre-scale every layer to the on-screen size once (k = destination px per layer px), so dragging only blits
 * 1:1 canvases (cheap even on a phone without GPU canvas)
 */
export function prescale(set: LayerSet, k: number): LayerSet {
  const w = Math.max(1, Math.round(VF.layer.w * VF.scale * k));
  const h = Math.max(1, Math.round(VF.layer.h * VF.scale * k));
  const out: LayerSet = { spot: set.spot, mode: set.mode, order: [...set.order], img: {}, missing: [...set.missing] };
  for (const n of set.order) {
    const im = set.img[n];
    if (!im) continue;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    if (!x) {
      out.img[n] = im;
      continue;
    }
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(im, 0, 0, w, h);
    out.img[n] = c;
  }
  return out;
}

/** draw the polaroid crop (the frame region) of a saved shot into a canvas; layers load lazily and dispose after */
export function drawShot(canvas: HTMLCanvasElement, spot: string, shot: VfShot): Promise<boolean> {
  // Polaroid thumbnails are small (<=480px); decode at <=1024px and release immediately after drawing
  const maxW = Math.min(quality().viewfinderMaxWidth, Math.max(512, canvas.width * 2));
  const k = `${spot}:${shot.m}:${maxW}`;
  return loadLayerSet(spot, shot.m, { maxWidth: maxW }).then((set) => {
    const ctx = canvas.getContext('2d');
    if (!set || !ctx) return false;
    const f = frameRegion();
    const vc = viewCenter(spot, shot.z ?? 1, shot.o);
    drawScene(ctx, set, shot.o, { cx: vc[0], cy: vc[1], w: f.w / (shot.z ?? 1) }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    if (!activeKeys.has(k)) {
      setCache.delete(k);
      releaseLayerSet(set);
    }
    return true;
  });
}

/** a canvas sized like the frame (width px), filled as soon as the layers are in */
export function shotCanvas(spot: string, shot: VfShot, width = 480): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round(width / VF.frame.aspect);
  c.className = 'vf-shot-canvas';
  c.dataset.spot = spot;
  c.dataset.drawn = '0';
  void drawShot(c, spot, shot).then((ok) => {
    c.dataset.drawn = ok ? '1' : 'err';
  });
  return c;
}

/**
 * Lazy-loading policy: viewfinder layers are only decoded into RAM when opened.
 * On high tier, warm the HTTP cache only (no decoded bitmap kept in RAM); on standard/smooth, no-op.
 */
export function prefetchSpot(spot: string, mode: VfMode): void {
  if (quality().tier !== 'high') return;
  const plan = modePlan(spot, mode);
  if (!plan) return;
  for (const n of planLayers(plan)) {
    const url = layerUrl(plan[n] as string);
    void fetch(url, { priority: 'low', credentials: 'same-origin' } as RequestInit).catch(() => undefined);
  }
}
