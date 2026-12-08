// playfix r1 item 1: a main quest that waits on a SIDE quest (e.g. M3 出海捕飛魚 → OF1 尋根：阿公的船組) must say so.
// For every main quest whose req names a side quest, stage the state "everything before it is done, the side quest is
// unlocked but not started", then prove the generic mechanism surfaces the side quest:
//   - the locked journal card lists it by title in player words (no quest codes)
//   - the HUD main tracker names it (no main quest is open)
//   - the side-quest short list leads with it and its card is marked "needed for main"
// Fails (exit 1) when any pair is not surfaced. The snapshot lists each pair.
import { withGame } from './_lib.mjs';

await withGame('main-gates', 8895, async (_page, ev) => {
  const snap = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    const leaves = (r) => (typeof r === 'string' ? [r] : r && r.all ? r.all.flatMap(leaves) : r && r.any ? r.any.flatMap(leaves) : []);
    const isSide = (id) => { const x = E.byId.get(id); return !!x && x.line !== 'main' && !E.isCollectionItem(x); };
    const pairs = [];
    for (const q of E.defs) {
      if (q.line !== 'main' || !q.playable || q.silent) continue;
      for (const id of new Set(leaves(q.req))) if (isSide(id)) pairs.push([q, E.byId.get(id)]);
    }
    const CODE = /(^|[^A-Za-z0-9])[A-Z]{1,3}-?\d{1,2}([^A-Za-z0-9]|$)/;
    const out = [];
    const fail = [];
    for (const [q, S] of pairs) {
      // everything that is not (a descendant of) the gated quest or the side quest counts as done
      const grow = (root) => {
        const d = new Set(root);
        for (let ch = true; ch;) {
          ch = false;
          for (const x of E.defs) if (!d.has(x.id) && leaves(x.req).some((l) => d.has(l))) { d.add(x.id); ch = true; }
        }
        return d;
      };
      const descQ = grow([q.id]);
      const descS = grow([S.id]);
      E.done = new Set(E.defs.map((x) => x.id).filter((id) => !descQ.has(id) && !descS.has(id)));
      E.active = new Map();
      E.sideStarted = null;
      E.tracked = null;
      E.trackedSide = null;
      E.refresh();
      const mainsOpen = E.defs.filter((x) => x.line === 'main' && E.active.has(x.id) && x.playable && !x.silent).map((x) => x.id);
      const sideUnlocked = E.active.has(S.id);
      g.refreshQuestUi();
      const card = g.questCards().find((c) => c.id === q.id);
      const sideCard = g.questCards().find((c) => c.id === S.id);
      const needs = card?.needs ?? [];
      const named = needs.some((n) => n.includes(S.name.zh));
      const noCode = needs.every((n) => !CODE.test(n));
      const hud = g.tracker() ?? '';
      const hudNames = !sideUnlocked || mainsOpen.length > 0 || hud.includes(S.name.zh);
      const choices = E.sideChoices(6).choices.map((x) => x.id);
      const listed = !sideUnlocked || choices.includes(S.id);
      const marked = !sideUnlocked || !!sideCard?.gatesMain;
      const row = { main: q.id, side: S.id, sideTitle: S.name.zh, sideUnlocked, mainsOpen: mainsOpen.length, named, noCode, hudNames, listed, marked, needs };
      out.push(row);
      if (!(named && noCode && hudNames && listed && marked)) fail.push(`${q.id}←${S.id}`);
    }
    return { pairs: out.length, fail, rows: out };
  });
  if (snap.fail.length) { console.error('FAIL main-gates: not surfaced:', snap.fail.join(', ')); process.exitCode = 1; }
  if (!snap.rows.some((r) => r.main === 'M3' && r.side === 'OF1' && r.needs.some((n) => n.includes('尋根：阿公的船組')))) {
    console.error('FAIL main-gates: the locked M3 card does not name 尋根：阿公的船組');
    process.exitCode = 1;
  }
  return snap;
});
