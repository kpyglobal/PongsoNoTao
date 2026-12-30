// HD-2D prototype shots: node scripts/dev/hd2d-shots.mjs <outdir>
import { withHarness, debugUrl } from '../lib/harness.mjs';
const out = process.argv[2] || '/workspace/pongso-review/hd2d-proto/shots';
const views = [
  { name: 'desktop', vp: { width: 1440, height: 900 }, mobile: false },
  { name: 'mobile', vp: { width: 390, height: 844 }, mobile: true },
];
const scenes = [
  { name: 'village_day', period: 'day', dist: 22 },
  { name: 'village_evening', period: 'dusk', dist: 22 },
  { name: 'closeup', period: 'day', dist: 16, pitch: 0.22 },
];
await withHarness({ port: 8821 }, async ({ browser, base }) => {
  for (const v of views) {
    for (const mode of ['old', 'new']) {
      const page = await browser.newPage();
      page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));
      page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
      await page.setViewport({ ...v.vp, isMobile: v.mobile, hasTouch: v.mobile, deviceScaleFactor: 1 });
      await page.goto(debugUrl(base, mode === 'new' ? 'hd2d=1' : ''), { waitUntil: 'load', timeout: 120000 });
      await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 500 });
      await page.evaluate(() => { const g = window.__TAO_RPG__; g.selectOrigin('yayo'); });
      await new Promise((r) => setTimeout(r, 2500));
      // skip the arrival cut-scene deterministically
      for (let i = 0; i < 40; i++) {
        const st = await page.evaluate(() => { const g = window.__TAO_RPG__; const a = g.arrival(); if (a.playing) a.skip(); return { playing: a.playing, started: g.state.started }; });
        if (!st.playing && st.started) break;
        await page.keyboard.press('Space').catch(() => {});
        await new Promise((r) => setTimeout(r, 700));
      }
      await new Promise((r) => setTimeout(r, 2000));
      for (const s of scenes) {
        await page.evaluate((s) => {
          const g = window.__TAO_RPG__;
          g.closeAll();
          g.goto('yayo');
          g.setTime(s.period);
          g.closeAll();
          g.setCamera({ yaw: 0.7, dist: s.dist, pitch: s.pitch ?? 0.42, snap: true });
        }, s);
        await new Promise((r) => setTimeout(r, 3500));
        await page.evaluate(() => window.__TAO_RPG__.closeAll());
        await new Promise((r) => setTimeout(r, 800));
        const f = out + '/' + v.name + '_' + s.name + '_' + mode + '.png';
        await page.screenshot({ path: f });
        console.log('shot', f);
      }
      await page.close();
    }
  }
});
