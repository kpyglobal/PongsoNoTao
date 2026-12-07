// playfix r3 N8: the 時段／季節 chips are a convenience switch. Clicking them moves the clock but never counts for
// 「島的四種光」 / 「歲時走一輪」 (state.seenTimes / seenSeasons stay as they were); time that arrives by play does (debug time-step).
// Also: the chip bar carries the visible label 「切換時段／季節」 with tooltip + aria, and it fits at phone / landscape / desktop sizes.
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
  out.chipsUnchanged = JSON.stringify(out.start) === JSON.stringify(out.afterChips);
  // natural advance (debug time-step): counted
  for (const p of ['dawn', 'dusk', 'night', 'day']) await ev((x) => window.__TAO_RPG__.setTime(x), p);
  out.afterTimes = await snap();
  for (const s of await ev(() => [...document.querySelectorAll('#season-chips .chip')].map((b) => b.id.replace('season-', '')))) await ev((x) => window.__TAO_RPG__.setSeason(x), s);
  out.afterSeasons = await snap();
  out.naturalCounts = out.afterTimes.times.length === 4 && out.afterTimes.milestones.includes('all-times') && out.afterSeasons.milestones.includes('all-seasons');
  // label
  out.label = await ev(() => {
    const bar = document.querySelector('.chipbar');
    const l = document.getElementById('chip-label');
    return { text: l?.textContent.trim(), title: bar?.title, aria: bar?.getAttribute('aria-label'), visible: !!l && l.getBoundingClientRect().width > 0 };
  });
  out.sizes = {};
  for (const [name, w, h, mobile] of [['desk', 1280, 800, false], ['mob', 390, 844, true], ['land', 844, 390, true], ['w420', 420, 800, true]]) {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await sleep(300);
    out.sizes[name] = await ev(() => {
      const bar = document.querySelector('.chipbar').getBoundingClientRect();
      const others = ['.hud-right', '#party-bar', '#quest-tracker', '#minimap'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none');
      const hit = others.filter(([, e]) => { const r = e.getBoundingClientRect(); return !(r.right <= bar.left + 0.5 || r.left >= bar.right - 0.5 || r.bottom <= bar.top + 0.5 || r.top >= bar.bottom - 0.5); }).map(([s]) => s);
      return { inside: bar.left >= 0 && bar.right <= innerWidth && bar.top >= 0 && bar.bottom <= innerHeight, overlaps: hit, w: Math.round(bar.width), h: Math.round(bar.height) };
    });
  }
  out.pass = out.chipsUnchanged && out.naturalCounts && out.label.text === '⇄ 切換時段／季節' && out.label.title === '切換時段／季節' && out.label.aria === '切換時段／季節' && out.label.visible
    && Object.values(out.sizes).every((s) => s.inside && !s.overlaps.length);
  console.log(out.pass ? 'PASS chip-achievements' : 'FAIL chip-achievements');
  if (!out.pass) process.exitCode = 1;
  return out;
});
