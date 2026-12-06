/**
 * Album photo-slot silhouettes: painter's `poster-soft` (heavy, scaled blur/mosaic,
 * 3-tone flatten), then a warm mid-brown / aged-paper duotone so the place shape
 * is readable but the photo detail is hidden.
 * Look: a faded old photo in a dim drawer — warm and gentle, not near-black;
 * v3.1 is less clear and more of a silhouette than v3, with the same tone.
 *
 * Happy path: pre-generated WebP files at `assets/cards/silhouettes/<spot>.webp`, built by
 * `source/scripts/silhouette-style/build_silhouettes.py` using `POSTER_SOFT_STRENGTH` below.
 * Fallback path (missing file or non-spot items such as underwater scenes): offscreen canvas
 * poster-soft renderer using the same palette, strength constant, and deterministic grain.
 * Cached in memory only (never written to localStorage).
 */

export type PosterSoftStrength = 'light' | 'medium' | 'heavy';

/** Blur / mosaic level for poster-soft (also read by build_silhouettes.py). Heavy hides detail. */
export const POSTER_SOFT_STRENGTH: PosterSoftStrength = 'heavy';

/**
 * Extra duotone after poster-soft (0 = raw poster-soft).
 * build_silhouettes.py reads this single constant and applies the same duotone.
 * 0.42: halfway from the light v1 sepia toward the darker v2 ink, warm and gentle.
 */
export const SILHOUETTE_DARKEN = 0.42;

/** Multiplier on heavy blur sigma / mosaic block. 1.5 makes v3.1 less photo-like. */
export const POSTER_SOFT_SCALE = 1.5;

/** Poster tone count for album silhouettes. 3 = a shape and sky, flatter mid-tones. */
export const POSTER_TONE_LEVELS = 3;

const SIL_W = 240;
const SIL_H = 180;

/** Parameters scaled from make_silhouette.py (960px -> 240px) for the canvas fallback. */
const CANVAS_POSTER_SOFT: Record<PosterSoftStrength, { blur: number; block: number; mix: number }> = {
  light: { blur: 0.7, block: 2, mix: 0.28 },
  medium: { blur: 1.1, block: 2, mix: 0.40 },
  heavy: { blur: 1.6, block: 3, mix: 0.50 },
};

/** Shared palette with make_silhouette.py: paper #FDFBF7, ink #3B2A20. */
const PAPER = [253, 251, 247] as const;
const INK = [0x3b, 0x2a, 0x20] as const;

const mixRgb = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] => [
  a[0] * (1 - t) + b[0] * t,
  a[1] * (1 - t) + b[1] * t,
  a[2] * (1 - t) + b[2] * t,
];

/**
 * Warmer mid-brown / dim-drawer paper duotone (must match build_silhouettes.py).
 * Shadows stay a lifted brown (#4C3226), not near-black; highlights are muted warm paper.
 */
const WARM_INK = [0x4c, 0x32, 0x26] as const;     // #4C3226
const WARM_PAPER = [0xb4, 0x9e, 0x7c] as const;   // #B49E7C
const TONE_GAMMA = 1.15;
const CONTRAST_SOFTEN = 0.20;
const SHADOW_LIFT = 0.05;
const HIGHLIGHT_TAME = 0.06;

function darkenDuotone(r: number, g: number, b: number, amount: number): [number, number, number] {
  const lum = Math.min(1, Math.max(0, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
  let t = lum ** (1 + TONE_GAMMA * amount);
  t = 0.5 + (t - 0.5) * (1 - CONTRAST_SOFTEN * amount);
  const lo = SHADOW_LIFT;
  const hi = 1 - HIGHLIGHT_TAME;
  t = lo + Math.min(1, Math.max(0, t)) * (hi - lo);
  t = Math.min(1, Math.max(0, t));
  return [
    WARM_INK[0] * (1 - t) + WARM_PAPER[0] * t,
    WARM_INK[1] * (1 - t) + WARM_PAPER[1] * t,
    WARM_INK[2] * (1 - t) + WARM_PAPER[2] * t,
  ];
}

const POSTER_COLORS: readonly [number, number, number][] = [
  [INK[0], INK[1], INK[2]],
  mixRgb(INK, PAPER, 0.18), // WASH_DARK
  mixRgb(INK, PAPER, 0.58), // WASH_MID
  mixRgb(PAPER, mixRgb(INK, PAPER, 0.90), 0.35), // light paper wash
];

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

function smoothstep(x: number, lo: number, hi: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo + 1e-8)));
  return t * t * (3 - 2 * t);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function gaussianBlurRgb(buf: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = new Float32Array(radius * 2 + 1);
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    kSum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const tmp = new Float32Array(buf.length);
  const out = new Float32Array(buf.length);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = Math.min(w - 1, Math.max(0, x + k));
        const idx = (y * w + sx) * 3;
        const wt = kernel[k + radius];
        r += buf[idx] * wt;
        g += buf[idx + 1] * wt;
        b += buf[idx + 2] * wt;
      }
      const o = (y * w + x) * 3;
      tmp[o] = r;
      tmp[o + 1] = g;
      tmp[o + 2] = b;
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = Math.min(h - 1, Math.max(0, y + k));
        const idx = (sy * w + x) * 3;
        const wt = kernel[k + radius];
        r += tmp[idx] * wt;
        g += tmp[idx + 1] * wt;
        b += tmp[idx + 2] * wt;
      }
      const o = (y * w + x) * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
    }
  }
  return out;
}

