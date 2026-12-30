/**
 * Soft night halo around the character sprites (player party + NPCs) so they read against the dark scene.
 * One shared uniform for every sprite material (entities/billboard.ts hooks it into its shader);
 * strength follows PERIOD_LOOK.glow and CHARACTER_GLOW in styleConfig.ts.
 */
import * as THREE from 'three';
import { CHARACTER_GLOW } from './styleConfig';

/** rgb = halo colour, a = halo opacity (0 = off) */
export const uCharGlow = { value: new THREE.Vector4(1, 1, 1, 0) };
/** x = halo width (texels), y = rim brightening */
export const uCharGlowShape = { value: new THREE.Vector2(CHARACTER_GLOW.px, 0) };

export function setCharacterGlow(k: number): void {
  const c = new THREE.Color(CHARACTER_GLOW.color);
  uCharGlow.value.set(c.r, c.g, c.b, CHARACTER_GLOW.strength * k);
  uCharGlowShape.value.set(CHARACTER_GLOW.px, CHARACTER_GLOW.rim * k);
}

/**
 * HD-2D (?hd2d=1): time-of-day light on character sprites (party + NPCs).
 * rgb = light colour x brightness (multiplies the sprite), a = rim-light strength.
 * Default (1,1,1,0) leaves the non-HD look untouched.
 */
export const uCharLight = { value: new THREE.Vector4(1, 1, 1, 0) };
/** rgb = rim colour */
export const uCharRim = { value: new THREE.Vector3(1, 0.95, 0.85) };

const HD_LIGHT: Record<string, { light: string; rim: string; rimK: number }> = {
  dawn:  { light: '#ffdcc4', rim: '#ffc49a', rimK: 0.35 },
  day:   { light: '#ffffff', rim: '#fff4dc', rimK: 0.22 },
  dusk:  { light: '#f2b48f', rim: '#ff9a5a', rimK: 0.5 },
  night: { light: '#7f8cb8', rim: '#9fb4ff', rimK: 0.3 },
};

export function setCharacterLight(period: string, on: boolean): void {
  if (!on) { uCharLight.value.set(1, 1, 1, 0); return; }
  const p = HD_LIGHT[period] ?? HD_LIGHT.day;
  const c = new THREE.Color(p.light);
  const r = new THREE.Color(p.rim);
  uCharLight.value.set(c.r, c.g, c.b, p.rimK);
  uCharRim.value.set(r.r, r.g, r.b);
}
