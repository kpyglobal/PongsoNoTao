/**
 * S5 6.1: photo mode preference. 'viewfinder' (default) opens the painted viewfinder at a scenic spot;
 * 'quick' keeps the S1.F one-tap snap. Saved in localStorage['tao-snap-mode'].
 */
export type SnapMode = 'viewfinder' | 'quick';
export const SNAP_MODE_KEY = 'tao-snap-mode';

export function readSnapMode(): SnapMode {
  try {
    return localStorage.getItem(SNAP_MODE_KEY) === 'quick' ? 'quick' : 'viewfinder';
  } catch {
    return 'viewfinder';
  }
}

export function writeSnapMode(m: SnapMode): void {
  try {
    localStorage.setItem(SNAP_MODE_KEY, m);
  } catch {
    /* private browsing */
  }
  window.dispatchEvent(new CustomEvent('tao:snap-mode', { detail: m }));
}

/** viewfinder gyro (phone tilt) on / off. Default on; saved in localStorage['tao-vf-gyro']. */
export const GYRO_KEY = 'tao-vf-gyro';

export function readGyroPref(): boolean {
  try {
    return localStorage.getItem(GYRO_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeGyroPref(on: boolean): void {
  try {
    localStorage.setItem(GYRO_KEY, on ? 'on' : 'off');
  } catch {
    /* private browsing */
  }
}

const OPTS: { id: SnapMode; label: string }[] = [
  { id: 'viewfinder', label: '取景器' },
  { id: 'quick', label: '一鍵快拍' },
];

/** the two-button switch for the settings page (built with DOM calls so it keeps its own click handlers) */
export function snapModeToggle(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'lang-toggle snap-toggle';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', '拍照方式');
  const paint = (): void => {
    const cur = readSnapMode();
    for (const b of wrap.querySelectorAll<HTMLButtonElement>('button')) {
      const on = b.dataset.snapMode === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  };
  for (const o of OPTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.snapMode = o.id;
    b.setAttribute('role', 'radio');
    b.textContent = o.label;
    b.addEventListener('click', () => {
      writeSnapMode(o.id);
      paint();
    });
    wrap.append(b);
  }
  paint();
  return wrap;
}
