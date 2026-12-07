// playfix r2 F1 (proves r1 item 6 at runtime): a side quest played to its last line through the real talk / spot
// path leaves the HUD side slot by itself (live loop, no manual refresh), the main slot keeps showing the open main
// quest next to it. Fails (exit 1) on any stale card. Live loop => withMobileGame (desktop viewport).
import { withMobileGame, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('tracker-clear');

await withMobileGame(Number(process.env.PORT || 8921), DESKTOP, async ({ page, ev }) => {
  const ids = await ev(() => {
    const E = window.__TAO_RPG__.questEngine;
    return E.defs.filter((q) => E.isSideQuest(q) && q.steps.length <= 4).slice(0, 40).map((q) => q.id);
  });
  const hud = () => ev(() => {
    const q = (s) => document.querySelector(s);
    const slot = (id, name) => (q(id)?.hidden === false ? q(name)?.textContent ?? '' : null);
    return { main: slot('#quest-tracker-main', '#qt-name'), side: slot('#quest-tracker-side', '#qt-side-name') };
  });
  let tried = 0;
  for (const id of ids) {
    if (tried >= 3) break;
    const r = await ev((qid) => {
      const g = window.__TAO_RPG__;
      const E = g.questEngine;
      g.closeAll();
      localStorage.removeItem('tao-tracker-hide-main');
      localStorage.removeItem('tao-tracker-hide-side');
      const main = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent && !E.isCollectionItem(q));
      if (main && !E.active.has(main.id)) { E.done.delete(main.id); E.active.set(main.id, 0); }
      E.active.set(qid, 0);
      E.startSide(qid);
      g.refreshQuestUi();
      const res = g.runQuest(qid, { fitWhen: true });
      return { done: res.done, name: E.get(qid).name.zh };
    }, id);
    if (!r.done) continue;
    tried++;
    await page.waitForFunction(() => window.__TAO_RPG__.mode() === 'explore', { timeout: 8000 }).catch(() => {});
    // live loop: the quest frame runs every 0.5 s; give a loaded machine up to 6 s
    await page.waitForFunction((name) => { const e = document.querySelector('#quest-tracker-side'); return !e || e.hidden || !(document.querySelector('#qt-side-name')?.textContent ?? '').includes(name); }, { timeout: 6000 }, r.name).catch(() => {});
    const h = await hud();
    const st = await ev((qid) => { const E = window.__TAO_RPG__.questEngine; return { active: E.active.has(qid), done: E.done.has(qid), trackedSide: E.trackedSide, sideStarted: E.sideStarted, mode: window.__TAO_RPG__.mode() }; }, id);
    console.log('state', id, JSON.stringify(st));
    t.ok(`${id}: finished side quest leaves the side slot`, h.side === null || !h.side.includes(r.name), JSON.stringify(h));
    t.ok(`${id}: main slot still shows the open main quest`, !!h.main, JSON.stringify(h));
  }
  t.ok('at least one side quest could be played to the end', tried > 0, `tried ${tried}`);
  t.done();
});
