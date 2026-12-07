// playfix r2b F31: the 支線 header 「可接 N」 is the real number of quests that can be accepted (not the 6-card cap), a
// 「還有 N 個可接」 line says how many the small list hides, and the count drops after one is accepted.
import { withGame } from './_lib.mjs';

await withGame('side-count', 8927, async (_page, ev) => {
  const out = await ev(async () => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.closeAll();
    // unlock many side quests at once
    const sides = E.defs.filter((q) => E.isSideQuest(q)).slice(0, 14);
    for (const q of sides) { E.done.delete(q.id); E.active.set(q.id, 0); }
    E.sideStarted = null; E.trackedSide = null;
    g.refreshQuestUi();
    const read = () => {
      g.openQuests();
      window.__TAO_UI__.openJournalTab('side');
      const t = document.querySelector('#journal')?.textContent ?? '';
      const m = /可接\s*(\d+)/.exec(t);
      const more = /還有\s*(\d+)\s*個可接/.exec(t);
      const ready = g.questCards().filter((c) => c.line === 'side' && c.status === 'active' && !c.placeholder && c.id !== E.sideStarted).length;
      return { header: m ? Number(m[1]) : null, more: more ? Number(more[1]) : null, ready };
    };
    const a = read();
    E.startSide(sides[0].id);
    g.refreshQuestUi();
    const b = read();
    // 接取 still works after the page re-laid itself out: open a card, tap 接取 / 改做
    E.sideStarted = null; E.trackedSide = null; g.refreshQuestUi();
    g.openQuests();
    window.__TAO_UI__.openJournalTab('side');
    const cell = document.querySelector('#journal .nb-cell[data-qid]');
    cell?.click();
    window.dispatchEvent(new Event('resize'));
    const btn = document.querySelector('#journal [data-side-pick]');
    const want = btn?.dataset.sidePick ?? null;
    btn?.click();
    return { a, b, pick: { want, got: E.sideStarted } };
  });
  const bad = [];
  if (out.a.header !== out.a.ready) bad.push(`header ${out.a.header} != ready ${out.a.ready}`);
  if (out.a.ready > 6 && !(out.a.more > 0)) bad.push('no 還有 N 個可接 line although more than 6 are ready');
  if (out.b.header !== out.a.header - 1) bad.push(`count did not drop after accepting (${out.a.header} -> ${out.b.header})`);
  if (!out.pick.want || out.pick.got !== out.pick.want) bad.push(`接取 did not start the quest (${JSON.stringify(out.pick)})`);
  if (bad.length) { console.error('FAIL side-count:', bad.join('; ')); process.exitCode = 1; }
  return out;
});
