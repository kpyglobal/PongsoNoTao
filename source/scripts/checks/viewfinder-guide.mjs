// r6-vf: viewfinder alignment guide. A dashed marker shows where the aligned composition sits on the painting
// (centred in the photo frame when aligned, pinned to the window edge as a small dashed ring when it is off screen),
// plus dashed rule-of-thirds lines inside the frame. No text in either, readable (dark under-glow), no marker for the
// free underwater views, reduced motion respected. Photo scoring (alignment, shots) is untouched. PASS / FAIL, no baseline.
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('viewfinder-guide');
const OPEN = (spot) => window.__TAO_RPG__.viewfinder.open(spot);
const ST = () => window.__TAO_RPG__.viewfinder.state();
const geom = () => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const w = r('.vf-window');
  const m = document.querySelector('.vf-marker');
  const mr = m?.getBoundingClientRect();
  const f = r('.vf-frame');
  const cs = m ? getComputedStyle(m) : null;
  const lines = [...document.querySelectorAll('.vf-third')].map((e) => {
    const c = getComputedStyle(e);
    return { dashed: c.borderLeftStyle === 'dashed' || c.borderTopStyle === 'dashed', text: e.textContent };
  });
  return {
    win: { l: w.left, t: w.top, w: w.width, h: w.height },
    frame: { l: f.left, t: f.top, w: f.width, h: f.height },
    marker: mr ? { cx: mr.left + mr.width / 2, cy: mr.top + mr.height / 2, w: mr.width, h: mr.height, hidden: m.hidden, border: cs.borderTopStyle, edge: m.classList.contains('is-edge'), text: m.textContent, kids: m.children.length, trans: cs.transitionDuration, filter: cs.filter } : null,
    lines,
    thirds: document.querySelector('.vf-thirds') ? { kids: document.querySelectorAll('.vf-third').length, text: document.querySelector('.vf-thirds').textContent, pe: getComputedStyle(document.querySelector('.vf-thirds')).pointerEvents } : null,
    lineBoxes: [...document.querySelectorAll('.vf-third')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left - f.left), Math.round(b.top - f.top), Math.round(b.width), Math.round(b.height)]; }),
  };
};

