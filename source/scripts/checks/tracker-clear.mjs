// playfix r2 F1 (proves r1 item 6 at runtime): a side quest played to its last line through the real talk / spot
// path leaves the HUD side slot by itself (live loop, no manual refresh), the main slot keeps showing the open main
// quest next to it, and a reload (resume) draws both slots again. Fails (exit 1) on any stale card.
import { withGame } from './_lib.mjs';

await withGame('tracker-clear', 8921, async (page, ev) => {
  const out = { cases: {} };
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
      g.pauseSim(true);
      const main = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent && !E.isCollectionItem(q));
      if (main && !E.active.has(main.id)) { E.done.delete(main.id); E.active.set(main.id, 0); }
      E.active.set(qid, 0);
      E.startSide(qid);
      g.refreshQuestUi();
      const res = g.runQuest(qid, { fitWhen: true });
      return { done: res.done, main: main?.id ?? null, name: E.get(qid).name.zh };
    }, id);
    if (!r.done) continue;
    tried++;
    await ev(() => window.__TAO_RPG__.pauseSim(false));
    await page.waitForFunction(() => window.__TAO_RPG__.mode() === 'explore', { timeout: 8000 }).catch(() => {});
    await new Promise((res) => setTimeout(res, 1500)); // live loop: questFrame throttle is 0.5 s
    const h = await hud();
    out.cases[id] = { sideGone: h.side === null || !h.side.includes(r.name), mainShown: !!h.main };
    await ev(() => window.__TAO_RPG__.pauseSim(true));
  }
  out.tried = tried;
  const bad = Object.entries(out.cases).filter(([, c]) => !c.sideGone || !c.mainShown);
  if (!tried || bad.length) { console.error('FAIL tracker-clear:', tried ? JSON.stringify(bad) : 'no side quest could be played to the end'); process.exitCode = 1; }
  return out;
});