function boxMosaicRgb(buf: Float32Array, w: number, h: number, block: number): Float32Array {
  const b = Math.max(1, Math.round(block));
  const nw = Math.max(1, Math.ceil(w / b));
  const nh = Math.max(1, Math.ceil(h / b));
  const small = new Float32Array(nw * nh * 3);

  for (let gy = 0; gy < nh; gy++) {
    const y0 = gy * b;
    const y1 = Math.min(h, y0 + b);
    for (let gx = 0; gx < nw; gx++) {
      const x0 = gx * b;
      const x1 = Math.min(w, x0 + b);
      let r = 0, g = 0, bl = 0, cnt = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 3;
          r += buf[i];
          g += buf[i + 1];
          bl += buf[i + 2];
          cnt++;
        }
      }
      const o = (gy * nw + gx) * 3;
      small[o] = r / cnt;
      small[o + 1] = g / cnt;
      small[o + 2] = bl / cnt;
    }
  }

  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = nh > 1 ? (y / (h - 1)) * (nh - 1) : 0;
    const y0 = Math.floor(sy);
    const y1 = Math.min(nh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = nw > 1 ? (x / (w - 1)) * (nw - 1) : 0;
      const x0 = Math.floor(sx);
      const x1 = Math.min(nw - 1, x0 + 1);
      const fx = sx - x0;
      const i00 = (y0 * nw + x0) * 3;
      const i01 = (y0 * nw + x1) * 3;
      const i10 = (y1 * nw + x0) * 3;
      const i11 = (y1 * nw + x1) * 3;
      const o = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        out[o + c] =
          small[i00 + c] * (1 - fy) * (1 - fx) +
          small[i01 + c] * (1 - fy) * fx +
          small[i10 + c] * fy * (1 - fx) +
          small[i11 + c] * fy * fx;
      }
    }
  }
  return out;
}