for (const [name, dev, port] of [['desktop', DESKTOP, 8974], ['phone', IPHONE, 8975]]) {
  await withMobileGame(port, dev, async ({ page }) => {
    await page.evaluate(OPEN, 'ps_p01');
    await sleep(500);
    const s = await page.evaluate(ST);
    // aligned: marker centred in the frame
    await page.evaluate(() => { const g = window.__TAO_RPG__.viewfinder; g.setOffset([0, 0]); });
    await sleep(150);
    const tgt = await page.evaluate(() => window.__TAO_RPG__.viewfinder.state().offset);
    let g = await page.evaluate(geom);
    const fcx = g.frame.l + g.frame.w / 2;
    const fcy = g.frame.t + g.frame.h / 2;
    t.ok(`${name}: marker exists, dashed, no text, no children`, !!g.marker && g.marker.border === 'dashed' && g.marker.text === '' && g.marker.kids === 0, JSON.stringify(g.marker));
    t.ok(`${name}: marker readable (dark under-glow)`, /drop-shadow/.test(g.marker.filter));
    t.ok(`${name}: thirds are 4 dashed lines with no text and no pointer events`, g.thirds.kids === 4 && g.lines.every((l) => l.dashed && l.text === '') && g.thirds.text === '' && g.thirds.pe === 'none', JSON.stringify(g.lines));
    // the lines sit at 1/3 and 2/3 of the frame
    const [v1, v2, h1, h2] = g.lineBoxes;
    const near = (a, b) => Math.abs(a - b) <= 2;
    t.ok(`${name}: thirds at 1/3 and 2/3 of the frame`, near(v1[0], g.frame.w / 3) && near(v2[0], (g.frame.w * 2) / 3) && near(h1[1], g.frame.h / 3) && near(h2[1], (g.frame.h * 2) / 3), JSON.stringify(g.lineBoxes));
    t.ok(`${name}: at the target the marker sits in the middle of the frame`, !g.marker.edge && Math.abs(g.marker.cx - fcx) < 2 && Math.abs(g.marker.cy - fcy) < 2, `${g.marker.cx},${g.marker.cy} vs ${fcx},${fcy} ${JSON.stringify(tgt)}`);
    t.ok(`${name}: marker is aligned-coloured when aligned`, await page.evaluate(() => document.querySelector('.vf-marker').classList.contains('is-aligned')));
    // a little off: the marker moves with the painting (look right -> painting moves left -> marker moves left)
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0.5, 0]));
    g = await page.evaluate(geom);
    t.ok(`${name}: looking right moves the marker left (it is on the painting)`, g.marker.cx < fcx - 3 && !g.marker.edge && Math.abs(g.marker.cy - fcy) < 2, `${g.marker.cx} vs ${fcx}`);
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, -0.5]));
    g = await page.evaluate(geom);
    t.ok(`${name}: looking up moves the marker down`, g.marker.cy > fcy + 1 && Math.abs(g.marker.cx - fcx) < 2, `${g.marker.cy} vs ${fcy}`);
    // zoomed in and looking far away: the marker is either inside the window, or (small windows, phone) a small dashed
    // ring pinned inside the window edge; it never leaves the window
    await page.evaluate(() => { const v = window.__TAO_RPG__.viewfinder; v.setZoom(3); v.setOffset([-2, 3]); });
    g = await page.evaluate(geom);
    const inWin = g.marker.cx >= g.win.l && g.marker.cx <= g.win.l + g.win.w && g.marker.cy >= g.win.t && g.marker.cy <= g.win.t + g.win.h;
    t.ok(`${name}: at the range limits and max zoom the marker stays inside the window`, inWin && g.marker.border === 'dashed', JSON.stringify(g.marker));
    if (name === 'phone') {
      t.ok('phone: the marker is pinned to the edge as a small dashed ring', g.marker.edge && g.marker.w < 40 && (g.marker.cx > g.win.l + g.win.w - 40 || g.marker.cx < g.win.l + 40 || g.marker.cy > g.win.t + g.win.h - 40 || g.marker.cy < g.win.t + 40), JSON.stringify(g.marker));
      t.ok('phone: state reports an edge marker', (await page.evaluate(ST)).guide.edge === true);
    } else t.ok('desktop: the wide window keeps the marker on screen (no edge ring needed)', !g.marker.edge && (await page.evaluate(ST)).guide.marker === true);
    await page.evaluate(() => { const v = window.__TAO_RPG__.viewfinder; v.setZoom(1); v.setOffset([0, 0]); });
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

    // free underwater view: thirds yes, marker no
    await page.evaluate(OPEN, 'ps_u1');
    await sleep(400);
    g = await page.evaluate(geom);
    t.ok(`${name}: underwater view has the thirds but no target marker`, g.thirds?.kids === 4 && (!g.marker || g.marker.hidden), JSON.stringify(g.marker));
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    void s;
  });
}

// reduced motion: the marker and frame do not animate (no transitions)
await withMobileGame(8976, DESKTOP, async ({ page }) => {
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(400);
  // the app's global reduced-motion rule makes every transition ~0 (0.00001s)
  const tiny = (d) => d.split(',').every((x) => parseFloat(x) <= 0.001);
  const m = await page.evaluate(() => {
    const c = getComputedStyle(document.querySelector('.vf-marker'));
    const f = getComputedStyle(document.querySelector('.vf-frame'));
    return { marker: c.transitionDuration, frame: f.transitionDuration, anim: c.animationName };
  });
  t.ok('reduced motion: marker has no transition or animation, frame transition off', tiny(m.marker) && m.anim === 'none' && tiny(m.frame), JSON.stringify(m));
  // the view still follows the cursor, snapping instead of easing
  const r = await page.evaluate(() => { const b = document.querySelector('.vf-window').getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height }; });
  await page.mouse.move(r.l + r.w * 0.9, r.t + r.h / 2);
  await sleep(150);
  t.ok('reduced motion: the cursor still steers the view (no easing)', (await page.evaluate(ST)).offset[0] > 1.4);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
});

t.done();
