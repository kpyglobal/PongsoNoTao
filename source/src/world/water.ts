/**
 * Translucent reef-to-cobalt ocean with real-time planar reflections.
 * Three's Reflector owns the oblique mirrored camera/render target; our shader
 * adds depth-baked turquoise reefs, fine ripples, foam, sun glints & caustics.
 */
import * as THREE from 'three';
import { seasonLook, applyMix } from '../render/look';
import { worldStyle } from '../render/stylize';
import { WATER } from '../render/styleConfig';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { LightPreset, Period, Season } from '../core/timeSeason';
import { yieldIfBusy } from '../core/frame';
import { quality } from '../core/quality';
import { reflectHooks } from '../render/reflectHooks';
import { fbm } from './height';
import { FACILITIES } from './layout';

function smoothstep01(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const vert = /* glsl */ `
  #include <common>
  #include <shadowmap_pars_vertex>
  uniform mat4 textureMatrix;
  varying vec4 vReflectUv;
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vReflectUv = textureMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
    // 0.1.5: the sea receives the sun's shadow map (tatala, rocks, piers, character / boat sprites)
    vec3 transformedNormal = normalMatrix * normal;
    vec4 worldPosition = wp;
    #include <shadowmap_vertex>
  }
`;

const frag = /* glsl */ `
  precision highp float;
  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  uniform float uShadowK;
  uniform vec3 uShadowTint;
  uniform sampler2D tDiffuse;
  uniform vec3 color;
  uniform float uTime;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uNight;
  uniform float uDusk;
  uniform vec2 uHarbor;
  uniform float uWave;
  uniform float uMotion;
  uniform float uPaint;
  uniform float uStreak;
  uniform float uStreakW;
  uniform sampler2D uLand;
  uniform vec4 uLandBox;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec4 vReflectUv;
  varying vec3 vWorld;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);
  }
  // Layered travelling swell + chop as an analytic slope (xz gradient of the surface): no finite-difference taps.
  // A light domain warp breaks up the regular sine lattice. Fine layers fade with camera distance (no far shimmer).
  vec2 waveSlope(vec2 p, float t, float far) {
    p += 0.9 * vec2(sin(p.y * 0.31 + t * 0.21), cos(p.x * 0.27 - t * 0.17));
    vec2 g = vec2(0.0);
    g += vec2(0.92, 0.38) * (0.050 * cos(dot(p, vec2(0.38, 0.16)) + t * 0.55));     // long swell, ~15 u
    g += vec2(-0.45, 0.89) * (0.065 * cos(dot(p, vec2(-0.31, 0.62)) + t * 0.80));   // cross swell, ~9 u
    g += vec2(0.86, 0.51) * (0.075 * cos(dot(p, vec2(1.35, 0.80)) + t * 1.25));     // chop, ~4 u
  #if WAVE_LAYERS > 3
    g += vec2(0.83, -0.56) * (0.060 * far * cos(dot(p, vec2(3.4, -2.3)) + t * 2.10)); // ripples, ~1.5 u
  #endif
    return g;
  }
  // a thin travelling shoreline wash: d = water depth in the fine near-shore range (0 at the waterline),
  // cyc = 0..1 phase of this wave. The band advances to the beach, then falls back and fades; its edge is noise-broken.
  float washBand(float d, float cyc, vec2 p) {
    float adv = smoothstep(0.0, 0.62, cyc);
    float pos = mix(0.40, 0.03, adv) + smoothstep(0.62, 1.0, cyc) * 0.14;
    float env = smoothstep(0.0, 0.12, cyc) * (1.0 - smoothstep(0.68, 1.0, cyc));
    float front = 1.0 - smoothstep(0.0, 0.03 + 0.035 * adv, abs(d - pos));
    float lace = smoothstep(pos, pos - 0.14, d) * smoothstep(0.0, 0.05, d) * 0.38 * adv;
    float brk = smoothstep(0.26, 0.62, noise(p * vec2(1.7, 1.9) + vec2(cyc * 3.1, -cyc * 2.3)));
    return env * (front + lace) * brk;
  }
  void main() {
    vec2 p = vWorld.xz;
    vec2 uv = (p - uLandBox.xy) / (uLandBox.zw-uLandBox.xy);
    vec4 land = texture2D(uLand, clamp(uv, 0.0, 1.0));
    bool outside = uv.x<0.0 || uv.y<0.0 || uv.x>1.0 || uv.y>1.0;
    float depth = outside ? 7.0 : (1.0-land.g)*8.0;
    float dcam = length(cameraPosition - vWorld);
    float far = 1.0 - smoothstep(60.0, 170.0, dcam);
    // wave normal: swell + chop, rougher in the monsoon (uWave), damped a little in the shallows
    vec2 sl = waveSlope(p, uTime, far) * min(uWave, 1.7) * (0.6 + 0.4 * smoothstep(0.0, 1.5, depth)) * (0.55 + 0.45 * far);
    vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
    vec3 V = normalize(cameraPosition-vWorld);
    float fres = pow(1.0-max(dot(N,V),0.0),3.5);
    float shallow = 1.0-smoothstep(0.25,5.5,depth);
    vec3 sea = mix(uDeep,uShallow,shallow);
    vec3 seaBase = sea;
    float pattern = noise(p*2.8 + vec2(uTime*0.05,-uTime*0.04));
    float reef = smoothstep(0.2,0.8,land.r) * shallow;
    sea = mix(sea,sea*vec3(0.72,0.92,0.72),reef*0.38);
    // sunlit caustic ribbons on the reef shelf (two layers drifting against each other, bent by the swell)
    float cau = abs(sin(p.x*3.0 + sin(p.y*2.2+uTime*0.5)*1.3 + uTime*0.35 + sl.x*6.0));
    float cau2 = abs(sin(p.y*3.4 - sin(p.x*2.6-uTime*0.45)*1.1 - uTime*0.3 + sl.y*6.0));
    cau = pow(1.0-cau,8.0) + 0.7*pow(1.0-cau2,10.0);
    sea += vec3(0.18,0.27,0.14)*cau*shallow*(1.0-uNight)*0.5;
    sea *= 0.94+pattern*0.12;
    if (uPaint > 0.5) {
      // watercolor sea: soft-stepped washes (turquoise shallows -> deep blue); the reef / caustic detail rides on top
      float sb = shallow*3.0;
      float q = (floor(sb) + smoothstep(0.12,0.88,fract(sb)))/3.0;
      // open water keeps darkening past the shelf: a richer blue-teal body away from shore
      vec3 deepRich = uDeep * vec3(0.80, 0.90, 1.02);
      vec3 seaP = mix(uDeep, uShallow, q);
      seaP = mix(seaP, deepRich, smoothstep(2.5, 8.0, depth) * 0.75);
      sea = mix(sea, seaP + (sea - seaBase)*0.6, 0.86);
      // paper granulation + slow broad brush washes (two stretched noise fields drifting against each other)
      float grain = noise(p*vec2(5.5, 6.3) + 17.0);
      float wash1 = noise(p*vec2(0.16, 0.62) + vec2(uTime*0.020, -uTime*0.012));
      float wash2 = noise(p*vec2(0.70, 0.19) + vec2(-uTime*0.016, uTime*0.022) + 31.0);
      sea *= 0.90 + 0.22*wash1 + 0.14*wash2 + 0.05*(grain - 0.5);
    }

    vec2 ruv = vReflectUv.xy / vReflectUv.w;
    // the swell bends the planar reflection (sky, hills, lanterns wobble on the surface)
    vec2 dist = N.xz * (0.07 + 0.05*min(depth/5.0,1.0));
    vec3 refl = texture2D(tDiffuse, clamp(ruv+dist,0.001,0.999)).rgb;
    // planar terrain/sky/lantern reflection, strongest at grazing angles; a soft sky tint (period colour) on top
    float reflW = clamp(0.08+fres*0.7 + uNight*0.18,0.0,0.8) * mix(1.0, 0.42, uPaint) * (1.0 - 0.6*uDusk);
    vec3 col = mix(sea,refl,reflW);
    col = mix(col, uFogColor * (1.0 - 0.25*uNight), fres * mix(0.22, 0.10, uPaint) * (1.0 - 0.7*uDusk));
    // sun: a broad sheen path plus sharp glints that slide with the swell; dim moonlit glints at night
    vec3 H = normalize(V+normalize(uSunDir));
    float nh = max(dot(N,H),0.0);
    float spec = pow(nh,140.0);
    float sheen = pow(nh,mix(16.0, 40.0, uDusk));
    float sparkle = pow(max(0.0, sin(dot(p, vec2(7.0,1.4)) + uTime*1.3 + sl.x*40.0) * sin(dot(p, vec2(-2.6,6.1)) - uTime*1.1 + sl.y*40.0)), 2.0);
    float sunK = (1.0 - uNight*0.55);
    // sun shadow on the water surface: same shadow map (direction, length, PCF softness) as on land; the
    // shadowed sea loses the direct sun (glints) and darkens toward the scene's cool shade tone
    float lit = getShadowMask();
    float shade = (1.0 - lit) * uShadowK;
    spec *= lit; sheen *= lit;
    col *= (1.0 - shade) * (vec3(1.0) - shade * uShadowTint);
    col += uSunColor*(spec*(1.5 - uNight*0.7)*(0.45 + 0.9*sparkle)*(1.0 - uPaint*0.4) + sheen*(0.09 + 0.10*uDusk)*sunK);

    if (uPaint > 0.5) {
      // painted ripple strokes: short wavy light dashes with a darker under-stroke (more in rough seas), drifting slowly
      float r1 = sin(p.y*3.1 + p.x*0.4 + sin(p.x*0.7+uTime*0.25)*1.6 + uTime*0.4);
      float dash = smoothstep(0.55,0.75, noise(p*vec2(0.55,2.4)+vec2(uTime*0.09,uTime*0.02)));
      float th = 1.0 - uStreakW - 0.015*uWave;
      float lite = smoothstep(th,th+uStreakW,r1)*dash;
      float dark = smoothstep(th,th+uStreakW,-r1)*dash;
      col = mix(col, mix(uShallow, vec3(1.0), 0.5), lite*uStreak*(1.0-uNight*0.6));
      col *= 1.0 - dark*uStreak*0.25*(1.0-shallow*0.5);
    }

    // shore: a thin foam fringe plus two travelling wash lines (periodic, noise-broken) in the near-shore depth range.
    // land.a = fine height (-0.5 .. 0.5 u around the waterline), smooth because it is bilinear and 4 mm per step
    float foam = 0.0;
    float d = outside ? 0.5 : (0.5 - land.a);
    if (d < 0.52) {
      float nF = noise(p*2.3 + vec2(uTime*0.10,0.0));
      float fringe = (1.0 - smoothstep(0.005, 0.055, d + (nF-0.5)*0.06)) * smoothstep(0.2, 0.5, nF + 0.25*sin(uTime*1.1 + p.x*0.5 + p.y*0.4));
      // around the harbour / pier the wash is calmer: slower, weaker bands and a thinner fringe (beaches elsewhere keep full wash)
      float hc = 1.0 - smoothstep(7.0, 30.0, distance(p, uHarbor));
      float cs = uTime*0.105*(1.0 - 0.45*hc);
      float c1 = fract(cs + noise(p*0.14)*0.9);
      float c2 = fract(cs + noise(p*0.14 + 7.7)*0.9 + 0.5);
      float wash = (washBand(d, c1, p) + washBand(d, c2, p + 3.3)) * uMotion * (1.0 - 0.6*hc);
      foam = clamp(fringe*0.75*(1.0 - 0.3*hc) + wash*0.8, 0.0, 1.0);
    }
    vec3 foamCol = mix(vec3(0.86,0.94,0.9), uFogColor, 0.18) * (1.0 - 0.3*uNight);
    col = mix(col, foamCol, foam*0.7*(1.0-uNight*0.65));
    // fine wave crests, subtle
    float crest = pow(max(0.0, sin(dot(p, vec2(1.35,0.8))*1.25 + uTime*1.25 + sl.x*4.0)), 10.0);
    col += vec3(0.15,0.22,0.2)*crest*(1.0-uNight)*0.12*far;
    // water is translucent over the reef shelf; deep ocean stays opaque
    float alpha = mix(0.67,0.97,smoothstep(0.1,3.0,depth));
    alpha = max(alpha,foam*0.92);
    float fogF = smoothstep(uFogNear, uFogFar, dcam) * (1.0 - 0.35*uDusk);
    col = mix(col, uFogColor, fogF);
    alpha = mix(alpha, 1.0, fogF);
    gl_FragColor = vec4(col,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Ocean {
  mesh: Reflector;
  mat: THREE.ShaderMaterial;
  landTex: THREE.DataTexture;
  /** mobile tier: the planar reflection is re-rendered every Nth frame (texture + matrix stay paired) */
  private reflectEvery = quality().reflectorEvery;
  private frame = 0;
  /** prefers-reduced-motion: the sea holds one still pose (no travelling swell, no foam surge) */
  private reduced: MediaQueryList | null = typeof window !== 'undefined' ? (window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null) : null;

  constructor(landTex: THREE.DataTexture, box: { xMin: number; zMin: number; xMax: number; zMax: number }) {
    this.landTex = landTex;
    const shader = {
      name: 'TaoReefOcean',
      uniforms: {
        color: { value: new THREE.Color(1, 1, 1) },
        tDiffuse: { value: null },
        textureMatrix: { value: new THREE.Matrix4() },
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color('#125578') },
        uShallow: { value: new THREE.Color('#4bc8b6') },
        uSunDir: { value: new THREE.Vector3(-0.35, 0.88, 0.28) },
        uSunColor: { value: new THREE.Color('#fff3d0') },
        uNight: { value: 0 },
        uDusk: { value: 0 },
        uHarbor: { value: new THREE.Vector2(FACILITIES.harbor.x, FACILITIES.harbor.z) },
        uWave: { value: 1 },
        uMotion: { value: 1 },
        uPaint: { value: 1 },
        uStreak: { value: WATER.streak },
        uStreakW: { value: WATER.streakWidth },
        uLand: { value: landTex },
        uLandBox: { value: new THREE.Vector4(box.xMin, box.zMin, box.xMax, box.zMax) },
        uFogColor: { value: new THREE.Color('#cfe6ef') },
        uFogNear: { value: 60 },
        uFogFar: { value: 220 },
        uShadowK: { value: 0.5 },
        uShadowTint: { value: new THREE.Vector3(0.06, 0.03, -0.03) }, // a touch cooler, like the shade on sand
        ...THREE.UniformsLib.lights,
      },
      vertexShader: vert,
      fragmentShader: frag,
    };
    const rtSize = quality().reflectorSize;
    this.mesh = new Reflector(new THREE.PlaneGeometry(900, 900), {
      textureWidth: rtSize,
      textureHeight: rtSize,
      clipBias: 0.002,
      multisample: 0,
      shader,
    });
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = -0.015;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'reef-ocean-reflector';
    this.mat = this.mesh.material as THREE.ShaderMaterial;
    this.mat.lights = true;
    // mobile tier: three wave layers instead of four (the finest ripple layer is the extra cost)
    this.mat.defines = { ...(this.mat.defines ?? {}), WAVE_LAYERS: quality().waveLayers };
    this.mesh.receiveShadow = true;
    this.mat.transparent = true;
    this.mat.depthWrite = false;
    this.mat.uniforms.uLand.value = landTex;
    const renderReflection = this.mesh.onBeforeRender;
    this.mesh.onBeforeRender = (...args) => {
      if (this.reflectEvery > 1 && this.frame % this.reflectEvery !== 0) return;
      reflectHooks.worldBefore?.();
      reflectHooks.before?.();
      try {
        renderReflection.apply(this.mesh, args);
      } finally {
        reflectHooks.after?.();
        reflectHooks.worldAfter?.();
      }
    };
  }

  apply(preset: LightPreset, period: Period, season: Season): void {
    const u = this.mat.uniforms;
    (u.uDeep.value as THREE.Color).copy(preset.waterDeep);
    (u.uShallow.value as THREE.Color).copy(preset.waterShallow);
    (u.uSunDir.value as THREE.Vector3).copy(preset.sunDir);
    (u.uSunColor.value as THREE.Color).copy(preset.sunColor);
    u.uNight.value = period === 'night' ? 1 : period === 'dusk' ? 0.35 : 0;
    // season look (src/render/styleConfig.ts SEASON_LOOK): vivid summer turquoise, rough grey-blue monsoon sea
    const look = seasonLook(season);
    // the bright season turquoise must not wash out the low-sun palettes (it turned the dusk sea milky)
    const k = period === 'night' ? 0.3 : period === 'dusk' ? 0.2 : period === 'dawn' ? 0.7 : 1;
    u.uDusk.value = period === 'dusk' ? 1 : period === 'dawn' ? 0.5 : 0;
    u.uWave.value = look.wave;
    applyMix(u.uDeep.value as THREE.Color, [look.waterDeep[0], look.waterDeep[1] * k]);
    applyMix(u.uShallow.value as THREE.Color, [look.waterShallow[0], look.waterShallow[1] * k]);
    // shadow strength from the light rig (share of the direct sun in a lit surface's light), calibrated so that by day
    // shade on the water is as dark as shade on the sand (≈ 0.6× lit in the 0.1.4 shots); weaker at dawn / dusk / night
    const sun = preset.sunIntensity * look.sunMul * Math.max(0.2, preset.sunDir.clone().normalize().y);
    const sky = preset.hemiIntensity + preset.ambientExtra;
    u.uShadowK.value = Math.min(0.45, (sun / (sun + sky)) * 0.58);
  }

  applyQuality(): void {
    const q = quality();
    this.reflectEvery = q.reflectorEvery;
    if (this.mat.defines.WAVE_LAYERS !== q.waveLayers) {
      this.mat.defines = { ...this.mat.defines, WAVE_LAYERS: q.waveLayers };
      this.mat.needsUpdate = true;
    }
    const target = this.mesh.getRenderTarget();
    if (target.width !== q.reflectorSize || target.height !== q.reflectorSize) {
      target.setSize(q.reflectorSize, q.reflectorSize);
      this.frame = 0; // redraw the resized reflection on the next frame
    }
  }

  update(t: number, fog?: THREE.Fog | null): void {
    this.frame++;
    const u = this.mat.uniforms;
    const still = !!this.reduced?.matches;
    u.uMotion.value = still ? 0 : 1;
    u.uTime.value = still ? 4.2 : t;
    u.uPaint.value = worldStyle() === 'watercolor' ? 1 : 0;
    if (fog) {
      (u.uFogColor.value as THREE.Color).copy(fog.color);
      u.uFogNear.value = fog.near;
      u.uFogFar.value = fog.far;
    }
  }
}

/** R = reef roughness, G = packed depth (1 surface, 0 at -8), B = shore ring, A = fine height near the waterline */
function fillLandFieldRows(
  data: Uint8Array<ArrayBuffer>,
  xMin: number, zMin: number, xMax: number, zMax: number,
  sampleFn: (x: number, z: number) => { height: number; mask: number },
  size: number, j0: number, j1: number,
): void {
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < size; i++) {
      const x = xMin + (i / (size - 1)) * (xMax - xMin);
      const z = zMin + (j / (size - 1)) * (zMax - zMin);
      const s = sampleFn(x, z);
      const depth = Math.max(0, -s.height);
      const packed = Math.max(0, Math.min(1, 1 - depth / 8));
      const foam = 1 - Math.min(1, Math.abs(s.height - 0.03) / 0.38);
      // reef patches: smooth non-lattice noise. The old `sin(x*1.3 + ..) * sin(z*1.1)` is a checkerboard of ~2.5 x 2.9 u cells
      // (the square colour mosaic over the lagoon, Larry); fbm blobs have no grid.
      const reef = smoothstep01(0.36, 0.64, fbm(x * 0.17 + 11.3, z * 0.17 - 4.7, 3)) * (1 - Math.min(1, depth / 2.8));
      const idx = (j * size + i) * 4;
      data[idx] = Math.round(reef * 255);
      data[idx + 1] = Math.round(packed * 255);
      data[idx + 2] = Math.round(foam * 255);
      // A: fine height around the waterline (-0.5 .. +0.5 u, 4 mm steps) for the smooth shore distance / wash bands
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, s.height + 0.5)) * 255);
    }
  }
}

function landFieldTexture(data: Uint8Array<ArrayBuffer>, size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  return tex;
}

/** Bake the land/height field for the reef shader, yielding so the boot UI can stay responsive on iOS. */
export async function bakeLandFieldAsync(
  xMin: number, zMin: number, xMax: number, zMax: number,
  sampleFn: (x: number, z: number) => { height: number; mask: number },
  size = 512,
  onProgress?: (p: number) => void,
): Promise<THREE.DataTexture> {
  const data = new Uint8Array(size * size * 4);
  const step = 16;
  for (let j = 0; j < size; j += step) {
    fillLandFieldRows(data, xMin, zMin, xMax, zMax, sampleFn, size, j, Math.min(size, j + step));
    onProgress?.(Math.min(1, (j + step) / size));
    await yieldIfBusy();
  }
  return landFieldTexture(data, size);
}
