// S5 viewfinder screenshots. Run `npm run build` first (serves dist/). Usage: node scripts/capture-s5.mjs [outDir]
// Saves desktop (1280x800) and mobile (390x844, touch) shots of the viewfinder at shuangshi day, shuangshi night
// (ps_p09 night pair), ps_u1 underwater, plus the album (desktop spread, mobile grid with chips, polaroid detail).
// Default outDir: ~/agent-worktrees/s5-shots/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, launchBrowser, debugUrl } from './lib/harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || path.join(os.homedir(), 'agent-worktrees', 's5-shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEVICES = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1 },
  mobile: { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
};

async function boot(browser, base, vp) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.setViewport(vp);
  await page.goto(debugUrl(base), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
  await page.evaluate(() => {
    const g = window.__TAO_RPG__;
    g.clearSave?.();
    g.selectOrigin?.('yayo', 'm', 'boat');
  });
  await page.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 60000, polling: 250 });
  await sleep(1500);
  await page.evaluate(() => {
    const g = window.__TAO_RPG__;
    g.skipArrival?.();
    for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
      g.closeAll();
      if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
    }
  });
  await sleep(1500);
  return { page, errors };
}

const srv = await startStaticServer({ root: path.resolve(HERE, '../dist'), port: Number(process.env.PORT || 4199) });
let browser = null;
const report = [];
try {
  browser = await launchBrowser();
  for (const [dev, vp] of Object.entries(DEVICES)) {
    const { page, errors } = await boot(browser, srv.base, vp);
    const shot = async (name) => {
      const file = path.join(OUT, `${dev}-${name}.png`);
      await page.screenshot({ path: file });
      report.push(file);
    };
    const open = async (spot, mode) => {
      const ok = await page.evaluate((s, m) => window.__TAO_RPG__.viewfinder.open(s, m), spot, mode);
      if (!ok) throw new Error(`viewfinder did not open for ${spot}`);
      await sleep(600);
    };
    // misaligned (the player's start offset) then aligned (target offset), for the day shot
    await open('shuangshi', 'day');
    await shot('shuangshi-day-start');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
    await sleep(300);
    await shot('shuangshi-day');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    await sleep(200);

    await open('shuangshi', 'night');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
    await sleep(300);
    await shot('shuangshi-night');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    await sleep(200);

    await open('ps_p09');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
    await sleep(300);
    await shot('ps_p09');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    await sleep(200);

    await open('ps_u1');
    await sleep(1200);
    await shot('ps_u1');
    await page.evaluate(() => window.__TAO_RPG__.viewfinder.close());
    await sleep(200);

    // take two real shots (aligned), then show the album with the saved polaroid
    for (const sp of ['ps_p01', 'ps_p09']) {
      await open(sp);
      await page.evaluate(() => window.__TAO_RPG__.viewfinder.setOffset([0, 0]));
      await sleep(200);
      await page.evaluate(() => window.__TAO_RPG__.viewfinder.shutter());
      await sleep(700);
    }
    await page.evaluate(() => {
      window.__TAO_RPG__.openJournal();
    });
    await sleep(500);
    await page.evaluate(() => document.querySelector('#journal-tabs [data-tab="album"]')?.click());
    const drawn = (sel) => page.waitForFunction((s) => document.querySelector(s)?.dataset.drawn === '1', { timeout: 20000, polling: 100 }, sel).catch(() => null);
    await drawn('#nb-list canvas.nb-cell-img');
    await sleep(400);
    // mobile: the album grid with the group-chip strip, before opening a polaroid
    if (dev === 'mobile') await shot('album-grid');
    await page.evaluate(() => {
      const cell = document.querySelector('#nb-list .nb-cell[data-vf="1"][data-spot="ps_p01"]') ?? document.querySelector('#nb-list .nb-cell[data-vf="1"]');
      cell?.click();
    });
    await drawn('#nb-detail canvas');
    await sleep(600);
    await shot('album');
    // the album detail polaroid on its own
    const detail = await page.$('#nb-detail .tc-photo') ?? await page.$('#nb-detail');
    if (detail) {
      const file = path.join(OUT, `${dev}-album-polaroid.png`);
      try {
        await detail.screenshot({ path: file });
        report.push(file);
      } catch (err) {
        report.push(`polaroid shot failed (${dev}): ${err}`);
      }
    } else report.push(`polaroid shot missing (${dev}): no #nb-detail .tc-photo`);
    if (errors.length) report.push(`page errors (${dev}): ${errors.slice(0, 3).join(' | ')}`);
    await page.close();
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await srv.close();
}
console.log(report.join('\n'));
