// S2 5.6 regression: guidePoint does not point at a quest that is closed by its time / season / tide window.
// For quests with a window, track each one and read the guide target at a period where it is closed and at one
// where it is open. Closed: target null + waiting flag set (with the zh reason). Open: waiting flag clear.
import { withGame } from './_lib.mjs';

await withGame('guide-window', 8890, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    g.v016.setGuide(true);
    g.closeAll();
    const cases = [
      { quest: 'W5', closed: 'day', open: 'night' }, // night only
      { quest: 'KD2', closed: 'day', open: 'dawn' }, // day + low tide (dawn / dusk)
      { quest: 'X01', closed: 'night', open: 'day' }, // dawn / day / dusk
    ];
    const rows = [];
    for (const c of cases) {
      if (!g.startQuest(c.quest)) { rows.push({ quest: c.quest, note: 'unknown quest' }); continue; }
      g.trackQuest(c.quest);
      g.setTime(c.closed);
      const closed = g.v016.guide();
      g.setTime(c.open);
      const open = g.v016.guide();
      rows.push({
        quest: c.quest,
        closedAt: c.closed,
        closedTargetNull: closed.target === null,
        closedWaiting: closed.waiting?.quest === c.quest,
        closedWhy: closed.waiting?.why ?? '',
        openAt: c.open,
        openWaiting: open.waiting !== null,
      });
    }
    return {
      rows,
      allClosedSkipped: rows.filter((r) => r.closedAt).every((r) => r.closedTargetNull && r.closedWaiting),
      noFalseWaiting: rows.filter((r) => r.closedAt).every((r) => !r.openWaiting),
    };
  });
});
