/**
 * S3 3.1: Unified Encyclopedia (圖鑑) tab rendered as an image grid (6–9 cells/page, <= 1 line of text per cell).
 * Combines ingredients, recipes/dishes (with existing dish-*.webp art), items, outfits, observations,
 * Tao glossary words, and achievements into one scannable visual grid; details open on tap.
 */
import type { GameState } from '../core/state';
import type { GlossaryEntry, MilestoneEntry } from '../core/content';
import type { ItemDef, RecipeDef } from '../content/types';
import { codexCells, type CodexVM } from './codex';
import { CARD_ART, CARD_ICONS } from './cards';
import { h, nbMore, nbSource, nbTitle, stripInGameDisclaimers, type NbCell, type NbChip, type NbGridPage } from './notebookV2';

export type CodexCategoryId = 'all' | 'dish' | 'ingredient' | 'items' | 'outfit' | 'observe' | 'glossary' | 'milestone';

export interface EncyclopediaInput {
  state: GameState;
  glossary: GlossaryEntry[];
  ingredients: ItemDef[];
  recipes: RecipeDef[];
  milestones: MilestoneEntry[];
  codexVM: CodexVM | null;
  activeCat: CodexCategoryId;
  onSelectCat: (cat: CodexCategoryId) => void;
}

const CAT_DEFS: { id: CodexCategoryId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'dish', label: '料理' },
  { id: 'ingredient', label: '食材' },
  { id: 'items', label: '道具' },
  { id: 'outfit', label: '服裝' },
  { id: 'observe', label: '觀察' },
  { id: 'glossary', label: '族語' },
  { id: 'milestone', label: '成就' },
];

const tao = (s: string | undefined): string => (s ?? '').replace(/[\u0027\u02BC]/g, '\u2019');

function lockedDetail(box: HTMLElement, kicker: string, where = ''): void {
  nbTitle(box, kicker, '？？？');
  box.append(h('p', 'nd-body muted', '還沒見過。在島上向族人請教、採集或觀察後，就會記在這裡。'));
  if (where) box.append(h('p', 'nd-body muted', where));
}

