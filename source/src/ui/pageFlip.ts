/**
 * S3 3.5: Tactile page-flip animation for the notebook, with reduced-motion fallback.
 * - Normal motion: brief directional 3D page turn around the center binding (~220 ms).
 * - Reduced motion (`prefers-reduced-motion: reduce` or fx off): no 3D flip/transform;
 *   gentle opacity fade (~90 ms) or instant swap.
 */
import { fxOn, reducedMotion } from './fly';
import type { FlipDirection } from './notebookV2';

const FLIP_CLASSES = [
  'nb-flip-next',
  'nb-flip-prev',
  'nb-flip-tab',
  'nb-flip-detail',
  'nb-flip-back',
  'nb-flip-reduced',
] as const;

let clearTimer: number | null = null;

export function isFlipReduced(): boolean {
  return reducedMotion() || !fxOn();
}

export function runPageFlip(dir: FlipDirection, spread: HTMLElement, book: HTMLElement): void {
  if (clearTimer !== null) {
    window.clearTimeout(clearTimer);
    clearTimer = null;
  }
  spread.classList.remove(...FLIP_CLASSES);
  // Force reflow so rapid consecutive page turns re-trigger cleanly
  void spread.offsetWidth;

  const reduced = isFlipReduced();
  book.dataset.flipMode = reduced ? 'reduced' : 'flip';
  book.dataset.lastFlipDir = dir;

  const cls = reduced ? 'nb-flip-reduced' : `nb-flip-${dir}`;
  spread.classList.add(cls);
  const ms = reduced ? 110 : 260;
  clearTimer = window.setTimeout(() => {
    clearTimer = null;
    spread.classList.remove(cls);
  }, ms);
}
