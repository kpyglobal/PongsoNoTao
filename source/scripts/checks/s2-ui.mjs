// S2 UI regression check (3.2, 3.3+5.2, 2.4, 2.2, 2.3, 5.6).
// Run `npm run build` first, then `node scripts/checks/s2-ui.mjs`.
import { withGame } from './_lib.mjs';

await withGame('s2-ui', 4191, async (page, ev) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- 3.2 (r6-p1 U2): ONE card, collapsed by default, tap toggles (saved in tao-tracker-collapsed), 打開手札 opens the journal ----
  const splitTracker = await ev(() => {
    const ui = window.__TAO_UI__;
    localStorage.removeItem('tao-tracker-collapsed');
    ui.setTrackerCollapsed(true);
    ui.setTracker({ line: '主線', name: '抵達蘭嶼', objective: '去椰油部落找長輩報到', warn: '', portrait: 'elder_yayo' }, { side: '採集水芋', more: 2 });
    const card = document.getElementById('quest-tracker-main');
    const body = document.getElementById('qt-body');
    const head = document.getElementById('qt-card-main');
    const oneCard = document.querySelectorAll('.quest-trackers .quest-tracker').length === 1 && !document.getElementById('quest-tracker-side');
    const collapsed = { cardVisible: !card.hidden, bodyHidden: body.hidden, expanded: head.getAttribute('aria-expanded'), stored: localStorage.getItem('tao-tracker-collapsed') };
    head.click();
    const expanded = { bodyHidden: body.hidden, expanded: head.getAttribute('aria-expanded'), stored: localStorage.getItem('tao-tracker-collapsed'), sideRow: document.getElementById('qt-side-name').textContent, more: document.getElementById('qt-more').textContent };
    head.click();
    const collapsedAgain = body.hidden && localStorage.getItem('tao-tracker-collapsed') === '1';
    head.click();
    document.getElementById('qt-open').click();
    const journalOpened = document.getElementById('journal-backdrop').classList.contains('open') && ui.currentJournalTab === 'main';
    window.__TAO_RPG__.closeJournal();
    ui.setTrackerCollapsed(true);
    return { oneCard, collapsed, expanded, collapsedAgain, journalOpened };
  });
  out.splitTracker = splitTracker;

  // ---- 3.3 + 5.2: Main-line step advance toast with existing giver portrait ----
  await ev(() => {
    const ui = window.__TAO_UI__;
    ui.setTracker({
      line: '主線',
      name: '抵達蘭嶼',
      objective: '和椰油耆老聊聊船祭',
      warn: '',
      portrait: 'elder_yayo',
    });
  });
  await sleep(400);
  const advanceToast = await ev(() => {
    const el = document.getElementById('unlock-toast');
    const img = el.querySelector('.ut-portrait img');
    return {
      shown: el.classList.contains('show'),
      hasPortraitClass: el.classList.contains('has-portrait'),
      hasPortraitImg: !!img,
      portraitSrcOk: img ? img.src.includes('elder_yayo.webp') : false,
      portraitLoaded: img ? img.complete && img.naturalWidth > 0 : false,
      hasObjectiveText: (el.textContent ?? '').includes('和椰油耆老聊聊船祭'),
    };
  });
  out.advanceToast = advanceToast;

  // ---- 2.4: Three-way ground-trail control (自動 / 永遠開 / 關) + edge arrow untouched ----
  await ev(() => {
    window.__TAO_RPG__.v016.setGuide(true);
    window.__TAO_RPG__.openJournal();
  });
  await sleep(300);
  await ev(() => document.getElementById('nb-settings-btn')?.click());
  await sleep(300);
  // Trail toggles live on the 設定 detail page, not the settings list
  await ev(() => document.querySelector('#nb-list .nb-item[data-save="settings"]')?.click());
  await sleep(250);
  const trailSetting = await ev(() => {
    const nbBtns = [...document.querySelectorAll('#nb-detail .nb-set-trail [data-trail-mode]')].map((b) => ({
      mode: b.dataset.trailMode,
      label: b.textContent?.trim(),
    }));
    document.querySelector('.nb-set-trail [data-trail-mode="on"]')?.click();
    const storedOn = localStorage.getItem('tao-trail-mode');
    document.querySelector('.nb-set-trail [data-trail-mode="off"]')?.click();
    const storedOff = localStorage.getItem('tao-trail-mode');
    const guideStillOnWhenTrailOff = window.__TAO_RPG__.v016.guide().on === true;
    const helpBtnOffChecked = document.querySelector('#help-trail-mode [data-trail-mode="off"]')?.getAttribute('aria-checked') === 'true';
    document.querySelector('#help-trail-mode [data-trail-mode="auto"]')?.click();
    const storedAuto = localStorage.getItem('tao-trail-mode');
    window.__TAO_RPG__.closeJournal();
    return {
      hasThreeOptions: nbBtns.length === 3,
      labels: nbBtns.map((b) => b.label),
      storedOn,
      storedOff,
      storedAuto,
      guideStillOnWhenTrailOff,
      helpBtnOffChecked,
    };
  });
  out.trailSetting = trailSetting;

  // ---- 2.2: Mid-range guide distance label on tracker ----
  const guideDistance = await ev(() => {
    const ui = window.__TAO_UI__;
    ui.setGuideDistance(24);
    const el = document.getElementById('qt-dist');
    const mid = { visible: !el.hidden, text: el.textContent, isMid: el.classList.contains('is-mid') };
    ui.setGuideDistance(5);
    const near = { visible: !el.hidden, text: el.textContent, isNear: el.classList.contains('is-near') };
    ui.setGuideDistance(null);
    const cleared = el.hidden === true;
    return { mid, near, cleared };
  });
  out.guideDistance = guideDistance;

  // ---- 2.3: Tracked target name popup auto-hides ----
  await ev(() => window.__TAO_UI__.showTargetName('椰油耆老', 450));
  await sleep(100);
  const targetPopupShown = await ev(() => {
    const el = document.getElementById('target-name-pop');
    return {
      visible: !el.hidden && el.classList.contains('show'),
      text: document.getElementById('target-name-text')?.textContent ?? '',
    };
  });
  await sleep(750);
  const targetPopupHidden = await ev(() => {
    const el = document.getElementById('target-name-pop');
    return el.hidden === true && !el.classList.contains('show');
  });
  out.targetNamePopup = { ...targetPopupShown, autoHid: targetPopupHidden };

  // ---- 5.6: Waiting badge (「等待」 + night / day / season label) on tracker ----
  const waitingBadge = await ev(() => {
    const ui = window.__TAO_UI__;
    ui.setTrackerWaiting('night');
    const wEl = document.getElementById('qt-wait');
    const wTag = wEl.querySelector('.qt-wait-tag')?.textContent ?? '';
    const wLab = document.getElementById('qt-wait-label')?.textContent ?? '';
    const night = { visible: !wEl.hidden, tag: wTag, label: wLab, kind: wEl.dataset.waitKind };

    ui.setTrackerWaiting('spring');
    const season = { visible: !wEl.hidden, label: document.getElementById('qt-wait-label')?.textContent ?? '', kind: wEl.dataset.waitKind };

    ui.setTrackerWaiting(null);
    const cleared = wEl.hidden === true;

    // Also auto-detects from TrackerVM.warn (time window) without duplicating .qt-warn
    ui.setTracker({
      line: '主線',
      name: '夜間觀星',
      objective: '晚上到海邊集合',
      warn: '要等晚上再來吧。',
    });
    const sw = document.getElementById('qt-wait');
    const fromWarn = {
      visible: !sw.hidden,
      label: document.getElementById('qt-wait-label')?.textContent ?? '',
      kind: sw.dataset.waitKind,
      warnDeduped: document.getElementById('qt-warn').hidden === true,
    };
    return { night, season, cleared, fromWarn };
  });
  out.waitingBadge = waitingBadge;

  return out;
});
