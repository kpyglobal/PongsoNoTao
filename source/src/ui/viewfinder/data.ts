/**
 * S5 6.1-6.4: viewfinder data + pure geometry (no DOM). Everything per spot lives in spots.json (art ids, layer files,
 * night pair + tint); nothing here knows a world position. Art is DRAFT: swap files or edit the JSON paths.
 */
import RAW from './spots.json';

export type VfMode = 'day' | 'night';
export type LayerName = 'far' | 'mid' | 'near' | 'single';
export const LAYER_ORDER: LayerName[] = ['far', 'mid', 'near', 'single'];

export interface VfModePlan {
  /** layer files relative to the data base (missing layer = not painted, e.g. ps_p08 near) */
  far?: string;
  mid?: string;
  near?: string;
  single?: string;
  /** runtime multiply tint (rgb 0..1) for the borrowed day mid/near of a night view */
  tint?: [number, number, number];
}

export interface VfSpotDef {
  kind: 'parallax' | 'single';
  defaultMode: VfMode;
  day?: VfModePlan;
  night?: VfModePlan;
  /** optional hand-set start offset (otherwise derived from the spot id) */
  start?: [number, number];
  /** optional hand-set start zoom (otherwise 1, the widest view); used with `start` so the player must search AND zoom */
  startZoom?: number;
  /** optional per-spot reference offset (the "aligned" composition); default [0, 0] */
  target?: [number, number];
  /** the zoom of the expected shot framing (1 = widest); omitted = VF.defaultTargetZoom */
  targetZoom?: number;
  /**
   * where the subject sits in the painting, normalised 0..1 of the layer (x, y); the view centres on it (clamped so the
   * far layer never shows its edge). Omitted = the frame centre, exactly the unfocused view.
   */
  focus?: [number, number];
}

export interface VfData {
  base: string;
  layer: { w: number; h: number };
  parallax: Record<LayerName, number>;
  yFactor: number;
  scale: number;
  /** how far the player offset may go on each axis (offset units; targets and starts stay inside +-1) */
  range: { yaw: number; pitch: number };
  /** view zoom limits (1 = widest view, the whole layer width) */
  zoom: { min: number; max: number };
  /** target zoom used by a spot that omits its own */
  defaultTargetZoom: number;
  frame: { cx: number; cy: number; w: number; aspect: number };
  tolerance: number;
  tolerRelease: number;
  spots: Record<string, VfSpotDef>;
}

export const VF = RAW as unknown as VfData;
/** the look range as x (yaw, left / right) and y (pitch, up / down) offset limits */
export const RANGE = { x: VF.range.yaw, y: VF.range.pitch };

/** crop parameters saved with a photo: spot, alignment offsets and day/night (never pixels) */
export interface VfShot {
  o: [number, number];
  m: VfMode;
  /** zoom of the shot; left out when the view was at the widest setting (1) */
  z?: number;
}

export function hasViewfinder(spot: string): boolean {
  return !!VF.spots[spot];
}

export function spotDef(spot: string): VfSpotDef | null {
  return VF.spots[spot] ?? null;
}

/** the mode a spot is shot in: the spot's own default unless the other mode exists and was asked for */
export function resolveMode(spot: string, want?: VfMode): VfMode {
  const d = VF.spots[spot];
  if (!d) return want ?? 'day';
  if (want && d[want]) return want;
  return d.defaultMode;
}

export function modePlan(spot: string, mode: VfMode): VfModePlan | null {
  return VF.spots[spot]?.[mode] ?? null;
}

/** layer names this plan really has, back to front */
export function planLayers(p: VfModePlan): LayerName[] {
  return LAYER_ORDER.filter((l) => !!p[l]);
}

export function layerUrl(rel: string): string {
  return `${VF.base}/${rel}`;
}

/** every file a spot needs for one mode (for prefetch / checks) */
export function planFiles(p: VfModePlan): string[] {
  return planLayers(p).map((l) => p[l] as string);
}

/** deterministic 0..1 hash of a string */
function hash01(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * The offset the player starts at: the spot's hand-set `start` (kept exactly, inside the look range), else random-looking
 * but fixed per spot id (inside +-1), clearly outside the tolerance.
 */
export function startOffset(spot: string): [number, number] {
  const d = VF.spots[spot];
  if (d?.start) return clampOffset([d.start[0], d.start[1]]);
  const tgt = d?.target ?? [0, 0];
  const a = hash01(spot, 1) * Math.PI * 2;
  const r = 0.45 + hash01(spot, 2) * 0.3; // 0.45 .. 0.75 of the full range
  return [clamp(tgt[0] + Math.cos(a) * r), clamp(tgt[1] + Math.sin(a) * r * 0.6)];
}

/** the zoom the player starts at: the spot's hand-set `startZoom` (inside the zoom limits), else 1 (widest) */
export function startZoom(spot: string): number {
  const z = VF.spots[spot]?.startZoom;
  return typeof z === 'number' && Number.isFinite(z) ? clampZoom(z) : 1;
}

export function targetOffset(spot: string): [number, number] {
  return VF.spots[spot]?.target ?? [0, 0];
}

export const clamp = (v: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, v));

