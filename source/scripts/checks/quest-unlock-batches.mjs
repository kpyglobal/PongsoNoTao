// Baseline: how many quests become available at once. Completes the first active quest (sorted by id) over and
// over (debug completeQuest, unlocks still run) and records, for each step, how many quests newly became active.
// Known issue (redesign S1.U): finishing Q04 unlocks ~30 quests in one batch. Records today's batches; no failing.
import { withGame } from './_lib.mjs';

await withGame('quest-unlock-batches', 8884, async (page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const steps = [];
    const seenActive = new Set(g.questIds().active);
    const start = [...seenActive].sort();
    const doneNow = new Set(g.questIds().done);
    for (let i = 0; i < 400; i++) {
      const ids = g.questIds();
      const next = [...ids.active].sort().find((q) => !doneNow.has(q));
      if (!next) break;
      g.completeQuest(next);
      doneNow.add(next);
      const after = g.questIds();
      const fresh = after.active.filter((q) => !seenActive.has(q) && !after.done.includes(q));
      const freshAll = after.active.filter((q) => !seenActive.has(q));
      for (const q of after.active) seenActive.add(q);
      steps.push({ completed: next, newlyActive: freshAll.length, activeNow: after.active.length, doneNow: after.done.length, _fresh: fresh.length });
    }
    const batches = steps.map((s) => s.newlyActive);
    const biggest = steps.reduce((m, s) => (s.newlyActive > m.newlyActive ? s : m), { newlyActive: -1 });
    const q04 = steps.find((s) => s.completed === 'Q04') ?? null;
    return {
      counts: g.questCounts(),
      activeAtStart: start,
      completedInOrder: steps.length,
      biggestBatch: { after: biggest.completed, newlyActive: biggest.newlyActive },
      q04Batch: q04 ? q04.newlyActive : 'Q04 not reached',
      batchSizes: batches,
      steps: steps.map((s) => ({ completed: s.completed, newlyActive: s.newlyActive })),
    };
  });
});
