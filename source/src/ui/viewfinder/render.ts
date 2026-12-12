/**
 * S5: lazy layer loader + Canvas 2D drawing for the viewfinder and for polaroids rebuilt from saved crop params.
 * Loaded on demand (dynamic import), never part of the first bundle. A missing layer file is skipped, not fatal.
 */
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

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();
const setCache = new Map<string, Promise<LayerSet | null>>();

function loadImage(url: string): Promise<HTMLImageElement | null> {
  let p = imgCache.get(url);
  if (!p) {
    p = new Promise((res) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => res(im);
      im.onerror = () => {
        imgCache.delete(url); // a later try may work (offline blip)
        res(null);
      };
      im.src = url;
    });
    imgCache.set(url, p);
  }
  return p;
}

/** multiply a tint into a layer, keeping its alpha (the borrowed day mid/near of a night view) */
function tinted(im: HTMLImageElement, tint: [number, number, number]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = im.naturalWidth || VF.layer.w;
  c.height = im.naturalHeight || VF.layer.h;
  const x = c.getContext('2d');
  if (!x) return c;
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'multiply';
  x.fillStyle = `rgb(${tint.map((v) => Math.round(v * 255)).join(',')})`;
  x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(im, 0, 0);
  return c;
}

function buildSet(spot: string, mode: VfMode, plan: VfModePlan): Promise<LayerSet | null> {
  const names = planLayers(plan);
  return Promise.all(names.map((n) => loadImage(layerUrl(plan[n] as string)))).then((ims) => {
    const set: LayerSet = { spot, mode, order: [], img: {}, missing: [] };
    names.forEach((n, i) => {
      const im = ims[i];
      if (!im) {
        set.missing.push(n);
        return;
      }
      set.order.push(n);
      set.img[n] = plan.tint && (n === 'mid' || n === 'near') ? tinted(im, plan.tint) : im;
    });
    return set.order.length ? set : null;
  });
}

/** load (and cache) every layer of a spot for one mode */
export function loadLayerSet(spot: string, mode: VfMode): Promise<LayerSet | null> {
  const plan = modePlan(spot, mode);
  if (!plan) return Promise.resolve(null);
  const k = `${spot}:${mode}`;
  let p = setCache.get(k);
  if (!p) {
    p = buildSet(spot, mode, plan);
    setCache.set(k, p);
    void p.then((s) => {
      if (!s || s.missing.length) setCache.delete(k);
    });
  }
  return p;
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
 * 1:1 canvases (cheap even on a phone without GPU canvas); the originals stay for polaroids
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

/** draw the polaroid crop (the frame region) of a saved shot into a canvas; layers load lazily */
export function drawShot(canvas: HTMLCanvasElement, spot: string, shot: VfShot): Promise<boolean> {
  return loadLayerSet(spot, shot.m).then((set) => {
    const ctx = canvas.getContext('2d');
    if (!set || !ctx) return false;
    const f = frameRegion();
    const vc = viewCenter(spot, shot.z ?? 1, shot.o);
    drawScene(ctx, set, shot.o, { cx: vc[0], cy: vc[1], w: f.w / (shot.z ?? 1) }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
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

/** warm the cache for a spot (called when the player gets close); never throws */
export function prefetchSpot(spot: string, mode: VfMode): void {
  void loadLayerSet(spot, mode).catch(() => undefined);
}
