// Baseline: which target the interact key would pick (nearest NPC / quest spot / gather node / decor) when the
// player stands on each named place and 3 m to each side of it. Known issue (redesign 0.4): the choice is
// "nearest wins", not "tracked quest first". Records today's choice (which NPC stands nearest a place moves whenever NPC
// rosters/spawn spots change, so `picks` is a snapshot); only the quest-over-photo and tracked-target rules below fail.
import { withGame } from './_lib.mjs';

await withGame('interact-target', 8883, async (_page, ev) => {
  // One evaluate, no live ticks: a previous per-place tickNpcs + many round trips let leftover
  // Math.random / the render loop walk NPCs between samples, so the snapshot was not stable.
  return ev(() => {
    const g = window.__TAO_RPG__;
    g.pauseSim?.(true);
    g.closeAll();
    const names = Object.keys(g.places).sort();
    const picks = {};
    for (const n of names) {
      const p = g.places[n];
      const res = {};
      for (const [label, dx, dz] of [['at', 0, 0], ['east3', 3, 0], ['north3', 0, -3]]) {
        g.closeAll();
        g.teleport(p.x + dx, p.z + dz);
        g.v016.sync();
        res[label] = g.v016.nearestTarget();
      }
      picks[n] = res;
    }
    for (let i = 0; i < 8 && !g.trackedQuest(); i++) {
      const next = g.questIds().active.sort()[0];
      if (!next) break;
      g.completeQuest(next);
    }
    g.closeAll();
    const id = g.trackedQuest();
    const t = id ? g.questTarget(id) : null;
    let tracked;
    if (!t) tracked = { quest: id, target: null };
    else {
      g.closeAll();
      g.teleport(t.x, t.z);
      g.v016.sync();
      tracked = { quest: id, targetKind: t.kind, picked: g.v016.nearestTarget() };
    }
    return { places: names.length, tracked, picks };
  }).then(async (base) => {
    // playfix r1 item 3: a photo spot is scenery. Wherever a real quest's spot and a photo spot overlap (開元港: M1 and
    // 拍照：開元港), standing on the quest spot must pick the quest, never the photo.
    const photoVsQuest = await ev(() => {
      const g = window.__TAO_RPG__;
      const E = g.questEngine;
      g.pauseSim?.(true);
      const photos = E.defs.filter((q) => q.steps[0]?.kind === 'photo' && E.isCollectionItem(q));
      const rows = [];
      for (const q of E.defs) {
        if (q.line === 'photo' || !q.playable || q.silent || E.isCollectionItem(q)) continue;
        q.steps.forEach((st, idx) => {
          if (st.kind !== 'spot') return;
          g.closeAll();
          E.active.clear();
          E.sideStarted = null;
          E.active.set(q.id, idx);
          if (E.isSideQuest(q)) E.sideStarted = q.id;
          const t = g.questTarget(q.id);
          if (!t) return;
          // stage the quest so its step can really run: its season / time / member
          const tag = (q.seasons ?? [])[0];
          g.setSeason(tag === 'spring' ? 'rayon' : tag === 'summer' ? 'teyteyka' : 'off');
          g.setTime(q.time === 'night' ? 'night' : q.tide === 'low' ? 'dusk' : 'day');
          g.switchMember((st.actor ?? q.roles)[0]);
          // r6-p0: the item gate now holds on every step (V4 life jacket, G3 …): stage the item like season / time / member
          if (q.needsItem && !(E.items[q.needsItem.item] > 0)) E.items[q.needsItem.item] = 1;
          const overlapping = [];
          for (const p of photos) {
            E.active.set(p.id, 0);
            const tp = g.questTarget(p.id);
            E.active.delete(p.id);
            if (tp && Math.hypot(tp.x - t.x, tp.z - t.z) <= (tp.r ?? 6)) overlapping.push(p.id);
          }
          if (!overlapping.length) return;
          for (const id of overlapping) E.active.set(id, 0);
          g.teleport(t.x, t.z);
          g.v016.sync();
          const pick = g.v016.nearestTarget();
          // a quest that cannot run right now (window, outfit …) rightly loses to a photo that can
          if (g.quest(q.id)?.block) return;
          rows.push({ quest: q.id, step: idx, photos: overlapping, pick, questWins: pick?.kind === 'spot' && pick.quest === q.id });
        });
      }
      E.active.clear();
      return rows;
    });
    const lost = photoVsQuest.filter((r) => !r.questWins);
    if (lost.length) { console.error('FAIL interact-target: a photo spot masks a quest spot:', lost.map((r) => r.quest).join(', ')); process.exitCode = 1; }
    // standing on the tracked quest's target must pick that target (not a neighbour that happens to be nearer)
    const tr = base.tracked;
    if (tr?.targetKind && tr.picked?.kind !== tr.targetKind) { console.error(`FAIL interact-target: standing on the tracked ${tr.quest} target (${tr.targetKind}) picks`, JSON.stringify(tr.picked)); process.exitCode = 1; }
    return { ...base, photoVsQuest };
  });
});
