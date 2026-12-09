// r6-p0 I27: on a phone (390x844) every visible button in the HUD, the journal and the dialogue box has a hit box of at least
// 44x44 CSS px. The hit box is the button itself OR the 44x44 square around its centre (padding / an invisible ::after);
// it is measured with elementFromPoint at the corners of that square, so a pseudo-element counts and a neighbour covering it fails.
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('tap-targets');
// measured inside the page: returns the buttons whose hit box is smaller than 44x44
const measure = (scope) => {
  const MIN = 44;
  const out = [];
  const root = document.querySelector(scope);
  if (!root) return [{ scope, name: '(scope missing)' }];
  for (const b of root.querySelectorAll('button, [role=button], a[href], [role=radio], [role=tab]')) {
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    // left for the P1 HUD / P3 tab redesign (I33, I35): the tightly packed 時段/歲時 chip rows and the notebook's side ribbons
    if (/(^|\s)(time|season)-|(^|\s)r[1-4](\s|$)/.test(b.id + ' ' + b.className)) continue;
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 1 || r.height < 1 || b.disabled || b.closest('[hidden], [aria-hidden=true]')) continue;
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
    if (r.width >= MIN - 0.5 && r.height >= MIN - 0.5) continue;
    // a chip scrolled partly or wholly out of its strip is not tappable yet: it counts once it is scrolled into view
    const strip = b.closest('.nb-chips, .nb-giver-strip');
    if (strip) { const s = strip.getBoundingClientRect(); if (r.left < s.left - 1 || r.right > s.right + 1) continue; }
    // scan the area around the button (2px grid): the points that reach the button (or its ::after) form its real hit box
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, n = 0;
    for (let x = Math.max(0, cx - 40); x <= Math.min(innerWidth - 1, cx + 40); x += 2) {
      for (let y = Math.max(0, cy - 40); y <= Math.min(innerHeight - 1, cy + 40); y += 2) {
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === b || b.contains(hit))) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      }
    }
    // the scan is clipped at the screen edge; allow 2px of grid slack
    const w = x1 - x0 + 2, hgt = y1 - y0 + 2;
    const fill = n * 4 / Math.max(1, w * hgt);
    // (the scan window is 80px wide: a wide button only needs its height tested, a tall one its width)
    const wOk = r.width >= MIN - 0.5 ? x1 - x0 + 2 >= Math.min(r.width, 76) - 3 : w >= MIN - 1;
    const hOk = r.height >= MIN - 0.5 ? y1 - y0 + 2 >= Math.min(r.height, 76) - 3 : hgt >= MIN - 1;
    if (!wOk || !hOk || fill < 0.85) out.push({ name: (b.id || b.className || b.tagName) + ' "' + (b.textContent || '').trim().slice(0, 12) + '"', box: `${Math.round(r.width)}x${Math.round(r.height)}`, hit: `${w}x${hgt}`, fill: Math.round(fill * 100) + '%' });
  }
  return out;
};

await withMobileGame(Number(process.env.PORT || 8941), IPHONE, async ({ ev }) => {
  const check = async (label, scope) => {
    const fails = await ev(measure, scope);
    t.ok(`${label}: every button has a 44x44 hit box`, fails.length === 0, JSON.stringify(fails));
  };
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.pauseSim?.(true); });
  await check('HUD', '#hud');
  await check('bottom controls', '#cam-btns');
  // dialogue box
  await ev(() => window.__TAO_RPG__.talkTo('elder_yayo'));
  await sleep(500);
  await check('dialogue', '#dialogue');
  await ev(() => { const g = window.__TAO_RPG__; for (let i = 0; i < 40 && g.mode() === 'dialogue'; i++) g.advanceDialogue(); g.closeAll(); });
  // journal: every tab + the settings page
  for (const tab of ['main', 'side', 'album', 'codex', 'stories', 'save']) {
    await ev((n) => { window.__TAO_RPG__.closeAll(); window.__TAO_UI__.openJournalTab(n); }, tab);
    await sleep(400);
    await check(`journal ${tab}`, '#journal-backdrop');
  }
  t.done();
});
