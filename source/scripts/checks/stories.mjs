// S4 7.1 / 7.4 regression: story paper data API. A quest story becomes readable once opened (needs a UI listener), a claimed
// collection story reward is listed as a placeholder, get() hides locked stories, and the seen set survives a save.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withGame } from './_lib.mjs';

// content side: every step.story exists, bodies line up, and the Tao-language lines are untouched (hash in the baseline)
const CONTENT = new URL('../../content/', import.meta.url).pathname;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const storyDefs = JSON.parse(fs.readFileSync(path.join(CONTENT, 'stories.json'), 'utf8')).stories;
const storyIds = new Set(storyDefs.map((s) => s.id));
const stepStories = [];
const storyOwner = {}; // story id -> quest ids whose steps give it
let curQuest = null;
const tao = [];
const scan = (o, f) => {
  if (Array.isArray(o)) return o.forEach((x) => scan(x, f));
  if (!o || typeof o !== 'object') return;
  if (typeof o.id === 'string' && Array.isArray(o.steps)) curQuest = o.id;
  if (typeof o.story === 'string' && ('kind' in o || 'lines' in o)) { stepStories.push(o.story); (storyOwner[o.story] ??= []).push(curQuest); }
  if (typeof o.tao === 'string') tao.push(`${path.relative(CONTENT, f)}\t${o.tao}`);
  for (const v of Object.values(o)) scan(v, f);
};
for (const f of walk(CONTENT).filter((x) => x.endsWith('.json') && /(quests|dialogue)/.test(x))) scan(JSON.parse(fs.readFileSync(f, 'utf8')), f);
const contentSide = {
  storyIds: [...storyIds],
  storyOwner,
  missingStories: stepStories.filter((s) => !storyIds.has(s)),
  bodyMismatch: storyDefs.filter((s) => s.body.zh.length !== s.body.en.length).map((s) => s.id),
  badIllustrationSlot: storyDefs.flatMap((s) => s.illustrations.filter((i) => i.after < 0 || i.after >= s.body.zh.length).map((i) => `${s.id}/${i.id}`)),
  // players must never see a raw slot id as an illustration caption
  rawIdCaption: storyDefs.flatMap((s) => s.illustrations.filter((i) => [i.alt, i.caption].some((t) => t && [t.zh, t.en].some((x) => x && (x.trim().toLowerCase() === i.id.toLowerCase() || /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/i.test(x.trim()))))).map((i) => `${s.id}/${i.id}`)),
  taoLineCount: tao.length,
  taoHash: crypto.createHash('sha1').update(tao.join('\n')).digest('hex'),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await withGame('stories', 8894, async (_page, ev) => {
  // quest popups of a story step (song card, toasts) wait until the paper is closed: never on top of it
  await ev(() => window.__TAO_RPG__.skipArrival?.());
  await ev(() => { const g = window.__TAO_RPG__; for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) { g.closeAll(); if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); } } });
  const snap = () => ev(() => ({
    paper: !!document.querySelector('.story-paper:not([hidden])') && window.__TAO_UI__.isStoryOpen(),
    song: !!document.getElementById('song-card'),
    toast: document.getElementById('unlock-toast')?.className ?? '',
    toastText: document.getElementById('unlock-toast')?.textContent ?? '',
    pending: window.__TAO_UI__.pendingPopupCount,
  }));
  const pop = {};
  // A2 (song s01): finishing it no longer gives the 「分享」 story card (it comes with IR-F3 好月份分享)
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.questEngine.forceDone('M4');
    g.closeAll();
    g.startQuest('A2', 2);
    g.questEngine.startSide('A2');
    for (let i = 0; i < 8 && g.questEngine.active.get('A2') < 2; i++) { if (!g.runStep('A2', { fitWhen: true }).ok) break; }
  });
  await sleep(9000);
  await ev(() => { const g = window.__TAO_RPG__; g.runStep('A2', { fitWhen: true }); });
  await sleep(300);
  pop.a2DoneNow = await ev(() => window.__TAO_RPG__.questEngine.done.has('A2'));
  pop.a2NoStory = (({ paper }) => ({ paper }))(await snap());
  pop.a2StoryListed = await ev(() => window.__TAO_RPG__.stories.list().some((x) => x.id === 'story:sharing-the-catch' && !x.placeholder));
  await ev(() => { document.getElementById('song-card')?.remove(); window.__TAO_RPG__.closeAll(); });
  // IR-F3 (story on the last step): popups of the story step wait until the paper is closed
  await ev(() => {
    const g = window.__TAO_RPG__;
    g.questEngine.forceDone('IR-F2');
    g.closeAll();
    g.fitWhen('IR-F3');
    g.startQuest('IR-F3', 4);
    g.questEngine.startSide('IR-F3');
    for (let i = 0; i < 8 && g.questEngine.active.get('IR-F3') < 4; i++) { if (!g.runStep('IR-F3', { fitWhen: true }).ok) break; }
  });
  await sleep(9000);
  await ev(() => { const g = window.__TAO_RPG__; g.fitWhen('IR-F3'); g.runStep('IR-F3', { fitWhen: true }); });
  await sleep(300);
  pop.f3Open = await snap();
  pop.f3DoneNow = await ev(() => window.__TAO_RPG__.questEngine.done.has('IR-F3'));
  await ev(() => window.__TAO_UI__.closeStory());
  await sleep(300);
  pop.f3Closed = await snap();
  await ev(() => document.getElementById('song-card')?.remove());
  // re-reading from the notebook never completes a quest and shows no popups
  await ev(() => window.__TAO_RPG__.stories.reopen('story:sharing-the-catch'));
  await sleep(200);
  pop.reopen = (({ paper, song, pending }) => ({ paper, song, pending }))(await snap());
  await ev(() => window.__TAO_UI__.closeStory());
  await sleep(200);
  pop.reopenClosed = (({ paper, song, pending }) => ({ paper, song, pending }))(await snap());
  const popup = pop;
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    const S = g.stories;
    const C = g.collections;
    const out = {};
    out.sameGlobal = window.__TAO_STORIES__ === S;
    // Game wires a story-paper listener at boot; this check first covers the no-UI path
    S.onOpen = undefined;
    S.onFirstRead = undefined;
    S.reset();
    out.contentIds = S.list().map((e) => e.id);
    S.add({
      id: 'story:test',
      title: { zh: '測試故事', en: 'Test story' },
      body: { zh: ['一', '二'], en: ['one', 'two'] },
      narrator: '@host',
      illustrations: [{ id: 'ill1', after: 0, alt: { zh: '圖', en: 'picture' } }],
      source: 'quest',
    });
    out.listBefore = S.list().map((e) => e.id);
    out.getLocked = S.get('story:test');
    out.openNoUi = S.open('story:test'); // no listener: caller keeps its normal dialogue
    out.hasPaperNoUi = S.hasPaper;
    const opened = [];
    const first = [];
    S.onOpen = (s) => opened.push(s.id);
    S.onFirstRead = (s) => first.push(s.id);
    out.hasPaper = S.hasPaper;
    out.openUi = S.open('story:test');
    S.open('story:test');
    out.opened = opened;
    out.first = first;
    out.listAfter = S.list();
    out.getSeen = S.get('story:test')?.body.zh.length;
    out.openUnknown = S.open('story:nope');
    out.reopen = S.reopen('story:test');
    // save round trip
    const j = JSON.parse(JSON.stringify(S.toJSON()));
    S.reset();
    out.afterReset = S.list().length;
    S.load(j);
    out.afterLoad = S.list().map((e) => e.id);
    S.load({ seen: ['story:unknown', 3] });
    out.badLoad = S.list().length;
    S.load(undefined);
    out.noField = S.list().length;
    // a claimed elder-story reward joins the collection as a placeholder
    C.reset();
    const grp = C.snapshot().groups.find((x) => x.id === 'photos-villages');
    out.rewardId = grp.reward.id;
    out.rewardBefore = S.list().map((e) => e.id);
    for (const it of grp.items) C.record(grp.kind, it.id);
    out.rewardUnclaimed = S.list().map((e) => e.id);
    C.claim('photos-villages');
    out.rewardAfter = S.list().map((e) => `${e.id}:${e.source}:${e.placeholder}`);
    out.rewardGet = (() => {
      const s = S.get(grp.reward.id);
      return s ? { zh: s.title.zh, paras: s.body.zh.length } : null;
    })();
    out.rewardReopen = S.reopen(grp.reward.id);
    // Q07's rules step: with a story paper listening, completing the step opens story:island-rules (no UI: plain lines)
    S.reset();
    out.q07Story = g.questEngine.get('Q07').steps.map((s) => s.story ?? null);
    return out;
  });
  return { content: contentSide, popup, ...out };
});

