/**
 * Light vibration on interactions (talk, pick up, quest complete, scooter toggle), independent of the sound settings.
 * Browsers without navigator.vibrate (iOS Safari) stay silent and do nothing else.
 */
export type HapticKind = 'talk' | 'pickup' | 'quest' | 'scooter';
const KEY = 'tao-rpg.haptics';
const PATTERNS: Record<HapticKind, { pattern: number | number[]; rank: number }> = {
  talk: { pattern: 10, rank: 1 },
  scooter: { pattern: 12, rank: 1 },
  pickup: { pattern: 14, rank: 2 },
  quest: { pattern: [16, 50, 22], rank: 3 },
};

let enabled = true;
try {
  enabled = localStorage.getItem(KEY) !== '0';
} catch {
  /* private mode */
}
let lastAt = -Infinity;
let lastRank = 0;
const listeners = new Set<() => void>();

function supported(): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  } catch {
    return false;
  }
}

function vibrate(pattern: number | number[]): void {
  try {
    if (!supported() || document.hidden) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate(pattern);
  } catch {
    /* unsupported or blocked */
  }
}

export function haptic(kind: HapticKind): void {
  if (!enabled) return;
  const now = performance.now();
  const p = PATTERNS[kind];
  if (now - lastAt < 150 && p.rank <= lastRank) return;
  lastAt = now;
  lastRank = p.rank;
  vibrate(p.pattern);
}

function setEnabled(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* private mode */
  }
  if (on) {
    lastAt = -Infinity;
    haptic('talk');
  } else {
    try {
      if (supported() && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(0);
    } catch {
      /* unsupported */
    }
  }
  for (const fn of listeners) fn();
}

const CSS = `
.ap-row.hap-row{grid-template-columns:3em 1fr 3.4em}
.nb-settings .ap-row.hap-row{grid-template-columns:3.2em 1fr 3.4em}
.ap-row.hap-row>.ap-tg{grid-column:3}
.ap-row.hap-row[hidden]{display:none}
`;

/** 「震動」 row for the sound settings (HUD sound panel and notebook settings). */
export function hapticControl(): HTMLElement {
  if (!document.getElementById('haptic-style')) {
    const style = document.createElement('style');
    style.id = 'haptic-style';
    style.textContent = CSS;
    document.head.append(style);
  }
  const row = document.createElement('div');
  row.className = 'ap-row hap-row';
  const label = document.createElement('label');
  label.textContent = '震動';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ap-tg';
  button.dataset.haptics = 'toggle';
  row.append(label, button);
  // iPhone / iPad Safari and other browsers without the Vibration API: the switch would do nothing, so leave it out
  if (!supported()) row.hidden = true;

  let attached = false;
  const render = (): void => {
    if (row.isConnected) attached = true;
    else if (attached) {
      listeners.delete(render);
      return;
    }
    const text = enabled ? '開' : '關';
    button.textContent = text;
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', `震動：${text}`);
  };
  button.addEventListener('click', () => setEnabled(!enabled));
  listeners.add(render);
  render();
  return row;
}