/** view units a focused view stays away from the outermost rim of every layer (art at the very edge of a layer is not reliable) */
const FOCUS_EDGE_PAD = 16;

/**
 * The view centre (layer px, same units as frameRegion() / layerShift) for a spot at zoom z and player offset o.
 * Without a focus it is the frame centre. With one it is the focus point as painted (the layers are drawn at VF.scale
 * about the layer centre), clamped so the visible region stays inside EVERY layer at this offset: layer k spans
 * (n/2)(1-S) + shift_k .. (n/2)(1+S) + shift_k, and the far layer never shifts. At the target offset the shifts are
 * small, so the subject can sit well off-centre; at a pan extreme the near layer has moved and the view is pushed back
 * so no layer edge or cut-out seam shows. The centre therefore glides with the zoom and the pan, continuously. One
 * place for the live view, the polaroid / album crop and the dashed guide.
 */
export function viewCenter(spot: string, z: number, o: [number, number]): [number, number] {
  const fr = frameRegion();
  const f = VF.spots[spot]?.focus;
  if (!f) return [fr.cx, fr.cy];
  const S = VF.scale;
  const zz = clampZoom(z);
  const shifts = (['far', 'mid', 'near'] as LayerName[]).map((k) => layerShift(k, o));
  const out: [number, number] = [0, 0];
  [VF.layer.w, VF.layer.h].forEach((n, i) => {
    const maxS = Math.max(0, ...shifts.map((sh) => sh[i]));
    const minS = Math.min(0, ...shifts.map((sh) => sh[i]));
    const lo = (n / 2) * (1 - S) + n / 2 / zz + maxS + FOCUS_EDGE_PAD; // every layer must still reach the view's left / top edge
    const hi = (n / 2) * (1 + S) - n / 2 / zz + minS - FOCUS_EDGE_PAD;
    out[i] = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, f[i] * n * S + (n / 2) * (1 - S)));
  });
  return out;
}

/** zoom of the expected shot framing for a spot (inside the zoom limits) */
export function targetZoom(spot: string): number {
  const z = VF.spots[spot]?.targetZoom ?? VF.defaultTargetZoom ?? 1.4;
  return clamp(Number.isFinite(z) ? z : 1.4, VF.zoom.min, VF.zoom.max);
}

/**
 * The expected shot framing drawn in CURRENT window coordinates (px, origin = painted window top-left), derived from the
 * PHOTO WINDOW `win` (the bright capture rectangle, same px), not from the painted window.
 * Size = photo window * (z / targetZoom): same aspect as the photo window; smaller below the target zoom, equal at it,
 * bigger above it.
 * Centre = photo window centre + (target view centre - current view centre + current pan - target pan as painted shift),
 * scaled by s * z (layer px -> window px).
 */
export function targetFrame(
  spot: string,
  o: [number, number],
  z: number,
  win: { x: number; y: number; w: number; h: number },
  s: number,
): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const tz = targetZoom(spot);
  const r = z / tz;
  const [ax, ay] = layerShift('near', o);
  const [bx, by] = layerShift('near', targetOffset(spot));
  const [vx, vy] = viewCenter(spot, z, o);
  const [tx, ty] = viewCenter(spot, tz, targetOffset(spot));
  const cx = win.x + win.w / 2 + (tx - vx + ax - bx) * s * z;
  const cy = win.y + win.h / 2 + (ty - vy + ay - by) * s * z;
  const w = win.w * r;
  const h = win.h * r;
  return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
}

/** focus blur model: sharp inside the tolerance (ratio either way), then a smooth ramp to a capped max */
export const FOCUS = {
  /** sharp while z / targetZoom is within [1 / tolerance, tolerance] (log-ratio band, +-25 %) */
  tolerance: 1.25,
  /** log-ratio distance beyond the tolerance at which the blur is at its max */
  span: 0.55,
  /** max blur in CSS px (1x device px scale) */
  maxPx: 3.5,
  /** the CSS value only changes in steps of this many px (cheap: few style updates while pinching) */
  step: 0.25,
};

