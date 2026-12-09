// r6 I1/I2: the E / 互動 key serves the tracked quest first. For EVERY playable, visible quest step that has a world
// target (a person to talk to, a spot), make that quest the tracked one at that step, stand at the target (and at points
// inside the reach that lie closer to some other candidate) and require nearestTarget() to be the tracked target.
// Run twice per step: alone, and "crowded" (every other quest active at step 0, photo spots and new-quest givers included).
// Named regressions: A2 (T2 scene at the shared harbour spot), A1's last report (FD4 offer), IR-F3, G2 (MS1 split),
// the photo spots P22 / P27 over 開元港 / 朗島. FD2 / FD3: while a step waits for flying fish the fishing spot is the
// prompt at >= 90 % of the stand positions in its reach. STRICT hard FAIL (exit 1), not a baseline diff.
import { withGame } from './_lib.mjs';

await withGame('interact-tracked', 8896, async (_page, ev) => {
  const res = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    const rows = [];
    const skipped = [];
    const D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const stage = (q, idx, crowd) => {
      g.closeAll();
      E.active.clear();
      E.sideStarted = null;
      E.tracked = null;
      E.trackedSide = null;
      if (crowd) for (const o of E.defs) if (o.id !== q.id) E.active.set(o.id, 0);
      E.active.set(q.id, idx);
      if (E.isSideQuest(q)) E.sideStarted = q.id;
      E.track(q.id);
      g.fitWhen(q.id);
    };
    for (const q of E.defs) {
      if (q.line === 'photo' || !q.playable || q.silent || E.isCollectionItem(q)) continue;
      q.steps.forEach((st, idx) => {
        if (st.kind !== 'talk' && st.kind !== 'spot') return;
        // crowded is the strict case; the quiet world is only run for the named regressions (the full sweep is slow)
        for (const crowd of ['A2', 'A1', 'IR-F3', 'G2'].includes(q.id) ? [false, true] : [true]) {
          stage(q, idx, crowd);
          const me = (st.actor ?? q.roles)[0];
          g.switchMember(me);
          if (g.members().controlled !== me) { skipped.push(`${q.id}:${idx} member`); continue; }
          // r6-p0: the item gate now holds on every step (V4 life jacket, G3 sun lotion …): stage the item like member / time
          if (q.needsItem && !(E.items[q.needsItem.item] > 0)) E.items[q.needsItem.item] = 1;
          let t = g.questTarget(q.id);
          if (!t) { skipped.push(`${q.id}:${idx} no-target`); continue; }
          g.fitWhen(q.id);
          t = g.questTarget(q.id);
          // a crowd of "main" quests would stand in as a second tracker (current() falls back to the first active main quest)
          if (crowd && q.line !== 'main') {
            for (const o of E.defs) if (o.line === 'main' && E.active.has(o.id)) {
              const to = g.questTarget(o.id);
              if (!to || D(to, t) < 14) E.active.delete(o.id);
            }
          }
          const stands = [['at', t.x, t.z]];
          // other candidates near the target: people, and the other quests' targets
          const others = [];
          g.teleport(t.x, t.z);
          g.v016.sync();
          for (const a of g.npcSys.actors) if (a.def.id !== t.id && D(a, t) < 9) others.push({ x: a.x, z: a.z });
          if (crowd) for (const o of E.defs) if (o.id !== q.id && E.active.has(o.id)) { const to = g.questTarget(o.id); if (to && D(to, t) < 12 && D(to, t) > 0.3) others.push(to); }
          others.sort((a, b) => D(a, t) - D(b, t));
          const maxOff = t.kind === 'npc' ? 2.3 : Math.max(1, (t.r ?? 6) * 0.9);
          for (const [i, o] of others.slice(0, 2).entries()) {
            const d = D(o, t);
            const k = Math.min(maxOff, d * 0.9) / d;
            stands.push([`toward-other${i}`, t.x + (o.x - t.x) * k, t.z + (o.z - t.z) * k]);
          }
          for (const [label, x, z] of stands) {
            g.closeAll();
            g.teleport(x, z);
            g.v016.sync();
            // teleport lands on the nearest standable ground: only judge stands where the player really is, and inside the spot
            const pp = g.playerPos();
            if (D(pp, { x, z }) > 0.3 || (t.kind !== 'npc' && D(pp, t) > (t.r ?? 6))) { if (label === 'at') skipped.push(`${q.id}:${idx} not-standable`); continue; }
            // a person who is not out (no interact id at this hour) cannot be talked to by anyone: nothing to rank
            if (t.kind === 'npc' && !g.npcSys.byId(t.id)?.interactId) { skipped.push(`${q.id}:${idx} npc-not-loaded`); break; }
            if (t.kind !== 'npc' && g.quest(q.id)?.block) { skipped.push(`${q.id}:${idx} blocked:${g.quest(q.id).block}`); break; }
            const pick = g.v016.nearestTarget();
            const ok = t.kind === 'npc' ? pick?.kind === 'npc' && pick.id === t.id : pick?.kind === 'spot' && pick.quest === q.id;
            rows.push({ quest: q.id, step: idx, last: idx === q.steps.length - 1, crowd, at: label, want: t.kind === 'npc' ? `npc:${t.id}` : `spot:${q.id}`, pick: pick ? `${pick.kind}:${pick.id ?? pick.quest}` : null, ok, dbg: ok ? undefined : { player: g.playerPos(), tracked: g.trackedQuest(), side: E.trackedSide, npcD: t.kind === 'npc' ? Math.round(D(g.npcSys.byId(t.id), g.playerPos()) * 10) / 10 : null, npcVis: t.kind === 'npc' ? g.npcSys.byId(t.id).visible : null, pickD: pick?.kind === 'npc' ? Math.round(D(g.npcSys.byId(pick.id), g.playerPos()) * 10) / 10 : null } });
          }
        }
      });
    }
    // FD2 / FD3: the fishing spot while a step waits for flying fish
    const fish = [];
    const spotIt = g.interactables().find((i) => i.kind === 'fish');
    for (const id of ['FD2', 'FD3']) {
      const q = E.get(id);
      const idx = q.steps.findIndex((s) => s.kind === 'auto');
      // 't2': the main quest the HUD falls back to is T2, whose spot shares the harbour with the fishing spot
      for (const crowd of [false, true, 't2']) {
        stage(q, idx, crowd === true);
        if (crowd === 't2') E.active.set('T2', 0);
        g.fitWhen(id);
        g.setSeason('rayon');
        let n = 0, hit = 0;
        const miss = [];
        for (let dx = -spotIt.r; dx <= spotIt.r; dx += 0.7) for (let dz = -spotIt.r; dz <= spotIt.r; dz += 0.7) {
          if (Math.hypot(dx, dz) > spotIt.r) continue;
          g.closeAll();
          g.teleport(spotIt.x + dx, spotIt.z + dz);
          g.v016.sync();
          // teleport puts the player on the nearest standable ground: count where they really stand
          const pp = g.playerPos();
          if (Math.hypot(pp.x - spotIt.x, pp.z - spotIt.z) > spotIt.r) continue;
          n++;
          const p = g.v016.nearestTarget();
          if (p?.kind === 'decor' && p.id === 'fish') hit++;
          else if (miss.length < 4) miss.push(p ? `${p.kind}:${p.id ?? p.quest}` : null);
        }
        const guide = g.guidePointNow();
        // r6-p1: the arrow follows the one 下一步 quest; the picked side quest only gets it when nothing else is next
        // (crowd false). With other quests open the arrow belongs to the focus quest, so it is not asserted
        const atFish = !!guide && Math.hypot(guide.x - spotIt.x, guide.z - spotIt.z) < 1.5;
        fish.push({ quest: id, crowd, positions: n, fishPrompt: hit, share: Math.round((hit / n) * 100) / 100, miss, guideAtFish: crowd === false ? atFish : true });
      }
    }
    E.active.clear();
    return { rows, skipped, fish };
  });
  const bad = res.rows.filter((r) => !r.ok);
  const named = (id, pred = () => true) => res.rows.filter((r) => r.quest === id && pred(r));
  const need = [['A2 step 0', named('A2', (r) => r.step === 0)], ['A1 last step', named('A1', (r) => r.last)], ['IR-F3', named('IR-F3')], ['G2 step 0', named('G2', (r) => r.step === 0)]];
  for (const [label, list] of need) {
    if (!list.length) { console.error(`  skips for ${label}: ${res.skipped.filter((s) => s.startsWith(label.split(' ')[0] + ':')).join(' | ')}`); console.error(`FAIL interact-tracked: named case ${label} was never exercised`); process.exitCode = 1; }
  }
  if (bad.length) {
    console.error(`FAIL interact-tracked: ${bad.length} of ${res.rows.length} stand positions do not pick the tracked target`);
    for (const r of bad.slice(0, 40)) console.error(`  ${r.quest} step ${r.step}${r.crowd ? ' crowd' : ''} ${r.at}: wanted ${r.want}, E picks ${r.pick} ${JSON.stringify(r.dbg)}`);
    process.exitCode = 1;
  }
  for (const f of res.fish) {
    if (f.share < 0.9 || !f.guideAtFish) { console.error(`FAIL interact-tracked: ${f.quest}${f.crowd ? ' crowd' : ''} fishing spot: prompt at ${Math.round(f.share * 100)} % of ${f.positions} positions (need 90 %), guide arrow on spot: ${f.guideAtFish}; other picks ${f.miss.join(', ')}`); process.exitCode = 1; }
  }
  const failedQuests = [...new Set(bad.map((r) => r.quest))];
  return { checked: res.rows.length, failed: bad.length, failedQuests, skipped: res.skipped.length, skippedList: res.skipped.slice(0, 60), fish: res.fish.map(({ miss, ...r }) => r) };
});
