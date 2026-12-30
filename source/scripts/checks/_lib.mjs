// Shared bits for the S0 regression baseline checks (scripts/checks/*.mjs).
//
// Each check boots dist/ in headless Chrome with ?debug, drives window.__TAO_RPG__, and prints a JSON snapshot.
// The snapshot is compared with scripts/checks/baseline/<name>.json:
//   - no baseline yet, or UPDATE_BASELINE=1  → the snapshot is written as the new baseline (exit 0)
//   - baseline differs                       → "CHANGED" is printed with a key-by-key diff (exit 0, so known bugs never fail)
//                                              set STRICT=1 to make a difference exit 1 (use it after a fix to prove the change)
//   - the harness itself fails (no page, exception) → exit 1
// Run `npm run build` first (the checks serve dist/). Usage: node scripts/checks/<check>.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, launchBrowser, debugUrl } from '../lib/harness.mjs';
import { controlledTime } from '../lib/controlled-time.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = process.env.DIST_DIR ? path.resolve(process.env.DIST_DIR) : path.resolve(HERE, '../../dist');

/** boot a fresh game (new save, yayo / male / boat) and hand `fn(page, ev)` a ready page */
export async function withGame(name, port, fn, opts = {}) {
  const srv = await startStaticServer({ root: DIST, port: Number(process.env.PORT || port) });
  let browser = null;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    const clock = opts.controlled ? await controlledTime(page) : null;
    // Seed Math.random before any game JS runs (debug / checks only; players are unaffected).
    // NPC_SEED=<n> picks another deterministic sequence; NPC_SEED=none leaves the real Math.random alone (unseeded run)
    const SEED = process.env.NPC_SEED === 'none' ? null : Number(process.env.NPC_SEED ?? 123456789);
    await page.evaluateOnNewDocument((seed) => {
      if (seed === null) return;
      let s = seed;
      Math.random = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }, SEED);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await page.goto(debugUrl(srv.base, opts.query ?? ''), { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
    const ev = (f, a) => page.evaluate(f, a);
    // Stop the real-time loop so it cannot consume Math.random or walk NPCs while the check runs.
    await ev(() => { window.__TAO_RPG__.pauseSim?.(true); });
    if (opts.pre) await opts.pre(page, ev);
    await ev(() => {
      const g = window.__TAO_RPG__;
      g.clearSave?.();
      g.selectOrigin?.('yayo', 'm', 'boat');
    });
    await page.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 60000, polling: 250 });
    // leave the opening dialogue and any arrival / card
    await ev(() => {
      const g = window.__TAO_RPG__;
      g.skipArrival?.();
      for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
        g.closeAll();
        if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
      }
    });
    // Snap NPCs back to their period posts so a variable number of real-time frames cannot walk them around.
    // Positions then depend only on the seeded Math.random used by applySchedule (jitter / route picks).
    await ev((seed) => {
      // Reseed here so a variable number of Math.random calls during boot cannot shift NPC jitter.
      if (seed !== null) {
      let s = seed;
      Math.random = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      }
      const g = window.__TAO_RPG__;
      const c = g.clock();
      g.npcSys.applySchedule(c.period, c.season, true);
      g.closeAll();
    }, SEED);
    if (clock) await clock.start();
    const snapshot = await fn(page, ev, clock);
    if (errors.length) snapshot._pageErrors = errors.slice(0, 5);
    return finish(name, snapshot);
  } catch (e) {
    console.error(`FAIL ${name}: harness error`, e);
    process.exitCode = 1;
  } finally {
    // map 1.5: a browser or server that does not shut down must not keep node alive (it stalled the whole checks chain)
    if (browser) await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
    srv.server.closeAllConnections?.();
    await Promise.race([srv.close(), new Promise((r) => setTimeout(r, 5000))]);
    setTimeout(() => process.exit(process.exitCode ?? 0), 3000).unref();
  }
}

function flat(o, p = '', out = {}) {
  if (o && typeof o === 'object') for (const k of Object.keys(o)) flat(o[k], p ? `${p}.${k}` : k, out);
  else out[p] = o;
  return out;
}

function finish(name, snapshot) {
  const dir = path.join(HERE, 'baseline');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  const text = JSON.stringify(snapshot, null, 2) + '\n';
  console.log(text);
  if (!fs.existsSync(file) || process.env.UPDATE_BASELINE === '1' || process.argv.includes('--update')) {
    fs.writeFileSync(file, text);
    console.log(`BASELINE WRITTEN ${name}  (${path.relative(process.cwd(), file)})`);
    return;
  }
  const a = flat(JSON.parse(fs.readFileSync(file, 'utf8')));
  const b = flat(JSON.parse(text));
  const diffs = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
  if (!diffs.length) {
    console.log(`SAME ${name}: matches the baseline`);
    return;
  }
  console.log(`CHANGED ${name}: ${diffs.length} value(s) differ from the baseline`);
  for (const k of diffs.slice(0, 40)) console.log(`  ${k}: ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`);
  if (process.env.STRICT === '1') process.exitCode = 1;
}

export const round = (n, d = 2) => (typeof n === 'number' ? Math.round(n * 10 ** d) / 10 ** d : n);

/** r3d: reload the same page in another interface language (ui = zh | en | zhen) and boot a fresh game again, like withGame does */
export async function reloadInLang(page, ui) {
  const u = new URL(page.url());
  u.searchParams.set('ui', ui);
  u.searchParams.set('debug', '');
  await page.goto(u.toString(), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
  const ev = (f, a) => page.evaluate(f, a);
  await ev(() => { const g = window.__TAO_RPG__; g.pauseSim?.(true); g.clearSave?.(); g.selectOrigin?.('yayo', 'm', 'boat'); });
  await page.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 60000, polling: 250 });
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.skipArrival?.();
    for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
      g.closeAll();
      if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
    }
    g.closeAll();
  });
}
