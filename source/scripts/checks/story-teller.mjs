// playfix r3 N4: the story paper's 說書人 portrait + caption are the elder who really tells the story in game.
// island-rules (Q07) and black-winged-flyingfish (NT1) at the host's pavilion: the host elder; sharing-the-catch (IR-F3): the
// 朗島 woman elder you report to. Re-opening from the story collection and a save round trip keep the same teller; an old save
// without tellers falls back to the story's default narrator (the host elder).
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await withGame('story-teller', 8896, async (_page, ev) => {
  const paper = () => ev(() => ({
    open: !!document.querySelector('.story-paper:not([hidden])') && window.__TAO_UI__.isStoryOpen(),
    elder: document.getElementById('story-teller')?.dataset.elderId ?? '',
    name: document.getElementById('sp-teller-name')?.textContent ?? '',
    img: document.getElementById('sp-teller-img')?.getAttribute('src') ?? '',
  }));
  const npcName = (id) => ev((i) => window.__TAO_RPG__.npcSys.byId(i)?.def.name.zh ?? null, id);
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); });
  const out = { cases: {} };
  const play = async (qid, story, prereqs, expectId) => {
    await ev(({ qid, story, prereqs }) => {
      const g = window.__TAO_RPG__;
      for (const p of prereqs) g.questEngine.forceDone(p);
      g.closeAll();
      g.fitWhen(qid);
      const q = g.questEngine.get(qid);
      g.startQuest(qid, q.steps.findIndex((s) => s.story === story));
      g.questEngine.startSide?.(qid);
      g.runStep(qid, { fitWhen: true });
    }, { qid, story, prereqs });
    await sleep(500);
    const opened = await paper();
    const want = await ev((e) => (e === '@host' ? window.__TAO_RPG__.hostElderId() : e), expectId);
    const c = { opened, want, wantName: await npcName(want) };
    await ev(() => window.__TAO_UI__.closeStory());
    await sleep(200);
    await ev((s) => window.__TAO_RPG__.stories.reopen(s), story);
    await sleep(300);
    c.reopened = await paper();
    await ev(() => window.__TAO_UI__.closeStory());
    c.pass = c.opened.open && c.opened.elder === want && c.opened.name === c.wantName && c.reopened.elder === want && c.reopened.name === c.wantName;
    out.cases[story] = c;
  };
  await play('Q07', 'story:island-rules', ['Q06'], '@host');
  await play('NT1', 'story:black-winged-flyingfish', ['Q07'], '@host');
  await play('IR-F3', 'story:sharing-the-catch', ['IR-F2'], 'elder_f_iraraley');
  // save round trip keeps the teller; an old save (no tellers) falls back to the default narrator
  out.save = await ev(() => {
    const g = window.__TAO_RPG__;
    const S = g.stories;
    const j = JSON.parse(JSON.stringify(S.toJSON()));
    const tel = (id) => S.get(id)?.teller?.id ?? null;
    const before = tel('story:sharing-the-catch');
    S.reset();
    S.load(j);
    const after = tel('story:sharing-the-catch');
    S.load({ v: 1, seen: j.seen });
    return { hasTellers: Object.keys(j.tellers ?? {}).length, before, after, oldSave: tel('story:sharing-the-catch'), oldSaveHost: tel('story:island-rules'), host: g.hostElderId() };
  });
  out.save.pass = out.save.hasTellers === 3 && out.save.before === out.save.after && out.save.oldSaveHost === out.save.host;
  out.pass = Object.values(out.cases).every((c) => c.pass) && out.save.pass;
  console.log(out.pass ? 'PASS story-teller' : 'FAIL story-teller');
  if (!out.pass) process.exitCode = 1;
  return out;
});
