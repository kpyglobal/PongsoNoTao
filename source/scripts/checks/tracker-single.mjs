// r6-p1 U4: ONE 下一步 card + ONE clock chip, on desktop (1280x800) and mobile (390x844).
// - exactly one tracker card; collapsed by default (下一步 tag + quest name); tapping the head expands / collapses
// - #clock-chip opens a popover with the time / season chips; picking a season updates the chip label and closes it
// - a picked side quest adds the 進行中支線 row and does not change the card's quest name
// - the journal marks a newly unlocked quest 新, and not after it was looked at once (reopen); the K1–K6 key people sit under ONE row
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWS = [
  ['desk', { width: 1280, height: 800, deviceScaleFactor: 1, hasTouch: false, isMobile: false }],
  ['mob', { width: 390, height: 844, deviceScaleFactor: 1, hasTouch: false, isMobile: false }], // (isMobile / hasTouch would reload the page)
];

await withGame('tracker-single', 8931, async (page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true); });
  for (const [name, vp] of VIEWS) {
    await page.setViewport(vp);
    await sleep(400);
    const r = {};
    // a known state: Q07 is the focus quest, side quest picked later
    await ev(() => {
      const g = window.__TAO_RPG__; const E = g.questEngine;
      g.closeAll();
      localStorage.removeItem('tao-tracker-collapsed');
      window.__TAO_UI__.setTrackerCollapsed(true);
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
      E.seen = new Set();
      E.active.set('Q07', 0);
      g.refreshQuestUi();
    });
    await sleep(300);
    r.single = await ev(() => ({
      cards: document.querySelectorAll('.quest-trackers .quest-tracker').length,
      sideCard: !!document.getElementById('quest-tracker-side'),
      shown: document.getElementById('quest-tracker-main').hidden === false,
      tag: document.getElementById('qt-line').textContent,
      name: document.getElementById('qt-name').textContent,
      bodyHidden: document.getElementById('qt-body').hidden,
    }));
    await page.click('#qt-card-main');
    await sleep(150);
    r.expanded = await ev(() => ({ bodyHidden: document.getElementById('qt-body').hidden, aria: document.getElementById('qt-card-main').getAttribute('aria-expanded') }));
    await page.click('#qt-card-main');
    await sleep(150);
    r.collapsedAgain = await ev(() => document.getElementById('qt-body').hidden);

    // clock chip + popover
    const chipText = () => ev(() => document.getElementById('clock-chip').textContent.replace(/\s+/g, ''));
    r.chip = { exists: await ev(() => !!document.getElementById('clock-chip')), oldBar: await ev(() => !!document.querySelector('.hud-left > .chipbar')), popHidden: await ev(() => document.getElementById('clock-pop').hidden) };
    await page.click('#clock-chip');
    await sleep(200);
    r.chip.opened = await ev(() => ({ hidden: document.getElementById('clock-pop').hidden, expanded: document.getElementById('clock-chip').getAttribute('aria-expanded'), times: document.querySelectorAll('#clock-pop #time-chips .chip').length, seasons: document.querySelectorAll('#clock-pop #season-chips .chip').length }));
    await page.click('#season-off');
    await sleep(250);
    r.chip.afterPick = { hidden: await ev(() => document.getElementById('clock-pop').hidden), label: await chipText() };
    await page.click('#clock-chip');
    await sleep(150);
    await page.keyboard.press('Escape');
    await sleep(150);
    r.chip.escClosed = await ev(() => document.getElementById('clock-pop').hidden);
    await page.click('#clock-chip');
    await sleep(150);
    await page.mouse.click(Math.round(vp.width / 2), Math.round(vp.height - 3));
    await sleep(150);
    r.chip.outsideClosed = await ev(() => document.getElementById('clock-pop').hidden);
    await ev(() => window.__TAO_RPG__.setSeason('rayon'));

    // picked side quest: a row, the card stays
    r.side = await ev(() => {
      const g = window.__TAO_RPG__; const E = g.questEngine;
      const s = E.defs.find((x) => E.isSideQuest(x) && x.playable && !x.silent);
      E.active.set(s.id, 0);
      const before = document.getElementById('qt-name').textContent;
      E.startSide(s.id);
      g.refreshQuestUi();
      const row = document.getElementById('qt-side');
      return { sideName: s.name.zh, before, after: document.getElementById('qt-name').textContent, rowShown: !row.hidden, rowText: document.getElementById('qt-side-name').textContent };
    });
    await ev(() => { const g = window.__TAO_RPG__; const E = g.questEngine; E.sideStarted = null; E.trackedSide = null; g.refreshQuestUi(); });

    // journal: 新 on a newly unlocked quest, not after reopening; K group row
    await ev(() => {
      const g = window.__TAO_RPG__; const E = g.questEngine;
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.seen = new Set();
      for (const id of ['Q05', 'Q07', 'K1', 'K2', 'K3', 'K4', 'K5', 'K6']) E.active.set(id, 0);
      g.refreshQuestUi();
      g.openJournal();
    });
    await sleep(900);
    await ev(() => window.__TAO_UI__.openJournalTab('main'));
    await sleep(500);
    const jr = () => ev(() => ({
      newCells: [...document.querySelectorAll('#nb-list .nb-cell')].filter((c) => c.querySelector('.nb-cell-badge')?.textContent === '新').map((c) => c.dataset.qid),
      cells: [...document.querySelectorAll('#nb-list .nb-cell')].map((c) => c.dataset.qid),
      kRow: document.querySelectorAll('#nb-list .nb-kgroup').length,
      kText: document.querySelector('#nb-list .nb-kgroup .nb-kg-name')?.textContent ?? null,
      next: document.querySelector('#nb-list .nb-next')?.dataset.qid ?? null,
    }));
    r.journalFirst = await jr();
    await ev(() => window.__TAO_RPG__.closeJournal());
    await sleep(900);
    await ev(() => { window.__TAO_RPG__.refreshQuestUi(); window.__TAO_RPG__.openJournal(); });
    await sleep(900);
    await ev(() => window.__TAO_UI__.openJournalTab('main'));
    await sleep(500);
    r.journalSecond = await jr();
    await page.click('#nb-list .nb-kgroup');
    await sleep(300);
    r.kOpen = await jr();
    await ev(() => window.__TAO_RPG__.closeJournal());
    await sleep(700);
    out[name] = r;
  }
  const ok = Object.values(out).every((r) =>
    r.single.cards === 1 && !r.single.sideCard && r.single.shown && r.single.tag === '下一步' && r.single.name.length > 0 && r.single.bodyHidden === true
    && r.expanded.bodyHidden === false && r.expanded.aria === 'true' && r.collapsedAgain === true
    && r.chip.exists && !r.chip.oldBar && r.chip.popHidden === true
    && r.chip.opened.hidden === false && r.chip.opened.expanded === 'true' && r.chip.opened.times === 4 && r.chip.opened.seasons === 5
    && r.chip.afterPick.hidden === true && r.chip.afterPick.label.includes('冬季')
    && r.chip.escClosed === true && r.chip.outsideClosed === true);
  // the journal and side-row details are compared one by one for a readable failure
  const bad = [];
  for (const [name, r] of Object.entries(out)) {
    if (r.single.cards !== 1) bad.push(`${name}: cards ${r.single.cards}`);
    if (r.side.before !== r.side.after) bad.push(`${name}: card name changed by the picked side quest (${r.side.before} -> ${r.side.after})`);
    if (!r.side.rowShown) bad.push(`${name}: no 進行中支線 row`);
    if (!r.journalFirst.newCells.length) bad.push(`${name}: no 新 on a newly unlocked quest`);
    if (r.journalSecond.newCells.length) bad.push(`${name}: 新 still there after reopening (${r.journalSecond.newCells})`);
    if (r.journalFirst.kRow !== 1 || !/\(?（?\d\/6/.test(r.journalFirst.kText ?? '')) bad.push(`${name}: K group row missing (${r.journalFirst.kText})`);
    if (r.journalFirst.cells.some((id) => /^K[1-6]$/.test(id))) bad.push(`${name}: K cells listed while the group is collapsed`);
    if (!r.kOpen.cells.some((id) => /^K[1-6]$/.test(id))) bad.push(`${name}: expanding the K group does not list the key people`); // (the grid pages: not all six are on page 1)
    if (!r.journalFirst.next) bad.push(`${name}: no 下一步 strip in the journal`);
  }
  out.bad = bad;
  out.pass = ok && bad.length === 0;
  console.log(out.pass ? 'PASS tracker-single' : 'FAIL tracker-single');
  if (!out.pass) { console.log(JSON.stringify(out, null, 1)); process.exitCode = 1; }
  return out;
});
