// Boot the built game (dist/) in headless Chrome, either as an iPhone-sized touch device or a 1280x800 desktop, and hand
// `fn({ page, ev, client })` a ready page in explore mode with the real-time loop still RUNNING (unlike _lib.mjs withGame,
// which pauses the sim). Used by joystick-release.mjs and panel-close.mjs. Run `npm run build` first.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, launchBrowser, debugUrl } from '../lib/harness.mjs';
import { controlledTime } from '../lib/controlled-time.mjs';

const DIST = process.env.DIST_DIR ? path.resolve(process.env.DIST_DIR) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');

export const IPHONE = {
  viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: false },
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};
export const DESKTOP = { viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } };

export async function withMobileGame(port, device, fn, opts = {}) {
  const srv = await startStaticServer({ root: DIST, port: Number(process.env.PORT || port) });
  let browser = null;
  let code = 0;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    const clock = opts.controlled ? await controlledTime(page) : null;
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    if (device.userAgent) await page.setUserAgent(device.userAgent);
    await page.setViewport(device.viewport);
    await page.goto(debugUrl(srv.base), { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
    const ev = (f, a) => page.evaluate(f, a);
    await ev(() => {
      const g = window.__TAO_RPG__;
      g.clearSave?.();
      g.selectOrigin?.('yayo', 'm', 'boat');
    });
    await page.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 60000, polling: 250 });
    await ev(() => {
      const g = window.__TAO_RPG__;
      g.skipArrival?.();
      for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
        g.closeAll();
        if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
      }
    });
    await page.waitForFunction(() => window.__TAO_RPG__.mode() === 'explore', { timeout: 30000, polling: 200 });
    const client = await page.createCDPSession();
    if (clock) await clock.start();
    const result = await fn({ page, ev, client, errors, clock });
    if (errors.length) console.log('page errors:', errors.slice(0, 5));
    if (errors.length) code = 1;
    return result;
  } catch (e) {
    console.error('FAIL harness error', e);
    code = 1;
  } finally {
    if (browser) await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
    srv.server.closeAllConnections?.();
    await Promise.race([srv.close(), new Promise((r) => setTimeout(r, 5000))]);
    process.exitCode = process.exitCode || code;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** tiny assertion collector: prints PASS / FAIL lines and sets a failing exit code */
export function makeChecker(name) {
  const rows = [];
  return {
    ok(label, cond, extra = '') {
      rows.push(cond);
      console.log(`${cond ? 'PASS' : 'FAIL'} ${name}: ${label}${extra ? '  ' + extra : ''}`);
      if (!cond) process.exitCode = 1;
    },
    done() {
      const bad = rows.filter((r) => !r).length;
      console.log(`${bad ? 'FAIL' : 'OK'} ${name}: ${rows.length - bad}/${rows.length} passed`);
    },
  };
}
