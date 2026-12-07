// playfix r2 F2: (1) the prompt pill names exactly the target E acts on; (2) the NPC the tracked quest asks for wins
// over a nearer generic NPC. Fails (exit 1) on any miss.
import { withGame } from './_lib.mjs';

await withGame('interact-owner', 8922, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    g.closeAll();
    const res = { cases: [] };
    const talkQuests = E.defs.filter((q) => q.line === 'main' && q.playable && !q.silent && !E.isCollectionItem(q) && q.steps.some((s) => s.kind === 'talk' && s.npc)).slice(0, 12);
    for (const q of talkQuests) {
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
      let k = q.steps.findIndex((s) => s.kind === 'talk' && s.npc);
      E.active.set(q.id, Math.max(0, k));
      E.track(q.id);
      g.refreshQuestUi();
      const t = g.questTarget(q.id);
      if (!t || t.kind !== 'npc') continue;
      const decoy = g.questEngine && g.npcSys.actors.find((a) => a.def.id !== t.id && a.def.role !== 'passerby' && a.sprite !== undefined);
      if (!decoy) continue;
      g.closeAll();
      g.placeNpc(t.id, t.x, t.z);
      g.teleport(t.x + 3.4, t.z);
      g.placeNpc(decoy.def.id, t.x + 2.6, t.z + 0.4);
      g.v016.sync();
      const a = g.promptInfo();
      res.cases.push({ q: q.id, want: `npc:${t.id}`, got: a.target, labelHasName: a.name ? (a.label ?? '').includes(a.name) : false });
      if (res.cases.length >= 5) break;
    }
    return res;
  });
  const bad = out.cases.filter((c) => c.got !== c.want || !c.labelHasName);
  if (!out.cases.length || bad.length) { console.error('FAIL interact-owner:', out.cases.length ? JSON.stringify(bad) : 'no case could be staged'); process.exitCode = 1; }
  return out;
});
