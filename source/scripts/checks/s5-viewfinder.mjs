// S5 viewfinder check (6.1-6.4). Run `npm run build` first, then `node scripts/checks/s5-viewfinder.mjs`.
// Part 1 (static, data files): every spot in src/ui/viewfinder/spots.json has its layer files; far/mid/near sizes
// agree; night pairs resolve; parallax at the maximum shift never reveals an edge (scale >= 1.06 and zoom margin >=
// shift); every photo spot has art or falls back to the one-tap snap.
// Part 2 (headless browser): open shuangshi (day + night) and ps_u1, align -> gold corners + second cue, 3D paused,
// Esc closes, a snap stores crop params (no dataURL in the save), the album re-crops the polaroid, quick-snap setting.
// A live dive (U1 at hen_rock_bay) also opens the viewfinder, saves crop params, and the album re-crops that polaroid.
// Hard failures set exit code 1; the browser snapshot is compared with scripts/checks/baseline/s5-viewfinder.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withGame } from './_lib.mjs';

if (process.argv.includes('--update')) process.env.UPDATE_BASELINE = '1';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const J = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const fails = [];
const must = (ok, msg) => {
  if (!ok) fails.push(msg);
  return !!ok;
};

// ---------------------------------------------------------------- part 1: static
const VF = J('src/ui/viewfinder/spots.json');
const spotDefs = [...J('content/photoSpots/legacy.json').photoSpots, ...J('content/photoSpots/new.json').photoSpots];
const publicDir = path.join(ROOT, 'public');

