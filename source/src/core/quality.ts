/**
 * Rendering quality tier. Desktop keeps the approved full look; iOS / coarse-pointer devices get a lighter
 * budget that keeps the same style (reflections, bloom, tilt-shift, shadows) at lower cost.
 * `?quality=high` or `?quality=mobile` overrides the detection (for comparisons and tests).
 */
import * as THREE from 'three';
import { isCoarsePointer, isIOS } from './device';

export type QualityTier = 'high' | 'mobile';

export interface Quality {
  tier: QualityTier;
  /** re-render the water reflection every Nth frame (1 = every frame) */
  reflectorEvery: number;
  /** one combined tilt-shift pass (disc blur) instead of two separable full-screen passes */
  tiltCombined: boolean;
  /** bloom render-target scale relative to the drawing buffer */
  bloomScale: number;
  /** does the island terrain mesh cast shadows (it still receives them) */
  terrainCastShadow: boolean;
  shadowType: THREE.ShadowMapType;
  /** side (texels) of the baked shore / depth field the ocean shader samples */
  landFieldSize: number;
  /** ocean shader: number of travelling wave layers (4 desktop, 3 mobile) */
  waveLayers: number;
}

const DEMOTED_KEY = 'tao-quality-demoted';

/** `?quality=` in the URL: a person chose it, never auto-demote over it */
function explicitTier(): QualityTier | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search).get('quality');
  return q === 'high' || q === 'mobile' ? q : null;
}

/** S1.P: WebGL runs on the CPU (SwiftShader / llvmpipe / "software"): nothing but the light tier is usable */
export function softwareRenderer(): boolean {
  try {
    const gl = (document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|software/i.test(name);
  } catch {
    return false;
  }
}

function demotedBefore(): boolean {
  try {
    return localStorage.getItem(DEMOTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** S1.P: runtime pixel-ratio ceiling set by the auto-demote (null = no ceiling) */
export const runtime: { dprCap: number | null } = { dprCap: null };

/** the device pixel ratio the renderer should use: `base` unless the auto-demote capped it */
export function effectiveDpr(base: number): number {
  return runtime.dprCap ? Math.min(base, runtime.dprCap) : base;
}

function detectTier(): QualityTier {
  const q = explicitTier();
  if (q) return q;
  if (typeof window !== 'undefined' && (demotedBefore() || softwareRenderer())) {
    runtime.dprCap = 1;
    return 'mobile';
  }
  return isIOS() || isCoarsePointer() ? 'mobile' : 'high';
}

function make(tier: QualityTier): Quality {
  if (tier === 'mobile') {
    return { tier, reflectorEvery: 2, tiltCombined: true, bloomScale: 0.5, terrainCastShadow: false, shadowType: THREE.PCFShadowMap, landFieldSize: 768, waveLayers: 3 };
  }
  return { tier, reflectorEvery: 1, tiltCombined: false, bloomScale: 1, terrainCastShadow: true, shadowType: THREE.PCFSoftShadowMap, landFieldSize: 1024, waveLayers: 4 };
}

let cached: Quality | null = null;

export function quality(): Quality {
  if (!cached) cached = make(detectTier());
  return cached;
}

/**
 * S1.P: slow-machine auto-demote. Feed it the wall-clock time of every fully rendered explore frame; when the
 * median of the last 90 frames is over 50 ms it drops to the mobile tier and DPR 1 (once), and remembers that
 * for the next visit (localStorage `tao-quality-demoted`). Tier fields read at load time (water, post, terrain)
 * only change on the next load; the pixel ratio change is immediate (the caller applies `runtime.dprCap`).
 */
export class FrameMeter {
  private samples: number[] = [];
  private done = false;

  /** returns true once, when the machine should be demoted now */
  add(ms: number): boolean {
    if (this.done || ms > 1000) return false; // ignore tab-switch gaps
    this.samples.push(ms);
    if (this.samples.length > 90) this.samples.shift();
    if (this.samples.length < 90) return false;
    const sorted = [...this.samples].sort((a, b) => a - b);
    if (sorted[45] <= 50) return false;
    this.done = true;
    return demoteQuality();
  }
}

/** switch to the mobile tier and DPR 1 now; false when already there or when a person chose a tier in the URL */
export function demoteQuality(): boolean {
  if (explicitTier()) return false;
  if (quality().tier === 'mobile' && runtime.dprCap === 1) return false;
  cached = make('mobile');
  runtime.dprCap = 1;
  try {
    localStorage.setItem(DEMOTED_KEY, '1');
  } catch {
    /* private mode: only this session */
  }
  return true;
}
