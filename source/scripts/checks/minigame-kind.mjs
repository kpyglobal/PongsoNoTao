// playfix r1 item 4: reef fishing (F1, G4 — winter, harbour reef, no boat) must open the reef game, and the
// flying-fish timing game must only open for flying-fish (spring) quests. Stages each minigame step in its own season,
// stands on its spot, interacts, and reads which game panel opened. Fails (exit 1) on a wrong game.
import { withGame } from './_lib.mjs';

await withGame('minigame-kind', 8897, async (_page, ev) => {
  const snap = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    const rows = [];
    for (const q of E.defs) {
      q.steps.forEach((st, idx) => {
        if (st.kind !== 'spot' || !st.minigame || st.minigame === 'taro') return;
        g.closeAll();
        E.active.clear();
        E.sideStarted = null;
        E.active.set(q.id, idx);
        if (E.isSideQuest(q)) E.sideStarted = q.id;
        const tag = (q.seasons ?? [])[0];
        g.setSeason(tag === 'spring' ? 'rayon' : tag === 'summer' ? 'teyteyka' : 'off');
        g.setTime(q.time === 'night' ? 'night' : 'day');
        g.switchMember((st.actor ?? q.roles)[0]);
        const t = g.questTarget(q.id);
        if (!t) { rows.push({ quest: q.id, step: idx, error: 'no target' }); return; }
        g.teleport(t.x, t.z);
        g.v016.sync();
        const opened = g.useSpot();
        const box = document.querySelector('#minigame');
        const open = box?.classList.contains('open') ?? false;
        const title = open ? document.querySelector('#mg-title')?.textContent ?? '' : '';
        rows.push({ quest: q.id, step: idx, wants: st.minigame, season: tag ?? null, canoe: !!st.canoe, opened, open, title });
        g.closeAll();
      });
    }
    E.active.clear();
    return rows;
  });
  const bad = [];
  const want = { fish: '飛魚', reef: '礁岩釣魚', clear: '開墾', plant: '種植', mend: '補網' };
  for (const r of snap) {
    if (r.error) continue;
    if (!r.open) { bad.push(`${r.quest}: no game opened`); continue; }
    if (!r.title.includes(want[r.wants])) bad.push(`${r.quest}: opened "${r.title}", wanted the ${r.wants} game`);
    if (r.wants === 'fish' && r.season !== 'spring') bad.push(`${r.quest}: flying-fish game outside flying-fish season`);
  }
  if (!snap.some((r) => r.quest === 'F1' && r.wants === 'reef')) bad.push('F1 is not a reef game');
  if (bad.length) { console.error('FAIL minigame-kind:', bad.join('; ')); process.exitCode = 1; }
  return { rows: snap };
});
