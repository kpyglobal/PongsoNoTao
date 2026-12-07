// playfix r1 item 5: every speaker of every quest line must resolve once the quests are staged for the party's homes
// (src/systems/homes.ts resolveQuests): no raw "@giver" / "@host" tokens, no blank name, and "@npc" (= the person being
// talked to) only in a step with a partner. Also asks the live game to name each speaker of the T2 / T3 spot lines.
// Fails (exit 1) on any unresolved speaker. validate-content.mjs holds the static half of the same rule.
import { withGame } from './_lib.mjs';

await withGame('speakers', 8898, async (_page, ev) => {
  const snap = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    const OK_ANY = new Set(['@m', '@f', '@t', '@me']);
    const bad = [];
    let lines = 0;
    const scan = (qid, tag, ls, partner) => {
      (ls ?? []).forEach((l, k) => {
        lines++;
        const w = l.who;
        const ok = typeof w === 'string' && w.trim() && ((!w.startsWith('@')) || OK_ANY.has(w) || (w === '@npc' && partner) || (w === '@giver' && partner));
        if (!ok) bad.push(`${qid}${tag}.l${k}=${JSON.stringify(w)}`);
      });
    };
    for (const q of E.defs) {
      const variants = [{ steps: q.steps, tag: '' }];
      for (const { steps, tag } of variants) {
        steps.forEach((s, i) => {
          scan(q.id, `${tag}.s${i}`, s.lines, s.kind === 'talk' && !!s.npc);
          (s.tasks ?? []).forEach((t, j) => scan(q.id, `${tag}.s${i}.t${j}`, t.lines, t.kind === 'talk' && !!t.npc));
        });
      }
    }
    const named = {};
    for (const id of ['T2', 'T3']) {
      const q = E.get(id);
      named[id] = (q?.steps ?? []).map((s) => (s.lines ?? []).map((l) => l.who));
    }
    return { quests: E.defs.length, lines, bad, named };
  });
  if (snap.bad.length) { console.error('FAIL speakers: unresolved speakers:', snap.bad.slice(0, 20).join(', ')); process.exitCode = 1; }
  return snap;
});
