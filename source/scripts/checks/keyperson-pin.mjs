// r6-toast B: talking to the key person (own home elder) of an untracked "visit village" quest pins that quest
// (replacing another manual pin), the 下一步 card follows it, and the old "pick it in the tracker" notice never shows
// (0 across repeated talks and approaches).
import { withGame } from './_lib.mjs';

await withGame('keyperson-pin', 8962, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    g.closeAll();
    const toasts = [];
    const ui = window.__TAO_UI__;
    const orig = ui.toast.bind(ui);
    ui.toast = (t, b) => { toasts.push(`${t}|${b}`); return orig(t, b); };
    const NOTE = '想完成這件事，請先在任務追蹤器選它。';
    const notes = () => toasts.filter((t) => t.includes(NOTE)).length;
    const own = g.ownElders?.() ?? new Set();
    const keyQ = E.defs.find((q) => q.line === 'main' && q.village && q.playable && !q.silent && q.steps[0]?.kind === 'talk' && own.has(g.npcFor(q.steps[0].npc, q)));
    const other = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent && q !== keyQ && !q.village);
    if (!keyQ || !other) return { error: `no staging: keyQ=${keyQ?.id} other=${other?.id}` };
    const res = { quest: keyQ.id, other: other.id, rounds: [] };
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null;
    E.active.set(other.id, 0);
    E.active.set(keyQ.id, 0);
    E.tracked = other.id; // a different manual pin
    g.refreshQuestUi(false);
    const npcId = g.npcFor(keyQ.steps[0].npc, keyQ);
    res.npc = npcId;
    res.before = { tracked: E.tracked, focus: g.focus().quest };
    for (let i = 0; i < 3; i++) {
      g.closeAll();
      toasts.length = 0;
      g.talkTo(npcId);
      res.rounds.push({ mode: g.mode(), tracked: E.tracked, focus: g.focus().quest, notes: notes() });
    }
    g.closeAll();
    toasts.length = 0;
    const a = g.npcSys.actors.find((x) => x.def.id === npcId);
    g.teleport(a.x + 1.1, a.z + 0.6);
    for (let i = 0; i < 20; i++) g.v016.sync();
    res.approachNotes = notes();
    return res;
  });
  const bad = [];
  if (out.error) bad.push(out.error);
  else {
    if (out.before.tracked === out.quest) bad.push('staging: already tracked');
    out.rounds.forEach((r, i) => {
      if (r.tracked !== out.quest) bad.push(`round ${i}: tracked ${r.tracked} (want ${out.quest})`);
      if (r.focus !== out.quest) bad.push(`round ${i}: card follows ${r.focus}`);
      if (r.notes > 0) bad.push(`round ${i}: ${r.notes} notice(s)`);
      if (r.mode !== 'dialogue') bad.push(`round ${i}: mode ${r.mode}`);
    });
    if (out.approachNotes) bad.push('notice on approach');
  }
  if (bad.length) { console.error('FAIL keyperson-pin:', bad.join('; ')); process.exitCode = 1; }
  return out;
});
