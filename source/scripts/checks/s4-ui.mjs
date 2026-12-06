// S4 UI regression check (item 0 wiring leftovers, 7.1 story paper, 7.2 storyteller, 7.3 tap-reveal & reduced motion, 7.4 notebook stories).
// Run `npm run build` first, then `node scripts/checks/s4-ui.mjs` (pass `--update` or UPDATE_BASELINE=1 to refresh baseline).
import { withGame } from './_lib.mjs';

if (process.argv.includes('--update')) process.env.UPDATE_BASELINE = '1';

await withGame('s4-ui', 4194, async (page, ev) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- Item 0: S3 wiring leftovers (hide P-quest collection items; adapt __TAO_RPG__.collections.snapshot) ----
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.completeQuest?.('Q01');
    g.completeQuest?.('Q02');
    g.openJournal();
  });
  await sleep(350);

  const wiring = await ev(() => {
    // Expand filters and click "全部" to make sure P-quests never sneak into the quest log
    document.querySelector('#nb-list .nb-filter-btn')?.click();
    document.querySelector('#nb-list [data-qf="all"]')?.click();
    const cells = [...document.querySelectorAll('#nb-list .nb-cell')];
    const hasPhotoPQuest = cells.some((c) => /^P\d+/i.test(c.dataset.qid ?? ''));

    // Test logic-shape __TAO_RPG__.collections.snapshot() adapter
    const rpg = window.__TAO_RPG__;
    const prevCol = rpg.collections;
    const mockSnap = {
      groups: [
        {
          id: 'mock-north',
          kind: 'photos',
          name: { zh: '北岸風景', en: 'North coast' },
          items: [
            { id: 'ps_p01', found: true },
            { id: 'ps_p02', found: false },
          ],
          complete: false,
          reward: { kind: 'elder-story', id: 'story_harbor_welcome', name: { zh: '北岸長輩故事' } },
        },
      ],
    };
    rpg.collections = { snapshot: () => mockSnap };
    window.__TAO_UI__.setCollectionsSnapshot(mockSnap);
    document.querySelector('#journal-tabs [data-tab="album"]')?.click();
    const adaptedHeading = document.querySelector('#nb-list .alb-gb-name')?.textContent?.trim() ?? '';
    const adaptedCount = document.querySelector('#nb-list .alb-gb-count')?.textContent?.trim() ?? '';
    if (prevCol === undefined) delete rpg.collections;
    else rpg.collections = prevCol;
    window.__TAO_UI__.setCollectionsSnapshot(prevCol?.snapshot?.() ?? null);
    return {
      noPhotoPQuestInLog: !hasPhotoPQuest,
      adaptedLogicCollections: adaptedHeading === '北岸風景' && adaptedCount === '1 / 2',
    };
  });
  out.s3WiringLeftovers = wiring;
  await ev(() => window.__TAO_RPG__.closeJournal());
  await sleep(200);

  // ---- Story art wiring: open real story:island-rules, verify painted webp loads & honors `after` positions ----
  const realStoryArt = await ev(async () => {
    const g = window.__TAO_RPG__;
    const opened = !!g.stories.open('story:island-rules');
    window.__TAO_UI__.revealStoryAll?.();
    const imgs = [...document.querySelectorAll('#sp-flow .sp-illus-img')];
    await Promise.all(imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, 4000);
      });
    }));
    const blocks = [...document.querySelectorAll('#sp-flow .sp-block')];
    const order = blocks.map((b) => (b.classList.contains('sp-illus-slot') ? 'illus' : 'para'));
    const srcs = imgs.map((i) => i.getAttribute('src') ?? '');
    const allLoaded = imgs.length === 2 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    const res = {
      opened,
      storyId: document.getElementById('story-paper')?.dataset.storyId ?? '',
      illusCount: imgs.length,
      allLoaded,
      srcsMatch: srcs[0]?.includes('assets/stories/island-rules/island-rules_01.webp')
        && srcs[1]?.includes('assets/stories/island-rules/island-rules_02.webp'),
      orderMatchesAfter: order.join(',') === 'para,para,illus,para,para,illus,para',
    };
    window.__TAO_UI__.closeStory();
    g.stories.reset();
    return res;
  });
  out.storyArt = realStoryArt;

  // ---- 7.1 + 7.2 + 7.3: Story paper UI, storyteller portrait, dimmed backdrop, tap-to-reveal, reduced-motion ----

  // After logic+UI merge, Game wires the live stories API (list may be empty).
  // This check still needs a known 6-story fixture for paper + notebook UI.
  const installTestStories = (stories) => ev((list) => {
    const api = {
      list: () => list,
      get: (id) => list.find((s) => s.id === id) ?? null,
      onOpen: (cb) => {
        api._cb = cb;
        return () => { api._cb = null; };
      },
    };
    window.__TAO_UI__.setStoriesApi(api);
    return true;
  }, stories);

  const TEST_STORIES = [
    {
      id: 'story_harbor_welcome',
      title: { zh: '開元港的風向與潮水' },
      narrator: 'elder_yayo',
      body: ['靠岸之前，長輩總是先看海面的顏色與風的方向。', '剛踏上島嶼的人往往急著趕路。', '遇見正在工作的族人，先打聲招呼。'],
      illustrations: [{ spot: 'ps_p01', caption: '岸邊的岩石與海面' }],
    },
    {
      id: 'story_taro_water',
      title: { zh: '水芋田裡流動的山水' },
      narrator: 'villager_taro',
      body: ['順著山坡往下看，每一塊水芋田都連著細細的水路。'],
      illustrations: [{ spot: 'ps_p04' }],
    },
    {
      id: 'story_canoe_wood',
      title: { zh: '上山看樹與拼板舟' },
      narrator: 'elder_iraraley',
      body: ['造一艘拼板舟不是從海邊開始，而是從山裡的樹林開始。'],
      illustrations: [{ spot: 'ps_p09' }],
    },
    {
      id: 'story_dongqing_dawn',
      title: { zh: '東清灣的第一道光' },
      narrator: 'elder_iranmeylek',
      body: ['天還沒亮透，海面上就先亮起一條淡金色的線。', '白天的太陽升起後，海的顏色會從深藍轉成清透的綠。'],
      illustrations: [{ spot: 'ps_p13', caption: '東清灣的晨光' }],
    },
    {
      id: 'story_weaving_hands',
      title: { zh: '苧麻線與織布的節奏' },
      narrator: 'weaver_elder',
      body: ['從採下植物、取出纖維到曬乾捻線，織布前的準備往往比坐上織布機花上更多時間。'],
      illustrations: [{ spot: 'ps_p15' }],
    },
    {
      id: 'story_tide_gathering',
      title: { zh: '退潮時的礁岩與海菜' },
      narrator: 'elder_f_iranmeylek',
      body: ['退潮的時候，礁岩露出淺淺的水池。'],
      illustrations: [{ spot: 'ps_p20' }],
    },
  ];

  await installTestStories(TEST_STORIES);

  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);

  const openStub = await ev(() => {
    const ui = window.__TAO_UI__;
    const opened = ui.openStory('story_harbor_welcome');
    const bd = document.getElementById('story-paper-backdrop');
    const paper = document.getElementById('story-paper');
    const teller = document.getElementById('story-teller');
    const tellerImg = document.getElementById('sp-teller-img');
    const blocks = [...document.querySelectorAll('#sp-flow .sp-block')];
    const paras = document.querySelectorAll('#sp-flow .sp-para').length;
    const illus = document.querySelectorAll('#sp-flow .sp-illus-slot').length;
    return {
      opened,
      backdropOpen: !!bd?.classList.contains('open'),
      dimmed: !!bd?.classList.contains('is-dimmed'),
      phase: paper?.dataset.storyPhase ?? '',
      motion: paper?.dataset.storyMotion ?? '',
      blockCount: blocks.length,
      paras,
      illus,
      initiallyPartial: blocks.length > 1 && blocks[0]?.dataset.revealed === '1' && blocks[blocks.length - 1]?.dataset.revealed === '0',
      elderId: teller?.dataset.elderId ?? '',
      portraitKey: teller?.dataset.portraitKey ?? '',
      portraitMatches: tellerImg?.getAttribute('src')?.includes('elder_yayo.webp') ?? false,
      tellerNameNonEmpty: (document.getElementById('sp-teller-name')?.textContent ?? '').trim().length > 0,
    };
  });

  // 7.3 Tap on paper skips slow scroll and reveals all text + images at once without closing
  const tapReveal = await ev(() => {
    const vp = document.getElementById('sp-viewport');
    vp?.click();
    const paper = document.getElementById('story-paper');
    const blocks = [...document.querySelectorAll('#sp-flow .sp-block')];
    return {
      stillOpen: window.__TAO_UI__.isStoryOpen(),
      phaseAfterTap: paper?.dataset.storyPhase ?? '',
      skipUsed: paper?.dataset.skipUsed ?? '',
      allBlocksRevealed: blocks.length > 0 && blocks.every((b) => b.dataset.revealed === '1'),
    };
  });

  // 7.3 prefers-reduced-motion: opens fully revealed immediately, no slow scroll
  await ev(() => window.__TAO_UI__.closeStory());
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const reducedOpen = await ev(() => {
    window.__TAO_UI__.openStory('story_dongqing_dawn');
    const paper = document.getElementById('story-paper');
    const teller = document.getElementById('story-teller');
    const tellerImg = document.getElementById('sp-teller-img');
    const blocks = [...document.querySelectorAll('#sp-flow .sp-block')];
    const res = {
      motion: paper?.dataset.storyMotion ?? '',
      phase: paper?.dataset.storyPhase ?? '',
      skipUsed: paper?.dataset.skipUsed ?? '',
      allBlocksImmediate: blocks.length > 0 && blocks.every((b) => b.dataset.revealed === '1'),
      elderSwitched: teller?.dataset.elderId === 'elder_iranmeylek' && (tellerImg?.getAttribute('src')?.includes('elder_iranmeylek.webp') ?? false),
    };
    window.__TAO_UI__.closeStory();
    return res;
  });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);

  out.storyPaper = { openStub, tapReveal, reducedOpen };

  // ---- 7.1 + 7.2 Live API feature-detection (window.__TAO_STORIES__ with list / get / onOpen) ----
  const liveApiCheck = await ev(() => {
    let openListener = null;
    const customStories = [
      {
        id: 'live_s1',
        title: { zh: '朗島海風的故事', en: 'Story of Iraraley Sea Wind' },
        kicker: { zh: '朗島・女性長輩口述' },
        narrator: 'elder_f_iraraley',
        village: 'iraraley',
        body: ['第一段故事內容。', '第二段故事內容。', '第三段故事內容。'],
        illustrations: [{ spot: 'ps_p13', caption: '東清灣晨光' }],
      },
    ];
    window.__TAO_STORIES__ = {
      list: () => customStories,
      get: (id) => customStories.find((s) => s.id === id) ?? null,
      onOpen: (cb) => {
        openListener = cb;
        return () => {
          openListener = null;
        };
      },
    };
    window.__TAO_UI__.setStoriesApi(window.__TAO_STORIES__);
    openListener?.('live_s1');
    const paper = document.getElementById('story-paper');
    const teller = document.getElementById('story-teller');
    const tellerImg = document.getElementById('sp-teller-img');
    const res = {
      openedViaOnOpen: window.__TAO_UI__.isStoryOpen() && paper?.dataset.storyId === 'live_s1',
      titleMatched: (document.getElementById('sp-title')?.textContent ?? '') === '朗島海風的故事',
      elderMatched: teller?.dataset.elderId === 'elder_f_iraraley' && (tellerImg?.getAttribute('src')?.includes('elder_f_iraraley.webp') ?? false),
      listHookCount: window.__TAO_UI__.getStoriesList().length,
    };
    window.__TAO_UI__.closeStory();
    return res;
  });
  out.liveStoriesApi = liveApiCheck;
  await installTestStories(TEST_STORIES);

  // ---- 7.4: Notebook stories collection section (6-9 cells, <= 1 line/cell, details on tap, reopen story paper) ----
  await ev(() => {
    window.__TAO_RPG__.openJournal();
    document.getElementById('nb-stories-btn')?.click();
  });
  await sleep(300);

  const notebookStories = await ev(() => {
    const tab = window.__TAO_UI__.currentJournalTab;
    const cells = [...document.querySelectorAll('#nb-list .nb-cell')];
    const singleLine = cells.every((c) => {
      const t = c.querySelector('.nb-cell-t');
      if (!t) return false;
      const r = t.getBoundingClientRect();
      return r.height > 0 && r.height <= 28;
    });
    // Tap second story cell and reopen its story paper
    cells[1]?.click();
    const detailHasOpenBtn = !!document.querySelector('#nb-detail [data-story-open]');
    const clickedStoryId = cells[1]?.dataset.storyId ?? '';
    document.querySelector('#nb-detail [data-story-open]')?.click();
    const reopenedId = document.getElementById('story-paper')?.dataset.storyId ?? '';
    const reopenedOpen = window.__TAO_UI__.isStoryOpen();
    window.__TAO_UI__.closeStory();
    window.__TAO_RPG__.closeJournal();
    return {
      tab,
      cellsOnPage: cells.length,
      inRange: cells.length >= 6 && cells.length <= 9,
      singleLine,
      detailHasOpenBtn,
      reopenMatchesCell: reopenedOpen && !!clickedStoryId && reopenedId === clickedStoryId,
    };
  });
  out.notebookStories = notebookStories;

  return out;
});