export function buildEncyclopediaPage(inp: EncyclopediaInput): NbGridPage {
  const allCells: (NbCell & { cat: CodexCategoryId })[] = [];
  const usedDishIds = new Set<string>();
  const usedIngIds = new Set<string>();

  if (inp.codexVM) {
    const { cells } = codexCells(inp.codexVM);
    for (const c of cells) {
      const cat: CodexCategoryId =
        c.cat === 'dish'
          ? 'dish'
          : c.cat === 'ingredient'
            ? 'ingredient'
            : c.cat === 'outfit'
              ? 'outfit'
              : c.cat === 'observe'
                ? 'observe'
                : 'items';
      if (cat === 'dish') usedDishIds.add(c.key.replace(/^dish:/, ''));
      if (cat === 'ingredient') usedIngIds.add(c.key.replace(/^item:/, ''));
      allCells.push({
        key: c.key,
        cat,
        title: c.name,
        mark: c.known ? 'done' : 'locked',
        art: c.known ? c.icon : undefined,
        artStyle: 'icon',
        crestText: c.name.slice(0, 1),
        badge: c.badge ?? (c.known && c.n !== null && c.n > 0 ? `×${Math.min(c.n, 99)}` : undefined),
        data: { cat: c.cat, codexKey: c.key },
        render: (box) => {
          if (cat === 'dish' && c.known) {
            const rid = c.key.replace(/^dish:/, '');
            const rec = inp.recipes.find((r) => r.id === rid);
            if (rec) {
              const fig = h('figure', 'nd-dish');
              const img = document.createElement('img');
              img.className = 'nd-dish-img';
              img.src = CARD_ART.dish(rec.id);
              img.alt = rec.name.zh;
              img.decoding = 'async';
              img.draggable = false;
              img.onerror = () => fig.remove();
              fig.append(img);
              box.append(fig);
            }
          }
          c.detail(box);
        },
      });
    }
  } else {
    // Fallback if codexVM is not attached yet
    for (const r of inp.recipes) {
      usedDishIds.add(r.id);
      const have = inp.state.recipes.has(r.id);
      allCells.push({
        key: `dish:${r.id}`,
        cat: 'dish',
        title: r.name.zh,
        mark: have ? 'done' : 'locked',
        art: have ? CARD_ART.dish(r.id) : undefined,
        artStyle: 'icon',
        data: { cat: 'dish', recipeId: r.id },
        render: (box) => {
          if (!have) return lockedDetail(box, '傳統食譜');
          nbTitle(box, r.clinicNote ? '傳統食譜｜衛生所筆記' : '傳統食譜', r.name.zh, tao(r.name.tao));
          const fig = h('figure', 'nd-dish');
          const img = document.createElement('img');
          img.className = 'nd-dish-img';
          img.src = CARD_ART.dish(r.id);
          img.alt = r.name.zh;
          img.decoding = 'async';
          img.draggable = false;
          img.onerror = () => fig.remove();
          fig.append(img);
          box.append(fig, h('p', 'nd-body', stripInGameDisclaimers(r.steps)));
          box.append(nbMore(r.clinicNote ? '營養與健康（衛生所筆記）' : '營養', [h('p', 'nd-body', stripInGameDisclaimers(r.nutrition))]));
        },
      });
    }
    for (const ing of inp.ingredients) {
      usedIngIds.add(ing.id);
      const have = inp.state.ingredients.has(ing.id);
      allCells.push({
        key: `item:${ing.id}`,
        cat: 'ingredient',
        title: ing.name.zh,
        mark: have ? 'done' : 'locked',
        art: have ? CARD_ART.icon(ing.id) : undefined,
        artStyle: 'icon',
        data: { cat: 'ingredient' },
        render: (box) => {
          if (!have) return lockedDetail(box, '傳統食材');
          nbTitle(box, '傳統食材', ing.name.zh, tao(ing.name.tao));
          if (ing.nutrition) box.append(h('div', 'nd-label', '營養'), h('p', 'nd-body', stripInGameDisclaimers(ing.nutrition)));
        },
      });
    }
  }

  // Glossary words (visual Tao calligraphy tile + 1-line Chinese gloss)
  for (const e of inp.glossary) {
    const have = inp.state.glossary.has(e.id);
    const matchedItem = inp.codexVM?.card.items
      ? [...inp.codexVM.card.items.values()].find((it) => it.name.tao && it.name.tao.trim().toLowerCase() === e.tao.trim().toLowerCase())
      : undefined;
    const hasWordArt = CARD_ICONS.has(e.id);
    allCells.push({
      key: `word:${e.id}`,
      cat: 'glossary',
      title: e.zh,
      mark: have ? 'done' : 'locked',
      art: have ? (hasWordArt ? CARD_ART.icon(e.id) : (matchedItem ? CARD_ART.icon(matchedItem.id) : undefined)) : undefined,
      artStyle: have && (hasWordArt || matchedItem) ? 'icon' : 'crest',
      crestText: have ? tao(e.tao).slice(0, 8) : '？',
      data: { cat: 'glossary', wordId: e.id },
      render: (box) => {
        if (!have) return lockedDetail(box, '族語詞卡', '多和各部落的長輩聊聊；把圖鑑卡帶去椰油的族語老師那裡，也會學到新的詞。');
        nbTitle(box, `族語詞卡${e.category ? `｜${e.category}` : ''}`, tao(e.tao));
        if (hasWordArt) {
          const fig = h('figure', 'nd-dish');
          const img = document.createElement('img');
          img.className = 'nd-dish-img';
          img.src = CARD_ART.illus(e.id);
          img.alt = e.zh;
          img.decoding = 'async';
          img.draggable = false;
          img.onerror = () => fig.remove();
          fig.append(img);
          box.append(fig);
        }
        box.append(h('div', 'nd-zh', e.zh), h('p', 'nd-body', stripInGameDisclaimers(e.detail)));
        const src = (e as GlossaryEntry & { source?: string }).source;
        if (src) box.append(nbSource(src));
      },
    });
  }

  // Achievements / milestones
  const visibleMilestones = inp.milestones.filter((m) => !m.hidden || inp.state.milestones.has(m.id));
  for (const m of visibleMilestones) {
    const have = inp.state.milestones.has(m.id);
    allCells.push({
      key: `ms:${m.id}`,
      cat: 'milestone',
      title: m.zh,
      mark: have ? 'done' : 'locked',
      artStyle: 'crest',
      crestText: have ? '★' : '？',
      data: { cat: 'milestone', milestoneId: m.id },
      render: (box) => {
        if (!have) return lockedDetail(box, '成就');
        nbTitle(box, '成就', m.zh, m.tao ? tao(m.tao) : undefined);
        box.append(h('p', 'nd-body', stripInGameDisclaimers(m.detail)));
      },
    });
  }

  const presentCats = new Set(allCells.map((c) => c.cat));
  const chips: NbChip[] = CAT_DEFS.filter((d) => d.id === 'all' || presentCats.has(d.id)).map((d) => ({
    id: d.id,
    label: d.label,
    active: inp.activeCat === d.id,
    onClick: () => inp.onSelectCat(d.id),
  }));

  const filtered = inp.activeCat === 'all' ? allCells : allCells.filter((c) => c.cat === inp.activeCat);
  const knownCount = filtered.filter((c) => c.mark !== 'locked').length;
  const bagCount = inp.codexVM ? inp.codexVM.inv.bag().length : 0;
  const sub = bagCount > 0 ? `收錄 ${knownCount} / ${filtered.length}｜背包 ${bagCount} 種` : `收錄 ${knownCount} / ${filtered.length}`;

  return {
    heading: '圖鑑',
    sub,
    chips,
    chipsStyle: 'pills',
    cells: filtered,
    empty: '這一頁還是空白的。',
  };
}
