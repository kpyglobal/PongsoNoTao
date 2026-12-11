// Regression check: every notebook tab / sheet has a visible close control (>= 44 px), and Esc, a tap on the dim backdrop
// closes it (the browser back gesture deliberately does NOT: r6-swipe decoupled UI from history), on a desktop and an iPhone-sized viewport.
// Opening / closing must leave no extra history entry. Run `npm run build` first, then `node scripts/checks/panel-close.mjs`.
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('panel-close');

const run = (label, device, port) =>
  withMobileGame(port, device, async ({ page, ev }) => {
    const mobile = !!device.viewport.isMobile;
    const mode = () => ev(() => window.__TAO_RPG__.mode());
    const waitMode = async (want) => {
      for (let i = 0; i < 30; i++) { if ((await mode()) === want) return true; await sleep(100); }
      return (await mode()) === want;
    };
    // closed = the panel's own mode is gone (the live game may have started an NPC line meanwhile, which is not a failure here)
    const waitClosed = async (was) => {
      for (let i = 0; i < 30; i++) { if ((await mode()) !== was) return true; await sleep(100); }
      return (await mode()) !== was;
    };
    const rect = (sel) =>
      ev((s) => {
        const e = document.querySelector(s);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return { x: r.left, y: r.top, w: r.width, h: r.height, vis: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0, W: innerWidth, H: innerHeight };
      }, sel);
    // a point on the dim area / bare game outside every panel and button (scan a grid; element under it must be a bare layer)
    const outsidePoint = () =>
      ev(() => {
        const bare = new Set(['journal-backdrop', 'help-sheet', 'game-canvas', 'ui-root', 'css2d-root', 'app']);
        // the whole neighbourhood must be bare too (touch taps snap to a nearby button / sheet); shrink it when the panel almost fills the screen
        for (const rad of [32, 10, 3]) {
          for (const fy of [0.5, 0.45, 0.55, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
            for (const fx of [0.02, 0.98, 0.05, 0.95, 0.5, 0.1, 0.9]) {
              const x = Math.round(innerWidth * fx);
              const y = Math.round(innerHeight * fy);
              const around = [[0, 0], [rad, 0], [-rad, 0], [0, rad], [0, -rad]].map(([dx, dy]) => document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x + dx)), Math.min(innerHeight - 1, Math.max(0, y + dy))));
              if (around.every((h) => h && bare.has(h.id))) return { x, y, rad };
            }
          }
        }
        return null;
      });
    const tap = async (x, y) => {
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };

    const panels = [
      { name: 'notebook main', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.querySelector('#journal-tabs [data-tab=main]').click(); }), mode: 'journal', backdrop: true },
      { name: 'notebook side', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.querySelector('#journal-tabs [data-tab=side]').click(); }), mode: 'journal', backdrop: true },
      { name: 'notebook album', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.querySelector('#journal-tabs [data-tab=album]').click(); }), mode: 'journal', backdrop: true },
      { name: 'notebook codex', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.querySelector('#journal-tabs [data-tab=codex]').click(); }), mode: 'journal', backdrop: true },
      { name: 'notebook stories', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.getElementById('nb-stories-btn').click(); }), mode: 'journal', backdrop: true },
      { name: 'notebook settings', close: '#journal-close', open: () => ev(() => { document.getElementById('btn-journal').click(); document.getElementById('nb-settings-btn').click(); }), mode: 'journal', backdrop: true },
      { name: 'travel map', close: '#travel-close', open: () => ev(() => document.getElementById('btn-travel').click()), mode: 'travel', backdrop: true },
      { name: 'help sheet', close: '#help-close', open: () => ev(() => document.getElementById('btn-help').click()), mode: 'help', backdrop: true },
    ];

    for (const p of panels) {
      const tag = `${label} ${p.name}`;
      await ev(() => window.__TAO_RPG__.closeAll());
      await sleep(150);
      await p.open();
      let opened = await waitMode(p.mode);
      if (!opened) { await ev(() => window.__TAO_RPG__.closeAll()); await sleep(300); await p.open(); opened = await waitMode(p.mode); }
      t.ok(`${tag}: opens`, opened);
      if (!opened) continue;
      await sleep(1000); // open animation
      const r = await rect(p.close);
      t.ok(`${tag}: close control visible`, !!r && r.vis, JSON.stringify(r));
      t.ok(`${tag}: close control >= 44x44`, !!r && r.w >= 43.5 && r.h >= 43.5, r ? `${Math.round(r.w)}x${Math.round(r.h)}` : '');
      t.ok(`${tag}: close control inside the screen`, !!r && r.x >= 0 && r.y >= 0 && r.x + r.w <= r.W && r.y + r.h <= r.H);
      const top = await ev((s) => {
        const e = document.querySelector(s);
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === e || e.contains(hit));
      }, p.close);
      t.ok(`${tag}: close control is on top (nothing covers it)`, top);
      const label_ = await ev((s) => (document.querySelector(s)?.getAttribute('aria-label') ?? '') + '|' + (document.querySelector(s)?.textContent ?? ''), p.close);
      t.ok(`${tag}: close has aria-label + words`, /回到遊戲/.test(label_) && label_.includes('✕'), label_);
      const hOpen = await ev(() => history.state);
      t.ok(`${tag}: no history entry pushed (UI decoupled from history)`, !hOpen?.taoOverlay, JSON.stringify(hOpen));

      // button
      await ev((s) => document.querySelector(s).click(), p.close);
      const bc = await waitClosed(p.mode);
      t.ok(`${tag}: button closes`, bc, bc ? '' : await ev(() => JSON.stringify({ mode: window.__TAO_RPG__.mode(), sp: !!document.querySelector('#story-paper-backdrop.open'), dlg: document.getElementById('dialogue')?.className, conf: !document.getElementById('confirm-backdrop')?.hidden })));
      await sleep(300);
      const hBtn = await ev(() => ({ n: history.length, st: history.state }));
      t.ok(`${tag}: no stray history state after button close`, !hBtn.st || !hBtn.st.taoOverlay, JSON.stringify(hBtn));

      // Esc
      await p.open(); await waitMode(p.mode); await sleep(900);
      await page.keyboard.press('Escape');
      t.ok(`${tag}: Esc closes`, await waitClosed(p.mode));
      await sleep(300);

      // backdrop tap
      let continue_ = false;
      if (p.backdrop) {
        await p.open(); await waitMode(p.mode); await sleep(900);
        let pt = await outsidePoint();
        // r6-swipe: a touch starting in the 24 px edge strip is swallowed on purpose (it is the iOS back swipe), so a dim spot there is no tap target
        if (pt && mobile && (pt.x < 24 || pt.x > 390 - 24)) pt = null;
        if (!pt && mobile) {
          // the iPhone notebook fills the screen (8 px margin): there is no practical backdrop to tap, the ✕ button / Esc / back cover it
          console.log(`SKIP panel-close: ${tag}: backdrop tap (book fills the phone screen)`);
          await ev(() => window.__TAO_RPG__.closeAll());
          await sleep(300);
          continue_ = true;
        } else {
          t.ok(`${tag}: there is a bare area to tap outside the panel`, !!pt);
          if (pt) await tap(pt.x, pt.y);
          var closed = !!pt && (await waitClosed(p.mode));
          t.ok(`${tag}: backdrop tap closes`, closed, JSON.stringify(pt));
        }
        if (!continue_ && !closed) await ev(() => window.__TAO_RPG__.closeAll());
        await sleep(300);
      }

      // back gesture
      await p.open(); await waitMode(p.mode); await sleep(900);
      await ev(() => window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
      await sleep(500);
      t.ok(`${tag}: popstate does not close or change the panel`, !(await waitClosed(p.mode, 600)));
      await ev(() => window.__TAO_RPG__.closeAll());
      await sleep(300);
      const onPage = await ev(() => location.href.includes('?debug') || location.pathname.includes('Tao-rpg'));
      t.ok(`${tag}: still on the game page after back`, onPage);
    }

    // layering: Esc / back close the story paper first, the notebook stays
    await ev(() => { window.__TAO_RPG__.closeAll(); document.getElementById('btn-journal').click(); });
    await waitMode('journal'); await sleep(900);
    const opened = await ev(() => !!window.__TAO_RPG__.stories.open('story:island-rules'));
    await sleep(600);
    const sp = () => ev(() => { const b = document.getElementById('story-paper-backdrop'); return !!b && !b.hidden && b.classList.contains('open'); });
    if (opened && (await sp())) {
      const r = await rect('#sp-close');
      t.ok(`${label} story paper: close control >= 44x44`, !!r && r.w >= 43.5 && r.h >= 43.5, r ? `${Math.round(r.w)}x${Math.round(r.h)}` : '');
      await page.keyboard.press('Escape');
      await sleep(400);
      t.ok(`${label} story paper: Esc closes only the paper`, !(await sp()) && (await mode()) === 'journal');
      await ev(() => window.__TAO_RPG__.stories.open('story:island-rules'));
      await sleep(500);
      await ev(() => window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
      await sleep(500);
      t.ok(`${label} story paper: popstate leaves paper and notebook as they were`, (await sp()) && (await mode()) === 'journal');
      await page.keyboard.press('Escape');
      await sleep(400);
      await page.keyboard.press('Escape');
      t.ok(`${label} story paper: Esc twice closes paper then notebook`, await waitClosed('journal'));
    } else {
      t.ok(`${label} story paper: could be opened for the layering test`, false);
    }

    // input state: closing restores play (no stuck keys / stick)
    await ev(() => window.__TAO_RPG__.closeAll());
    await sleep(200);
    const mv = await ev(() => window.__TAO_RPG__.moveVec());
    t.ok(`${label}: after closing, movement is idle`, !mv.active && mv.x === 0 && mv.z === 0, JSON.stringify(mv));
  });

await run('desktop', DESKTOP, 4292);
await run('mobile', IPHONE, 4293);
t.done();
setTimeout(() => process.exit(process.exitCode ?? 0), 500);
