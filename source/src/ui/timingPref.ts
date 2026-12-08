/**
 * playfix r4 A3: 採集時機綠區 — whether the gathering timing mini-games show the green window.
 * ON (default) = play the timing game; OFF = a gathering mini-game succeeds on its own (same result and rewards).
 * Saved in localStorage['tao-timing-window']; a missing / unknown value means ON (old saves load as before).
 */
export const TIMING_WINDOW_KEY = 'tao-timing-window';

export function readTimingWindow(): boolean {
  try {
    return localStorage.getItem(TIMING_WINDOW_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeTimingWindow(on: boolean): void {
  try {
    localStorage.setItem(TIMING_WINDOW_KEY, on ? 'on' : 'off');
  } catch {
    /* private browsing */
  }
  window.dispatchEvent(new CustomEvent('tao:timing-window', { detail: on }));
}

/** the two-button 開 / 關 switch for the settings page */
export function timingWindowToggle(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'lang-toggle timing-toggle';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', '採集時機綠區');
  const paint = (): void => {
    const cur = readTimingWindow();
    for (const b of wrap.querySelectorAll<HTMLButtonElement>('button')) {
      const on = (b.dataset.timingWindow === 'on') === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  };
  for (const [id, label] of [['on', '開'], ['off', '關']] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.timingWindow = id;
    b.setAttribute('role', 'radio');
    b.textContent = label;
    b.addEventListener('click', () => {
      writeTimingWindow(id === 'on');
      paint();
    });
    wrap.append(b);
  }
  paint();
  return wrap;
}
