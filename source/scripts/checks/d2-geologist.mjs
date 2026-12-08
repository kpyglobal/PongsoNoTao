// playfix r3 N14a: D2 「跟地質學家看火山岩海岸」: while the spot step is active the geologist really stands at the NW rock
// (坦克岩, step spot tank_rock): within 3 m, on a standable point, talk works from there. After the step he goes back to his route.
import { withGame } from './_lib.mjs';

await withGame('d2-geologist', 8899, async (_page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); });
  const where = () => ev(() => {
    const g = window.__TAO_RPG__;
    const q = g.questEngine.get('D2');
    const st = q.steps[g.questEngine.active.get('D2') ?? 0];
    g.trackQuest('D2');
    const spot = st.spot === 'tank_rock' ? g.guidePointNow() : null;
    const a = g.npcSys.actors.find((x) => x.def.id === 'geologist');
    return { step: g.questEngine.active.get('D2') ?? null, spot: spot ? { x: +spot.x.toFixed(1), z: +spot.z.toFixed(1) } : null, stepSpot: st.spot, npc: { x: +a.x.toFixed(1), z: +a.z.toFixed(1) }, pinned: [...g.npcSys.pinned.keys()] };
  });
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.setTime('day');
    g.questEngine.forceDone('D1');
    g.fitWhen('D2');
    g.startQuest('D2', 0);
    g.questEngine.startSide?.('D2');
    g.refreshQuestUi();
  });
  out.step0 = await where();
  // step 0: talk to him wherever he is
  await ev(() => { const g = window.__TAO_RPG__; g.runStep('D2', { fitWhen: true }); for (let i = 0; i < 20 && g.dialogueLeft() > 0; i++) { g.finishTyping(); g.advanceDialogue(); } g.refreshQuestUi(); });
  out.step1 = await where();
  const spot = out.step1.spot;
  out.dist = spot ? +Math.hypot(out.step1.npc.x - spot.x, out.step1.npc.z - spot.z).toFixed(2) : null;
  out.standable = await ev(() => { const g = window.__TAO_RPG__; const a = g.npcSys.actors.find((x) => x.def.id === 'geologist'); return g.canStandAt ? g.canStandAt(a.x, a.z) : null; });
  // talk works: walk up to him and talk
  out.talk = await ev(() => {
    const g = window.__TAO_RPG__;
    const a = g.npcSys.actors.find((x) => x.def.id === 'geologist');
    g.teleport(a.x + 1.1, a.z + 0.6);
    g.closeAll();
    g.talkTo('geologist');
    const open = g.dialogueLeft() > 0 || g.mode() === 'dialogue';
    for (let i = 0; i < 30 && (g.dialogueLeft() > 0); i++) { g.finishTyping(); g.advanceDialogue(); }
    return { open, near: g.interactables ? true : null };
  });
  // finish the step: he goes back to his own route
  await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.runStep('D2', { fitWhen: true }); for (let i = 0; i < 30 && g.dialogueLeft() > 0; i++) { g.finishTyping(); g.advanceDialogue(); } g.refreshQuestUi(); });
  out.after = await where();
  out.done = await ev(() => window.__TAO_RPG__.questEngine.done.has('D2'));
  out.pass = out.step0.pinned.length === 0 && out.step1.step === 1 && out.step1.pinned.includes('geologist') && out.dist !== null && out.dist <= 3 && out.talk.open
    && out.done && out.after.pinned.length === 0;
  console.log(out.pass ? 'PASS d2-geologist' : 'FAIL d2-geologist');
  if (!out.pass) process.exitCode = 1;
  return out;
});
