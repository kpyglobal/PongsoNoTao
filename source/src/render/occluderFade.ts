/**
 * See-through trees and roofs: anything tall that stands between the camera and the party fades to ~30% (screen-door
 * dither, so the instanced forest stays one draw call with no sorting and no per-object materials).
 *
 * `attachOccluderFade(material, 'billboard')` is for the instanced flora sprites: per instance (every vertex of a
 * billboard gets the same value) it asks "does the camera → target line pass through this sprite's quad?" in view space.
 * `attachOccluderFade(material, 'capsule')` is for ordinary meshes (houses, roofs, walls): per fragment, anything inside
 * a capsule around the camera → target segment (and clearly nearer the camera than the party) gets the dither.
 * Both chain onto the material's own onBeforeCompile. `updateOccluderFade(...)` only feeds two vec3 uniforms and eases
 * the effect on / off; no CPU work per object, nothing allocated per frame.
 */
import * as THREE from 'three';

/** sprites shorter than this are never faded (grass, bushes, flowers); trees and palms are ≥ 2 */
const MIN_SPRITE_H = 1.6;
/** coverage that is left of an occluding sprite (0.3 = ~30% of its pixels stay) */
const KEEP = 0.3;

/** radius (world units) of the see-through tube around the camera → party line for houses and roofs */
const TUBE_R = 2.2;

const U = {
  uOccCam: { value: new THREE.Vector3() },
  uOccTarget: { value: new THREE.Vector3() },
  uOccOn: { value: 0 },
};

/** call once per instanced mesh material (after its own onBeforeCompile is set); keep customProgramCacheKey unique */
export function attachOccluderFade(mat: THREE.Material, mode: 'billboard' | 'capsule' = 'billboard'): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    prev?.call(mat, sh, renderer);
    sh.uniforms.uOccCam = U.uOccCam;
    sh.uniforms.uOccTarget = U.uOccTarget;
    sh.uniforms.uOccOn = U.uOccOn;
    if (mode === 'capsule') {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vOccW;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          { vec4 ow = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            ow = instanceMatrix * ow;
          #endif
            vOccW = (modelMatrix * ow).xyz; }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uOccCam; uniform vec3 uOccTarget; uniform float uOccOn; varying vec3 vOccW;`)
        .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
          if (uOccOn > 0.001) {
            vec3 ab = uOccTarget - uOccCam;
            float len = length(ab);
            float tt = clamp(dot(vOccW - uOccCam, ab) / (len * len), 0.0, 1.0);
            float dd = distance(vOccW, uOccCam + ab * tt);
            float beam = (1.0 - smoothstep(${(TUBE_R * 0.6).toFixed(2)}, ${TUBE_R.toFixed(2)}, dd)) * smoothstep(1.8, 3.4, (1.0 - tt) * len) * smoothstep(0.5, 2.0, tt * len)
              * smoothstep(-0.7, -0.2, vOccW.y - uOccTarget.y); // floors and plaza slabs at the party's feet stay solid
            float keep = mix(1.0, ${KEEP.toFixed(2)}, beam * uOccOn);
            if (keep < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > keep) discard;
          }`);
      return;
    }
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
  mat.customProgramCacheKey = () => `${key ? key() : ''}|occ-fade-${mode}-v1`;
}

/** per frame: where the party is (look target, world space) and whether the fade applies (normal play only) */
export function updateOccluderFade(dt: number, cam: THREE.Vector3, tx: number, ty: number, tz: number, enabled: boolean): void {
  U.uOccCam.value.copy(cam);
  U.uOccTarget.value.set(tx, ty, tz);
  const on = U.uOccOn;
  const goal = enabled ? 1 : 0;
  on.value += (goal - on.value) * (1 - Math.exp(-dt * 5));
  if (Math.abs(on.value - goal) < 0.004) on.value = goal;
}

export function occluderFadeState(): { on: number } {
  return { on: U.uOccOn.value };
}
