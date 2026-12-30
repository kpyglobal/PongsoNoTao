/**
 * Rendering quality tiers: 高品質 ('high') / 標準 ('standard') / 順暢 ('smooth'),
 * with automatic device detection + slow-frame auto-downgrade ('auto') and a manual switch
 * persisted in localStorage['tao-quality-pref'].
 *
 * Every tier shares the exact same art and controls.
 * `?quality=high|standard|smooth` (and legacy `mobile`) overrides detection for comparisons and tests.
 */
import * as THREE from 'three';
import { isCoarsePointer, isIOS } from './device';

export type QualityTier = 'high' | 'standard' | 'smooth';
export type QualityPref = 'auto' | QualityTier;

export interface Quality {
  tier: QualityTier;
  pref: QualityPref;
  /** max device pixel ratio for this tier */
  dprCap: number;
  /** directional sun shadow map side (texels) */
  shadowMapSize: number;
  shadowType: THREE.ShadowMapType;
  /** does the island terrain mesh cast shadows (it still receives them) */
  terrainCastShadow: boolean;
  /** do near scattered rock chunks cast shadows (landmark sea stacks always cast) */
  rockCastShadow: boolean;
  /** planar water reflection render-target side (texels) */
  reflectorSize: number;
  /** re-render the water reflection every Nth frame (1 = every frame) */
  reflectorEvery: number;
  /** ocean shader: number of travelling wave layers (4 high, 3 standard, 2 smooth) */
  waveLayers: number;
  /** side (texels) of the baked shore / depth field the ocean shader samples */
  landFieldSize: number;
  /** soft bloom pass enabled */
  bloomEnabled: boolean;
  /** bloom render-target scale relative to the drawing buffer */
  bloomScale: number;
  /** tilt-shift depth blur enabled */
  tiltEnabled: boolean;
  /** one combined tilt-shift pass (disc blur) instead of two separable full-screen passes */
  tiltCombined: boolean;
  /** distance (m) within which scattered rock chunks use the 80-tri near mesh instead of 20-tri far mesh */
  rockNearDist: number;
  /** max distance (m) for scattered rock chunks (landmark rocks are never culled) */
  rockMaxDist: number;
  /** max distance (m) for flora chunks */
  floraMaxDist: number;
  /** fog distance multiplier (slightly nearer fog on smooth hides far LOD culling cleanly) */
  fogScale: number;
  /** close-zoom terrain micro-detail fade range [near, far] in metres, or null when off */
  groundNearDetail: [number, number] | null;
  /** max anisotropic filtering on terrain albedo */
  anisotropy: number;
  /** max decoded width (px) for 2D viewfinder layers (2048 full, 1024 phone-sized) */
  viewfinderMaxWidth: number;
  /** max concurrent background prefetch requests */
  prefetchConcurrency: number;
}

export const QUALITY_PREF_KEY = 'tao-quality-pref';
const DEMOTED_KEY = 'tao-quality-demoted';

function parseTier(raw: string | null): QualityTier | null {
  if (!raw) return null;
  if (raw === 'high') return 'high';
  if (raw === 'standard' || raw === 'mobile') return 'standard';
  if (raw === 'smooth' || raw === 'low') return 'smooth';
  return null;
}

/** `?quality=` in the URL: a person/test chose it, never auto-demote over it */
function explicitTier(): QualityTier | null {
  if (typeof window === 'undefined') return null;
  return parseTier(new URLSearchParams(window.location.search).get('quality'));
}

export function readQualityPref(): QualityPref {
  try {
    const raw = localStorage.getItem(QUALITY_PREF_KEY);
    if (raw === 'auto') return 'auto';
    return parseTier(raw) ?? 'auto';
  } catch {
    return 'auto';
  }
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

function lowEndPhone(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (!isCoarsePointer() && !isIOS()) return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 3) return true;
  if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) return true;
  return false;
}

/** runtime pixel-ratio ceiling set by software GL or auto-demote (null = use tier dprCap) */
export const runtime: { dprCap: number | null } = { dprCap: null };

/** the device pixel ratio the renderer should use, clamped by both tier and runtime cap */
export function effectiveDpr(base: number): number {
  const cap = Math.min(quality().dprCap, runtime.dprCap ?? Infinity);
  return Math.min(base, cap);
}

function detectAutoTier(): QualityTier {
  if (typeof window !== 'undefined' && (demotedBefore() || softwareRenderer())) {
    runtime.dprCap = 1;
    return 'smooth';
  }
  if (lowEndPhone()) return 'smooth';
  return isIOS() || isCoarsePointer() ? 'standard' : 'high';
}

function narrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return Math.min(window.innerWidth, window.innerHeight) <= 500;
}

