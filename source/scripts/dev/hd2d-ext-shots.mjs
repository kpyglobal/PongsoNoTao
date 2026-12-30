// HD-2D extension shots: node scripts/dev/hd2d-ext-shots.mjs <outdir>
import { withHarness, debugUrl } from '../lib/harness.mjs';
const out = process.argv[2] || '/workspace/pongso-review/hd2d-proto/shots/ext';
import fs from 'node:fs';
fs.mkdirSync(out, { recursive: true });
const views = [
  { name: 'desktop', vp: { width: 1440, height: 900 }, mobile: false },
  { name: 'mobile', vp: { width: 390, height: 844 }, mobile: true },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function boot(browser, v, mode, origin, gender) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 300)));
  await page.setViewport({ ...v.vp, isMobile: v.mobile, hasTouch: v.mobile, deviceScaleFactor: 1 });
  await page.goto(debugUrl(base_, mode === 'new' ? 'hd2d=1' : ''), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 500 });
  await page.evaluate((o, g) => window.__TAO_RPG__.selectOrigin(o, g), origin, gender);
  await sleep(2500);
  for (let i = 0; i < 40; i++) {
    const st = await page.evaluate(() => { const g = window.__TAO_RPG__; const a = g.arrival(); if (a.playing) a.skip(); return { playing: a.playing, started: g.state.started }; });
    if (!st.playing && st.started) break;
    await page.keyboard.press('Space').catch(() => {});
    await sleep(700);
  }
  await sleep(2000);
  await page.evaluate(() => { const g = window.__TAO_RPG__; g.closeAll(); g.goto('yayo'); g.setTime('day'); g.closeAll(); g.setCamera({ yaw: 0.7, dist: 9, pitch: 0.3, snap: true }); });
  await sleep(2500);
  return page;
}
let base_;
async function wear(page, role, id) {
  return page.evaluate(async (role, id) => { const g = window.__TAO_RPG__; if (id) g.unlockOutfit(id); return g.wearOutfit(role, id); }, role, id);
}
async function shot(page, name) { await page.evaluate(() => window.__TAO_RPG__.closeAll()); await sleep(300); await page.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); }
await withHarness({ port: 8824 }, async ({ browser, base }) => {
  base_ = base;
  for (const v of views) {
    for (const mode of ['old', 'new']) {
      // Tao party: walk, blink, trad, ride
      const page = await boot(browser, v, mode, 'yayo', 'm');
      await page.keyboard.down('ArrowDown'); await sleep(700);
      await shot(page, `${v.name}_walk_${mode}`);
      await page.keyboard.up('ArrowDown'); await sleep(600);
      // idle blink: burst of frames, keep the ones where a blink column is shown
      for (let i = 0; i < 14; i++) { await page.screenshot({ path: `${out}/${v.name}_idle_${mode}_${String(i).padStart(2, '0')}.png` }); await sleep(180); }
      for (const [role, id, tag] of [['m', 'outfit_m_tao', 'trad_m'], ['f', 'outfit_f_tao', 'trad_f']]) {
        const ok = await wear(page, role, id);
        console.log('wear', role, id, ok);
      }
      await sleep(1200);
      await shot(page, `${v.name}_trad_${mode}`);
      await page.evaluate(() => window.__TAO_RPG__.setScooter(true));
      await sleep(1200);
      await page.keyboard.down('ArrowLeft'); await sleep(600);
      await shot(page, `${v.name}_ride_trad_${mode}`);
      await page.keyboard.up('ArrowLeft');
      await page.evaluate(() => window.__TAO_RPG__.setScooter(false));
      await wear(page, 'm', null); await wear(page, 'f', null);
      await sleep(800);
      await page.evaluate(() => window.__TAO_RPG__.setScooter(true));
      await sleep(1000);
      await shot(page, `${v.name}_ride_${mode}`);
      await page.evaluate(() => window.__TAO_RPG__.setScooter(false));
      const c1 = await page.evaluate(() => window.__TAO_RPG__.setCanoe(true));
      await sleep(2000);
      console.log('canoe', JSON.stringify(c1), JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.canoeLook())));
      await shot(page, `${v.name}_canoe_${mode}`);
      await page.evaluate(() => window.__TAO_RPG__.setCanoe(false));
      await page.close();
      // traveller
      const tp = await boot(browser, v, mode, 'visitor', 'm').catch((e) => { console.log('visitor boot fail', String(e).slice(0, 200)); return null; });
      if (tp) {
        await shot(tp, `${v.name}_visitor_${mode}`);
        for (const id of ['acc_t_band']) console.log('wear t', id, await wear(tp, 't', id));
        await sleep(1000);
        await shot(tp, `${v.name}_visitor_acc_${mode}`);
        await tp.evaluate(() => window.__TAO_RPG__.setGender('f'));
        await sleep(1000);
        await shot(tp, `${v.name}_visitor_f_acc_${mode}`);
        await wear(tp, 't', null);
        await sleep(800);
        await shot(tp, `${v.name}_visitor_f_${mode}`);
        await tp.close();
      }
    }
  }
});
