// r6-wait: the next-step card shows only the REQUIREMENT (night / season ...) as a one-tap button, no 「等待」 tag.
// Real click on #qt-wait: only the part of the clock that does not fit changes, through the normal setPeriod / setSeason
// (the clock chip label follows), the card's wait row goes away, and the clock chip popover still switches back.
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWS = [
  ['desk', { width: 1280, height: 800, deviceScaleFactor: 1, hasTouch: false, isMobile: false }],
  ['mob', { width: 390, height: 844, deviceScaleFactor: 1, hasTouch: false, isMobile: false }],
];

await withGame('wait-tap', 8932, async (page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true); });
  for (const [name, vp] of VIEWS) {
    await page.setViewport(vp);
    await sleep(400);
    const r = {};
    // night requirement: quest W5 is the only open quest, clock at day -> label 夜晚; tap -> night, season unchanged
    await ev(() => {
      const g = window.__TAO_RPG__; const E = g.questEngine;
      g.closeAll();
      window.__TAO_UI__.setTrackerCollapsed(false);
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null; E.seen = new Set();
      E.active.set('W5', 0); E.sideStarted = 'W5'; E.trackedSide = 'W5'; // a picked side quest is the card when no main quest is open
      g.setSeason('rayon'); g.setTime('day');
      g.refreshQuestUi();
    });
    await sleep(300);
    const snap = () => ev(() => {
      const w = document.getElementById('qt-wait');
      const chip = document.getElementById('clock-chip').textContent.replace(/\s+/g, '');
      return {
        waitShown: !w.hidden, tag: w.querySelector('.qt-wait-tag') !== null, waitText: w.textContent.trim(), isButton: w.tagName === 'BUTTON',
        cardText: document.getElementById('quest-tracker-main').textContent.includes('等待'),
        chip, name: document.getElementById('qt-name').textContent,
        bodyHidden: document.getElementById('qt-body').hidden,
      };
    });
    r.before = await snap();
    r.clockBefore = await ev(() => ({ s: window.__TAO_RPG__.state?.season ?? null, p: window.__TAO_RPG__.state?.period ?? null }));
    if (!r.before.waitShown) {
      r.focus = await ev(() => { const f = window.__TAO_RPG__.focus?.(); return f ? { q: f.quest?.id, kind: f.kind, wait: f.wait } : null; });
      console.log('FAIL wait-tap: night requirement not shown', JSON.stringify(r));
      process.exitCode = 1;
      return r;
    }
    await page.click('#qt-wait');
    await sleep(350);
    r.after = await snap();
    r.clockAfter = await ev(() => ({ s: window.__TAO_RPG__.state?.season ?? null, p: window.__TAO_RPG__.state?.period ?? null }));
    // back through the clock chip popover
    await page.click('#clock-chip');
    await sleep(200);
    await page.click('#time-day');
    await sleep(300);
    await ev(() => window.__TAO_RPG__.refreshQuestUi(false)); // (the sim is paused here: the frame loop that does this in play)
    r.back = { chip: await ev(() => document.getElementById('clock-chip').textContent.replace(/\s+/g, '')), wait: (await snap()).waitShown };
    // season requirement: a main quest that only waits for the flying fish season, clock at winter: tap changes the season only
    await ev(() => {
      const g = window.__TAO_RPG__; const E = g.questEngine;
      const q = E.defs.find((d) => d.line === 'main' && d.playable && !d.silent && d.seasons?.length === 1 && d.seasons[0] === 'spring' && !d.needsItem && !d.requiresOutfit);
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
      E.active.set(q.id, 0);
      g.setSeason('off'); g.setTime('day');
      g.refreshQuestUi();
    });
    await sleep(300);
    r.sBefore = await snap();
    r.sClockBefore = await ev(() => ({ s: window.__TAO_RPG__.state.season, p: window.__TAO_RPG__.state.period }));
    await page.click('#qt-wait');
    await sleep(350);
    r.sAfter = await snap();
    r.sClockAfter = await ev(() => ({ s: window.__TAO_RPG__.state.season, p: window.__TAO_RPG__.state.period }));
    out[name] = r;
  }
  const bad = [];
  for (const [name, r] of Object.entries(out)) {
    if (!r.before.waitShown || !r.before.isButton) bad.push(`${name}: requirement button not shown`);
    if (r.before.tag || r.before.cardText) bad.push(`${name}: 「等待」 still on the card`);
    if (r.before.waitText !== '夜晚') bad.push(`${name}: label ${r.before.waitText}`);
    if (r.clockAfter.p !== 'night') bad.push(`${name}: tap did not set night (${r.clockAfter.p})`);
    if (r.clockAfter.s !== r.clockBefore.s) bad.push(`${name}: tap changed the season too`);
    if (r.after.waitShown) bad.push(`${name}: requirement still shown after tap`);
    if (!r.after.chip.includes('夜')) bad.push(`${name}: clock chip did not follow (${r.after.chip})`);
    if (r.after.bodyHidden) bad.push(`${name}: tap collapsed the card`);
    if (r.back.chip === r.after.chip) bad.push(`${name}: clock chip popover could not switch back`);
    if (!r.back.wait) bad.push(`${name}: requirement not back after switching to day`);
    if (!r.sBefore.waitShown || r.sBefore.cardText || r.sBefore.waitText !== '飛魚季') bad.push(`${name}: season label ${JSON.stringify(r.sBefore.waitText)}`);
    if (!['rayon', 'meyvanwa'].includes(r.sClockAfter.s)) bad.push(`${name}: season tap gave ${r.sClockAfter.s}`);
    if (r.sClockAfter.p !== r.sClockBefore.p) bad.push(`${name}: season tap changed the period too`);
    if (r.sAfter.waitShown) bad.push(`${name}: season requirement still shown after tap`);
  }
  out.bad = bad;
  out.pass = bad.length === 0;
  console.log(out.pass ? 'PASS wait-tap' : 'FAIL wait-tap');
  if (!out.pass) { console.log(JSON.stringify(out, null, 1)); process.exitCode = 1; }
  return out;
});
