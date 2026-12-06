/**
 * S3 6.5: Code-generated album silhouettes from existing thumbnails (one uniform style, zero new painter art).
 * Style: desaturated ink-teal silhouette on warm parchment paper with subtle paper grain and dark vignette border.
 * Cached in memory only (never written to localStorage).
 */

const SIL_W = 160;
const SIL_H = 120;

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

/** Paper background (#efe5cc) and silhouette ink (#2d4645) */
const PAPER = [239, 229, 204] as const;
const INK = [45, 70, 69] as const;

function loadThumb(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function renderSilhouetteDataUrl(img: HTMLImageElement): string | null {
  try {
    const c = document.createElement('canvas');
    c.width = SIL_W;
    c.height = SIL_H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    // Cover-crop source thumbnail into 4:3 frame
    const sw = img.naturalWidth;
    const sh = img.naturalHeight;
    const srcRatio = sw / sh;
    const dstRatio = SIL_W / SIL_H;
    let sx = 0;
    let sy = 0;
    let cw = sw;
    let ch = sh;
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

    // Compute adaptive midpoint luminance so bright sky & dark rock/horizon separate cleanly
    let lumSum = 0;
    const totalPx = SIL_W * SIL_H;
    for (let i = 0; i < d.length; i += 4) {
      lumSum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    const meanLum = lumSum / (totalPx * 255);
    const pivot = Math.min(0.72, Math.max(0.42, meanLum + 0.06));

    for (let y = 0; y < SIL_H; y++) {
      const ny = (y / SIL_H - 0.5) * 2;
      for (let x = 0; x < SIL_W; x++) {
        const idx = (y * SIL_W + x) * 4;
        const lum = (0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]) / 255;

        // Soft silhouette curve: dark shapes -> ink wash, sky/highlights -> warm paper
        const raw = (pivot - lum) * 3.1 + 0.42;
        const inkT = raw <= 0 ? 0 : raw >= 1 ? 1 : raw * raw * (3 - 2 * raw);

        // Deterministic subtle paper-fiber grain
        const grain = ((((x * 37 + y * 91) ^ (x * 13)) & 15) - 7.5) * 0.9;

        // Soft dark border vignette
        const nx = (x / SIL_W - 0.5) * 2;
        const edge = Math.max(0, Math.hypot(nx * 0.92, ny * 0.92) - 0.68) * 0.65;
        const t = Math.min(1, inkT * 0.88 + edge * 0.35);

        d[idx] = Math.min(255, Math.max(0, Math.round(PAPER[0] + (INK[0] - PAPER[0]) * t + grain)));
        d[idx + 1] = Math.min(255, Math.max(0, Math.round(PAPER[1] + (INK[1] - PAPER[1]) * t + grain)));
        d[idx + 2] = Math.min(255, Math.max(0, Math.round(PAPER[2] + (INK[2] - PAPER[2]) * t + grain)));
        d[idx + 3] = 255;
      }
    }

    ctx.putImageData(frame, 0, 0);

    // Subtle hand-ruled inner ink frame
    ctx.strokeStyle = 'rgba(45, 70, 69, 0.34)';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, SIL_W - 6, SIL_H - 6);

    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** Generate (or retrieve cached) silhouette data URL for an existing thumbnail URL. */
export function generateSilhouette(thumbUrl: string): Promise<string | null> {
  const hit = cache.get(thumbUrl);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(thumbUrl);
  if (running) return running;

  const job = loadThumb(thumbUrl).then((img) => {
    inflight.delete(thumbUrl);
    if (!img) return null;
    const dataUrl = renderSilhouetteDataUrl(img);
    if (dataUrl) cache.set(thumbUrl, dataUrl);
    return dataUrl;
  });
  inflight.set(thumbUrl, job);
  return job;
}

/** Synchronously check if a silhouette is already generated in memory. */
export function cachedSilhouette(thumbUrl: string): string | null {
  return cache.get(thumbUrl) ?? null;
}

/**
 * Upgrade an unshot album tile image in-place to the code-generated canvas silhouette.
 * Keeps a CSS-filtered fallback while async canvas processing completes.
 */
export function applySilhouetteToImg(img: HTMLImageElement, thumbUrl: string): void {
  const hit = cache.get(thumbUrl);
  if (hit) {
    img.src = hit;
    img.classList.add('is-sil-ready');
    img.dataset.silhouette = 'generated';
    return;
  }
  img.dataset.silhouette = 'pending';
  void generateSilhouette(thumbUrl).then((dataUrl) => {
    if (!dataUrl || !img.isConnected) return;
    img.src = dataUrl;
    img.classList.add('is-sil-ready');
    img.dataset.silhouette = 'generated';
  });
}