/** blur in CSS px for a zoom against its target: exactly 0 inside the tolerance, monotonic in |ln(z/target)|, capped */
export function focusBlur(z: number, target: number): number {
  if (!(z > 0) || !(target > 0)) return 0;
  const d = Math.abs(Math.log(z / target)) - Math.log(FOCUS.tolerance);
  if (d <= 0) return 0;
  const t = Math.min(1, d / FOCUS.span);
  const sm = t * t * (3 - 2 * t); // smoothstep
  return Math.min(FOCUS.maxPx, Math.round((sm * FOCUS.maxPx) / FOCUS.step) * FOCUS.step);
}

/** keep a player offset inside the look range (wider than the +-1 of the targets, so the view can really roam) */
export function clampOffset(o: [number, number]): [number, number] {
  return [clamp(o[0], -RANGE.x, RANGE.x), clamp(o[1], -RANGE.y, RANGE.y)];
}

export function clampZoom(z: number): number {
  return clamp(Number.isFinite(z) ? z : 1, VF.zoom.min, VF.zoom.max);
}

/** layer shift in layer pixels for a player offset p in [-1, 1] (x, y) */
export function layerShift(layer: LayerName, o: [number, number]): [number, number] {
  const k = VF.parallax[layer] ?? 0;
  return [-o[0] * k * VF.layer.w, -o[1] * k * VF.layer.h * VF.yFactor];
}

/** biggest shift (px) a layer can reach (at the look range limits), and the margin its zoom leaves on each side: margin >= shift means no edge shows */
export function edgeMargin(layer: LayerName): { shiftX: number; shiftY: number; marginX: number; marginY: number } {
  const [sx, sy] = layerShift(layer, [RANGE.x, RANGE.y]);
  return {
    shiftX: Math.abs(sx),
    shiftY: Math.abs(sy),
    marginX: ((VF.scale - 1) / 2) * VF.layer.w,
    marginY: ((VF.scale - 1) / 2) * VF.layer.h,
  };
}

/** distance of the offset from the target, in normalised units */
export function alignDist(spot: string, o: [number, number]): number {
  const t = targetOffset(spot);
  return Math.hypot(o[0] - t[0], (o[1] - t[1]) / 0.6);
}

/**
 * zoom band of "aligned" (ratio of the zoom to the spot's target zoom, either way): enter inside `enter`, once aligned
 * stay aligned until `release`. `enter` sits inside the focus-blur free zone (FOCUS.tolerance), and `release` is so
 * close to it that the blur is still 0 there (it is quantised in FOCUS.step), so an aligned view is always sharp.
 */
export const ALIGN_ZOOM = { enter: 1.2, release: 1.3 };

/** the direction (pan) part of "aligned": inside the tolerance, or the release radius once aligned (no flicker) */
export function panAligned(spot: string, o: [number, number], was = false): boolean {
  return alignDist(spot, o) <= (was ? VF.tolerRelease : VF.tolerance);
}

/** the zoom part of "aligned": |ln(z / targetZoom)| inside the enter band (the release band once aligned) */
export function zoomAligned(spot: string, z: number, was = false): boolean {
  return Math.abs(Math.log(z / targetZoom(spot))) <= Math.log(was ? ALIGN_ZOOM.release : ALIGN_ZOOM.enter);
}

/** which way the zoom has to go to line up with the target zoom: 'in' (zoom in more), 'out', or null (close enough) */
export function zoomAdvice(spot: string, z: number): 'in' | 'out' | null {
  if (zoomAligned(spot, z)) return null;
  return z < targetZoom(spot) ? 'in' : 'out';
}

/**
 * aligned = pan inside the tolerance AND zoom inside the band of the target zoom; once aligned both stay aligned until
 * their release limits (no flicker). Free single-layer views are always aligned.
 */
export function isAligned(spot: string, o: [number, number], z: number, was = false): boolean {
  const d = VF.spots[spot];
  if (!d) return true;
  if (d.kind === 'single') return true; // nothing to line up: a free composition
  return panAligned(spot, o, was) && zoomAligned(spot, z, was);
}

/** view region (layer px) of the polaroid frame: centre + width; height from the aspect */
export function frameRegion(): { cx: number; cy: number; w: number; h: number } {
  const w = VF.frame.w * VF.layer.w;
  return { cx: VF.frame.cx * VF.layer.w, cy: VF.frame.cy * VF.layer.h, w, h: w / VF.frame.aspect };
}

/** tolerant parse of saved crop params; anything odd → null (so a bad save never breaks the album) */
export function parseShot(v: unknown): VfShot | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const o = r.o;
  if (!Array.isArray(o) || o.length !== 2 || !o.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (r.m !== 'day' && r.m !== 'night') return null;
  const [ox, oy] = clampOffset([o[0] as number, o[1] as number]);
  const z = typeof r.z === 'number' && Number.isFinite(r.z) ? clampZoom(r.z) : 1;
  return z > 1 ? { o: [ox, oy], m: r.m, z } : { o: [ox, oy], m: r.m };
}
