// playfix r2 F8 + F11: (1) an interact key tapped and released between two frames still opens the talk (edge on keydown);
// (2) Esc closes a conversation; (3) a dialogue language chip does not keep Space / Enter; (4) Tao-only mode on a line
// without Tao says so. Desktop 1280x800, live loop. Fails (exit 1) on any miss.
import { withMobileGame, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('input-dialogue');

await withMobileGame(Number(process.env.PORT || 8924), DESKTOP, async ({ page, ev }) => {
  const near = async () => ev(() => {
    const g = window.__TAO_RPG__;
    g.closeAll();
    const npc = g.npcSys.actors.find((a) => a.def.role !== 'passerby' && a.interactId);
    g.teleport(npc.x + 1.0, npc.z + 0.4);
    g.placeNpc(npc.def.id, npc.x, npc.z);
    return npc.def.id;
  });
  await near();
  await sleep(500);
  // (1) keydown + keyup while the loop is stopped: both land between two frames
  await ev(() => window.__TAO_RPG__.pauseSim(true));
  await page.keyboard.down('KeyE');
  await page.keyboard.up('KeyE');
  await ev(() => window.__TAO_RPG__.pauseSim(false));
  await page.waitForFunction(() => window.__TAO_RPG__.mode() === 'dialogue', { timeout: 6000 }).catch(() => {});
  t.ok('(1) a tap on E between frames opens the conversation', (await ev(() => window.__TAO_RPG__.mode())) === 'dialogue');
  // (3) language chip: click EN, then Space must advance (or close) the conversation
  const left0 = await ev(() => window.__TAO_RPG__.dialogueLeft());
  if (left0 >= 2) {
    await page.click('#dlg-lang-toggle button[data-dlg-lang="en"]').catch(() => {});
    await page.keyboard.press('Space');
    await sleep(300);
    const left1 = await ev(() => window.__TAO_RPG__.dialogueLeft());
    t.ok('(3) Space advances after clicking a language chip', left1 < left0, `${left0} -> ${left1}`);
  } else console.log('note: first NPC line was the only line, chip focus case skipped');
  // (4) Tao-only on a line with no Tao text: the note shows
  const note = await ev(() => {
    const g = window.__TAO_RPG__;
    if (g.mode() !== 'dialogue') { g.talkTo(g.npcSys.actors.find((a) => a.def.role !== 'passerby').def.id); }
    g.setLang('tao');
    return new Promise((r) => setTimeout(() => {
      const n = document.getElementById('dlg-note');
      const tao = document.getElementById('dlg-tao')?.textContent?.trim();
      r({ hidden: n?.hidden, text: n?.textContent ?? '', hasTao: !!tao });
    }, 300));
  });
  if (note.hasTao) console.log('note: this line has Tao text; Tao-only note not expected here');
  else t.ok('(4) Tao-only note shown for a line without Tao', note.hidden === false && /還沒有族語台詞/.test(note.text), JSON.stringify(note));
  await ev(() => window.__TAO_RPG__.setLang('zh'));
  // (2) Esc closes the conversation
  await page.keyboard.press('Escape');
  await sleep(400);
  t.ok('(2) Esc closes the conversation', (await ev(() => window.__TAO_RPG__.mode())) === 'explore' && (await ev(() => window.__TAO_RPG__.dialogueLeft())) === 0);
  // (5) Esc folds the 選單 panel
  await ev(() => window.__TAO_UI__.setCamDrawer(true));
  t.ok('(5) menu panel opens', await ev(() => window.__TAO_UI__.isCamDrawerOpen()));
  await page.keyboard.press('Escape');
  await sleep(200);
  t.ok('(5) Esc closes the 選單 panel', !(await ev(() => window.__TAO_UI__.isCamDrawerOpen())));
  t.done();
});
