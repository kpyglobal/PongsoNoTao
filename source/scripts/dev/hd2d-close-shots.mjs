// HD-2D close-up shots: node scripts/dev/hd2d-close-shots.mjs <outdir>
import { withHarness, debugUrl } from '../lib/harness.mjs';
import fs from 'node:fs';
const out = process.argv[2] || '/workspace/pongso-review/hd2d-proto/shots/close';
fs.mkdirSync(out, { recursive: true });
const views = [
  { name: 'desktop', vp: { width: 1440, height: 900 }, mobile: false },
  { name: 'mobile', vp: { width: 390, height: 844 }, mobile: true },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let base_;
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
  await page.evaluate(() => { const g = window.__TAO_RPG__; g.closeAll(); g.goto('yayo'); g.setTime('day'); g.closeAll(); g.setCamera({ yaw: 0.15, dist: 4.2, pitch: 0.22, snap: true }); });
  await sleep(2000);
  return page;
}
async function hush(page) {
  await page.evaluate(() => {
    const g = window.__TAO_RPG__;
    g.closeAll();
    for (const el of document.querySelectorAll('.dialogue, .dlg, [class*=dialog]')) {
      const t = (el.textContent || '').trim();
      if (el.children.length < 12 && t.startsWith('文化慶明') && el.getBoundingClientRect().height > 40 && el.getBoundingClientRect().height < 400) el.style.display = 'none';
    }
  });
  await sleep(250);
}
async function shot(page, name) { await hush(page); await page.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); }
async function wear(page, role, id) {
  return page.evaluate(async (role, id) => { const g = window.__TAO_RPG__; if (id) g.unlockOutfit(id); return g.wearOutfit(role, id); }, role, id);
}
await withHarness({ port: 8831 }, async ({ browser, base }) => {
  base_ = base;
  for (const v of views) for (const mode of ['old', 'new']) {
    const page = await boot(browser, v, mode, 'yayo', 'm');
    await page.keyboard.down('ArrowDown'); await sleep(500);
    await shot(page, `${v.name}_walk_${mode}`);
    await page.keyboard.up('ArrowDown');
    await sleep(400);
    for (let i = 0; i < 10; i++) { await hush(page); await page.screenshot({ path: `${out}/${v.name}_idle_${mode}_${String(i).padStart(2, '0')}.png` }); await sleep(160); }
    console.log('idle burst', v.name, mode);
    await wear(page, 'm', 'outfit_m_tao'); await wear(page, 'f', 'outfit_f_tao');
    await sleep(1000);
    await shot(page, `${v.name}_trad_${mode}`);
    await page.evaluate(() => window.__TAO_RPG__.setScooter(true));
    await sleep(1000);
    await shot(page, `${v.name}_ride_trad_${mode}`);
    await page.evaluate(() => window.__TAO_RPG__.setScooter(false));
    await wear(page, 'm', null); await wear(page, 'f', null);
    await sleep(600);
    await page.evaluate(() => window.__TAO_RPG__.setScooter(true));
    await sleep(900);
    await shot(page, `${v.name}_ride_${mode}`);
    await page.evaluate(() => window.__TAO_RPG__.setScooter(false));
    console.log('tatala', JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.setCanoe(true, undefined, undefined, false))));
    await sleep(1500);
    console.log('look', JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.canoeLook())));
    await shot(page, `${v.name}_canoe_${mode}`);
    await page.evaluate(() => window.__TAO_RPG__.setCanoe(false));
    await sleep(600);
    console.log('modern', JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.setCanoe(true, undefined, undefined, true))));
    await sleep(1500);
    console.log('look', JSON.stringify(await page.evaluate(() => window.__TAO_RPG__.canoeLook())));
    await shot(page, `${v.name}_canoe_modern_${mode}`);
    await page.evaluate(() => window.__TAO_RPG__.setCanoe(false));
    await page.close();

    const tp = await boot(browser, v, mode, 'visitor', 'm');
    await shot(tp, `${v.name}_visitor_${mode}`);
    await wear(tp, 't', 'acc_t_band');
    await sleep(800);
    await shot(tp, `${v.name}_visitor_acc_${mode}`);
    await tp.evaluate(() => window.__TAO_RPG__.setGender('f'));
    await sleep(800);
    await shot(tp, `${v.name}_visitor_f_acc_${mode}`);
    await wear(tp, 't', null);
    await sleep(600);
    await shot(tp, `${v.name}_visitor_f_${mode}`);
    await tp.close();
  }
});
