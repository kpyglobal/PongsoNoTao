// Capture desktop + mobile screenshots verifying art-wire (story paper illustrations + poster-soft album silhouettes).
// Usage (from repo source/): node scripts/dev/art-wire-shots.mjs   (needs dist/ built)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startStaticServer, launchBrowser, debugUrl } from '../lib/harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '../../dist');
const OUT = path.join(os.homedir(), 'agent-worktrees/art-wire-shots');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = Number(process.env.PORT || 18899);
const srv = await startStaticServer({ root: DIST, port });
let browser = null;

async function waitImages(page, selector) {
  await page.evaluate(async (sel) => {
    const imgs = [...document.querySelectorAll(sel)];
    await Promise.all(imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, 5000);
      });
    }));
  }, selector);
}

try {
  browser = await launchBrowser();
  const viewports = [
    { tag: 'desktop', v: { width: 1280, height: 800, deviceScaleFactor: 1 } },
    { tag: 'mobile', v: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ];

  for (const vp of viewports) {
    const page = await browser.newPage();
    await page.setViewport(vp.v);
    page.on('pageerror', (e) => console.error(`[${vp.tag}] pageerror:`, String(e).slice(0, 200)));
    await page.goto(debugUrl(srv.base), { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });

    await page.evaluate(() => {
      const g = window.__TAO_RPG__;
      g.clearSave?.();
      g.selectOrigin?.('yayo', 'm', 'boat');
    });
    await page.waitForFunction(() => window.__TAO_RPG__?.state?.started, { timeout: 60000, polling: 250 });
    await sleep(1200);

    await page.evaluate(() => {
      const g = window.__TAO_RPG__;
      g.skipArrival?.();
      for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
        g.closeAll();
        if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
      }
    });
    await sleep(800);

    // 1) Story paper open on story:island-rules with both real painted WebP illustrations visible
    await page.evaluate(() => {
      const g = window.__TAO_RPG__;
      g.stories.open('story:island-rules');
      window.__TAO_UI__.revealStoryAll?.();
    });
    await waitImages(page, '#story-paper-backdrop img');
    await sleep(300);
    // Scroll slightly on mobile/desktop if needed so the first real illustration is prominently in view
    await page.evaluate(() => {
      const vpEl = document.getElementById('sp-viewport');
      const firstIllus = document.querySelector('#sp-flow .sp-illus-slot');
      if (vpEl && firstIllus) {
        const top = Math.max(0, firstIllus.offsetTop - 90);
        vpEl.scrollTop = Math.min(top, vpEl.scrollHeight - vpEl.clientHeight);
      }
    });
    await sleep(250);
    const storyPath = path.join(OUT, `${vp.tag}-story-paper.png`);
    await page.screenshot({ path: storyPath });
    console.log('captured', storyPath);

    // 2) Notebook album tab with unshot spots showing poster-soft silhouettes
    await page.evaluate(() => {
      window.__TAO_UI__.closeStory?.();
      window.__TAO_RPG__.openJournal();
      document.querySelector('#journal-tabs [data-tab="album"]')?.click();
    });
    await sleep(500);
    await waitImages(page, '#journal .nb-cell-img, #journal .alb-sil-img');
    await sleep(300);
    const albumPath = path.join(OUT, `${vp.tag}-album-silhouettes.png`);
    await page.screenshot({ path: albumPath });
    console.log('captured', albumPath);

    await page.close();
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await srv.close();
  setTimeout(() => process.exit(0), 1500).unref();
}
