/**
 * Settings UI module for the quality tier switch (自動 / 高品質 / 標準 / 順暢).
 * Kept in its own small module so HUD / settings lines can merge cleanly.
 */
import { quality, readQualityPref, writeQualityPref, type QualityPref, type QualityTier } from '../core/quality';
import { isEn } from './i18n';

const LABELS_ZH: Record<QualityPref, string> = {
  auto: '自動',
  high: '高品質',
  standard: '標準',
  smooth: '順暢',
};

const LABELS_EN: Record<QualityPref, string> = {
  auto: 'Auto',
  high: 'High',
  standard: 'Standard',
  smooth: 'Smooth',
};

const TIER_ZH: Record<QualityTier, string> = {
  high: '高品質',
  standard: '標準',
  smooth: '順暢',
};

const TIER_EN: Record<QualityTier, string> = {
  high: 'High',
  standard: 'Standard',
  smooth: 'Smooth',
};

const OPTIONS: readonly QualityPref[] = ['auto', 'high', 'standard', 'smooth'];

/** Four-way 自動 / 高品質 / 標準 / 順暢 radio group for the settings page */
export function qualityPrefToggle(): HTMLElement {
  const en = isEn();
  const labels = en ? LABELS_EN : LABELS_ZH;
  const tierLabels = en ? TIER_EN : TIER_ZH;

  const box = document.createElement('div');
  box.className = 'quality-pref-wrap';

  const wrap = document.createElement('div');
  wrap.className = 'lang-toggle quality-toggle';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', en ? 'Graphics quality' : '畫面品質');

  const note = document.createElement('span');
  note.className = 'muted quality-tier-note';
  note.style.cssText = 'display:block;font-size:0.78em;margin-top:3px;';

  let attached = false;
  const dispose = (): void => {
    window.removeEventListener('tao:quality-change', paint);
    observer.disconnect();
  };
  // remove the listener as soon as the settings panel goes away, even if no quality change happened meanwhile
  const observer = new MutationObserver((records) => {
    if (box.isConnected) {
      attached = true;
      return;
    }
    if (!attached) {
      for (const rec of records) {
        for (const n of rec.addedNodes) if (n.contains(box)) attached = true;
        if (attached) break;
      }
    }
    if (attached) dispose();
  });
  const paint = (): void => {
    const pref = readQualityPref();
    const q = quality();
    for (const b of wrap.querySelectorAll<HTMLButtonElement>('button')) {
      const on = b.dataset.qualityPref === pref;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    note.textContent = pref === 'auto'
      ? (en ? `Active: ${tierLabels[q.tier]}` : `目前：${tierLabels[q.tier]}`)
      : '';
    note.hidden = pref !== 'auto';
  };

  for (const id of OPTIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.qualityPref = id;
    b.setAttribute('role', 'radio');
    b.textContent = labels[id];
    b.addEventListener('click', () => {
      writeQualityPref(id);
      paint();
    });
    wrap.append(b);
  }

  window.addEventListener('tao:quality-change', paint);
  observer.observe(document, { childList: true, subtree: true });
  paint();
  box.append(wrap, note);
  return box;
}
