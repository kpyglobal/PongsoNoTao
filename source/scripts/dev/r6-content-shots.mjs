// r6-p0 content shots (not committed). cwd = source/. usage: node scripts/dev/r6-content-shots.mjs <before|after> <distDir> <desk|mob,...>
import fs from 'node:fs';
import path from 'node:path';
const { startStaticServer, launchBrowser, debugUrl } = await import(path.join(process.cwd(), 'scripts/lib/harness.mjs'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = '/Users/larryslai/agent-worktrees/r6-p0/shots/content';
fs.mkdirSync(OUT, { recursive: true });
const [, , phase, distDir, viewList = 'desk,mob'] = process.argv;
const VIEWS = {
  desk: { width: 1280, height: 800, deviceScaleFactor: 1 },
  mob: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const only = process.argv.find((a) => a.startsWith('ONLY='))?.slice(5).split(',') ?? null;
let port = 5400 + (phase === 'after' ? 50 : 0);
async function boot(vp) {
  const srv = await startStaticServer({ root: path.resolve(distDir), port: port++ });
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.setViewport(vp);
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 200)));
  await page.goto(debugUrl(srv.base), { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 300000, polling: 250 });
  await page.evaluate(() => { const g = window.__TAO_RPG__; g.clearSave?.(); g.selectOrigin('iraraley', 'm', 'boat'); });
  await page.waitForFunction(() => window.__TAO_RPG__?.state?.started, { timeout: 300000, polling: 250 }).catch(() => {});
  await sleep(1500);
  const clear = () => page.evaluate(() => { const g = window.__TAO_RPG__; g.arrival?.().playing && g.skipArrival?.(); for (let i = 0; i < 80 && g.mode() === 'dialogue'; i++) g.advanceDialogue(); g.closeAll(); });
  await clear(); await sleep(800); await clear();
  const close = async () => { await browser.close().catch(() => {}); srv.server?.closeAllConnections?.(); await srv.close(); };
  return { page, close, ev: (f, a) => page.evaluate(f, a) };
}
// open the side-quest list (all quests mode) and select the cell of a quest
const openSide = async (b, qid, all = true) => {
  await b.ev(() => { window.__TAO_RPG__.closeAll(); window.__TAO_UI__.openJournalTab('side'); });
  await sleep(800);
  if (all) { await b.ev(() => document.querySelector('.sp-toggle-all')?.click()); await sleep(500); }
  for (let p = 0; p < 20; p++) {
    const hit = await b.ev((id) => { const c = document.querySelector(`.nb-cell[data-qid="${id}"]`); if (c) { c.click(); return true; } return false; }, qid);
    if (hit) return p;
    const more = await b.ev(() => { const n = document.querySelector('.nb-pg.next'); if (!n || n.disabled) return false; n.click(); return true; });
    if (!more) break;
    await sleep(250);
  }
  return -1;
};
for (const view of viewList.split(',')) {
  const vp = VIEWS[view];
  const run = async (nn, name, fn) => {
    if (only && !only.includes(nn)) return;
    let b;
    try {
      b = await boot(vp);
      const info = await fn(b);
      if (info !== undefined) console.log(nn, name, view, 'info:', JSON.stringify(info).slice(0, 300));
      const f = path.join(OUT, `${nn}-${name}-${phase}-${view}.png`);
      await b.page.screenshot({ path: f });
      console.log('saved', path.basename(f));
    } catch (e) { console.log('ERR', nn, view, String(e).slice(0, 300)); }
    await b?.close();
  };
  await run('01', 'yyf1-wakay-shop', async ({ ev }) => {
    await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.fitWhen('YY-F1'); g.startQuest('YY-F1', 1); g.goto('shop_yayo'); g.talkTo('shop_yayo'); });
    await sleep(1500);
    await ev(() => window.__TAO_RPG__.finishTyping());
    return await ev(() => document.getElementById('dlg-zh')?.textContent ?? '');
  });
  await run('02', 'a2-harbour', async (b) => {
    await b.ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.switchMember('m'); g.fitWhen('A2'); g.startQuest('A2', 0); g.refreshQuestUi(); });
    return await openSide(b, 'A2');
  });
  await run('03', 'journal-season-badges', async (b) => {
    await b.ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.setWorld({ season: 'off', period: 'day' }); for (const id of ['W5', 'C1', 'E2', 'V4', 'F1']) g.startQuest(id, 0); g.refreshQuestUi(); });
    return await openSide(b, 'W5');
  });
  await run('04', 'v4-lifejacket-first-step', async (b) => {
    await b.ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.fitWhen('V4'); g.startQuest('V4', 0); g.refreshQuestUi(); });
    return await openSide(b, 'V4');
  });
  await run('05', 'item-source-name', async (b) => {
    await b.ev(() => { const g = window.__TAO_RPG__; g.closeAll(); g.fitWhen('C1'); g.startQuest('C1', 0); g.refreshQuestUi(); });
    return await openSide(b, 'C1');
  });
}
process.exit(0);
