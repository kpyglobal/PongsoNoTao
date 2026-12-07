/**
 * S5 6.2: a small animated bubble overlay (Canvas 2D) for the single-layer underwater views (ps_u1..u3).
 * Deterministic per spot (seeded), cheap (a few dozen circles), and only drawn on screen: a saved polaroid is
 * re-cropped from the painting alone, so bubbles never end up in the album.
 */
interface Bubble {
  x: number; // 0..1 of the window width at t = 0
  phase: number; // seconds offset
  speed: number; // window heights per second
  r: number; // radius as a fraction of the window height
  sway: number; // sideways swing (fraction of width)
  swayRate: number;
}

function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class BubbleField {
  private bubbles: Bubble[] = [];
  /** reduced motion: bubbles hold still (drawn once, no animation) */
  readonly still: boolean;

  constructor(seedText: string, count = 30) {
    let seed = 7;
    for (let i = 0; i < seedText.length; i++) seed = Math.imul(seed ^ seedText.charCodeAt(i), 16777619);
    const r = rng(seed);
    for (let i = 0; i < count; i++) {
      this.bubbles.push({
        x: r(),
        phase: r() * 20,
        speed: 0.05 + r() * 0.09,
        r: 0.004 + r() * r() * 0.016,
        sway: 0.006 + r() * 0.016,
        swayRate: 0.6 + r() * 1.4,
      });
    }
    this.still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  get count(): number {
    return this.bubbles.length;
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const time = this.still ? 0 : t;
    ctx.save();
    for (const b of this.bubbles) {
      const rise = (((time + b.phase) * b.speed) % 1.1) - 0.05; // 0 = bottom, 1 = top
      const y = h * (1 - rise);
      const x = w * (b.x + Math.sin((time + b.phase) * b.swayRate) * b.sway);
      const rad = Math.max(1.5, b.r * h);
      const fade = Math.min(1, rise * 6, (1.05 - rise) * 4);
      if (fade <= 0) continue;
      ctx.globalAlpha = 0.55 * fade;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(210, 240, 255, 0.12)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, rad * 0.14);
      ctx.strokeStyle = 'rgba(235, 250, 255, 0.85)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - rad * 0.35, y - rad * 0.35, rad * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fill();
    }
    ctx.restore();
  }
}
