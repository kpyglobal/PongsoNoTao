// S3 UI regression check (3.1, 5.7, 6.5, 3.4, 3.5).
// Run `npm run build` first, then `node scripts/checks/s3-ui.mjs`.
import { withGame } from './_lib.mjs';

await withGame('s3-ui', 4192, async (page, ev) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // Unlock a few side quests + a recipe so all 4 tabs have rich live data
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.completeQuest?.('Q01');
    g.completeQuest?.('Q02');
    // r6-p1: side quests unlock in batches now (tiers); Q03 / Q04 open the few side quests the picker swap test needs
    g.completeQuest?.('Q03');
    g.completeQuest?.('Q04');
    g.unlockRecipe?.('rc-boiled-taro');
    localStorage.removeItem('tao-active-side-quest');
    g.openJournal();
  });
  await sleep(450);

  // ---- 3.1: Four-tab notebook (6-9 cells/page, <= 1 line of text per cell, details on tap, reopen state) ----
  const fourTab = await ev(() => {
    const tabs = [...document.querySelectorAll('#journal-tabs [data-tab]')].map((b) => ({
      id: b.dataset.tab,
      label: b.textContent?.trim(),
    }));
    const hasGear = !!document.getElementById('nb-settings-btn');
    const mainCells = [...document.querySelectorAll('#nb-list .nb-cell')];
    const mainSingleLine = mainCells.every((c) => {
      const t = c.querySelector('.nb-cell-t');
      if (!t) return false;
      const r = t.getBoundingClientRect();
      return r.height > 0 && r.height <= 28;
    });
    // Tap second cell and confirm detail updates
    mainCells[1]?.click();
    const detailFilled = (document.getElementById('nb-detail')?.textContent ?? '').trim().length > 10;
    const selectedMainKey = mainCells[1]?.dataset.key ?? '';
    return {
      tabCount: tabs.length,
      tabIds: tabs.map((t) => t.id),
      hasGear,
      mainCellsOnPage: mainCells.length,
      mainInRange: mainCells.length >= 6 && mainCells.length <= 9,
      mainSingleLine,
      detailFilled,
      selectedMainKey,
    };
  });

  // Locked / unmet people must use the silhouette art class, never a recognizable portrait
  await ev(() => document.querySelector('#journal-tabs [data-tab="main"]')?.click());
  await sleep(200);
  await ev(() => document.querySelector('.nb-filter-btn')?.click());
  await sleep(200);
  await ev(() => document.querySelector('.qf[data-qf="locked"]')?.click());
  await sleep(250);
  const lockedPortraits = await ev(() => {
    const lockedCells = [...document.querySelectorAll('#nb-list .nb-cell.st-locked')];
    return {
      lockedCellCount: lockedCells.length,
      lockedUseSilhouette: lockedCells.length > 0
        && lockedCells.every((c) => !!c.querySelector('.nb-cell-art.is-silhouette')),
      lockedNonePortrait: lockedCells.every((c) => !c.querySelector('.nb-cell-art.is-portrait')),
    };
  });
  await ev(() => document.querySelector('.qf[data-qf="all"]')?.click());
  await sleep(200);

  // Switch to encyclopedia (codex) tab, verify image grid & recipe dish art
  await ev(() => document.querySelector('#journal-tabs [data-tab="codex"]')?.click());
  await sleep(300);
  const codexCheck = await ev(() => {
    const cells = [...document.querySelectorAll('#nb-list .nb-cell')];
    const singleLine = cells.every((c) => {
      const t = c.querySelector('.nb-cell-t');
      return t ? t.getBoundingClientRect().height <= 28 : false;
    });
    document.querySelector('#nb-list .nb-chip[data-chip="dish"]')?.click();
    return {
      allCellsOnPage: cells.length,
      inRange: cells.length >= 6 && cells.length <= 9,
      singleLine,
    };
  });
  await sleep(200);
  const codexDish = await ev(() => {
    const cell = document.querySelector('#nb-list .nb-cell[data-key="dish:rc-boiled-taro"]');
    cell?.click();
    const img = document.querySelector('#nb-detail .nd-dish-img');
    return {
      foundDishCell: !!cell,
      hasDishDetailImg: !!img,
      dishSrcMatch: img ? img.src.includes('dish-rc-boiled-taro.webp') : false,
    };
  });

  // Close and reopen notebook: must remember codex tab and selected dish
  await ev(() => window.__TAO_RPG__.closeJournal());
  await sleep(250);
  await ev(() => window.__TAO_RPG__.openJournal());
  await sleep(350);
  const reopenRemembered = await ev(() => ({
    tab: window.__TAO_UI__.currentJournalTab,
    detailKey: document.querySelector('#nb-detail .nb-detail-in')?.dataset.key ?? '',
  }));

  out.fourTabNotebook = {
    ...fourTab,
    ...lockedPortraits,
    codex: { ...codexCheck, ...codexDish },
    reopenRemembered: reopenRemembered.tab === 'codex' && reopenRemembered.detailKey === 'dish:rc-boiled-taro',
  };

  // ---- 6.5: Unshot album spots show poster-soft silhouettes (pre-generated WebP files, with canvas fallback) ----
  await ev(() => document.querySelector('#journal-tabs [data-tab="album"]')?.click());
  await sleep(700);
  const silhouettes = await ev(async () => {
    const silImgs = [...document.querySelectorAll('#nb-list .nb-cell-art.is-silhouette:not(.is-person) .nb-cell-img')];
    await Promise.all(silImgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, 4000);
      });
    }));
    const ready = silImgs.filter((img) =>
      img.classList.contains('is-sil-ready')
      && img.complete && img.naturalWidth > 0
      && (
        (img.dataset.silhouette === 'asset' && img.src.includes('assets/cards/silhouettes/'))
        || (img.dataset.silhouette === 'generated' && img.src.startsWith('data:image/png;base64,'))
      ));
    const cellsOnPage = document.querySelectorAll('#nb-list .nb-cell').length;
    const noDataUrlInStorage = Object.keys(localStorage).every((k) => !(localStorage.getItem(k) ?? '').includes('data:image/'));
    return {
      cellsOnPage,
      inRange: cellsOnPage >= 6 && cellsOnPage <= 9,
      unshotCount: silImgs.length,
      readyCount: ready.length,
      allReady: silImgs.length > 0 && ready.length === silImgs.length,
      usesAssetFiles: ready.some((img) => img.dataset.silhouette === 'asset' && img.src.includes('assets/cards/silhouettes/')),
      strength: silImgs[0]?.dataset.silhouetteStrength ?? '',
      noDataUrlInStorage,
    };
  });
  out.albumSilhouettes = silhouettes;

  // Unphotographed album spots have no visited/discovered save field, so they stay locked: ？？？, not the place name
  const lockedNames = await ev(() => {
    const cells = [...document.querySelectorAll('#nb-list .nb-cell.st-locked')];
    const labels = cells.map((c) => (c.querySelector('.nb-cell-t')?.textContent ?? '').trim());
    const detailTitle = (document.querySelector('#nb-detail .nd-title')?.textContent ?? '').trim();
    const detailKicker = (document.querySelector('#nb-detail .nd-kicker')?.textContent ?? '').trim();
    const detailAlt = [...document.querySelectorAll('#nb-detail .alb-sil-img')].map((img) => img.alt);
    return {
      cellCount: cells.length,
      allQuestionMarks: labels.length > 0 && labels.every((s) => s === '？？？'),
      labels: [...new Set(labels)],
      detailTitle,
      detailKickerNamesPlace: /岩|山|灣|港|部落|村|湖|池/.test(detailTitle + detailKicker),
      detailAltOk: detailAlt.every((a) => a === '？？？' || a === ''),
    };
  });
  out.albumLockedNames = lockedNames;


  // ---- 5.7: Grouped album + completion reward display (story / card / lookout) ----
  await ev(() => {
    const ui = window.__TAO_UI__;
    ui.setCollectionsSnapshot({
      groups: [
        {
          id: 'test-complete-group',
          title: '海岸奇岩',
          category: 'photo',
          completed: true,
          items: [
            { id: 'ps_p01', name: '紅頭岩', spot: 'ps_p01', collected: true },
            { id: 'ps_p02', name: '鯉魚岩', spot: 'ps_p02', collected: true },
          ],
          reward: {
            kind: 'story',
            id: 'elder_rock_story',
            title: '奇岩的長輩故事',
            detail: '長輩講起過去搭拼板舟繞過紅頭岩的記憶。',
            portrait: 'elder_yayo',
          },
        },
        {
          id: 'test-partial-group',
          title: '日出與夜色',
          category: 'photo',
          items: [
            { id: 'ps_p09', name: '雙獅岩的星空', spot: 'ps_p09', collected: false },
            { id: 'ps_p13', name: '東清灣日出', spot: 'ps_p13', collected: false },
          ],
          reward: {
            kind: 'lookout',
            id: 'lookout_sky',
            title: '高處觀景台',
            detail: '俯瞰整片海岸。',
            spot: 'ps_p04',
          },
        },
      ],
    });
  });
  await sleep(250);
  const albumGroups = await ev(() => {
    const chips = [...document.querySelectorAll('#nb-list .nb-chip')].map((c) => c.dataset.chip);
    const bar = document.querySelector('#nb-list .alb-group-bar');
    const reward = bar?.querySelector('.alb-reward');
    const unlocked = !!reward?.classList.contains('is-unlocked');
    const rewardKind = reward?.dataset.rewardKind ?? '';
    bar?.querySelector('.alb-reward-btn')?.click();
    const detailHasStory = (document.getElementById('nb-detail')?.textContent ?? '').includes('奇岩的長輩故事');
    // Restore default album snapshot
    window.__TAO_UI__.setCollectionsSnapshot(null);
    return {
      groupCount: chips.length,
      completeFlag: bar?.dataset.complete === '1',
      unlocked,
      rewardKind,
      detailHasStory,
    };
  });
  out.albumGroupsAndRewards = albumGroups;

  // ---- 3.4: Single-active side-quest picker ----
  await ev(() => document.querySelector('#journal-tabs [data-tab="side"]')?.click());
  await sleep(300);
  const sidePicker = await ev(() => {
    const ui = window.__TAO_UI__;
    ui.clearActiveSideQuest();
    const shortListCount = document.querySelectorAll('#nb-list .nb-cell').length;
    const giverAvatars = document.querySelectorAll('#nb-list .nb-giver-strip .nb-giver-ava').length;
    const cells = [...document.querySelectorAll('#nb-list .nb-cell')];
    const firstId = cells[0]?.dataset.qid ?? '';
    const secondId = cells[1]?.dataset.qid ?? '';

    // Pick first side quest via detail action button
    cells[0]?.click();
    document.querySelector('#nb-detail [data-side-pick]')?.click();
    const afterPick1 = {
      activeId: ui.getActiveSideQuestId(),
      pickedCells: document.querySelectorAll('#nb-list .nb-cell[data-picked="1"]').length,
      slotId: document.getElementById('side-active-slot')?.dataset.activeSide ?? '',
    };

    // Switch to second side quest: must still have strictly 1 active
    document.querySelector(`#nb-list .nb-cell[data-qid="${secondId}"]`)?.click();
    document.querySelector('#nb-detail [data-side-pick]')?.click();
    const afterPick2 = {
      activeId: ui.getActiveSideQuestId(),
      pickedCells: document.querySelectorAll('#nb-list .nb-cell[data-picked="1"]').length,
      slotId: document.getElementById('side-active-slot')?.dataset.activeSide ?? '',
    };

    // Clear active side quest
    document.querySelector('#side-active-slot [data-side-clear]')?.click();
    const afterClear = {
      activeId: ui.getActiveSideQuestId(),
      pickedCells: document.querySelectorAll('#nb-list .nb-cell[data-picked="1"]').length,
    };

    return {
      shortListInRange: shortListCount >= 1 && shortListCount <= 6,
      hasGiverPortraits: giverAvatars > 0,
      firstPickOk: !!firstId && afterPick1.activeId === firstId && afterPick1.pickedCells === 1 && afterPick1.slotId === firstId,
      switchKeepsSingleActive: !!secondId && afterPick2.activeId === secondId && afterPick2.pickedCells === 1 && afterPick2.slotId === secondId,
      clearOk: afterClear.activeId === null && afterClear.pickedCells === 0,
    };
  });
  out.sideQuestPicker = sidePicker;

  // ---- 3.5: Page-flip animation + reduced-motion fallback ----
  await ev(() => document.querySelector('#journal-tabs [data-tab="main"]')?.click());
  await sleep(200);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  const normalFlip = await ev(() => {
    const nextBtn = document.querySelector('#nb-pager .nb-pg.next');
    nextBtn?.click();
    const jr = document.getElementById('journal');
    const spread = jr?.querySelector('.nb-spread');
    return {
      hasNextBtn: !!nextBtn,
      mode: jr?.dataset.flipMode ?? '',
      dir: jr?.dataset.lastFlipDir ?? '',
      hasFlipClass: !!spread?.classList.contains('nb-flip-next'),
    };
  });
  await sleep(300);

  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const reducedFlip = await ev(() => {
    const prevBtn = document.querySelector('#nb-pager .nb-pg.prev');
    prevBtn?.click();
    const jr = document.getElementById('journal');
    const spread = jr?.querySelector('.nb-spread');
    return {
      hasPrevBtn: !!prevBtn,
      mode: jr?.dataset.flipMode ?? '',
      dir: jr?.dataset.lastFlipDir ?? '',
      hasReducedClass: !!spread?.classList.contains('nb-flip-reduced'),
      no3dFlipClass: !spread?.classList.contains('nb-flip-prev') && !spread?.classList.contains('nb-flip-next'),
    };
  });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await ev(() => window.__TAO_RPG__.closeJournal());

  out.pageFlip = { normalFlip, reducedFlip };

  return out;
});
