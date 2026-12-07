// playfix r3 N19a: the travel map (環島傳送) shows the tracked quest's target (the point the guide arrow uses) as its own pin
// with the quest's short name, apart from the "you are here" mark; it follows the tracking and is gone when nothing is tracked.
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await withGame('map-quest-pin', 8900, async (page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true); });
  const read = () => ev(() => {
    const g = window.__TAO_RPG__;
    const ui = window.__TAO_UI__;
    const pin = document.getElementById('travel-quest');
    const you = document.getElementById('travel-you');
    const box = ui.travelBox;
    const t = g.guidePointNow();
    const exp = t && box ? { left: ((t.x - box.xMin) / (box.xMax - box.xMin)) * 100, top: ((t.z - box.zMin) / (box.zMax - box.zMin)) * 100 } : null;
    const shown = getComputedStyle(pin).display !== 'none';
    return {
      shown, label: pin.dataset.quest, text: pin.querySelector('.tq-label').textContent,
      left: shown ? parseFloat(pin.style.left) : null, top: shown ? parseFloat(pin.style.top) : null, exp,
      guide: t ? [Math.round(t.x), Math.round(t.z)] : null,
      youShown: getComputedStyle(you).display !== 'none', distinct: pin !== you && !pin.classList.contains('travel-you'),
    };
  });
  const openMap = async () => { await ev(() => document.getElementById('btn-travel').click()); await sleep(900); };
  const closeMap = async () => { await ev(() => { document.getElementById('travel-close').click(); }); await sleep(300); };

  // 1) a tracked quest with a target
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.trackedSide = null;
    E.active.set('Q07', 0); E.track('Q07');
    g.refreshQuestUi();
  });
  await openMap();
  out.q07 = await read();
  // 2) tracking changes while the map is open: the pin follows
  out.second = await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    // another main quest whose step has a place: the guide arrow (and so the pin) has to move to it
    for (const q of E.byId.values()) {
      if (q.line !== 'main' || !q.playable || q.id === 'Q07') continue;
      E.active.delete('Q07'); E.active.set(q.id, 0); E.track(q.id); g.fitWhen(q.id);
      g.questDirty = true; g.refreshQuestUi();
      const t = g.guidePointNow();
      if (t && Math.hypot(t.x + 86, t.z + 17) > 20) return q.id;
    }
    return null;
  });
  await sleep(300);
  out.q05 = await read();
  await closeMap();
  // 3) nothing tracked: no pin
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    E.done = new Set(); E.active = new Map(); E.sideStarted = null; E.tracked = null; E.trackedSide = null;
    g.refreshQuestUi();
  });
  await openMap();
  out.none = await read();
  await closeMap();
  const near = (a, b) => a !== null && b && Math.abs(a - b.left) < 0.6;
  const okPin = (r) => r.shown && r.text && r.text === r.label && r.exp && Math.abs(r.left - Math.max(0, Math.min(100, r.exp.left))) < 0.6 && Math.abs(r.top - Math.max(0, Math.min(100, r.exp.top))) < 0.6 && r.distinct;
  void near;
  out.pass = okPin(out.q07) && okPin(out.q05) && out.q07.label !== out.q05.label && !out.none.shown && out.none.exp === null;
  console.log(out.pass ? 'PASS map-quest-pin' : 'FAIL map-quest-pin');
  if (!out.pass) process.exitCode = 1;
  return out;
});
