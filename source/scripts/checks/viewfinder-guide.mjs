// r6-vf2 / r6-vf4: viewfinder guide. The dashed frame is the EXPECTED SHOT FRAMING (target pan + target zoom) drawn in the
// painted window's coordinates but derived from the PHOTO WINDOW (.vf-frame): its size is photo window * (zoom / target
// zoom) (zoomed in more than the target = bigger than the photo window, zoomed out = smaller and inside), its centre
// follows (current pan - target pan) from the photo window centre. Corner brackets stay inside the window
// (just inside its 4 corners when the frame swallows it, plus a zoom-out icon). Faint rule-of-thirds lines sit on the
// window. No text anywhere, a dark twin under every stroke so it reads on any art, no frame for the free underwater views,
// reduced motion respected. Photo scoring is untouched. PASS / FAIL, no baseline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('viewfinder-guide');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
t.ok('static: the old marker / edge ring is gone (overlay, css)', !/vf-marker|is-edge/.test(read('src/ui/viewfinder/overlay.ts') + read('src/styles/viewfinder.css')));

// r6-vf4c: per-spot focus (the subject's place in the painting, normalised 0..1)
{
  const VFJ = JSON.parse(read('src/ui/viewfinder/spots.json'));
  const withFocus = Object.entries(VFJ.spots).filter(([, d]) => d.focus);
  const badFocus = withFocus.filter(([, d]) => !(Array.isArray(d.focus) && d.focus.length === 2 && d.focus.every((n) => typeof n === 'number' && n >= 0 && n <= 1))).map(([id]) => id);
  t.ok(`static: focus is [x, y] within 0..1 on every spot that has one (${withFocus.length})`, withFocus.length >= 10 && badFocus.length === 0, badFocus.join());
  t.ok('static: the data helpers exist (viewCenter in data / overlay / render)', /export function viewCenter/.test(read('src/ui/viewfinder/data.ts')) && /viewCenter\(/.test(read('src/ui/viewfinder/overlay.ts')) && /viewCenter\(/.test(read('src/ui/viewfinder/render.ts')));
}
// r6-vf4c: every framed spot has a hand-set start view (pan + zoom): distinct, inside the limits, never aligned
{
  const VFJ = JSON.parse(read('src/ui/viewfinder/spots.json'));
  const framed = Object.entries(VFJ.spots).filter(([id, d]) => d.kind !== 'single' && !/^ps_u[123]$/.test(id));
  const miss = framed.filter(([, d]) => !(Array.isArray(d.start) && d.start.length === 2 && typeof d.startZoom === 'number')).map(([id]) => id);
  t.ok(`static: all ${framed.length} framed spots have start + startZoom`, framed.length >= 33 && miss.length === 0, miss.join());
  const ok = framed.filter(([, d]) => d.start);
  const outRange = ok.filter(([, d]) => !(Math.abs(d.start[0]) <= VFJ.range.yaw && Math.abs(d.start[1]) <= VFJ.range.pitch && d.startZoom >= VFJ.zoom.min && d.startZoom <= VFJ.zoom.max)).map(([id]) => id);
  t.ok('static: every start pan is inside the look range and every startZoom inside the zoom limits', outRange.length === 0, outRange.join());
  const dist = ([, d]) => { const tp = d.target ?? [0, 0]; return Math.hypot(d.start[0] - tp[0], (d.start[1] - tp[1]) / 0.6); };
  const near0 = ok.filter((e) => dist(e) < 0.6).map(([id]) => id);
  t.ok('static: every start pan is >= 0.6 from the target (well outside the 0.07 / 0.1 tolerance)', near0.length === 0, near0.join());
  const keys = ok.map(([, d]) => `${d.start}|${d.startZoom}`);
  t.ok('static: no two spots share a start pan + zoom', new Set(keys).size === keys.length);
  const lowRatio = ok.filter(([, d]) => { const r = d.startZoom / (d.targetZoom ?? VFJ.defaultTargetZoom); return r < 1.45 && r > 1 / 1.45; }).map(([id]) => id);
  t.ok('static: start zoom / target zoom is clearly outside the aligned zoom band (>= 1.45 either way)', lowRatio.length === 0, lowRatio.join());
  const zs = ok.map(([, d]) => d.startZoom);
  t.ok('static: a real mix: some start zoomed out (<= 1.2), some zoomed in (>= 2.2), pans left / right / up / down', zs.filter((z) => z <= 1.2).length >= 5 && zs.filter((z) => z >= 2.2).length >= 5 && ok.some(([, d]) => d.start[0] <= -1.5) && ok.some(([, d]) => d.start[0] >= 1.5) && ok.some(([, d]) => d.start[1] <= -2) && ok.some(([, d]) => d.start[1] >= 2));
}
const FOCUS_SPOTS = ['ps_p08', 'ps_p22', 'ps_p24', 'ps_p27'];

const OPEN = (spot) => window.__TAO_RPG__.viewfinder.open(spot);
const ST = () => window.__TAO_RPG__.viewfinder.state();
const VFAPI = ([z, o]) => {
  const v = window.__TAO_RPG__.viewfinder;
  if (z != null) v.setZoom(z);
  if (o) v.setOffset(o);
};
const geom = () => {
  const w = document.querySelector('.vf-window').getBoundingClientRect();
  const pf = document.querySelector('.vf-frame').getBoundingClientRect();
  const svg = document.querySelector('.vf-tf');
  const rect = svg?.querySelector('rect.vf-tf-line');
  const num = (n) => parseFloat(rect?.getAttribute(n) ?? 'NaN');
  const br = svg?.querySelector('path.vf-tf-br.vf-tf-line');
  const bb = br ? br.getBBox() : null;
  const cs = (e) => (e ? getComputedStyle(e) : null);
  const hint = svg?.querySelector('.vf-tf-hint');
  const thirds = [...document.querySelectorAll('.vf-third')].map((e) => {
    const c = getComputedStyle(e);
    const b = e.getBoundingClientRect();
    return { dashed: c.borderLeftStyle === 'dashed' || c.borderTopStyle === 'dashed', text: e.textContent, x: Math.round(b.left - w.left), y: Math.round(b.top - w.top) };
  });
  return {
    win: { w: w.width, h: w.height },
    // the photo window (.vf-frame) in .vf-window px
    pw: { x: pf.left - w.left, y: pf.top - w.top, w: pf.width, h: pf.height },
    svgBox: svg ? { display: getComputedStyle(svg).display, pe: getComputedStyle(svg).pointerEvents } : null,
    rect: rect ? { x: num('x'), y: num('y'), w: num('width'), h: num('height'), dash: cs(rect).strokeDasharray, stroke: cs(rect).stroke } : null,
    under: svg?.querySelector('rect.vf-tf-under') ? cs(svg.querySelector('rect.vf-tf-under')).stroke : null,
    bracket: bb ? { x: bb.x, y: bb.y, w: bb.width, h: bb.height, moves: ((br.getAttribute('d') || '').match(/M/g) || []).length, stroke: cs(br).stroke } : null,
    hint: hint ? hint.getAttribute('visibility') : null,
    svgText: svg ? svg.textContent : null,
    svgAria: svg?.getAttribute('aria-label'),
    thirds,
    thirdsParent: document.querySelector('.vf-thirds')?.parentElement?.className,
    thirdsPe: document.querySelector('.vf-thirds') ? getComputedStyle(document.querySelector('.vf-thirds')).pointerEvents : null,
    thirdsText: document.querySelector('.vf-thirds')?.textContent,
    gold: svg?.classList.contains('is-aligned'),
  };
};
const ready = (page) => page.waitForFunction(() => window.__TAO_RPG__.viewfinder.state().loaded, { timeout: 30000, polling: 100 }).then(() => sleep(120));
const near = (a, b, e = 1.5) => Math.abs(a - b) <= e;
const inWin = (b, win) => b.x >= 0 && b.y >= 0 && b.x + b.w <= win.w + 0.5 && b.y + b.h <= win.h + 0.5;

for (const [name, dev, port] of [['desktop', DESKTOP, 8974], ['phone', IPHONE, 8975]]) {
  await withMobileGame(port, dev, async ({ page }) => {
    await page.evaluate(OPEN, 'ps_p02');
    await ready(page);
    let s = await page.evaluate(ST);
    const tz = s.guide.targetZoom;
    t.ok(`${name}: ps_p02 has its own target zoom inside the zoom range`, tz >= s.zoomRange.min && tz <= s.zoomRange.max && tz > 1, String(tz));

    // aligned pan + target zoom: the frame IS the window
    await page.evaluate(VFAPI, [tz, [0, 0]]);
    await sleep(150);
    let g = await page.evaluate(geom);
    t.ok(`${name}: at target pan + zoom the dashed frame coincides with the PHOTO WINDOW edges`, g.rect && near(g.rect.x, g.pw.x) && near(g.rect.y, g.pw.y) && near(g.rect.w, g.pw.w) && near(g.rect.h, g.pw.h), JSON.stringify([g.rect, g.pw]));
    t.ok(`${name}: the frame is dashed with a dark twin underneath, no text, no pointer events`, g.rect.dash !== 'none' && g.under !== null && g.under !== g.rect.stroke && g.svgText === '' && g.svgBox.pe === 'none', JSON.stringify([g.rect.dash, g.under, g.svgText]));
    t.ok(`${name}: the frame has an aria label`, !!g.svgAria);
    t.ok(`${name}: no zoom-out icon at the aligned framing`, g.hint === 'hidden', String(g.hint));
    t.ok(`${name}: aligned frame turns gold`,g.gold === true && g.bracket.stroke !== 'rgb(255, 255, 255)', g.bracket.stroke);
    t.ok(`${name}: 4 corner brackets at the photo window corners when the frame sits on it`, g.bracket.moves === 4 && near(g.bracket.x, g.pw.x) && near(g.bracket.y, g.pw.y) && near(g.bracket.w, g.pw.w) && near(g.bracket.h, g.pw.h), JSON.stringify([g.bracket, g.pw]));
    // thirds: on the window (not the frame), 4 dashed lines, no text
    const [v1, v2, h1, h2] = g.thirds;
    t.ok(`${name}: thirds are 4 dashed lines with no text, on the window, no pointer events`, g.thirds.length === 4 && g.thirds.every((l) => l.dashed && l.text === '') && g.thirdsText === '' && g.thirdsPe === 'none' && /vf-window/.test(g.thirdsParent), g.thirdsParent);
    t.ok(`${name}: thirds at 1/3 and 2/3 of the WINDOW`, near(v1.x, g.win.w / 3, 2) && near(v2.x, (g.win.w * 2) / 3, 2) && near(h1.y, g.win.h / 3, 2) && near(h2.y, (g.win.h * 2) / 3, 2), JSON.stringify(g.thirds));
    s = await page.evaluate(ST);
    t.ok(`${name}: state frame matches the drawing`, s.guide.frame && near(s.guide.w, g.rect.w, 0.2) && near(s.guide.x, g.rect.x, 0.2), JSON.stringify(s.guide));

    // frame size scales with zoom / target zoom
    const sizes = [];
    for (const z of [1, 1.25, 2, 3]) {
      await page.evaluate(VFAPI, [z, [0, 0]]);
      const gg = await page.evaluate(geom);
      sizes.push([z, gg.rect.w / gg.pw.w, gg.rect.h / gg.pw.h]);
    }
    t.ok(`${name}: frame size / photo window = zoom / target zoom (zoomed in more => bigger)`, sizes.every(([z, rw, rh]) => near(rw, z / tz, 0.01) && near(rh, z / tz, 0.01)), JSON.stringify(sizes));
    t.ok(`${name}: doubling the zoom doubles the frame`, near(sizes[3][1] / sizes[1][1], 3 / 1.25, 0.02) && near(sizes[2][1] / sizes[0][1], 2, 0.02), JSON.stringify(sizes));
    // zoomed out: smaller frame fully inside the window
    await page.evaluate(VFAPI, [1, [0, 0]]);
    g = await page.evaluate(geom);
    t.ok(`${name}: zoomed out the frame is smaller and sits inside the photo window, no zoom-out icon`, g.rect.x > g.pw.x + 4 && g.rect.y > g.pw.y + 4 && g.rect.x + g.rect.w < g.pw.x + g.pw.w - 4 && g.rect.y + g.rect.h < g.pw.y + g.pw.h - 4 && g.hint === 'hidden', JSON.stringify([g.rect, g.pw]));
    // zoomed in too far: frame bigger than the window, brackets stay inside the window, icon shown while it swallows the window
    await page.evaluate(VFAPI, [3, [0, 0]]);
    g = await page.evaluate(geom);
    t.ok(`${name}: zoomed in too far the frame is bigger than the photo window`, g.rect.w > g.pw.w * 1.5 && g.rect.h > g.pw.h * 1.5, JSON.stringify([g.rect, g.pw]));
    t.ok(`${name}: brackets sit just inside the 4 window corners and the zoom-out icon shows`, g.bracket.moves === 4 && inWin(g.bracket, g.win) && near(g.bracket.w, g.win.w - 2 * g.bracket.x) && g.hint === 'visible' && (await page.evaluate(ST)).guide.enclosed === true, JSON.stringify([g.bracket, g.hint]));

    // pan moves the frame: looking right moves the painting (and the frame) left; looking up moves it down
    await page.evaluate(VFAPI, [tz, [0, 0]]);
    g = await page.evaluate(geom);
    const c0 = [g.rect.x + g.rect.w / 2, g.rect.y + g.rect.h / 2];
    await page.evaluate(VFAPI, [tz, [0.5, 0]]);
    g = await page.evaluate(geom);
    s = await page.evaluate(ST);
    const c1 = [g.rect.x + g.rect.w / 2, g.rect.y + g.rect.h / 2];
    const expX = -0.5 * 0.05 * 2048 * s.scale * s.zoom;
    t.ok(`${name}: looking right moves the frame left by the pan, scaled with the zoom`, c1[0] < c0[0] - 3 && near(c1[0] - c0[0], expX) && near(c1[1], c0[1]), `${c1[0] - c0[0]} vs ${expX}`);
    t.ok(`${name}: the size does not change with the pan`, near(g.rect.w, g.pw.w));
    await page.evaluate(VFAPI, [tz, [0, -0.5]]);
    g = await page.evaluate(geom);
    t.ok(`${name}: looking up moves the frame down`, g.rect.y + g.rect.h / 2 > c0[1] + 1 && near(g.rect.x + g.rect.w / 2, c0[0]));
    t.ok(`${name}: an off-target pan is not gold`, g.gold === false);
    // the pan shift scales with the zoom: same pan, double zoom => double screen shift
    await page.evaluate(VFAPI, [1, [0.5, 0]]);
    const ga = await page.evaluate(geom);
    await page.evaluate(VFAPI, [2, [0.5, 0]]);
    const gb = await page.evaluate(geom);
    const da = ga.rect.x + ga.rect.w / 2 - (ga.pw.x + ga.pw.w / 2);
    const db = gb.rect.x + gb.rect.w / 2 - (gb.pw.x + gb.pw.w / 2);
    t.ok(`${name}: the pan shift in px scales with the zoom (2x zoom = 2x shift)`, da < 0 && near(db / da, 2, 0.05), `${da} ${db}`);
    // r6-vf4c: aligned = target pan AND a zoom near the target zoom (enter |ln(z/target)| <= ln 1.2, release > ln 1.3)
    const al = async (z, o) => {
      await page.evaluate(VFAPI, [z, o]);
      return (await page.evaluate(ST)).aligned;
    };
    const cue = () => page.evaluate(() => document.querySelector('.vf-status').textContent);
    const zmin = s.zoomRange.min, zmax = s.zoomRange.max;
    t.ok(`${name}: aligned at the target pan + target zoom`, (await al(tz, [0, 0])) === true);
    t.ok(`${name}: NOT aligned at the target pan with the zoom far from the target (min and max zoom)`, (await al(zmin, [0, 0])) === false && (await al(zmax, [0, 0])) === false);
    t.ok(`${name}: not aligned at a wrong pan even with the right zoom`, (await al(tz, [1, 0])) === false && (await al(tz, [0, 1])) === false && (await al(tz, [0.2, 0])) === false);
    // hysteresis on the zoom: enter inside 1.2x, between 1.2x and 1.3x only stays aligned if it already was, release beyond 1.3x
    await al(tz, [0, 0]);
    const keep = (await al(tz * 1.25, [0, 0])) === true && (await al(tz / 1.25, [0, 0])) === true;
    const drop = (await al(tz * 1.35, [0, 0])) === false;
    const stay = (await al(tz * 1.25, [0, 0])) === false; // came from outside: the enter band applies
    const back = (await al(tz * 1.15, [0, 0])) === true && (await al(tz / 1.15, [0, 0])) === true;
    t.ok(`${name}: zoom hysteresis: aligned stays to 1.3x, leaves beyond it, re-enters only inside 1.2x`, keep && drop && stay && back, JSON.stringify({ keep, drop, stay, back }));
    // the cue: never "aligned" when the zoom is off; it says which way to zoom
    await al(zmin, [0, 0]);
    const cIn = await cue();
    await al(zmax, [0, 0]);
    const cOut = await cue();
    await al(tz, [0, 0]);
    const cOk = await cue();
    t.ok(`${name}: pan right, zoom off: the cue asks to zoom in / out (not "aligned"); aligned says so`, /拉近/.test(cIn) && /拉遠/.test(cOut) && !/對齊了/.test(cIn + cOut) && /對齊了/.test(cOk), JSON.stringify([cIn, cOut, cOk]));
    await page.evaluate(VFAPI, [3, [0, 0]]);
    // extreme pan + zoom: still readable, brackets inside the window
    await page.evaluate(VFAPI, [3, [-2, 3]]);
    g = await page.evaluate(geom);
    t.ok(`${name}: at the range limits and max zoom the brackets stay inside the window`, inWin(g.bracket, g.win), JSON.stringify(g.bracket));
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

    // a detail spot: its own, larger target zoom
    await page.evaluate(OPEN, 'ps_nt3');
    await ready(page);
    s = await page.evaluate(ST);
    await page.evaluate(VFAPI, [1, [0, 0]]);
    g = await page.evaluate(geom);
    t.ok(`${name}: ps_nt3 (detail spot) at zoom 1 has a frame of 1 / targetZoom of the photo window`, s.guide.targetZoom > 1.5 && near(g.rect.w / g.pw.w, 1 / s.guide.targetZoom, 0.01), JSON.stringify([s.guide.targetZoom, g.rect, g.pw]));
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());

    // free underwater view: thirds yes, frame no
    await page.evaluate(OPEN, 'ps_u1');
    await ready(page);
    g = await page.evaluate(geom);
    s = await page.evaluate(ST);
    t.ok(`${name}: underwater view has the thirds but no target frame`, g.thirds.length === 4 && g.svgBox.display === 'none' && s.guide.frame === false, JSON.stringify(s.guide));
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  });
}

// r6-vf4: the dashed frame follows the PHOTO WINDOW (.vf-frame): same aspect, size = photo window * zoom / target zoom,
// equal to it at the target zoom, inside it below, bigger (brackets + zoom-out icon) above. Three viewports, two spots.
const DESKTOP_1024 = { viewport: { width: 1024, height: 640, deviceScaleFactor: 1 } };
for (const [name, dev, port] of [['desktop1280', DESKTOP, 8977], ['desktop1024', DESKTOP_1024, 8978], ['mobile390', IPHONE, 8979]]) {
  await withMobileGame(port, dev, async ({ page }) => {
    // the focus spots only on desktop 1280x800 and mobile 390x844 (their view centre glides with the zoom: only the size and the target equality are exact)
    for (const spot of ['ps_p04', 'ps_nt3', ...(name === 'desktop1024' ? [] : FOCUS_SPOTS)]) {
      const hasFocus = FOCUS_SPOTS.includes(spot);
      await page.evaluate(OPEN, spot);
      await ready(page);
      const tz = (await page.evaluate(ST)).guide.targetZoom;
      const tp = JSON.parse(read('src/ui/viewfinder/spots.json')).spots[spot].target ?? [0, 0];
      if (spot === 'ps_p04') {
        const VFJ = JSON.parse(read('src/ui/viewfinder/spots.json'));
        t.ok(`${name} ps_p04: has its own target pan inside the look range (margin kept)`, Array.isArray(tp) && Math.abs(tp[0]) <= 1.8 && Math.abs(tp[1]) <= VFJ.range.pitch - 0.3 && (tp[0] !== 0 || tp[1] !== 0), JSON.stringify(tp));
        await page.evaluate(VFAPI, [tz, tp]);
        await sleep(150);
        const sa = await page.evaluate(ST);
        t.ok(`${name} ps_p04: aligned at the target pan, blur 0 at the target zoom`, sa.aligned === true && sa.guide.blur === 0, JSON.stringify([sa.aligned, sa.guide.blur]));
        await page.evaluate(VFAPI, [tz, [0, 0]]);
        await sleep(150);
        t.ok(`${name} ps_p04: not aligned at pan [0,0]`, (await page.evaluate(ST)).aligned === false);
      }
      for (const z of [1, tz, 2.5]) {
        await page.evaluate(VFAPI, [z, tp]);
        await sleep(150);
        const g = await page.evaluate(geom);
        const s = await page.evaluate(ST);
        const tag = `${name} ${spot} z=${z}`;
        const asp = g.rect.w / g.rect.h / (g.pw.w / g.pw.h);
        t.ok(`${tag}: dashed aspect = photo window aspect (2%)`, near(asp, 1, 0.02), String(asp));
        t.ok(`${tag}: dashed size / photo window = zoom / target zoom (1%)`, near(g.rect.w / g.pw.w, z / tz, 0.01) && near(g.rect.h / g.pw.h, z / tz, 0.01), JSON.stringify([g.rect, g.pw, tz]));
        t.ok(`${tag}: state guide rect = drawn rect`, s.guide.frame && near(s.guide.x, g.rect.x, 0.2) && near(s.guide.y, g.rect.y, 0.2) && near(s.guide.w, g.rect.w, 0.2) && near(s.guide.h, g.rect.h, 0.2), JSON.stringify(s.guide));
        if (z === tz) {
          t.ok(`${tag}: at target zoom the dashed frame equals the photo window (1.5px)`, near(g.rect.x, g.pw.x) && near(g.rect.y, g.pw.y) && near(g.rect.w, g.pw.w) && near(g.rect.h, g.pw.h), JSON.stringify([g.rect, g.pw]));
          t.ok(`${tag}: no zoom-out icon at target zoom`, g.hint === 'hidden', String(g.hint));
        } else if (hasFocus) {
          // the view centre glides while zooming (by design): the frame is not forced inside / around the photo window here
        } else if (z < tz) {
          t.ok(`${tag}: below target zoom the dashed frame is inside the photo window, no icon`, g.rect.x >= g.pw.x && g.rect.y >= g.pw.y && g.rect.x + g.rect.w <= g.pw.x + g.pw.w + 0.5 && g.rect.y + g.rect.h <= g.pw.y + g.pw.h + 0.5 && g.rect.w < g.pw.w && g.hint === 'hidden', JSON.stringify([g.rect, g.pw]));
        } else {
          t.ok(`${tag}: above target zoom the dashed frame is bigger than the photo window, brackets inside the window, icon visible`, g.rect.w > g.pw.w && g.rect.h > g.pw.h && g.bracket.moves === 4 && inWin(g.bracket, g.win) && g.hint === 'visible' && s.guide.enclosed === true, JSON.stringify([g.rect, g.pw, g.bracket, g.hint]));
        }
      }
      await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    }
  });
}

// r6-vf4c: the focus never lets ANY layer's edge (far, mid or near, each shifted by its parallax at the current pan) into
// the window, at any zoom and at the pan extremes, and the view centre glides continuously with the zoom.
await withMobileGame(8980, DESKTOP, async ({ page }) => {
  const VFJ = JSON.parse(read('src/ui/viewfinder/spots.json'));
  const framed = Object.entries(VFJ.spots).filter(([id, d]) => d.kind !== 'single' && !/^ps_u[123]$/.test(id)).map(([id]) => id);
  const W = VFJ.layer.w, H = VFJ.layer.h, S = VFJ.scale;
  const bad = [];
  let gaps = 0;
  for (const id of framed) {
    await page.evaluate(OPEN, id);
    await ready(page);
    let prev = null;
    const startPan = (await page.evaluate(ST)).start;
    for (const z of [1, 1.1, 1.25, 1.5, 1.8, 2.2, 2.6, 3]) {
      // the start pan (unchanged) and the four pan extremes of the look range: no layer (far, mid, near) may show an edge
      for (const pan of [startPan, [-VFJ.range.yaw, -VFJ.range.pitch], [VFJ.range.yaw, -VFJ.range.pitch], [-VFJ.range.yaw, VFJ.range.pitch], [VFJ.range.yaw, VFJ.range.pitch]]) {
        await page.evaluate(VFAPI, [z, pan]);
        const s = await page.evaluate(ST);
        // visible half size in layer px (the painted window shows winW / s / z wide, winH / s / z tall)
        const hw = s.win.w / s.scale / s.zoom / 2;
        const hh = s.win.h / s.scale / s.zoom / 2;
        const x0 = s.view.cx - hw, x1 = s.view.cx + hw, y0 = s.view.cy - hh, y1 = s.view.cy + hh;
        const fx0 = (W / 2) * (1 - S), fx1 = (W / 2) * (1 + S), fy0 = (H / 2) * (1 - S), fy1 = (H / 2) * (1 + S);
        for (const layer of ['far', 'mid', 'near']) {
          const k = VFJ.parallax[layer] ?? 0;
          const sx = -s.offset[0] * k * W, sy = -s.offset[1] * k * H * VFJ.yFactor;
          if (x0 < fx0 + sx - 0.5 || x1 > fx1 + sx + 0.5 || y0 < fy0 + sy - 0.5 || y1 > fy1 + sy + 0.5) bad.push(`${id}@${z}/${pan === startPan ? 'start' : pan.join(',')}/${layer}:${[x0, x1, y0, y1].map(Math.round)}`);
        }
        if (pan === startPan) {
          if (prev && Math.hypot(s.view.cx - prev[0], s.view.cy - prev[1]) > 330) gaps++;
          prev = [s.view.cx, s.view.cy];
        }
        if (!VFJ.spots[id].focus && (Math.abs(s.view.cx - W * VFJ.frame.cx) > 0.01 || Math.abs(s.view.cy - H * VFJ.frame.cy) > 0.01)) bad.push(`${id}: no focus but centre moved`);
      }
    }
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  }
  // every framed spot opens at its own hand-set start pan + zoom, and that view is not aligned
  const badStart = [];
  for (const id of framed) {
    await page.evaluate(OPEN, id);
    await ready(page);
    const s = await page.evaluate(ST);
    const d = VFJ.spots[id];
    if (!(s.start[0] === d.start[0] && s.start[1] === d.start[1] && s.startZoom === d.startZoom && s.zoom === d.startZoom && Math.abs(s.offset[0] - d.start[0]) < 0.01 && Math.abs(s.offset[1] - d.start[1]) < 0.01 && s.aligned === false)) badStart.push(`${id}:${JSON.stringify([s.start, s.startZoom, s.zoom, s.offset, s.aligned])}`);
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
  }
  t.ok(`every framed spot (${framed.length}) opens at its own start pan + zoom, exactly as set, and is not aligned`, badStart.length === 0, badStart.slice(0, 3).join(' | '));
  t.ok(`no layer edge ever shows: ${framed.length} spots x 8 zooms x 5 pans keep the whole window inside the far, mid and near layers; spots without focus stay on the frame centre`, framed.length >= 30 && bad.length === 0, bad.slice(0, 6).join(' | '));
  t.ok('the view centre moves smoothly across the zoom steps (no jumps)', gaps === 0, String(gaps));
});

// reduced motion: nothing animates (the app's global reduced-motion rule makes every transition ~0)
await withMobileGame(8976, DESKTOP, async ({ page }) => {
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluate(OPEN, 'ps_p01');
  await sleep(400);
  const tiny = (d) => d.split(',').every((x) => parseFloat(x) <= 0.001);
  const m = await page.evaluate(() => {
    const c = getComputedStyle(document.querySelector('.vf-tf'));
    const f = getComputedStyle(document.querySelector('.vf-frame'));
    const v = getComputedStyle(document.querySelector('.vf-canvas'));
    return { tf: c.transitionDuration, frame: f.transitionDuration, canvas: v.transitionDuration, anim: c.animationName };
  });
  t.ok('reduced motion: the guide has no transition or animation, frame and canvas transitions off', tiny(m.tf) && m.anim === 'none' && tiny(m.frame) && tiny(m.canvas), JSON.stringify(m));
  const r = await page.evaluate(() => {
    const b = document.querySelector('.vf-window').getBoundingClientRect();
    return { l: b.left, t: b.top, w: b.width, h: b.height };
  });
  await page.mouse.move(r.l + r.w * 0.9, r.t + r.h / 2);
  await sleep(150);
  t.ok('reduced motion: the cursor still steers the view (no easing)', (await page.evaluate(ST)).offset[0] > 1.4);
  await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
});

t.done();
