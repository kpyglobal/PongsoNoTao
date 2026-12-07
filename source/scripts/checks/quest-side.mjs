// S3 3.4 regression: one active side quest (engine logic only; the picker UI is the UI agent's).
// With `oneSide` on, only the picked side quest has open steps; the rest stay unlocked and keep their progress.
// startSide() is both start and swap, the short list puts started-before quests first, a save round trip keeps the pick,
// and an older save without the field falls back to the tracked side quest. Main quests are never limited.
import { withGame } from './_lib.mjs';

await withGame('quest-side', 8894, async (_page, ev) => {
  return ev(() => {
    const E = window.__TAO_RPG__.questEngine;
    const all = E.defs.filter((q) => E.isSideQuest(q) && q.steps.length > 1);
    const sides = all.slice(0, 4);
    const lockedQ = all[4];
    const main = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent);
    const out = { flagDefault: E.oneSide, sides: sides.map((q) => q.id), main: main?.id };
    if (sides.length < 4 || !lockedQ || !main) return { ...out, note: 'not enough quests' };
    const [a, b, c, d] = sides;
    for (const q of [a, b, c, d, main]) { E.done.delete(q.id); E.active.set(q.id, 0); }
    E.active.delete(lockedQ.id);
    const open = (q) => E.openSteps(q).length;
    // flag off: nothing changes, every unlocked side quest is workable
    E.oneSide = false;
    out.offAllOpen = [a, b, c, d].every((q) => open(q) > 0);
    E.oneSide = true;
    out.noneStarted = [a, b, c, d].every((q) => open(q) === 0);
    out.mainStillOpen = open(main) > 0;
    // pick a
    out.startA = E.startSide(a.id);
    out.onlyAOpen = open(a) > 0 && [b, c, d].every((q) => open(q) === 0);
    out.trackerFollows = E.currentSide()?.id === a.id;
    // progress on a, then swap to b: a keeps its step, b opens, a closes
    E.active.set(a.id, a.steps.length > 1 ? 1 : 0);
    const stepA = E.active.get(a.id);
    out.swapToB = E.startSide(b.id);
    out.afterSwap = { aClosed: open(a) === 0, bOpen: open(b) > 0, aStepKept: E.active.get(a.id) === stepA, trackerB: E.currentSide()?.id === b.id };
    // the short list: current + the rest, started-before first, capped
    const list = E.sideChoices(2);
    out.list = { current: list.current?.id, choices: list.choices.map((q) => q.id), more: list.more };
    // bad picks
    out.badId = E.startSide('nope');
    out.badMain = E.startSide(main.id);
    out.badLocked = E.startSide(lockedQ.id);
    // save round trip
    const json = JSON.parse(JSON.stringify(E.toJSON()));
    out.savedPick = json.sideStarted;
    E.sideStarted = null;
    E.load(json);
    out.reloadedPick = E.sideStarted;
    // an older save: no sideStarted, the tracked side quest becomes the pick
    const old = { ...json };
    delete old.sideStarted;
    E.load(old);
    out.oldSavePick = E.sideStarted;
    // the picked quest finishing frees the slot
    E.startSide(c.id);
    E.forceDone(c.id);
    out.afterDone = { pick: E.sideStarted, tracker: E.currentSide(), othersStillClosed: [a, b, d].every((q) => open(q) === 0) };
    // stopSide puts it down
    E.startSide(d.id);
    E.stopSide();
    out.afterStop = { pick: E.sideStarted, tracker: E.trackedSide, dStillActive: E.active.has(d.id), dClosed: open(d) === 0 };
    E.oneSide = false;
    return out;
  });
});
