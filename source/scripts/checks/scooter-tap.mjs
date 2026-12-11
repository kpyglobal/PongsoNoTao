// r6-toast2: the scooter hints and the REAL 互動 button, with the sim running (phone 390x844, touch):
//  - the 「先下車」 notice shows at most once (localStorage tao-hint-seen-scooter-dismount), a second interact from the scooter has none
//  - the ride-on hint shows once per browser: the first ride shows exactly ONE notice (the generic hint, or Q02's own step toast when the
//    Q02 "switch to the scooter" step is what the ride finishes), later rides none
//  - a real tap on #btn-act while riding next to an NPC: the button is enabled, the player ends on foot and the dialogue is open
import { withMobileGame, IPHONE, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('scooter-tap');

await withMobileGame(8962, IPHONE, async ({ page, ev }) => {
  const cards = () => ev(() => [...document.querySelectorAll('#unlock-toast .toast-card')].map((e) => e.textContent));
  const clearSeen = () => ev(() => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('tao-hint-seen-')) localStorage.removeItem(k); } catch { /* ignore */ } });
  const settle = async () => {
    await ev(() => window.__TAO_RPG__.closeAll()); await sleep(3900);
    // under load toasts live longer than their timer suggests: wait until the stack is really empty (max 15 s)
    for (let i = 0; i < 75; i++) { if ((await cards()).length === 0) break; await sleep(200); }
  };
  const count = (cs, needle) => cs.filter((c) => c.includes(needle)).length;

  // ---- ride-on hint, case A: first ride with no Q02 step waiting -> the generic hint, once
  await clearSeen();
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    E.done = new Set(); E.active = new Map(); E.tracked = null;
    E.flags.add('has_scooter'); E.flags.delete('scooter_ridden');
    g.setScooter(false);
  });
  await settle();
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(300);
  const a1 = await cards(); await settle();
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(300); await settle(); // off
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(300);
  const a2 = await cards(); await settle();
  t.ok('A: first ride (no Q02 step) shows the ride hint once', count(a1, '騎上電動機車') === 1, JSON.stringify(a1));
  t.ok('A: second ride shows no ride hint', count(a2, '騎上電動機車') === 0 && count(a2, '現在騎上機車') === 0, JSON.stringify(a2));
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(200); await settle(); // off again

  // ---- ride-on hint, case B: the first ride finishes Q02's switch step -> Q02's own toast is the one notice (no duplicate hint)
  await clearSeen();
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null;
    E.flags.delete('has_scooter'); E.flags.delete('scooter_ridden');
    g.setScooter(false);
    g.startQuest('Q02', 0); E.track('Q02'); g.refreshQuestUi();
    g.runStep('Q02'); g.closeAll(); g.refreshQuestUi();
  });
  await settle();
  const step = await ev(() => window.__TAO_RPG__.questEngine.active.get('Q02'));
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(1200);
  // the generic hint is re-added 700 ms after the ride when the quest cards evicted Q02's step toast; under load that timer can
  // fire late, so poll (max 8 s) until a ride notice is on screen instead of reading at a fixed time
  let b1 = await cards();
  for (let i = 0; i < 40 && count(b1, '現在騎上機車') + count(b1, '騎上電動機車') === 0; i++) {
    // Q02's step opens its story paper and holds every popup until it closes (a player taps it away): close it, then look again
    await ev(() => window.__TAO_RPG__.closeAll()); await sleep(200); b1 = await cards();
  }
  await settle();
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(200); await settle(); // off
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(300);
  const b2 = await cards(); await settle();
  t.ok('B: Q02 is on its switch step before the ride', step === 1, String(step));
  // the 3-card stack used to push Q02's step toast out behind 任務完成 / 新任務 / 主線 -> no ride notice at all on the first ride
  t.ok('B: first ride shows exactly one ride notice (Q02 step toast, or the generic hint if the stack evicted it)', count(b1, '現在騎上機車') + count(b1, '騎上電動機車') === 1, JSON.stringify(b1));
  t.ok('B: second ride shows no ride hint', count(b2, '騎上電動機車') === 0 && count(b2, '現在騎上機車') === 0, JSON.stringify(b2));
  await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(200); await settle(); // off

  // ---- real tap on the 互動 button while riding next to an NPC
  await clearSeen();
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    // keep the quest state as it is (resetting it re-opens Q01's arrival dialogue in the middle of the tap)
    E.flags.add('has_scooter'); E.flags.add('scooter_ridden');
    g.setScooter(false); g.closeAll();
  });
  await settle();
  const tapOnce = async (label) => {
    // a quest opening line can still be queued from the earlier steps: clear every layer first
    for (let i = 0; i < 20; i++) {
      const m = await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); return g.mode(); });
      if (m === 'explore') break;
      await sleep(300);
    }
    const prep = await ev(() => {
      const g = window.__TAO_RPG__; g.closeAll();
      const npc = g.npcSys.actors.find((a) => a.def.role !== 'passerby' && a.def.id);
      g.teleport(npc.x + 1.1, npc.z + 0.6);
      g.setScooter(true);
      return { id: npc.def.id };
    });
    // a queued dialogue / quest toast can land after the teleport (slow frames): keep clearing until the state is calm
    // (explore mode, riding, no toast cards, 互動 enabled) on 3 reads in a row, so the tap starts from a known state
    let calm = 0;
    for (let i = 0; i < 80 && calm < 3; i++) {
      const s = await ev(() => {
        const g = window.__TAO_RPG__;
        if (g.mode() !== 'explore') g.closeAll();
        if (g.mode() === 'explore' && !g.playerPos().scooter) g.setScooter(true);
        const b = document.getElementById('btn-act');
        return { mode: g.mode(), riding: g.playerPos().scooter, toasts: document.querySelectorAll('#unlock-toast .toast-card').length, enabled: !!b && !b.disabled };
      });
      calm = s.mode === 'explore' && s.riding && s.toasts === 0 && s.enabled ? calm + 1 : 0;
      await sleep(150);
    }
    const st = await ev(() => {
      const b = document.getElementById('btn-act'); const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { disabled: b.disabled, riding: window.__TAO_RPG__.playerPos().scooter, w: r.width, h: r.height, hit: top === b || b.contains(top) };
    });
    t.ok(`${label}: riding, 互動 button enabled and reachable`, st.riding === true && st.disabled === false && st.hit && st.w > 20 && st.h > 20, JSON.stringify(st));
    const box = await (await page.$('#btn-act')).boundingBox();
    const tapNow = async () => { await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); await sleep(500); }; // a real touch, not the debug hook
    await tapNow();
    // an unrelated story paper / queued dialogue that opened between the last calm read and the tap swallows it (interact is
    // ignored while a modal is open) and the player is still riding: that is not the button path, so clear it and tap once more
    const stillRiding = await ev(() => { const g = window.__TAO_RPG__; return g.playerPos().scooter && g.mode() !== 'explore'; });
    if (stillRiding) {
      console.log(`  (${label}: a modal opened before the tap landed; cleared it, tapping again)`);
      for (let i = 0; i < 20; i++) { if ((await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); return g.mode(); })) === 'explore') break; await sleep(300); }
      await sleep(300); await tapNow();
    }
    const after = await ev(() => ({ riding: window.__TAO_RPG__.playerPos().scooter, mode: window.__TAO_RPG__.mode(), cards: [...document.querySelectorAll('#unlock-toast .toast-card')].map((e) => e.textContent) }));
    t.ok(`${label}: real tap -> on foot and dialogue open`, after.riding === false && after.mode === 'dialogue', JSON.stringify({ ...after, npc: prep.id }));
    return after;
  };
  const tap1 = await tapOnce('first tap');
  t.ok('first interact from the scooter: 先下車 notice once', count(tap1.cards, '先下車') === 1, JSON.stringify(tap1.cards));
  await settle();
  const tap2 = await tapOnce('second tap');
  t.ok('second interact from the scooter: no 先下車 notice', count(tap2.cards, '先下車') === 0, JSON.stringify(tap2.cards));
  await settle();
  const seen = await ev(() => Object.keys(localStorage).filter((k) => k.startsWith('tao-hint-seen-')).sort());
  t.ok('dismount notice flag stored', seen.includes('tao-hint-seen-scooter-dismount'), JSON.stringify(seen));
  // a real mouse click does the same on desktop pointer devices
  await ev(() => { window.__TAO_RPG__.setScooter(false); });
});
t.done();
