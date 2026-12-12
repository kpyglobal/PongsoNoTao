// r6-vf2: viewfinder focus. Every photo spot has a target zoom (inside the zoom range, >= 1.2 so "zoomed out" is reachable) and a
// target pan inside the look range. The painting (the canvas only, never the HUD / guide / shutter) is blurred when the
// zoom is far from the target: exactly 0 inside the +-25 % tolerance, > 0 outside, monotonic with the distance, capped,
// and the CSS value changes only in coarse steps. Reduced motion drops the transition but keeps the blur. Scoring is
// untouched. PASS / FAIL, no baseline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('viewfinder-focus');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VF = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/ui/viewfinder/spots.json'), 'utf8'));
const spots = Object.entries(VF.spots);

// ---- static data
const badZoom = spots.filter(([, d]) => !(typeof d.targetZoom === 'number' && d.targetZoom >= VF.zoom.min && d.targetZoom <= VF.zoom.max)).map(([id]) => id);
t.ok(`every spot (${spots.length}) has a targetZoom inside [zoom.min, zoom.max]`, badZoom.length === 0, badZoom.join());
// r6-vf4b/c: composition forces a wide (low zoom) target for three spots: the ps_p04 lighthouse only fits the photo window
// inside the look range at a low zoom, the ps_p08 hen rock and the ps_p17 dragon-head rock are as wide as the photo window.
const LOW_OK = ['ps_p04', 'ps_p08', 'ps_p17'];
const lowZoom = spots.filter(([id, d]) => d.targetZoom < 1.2 && !LOW_OK.includes(id)).map(([id]) => id);
t.ok('every targetZoom is >= 1.2 (zoomed out stays reachable), except the wide-composition spots ' + LOW_OK.join(), lowZoom.length === 0, lowZoom.join());
t.ok('the wide-composition spots keep a targetZoom in 1.0..1.2 (still a real zoom-in target)', LOW_OK.every((id) => VF.spots[id].targetZoom > 1 && VF.spots[id].targetZoom <= 1.2), LOW_OK.map((id) => VF.spots[id].targetZoom).join());
// a target zoom <= the blur tolerance (1.25) cannot blur at zoom.min (z=1 is inside the sharp band): those spots blur zoomed in only
const TOLZ = 1.25;
const NO_MIN_BLUR = spots.filter(([, d]) => d.targetZoom <= TOLZ).map(([id]) => id);
t.ok('only a handful of spots (target zoom <= 1.25) are sharp when fully zoomed out', NO_MIN_BLUR.length >= 1 && NO_MIN_BLUR.length <= 7, NO_MIN_BLUR.join());
t.ok('a global default target zoom exists and is in range', VF.defaultTargetZoom >= 1.2 && VF.defaultTargetZoom <= VF.zoom.max, String(VF.defaultTargetZoom));
const badPan = spots.filter(([, d]) => d.target && !(Math.abs(d.target[0]) <= VF.range.yaw && Math.abs(d.target[1]) <= VF.range.pitch)).map(([id]) => id);
t.ok('every spot target pan is inside the look range', badPan.length === 0, badPan.join());
t.ok('the zoom range still starts at 1 (widest) and the edge-safety scale is untouched', VF.zoom.min === 1 && VF.scale === 1.2 && VF.range.yaw === 2 && VF.range.pitch === 3);

const OPEN = (spot) => window.__TAO_RPG__.viewfinder.open(spot);
const ST = () => window.__TAO_RPG__.viewfinder.state();
const SETZ = (z) => window.__TAO_RPG__.viewfinder.setZoom(z);
const ready = (page) => page.waitForFunction(() => window.__TAO_RPG__.viewfinder.state().loaded, { timeout: 30000, polling: 100 }).then(() => sleep(120));
const probe = () => {
  const c = getComputedStyle(document.querySelector('.vf-canvas'));
  const bad = ['.vf-tf', '.vf-frame', '.vf-thirds', '.vf-shutter', '.vf-status', '.vf-top', '.vf-bar', '.vf-window', '.vf-root'].filter((q) => {
    const e = document.querySelector(q);
    return e && /blur/.test(getComputedStyle(e).filter);
  });
  // the value the script set (the computed one lags while the short transition runs)
  return { filter: document.querySelector('.vf-canvas').style.filter || 'none', computed: c.filter, others: bad, trans: c.transitionDuration, wc: c.willChange };
};
const px = (f) => (f === 'none' || f === '' ? 0 : parseFloat((/blur\(([\d.]+)px\)/.exec(f) || [0, NaN])[1]));

