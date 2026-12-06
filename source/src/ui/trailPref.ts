/**
 * S2 2.4: Ground-trail visibility preference ('auto' | 'on' | 'off').
 * Persisted in localStorage['tao-trail-mode'] (default 'auto').
 * Independent from the edge guide arrow, which stays on regardless of trail mode.
 */

export type TrailMode = 'auto' | 'on' | 'off';

export const TRAIL_MODE_KEY = 'tao-trail-mode';

export function isTrailMode(v: unknown): v is TrailMode {
  return v === 'auto' || v === 'on' || v === 'off';
}

let cachedMode: TrailMode | null = null;

export function readTrailMode(): TrailMode {
  try {
    const v = localStorage.getItem(TRAIL_MODE_KEY);
    if (isTrailMode(v)) {
      cachedMode = v;
      return v;
    }
  } catch {
    /* storage blocked */
  }
  return cachedMode ?? 'auto';
}

export function writeTrailMode(mode: TrailMode): void {
  cachedMode = mode;
  try {
    localStorage.setItem(TRAIL_MODE_KEY, mode);
  } catch {
    /* private browsing */
  }
}

const TRAIL_OPTS: { id: TrailMode; label: string }[] = [
  { id: 'auto', label: '自動' },
  { id: 'on', label: '永遠開' },
  { id: 'off', label: '關' },
];

export function trailModeToggleHtml(current: TrailMode = readTrailMode()): string {
  const btns = TRAIL_OPTS.map(
    (o) =>
      `<button type="button" data-trail-mode="${o.id}" role="radio" aria-checked="${current === o.id}" class="${current === o.id ? 'on' : ''}">${o.label}</button>`,
  ).join('');
  return `<div class="lang-toggle trail-toggle" role="radiogroup" aria-label="地面導引">${btns}</div>`;
}
