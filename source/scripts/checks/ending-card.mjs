// playfix r3 N7: the year-end card after the main finale (Z1).
// Force the main line to Z1 with debug hooks, finish Z1: the card opens with numbers equal to the save, 繼續 closes it and
// the flag is set, a reload does not show it again, 年終回顧 in 設定 reopens it, and 尾聲 tracks the epilogue quest (N1).
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await withGame('ending-card', 8897, async (page, ev) => {
  const out = {};
  await ev(() => { const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); });
  // numbers that are not zero: some words, some photos
  await ev(() => {
    const g = window.__TAO_RPG__;
    for (const w of ['soli', 'alibangbang', 'kalang']) g.state.glossary.add(w);
    for (const p of ['ps_p01', 'ps_p02']) g.state.album.add(p);
  });
  // everything on the main line before Z1 (and its side prerequisites) is done
  await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    for (const q of E.byId.values()) if (q.line === 'main' && q.playable && q.id !== 'Z1') g.completeQuest(q.id);
    g.closeAll();
  });
  out.before = await ev(() => ({ card: window.__TAO_RPG__.endCard().open, status: window.__TAO_RPG__.questEngine.status(window.__TAO_RPG__.questEngine.get('Z1')) }));
  await ev(() => { const g = window.__TAO_RPG__; g.fitWhen('Z1'); g.runStep('Z1', { fitWhen: true }); });
  await sleep(1800);
  const readCard = () => ev(() => {
    const g = window.__TAO_RPG__;
    const nums = {};
    for (const li of document.querySelectorAll('#end-card .ec-stat')) nums[li.dataset.stat] = Number(li.querySelector('.ec-num').textContent);
    const bd = document.getElementById('end-card-backdrop');
    const r = document.getElementById('end-card').getBoundingClientRect();
    return {
      open: g.endCard().open, visible: !!bd && !bd.hidden, nums, data: g.endCard().data, seen: g.endCard().seen,
      epilogueBtn: !document.getElementById('ec-epilogue').hidden, title: document.getElementById('ec-title').textContent,
      fits: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1,
      z1Done: g.questEngine.done.has('Z1'),
      state: { words: g.state.glossary.size, photos: g.state.album.size, stories: g.stories.list().filter((e) => !e.placeholder).length, main: [...g.questEngine.byId.values()].filter((q) => q.line === 'main' && q.playable && g.questEngine.done.has(q.id)).length },
    };
  });
  out.card = await readCard();
  out.numbersMatch = ['main', 'side', 'stories', 'words', 'photos'].every((k) => out.card.nums[k] === out.card.data[k]);
  out.wordsAndPhotos = [out.card.nums.words, out.card.nums.photos];
  await ev(() => document.getElementById('ec-continue').click());
  await sleep(200);
  out.afterContinue = await ev(() => ({ open: window.__TAO_RPG__.endCard().open, seen: window.__TAO_RPG__.endCard().seen, hidden: document.getElementById('end-card-backdrop').hidden }));
  // saving still works with the card (and without it)
  out.saved = await ev(() => { window.__TAO_RPG__.saveNow(); return !!window.__TAO_RPG__.readSave(); });
  // reload: the card is not shown again
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 120000, polling: 250 });
  await ev(() => { const g = window.__TAO_RPG__; g.pauseSim?.(true); g.continueSave(); g.skipArrival?.(); g.closeAll(); });
  await sleep(2200);
  out.afterReload = await ev(() => ({ open: window.__TAO_RPG__.endCard().open, seen: window.__TAO_RPG__.endCard().seen, z1Done: window.__TAO_RPG__.questEngine.done.has('Z1') }));
  // reopen from 設定 (年終回顧) and take 尾聲
  await ev(() => window.__TAO_RPG__.openQuests?.());
  await ev(() => window.__TAO_UI__.openJournalTab('save'));
  await sleep(600);
  out.settingsBtn = await ev(() => !!document.querySelector('.nb-yearend-btn'));
  await ev(() => document.querySelector('.nb-yearend-btn')?.click());
  await sleep(300);
  out.reopened = await readCard();
  out.epilogueAvailable = out.reopened.epilogueBtn;
  await ev(() => document.getElementById('ec-epilogue')?.click());
  await sleep(400);
  out.epilogue = await ev(() => {
    const g = window.__TAO_RPG__;
    return { open: g.endCard().open, side: g.questEngine.sideStarted, tracked: g.questEngine.current?.()?.id ?? g.trackedQuest?.() ?? null };
  });
  out.pass = out.before.card === false && out.card.open && out.card.visible && out.card.z1Done && out.numbersMatch && out.card.nums.words === out.card.state.words && out.card.nums.photos === out.card.state.photos && out.card.nums.stories === out.card.state.stories && out.card.nums.main === out.card.state.main && out.card.seen
    && !out.afterContinue.open && out.afterContinue.hidden && out.afterContinue.seen && out.saved
    && !out.afterReload.open && out.afterReload.seen && out.afterReload.z1Done
    && out.settingsBtn && out.reopened.open && out.epilogueAvailable && !out.epilogue.open && out.epilogue.side === 'N1';
  console.log(out.pass ? 'PASS ending-card' : 'FAIL ending-card');
  if (!out.pass) process.exitCode = 1;
  return out;
});
