// r3d: with the travel map (環島傳送) open, no visible HUD element (chips, party, quest trackers, pop-up toast, brand, buttons)
// intersects the map frame (phones portrait / landscape / small); after it closes — by 回到遊戲, Esc, a tap on the backdrop or by
// travelling — the HUD (tracker) is back, nothing stays hidden.
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWPORTS = [[390, 844], [360, 640], [320, 568], [844, 390]];
await withGame('travel-hud', 8912, async (page, ev) => {
  const out = { rows: {}, closes: {} };
  await ev(() => {
    const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true);
    const E = g.questEngine; E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null;
    E.active.set('Q07', 0); E.track('Q07'); g.refreshQuestUi();
  });
  const hudSel = '#hud, #hud *, .quest-trackers, .quest-trackers *, #unlock-toast, #unlock-toast *, .party-bar, .party-split, .tide-pill';
  const visibleHud = () => ev((sel) => {
    const f = document.getElementById('travel-map').getBoundingClientRect();
    const hit = [];
    for (const e of document.querySelectorAll(sel)) {
      for (let a = e; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) { a = null; hit.skip = true; break; }
      }
      if (hit.skip) { hit.skip = false; continue; }
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top) hit.push(`${e.id ? '#' + e.id : ''}.${String(e.className).split(' ')[0]}`);
    }
    return [...new Set(hit)];
  }, hudSel);
  const trackerShown = () => ev(() => { const t = document.querySelector('.quest-tracker:not([hidden])'); if (!t) return false; const cs = getComputedStyle(t); const h = getComputedStyle(document.getElementById('hud')); return cs.visibility !== 'hidden' && h.visibility !== 'hidden' && t.getBoundingClientRect().height > 10; });
  let ok = true;
  for (const [w, h] of VIEWPORTS) {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, hasTouch: false, isMobile: false });
    await sleep(300);
    await ev(() => window.__TAO_UI__.toast('Test', 'pop-up'));
    const before = await trackerShown();
    await ev(() => { document.getElementById('btn-travel').click(); });
    await sleep(900);
    const hit = await visibleHud();
    out.rows[`${w}x${h}`] = { trackerBefore: before, overlapping: hit };
    if (!before || hit.length) ok = false;
    await ev(() => { document.getElementById('travel-close').click(); });
    await sleep(300);
    if (!(await trackerShown())) { ok = false; out.rows[`${w}x${h}`].afterClose = 'tracker missing'; }
  }
  // every way out gives the HUD back
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, hasTouch: false, isMobile: false });
  const open = async () => { await ev(() => { document.getElementById('btn-travel').click(); }); await sleep(700); };
  await open(); await page.keyboard.press('Escape'); await sleep(400);
  out.closes.esc = { sheet: await ev(() => document.getElementById('travel-sheet').style.display), tracker: await trackerShown() };
  await open(); await page.mouse.click(195, 3); await sleep(400);
  out.closes.backdrop = { sheet: await ev(() => document.getElementById('travel-sheet').style.display), tracker: await trackerShown() };
  await open();
  await ev(() => { document.querySelector('.travel-pin[data-id]')?.click(); });
  await sleep(1500);
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll?.(); });
  out.closes.travel = { sheet: await ev(() => document.getElementById('travel-sheet').style.display), tracker: await trackerShown(), hidden: await ev(() => document.getElementById('ui-root')?.classList.contains('travel-open') ?? null) };
  for (const k of Object.values(out.closes)) if (k.sheet !== 'none' || !k.tracker) ok = false;
  out.pass = ok;
  console.log(ok ? 'PASS travel-hud' : 'FAIL travel-hud');
  if (!ok) process.exitCode = 1;
  return out;
});
