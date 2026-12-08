// S1 UI regression check (0.9, 0.10+1.2, 1.1, 0.11, 0.12, 0.13, 1.4, 0.14).
// Run `npm run build` first, then `node scripts/checks/s1-ui.mjs`.
import { withGame } from './_lib.mjs';

await withGame('s1-ui', 4189, async (page, ev) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- 0.10 + 1.2: single-language dialogue + inline toggle ----
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.setLang('both');
    g.talkTo('elder_yayo');
  });
  await sleep(350);
  const dlgInit = await ev(() => {
    const vis = ['dlg-zh', 'dlg-en', 'dlg-tao'].filter((id) => !document.getElementById(id)?.classList.contains('hidden'));
    const btns = [...document.querySelectorAll('#dlg-lang-toggle button[data-dlg-lang]')].map((b) => ({
      lang: b.dataset.dlgLang,
      on: b.classList.contains('on'),
      disabled: b.disabled,
    }));
    return { open: document.getElementById('dialogue')?.classList.contains('open'), visible: vis, btns };
  });
  await ev(() => window.__TAO_RPG__.setLang('zh'));
  await sleep(150);
  const dlgZhOnly = await ev(() => {
    const vis = ['dlg-zh', 'dlg-en', 'dlg-tao'].filter((id) => !document.getElementById(id)?.classList.contains('hidden'));
    return { visible: vis };
  });
  // Switch inline to EN (lazy loads virtual:tao-content-en in zh UI mode)
  await ev(() => document.querySelector('#dlg-lang-toggle button[data-dlg-lang="en"]')?.click());
  await sleep(500);
  const dlgEn = await ev(() => {
    const vis = ['dlg-zh', 'dlg-en', 'dlg-tao'].filter((id) => !document.getElementById(id)?.classList.contains('hidden'));
    return { visible: vis, enLen: (document.getElementById('dlg-en')?.textContent ?? '').trim().length };
  });
  // Switch back to zh
  await ev(() => document.querySelector('#dlg-lang-toggle button[data-dlg-lang="zh"]')?.click());
  await sleep(100);
  out.dialogueLang = {
    exactlyOneDefault: dlgInit.visible.length === 1,
    hasThreeToggleBtns: dlgInit.btns.length === 3,
    zhOnlySingleLine: dlgZhOnly.visible.length === 1 && dlgZhOnly.visible[0] === 'dlg-zh',
    inlineEnSingleLine: dlgEn.visible.length === 1 && (dlgEn.visible[0] === 'dlg-en' || dlgEn.enLen === 0),
    inlineEnLoaded: dlgEn.enLen > 0,
  };

  // ---- 1.1: tap anywhere on dialogue (finish typing first, then advance) + keydown ----
  await ev(() => {
    window.__taoTypeMs = 80;
    window.__TAO_RPG__.closeAll();
    window.__TAO_RPG__.talkTo('elder_yayo');
  });
  await sleep(120);
  const beforeTap = await ev(() => ({
    left: window.__TAO_RPG__.dialogueLeft(),
    typing: !!document.querySelector('#dlg-zh span'),
  }));
  // Tap on #dlg-who (body of dialogue, NOT #dlg-next)
  const dlgBox = await ev(() => {
    const r = document.getElementById('dlg-who').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(dlgBox.x, dlgBox.y);
  await sleep(100);
  const afterTap1 = await ev(() => ({
    left: window.__TAO_RPG__.dialogueLeft(),
    typing: !!document.querySelector('#dlg-zh span'),
  }));
  await page.mouse.click(dlgBox.x, dlgBox.y);
  await sleep(120);
  const afterTap2 = await ev(() => ({
    left: window.__TAO_RPG__.dialogueLeft(),
  }));
  await ev(() => { window.__taoTypeMs = undefined; window.__TAO_RPG__.closeAll(); });
  out.dialogueTap = {
    wasTyping: beforeTap.typing,
    firstTapFinishesTypingWithoutAdvancing: !afterTap1.typing && afterTap1.left === beforeTap.left,
    secondTapAdvances: afterTap2.left < beforeTap.left,
  };

  // ---- 0.9: cards stay until tapped & tap doesn't fire dialogue 繼續 ----
  // withGame pauses the real-time loop, and the card layer is only pumped from that loop: let it run for this part
  // (otherwise no card ever opens and cardClosedAfterTap passes without testing anything), then pause again.
  await ev(() => {
    window.__TAO_RPG__.pauseSim(false);
    window.__TAO_RPG__.v016.demoCards(1);
  });
  await page.waitForFunction(() => window.__TAO_RPG__.cards().open, { timeout: 6000, polling: 100 }).catch(() => {});
  const cardOpenNow = await ev(() => window.__TAO_RPG__.cards().open);
  await sleep(2600);
  const cardStillOpenAfter3s = await ev(() => window.__TAO_RPG__.cards().open);
  await ev(() => document.getElementById('card-layer')?.click());
  await page.waitForFunction(() => !window.__TAO_RPG__.cards().open, { timeout: 6000, polling: 100 }).catch(() => {});
  const cardClosedAfterTap = await ev(() => !window.__TAO_RPG__.cards().open);
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  out.cards = { cardOpenNow, cardStillOpenAfter3s, cardClosedAfterTap };

  // ---- 0.11 + 1.4: dish art on notebook recipe page + no in-game disclaimers ----
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.unlockRecipe?.('rc-boiled-taro');
    g.openJournal();
  });
  await sleep(400);
  await ev(() => document.querySelector('#journal-tabs [data-tab="codex"]')?.click());
  await sleep(250);
  await ev(() => document.querySelector('#nb-list .nb-chip[data-chip="dish"]')?.click());
  await sleep(200);
  await ev(() => document.querySelector('#nb-list .nb-cell[data-key="dish:rc-boiled-taro"]')?.click());
  await sleep(400);
  const recipePage = await ev(() => {
    const img = document.querySelector('#nb-detail .nd-dish-img');
    const text = document.getElementById('nb-detail')?.textContent ?? '';
    const entryFoot = document.querySelector('#title-screen .cover-foot')?.textContent ?? '';
    return {
      hasDishImg: !!img,
      dishSrcMatch: img ? img.src.includes('dish-rc-boiled-taro.webp') : false,
      dishLoaded: img ? img.complete && img.naturalWidth > 0 : false,
      noRecipeDisclaimer: !/請族人確認|待部落審閱/.test(text),
      entryHasDisclaimer: /教學原型/.test(entryFoot) && /審閱/.test(entryFoot),
    };
  });
  await ev(() => window.__TAO_RPG__.closeJournal());
  out.recipeAndDisclaimers = recipePage;

  // ---- 0.13: split banner is one line ----
  await ev(() => window.__TAO_RPG__.forceSplit({ f: { at: 'yayo', task: '採水芋' }, t: { at: 'harbor', task: '買東西' } }, 'yayo'));
  await sleep(200);
  const splitInfo = await ev(() => {
    const box = document.getElementById('party-split');
    const txt = document.getElementById('ps-text');
    const r = txt?.getBoundingClientRect();
    return {
      visible: box ? !box.hidden : false,
      text: txt?.textContent ?? '',
      hasMeet: /集合點/.test(txt?.textContent ?? ''),
      singleLineHeightOk: r ? r.height > 0 && r.height <= 26 : false,
      hasFullTitle: (box?.title ?? '').length > (txt?.textContent ?? '').length,
    };
  });
  await ev(() => window.__TAO_RPG__.forceRegroup());
  out.splitBanner = splitInfo;

  // ---- 0.12: phone viewport top-right HUD buttons inside viewport + chipbar buttons ----
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await sleep(500);
  const phoneHud = await ev(() => {
    const ids = ['btn-journal', 'btn-bgm', 'btn-help'].filter((id) => document.getElementById(id));
    const rects = ids.map((id) => {
      const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      return {
        id,
        inView: r.left >= 0 && r.right <= window.innerWidth + 1 && r.top >= 0 && r.width > 0,
      };
    });
    const chips = [...document.querySelectorAll('#time-chips .chip, #season-chips .chip')];
    const hasAriaPressed = chips.length > 0 && chips.every((c) => c.hasAttribute('aria-pressed'));
    return { vw: window.innerWidth, allTopRightInView: rects.length >= 2 && rects.every((x) => x.inView), rects, hasAriaPressed };
  });
  out.phoneHud = phoneHud;

  // ---- 0.14: in-game confirm modal exists (no window.confirm) ----
  const confirmModal = await ev(() => {
    const bd = document.getElementById('confirm-backdrop');
    const ok = document.getElementById('confirm-ok');
    const cancel = document.getElementById('confirm-cancel');
    return { exists: !!bd && !!ok && !!cancel, hiddenByDefault: bd?.hidden === true };
  });
  out.confirmModal = confirmModal;

  return out;
});
