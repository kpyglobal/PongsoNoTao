// Ceremonial portraits check (DRAFT art, Tao community review pending; content/ceremonial.json, src/systems/ceremonial.ts).
// No event: normal portraits everywhere. Each forced event: ceremonial portrait key / URL for NPCs (a child included) and both
// player roles, in the dialogue box, the party bar and the notebook. Silhouettes (locked people) still win. Every mapped file loads.
// Run `npm run build` first, then `node scripts/checks/ceremonial.mjs` (UPDATE_BASELINE=1 or --update refreshes the baseline).
import { withGame } from './_lib.mjs';

if (process.argv.includes('--update')) process.env.UPDATE_BASELINE = '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await withGame('ceremonial', 4196, async (page, ev) => {
  const out = {};
  const dlgSrc = () => ev(() => document.querySelector('#dlg-portrait img')?.getAttribute('src') ?? null);
  const stem = (u) => (u ? u.replace(/^.*\/assets\//, 'assets/') : u);
  const closeDlg = () => ev(() => {
    const g = window.__TAO_RPG__;
    for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) {
      g.closeAll();
      if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); }
    }
  });
  const talk = async (id) => {
    await ev((i) => window.__TAO_RPG__.talkTo(i), id);
    await sleep(500);
    const s = await dlgSrc();
    await closeDlg();
    await sleep(150);
    return stem(s);
  };

  // ---- the data
  out.events = await ev(() => window.__TAO_RPG__.ceremonial.events());
  out.keyCount = await ev(() => window.__TAO_RPG__.ceremonial.keys().length);

  // ---- no event: normal portraits
  out.noEvent = await ev(() => {
    const c = window.__TAO_RPG__.ceremonial;
    return { active: c.active(), elder: c.npc('elder_yayo', 'elder_yayo'), player: c.player('m', 'local') };
  });
  out.normalDialogue = { elder: await talk('elder_yayo'), child: await talk('villager_yayo_c') };
  out.normalPlayer = await ev(() => window.__TAO_RPG__.portrait());

  // ---- each event forced
  out.forced = {};
  const urls = new Set();
  for (const id of out.events) {
    await ev((e) => window.__TAO_RPG__.ceremonial.setForce(e), id);
    const r = {};
    r.active = await ev(() => window.__TAO_RPG__.ceremonial.active());
    r.keys = await ev(() => {
      const c = window.__TAO_RPG__.ceremonial;
      return {
        elder: c.npc('elder_yayo', 'elder_yayo'),
        child: c.npc('villager_yayo_c', 'boy'),
        iraraleyElder: c.npc('elder_f_iraraley', 'elder_f_iraraley'),
        // a shared base face with the wrong npc id keeps the normal portrait; unknown NPCs (no ceremonial file) too
        noFile: c.npc('teacher_yayo', 'teacher_yayo'),
        playerM: c.player('m', 'local'),
        playerF: c.player('f', 'local_f'),
        playerOutfit: c.player('m', 'local_trad'),
        traveller: c.player('t', 'visitor_m'),
      };
    });
    r.dialogue = { elder: await talk('elder_yayo'), child: await talk('villager_yayo_c'), iraraley: await talk('elder_f_iraraley') };
    // withGame pauses the sim loop; the party bar only redraws on a running quest frame, so let a few frames run
    await ev(() => window.__TAO_RPG__.pauseSim?.(false));
    const f0 = await ev(() => window.__TAO_RPG__.renderInfo().frame);
    await page.waitForFunction((f) => window.__TAO_RPG__.renderInfo().frame > f + 4, { timeout: 90000, polling: 200 }, f0);
    await sleep(1800); // headless runs ~2 fps; the party bar redraws on the next quest frame
    await ev(() => window.__TAO_RPG__.pauseSim?.(true));
    r.protagonist = await ev(() => window.__TAO_RPG__.portrait());
    r.party = await ev(() => [...document.querySelectorAll('#party-bar img')].map((i) => i.getAttribute('src')?.replace(/^.*\/assets\//, 'assets/')));
    out.forced[id] = r;
    for (const k of Object.values(r.keys)) if (k.startsWith('ceremonial:')) urls.add(k);
  }

  // ---- forced "none" beats the game; a null/undefined force goes back to following the game
  await ev(() => window.__TAO_RPG__.ceremonial.setForce(null));
  out.forceNone = await ev(() => ({ active: window.__TAO_RPG__.ceremonial.active(), elder: window.__TAO_RPG__.ceremonial.npc('elder_yayo', 'elder_yayo') }));
  await ev(() => window.__TAO_RPG__.ceremonial.setForce(undefined));
  out.followGame = await ev(() => window.__TAO_RPG__.ceremonial.active());
  // the game itself: season events follow the clock
  out.seasons = {};
  for (const s of ['meyvanwa', 'rayon', 'teyteyka', 'manoyotoyon', 'off']) {
    await ev((x) => window.__TAO_RPG__.setSeason(x), s);
    out.seasons[s] = await ev(() => window.__TAO_RPG__.ceremonial.active());
  }
  await ev(() => window.__TAO_RPG__.setSeason('rayon'));

  // ---- notebook: unlocked giver cells use the ceremonial portrait, locked (unmet) cells stay silhouettes with the normal art
  await ev(() => window.__TAO_RPG__.ceremonial.setForce('meyvanwa'));
  await ev(() => { const g = window.__TAO_RPG__; g.completeQuest?.('Q01'); g.completeQuest?.('Q02'); g.openJournal(); });
  await sleep(350);
  await ev(() => document.querySelector('#journal-tabs [data-tab="main"]')?.click());
  await sleep(200);
  await ev(() => document.querySelector('#nb-list .nb-filter-btn')?.click());
  await ev(() => document.querySelector('#nb-list [data-qf="all"]')?.click());
  await sleep(250);
  const nbRead = () => ev(() => {
    const cells = [...document.querySelectorAll('#nb-list .nb-cell')];
    return cells.map((c) => ({ locked: c.classList.contains('st-locked'), sil: !!c.querySelector('.nb-cell-art.is-silhouette'), src: c.querySelector('img')?.getAttribute('src') ?? '' }));
  });
  const all = await nbRead();
  const open = all.filter((x) => !x.locked);
  await ev(() => document.querySelector('#nb-list [data-qf="locked"]')?.click());
  await sleep(250);
  const lockedCells = await nbRead();
  out.notebook = {
    unlockedCells: open.length > 0,
    unlockedAnyCeremonial: open.some((x) => x.src.includes('portraits-ceremonial')),
    unlockedNotSilhouette: open.every((x) => !x.sil),
    lockedCells: lockedCells.length > 0,
    lockedAllSilhouette: lockedCells.every((x) => x.sil),
    lockedNeverCeremonial: lockedCells.every((x) => !x.src.includes('portraits-ceremonial')),
  };
  await ev(() => { const g = window.__TAO_RPG__; g.closeJournal(); g.ceremonial.setForce(undefined); });

  // ---- every mapped file loads (HTTP 200)
  out.files = await ev(async () => {
    const c = window.__TAO_RPG__.ceremonial;
    const bad = [];
    for (const k of c.keys()) {
      const r = await fetch(c.url('ceremonial:' + k));
      if (!r.ok) bad.push(k);
    }
    const normal = await fetch(c.url('elder_yayo'));
    return { total: c.keys().length, bad, normalOk: normal.ok };
  });
  out.distinctCeremonialKeys = urls.size;
  return out;
});
