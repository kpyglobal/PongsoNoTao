// playfix r3b: every label on the travel map (環島傳送) — the pin labels and the tracked-quest label — lies fully inside the map frame
// r3d: no label is clipped (scrollWidth/Height > client, or text-overflow: ellipsis active) in zh, en and 中文＋English.
// on phones (portrait / landscape / small), tablet-ish and desktop screens, also at the largest text size.
// r3c: no two labels overlap by more than 2px², and no label covers a pin dot / the tracked-quest mark / the you-are-here mark (both FAIL).
import { withGame, reloadInLang } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRACK = ['Q07', 'A2', 'Y3'];
const VIEWPORTS = [
  [390, 844, 2], [844, 390, 2], [320, 568, 2], [360, 640, 2], [420, 900, 2], [1280, 800, 1], [1440, 900, 1],
];
await withGame('map-labels', 8910, async (page, ev) => {
  const out = { rows: {}, overlaps: {} };
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true); });
  // track a quest so the quest label is on the map as well
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null;
    E.active.set('Q07', 0); E.track('Q07');
    g.refreshQuestUi();
  });
  const measure = () => ev(() => {
    const map = document.getElementById('travel-map');
    const f = map.getBoundingClientRect();
    const labs = [...map.querySelectorAll('.travel-pin .lab, .travel-quest .tq-label')].filter((e) => e.getClientRects().length && getComputedStyle(e.closest('.travel-pin, .travel-quest')).display !== 'none');
    const rects = labs.map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.closest('.travel-pin')?.dataset.id ?? 'quest', side: (/lab-([lrtb])/.exec(e.parentElement.className) ?? [])[1] ?? 'r', l: r.left, t: r.top, r: r.right, b: r.bottom, text: e.textContent.trim().slice(0, 12) };
    });
    const bad = rects.filter((r) => r.l < f.left - 1 || r.r > f.right + 1 || r.t < f.top - 1 || r.b > f.bottom + 1).map((r) => ({ id: r.id, text: r.text, side: r.side, dl: Math.round(f.left - r.l), dr: Math.round(r.r - f.right), dt: Math.round(f.top - r.t), db: Math.round(r.b - f.bottom) }));
    const ov = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (w > 0 && h > 0 && w * h > 2) ov.push(`${a.id}~${b.id}:${Math.round(w * h)}`);
    }
    const dots = [...map.querySelectorAll('.travel-pin .dot, .travel-quest .tq-mark, #travel-you')]
      .filter((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e.closest('.travel-pin, .travel-quest') ?? e).display !== 'none')
      .map((e) => ({ id: e.closest('.travel-pin')?.dataset.id ?? (e.closest('.travel-quest') ? 'quest' : 'you'), r: e.getBoundingClientRect() }));
    const cover = [];
    for (const a of rects) for (const d of dots) {
      const w = Math.min(a.r, d.r.right) - Math.max(a.l, d.r.left), h = Math.min(a.b, d.r.bottom) - Math.max(a.t, d.r.top);
      if (w > 0 && h > 0 && w * h > 2) cover.push(`${a.id}>${d.id}:${Math.round(w * h)}`);
    }
    const clip = [];
    for (const lab of labs) for (const e of [lab, ...lab.querySelectorAll('*')]) {
      const cs = getComputedStyle(e);
      const bad = e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
      const ell = cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible';
      if ((bad && e.clientWidth > 0) || ell) clip.push(`${lab.closest('.travel-pin')?.dataset.id ?? 'quest'}:${e.className || e.tagName}:${bad ? `${e.scrollWidth}x${e.scrollHeight}>${e.clientWidth}x${e.clientHeight}` : ''}${ell ? ' ellipsis' : ''}`);
    }
    // a label whose text was cut short in code (… / ...) counts as clipped, too
    for (const lab of labs) if (/…|\.\.\.\s*$/.test(lab.textContent)) clip.push(`${lab.closest('.travel-pin')?.dataset.id ?? 'quest'}:text ends with an ellipsis: ${lab.textContent.trim().slice(0, 30)}`);
    return { clip, cover, n: rects.length, frame: [Math.round(f.width), Math.round(f.height)], bad, ov, sides: Object.fromEntries(rects.map((r) => [r.id, r.side])) };
  });
  let allOk = true, total = 0;
  for (const lang of ['zh', 'en', 'zhen']) {
   if (lang !== 'zh') {
    await reloadInLang(page, lang);
    await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true); const E = g.questEngine; E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null; E.active.set('Q07', 0); E.track('Q07'); g.refreshQuestUi(); });
   }
  for (const size of ['m', 'l']) {
    await ev((s) => window.__TAO_UI__.setTextSize(s, false), size);
    for (const [w, h, dpr] of VIEWPORTS) {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, hasTouch: false, isMobile: false });
      await sleep(300);
      for (const q of TRACK) {
        // r3e: three tracked quests with long names (Q07 main; A2, Y3 side). Q07 keeps the plain key, the others add the quest id
        await ev((id) => {
          const g = window.__TAO_RPG__; const E = g.questEngine;
          E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null; E.tracked = null;
          E.active.set(id, 0);
          if (id !== 'Q07') { E.sideStarted = id; E.trackedSide = id; g.fitWhen?.(id); }
          E.track(id); g.refreshQuestUi();
        }, q);
        await ev(() => { document.getElementById('btn-travel').click(); });
        await sleep(900);
        const m = await measure();
        const key = `${lang}-${w}x${h}-${size}${q === 'Q07' ? '' : `-${q}`}`;
        out.rows[key] = { n: m.n, bad: m.bad.length, clip: m.clip.length, quest: m.sides.quest ? 1 : 0 };
        if (m.clip.length) (out.clips ??= {})[key] = m.clip;
        if (m.bad.length) out.rows[key].detail = m.bad;
        if (m.ov.length) out.overlaps[key] = m.ov;
        if (m.cover.length) (out.covers ??= {})[key] = m.cover;
        if (m.bad.length || m.ov.length || m.cover.length || m.clip.length || m.n < 12 || !m.sides.quest) allOk = false;
        total += m.n;
        await ev(() => { document.getElementById('travel-close').click(); });
        await sleep(250);
      }
    }
  }
  }
  // the map is open while the screen changes (resize / orientation): labels re-fit by themselves
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, hasTouch: false, isMobile: false });
  await ev(() => { const g = window.__TAO_RPG__; const E = g.questEngine; E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null; E.tracked = null; E.active.set('Q07', 0); E.track('Q07'); g.refreshQuestUi(); });
  await ev(() => { document.getElementById('btn-travel').click(); });
  await sleep(700);
  await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, hasTouch: false, isMobile: false });
  await sleep(700);
  const live = await measure();
  out.liveResize = { n: live.n, bad: live.bad.length, ov: live.ov.length, cover: live.cover.length, clip: live.clip.length };
  if (live.bad.length || live.clip.length || live.ov.length || live.cover.length || live.n < 12) allOk = false;
  await ev(() => { document.getElementById('travel-close').click(); });
  out.total = total;
  out.pass = allOk;
  console.log(out.pass ? 'PASS map-labels' : 'FAIL map-labels');
  if (!out.pass) process.exitCode = 1;
  return out;
});
