import { withHarness, debugUrl } from '../lib/harness.mjs';
await withHarness({ port: 8823 }, async ({ browser, base }) => {
  const page = await browser.newPage();
  const reqs = [];
  page.on('response', (r) => { if (/hd_sheet/.test(r.url())) reqs.push(r.status() + ' ' + r.url().split('/').pop()); });
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(debugUrl(base, 'hd2d=1'), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 500 });
  await page.evaluate(() => window.__TAO_RPG__.selectOrigin('yayo'));
  for (let i = 0; i < 40; i++) {
    const st = await page.evaluate(() => { const g = window.__TAO_RPG__; const a = g.arrival(); if (a.playing) a.skip(); return { playing: a.playing, started: g.state.started }; });
    if (!st.playing && st.started) break;
    await new Promise((r) => setTimeout(r, 700));
  }
  await new Promise((r) => setTimeout(r, 2000));
  const info = await page.evaluate(() => { const g = window.__TAO_RPG__; g.closeAll(); return { party: g.party(), look: ['m','f','t'].map((r) => [r, g.outfitLook(r)]), origin: g.state.origin, gender: g.state.gender }; });
  console.log(JSON.stringify(info));
  for (const k of ['player_trad', 'player_visitor_f_acc']) {
    await page.evaluate((k) => window.__TAO_RPG__.setOutfit(k), k);
    await new Promise((r) => setTimeout(r, 1500));
    console.log(k, JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.facing())));
  }
  await page.evaluate(() => window.__TAO_RPG__.setScooter(true));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('ride', JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.facing())));
  console.log(reqs.join('\n'));
});