function make(tier: QualityTier, pref: QualityPref): Quality {
  if (tier === 'smooth') {
    return {
      tier,
      pref,
      dprCap: 1.15,
      shadowMapSize: 512,
      shadowType: THREE.PCFShadowMap,
      terrainCastShadow: false,
      rockCastShadow: false,
      reflectorSize: 256,
      reflectorEvery: 4,
      waveLayers: 2,
      landFieldSize: 512,
      bloomEnabled: false,
      bloomScale: 0.5,
      tiltEnabled: false,
      tiltCombined: true,
      rockNearDist: 22,
      rockMaxDist: 95,
      floraMaxDist: 105,
      fogScale: 0.78,
      groundNearDetail: null,
      anisotropy: 2,
      viewfinderMaxWidth: 1024,
      prefetchConcurrency: 1,
    };
  }
  if (tier === 'standard') {
    return {
      tier,
      pref,
      dprCap: 1.5,
      shadowMapSize: 1024,
      shadowType: THREE.PCFShadowMap,
      terrainCastShadow: false,
      rockCastShadow: true,
      reflectorSize: 512,
      reflectorEvery: 2,
      waveLayers: 3,
      landFieldSize: 768,
      bloomEnabled: true,
      bloomScale: 0.5,
      tiltEnabled: true,
      tiltCombined: true,
      rockNearDist: 32,
      rockMaxDist: 150,
      floraMaxDist: 180,
      fogScale: 0.92,
      groundNearDetail: [10, 20],
      anisotropy: 4,
      viewfinderMaxWidth: narrowViewport() ? 1024 : 2048,
      prefetchConcurrency: 2,
    };
  }
  return {
    tier,
    pref,
    dprCap: isIOS() ? 1.5 : isCoarsePointer() ? 1.75 : 2,
    shadowMapSize: 2048,
    shadowType: THREE.PCFSoftShadowMap,
    terrainCastShadow: true,
    rockCastShadow: true,
    reflectorSize: 1024,
    reflectorEvery: 1,
    waveLayers: 4,
    landFieldSize: 1024,
    bloomEnabled: true,
    bloomScale: 1,
    tiltEnabled: true,
    tiltCombined: false,
    rockNearDist: 44,
    rockMaxDist: 999,
    floraMaxDist: 999,
    fogScale: 1,
    groundNearDetail: [19, 34],
    anisotropy: 16,
    viewfinderMaxWidth: 2048,
    prefetchConcurrency: 2,
  };
}

let cached: Quality | null = null;

function resolve(): Quality {
  const urlTier = explicitTier();
  if (urlTier) return make(urlTier, urlTier);
  const pref = readQualityPref();
  if (pref !== 'auto') {
    runtime.dprCap = null;
    return make(pref, pref);
  }
  return make(detectAutoTier(), 'auto');
}

export function quality(): Quality {
  if (!cached) cached = resolve();
  return cached;
}

/**
 * Persist a manual quality preference ('auto' | 'high' | 'standard' | 'smooth') and notify the game
 * to apply live changes immediately.
 */
export function writeQualityPref(pref: QualityPref): Quality {
  try {
    localStorage.setItem(QUALITY_PREF_KEY, pref);
    if (pref !== 'auto') localStorage.removeItem(DEMOTED_KEY);
  } catch {
    /* private mode */
  }
  runtime.dprCap = null;
  const tier = pref === 'auto' ? detectAutoTier() : pref;
  cached = make(tier, pref);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tao:quality-change', { detail: cached }));
  }
  return cached;
}

/**
 * S1.P: slow-machine auto-demote (only active in 'auto' mode without a URL override).
 * Feed it the wall-clock time of every fully rendered explore frame; when the median of the last 90 frames
 * is over 50 ms it drops one tier (high -> standard -> smooth + DPR 1) and remembers that for the next visit.
 */
export class FrameMeter {
  private samples: number[] = [];

  /** returns true when the machine was demoted */
  add(ms: number): boolean {
    if (ms > 1000) return false; // ignore tab-switch gaps
    if (explicitTier() || readQualityPref() !== 'auto') return false;
    this.samples.push(ms);
    if (this.samples.length > 90) this.samples.shift();
    if (this.samples.length < 90) return false;
    const sorted = [...this.samples].sort((a, b) => a - b);
    if (sorted[45] <= 50) return false;
    this.samples.length = 0;
    return demoteQuality();
  }
}

/** step down one tier in auto mode; false when already at smooth + DPR 1 or manually chosen */
export function demoteQuality(): boolean {
  if (explicitTier() || readQualityPref() !== 'auto') return false;
  const cur = quality();
  if (cur.tier === 'smooth' && runtime.dprCap === 1) return false;
  const next: QualityTier = cur.tier === 'high' ? 'standard' : 'smooth';
  if (next === 'smooth') runtime.dprCap = 1;
  cached = make(next, 'auto');
  try {
    if (next === 'smooth') localStorage.setItem(DEMOTED_KEY, '1');
  } catch {
    /* private mode */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tao:quality-change', { detail: cached }));
  }
  return true;
}
