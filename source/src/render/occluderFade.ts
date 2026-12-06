/**
 * See-through trees: a tall billboard that stands between the camera and the party fades to ~30% (screen-door
 * dither, so the instanced forest stays one draw call with no sorting and no per-tree materials).
 *
 * `attachOccluderFade(material)` chains onto an InstancedMesh material's onBeforeCompile and adds, per instance
 * (every vertex of a billboard gets the same value): is the camera → target line passing through this sprite? The test
 * is done in view space against the sprite's own quad, so it follows the camera every frame without any CPU work.
 * `updateOccluderFade(...)` just feeds two vec3 uniforms and eases the effect on / off. Cost: ~25 ALU per vertex and
 * one dither compare per fragment; nothing is allocated per frame.
 */
import * as THREE from 'three';

/** sprites shorter than this are never faded (grass, bushes, flowers); trees and palms are ≥ 2 */
const MIN_SPRITE_H = 1.6;
/** coverage that is left of an occluding sprite (0.3 = ~30% of its pixels stay) */
const KEEP = 0.3;

const U = {
  uOccTarget: { value: new THREE.Vector3() },
  uOccOn: { value: 0 },
};

/** call once per instanced mesh material (after its own onBeforeCompile is set); keep customProgramCacheKey unique */
export function attachOccluderFade(mat: THREE.Material): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    prev?.call(mat, sh, renderer);
    sh.uniforms.uOccTarget = U.uOccTarget;
    sh.uniforms.uOccOn = U.uOccOn;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uOccTarget; uniform float uOccOn; varying float vOccKeep;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vOccKeep = 1.0;
        #ifdef USE_INSTANCING
        if (uOccOn > 0.001) {
          float oSy = length(instanceMatrix[1].xyz);
          if (oSy > ${MIN_SPRITE_H.toFixed(2)}) {
            float oSx = length(instanceMatrix[0].xyz);
            vec3 oc = (viewMatrix * vec4(instanceMatrix[3].xyz + vec3(0.0, oSy * 0.5, 0.0), 1.0)).xyz; // sprite centre, view space
            vec3 ot = (viewMatrix * vec4(uOccTarget, 1.0)).xyz;                                        // what must stay visible
            float gap = oc.z - ot.z;                      // > 0: the sprite is nearer the camera than the target
            if (gap > 0.3 && oc.z < -0.5 && ot.z < -0.5) {
              float k = oc.z / ot.z;                      // slide the target onto the sprite's plane
              vec2 d = abs(ot.xy * k - oc.xy);
              float n = max(d.x / (oSx * 0.36 + 0.9 * k), d.y / (oSy * 0.5 + 1.3 * k));
              float occ = (1.0 - smoothstep(0.75, 1.0, n)) * smoothstep(0.3, 1.8, gap);
              vOccKeep = mix(1.0, ${KEEP.toFixed(2)}, occ * uOccOn);
            }
          }
        }
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vOccKeep;`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        if (vOccKeep < 0.999) {
          float dth = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (dth > vOccKeep) discard;
        }`);
  };
  const key = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${key ? key() : ''}|occ-fade-v1`;
}

/** per frame: where the party is (look target, world space) and whether the fade applies (normal play only) */
export function updateOccluderFade(dt: number, tx: number, ty: number, tz: number, enabled: boolean): void {
  U.uOccTarget.value.set(tx, ty, tz);
  const on = U.uOccOn;
  const goal = enabled ? 1 : 0;
  on.value += (goal - on.value) * (1 - Math.exp(-dt * 5));
  if (Math.abs(on.value - goal) < 0.004) on.value = goal;
}

export function occluderFadeState(): { on: number } {
  return { on: U.uOccOn.value };
}
