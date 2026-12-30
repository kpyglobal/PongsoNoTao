// S2 3.2 regression (state only; the tracker UI is the UI agent's): separate main / side tracker state.
// The side tracker holds only what the player picked and never falls back to another quest; each can be hidden;
// the state survives a save round trip and an old save (no side fields) still loads.
import { withGame } from './_lib.mjs';

await withGame('quest-track', 8891, async (_page, ev) => {
  return ev(() => {
    const E = window.__TAO_RPG__.questEngine;
    const mains = E.defs.filter((q) => q.line === 'main' && q.playable && !q.silent);
    const sides = E.defs.filter((q) => q.line !== 'main' && q.playable && !q.silent);
    const m = mains[0];
    const s1 = sides[0];
    const s2 = sides[1];
    const out = { main: m?.id, side1: s1?.id, side2: s2?.id };
    if (!m || !s1 || !s2) return { ...out, note: 'not enough quests' };
    for (const q of [m, s1, s2]) { E.done.delete(q.id); E.active.set(q.id, 0); }
    E.track(m.id);
    E.track(s1.id);
    out.mainIsMain = E.currentMain()?.id === m.id;
    out.sideIsSide = E.currentSide()?.id === s1.id;
    out.trackedUnchangedBySide = E.tracked === m.id;
    // track a different side quest: the side tracker moves only because the player asked
    E.track(s2.id);
    out.sideMoved = E.currentSide()?.id === s2.id;
    // the side quest ends: the side tracker goes empty, it does not jump to s1 or to the main quest
    E.active.delete(s2.id);
    E.done.add(s2.id);
    E.refresh?.();
    out.sideEmptyAfterEnd = E.currentSide() === null;
    out.mainStillMain = E.currentMain()?.id === m.id;
    // hiding
    E.track(s1.id);
    E.hidden.side = true;
    out.sideHidden = E.currentSide() === null && E.trackedSide === s1.id;
    E.hidden.main = true;
    out.mainHidden = E.currentMain() === null && E.tracked === m.id;
    E.hidden.side = false;
    E.hidden.main = false;
    // save round trip, and an older save without the new fields
    const json = JSON.parse(JSON.stringify(E.toJSON()));
    E.trackedSide = null;
    E.hidden.side = true;
    E.load(json);
    out.roundTrip = E.trackedSide === s1.id && E.hidden.side === false;
    delete json.trackedSide;
    delete json.trackHidden;
    E.load(json);
    out.oldSaveLoads = E.trackedSide === null && E.hidden.main === false && E.hidden.side === false;
    return out;
  }).then(async (base) => {
    // playfix r1 item 6: the HUD shows only what is in progress. A finished quest leaves its slot at once; a side quest
    // that is merely available (unlocked, not picked in the journal) never shows in the HUD and is labelled 可接, not 進行中.
    const hudCase = await ev(() => {
      const g = window.__TAO_RPG__;
      const E = g.questEngine;
      const q = (sel) => document.querySelector(sel);
      const slot = (id, name, obj) => (q(id)?.hidden === false ? `${q(name)?.textContent}|${q(obj)?.textContent}` : null);
      const hud = () => { g.refreshQuestUi(); return { main: slot('#quest-tracker-main', '#qt-name', '#qt-obj'), side: q('#qt-side')?.hidden === false ? q('#qt-side-name')?.textContent : null }; }; // r6-p1 U2: the picked side quest is a row of the one card
      const fresh = () => { E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null; E.hidden = { main: false, side: false }; };
      const m = E.defs.find((x) => x.line === 'main' && x.playable && !x.silent && !E.isCollectionItem(x));
      const s = E.defs.find((x) => E.isSideQuest(x));
      const out = {};
      fresh();
      E.active.set(m.id, 0);
      E.active.set(s.id, 0);
      let h = hud();
      out.mainShown = !!h.main && h.main.startsWith(m.name.zh);
      out.availableSideNotInHud = h.side === null;
      out.availablePhase = E.phase(s);
      out.availableCard = g.questCards().find((c) => c.id === s.id)?.phase;
      E.startSide(s.id);
      h = hud();
      out.pickedSideInHud = !!h.side && h.side.startsWith(s.name.zh);
      out.pickedPhase = E.phase(s);
      E.active.delete(m.id);
      E.done.add(m.id);
      E.refresh();
      h = hud();
      out.finishedMainGone = !h.main || !h.main.startsWith(m.name.zh);
      E.active.delete(s.id);
      E.done.add(s.id);
      E.refresh();
      h = hud();
      out.finishedSideGone = h.side === null;
      out.donePhase = E.phase(s);
      fresh();
      return out;
    });
    // r6 I4: after the rental owner's talk the first quest does not sit on the same goal: the tracker says to switch to
    // the scooter, and switching (menu / M) finishes it
    const scooterCase = await ev(() => {
      const g = window.__TAO_RPG__;
      const E = g.questEngine;
      const out = {};
      E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
      E.flags.delete('has_scooter'); E.flags.delete('scooter_ridden');
      g.setScooter(false);
      g.startQuest('Q02', 0);
      E.track('Q02');
      g.refreshQuestUi();
      out.beforeTalk = g.tracker().includes('租機車');
      g.runStep('Q02');
      g.closeAll();
      g.refreshQuestUi();
      out.stepAfterTalk = E.active.get('Q02') === 1;
      out.trackerChanged = g.tracker().includes('切換成機車') && !g.tracker().includes('到開元港旁的租車行租機車');
      out.pulse = document.querySelector(E.flags.has('has_scooter') ? '#btn-ride' : '#btn-cam-toggle')?.classList.contains('pulse-once') === true;
      g.toggleScooter();
      out.completedOnSwitch = E.done.has('Q02') && !E.active.has('Q02');
      out.rodeFlag = E.flags.has('scooter_ridden');
      g.setScooter(false);
      E.done = new Set(); E.active = new Map(); E.tracked = null;
      return out;
    });
    for (const [k, v] of Object.entries(scooterCase)) hudCase[`scooter_${k}`] = v;
    const bad = Object.entries(hudCase).filter(([, v]) => (typeof v === 'boolean' ? !v : false)).map(([k]) => k);
    if (bad.length) { console.error('FAIL quest-track: HUD state:', bad.join(', ')); process.exitCode = 1; }
    return { ...base, hudCase };
  });
});
