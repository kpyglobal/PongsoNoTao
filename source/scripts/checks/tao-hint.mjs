// playfix r1 item 2: the Tao-only hint must reach a first-time player. Q05 (visit the key people of the villages) is
// a "tier: tao" hint held by the 紅頭 elder; X03 (and so the finale Z1) needs flag tao_hint_heard + the hint in
// questEngine.heard. Two routes, both must work with no debug flag:
//   A  the player talks to the elder while Q05 is still open
//   B  Q05 is already done (four other villages first), the elder is met last
// then the teacher translates (X03 done) and Z1 can unlock. Fails (exit 1) when a step does not happen.
import { withGame } from './_lib.mjs';

await withGame('tao-hint', 8896, async (_page, ev) => {
  const snap = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    const hint = E.get('Q05').hint;
    const phrase = E.file.phrases[hint.phrase];
    const finish = () => { for (let i = 0; i < 400 && (g.dialogueLeft() > 0); i++) g.advanceDialogue(); };
    const run = (label) => {
      g.closeAll();
      g.talkTo('elder_imorod');
      const lines = g.dialogueFull();
      const shown = lines.some((l) => l.tao === phrase.tao);
      const aside = lines.some((l) => l.tao === phrase.tao && /族語/.test(l.zh));
      finish();
      const heard = E.heard.has('Q05');
      const flag = E.flags.has('tao_hint_heard');
      g.syncQuestCtx?.();
      E.refresh();
      const x03 = E.active.has('X03');
      // the teacher also holds other open steps (X02): talk until the translation step has run
      for (let i = 0; i < 4 && !E.done.has('X03'); i++) { g.closeAll(); g.talkTo('teacher_yayo'); finish(); }
      return { label, shown, aside, heard, flag, x03Unlocked: x03, x03Done: E.done.has('X03'), translated: E.translated.has('Q05') };
    };
    for (const id of ['Q02', 'X01']) g.completeQuest(id);
    const out = { phrase: phrase.tao, q05Tier: hint.tier, hintNpc: hint.npc };
    // A: Q05 still open
    out.a = { q05Open: E.active.has('Q05'), ...run('A') };
    // reset the hint state, finish Q05 through four other villages, then B
    E.done.delete('X03'); E.active.delete('X03');
    E.heard.clear(); E.translated.clear(); E.flags.delete('tao_hint_heard');
    for (const id of ['K2', 'K3', 'K4', 'K5']) g.completeQuest(id);
    E.refresh();
    out.b = { q05Done: E.done.has('Q05'), ...run('B') };
    return out;
  });
  const bad = [];
  for (const k of ['a', 'b']) {
    const r = snap[k];
    for (const f of ['shown', 'aside', 'heard', 'flag', 'x03Unlocked', 'x03Done', 'translated']) if (!r[f]) bad.push(`${k}.${f}`);
  }
  if (!snap.a.q05Open) bad.push('a.q05Open');
  if (!snap.b.q05Done) bad.push('b.q05Done');
  if (bad.length) { console.error('FAIL tao-hint:', bad.join(', ')); process.exitCode = 1; }
  return snap;
});
