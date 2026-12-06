/**
 * See-through trees and roofs: anything tall that stands between the camera and the party fades to a light veil
 * (~18% of its pixels stay, 4×4 Bayer screen-door). The instanced forest stays one draw call with no sorting and no
 * per-object materials. Kept pixels keep their original colour (the dither only discards; it does not darken, tint or
 * premultiply). The watercolor pass is told about those pixels through the colour target's alpha so its ink / pooling
 * does not outline every hole and turn the veil into a dark blob (see stylize.ts).
 *
 * `attachOccluderFade(material, 'billboard')` is for the instanced flora sprites: per instance (every vertex of a
 * billboard gets the same value) it asks "does the camera → target line pass near this sprite?" in view space. The test
 * is a little larger than the quad so a neighbour tree beside the line also fades; it still falls off quickly so the
 * rest of the forest stays solid.
 * `attachOccluderFade(material, 'capsule')` is for ordinary meshes (houses, roofs, walls): per fragment, anything inside
 * a capsule around the camera → target segment (and clearly nearer the camera than the party) gets the dither.
 * Both chain onto the material's own onBeforeCompile. `updateOccluderFade(...)` only feeds two vec3 uniforms and eases
 * the effect on / off; no CPU work per object, nothing allocated per frame.
 */
import * as THREE from 'three';

/** sprites shorter than this are never faded (grass, bushes, flowers); trees and palms are ≥ 2 */
const MIN_SPRITE_H = 1.6;
/** coverage left of an occluding sprite (3 of 16 Bayer cells ≈ 18%) */
const KEEP = 3 / 16;

/** radius (world units) of the see-through tube around the camera → party line for houses and roofs */
const TUBE_R = 2.6;

/**
 * Stable 4×4 Bayer in physical screen pixels (no time, so it never shimmers). Threshold is in (0, 1]; a fragment
 * stays when the value is below `keep`.
 */
const BAYER_GLSL = /* glsl */ `
float occBayer(vec2 fc) {
  int x = int(mod(floor(fc.x), 4.0));
  int y = int(mod(floor(fc.y), 4.0));
  float m = 0.0;
  if (y == 0) m = x == 0 ? 0.0 : x == 1 ? 8.0 : x == 2 ? 2.0 : 10.0;
  else if (y == 1) m = x == 0 ? 12.0 : x == 1 ? 4.0 : x == 2 ? 14.0 : 6.0;
  else if (y == 2) m = x == 0 ? 3.0 : x == 1 ? 11.0 : x == 2 ? 1.0 : 9.0;
  else m = x == 0 ? 15.0 : x == 1 ? 7.0 : x == 2 ? 13.0 : 5.0;
  return (m + 0.5) / 16.0;
}
// 0.07 flags a kept fade pixel in tColor.a so the paint pass can skip ink / pooling on the veil (not a real opacity)
const float OCC_ALPHA_FLAG = 0.07;
`;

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
          uniform vec3 uOccCam; uniform vec3 uOccTarget; uniform float uOccOn; varying vec3 vOccW;
          ${BAYER_GLSL}`)
        .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
          if (uOccOn > 0.001) {
            vec3 ab = uOccTarget - uOccCam;
            float len = length(ab);
            float tt = clamp(dot(vOccW - uOccCam, ab) / (len * len), 0.0, 1.0);
            float dd = distance(vOccW, uOccCam + ab * tt);
            float beam = (1.0 - smoothstep(${(TUBE_R * 0.55).toFixed(2)}, ${TUBE_R.toFixed(2)}, dd)) * smoothstep(1.8, 3.4, (1.0 - tt) * len) * smoothstep(0.5, 2.0, tt * len)
              * smoothstep(-0.7, -0.2, vOccW.y - uOccTarget.y); // floors and plaza slabs at the party's feet stay solid
            float keep = mix(1.0, ${KEEP.toFixed(4)}, beam * uOccOn);
            if (keep < 0.999) {
              if (occBayer(gl_FragCoord.xy) > keep) discard;
              diffuseColor.a = OCC_ALPHA_FLAG; // original rgb stays; paint uses this so ink does not darken the veil
            }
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
              // a little larger than the quad: the tree on the line and its immediate neighbour fade, not the whole stand
              float rx = oSx * 0.55 + 1.35 + 0.9 * k;
              float ry = oSy * 0.62 + 1.55 + 0.9 * k;
              float n = max(d.x / rx, d.y / ry);
              float occ = (1.0 - smoothstep(0.62, 1.12, n)) * smoothstep(0.3, 1.8, gap);
              vOccKeep = mix(1.0, ${KEEP.toFixed(4)}, occ * uOccOn);
            }
          }
        }
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vOccKeep;
        ${BAYER_GLSL}`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        if (vOccKeep < 0.999) {
          if (occBayer(gl_FragCoord.xy) > vOccKeep) discard;
          diffuseColor.a = OCC_ALPHA_FLAG; // kept pixels keep their colour; only coverage changes
        }`);
  };
  const key = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${key ? key() : ''}|occ-fade-${mode}-v2`;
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

/** test hook: snap the fade fully on or off (screenshots / checks) */
export function snapOccluderFade(on: boolean): void {
  U.uOccOn.value = on ? 1 : 0;
}
