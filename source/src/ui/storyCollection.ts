/**
 * S4 7.4: Notebook Stories Collection page (故事集).
 * Renders collected / unlocked stories as a 6–9 cell visual grid (strictly <= 1 line of text per cell),
 * details on tap, and a button to reopen the full Story Paper view.
 * Hooks directly to `stories.list()` when `window.__TAO_STORIES__` or `__TAO_RPG__.stories` exists.
 */
import { isEn } from './i18n';
import { CARD_ART } from './cards';
import { h, nbTitle, type NbCell, type NbChip, type NbGridPage } from './notebookV2';
import {
  buildStoryBlocks,
  normalizeIllustrations,
  pickStoryText,
  resolveIllustrationSrc,
  type StoryEntry,
} from './storyContract';
import { resolveStoryteller } from './storyteller';

export interface StoryCollectionInput {
  stories: StoryEntry[];
  activeFilter: string;
  onSelectFilter: (filterId: string) => void;
  onOpenStory: (story: StoryEntry) => void;
}

const VILLAGE_LABELS: Record<string, { zh: string; en: string }> = {
  yayo: { zh: '椰油', en: 'Yayo' },
  iraraley: { zh: '朗島', en: 'Iraraley' },
  iranmeylek: { zh: '東清', en: 'Iranmeylek' },
  ivalino: { zh: '野銀', en: 'Ivalino' },
  imorod: { zh: '紅頭', en: 'Imorod' },
  iratay: { zh: '漁人', en: 'Iratay' },
};

function villageLabel(v: string): string {
  const rec = VILLAGE_LABELS[v.toLowerCase()];
  if (!rec) return v;
  return isEn() ? rec.en : rec.zh;
}

function storyExcerpt(story: StoryEntry): string {
  const blocks = buildStoryBlocks(story);
  const firstPara = blocks.find((b) => b.kind === 'para');
  if (!firstPara) return '';
  const text = isEn() && firstPara.en ? firstPara.en : (firstPara.zh || firstPara.en || '');
  return text.length > 76 ? `${text.slice(0, 75)}……` : text;
}

function renderStoryDetail(box: HTMLElement, story: StoryEntry, onOpenStory: (s: StoryEntry) => void): void {
  const unlocked = story.unlocked !== false;
  const teller = resolveStoryteller(story);
  const kicker = pickStoryText(story.kicker) || '長輩故事';

  if (!unlocked) {
    nbTitle(box, kicker, '？？？');
    box.append(h('p', 'nd-body muted', '還沒聽過這篇故事。多和島上的長輩聊聊，聽完後就會收進這裡。'));
    return;
  }

  const title = pickStoryText(story.title) || story.id;
  nbTitle(box, kicker, title);

  const tellerRow = h('div', 'sc-teller-row');
  const ava = document.createElement('img');
  ava.className = 'sc-teller-ava';
  ava.src = teller.portraitUrl;
  ava.alt = teller.name;
  ava.decoding = 'async';
  ava.draggable = false;
  ava.onerror = () => ava.remove();
  tellerRow.append(ava, h('span', 'sc-teller-label', `說書人｜${teller.name}`));
  box.append(tellerRow);

  const firstIllus = normalizeIllustrations(story)[0];
  const illSrc = firstIllus ? resolveIllustrationSrc(firstIllus) : null;
  if (illSrc) {
    const fig = h('figure', 'sc-detail-illus');
    const img = document.createElement('img');
    img.className = 'sc-detail-img';
    img.src = illSrc;
    img.alt = pickStoryText(firstIllus.alt) || title;
    img.decoding = 'async';
    img.draggable = false;
    img.onerror = () => fig.remove();
    fig.append(img);
    const cap = pickStoryText(firstIllus.caption);
    if (cap) fig.append(h('figcaption', 'sc-detail-cap', cap));
    box.append(fig);
  }

  const excerpt = storyExcerpt(story);
  if (excerpt) {
    box.append(h('p', 'nd-body sc-excerpt', excerpt));
  }

  const actions = h('div', 'sc-actions');
  const openBtn = h('button', 'btn-primary sc-open-btn', story.read ? '重看故事' : '展開故事紙') as HTMLButtonElement;
  openBtn.type = 'button';
  openBtn.dataset.storyOpen = story.id;
  openBtn.addEventListener('click', () => onOpenStory(story));
  actions.append(openBtn);
  box.append(actions);
}

export function buildStoriesPage(inp: StoryCollectionInput): NbGridPage {
  const all = inp.stories;
  const villages = new Map<string, number>();
  for (const s of all) {
    if (s.village) villages.set(s.village, (villages.get(s.village) ?? 0) + 1);
  }

  const chips: NbChip[] =
    villages.size > 1
      ? [
          {
            id: 'all',
            label: '全部故事',
            count: String(all.length),
            active: inp.activeFilter === 'all',
            onClick: () => inp.onSelectFilter('all'),
          },
          ...[...villages.entries()].map(([vid, count]) => {
            const iconId = vid.startsWith('v_') ? vid : `v_${vid}`;
            return {
              id: vid,
              label: villageLabel(vid),
              count: String(count),
              portrait: CARD_ART.icon(iconId),
              active: inp.activeFilter === vid,
              onClick: () => inp.onSelectFilter(vid),
            };
          }),
        ]
      : [];

  const filtered =
    inp.activeFilter === 'all' || !villages.has(inp.activeFilter)
      ? all
      : all.filter((s) => s.village === inp.activeFilter);

  const cells: NbCell[] = filtered.map((story) => {
    const unlocked = story.unlocked !== false;
    const teller = resolveStoryteller(story);
    const title = pickStoryText(story.title) || story.id;
    return {
      key: `story:${story.id}`,
      title,
      mark: !unlocked ? 'locked' : story.read ? 'done' : 'active',
      art: teller.portraitUrl,
      artStyle: unlocked ? 'portrait' : 'silhouette',
      crestText: '故',
      data: { storyId: story.id, elder: teller.id, unlocked: unlocked ? '1' : '0' },
      render: (box) => renderStoryDetail(box, story, inp.onOpenStory),
    };
  });

  const unlockedCount = all.filter((s) => s.unlocked !== false).length;
  return {
    heading: '故事集',
    sub: all.length ? `已收錄 ${unlockedCount} / ${all.length} 篇` : '還沒有收錄長輩的故事',
    chips,
    chipsStyle: 'pills',
    cells,
    empty: '還沒有收錄長輩的故事。在島上和長輩聊聊，聽過的故事都會留在這裡。',
  };
}
