/**
 * Scene texture repaint: small seamless watercolor tiles for the ground / sand / roads (terrain detail map),
 * plastered and painted concrete-house walls, weathered harbour concrete (breakwater, quay, tetrapods) and
 * corrugated sheet roofs.
 *
 * Per-tier resolution keeps GPU texture memory light on mid / low-end phones:
 *   high 256 px, standard 128 px, smooth 64 px. ?sceneTier=high|standard|smooth overrides the tier for testing.
 * The procedural canvas textures stay as the immediate fallback until the painted tiles have loaded.
 */
import * as THREE from 'three';
import { assetUrl } from '../core/paths';
import { quality, softwareRenderer, type Quality } from '../core/quality';

export type SceneTier = 'high' | 'standard' | 'smooth';

export const SCENE_TIER_SIZE: Record<SceneTier, number> = { high: 256, standard: 128, smooth: 64 };

function isTier(q: unknown): q is SceneTier {
  return q === 'high' || q === 'standard' || q === 'smooth';
}

export function sceneTier(): SceneTier {
  if (typeof window !== 'undefined') {
    const q = new URLSearchParams(window.location.search).get('sceneTier');
    if (isTier(q)) return q;
  }
  // The three-tier quality settings (also used when merged with the performance line) decide on their own.
  const q = quality() as Quality & { pref?: string };
  const tier: string = q.tier;
  if (q.pref !== undefined && isTier(tier)) return tier;
  if (softwareRenderer()) return 'smooth';
  try {
    if (localStorage.getItem('tao-quality-demoted') === '1') return 'smooth';
  } catch {
    /* private mode */
  }
  return tier === 'mobile' || tier === 'standard' ? 'standard' : tier === 'smooth' ? 'smooth' : 'high';
}

type Slot = 'ground' | 'plaster' | 'concrete' | 'roof';
const EXT: Record<Slot, string> = { ground: 'png', plaster: 'webp', concrete: 'webp', roof: 'webp' };

const targets = new Map<Slot, Set<THREE.Texture>>();
const loaded = new Map<Slot, HTMLImageElement>();
const sources = new Map<HTMLImageElement, THREE.Source>();
let started: Promise<void> | null = null;
let currentTier: SceneTier | null = null;
let generation = 0;

/** 0 = original opaque procedural ground (roads from blue), 1 = painted ground (roads from alpha) */
export const paintedGround = { value: 0 };

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('scene texture failed: ' + url));
    img.src = url;
  });
}

function apply(slot: Slot, t: THREE.Texture, img: HTMLImageElement): void {
  if (t.image === img) return;
  // WebGL2 texture storage is immutable: release the previous allocation before using a different size.
  t.dispose();
  let src = sources.get(img);
  if (!src) sources.set(img, (src = new THREE.Source(img)));
  // terrainDetail and terrainFine use the same painted tile at different UV scales: one GPU texture for both
  t.source = src;
  t.needsUpdate = true;
  if (slot === 'ground') paintedGround.value = 1;
}

function loadTier(tier: SceneTier): Promise<void> {
  currentTier = tier;
  const gen = ++generation;
  return Promise.all(
    (Object.keys(EXT) as Slot[]).map(async (slot) => {
      try {
        const img = await loadImage(assetUrl('assets/scene/' + slot + '_' + tier + '.' + EXT[slot]));
        if (gen !== generation) return;
        const old = loaded.get(slot);
        loaded.set(slot, img);
        for (const t of targets.get(slot) ?? []) apply(slot, t, img);
        if (old && old !== img) sources.delete(old);
      } catch {
        /* keep the current texture (procedural fallback on first load) */
      }
    }),
  ).then(() => undefined);
}

function start(): Promise<void> {
  if (started) return started;
  started = loadTier(sceneTier());
  if (typeof window !== 'undefined') {
    window.addEventListener('tao:quality-change', () => {
      const next = sceneTier();
      if (next !== currentTier) started = loadTier(next);
    });
  }
  return started;
}

/** register a procedural texture to be repainted by the given tile once it has loaded */
export function paintLater<T extends THREE.Texture>(slot: Slot, t: T): T {
  let set = targets.get(slot);
  if (!set) targets.set(slot, (set = new Set()));
  set.add(t);
  const img = loaded.get(slot);
  if (img) apply(slot, t, img);
  void start();
  return t;
}

/** resolves when the painted tiles are in place (or failed and the fallback stays) */
export function sceneTexturesReady(): Promise<void> {
  return start();
}