for (const [name, dev, port] of [['desktop', DESKTOP, 8977], ['phone', IPHONE, 8978]]) {
  await withMobileGame(port, dev, async ({ page }) => {
    await page.evaluate(OPEN, 'ps_p02');
    await ready(page);
    const tz = (await page.evaluate(ST)).guide.targetZoom;
    const TOL = 1.25;
    const rows = [];
    // sweep the whole zoom range, watching the css filter and counting style writes
    await page.evaluate(() => {
      window.__vfWrites = 0;
      const c = document.querySelector('.vf-canvas');
      window.__vfObs = new MutationObserver((m) => { window.__vfWrites += m.length; });
      window.__vfObs.observe(c, { attributes: true, attributeFilter: ['style'] });
    });
    for (let z = 1; z <= 3.0001; z += 0.01) {
      await page.evaluate(SETZ, z);
      const [s, p] = [await page.evaluate(ST), await page.evaluate(probe)];
      rows.push({ z: s.zoom, b: s.guide.blur, css: px(p.filter), others: p.others });
    }
    const writes = await page.evaluate(() => { window.__vfObs.disconnect(); return window.__vfWrites; });
    const inside = rows.filter((r) => r.z >= tz / TOL + 0.005 && r.z <= tz * TOL - 0.005);
    const outside = rows.filter((r) => r.z < tz / TOL - 0.12 || r.z > tz * TOL + 0.12);
    t.ok(`${name}: exactly 0 blur inside the tolerance (z ${(tz / TOL).toFixed(2)}..${(tz * TOL).toFixed(2)}, ${inside.length} samples)`, inside.length > 10 && inside.every((r) => r.b === 0 && r.css === 0));
    t.ok(`${name}: blur > 0 outside the tolerance`, outside.length > 10 && outside.every((r) => r.b > 0 && r.css > 0), JSON.stringify(outside.slice(0, 2)));
    const lo = rows.filter((r) => r.z <= tz).reverse(); // moving away from the target, zooming out
    const hi = rows.filter((r) => r.z >= tz);
    const mono = (arr) => arr.every((r, i) => i === 0 || r.b >= arr[i - 1].b);
    t.ok(`${name}: blur never decreases while moving away from the target (both sides)`, mono(lo) && mono(hi));
    const maxB = Math.max(...rows.map((r) => r.b));
    t.ok(`${name}: blur is capped (<= 4 px) and subtle but real at the zoom limits`, maxB <= 4 && maxB >= 2.5 && rows[rows.length - 1].b === maxB, `max ${maxB}`);
    t.ok(`${name}: the css filter matches the state value everywhere`, rows.every((r) => Math.abs(r.css - r.b) < 0.001));
    const changes = rows.filter((r, i) => i > 0 && r.b !== rows[i - 1].b).length + (rows[0].b > 0 ? 1 : 0);
    t.ok(`${name}: the style is written only when the quantised value changes (${writes} writes, ${changes} value changes over ${rows.length} zoom steps)`, writes <= changes && changes <= 40, `${writes}/${changes}`);
    t.ok(`${name}: only the painting is filtered (HUD, guide, shutter, window are not)`, rows.every((r) => r.others.length === 0));
    const p0 = await page.evaluate(probe);
    t.ok(`${name}: modest will-change + transition on the canvas`, /filter/.test(p0.wc) && parseFloat(p0.trans) > 0 && parseFloat(p0.trans) <= 0.3, JSON.stringify(p0));

    // r6-vf4c: aligned needs the zoom too: a blurred, far zoom at the target pan is not aligned; an aligned view is always sharp
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
    await page.evaluate(SETZ, 3);
    t.ok(`${name}: blurred and zoomed far, the target pan alone is not aligned`, (await page.evaluate(ST)).aligned === false);
    const sharpBad = [];
    for (const k of [0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.3]) {
      await page.evaluate(SETZ, tz * k);
      const sk = await page.evaluate(ST);
      if (sk.aligned && sk.guide.blur !== 0) sharpBad.push(`${k}:${sk.guide.blur}`);
      if (k <= 1.1 && k >= 0.85 && !sk.aligned) sharpBad.push(`${k}:not aligned`);
    }
    t.ok(`${name}: wherever the zoom is aligned the painting is sharp (blur 0), and the target pan + zoom band is aligned`, sharpBad.length === 0, sharpBad.join());
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

    // a landscape spot has a smaller target zoom than a detail spot
    await page.evaluate(OPEN, 'ps_p04');
    await ready(page);
    const land = (await page.evaluate(ST)).guide.targetZoom;
    t.ok(`${name}: ps_p04 (lighthouse) target zoom is 1.05..1.2 (the whole lighthouse fits the photo window)`, land >= 1.05 && land <= 1.2, String(land));
    await page.evaluate(SETZ, land);
    t.ok(`${name}: at the target zoom the blur is 0`, (await page.evaluate(ST)).guide.blur === 0 && px((await page.evaluate(probe)).filter) === 0);
    await page.evaluate(SETZ, 3);
    t.ok(`${name}: zoomed far in on the landscape: blurred`, (await page.evaluate(ST)).guide.blur > 2);
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

    // r6-vf3: every framed spot blurs at BOTH zoom limits (free / underwater single-layer views excluded)
    if (name === 'desktop') {
      const framed = spots.filter(([id, d]) => d.kind !== 'single' && !/^ps_u/.test(id)).map(([id]) => id);
      const bad = [];
      for (const id of framed) {
        await page.evaluate(OPEN, id);
        await ready(page);
        const out = [];
        for (const z of [VF.zoom.min, VF.zoom.max]) {
          await page.evaluate(SETZ, z);
          out.push((await page.evaluate(ST)).guide.blur);
        }
        const tzi = (await page.evaluate(ST)).guide.targetZoom;
        // a target zoom inside the 25 % tolerance of zoom 1 cannot blur at zoom.min: zoom.max only
        const minOk = NO_MIN_BLUR.includes(id) ? out[0] === 0 : out[0] > 0;
        if (!(minOk && out[1] > 0 && tzi >= VF.zoom.min && tzi <= VF.zoom.max)) bad.push(`${id}:${out.join('/')}@${tzi}`);
        await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
      }
      t.ok(`every framed spot (${framed.length}) blurs at zoom.min and zoom.max, targetZoom in range`, framed.length >= 30 && bad.length === 0, bad.join());
    }

    // underwater free views have no target: never blurred
    await page.evaluate(OPEN, 'ps_u1');
    await ready(page);
    await page.evaluate(SETZ, 3);
    t.ok(`${name}: underwater views are never blurred`, (await page.evaluate(ST)).guide.blur === 0 && px((await page.evaluate(probe)).filter) === 0);
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  });
}

// reduced motion: the transition is skipped, the blur is not
await withMobileGame(8979, DESKTOP, async ({ page }) => {
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluate(OPEN, 'ps_p02');
  await ready(page);
  await page.evaluate(SETZ, 1);
  const p = await page.evaluate(probe);
  t.ok('reduced motion: blur still applied at a far zoom', px(p.filter) > 0, p.filter);
  t.ok('reduced motion: the blur transition is off', p.trans.split(',').every((x) => parseFloat(x) <= 0.001), p.trans);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
});

t.done();
