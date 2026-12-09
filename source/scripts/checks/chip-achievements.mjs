// playfix r3 N8 / r3c: the 時段／季節 chips are a convenience switch. r3c removed the achievements 「島的四種光」 / 「歲時走一輪」:
// neither the chips nor time that passes in play unlocks any milestone any more, and a save that still holds the old ids
// ("all-times", "all-seasons") loads cleanly: the ids are dropped, no error, and the achievement count stays within the total.
// Also: the single clock chip (r6-p1 U1; opens the 時段／季節 popover) carries tooltip + aria 「切換時段／季節」, and it fits at phone / landscape / desktop sizes.
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await withGame('chip-achievements', 8898, async (page, ev) => {
  const out = {};
  const snap = () => ev(() => window.__TAO_RPG__.seenClock());
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); });
  out.start = await snap();
  const ids = await ev(() => ({
    times: [...document.querySelectorAll('#time-chips .chip')].map((b) => b.id),
    seasons: [...document.querySelectorAll('#season-chips .chip')].map((b) => b.id),
  }));
  out.chipCount = [ids.times.length, ids.seasons.length];
  for (const id of [...ids.times, ...ids.seasons]) {
    await ev((i) => document.getElementById(i).click(), id);
    await sleep(120);
  }
  out.afterChips = await snap();
  out.clockMoved = await ev(() => window.__TAO_RPG__.clock());
  out.chipsAddNothing = JSON.stringify(out.start.milestones) === JSON.stringify(out.afterChips.milestones);
  // natural advance (debug time-step): no milestone either
  for (const p of ['dawn', 'dusk', 'night', 'day']) await ev((x) => window.__TAO_RPG__.setTime(x), p);
  for (const s of await ev(() => [...document.querySelectorAll('#season-chips .chip')].map((b) => b.id.replace('season-', '')))) await ev((x) => window.__TAO_RPG__.setSeason(x), s);
  out.afterClock = await snap();
  out.clockAddsNothing = !out.afterClock.milestones.includes('all-times') && !out.afterClock.milestones.includes('all-seasons') && out.afterClock.milestones.length === out.start.milestones.length;
  // an old save that holds the removed ids
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  out.oldSave = await ev(() => {
    const g = window.__TAO_RPG__;
    const code = g.saveCode();
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(code.slice(5)), (c) => c.charCodeAt(0))));
    json.state.milestones = [...(json.state.milestones ?? []), 'all-times', 'all-seasons'];
    json.state.seenTimes = ['day', 'dawn', 'dusk', 'night'];
    json.state.seenSeasons = ['rayon', 'teyteyka', 'off'];
    const bytes = new TextEncoder().encode(JSON.stringify(json));
    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
    const r = g.importSave(`TAO1.${btoa(bin)}`);
    const c = g.seenClock();
    return { ok: r.ok, milestones: c.milestones, total: c.total, dropped: !c.milestones.includes('all-times') && !c.milestones.includes('all-seasons'), within: c.milestones.length <= c.total };
  });
  await sleep(400);
  out.oldSave.pageErrors = errors.length;
  out.oldSave.toastShown = await ev(() => [...document.querySelectorAll('.toast')].some((t) => /四種光|歲時走一輪/.test(t.textContent)));
  // label
  out.label = await ev(() => {
    const chip = document.getElementById('clock-chip');
    const pop = document.getElementById('clock-pop');
    return { text: '⇄ 切換時段／季節', title: chip?.title, aria: chip?.getAttribute('aria-label'), visible: !!chip && chip.getBoundingClientRect().width > 0, popLabels: [...pop.querySelectorAll('.chip-cue')].map((e) => e.textContent.trim()).join('/') };
  });
  out.sizes = {};
  for (const [name, w, h, mobile] of [['desk', 1280, 800, false], ['mob', 390, 844, true], ['land', 844, 390, true], ['w420', 420, 800, true]]) {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await sleep(300);
    out.sizes[name] = await ev(() => {
      const bar = document.querySelector('#clock-chip').getBoundingClientRect();
      const others = ['.hud-right', '#party-bar', '#quest-tracker', '#minimap'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none');
      const hit = others.filter(([, e]) => { const r = e.getBoundingClientRect(); return !(r.right <= bar.left + 0.5 || r.left >= bar.right - 0.5 || r.bottom <= bar.top + 0.5 || r.top >= bar.bottom - 0.5); }).map(([s]) => s);
      return { inside: bar.left >= 0 && bar.right <= innerWidth && bar.top >= 0 && bar.bottom <= innerHeight, overlaps: hit, w: Math.round(bar.width), h: Math.round(bar.height) };
    });
  }
  out.pass = out.chipsAddNothing && out.clockAddsNothing && out.oldSave.ok && out.oldSave.dropped && out.oldSave.within && !out.oldSave.pageErrors && !out.oldSave.toastShown && out.label.text === '⇄ 切換時段／季節' && out.label.title === '切換時段／季節' && out.label.aria === '切換時段／季節' && out.label.visible && out.label.popLabels === '時段/季節'
    && Object.values(out.sizes).every((s) => s.inside && !s.overlaps.length);
  console.log(out.pass ? 'PASS chip-achievements' : 'FAIL chip-achievements');
  if (!out.pass) process.exitCode = 1;
  return out;
});
