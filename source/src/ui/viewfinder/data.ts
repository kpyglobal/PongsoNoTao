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
  /** optional per-spot reference offset (the "aligned" composition); default [0, 0] */
  target?: [number, number];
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

/** the offset the player starts at: random-looking but fixed per spot id; sits clearly outside the tolerance */
export function startOffset(spot: string): [number, number] {
  const d = VF.spots[spot];
  if (d?.start) return d.start;
  const tgt = d?.target ?? [0, 0];
  const a = hash01(spot, 1) * Math.PI * 2;
  const r = 0.45 + hash01(spot, 2) * 0.3; // 0.45 .. 0.75 of the full range
  return [clamp(tgt[0] + Math.cos(a) * r), clamp(tgt[1] + Math.sin(a) * r * 0.6)];
}

export function targetOffset(spot: string): [number, number] {
  return VF.spots[spot]?.target ?? [0, 0];
}

export const clamp = (v: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, v));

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

/** aligned inside the tolerance; once aligned stays aligned until the release radius (no flicker) */
export function isAligned(spot: string, o: [number, number], was = false): boolean {
  const d = VF.spots[spot];
  if (!d) return true;
  if (d.kind === 'single') return true; // nothing to line up: a free composition
  return alignDist(spot, o) <= (was ? VF.tolerRelease : VF.tolerance);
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
