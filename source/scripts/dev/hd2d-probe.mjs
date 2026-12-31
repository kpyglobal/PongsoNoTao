import { withHarness, debugUrl } from '../lib/harness.mjs';
await withHarness({ port: 8822 }, async ({ browser, base }) => {
  for (const mode of ['old', 'new']) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(debugUrl(base, mode === 'new' ? 'hd2d=1' : ''), { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 500 });
    await page.evaluate(() => window.__TAO_RPG__.selectOrigin('yayo'));
    for (let i = 0; i < 30; i++) {
      const st = await page.evaluate(() => { const g = window.__TAO_RPG__; const a = g.arrival(); if (a.playing) a.skip(); return { playing: a.playing, started: g.state.started }; });
      if (i % 5 === 0) console.log(mode, i, JSON.stringify(st));
      if (!st.playing && st.started) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    await new Promise((r) => setTimeout(r, 2000));
    const info = await page.evaluate(() => { const g = window.__TAO_RPG__; g.closeAll(); g.goto('yayo'); return { pos: g.playerPos(), facing: g.facing(), arrival: g.arrival().playing }; });
    console.log(mode, JSON.stringify(info));
    await page.close();
  }
});
