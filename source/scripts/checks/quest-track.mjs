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
  });
});
