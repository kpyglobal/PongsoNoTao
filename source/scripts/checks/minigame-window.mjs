// playfix r4 A2/A3: the timing mini-game is easier (wider green window, slower needle) and the 採集時機綠區 setting works.
//  - ON (default; also when the localStorage key is missing = an old save): the panel opens, the green window is wider and
//    the needle slower than the pre-r4 numbers (window 0.62-0.78, speed 0.85)
//  - OFF: a mini-game succeeds on its own (no panel), with the normal reward (taro -> soli) or the quest step result
//  - the new work mini-actions (開墾 / 種植 / 補網) open their panel with the setting ON and skip with it OFF
import { withGame } from './_lib.mjs';

const OLD = { s0: 0.62, s1: 0.78, speed: 0.85 };

await withGame('minigame-window', 8931, async (_page, ev) => {
  const snap = await ev(() => {
    const g = window.__TAO_RPG__;
    const out = {};
    const info = () => g.minigameInfo();
    const open = () => document.querySelector('#minigame')?.classList.contains('open') ?? false;
    g.closeAll();
    // old save / fresh browser: no key at all => ON
    localStorage.removeItem('tao-timing-window');
    g.minigameStart('taro');
    const a = info();
    out.default_on = { open: a.open, panel: open(), width: Math.round((a.s1 - a.s0) * 100), speed: a.speed, period_s: Math.round((2 / a.speed) * 100) / 100 };
    g.closeAll();
    // an unknown value also counts as ON
    localStorage.setItem('tao-timing-window', 'garbage');
    g.minigameStart('taro');
    out.junk_value_on = info().open === true;
    g.closeAll();
    // new work mini-actions open with ON
    localStorage.removeItem('tao-timing-window');
    out.work_on = {};
    for (const k of ['clear', 'plant', 'mend']) { g.minigameStart(k); out.work_on[k] = { open: info().open, panel: open(), title: document.querySelector('#mg-title')?.textContent ?? '' }; g.closeAll(); }
    // OFF: auto success, no panel, normal reward
    localStorage.setItem('tao-timing-window', 'off');
    const before = g.itemCount('soli');
    g.minigameStart('taro');
    out.off = { open: info().open, panel: open(), soli_gained: g.itemCount('soli') - before };
    g.closeAll();
    out.work_off = {};
    for (const k of ['clear', 'plant', 'mend']) {
      g.minigameStart(k, undefined);
      out.work_off[k] = { open: info().open, panel: open() };
    }
    localStorage.removeItem('tao-timing-window');
    return out;
  });
  const bad = [];
  const d = snap.default_on;
  if (!d.open || !d.panel) bad.push('default (no key) should be ON');
  if (!(d.width / 100 > (OLD.s1 - OLD.s0) * 1.5)) bad.push(`window ${d.width}% is not wider than the old 16%`);
  if (!(d.speed < OLD.speed * 0.8)) bad.push(`needle speed ${d.speed} is not slower than the old ${OLD.speed}`);
  if (!snap.junk_value_on) bad.push('an unknown stored value should count as ON');
  for (const [k, v] of Object.entries(snap.work_on)) if (!v.open || !v.panel) bad.push(`work mini-action ${k} did not open with the setting ON`);
  if (snap.off.open || snap.off.panel || snap.off.soli_gained !== 1) bad.push(`OFF should auto-succeed without a panel: ${JSON.stringify(snap.off)}`);
  for (const [k, v] of Object.entries(snap.work_off)) if (v.open || v.panel) bad.push(`work mini-action ${k} should skip with the setting OFF`);
  if (bad.length) { console.error('FAIL minigame-window:', bad.join('; ')); process.exitCode = 1; }
  return snap;
});
