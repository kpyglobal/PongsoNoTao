// r6-p0 guide G1 (I7): every tab group of the web guide (guide.html) must switch its panel.
// Before the fix 支線 / 相簿 only moved the tab highlight and the 主線 panel stayed on screen.
// Serves the repo-root guide and the source/public copy at 1280x800 and 390x844; clicks each tab and asserts the
// matching panel is visible, the others hidden, and the 支線 / 相簿 panels list entries.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, launchBrowser } from '../lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '..', '..');
// GUIDE_ROOT=<dir containing guide.html + guide/> checks just that tree (e.g. an older build)
const roots = process.env.GUIDE_ROOT
  ? [['GUIDE_ROOT', path.resolve(process.env.GUIDE_ROOT)]]
  : [
      ['repo-root', path.resolve(sourceDir, '..')],
      ['source/public', path.join(sourceDir, 'public')],
    ];
const views = [
  ['desk', { width: 1280, height: 800, deviceScaleFactor: 1 }],
  ['mob', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
];

const bad = [];
const browser = await launchBrowser();
try {
  let port = 8941;
  for (const [rootName, root] of roots) {
    const srv = await startStaticServer({ root, port: port++ });
    try {
      for (const [viewName, viewport] of views) {
        const tag = `${rootName}/${viewName}`;
        const page = await browser.newPage();
        await page.setViewport(viewport);
        await page.goto(`${srv.base}guide.html`, { waitUntil: 'load' });
        await page.waitForFunction(() => document.documentElement.dataset.guideReady === '1', { timeout: 15000 });
        // G4: the header carries a clear 「回到遊戲」 link; index.html sits next to guide.html in the root and in dist
        const back = await page.$eval('.mast-actions a.btn-primary', (a) => [a.getAttribute('href'), a.textContent.trim()]);
        if (back[0] !== './index.html' || !back[1].includes('回到遊戲')) bad.push(`${tag}: header back link is ${JSON.stringify(back)}`);
        if (rootName === 'repo-root') {
          const code = await page.evaluate(async () => (await fetch(document.querySelector('.mast-actions a.btn-primary').href)).status);
          if (code !== 200) bad.push(`${tag}: back link answers ${code}`);
        }
        await page.click('#quest-spoiler [data-open]');
        const groups = await page.$$eval('[role="tablist"]', (lists) =>
          lists.map((l) => [...l.querySelectorAll('[data-panel]')].map((t) => t.dataset.panel)).filter((a) => a.length),
        );
        if (!groups.length) bad.push(`${tag}: no tab group with data-panel found`);
        for (const ids of groups) {
          for (const id of ids) {
            await page.evaluate((pid) => document.querySelector(`[data-panel="${pid}"]`).click(), id);
            const st = await page.evaluate((all, want) => {
              const vis = (e) => { const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.height > 0 && r.width > 0; };
              return {
                visible: all.filter((p) => vis(document.getElementById(p))),
                selected: [...document.querySelectorAll('[data-panel][aria-selected="true"]')].map((t) => t.dataset.panel),
                entries: document.querySelectorAll(`#${want} .q-node`).length,
              };
            }, ids, id);
            if (st.visible.length !== 1 || st.visible[0] !== id) bad.push(`${tag}: click ${id} -> visible panels [${st.visible}]`);
            if (st.selected.length !== 1 || st.selected[0] !== id) bad.push(`${tag}: click ${id} -> selected tabs [${st.selected}]`);
            if ((id === 'panel-side' || id === 'panel-photo') && !(st.entries > 0)) bad.push(`${tag}: ${id} lists ${st.entries} entries`);
          }
        }
        await page.close();
      }
    } finally {
      await srv.close();
    }
  }
} finally {
  await browser.close().catch(() => {});
}
if (bad.length) { console.error('FAIL guide-tabs:\n  ' + bad.join('\n  ')); process.exitCode = 1; }
else console.log('guide-tabs ok');