/** width x height of a webp file from its header (VP8 / VP8L / VP8X) */
function webpSize(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const fmt = b.toString('ascii', 12, 16);
  if (fmt === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (fmt === 'VP8L') {
    const v = b.readUInt32LE(21);
    return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
  }
  if (fmt === 'VP8X') return [(b.readUIntLE(24, 3) + 1), (b.readUIntLE(27, 3) + 1)];
  return null;
}

const stat = { spots: 0, files: 0, sizes: new Set(), night: [], noNear: [], single: [], noArt: [] };
const LAYERS = ['far', 'mid', 'near', 'single'];
for (const [id, d] of Object.entries(VF.spots)) {
  stat.spots++;
  must(d.kind === 'parallax' || d.kind === 'single', `${id}: kind`);
  must(d.defaultMode === 'day' || d.defaultMode === 'night', `${id}: defaultMode`);
  must(!!d[d.defaultMode], `${id}: has no ${d.defaultMode} plan (its default mode)`);
  if (d.kind === 'single') stat.single.push(id);
  for (const mode of ['day', 'night']) {
    const p = d[mode];
    if (!p) continue;
    const have = LAYERS.filter((l) => p[l]);
    must(have.length > 0, `${id}/${mode}: no layers`);
    if (d.kind === 'single') must(have.length === 1 && have[0] === 'single', `${id}/${mode}: single spot must only have a single layer`);
    else {
      must(!!p.far, `${id}/${mode}: far layer is required (it is the backdrop)`);
      if (!p.near) stat.noNear.push(`${id}/${mode}`);
    }
    if (p.tint) {
      must(p.tint.length === 3 && p.tint.every((v) => v > 0 && v <= 1), `${id}/${mode}: bad tint`);
      stat.night.push(`${id}/${mode}`);
    }
    const sizes = [];
    for (const l of have) {
      const f = path.join(publicDir, VF.base, p[l]);
      if (!must(fs.existsSync(f), `${id}/${mode}/${l}: missing file ${p[l]}`)) continue;
      stat.files++;
      const sz = webpSize(f);
      if (!must(sz, `${id}/${mode}/${l}: not a webp`)) continue;
      sizes.push(sz);
      stat.sizes.add(`${sz[0]}x${sz[1]}`);
      must(sz[0] === VF.layer.w && sz[1] === VF.layer.h, `${id}/${mode}/${l}: ${sz[0]}x${sz[1]} is not ${VF.layer.w}x${VF.layer.h}`);
    }
    must(sizes.every((s) => s[0] === sizes[0][0] && s[1] === sizes[0][1]), `${id}/${mode}: layer sizes differ`);
  }
}
// night pairs (spot <- day set whose mid/near it borrows): files resolve and the borrowed layers exist in the day set
for (const [night, day] of [['ps_p09', 'shuangshi'], ['ps_p28', 'ps_p23'], ['ps_p29', 'ps_p13']]) {
  const n = VF.spots[night]?.night;
  const dd = VF.spots[day]?.day;
  must(!!n && !!dd, `night pair ${night} <- ${day}: missing plan`);
  if (!n || !dd) continue;
  must(n.far?.startsWith(`${night}/`), `${night}: night far should be its own`);
  for (const l of ['mid', 'near']) must(n[l] === dd[l], `${night}: night ${l} should be the day ${l} of ${day}`);
  must(!!n.tint, `${night}: night pair needs a tint`);
}
must(!!VF.spots.shuangshi?.night, 'shuangshi needs a night plan');
// parallax at the maximum shift never reveals an edge
const S = VF.scale;
const edge = {};
for (const l of LAYERS) {
  const k = VF.parallax[l] ?? 0;
  const shiftX = k * VF.layer.w * VF.range.yaw; // at the look-range limit (r6-vf: range is wider than +-1)
  const shiftY = k * VF.layer.h * VF.yFactor * VF.range.pitch;
  const marginX = ((S - 1) / 2) * VF.layer.w;
  const marginY = ((S - 1) / 2) * VF.layer.h;
  edge[l] = { shiftPctX: +(k * 100).toFixed(2), okX: marginX >= shiftX - 1e-6, okY: marginY >= shiftY - 1e-6 };
  must(marginX >= shiftX - 1e-6 && marginY >= shiftY - 1e-6,  `${l}: shift ${shiftX.toFixed(1)}x${shiftY.toFixed(1)}px exceeds the zoom margin ${marginX.toFixed(1)}x${marginY.toFixed(1)}px`);
  if (k > 0) must(S >= 1.06, `scale ${S} < 1.06 for the moving layer ${l}`);
  must(k * 100 * VF.range.yaw <= 3 * (S - 1) / 0.06 + 1e-9, `${l}: shift ${k * 100 * VF.range.yaw}% at the range limit is more than the painter's 3% per side at 1.06 scaled up`);
}
// the frame fits inside the layer (its crop never leaves the painting), also at the biggest shift of a layer
const fw = VF.frame.w * VF.layer.w;
const fh = fw / VF.frame.aspect;
must(fh <= VF.layer.h && fw <= VF.layer.w, 'frame is bigger than the layer');
must(VF.tolerance < VF.tolerRelease, 'tolerance should be tighter than the release radius');
// every photo spot has art or falls back to the one-tap snap
for (const p of spotDefs) {
  if (!VF.spots[p.id]) stat.noArt.push(p.id);
}
// no world positions in the data file
must(!/"(x|z|lat|lng)"\s*:/.test(fs.readFileSync(path.join(ROOT, 'src/ui/viewfinder/spots.json'), 'utf8')), 'spots.json must not hold world coordinates');
// the data file only names spots that are photo spots or known extras
const photoIds = new Set(spotDefs.map((p) => p.id));
const extras = Object.keys(VF.spots).filter((id) => !photoIds.has(id));
must(extras.every((id) => id === 'shuangshi'), `unknown art ids in the data: ${extras.join(', ')}`);
// source: no world file touched by the viewfinder, no dataURL written by it
for (const f of ['src/ui/viewfinder/data.ts', 'src/ui/viewfinder/render.ts', 'src/ui/viewfinder/overlay.ts', 'src/systems/viewfinder.ts']) {
  const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
  must(!/from ['"][./]*world\//.test(t), `${f} imports from src/world`);
  must(!/toDataURL|toBlob/.test(t), `${f} writes pixels (dataURL / blob)`);
}

// ---------------------------------------------------------------- part 2: browser
let browserDone = false;
const out = await withGame('s5-viewfinder', 4205, async (page, ev) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const r = {};
  void ev;
  const V = (fn, ...a) => page.evaluate(fn, ...a);
  /** the machine may be busy (software WebGL, other jobs): poll instead of fixed sleeps */
  const until = (fn, ...a) => page.waitForFunction(fn, { timeout: 15000, polling: 100 }, ...a).then(() => true, () => false);

  // ---- fallback / setting
  r.wanted = await V(() => {
    const v = window.__TAO_RPG__.viewfinder;
    localStorage.removeItem('tao-snap-mode');
    const a = { artSpot: v.wanted('ps_p01'), noArtSpot: v.wanted('ps_not_a_spot'), defaultMode: v.mode() };
    localStorage.setItem('tao-snap-mode', 'quick');
    a.quickSetting = v.wanted('ps_p01');
    a.quickMode = v.mode();
    localStorage.removeItem('tao-snap-mode');
    return a;
  });
  must(r.wanted.artSpot && !r.wanted.noArtSpot && r.wanted.defaultMode === 'viewfinder' && !r.wanted.quickSetting, 'snap-mode setting / art-less fallback');

  // ---- shuangshi, day: start offset is not aligned; aligned at the target; corners gold + second cue; 3D paused
  // withGame pauses the sim loop (it also stops rendering); the pause/resume of the 3D view only means something with the loop running
  await V(() => window.__TAO_RPG__.pauseSim?.(false));
  const f0 = await V(() => window.__TAO_RPG__.renderInfo().frame);
  const opened = await V(() => window.__TAO_RPG__.viewfinder.open('shuangshi', 'day'));
  must(opened, 'shuangshi day did not open');
  await sleep(500);
  const day = await V(() => {
    const g = window.__TAO_RPG__;
    const s = g.viewfinder.state();
    const corner = () => {
      const c = document.querySelector('#viewfinder .vf-c-tl');
      const cs = getComputedStyle(c);
      return { w: parseFloat(cs.width), color: cs.borderTopColor, aligned: document.querySelector('#viewfinder .vf-frame').classList.contains('is-aligned') };
    };
    const before = corner();
    const startAligned = s.aligned;
    g.viewfinder.setZoom(s.guide.targetZoom); // r6-vf4c: aligned needs the target pan AND the target zoom
    g.viewfinder.setOffset([0, 0]);
    return { s0: s, before, startAligned, modals: g.openModals(), isOpen: g.viewfinder.isOpen() };
  });
  await until(() => /232,\s*193,\s*90/.test(getComputedStyle(document.querySelector('#viewfinder .vf-c-tl')).borderTopColor));
  const dayAligned = await V(() => {
    const g = window.__TAO_RPG__;
    const c = document.querySelector('#viewfinder .vf-c-tl');
    const cs = getComputedStyle(c);
    const badge = getComputedStyle(document.querySelector('#viewfinder .vf-badge'));
    return {
      s: g.viewfinder.state(),
      corner: { w: parseFloat(cs.width), color: cs.borderTopColor, aligned: document.querySelector('#viewfinder .vf-frame').classList.contains('is-aligned') },
      badgeOpacity: parseFloat(badge.opacity),
      status: document.querySelector('#viewfinder .vf-status').textContent,
    };
  });
  const f1 = await V(() => window.__TAO_RPG__.renderInfo().frame);
  await sleep(700);
  const f2 = await V(() => window.__TAO_RPG__.renderInfo().frame);
  r.day = {
    opened,
    layers: day.s0.layers,
    missing: day.s0.missing,
    kind: day.s0.kind,
    mode: day.s0.mode,
    startMisaligned: !day.startAligned,
    cornersBeforeWhiteShort: day.before.w < 30 && !day.before.aligned,
    alignedAtTarget: dayAligned.s.aligned,
    cornersGold: /232,\s*193,\s*90/.test(dayAligned.corner.color),
    secondCueShape: dayAligned.corner.w > day.before.w && dayAligned.corner.aligned && dayAligned.badgeOpacity > 0.5,
    modalListed: day.modals.includes('viewfinder'),
    frameWithinWindow: dayAligned.s.frame.x >= 0 && dayAligned.s.frame.x + dayAligned.s.frame.w <= dayAligned.s.win.w + 0.5 && dayAligned.s.frame.y >= 0 && dayAligned.s.frame.y + dayAligned.s.frame.h <= dayAligned.s.win.h + 0.5,
    threeDPaused: f1 === f2,
    threeDResumedFramesBefore: f1 >= f0,
  };
  must(r.day.layers.join() === 'far,mid,near' && !r.day.missing.length && r.day.startMisaligned && r.day.alignedAtTarget && r.day.cornersGold && r.day.secondCueShape && r.day.threeDPaused && r.day.frameWithinWindow, 'shuangshi day viewfinder behaviour');

  // ---- Esc closes, 3D comes back
  await V(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await until(() => !window.__TAO_RPG__.viewfinder.isOpen());
  const g1 = await V(() => window.__TAO_RPG__.renderInfo().frame);
  const resumed = await until((g) => window.__TAO_RPG__.renderInfo().frame > g + 1, g1);
  r.escape = { closed: !(await V(() => window.__TAO_RPG__.viewfinder.isOpen())) && !(await V(() => !!document.getElementById('viewfinder'))), renderResumed: resumed };
  must(r.escape.closed && r.escape.renderResumed, 'Esc did not close the viewfinder / 3D did not resume');
  await V(() => window.__TAO_RPG__.pauseSim?.(true));

  // ---- keys move the layers; drag too
  await V(() => window.__TAO_RPG__.viewfinder.open('ps_p01'));
  await sleep(500);
  const o0 = await V(() => window.__TAO_RPG__.viewfinder.state().offset);
  await V(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  const moved = await until((x) => window.__TAO_RPG__.viewfinder.state().offset[0] < x - 0.05, o0[0]);
  await V(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true })));
  r.keys = { arrowLeftMoved: moved };
  must(r.keys.arrowLeftMoved, 'arrow key did not move the layers');
  await V(() => window.__TAO_RPG__.viewfinder.close());

  // ---- night: shuangshi night + ps_p09 (night pair), ps_p08 has no near
  const nights = {};
  for (const [id, mode] of [['shuangshi', 'night'], ['ps_p09', undefined], ['ps_p28', undefined], ['ps_p29', undefined], ['ps_p08', 'day']]) {
    const ok = await V((i, m) => window.__TAO_RPG__.viewfinder.open(i, m), id, mode);
    await sleep(400);
    const s = await V(() => window.__TAO_RPG__.viewfinder.state());
    nights[`${id}${mode ? `:${mode}` : ''}`] = { ok, mode: s?.mode, layers: s?.layers, missing: s?.missing };
    await V(() => window.__TAO_RPG__.viewfinder.close());
  }
  r.nights = nights;
  must(nights['shuangshi:night'].mode === 'night' && nights['shuangshi:night'].layers.join() === 'far,mid,near', 'shuangshi night');
  for (const id of ['ps_p09', 'ps_p28', 'ps_p29']) must(nights[id].mode === 'night' && nights[id].layers.join() === 'far,mid,near', `${id} night pair did not load far+mid+near`);
  must(nights['ps_p08:day'].layers.join() === 'far,mid', 'ps_p08 (no near) should load far+mid');

  // ---- underwater single layer + bubbles
  await V(() => window.__TAO_RPG__.viewfinder.open('ps_u1'));
  await sleep(500);
  r.underwater = await V(() => {
    const s = window.__TAO_RPG__.viewfinder.state();
    return { kind: s.kind, layers: s.layers, bubbles: s.bubbles, aligned: s.aligned, cornerShapeStill: !document.querySelector('#viewfinder .vf-frame').classList.contains('is-aligned') };
  });
  await V(() => window.__TAO_RPG__.viewfinder.close());
  must(r.underwater.kind === 'single' && r.underwater.layers.join() === 'single' && r.underwater.bubbles > 0, 'ps_u1 single layer + bubbles');

  // ---- a debug snap: crop params stored, save holds no dataURL, album + polaroid
  await V(() => {
    window.__TAO_RPG__.viewfinder.open('shuangshi', 'night');
  });
  await sleep(700);
  // r6-vf4c: spots open at their own start zoom; this snap is about the crop params at the widest view
  await V(() => window.__TAO_RPG__.viewfinder.setZoom(1));
  await V(() => window.__TAO_RPG__.viewfinder.setOffset([0.25, -0.1]));
  await V(() => window.__TAO_RPG__.viewfinder.shutter());
  await sleep(600);
  const snap = await V(() => {
    const g = window.__TAO_RPG__;
    g.saveNow();
    const raw = JSON.stringify(g.readSave());
    return { shots: g.viewfinder.shots(), isOpen: g.viewfinder.isOpen(), saveHasShots: raw.includes('"shots"'), saveHasDataUrl: /data:image|base64/.test(raw), saveBytes: raw.length };
  });
  r.snap = { shotShuangshi: snap.shots.shuangshi, closedAfterShutter: !snap.isOpen, saveHasShots: snap.saveHasShots, saveHasDataUrl: snap.saveHasDataUrl, saveSmall: snap.saveBytes < 200000 };
  must(JSON.stringify(snap.shots.shuangshi) === '{"o":[0.25,-0.1],"m":"night"}' && !snap.isOpen && snap.saveHasShots && !snap.saveHasDataUrl, 'snap should store crop params only');

  // ---- the real photo-quest flow: P01 at Hongtou Rock through the viewfinder; P02 with the quick-snap setting
  const flow = await V(async () => {
    const g = window.__TAO_RPG__;
    const out = {};
    g.setWorld({ period: 'day' });
    g.gatherParty?.();
    g.startQuest('P01');
    g.goto('hongtou_rock');
    await new Promise((r) => setTimeout(r, 400));
    const used = g.useSpot();
    await new Promise((r) => setTimeout(r, 700));
    out.p01SpotUsed = used;
    out.p01Open = g.viewfinder.isOpen();
    out.p01State = g.viewfinder.state();
    out.p01AlbumBefore = g.album().includes('ps_p01');
    g.viewfinder.setZoom(1); // r6-vf4c: the spot opens at its own start zoom; the baseline shot is the widest view
    g.viewfinder.setOffset([0, 0]);
    g.viewfinder.shutter();
    await new Promise((r) => setTimeout(r, 700));
    out.p01AlbumAfter = g.album().includes('ps_p01');
    out.p01Shot = g.viewfinder.shots().ps_p01 ?? null;
    out.p01Closed = !g.viewfinder.isOpen();
    return out;
  });
  r.flow = {
    spotUsed: flow.p01SpotUsed,
    opened: flow.p01Open,
    albumBefore: flow.p01AlbumBefore,
    albumAfter: flow.p01AlbumAfter,
    shot: flow.p01Shot,
    closed: flow.p01Closed,
    mode: flow.p01State?.mode,
  };
  must(flow.p01Open && !flow.p01AlbumBefore && flow.p01AlbumAfter && flow.p01Shot && flow.p01Closed, 'photo quest P01 via viewfinder: album should fill only after the shutter');
  // (the first photo quest, after P01, whose place the debug goto can reach)
  const cands = spotDefs.filter((p) => p.quest && p.quest !== 'P01' && p.place && p.time !== 'night' && !p.id.startsWith('ps_u'));
  const quick = await V(async (cands) => {
    const g = window.__TAO_RPG__;
    const out = {};
    localStorage.setItem('tao-snap-mode', 'quick');
    g.closeAll();
    for (const c of cands) {
      g.startQuest(c.quest);
      if (!g.goto(c.place)) continue;
      await new Promise((r) => setTimeout(r, 400));
      out.spot = c.id;
      out.used = g.useSpot();
      if (!out.used) continue;
      await new Promise((r) => setTimeout(r, 500));
      out.open = g.viewfinder.isOpen();
      out.album = g.album().includes(c.id);
      out.shot = g.viewfinder.shots()[c.id] ?? null;
      if (out.album) break; // (a spot whose time / season window is shut just toasts: try the next)
    }
    localStorage.removeItem('tao-snap-mode');
    return out;
  }, cands.map((p) => ({ id: p.id, quest: p.quest, place: p.place })));
  r.quick = quick;
  must(quick.used && !quick.open && quick.album && !quick.shot, 'quick-snap setting should snap at once with no viewfinder');

  // ---- live dive photo: U1 at hen_rock_bay goes through the viewfinder (not the old image popup)
  const dive = await V(async () => {
    const g = window.__TAO_RPG__;
    const out = {};
    localStorage.removeItem('tao-snap-mode');
    g.closeAll();
    g.fitWhen('U1');
    g.gatherParty?.();
    g.giveItem?.('lifejacket', 1);
    g.startQuest('U1');
    out.went = g.goto('hen_rock_bay');
    await new Promise((r) => setTimeout(r, 400));
    out.used = g.useSpot();
    await new Promise((r) => setTimeout(r, 800));
    out.open = g.viewfinder.isOpen();
    out.kind = g.viewfinder.state()?.kind ?? null;
    out.layers = g.viewfinder.state()?.layers ?? null;
    out.popup = !!document.getElementById('dive-scene');
    out.albumBefore = g.album().includes('ps_u1');
    if (out.open) {
      g.viewfinder.setOffset([0, 0]);
      g.viewfinder.shutter();
      await new Promise((r) => setTimeout(r, 800));
    }
    out.albumAfter = g.album().includes('ps_u1');
    out.shot = g.viewfinder.shots().ps_u1 ?? null;
    out.closed = !g.viewfinder.isOpen();
    out.collect = (g.collect?.() ?? []).includes('uw:A');
    const raw = JSON.stringify(g.readSave());
    out.saveHasDataUrl = /data:image|base64/.test(raw);
    return out;
  });
  r.dive = {
    went: dive.went,
    used: dive.used,
    opened: dive.open,
    kind: dive.kind,
    layers: dive.layers,
    noOldPopup: !dive.popup,
    albumBefore: dive.albumBefore,
    albumAfter: dive.albumAfter,
    shot: dive.shot,
    closed: dive.closed,
    collectedUwA: dive.collect,
    saveHasDataUrl: dive.saveHasDataUrl,
  };
  must(dive.used && dive.open && dive.kind === 'single' && !dive.popup && !dive.albumBefore && dive.albumAfter && dive.shot && dive.closed && dive.collect && !dive.saveHasDataUrl, 'live dive U1 should open the viewfinder, skip the old popup, and save crop params only');

  // ---- album: the saved shots are rebuilt from crop params (canvas), lazily
  await V(() => {
    window.__TAO_RPG__.closeAll();
    window.__TAO_RPG__.openJournal();
  });
  await sleep(400);
  await V(() => document.querySelector('#journal-tabs [data-tab="album"]')?.click());
  await sleep(1200);
  await until(() => document.querySelector('#nb-list .nb-cell[data-spot="ps_p01"][data-vf="1"] canvas.nb-cell-img')?.dataset.drawn === '1');
  r.album = await V((quickSpot) => {
    const cell = document.querySelector('#nb-list .nb-cell[data-spot="ps_p01"][data-vf="1"]');
    const cv = cell?.querySelector('canvas.nb-cell-img');
    const quickCell = quickSpot ? document.querySelector(`#nb-list .nb-cell[data-spot="${quickSpot}"]`) : null;
    cell?.click();
    return { vfCell: !!cell, canvasDrawn: cv?.dataset.drawn ?? null, quickCellHasCanvas: !!quickCell?.querySelector('canvas') };
  }, r.quick.spot ?? '');
  await until(() => document.querySelector('#nb-detail canvas')?.dataset.drawn === '1');
  await sleep(700);
  r.album.detailCanvas = await V(() => document.querySelector('#nb-detail canvas')?.dataset.drawn ?? null);
  must(r.album.vfCell && r.album.canvasDrawn === '1' && !r.album.quickCellHasCanvas, 'album polaroid should be re-cropped from the saved params');
  await V(() => document.querySelector('.nb-chip[data-chip="marine"]')?.click());
  await sleep(800);
  await until(() => document.querySelector('#nb-list .nb-cell[data-spot="ps_u1"][data-vf="1"] canvas.nb-cell-img')?.dataset.drawn === '1');
  r.diveAlbum = await V(() => {
    const cell = document.querySelector('#nb-list .nb-cell[data-spot="ps_u1"][data-vf="1"]');
    const cv = cell?.querySelector('canvas.nb-cell-img');
    return { vfCell: !!cell, canvasDrawn: cv?.dataset.drawn ?? null };
  });
  must(r.diveAlbum.vfCell && r.diveAlbum.canvasDrawn === '1', 'album should re-crop the U1 dive polaroid from the saved params');
  await V(() => window.__TAO_RPG__.closeJournal());

  r.static = {
    spots: stat.spots,
    files: stat.files,
    sizes: [...stat.sizes],
    singleLayerSpots: stat.single.sort(),
    nightPlans: stat.night.sort(),
    noNear: stat.noNear.sort(),
    photoSpotsWithoutArt: stat.noArt,
    edge,
    failures: fails.length,
  };
  browserDone = true;
  return r;
});

if (!browserDone) {
  console.error('\nFAIL s5-viewfinder: the browser part did not finish');
  process.exitCode = 1;
} else if (fails.length) {
  console.error(`\nFAIL s5-viewfinder: ${fails.length} problem(s)`);
  for (const f of fails) console.error(`  - ${f}`);
  process.exitCode = 1;
} else console.log('\nOK s5-viewfinder: all checks passed');
void out;
