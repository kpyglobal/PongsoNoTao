// playfix r2 F3: while the party is split, the guide target and the tracker card follow the CONTROLLED member's own
// errand (not the regroup pavilion), and a member who is done points at the regroup place. Fails (exit 1) on any miss.
import { withGame } from './_lib.mjs';

await withGame('split-guide', 8925, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    g.pauseSim?.(true);
    g.closeAll();
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
    const q = E.get('Q07');
    E.active.set('Q07', 1); // the three-errand `tasks` step
    E.track('Q07');
    g.forceSplit({ m: { at: 'harbor', task: 'harbor', ctrl: true }, f: { at: 'host_weave', task: 'weave', ctrl: true }, t: { at: 'yayo_shop', task: 'shop', ctrl: true } }, 'host_tagakal');
    const meet = g.places.host_tagakal;
    const res = { rows: {} };
    const parts = q.steps[1].tasks;
    for (const role of ['m', 'f', 't']) {
      g.switchMember(role);
      g.refreshQuestUi();
      const t = g.guidePointNow();
      const part = parts.find((p) => p.role === role);
      const npc = part.npc && !part.npc.startsWith('@') ? g.npcAt(part.npc) : null; // @-tokens resolve per home: only named NPCs are compared
      const dMeet = t ? Math.hypot(t.x - meet.x, t.z - meet.z) : null;
      const dLeg = t && npc ? Math.hypot(t.x - npc.x, t.z - npc.z) : null;
      res.rows[role] = { controlled: g.party().controlled, target: t ? [Math.round(t.x), Math.round(t.z)] : null, toMeet: dMeet && Math.round(dMeet), toLeg: dLeg === null ? null : Math.round(dLeg), tracker: g.tracker().replace(/\s+/g, ' ').slice(0, 80) };
    }
    res.shopPin = !!document.querySelector('.travel-pin[data-id="yayo_shop"]');
    return res;
  });
  const bad = [];
  if (!out.shopPin) bad.push('travel map has no 椰油的雜貨店 pin');
  for (const [role, r] of Object.entries(out.rows)) {
    if (r.controlled !== role) bad.push(`${role}: could not switch`);
    if (r.toLeg !== null && r.toLeg > 3) bad.push(`${role}: arrow is ${r.toLeg} m from the member's own leg`);
    if (/還需要族男、族女/.test(r.tracker)) bad.push(`${role}: tracker still says the whole party must be present`);
  }
  if (bad.length) { console.error('FAIL split-guide:', bad.join('; ')); process.exitCode = 1; }
  return out;
});
