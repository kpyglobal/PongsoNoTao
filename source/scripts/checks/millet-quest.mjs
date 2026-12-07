// Millet good-month quests IR-F2 / IR-F3 (DRAFT content, Tao community review pending; content/quests/villages/iraraley.json).
// They load with the right giver / season / draft marks and no Tao text, unlock in order, can be played through step by step,
// show the step illustration in the dialogue box, and the IR-F3 gathering steps switch the good-month ceremonial event on and off.
// Run `npm run build` first, then `node scripts/checks/millet-quest.mjs` (UPDATE_BASELINE=1 or --update refreshes the baseline).
import { withGame } from './_lib.mjs';

if (process.argv.includes('--update')) process.env.UPDATE_BASELINE = '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await withGame('millet-quest', 4198, async (_page, ev) => {
  const out = {};

  // ---- the data
  out.defs = await ev(() => {
    const E = window.__TAO_RPG__.questEngine;
    const pick = (id) => {
      const q = E.byId.get(id);
      if (!q) return null;
      return {
        line: q.line, village: q.village, seasons: q.seasons, time: q.time, req: q.req, status: q.status, roles: q.roles,
        review: (q.review ?? []).length > 0,
        steps: q.steps.map((s) => ({ kind: s.kind, npc: s.npc ?? null, spot: s.spot ?? null, art: s.art ?? null, taoLines: (s.lines ?? []).filter((l) => l.tao).length })),
      };
    };
    return { 'IR-F2': pick('IR-F2'), 'IR-F3': pick('IR-F3') };
  });
  // ---- order and season: locked until IR-F1, then IR-F2, then IR-F3
  out.order = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    const st = (id) => E.status(E.byId.get(id));
    const before = { f2: st('IR-F2'), f3: st('IR-F3') };
    g.completeQuest('IR-F1');
    E.refresh();
    const afterF1 = { f2: st('IR-F2'), f3: st('IR-F3') };
    return { before, afterF1 };
  });
  // a winter morning is outside both quests' window: fitWhen has to move the clock into the summer game season (teyteyka), by day
  out.fit = {};
  for (const id of ['IR-F2', 'IR-F3']) {
    out.fit[id] = await ev((q) => {
      const g = window.__TAO_RPG__;
      g.setSeason('winter');
      g.setTime('day');
      const winter = g.clock().seasonTag;
      const r = g.fitWhen(q);
      return { winter, season: r?.season, ok: r?.ok };
    }, id);
  }

  // ---- IR-F2: play through
  out.f2 = await ev(() => {
    const g = window.__TAO_RPG__;
    g.fitWhen('IR-F2');
    const E = g.questEngine;
    const pick = E.startSide('IR-F2').ok; // one active side quest: pick it like the notebook does
    const r = g.runQuest('IR-F2', { fitWhen: true });
    return {
      pick,
      done: r.done,
      steps: r.trace.length,
      trace: r.trace.map((t) => ({ ok: t.ok, why: t.why ?? "", step: t.step ?? null })),
      millet: g.items().millet ?? 0,
      invitedFlag: E.flags.has('iraraley_good_month_invited'),
      f3: E.status(E.byId.get('IR-F3')),
    };
  });

  // ---- IR-F3: the first dialogue shows the plaza illustration; ceremonial follows the gathering steps
  out.f3 = { ceremonial: [] };
  out.f3.side = await ev(() => { const g = window.__TAO_RPG__; g.fitWhen('IR-F3'); g.questEngine.startSide('IR-F3'); return g.questEngine.sideStarted; });
  out.f3.before = await ev(() => window.__TAO_RPG__.ceremonial.active());
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.talkTo('elder_f_iraraley'); });
  await sleep(700);
  out.f3.art = await ev(() => ({
    hasArt: document.querySelector('#dialogue')?.classList.contains('has-art') ?? false,
    src: (document.querySelector('#dlg-art img')?.getAttribute('src') ?? '').replace(/^.*\/assets\//, 'assets/'),
    open: document.querySelector('#dialogue')?.classList.contains('open') ?? false,
  }));
  await ev(() => { const g = window.__TAO_RPG__; for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) { g.closeAll(); if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); } } });
  // step by step: record the step index and whether the good-month event is on before each step runs
  for (let i = 0; i < 8; i++) {
    const before = await ev(() => {
      const g = window.__TAO_RPG__;
      const E = g.questEngine;
      return { step: E.active.get('IR-F3') ?? null, event: g.ceremonial.active(), done: E.done.has('IR-F3') };
    });
    if (before.done || before.step === null) break;
    const r = await ev(() => { const g = window.__TAO_RPG__; g.fitWhen('IR-F3'); const x = g.runStep('IR-F3', { fitWhen: true }); return { ok: x.ok, why: x.why ?? '' }; });
    out.f3.ceremonial.push({ step: before.step, event: before.event, ok: r.ok, why: r.ok ? '' : r.why });
    if (!r.ok) break;
    await sleep(150);
  }
  out.f3.after = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    return { done: E.done.has('IR-F3'), event: g.ceremonial.active(), share: g.items().good_month_share ?? 0, doneFlag: E.flags.has('iraraley_good_month_done') };
  });

  // ---- forced good_month swaps the Iraraley people only
  out.forced = await ev(() => {
    const c = window.__TAO_RPG__.ceremonial;
    c.setForce('good_month');
    const r = { iraraley: c.npc('elder_f_iraraley', 'elder_f_iraraley'), yayo: c.npc('elder_yayo', 'elder_yayo'), player: c.player('f', 'local_f') };
    c.setForce(undefined);
    return r;
  });
  return out;
});