function renderPosterSoftDataUrl(img: HTMLImageElement, strength: PosterSoftStrength = POSTER_SOFT_STRENGTH): string | null {
  try {
    const c = document.createElement('canvas');
    c.width = SIL_W;
    c.height = SIL_H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const sw = img.naturalWidth;
    const sh = img.naturalHeight;
    const srcRatio = sw / sh;
    const dstRatio = SIL_W / SIL_H;
    let sx = 0, sy = 0, cw = sw, ch = sh;
    if (srcRatio > dstRatio) {
      cw = Math.round(sh * dstRatio);
      sx = Math.round((sw - cw) / 2);
    } else if (srcRatio < dstRatio) {
      ch = Math.round(sw / dstRatio);
      sy = Math.round((sh - ch) / 2);
    }
    ctx.drawImage(img, sx, sy, cw, ch, 0, 0, SIL_W, SIL_H);

    const frame = ctx.getImageData(0, 0, SIL_W, SIL_H);
    const d = frame.data;
    const poster = new Float32Array(SIL_W * SIL_H * 3);
    const threeTone = POSTER_TONE_LEVELS <= 3;
    const posterColors = threeTone
      ? [
          [INK[0], INK[1], INK[2]] as [number, number, number],
          mixRgb(INK, PAPER, 0.45),
          mixRgb(PAPER, INK, 0.08),
        ]
      : POSTER_COLORS;
    const breaks = threeTone ? [0, 0.40, 0.68, 1.0] : [0, 0.28, 0.48, 0.72, 1.0];
    const width = threeTone ? 0.06 : 0.05;
    const nTone = posterColors.length;

    for (let i = 0, p = 0; i < d.length; i += 4, p += 3) {
      const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      let r = 0, g = 0, b = 0, wSum = 0;
      for (let k = 0; k < nTone; k++) {
        const lo = breaks[k];
        const hi = breaks[k + 1];
        let wt: number;
        if (k === 0) wt = 1 - smoothstep(lum, hi - width, hi + width);
        else if (k === nTone - 1) wt = smoothstep(lum, lo - width, lo + width);
        else wt = smoothstep(lum, lo - width, lo + width) * (1 - smoothstep(lum, hi - width, hi + width));
        r += posterColors[k][0] * wt;
        g += posterColors[k][1] * wt;
        b += posterColors[k][2] * wt;
        wSum += wt;
      }
      const inv = 1 / (wSum + 1e-8);
      poster[p] = r * inv;
      poster[p + 1] = g * inv;
      poster[p + 2] = b * inv;
    }

    const params = CANVAS_POSTER_SOFT[strength];
    const blur = params.blur * POSTER_SOFT_SCALE;
    const block = params.block * POSTER_SOFT_SCALE;
    const blurred = gaussianBlurRgb(poster, SIL_W, SIL_H, blur);
    const mosaicked = boxMosaicRgb(blurred, SIL_W, SIL_H, block);

    for (let y = 0; y < SIL_H; y++) {
      for (let x = 0; x < SIL_W; x++) {
        const p = (y * SIL_W + x) * 3;
        const i = (y * SIL_W + x) * 4;
        const grain = ((((x * 37 + y * 91) ^ (x * 13)) & 15) / 15 - 0.5) * 2 * 0.045;
        const gMul = 0.72 + 0.28 * (1 + grain);
        const rgb = [0, 0, 0];
        for (let ch = 0; ch < 3; ch++) {
          const base = blurred[p + ch] * (1 - params.mix) + mosaicked[p + ch] * params.mix;
          rgb[ch] = base * (0.15 + 0.85 * gMul);
        }
        const dark = darkenDuotone(rgb[0], rgb[1], rgb[2], SILHOUETTE_DARKEN);
        for (let ch = 0; ch < 3; ch++) {
          d[i + ch] = Math.min(255, Math.max(0, Math.round(dark[ch])));
        }
        d[i + 3] = 255;
      }
    }

    ctx.putImageData(frame, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** Generate (or retrieve cached) poster-soft fallback silhouette data URL for a source thumbnail URL. */
export function generateSilhouette(thumbUrl: string, strength: PosterSoftStrength = POSTER_SOFT_STRENGTH): Promise<string | null> {
  const key = `${strength}|${SILHOUETTE_DARKEN}|${POSTER_SOFT_SCALE}|${POSTER_TONE_LEVELS}|${thumbUrl}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(key);
  if (running) return running;

  const job = loadImage(thumbUrl).then((img) => {
    inflight.delete(key);
    if (!img) return null;
    const dataUrl = renderPosterSoftDataUrl(img, strength);
    if (dataUrl) cache.set(key, dataUrl);
    return dataUrl;
  });
  inflight.set(key, job);
  return job;
}

/** Synchronously check if a runtime fallback silhouette is already cached in memory. */
export function cachedSilhouette(thumbUrl: string, strength: PosterSoftStrength = POSTER_SOFT_STRENGTH): string | null {
  return cache.get(`${strength}|${SILHOUETTE_DARKEN}|${POSTER_SOFT_SCALE}|${POSTER_TONE_LEVELS}|${thumbUrl}`) ?? null;
}

/** Upgrade an unshot album image via the runtime poster-soft canvas fallback. */
export function applySilhouetteToImg(img: HTMLImageElement, thumbUrl: string): void {
  img.dataset.silhouetteStrength = POSTER_SOFT_STRENGTH;
  const hit = cachedSilhouette(thumbUrl, POSTER_SOFT_STRENGTH);
  if (hit) {
    img.src = hit;
    img.classList.add('is-sil-ready');
    img.dataset.silhouette = 'generated';
    return;
  }
  img.dataset.silhouette = 'pending';
  void generateSilhouette(thumbUrl, POSTER_SOFT_STRENGTH).then((dataUrl) => {
    if (!dataUrl || !img.isConnected) return;
    img.src = dataUrl;
    img.classList.add('is-sil-ready');
    img.dataset.silhouette = 'generated';
  });
}

export interface BindSilhouetteOpts {
  /** Pre-generated poster-soft WebP asset URL (happy path for photo spots). */
  assetUrl?: string;
  /** Original thumbnail URL used for runtime poster-soft canvas fallback if asset is missing. */
  fallbackThumbUrl?: string;
}

/**
 * Bind an unshot album photo tile/preview to its pre-generated poster-soft silhouette WebP,
 * transparently falling back to runtime poster-soft canvas generation if the file is missing.
 */
export function bindSilhouetteImg(img: HTMLImageElement, opts: BindSilhouetteOpts): void {
  const { assetUrl: silUrl, fallbackThumbUrl } = opts;
  img.dataset.silhouetteStrength = POSTER_SOFT_STRENGTH;
  if (silUrl) {
    const prevErr = img.onerror;
    img.loading = 'eager';
    img.classList.add('is-sil-ready');
    img.dataset.silhouette = 'asset';
    let fellBack = false;
    img.onerror = (ev) => {
      if (!fellBack && fallbackThumbUrl) {
        fellBack = true;
        img.classList.remove('is-sil-ready');
        img.onerror = prevErr;
        img.src = fallbackThumbUrl;
        applySilhouetteToImg(img, fallbackThumbUrl);
        return;
      }
      if (typeof prevErr === 'function') prevErr.call(img, ev);
    };
    if (img.getAttribute('src') !== silUrl) img.src = silUrl;
    return;
  }
  if (fallbackThumbUrl) {
    applySilhouetteToImg(img, fallbackThumbUrl);
  }
}
