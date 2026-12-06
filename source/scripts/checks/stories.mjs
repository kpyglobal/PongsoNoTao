// S4 7.1 / 7.4 regression: story paper data API. A quest story becomes readable once opened (needs a UI listener), a claimed
// collection story reward is listed as a placeholder, get() hides locked stories, and the seen set survives a save.
import { withGame } from './_lib.mjs';

await withGame('stories', 8894, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const S = g.stories;
    const C = g.collections;
    const out = {};
    out.sameGlobal = window.__TAO_STORIES__ === S;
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
    return out;
  });
});
