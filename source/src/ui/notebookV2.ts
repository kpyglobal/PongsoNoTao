/**
 * S3 3.1: Four-tab visual notebook module (主線 / 支線 / 相簿 / 圖鑑 + header utility ⚙ 設定與存檔).
 * - Left page: 6–9 visual cells per page (3×3 on desktop, 2×3 on compact/mobile), paged rather than scrolled.
 * - Each cell shows an image/portrait/silhouette/crest and at most ONE line of text; details open on tap.
 * - Remembers the last active tab, selected item, page number, and mobile detail state when reopened.
 */
import { assetUrl } from '../core/paths';
import { npcPortraitKey, portraitUrl } from '../systems/ceremonial';
import type { QuestCardVM } from './dom';

export type NbMark = 'active' | 'done' | 'locked' | 'none';
export type NotebookTabId = 'main' | 'side' | 'album' | 'codex' | 'stories' | 'save';
export type CellArtStyle = 'portrait' | 'icon' | 'thumb' | 'silhouette' | 'crest';

export interface NbCell {
  key: string;
  /** single-line cell label (clamped to 1 line in CSS) */
  title: string;
  mark: NbMark;
  /** label shown instead of ？？？ while the cell is locked (e.g. the song group is named from the start) */
  lockedLabel?: string;
  /** image URL for the cell tile (when absent, renders crestText or ？) */
  art?: string;
  artStyle?: CellArtStyle;
  /** fallback short glyph/word when art is absent or fails to load */
  crestText?: string;
  /** optional tiny corner pill (count / chapter tag; non-text or 1-3 chars) */
  badge?: string;
  /** greyed: cannot be done right now (the badge says when to come back) */
  dim?: boolean;
  /** extra data-* attributes on the cell button (e.g. data-qid, data-spot) */
  data?: Record<string, string>;
  tracked?: boolean;
  /** custom hook after cell DOM is created (e.g. async canvas silhouette injection) */
  onMount?: (artBox: HTMLElement, btn: HTMLButtonElement) => void;
  /** renders the right-page detail view when tapped */
  render: (box: HTMLElement) => void;
}

export interface NbChip {
  id: string;
  label: string;
  count?: string;
  portrait?: string;
  /** unmet giver: chip avatar is an ink silhouette, not a recognizable face */
  locked?: boolean;
  active: boolean;
  onClick: () => void;
}

export interface NbGridPage {
  heading: string;
  sub?: string;
  cells: NbCell[];
  /** optional filter chips above the grid (chapters, giver portraits, album groups, codex categories) */
  chips?: NbChip[];
  chipsStyle?: 'pills' | 'portraits';
  /** optional compact header block above the grid (e.g. active side-quest slot or album reward banner) */
  banner?: HTMLElement | null;
  /** optional element tucked under the grid (e.g. tucked quest filters) */
  tools?: HTMLElement | null;
  /** optional note in the heading block */
  note?: HTMLElement | null;
  empty?: string;
  preferKey?: string;
  /** override items per page (always clamped to 6..9) */
  perPage?: number;
}

/** Legacy list-page shape kept for the thin notebook.ts shim and settings/save tab */
export interface NbItem {
  key: string;
  title: string;
  tao?: string;
  mark: NbMark;
  data?: Record<string, string>;
  tracked?: boolean;
  render: (box: HTMLElement) => void;
}

export interface NbPage {
  heading: string;
  sub?: string;
  items: NbItem[];
  tools?: HTMLElement | null;
  note?: HTMLElement | null;
  empty?: string;
  preferKey?: string;
}

export type FlipDirection = 'next' | 'prev' | 'tab' | 'detail' | 'back';

export interface NotebookFlipHooks {
  onFlip?: (dir: FlipDirection, spread: HTMLElement, book: HTMLElement) => void;
}

const MARK_SYMBOL: Record<NbMark, string> = { active: '●', done: '✓', locked: '', none: '' };

export class NotebookV2 {
  private sel = new Map<string, string>();
  private pageNo = new Map<string, number>();
  private flipped = false;
  private tab = '';
  private last:
    | { mode: 'grid'; tab: string; pg: NbGridPage }
    | { mode: 'list'; tab: string; pg: NbPage }
    | null = null;
  private flipHooks: NotebookFlipHooks = {};

  constructor(
    private list: HTMLElement,
    private head: HTMLElement,
    private detail: HTMLElement,
    private book: HTMLElement,
    private pager: HTMLElement,
  ) {
    book.querySelector('#nb-back')?.addEventListener('click', () => this.flip(false, true));
    let t = 0;
    window.addEventListener('resize', () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        if (!this.last || !this.list.isConnected || this.list.clientHeight <= 0) return;
        this.pageNo.delete(this.last.tab);
        if (this.last.mode === 'grid') this.showGrid(this.last.tab, this.last.pg, false);
        else this.show(this.last.tab, this.last.pg, false);
      }, 180);
    });
  }

  setFlipHooks(hooks: NotebookFlipHooks): void {
    this.flipHooks = hooks;
  }

  private triggerFlip(dir: FlipDirection): void {
    const spread = this.book.querySelector<HTMLElement>('.nb-spread');
    if (spread) this.flipHooks.onFlip?.(dir, spread, this.book);
  }

  get isFlipped(): boolean {
    return this.flipped;
  }

  get activeTab(): string {
    return this.tab;
  }

  selectedKey(tab: string): string | undefined {
    return this.sel.get(tab);
  }

  flip(on: boolean, animate = false): void {
    const changed = this.flipped !== on;
    this.flipped = on;
    this.book.classList.toggle('flipped', on);
    if (animate && changed) this.triggerFlip(on ? 'detail' : 'back');
  }

  /** Reset mobile flip state when switching tabs (not when reopening the same tab). */
  resetFlip(): void {
    this.flip(false, false);
  }

  select(tab: string, key: string): void {
    this.sel.set(tab, key);
  }

  resetPage(tab: string): void {
    this.pageNo.delete(tab);
  }

  /** 3.1 rule: strictly 6–9 cells per page (9 on roomy desktop 3×3, 6 on compact/mobile 2×3). */
  private gridPerPage(preferred?: number, hasBanner = false, hasChips = false): number {
    if (preferred !== undefined) return Math.min(9, Math.max(6, preferred));
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw <= 720 || vh <= 540) return 6;
    if (hasBanner && hasChips && vh < 720) return 6;
    if (hasBanner) return 6;
    return 9;
  }

  /** Renders a 6–9 cell visual grid page (each cell has <= 1 line of text; details open on tap). */
  showGrid(tab: string, pg: NbGridPage, allowTabAnim = true): void {
    const tabChanged = tab !== this.tab;
    this.last = { mode: 'grid', tab, pg };
    if (tabChanged) {
      const hadTab = this.tab !== '';
      this.tab = tab;
      this.flip(false, false);
      if (allowTabAnim && hadTab) this.triggerFlip('tab');
    }

    // Heading
    const headingEl = h('h3', 'nb-heading', pg.heading);
    const headParts: HTMLElement[] = [headingEl];
    if (pg.sub) headParts.push(h('div', 'nb-sub', pg.sub));
    if (pg.note) headParts.push(pg.note);
    this.head.replaceChildren(...headParts);

    // Selection (preserve last selected cell on reopen)
    const cells = pg.cells;
    let key = this.sel.get(tab);
    if (!key || !cells.some((c) => c.key === key)) {
      key =
        pg.preferKey && cells.some((c) => c.key === pg.preferKey)
          ? pg.preferKey
          : cells.find((c) => c.mark !== 'locked')?.key ?? cells[0]?.key;
    }
    if (key) this.sel.set(tab, key);

    const per = this.gridPerPage(pg.perPage, !!pg.banner, !!pg.chips?.length);
    const pages = Math.max(1, Math.ceil(cells.length / per));
    let p = this.pageNo.get(tab);
    if (p === undefined) {
      const idx = cells.findIndex((c) => c.key === key);
      p = idx >= 0 ? Math.floor(idx / per) : 0;
    }
    p = Math.min(Math.max(0, p), pages - 1);
    this.pageNo.set(tab, p);

    const listNodes: HTMLElement[] = [];

    if (pg.banner) listNodes.push(pg.banner);

    if (pg.chips?.length) {
      const row = h('div', 'nb-chip-row');
      const strip = h('div', pg.chipsStyle === 'portraits' ? 'nb-giver-strip' : 'nb-chips');
      strip.setAttribute('role', 'tablist');
      for (const ch of pg.chips) {
        const b = h(
          'button',
          `${pg.chipsStyle === 'portraits' ? 'nb-giver-chip' : 'nb-chip'}${ch.active ? ' on' : ''}${ch.locked ? ' is-locked' : ''}`,
        ) as HTMLButtonElement;
        b.type = 'button';
        b.dataset.chip = ch.id;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(ch.active));
        if (ch.portrait) {
          const img = document.createElement('img');
          img.className = 'nb-giver-ava';
          img.src = resolvePortrait(ch.portrait);
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.draggable = false;
          img.onerror = () => img.remove();
          b.append(img);
        }
        b.append(h('span', 'nb-chip-label', ch.label));
        if (ch.count) b.append(h('span', 'nb-chip-n', ch.count));
        b.addEventListener('click', () => {
          this.pageNo.set(tab, 0);
          ch.onClick();
        });
        if (pg.chipsStyle !== 'portraits') {
          const face = h('span', 'nb-chip-face');
          face.append(...Array.from(b.childNodes));
          b.append(face);
        }
        strip.append(b);
      }
      row.append(strip);
      listNodes.push(row);
      const syncFade = (): void => {
        const start = strip.scrollLeft > 1;
        const end = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
        row.classList.toggle('is-clipped-start', start);
        row.classList.toggle('is-clipped-end', end);
      };
      const revealActive = (): void => {
        const active = strip.querySelector<HTMLElement>('.on, [aria-selected="true"]');
        if (!active) return;
        const a = active.getBoundingClientRect();
        const s = strip.getBoundingClientRect();
        const pad = 12;
        if (a.left < s.left + pad) strip.scrollLeft += a.left - s.left - pad;
        else if (a.right > s.right - pad) strip.scrollLeft += a.right - s.right + pad;
      };
      strip.addEventListener('scroll', syncFade, { passive: true });
      requestAnimationFrame(() => {
        revealActive();
        syncFade();
      });
    }

    const grid = h('div', `nb-grid cols-${per <= 6 ? '2' : '3'}`);
    grid.setAttribute('role', 'grid');
    grid.dataset.perPage = String(per);
    const slice = cells.slice(p * per, p * per + per);

    for (const c of slice) {
      const b = h(
        'button',
        `nb-cell nb-item st-${c.mark}${c.key === key ? ' on' : ''}${c.tracked ? ' tracked' : ''}${c.dim ? ' is-wait' : ''}`,
      ) as HTMLButtonElement;
      b.type = 'button';
      b.dataset.key = c.key;
      if (c.artStyle) b.dataset.art = c.artStyle;
      for (const [dk, dv] of Object.entries(c.data ?? {})) b.dataset[dk] = dv;

      const personSil = c.artStyle === 'silhouette' && !!c.art && /(?:^|\/)portraits(?:-ceremonial)?\//.test(c.art);
      const artBox = h('span', `nb-cell-art is-${c.artStyle ?? 'icon'}${personSil ? ' is-person' : ''}`);
      artBox.setAttribute('aria-hidden', 'true');
      if (c.art) {
        const img = document.createElement('img');
        img.className = 'nb-cell-img';
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.draggable = false;
        img.onerror = () => {
          img.remove();
          artBox.append(h('span', 'nb-cell-crest', c.mark === 'locked' ? '？' : (c.crestText ?? c.title.slice(0, 1))));
        };
        img.src = c.art;
        artBox.append(img);
      } else {
        artBox.append(h('span', 'nb-cell-crest', c.mark === 'locked' ? '？' : (c.crestText ?? c.title.slice(0, 1))));
      }
      if (c.badge) artBox.append(h('span', 'nb-cell-badge', c.badge));
      if (c.mark !== 'none' && MARK_SYMBOL[c.mark]) {
        const mk = h('span', 'nb-mark nb-cell-mark', MARK_SYMBOL[c.mark]);
        mk.setAttribute('aria-label', c.mark === 'active' ? '進行中' : c.mark === 'done' ? '完成' : '未解鎖');
        artBox.append(mk);
      }
      b.append(artBox);

      // Strictly ONE line of text per cell
      const label = h('span', 'nb-cell-t nb-t', c.mark === 'locked' ? (c.lockedLabel ?? '？？？') : c.title);
      b.append(label);

      b.addEventListener('click', () => {
        this.sel.set(tab, c.key);
        grid.querySelectorAll('.nb-cell.on').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.renderCellDetail(c);
        this.flip(true, true);
      });
      c.onMount?.(artBox, b);
      grid.append(b);
    }

    if (!cells.length) {
      grid.classList.add('is-empty');
      grid.append(h('div', 'nb-empty', pg.empty ?? '這一頁還是空白的。'));
    }

    listNodes.push(grid);
    if (pg.tools) listNodes.push(pg.tools);
    this.list.replaceChildren(...listNodes);

    // Pager
    this.renderPager(tab, p, pages, (nextP, dir) => {
      this.pageNo.set(tab, nextP);
      this.triggerFlip(dir);
      this.showGrid(tab, pg, false);
    });

    const cur = cells.find((c) => c.key === key);
    if (cur) this.renderCellDetail(cur);
    else this.detail.replaceChildren();
  }

  /** Legacy list rendering (used by Settings/Save utility view and Notebook shim). */
  show(tab: string, pg: NbPage, allowTabAnim = true): void {
    const tabChanged = tab !== this.tab;
    this.last = { mode: 'list', tab, pg };
    if (tabChanged) {
      const hadTab = this.tab !== '';
      this.tab = tab;
      this.flip(false, false);
      if (allowTabAnim && hadTab) this.triggerFlip('tab');
    }

    const headingEl = h('h3', 'nb-heading', pg.heading);
    const parts: HTMLElement[] = [headingEl];
    if (pg.sub) parts.push(h('div', 'nb-sub', pg.sub));
    if (pg.note) parts.push(pg.note);
    this.head.replaceChildren(...parts);

    const items = pg.items;
    let key = this.sel.get(tab);
    if (!key || !items.some((i) => i.key === key)) {
      key =
        pg.preferKey && items.some((i) => i.key === pg.preferKey)
          ? pg.preferKey
          : items.find((i) => i.mark !== 'locked')?.key ?? items[0]?.key;
    }
    if (key) this.sel.set(tab, key);

    const ul = document.createElement('ul');
    ul.className = 'nb-items';
    this.list.replaceChildren(ul);
    if (pg.tools) this.list.append(pg.tools);
    const per = 8;
    const pages = Math.max(1, Math.ceil(items.length / per));
    let p = this.pageNo.get(tab);
    if (p === undefined) {
      const idx = items.findIndex((i) => i.key === key);
      p = idx >= 0 ? Math.floor(idx / per) : 0;
    }
    p = Math.min(Math.max(0, p), pages - 1);
    this.pageNo.set(tab, p);

    for (const it of items.slice(p * per, p * per + per)) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `nb-item st-${it.mark}${it.key === key ? ' on' : ''}${it.tracked ? ' tracked' : ''}`;
      b.dataset.key = it.key;
      for (const [k, v] of Object.entries(it.data ?? {})) b.dataset[k] = v;
      const t = h('span', 'nb-t', it.mark === 'locked' ? '？？？' : it.title);
      b.append(t);
      if (it.tao && it.mark !== 'locked') {
        const tao = h('span', 'nb-tao', it.tao);
        tao.lang = 'tao';
        b.append(tao);
      }
      const m = h('span', 'nb-mark', MARK_SYMBOL[it.mark]);
      m.setAttribute('aria-label', it.mark === 'active' ? '進行中' : it.mark === 'done' ? '完成' : it.mark === 'locked' ? '未解鎖' : '');
      b.append(m);
      b.addEventListener('click', () => {
        this.sel.set(tab, it.key);
        this.list.querySelectorAll('.nb-item.on').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.renderItemDetail(it);
        this.flip(true, true);
      });
      li.append(b);
      ul.append(li);
    }
    if (!items.length) ul.append(h('li', 'nb-empty', pg.empty ?? '這一頁還是空白的。'));

    this.renderPager(tab, p, pages, (nextP, dir) => {
      this.pageNo.set(tab, nextP);
      this.triggerFlip(dir);
      this.show(tab, pg, false);
    });

    const cur = items.find((i) => i.key === key);
    if (cur) this.renderItemDetail(cur);
    else this.detail.replaceChildren();
  }

  showCustom(
    tab: string,
    fill: (p: { head: HTMLElement; list: HTMLElement; pager: HTMLElement; detail: HTMLElement; flip: (on: boolean) => void }) => void,
  ): void {
    this.last = null;
    if (tab !== this.tab) {
      const hadTab = this.tab !== '';
      this.tab = tab;
      this.flip(false, false);
      if (hadTab) this.triggerFlip('tab');
    }
    fill({ head: this.head, list: this.list, pager: this.pager, detail: this.detail, flip: (on) => this.flip(on, true) });
  }

  private renderPager(
    _tab: string,
    p: number,
    pages: number,
    onGo: (nextP: number, dir: 'next' | 'prev') => void,
  ): void {
    this.pager.replaceChildren();
    if (pages <= 1) return;
    const prev = h('button', 'nb-pg prev', '‹') as HTMLButtonElement;
    prev.type = 'button';
    prev.setAttribute('aria-label', '上一頁');
    prev.disabled = p === 0;
    const next = h('button', 'nb-pg next', '›') as HTMLButtonElement;
    next.type = 'button';
    next.setAttribute('aria-label', '下一頁');
    next.disabled = p >= pages - 1;
    const n = h('span', 'nb-pg-n', `${p + 1} / ${pages}`);
    prev.addEventListener('click', () => onGo(p - 1, 'prev'));
    next.addEventListener('click', () => onGo(p + 1, 'next'));
    this.pager.append(prev, n, next);
  }

  private renderCellDetail(c: NbCell): void {
    const box = h('div', `nb-detail-in st-${c.mark}`);
    box.dataset.key = c.key;
    c.render(box);
    this.detail.replaceChildren(box);
    this.detail.scrollTop = 0;
  }

  private renderItemDetail(it: NbItem): void {
    const box = h('div', `nb-detail-in st-${it.mark}`);
    box.dataset.key = it.key;
    it.render(box);
    this.detail.replaceChildren(box);
    this.detail.scrollTop = 0;
  }
}

/* ---------- Main-line chapters & Side-quest giver grouping ---------- */

export interface MainChapterDef {
  id: string;
  label: string;
  portrait: string;
  match: (q: QuestCardVM) => boolean;
}

export const MAIN_CHAPTERS: MainChapterDef[] = [
  {
    id: 'open',
    label: '初訪島嶼',
    portrait: 'elder_yayo',
    match: (q) => /^Q0|^K\d/.test(q.id),
  },
  {
    id: 'lang',
    label: '族語入門',
    portrait: 'teacher_yayo',
    match: (q) => /^X\d/.test(q.id),
  },
  {
    id: 'daily',
    label: '潮汐與水芋',
    portrait: 'villager_taro',
    match: (q) => /^I\d|^R\d|^V\d|^MS\d/.test(q.id),
  },
  {
    id: 'tatala',
    label: '拼板舟',
    portrait: 'elder_iraraley',
    match: (q) => /^T\d/.test(q.id),
  },
  {
    id: 'flyingfish',
    label: '飛魚季',
    portrait: 'elder_imorod',
    match: (q) => /^M\d|^F\d|^Z\d/.test(q.id),
  },
];

export function chapterForQuest(q: QuestCardVM): MainChapterDef {
  return MAIN_CHAPTERS.find((c) => c.match(q)) ?? MAIN_CHAPTERS[0];
}

export interface GiverGroupInfo {
  id: string;
  label: string;
  portrait: string;
}

/** Map a quest to an existing in-repo giver portrait + group label (zero new art). */
export function giverForQuest(q: QuestCardVM): GiverGroupInfo {
  const from = q.hint?.from ?? '';
  const giver = q.giver ?? '';
  const id = q.id;

  if (q.giverPortrait) {
    return {
      id: q.giverPortrait,
      label: q.giverNpcName || from || '部落長輩',
      portrait: q.giverPortrait,
    };
  }
  if (/族語老師/.test(from) || /^X\d/.test(id)) return { id: 'teacher_yayo', label: '族語老師', portrait: 'teacher_yayo' };
  if (/衛生所/.test(from) || /^CL|^NU/.test(id)) return { id: 'clinic_doctor', label: '衛生所', portrait: 'clinic_doctor' };
  if (/地質/.test(from) || /^G\d/.test(id)) return { id: 'geologist', label: '地質學家', portrait: 'geologist' };
  if (/租車/.test(from) || id === 'Q02') return { id: 'rental_owner', label: '租車行', portrait: 'rental_owner' };
  if (/開元港/.test(from) || /^I\d/.test(id)) return { id: 'harbor_staff', label: '開元港', portrait: 'harbor_staff' };
  if (/^KD/.test(id)) return { id: 'kid_quest_local', label: '部落小孩', portrait: 'kid_quest_local' };
  if (/^OF|^W\d/.test(id)) return { id: 'weaver_elder', label: '織布長輩', portrait: 'weaver_elder' };
  if (/^U\d/.test(id)) return { id: 'dive_coach', label: '潛水教練', portrait: 'dive_coach' };
  if (/^NT|^N\d/.test(id)) return { id: 'culture_worker', label: '文化同行', portrait: 'culture_worker' };
  if (/椰油/.test(from) || /^YY|^K3|^C\d/.test(id)) return { id: 'elder_yayo', label: '椰油', portrait: 'elder_yayo' };
  if (/東清/.test(from) || /^DQ|^K5/.test(id)) return { id: 'elder_iranmeylek', label: '東清', portrait: 'elder_iranmeylek' };
  if (/朗島/.test(from) || /^IR|^K4/.test(id)) return { id: 'elder_iraraley', label: '朗島', portrait: 'elder_iraraley' };
  if (/野銀/.test(from) || /^IV|^K6/.test(id)) return { id: 'elder_ivalino', label: '野銀', portrait: 'elder_ivalino' };
  if (/紅頭/.test(from) || /^HT|^K1/.test(id)) return { id: 'elder_imorod', label: '紅頭', portrait: 'elder_imorod' };
  if (/漁人/.test(from) || /^YR|^K2/.test(id)) return { id: 'villager_iratay', label: '漁人', portrait: 'villager_iratay' };
  if (/女|婦女/.test(giver) || /婦女/.test(from) || /^R\d|^FD/.test(id)) {
    return { id: 'elder_f_yayo', label: '女性長輩', portrait: 'elder_f_yayo' };
  }
  if (/主人家|長輩/.test(from)) return { id: 'elder_yayo', label: '主人家長輩', portrait: 'elder_yayo' };
  if (/村民|族人/.test(from)) return { id: 'villager_taro', label: '部落族人', portrait: 'villager_taro' };
  return { id: 'elder_yayo', label: '島嶼同行', portrait: 'elder_yayo' };
}

/** a giver cell / chip portrait: the ceremonial one during an event, but never for an unmet (locked) person: silhouettes win */
export function giverPortraitKey(gv: { id: string; portrait: string }, locked: boolean): string {
  return locked ? gv.portrait : npcPortraitKey(gv.id, gv.portrait);
}

export function resolvePortrait(keyOrUrl: string): string {
  if (keyOrUrl.startsWith('ceremonial:')) return portraitUrl(keyOrUrl);
  if (keyOrUrl.includes('/') || keyOrUrl.includes('.') || keyOrUrl.includes(':')) return keyOrUrl;
  return assetUrl(`assets/portraits/${keyOrUrl}.webp`);
}

/* ---------- Small DOM builders shared across notebook tabs ---------- */

export function h(tag: string, cls = '', text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function nbTitle(box: HTMLElement, kicker: string, title: string, tao?: string): void {
  if (kicker) box.append(h('div', 'nd-kicker', kicker));
  box.append(h('h4', 'nd-title', title));
  if (tao) {
    const t = h('div', 'nd-tao', tao);
    t.lang = 'tao';
    box.append(t);
  }
}

export function nbMore(label: string, body: HTMLElement[]): HTMLElement {
  const wrap = h('div', 'nd-more');
  const b = h('button', 'nd-more-btn', label) as HTMLButtonElement;
  b.type = 'button';
  b.setAttribute('aria-expanded', 'false');
  const inner = h('div', 'nd-more-body');
  inner.hidden = true;
  inner.append(...body);
  b.addEventListener('click', () => {
    inner.hidden = !inner.hidden;
    b.setAttribute('aria-expanded', inner.hidden ? 'false' : 'true');
  });
  wrap.append(b, inner);
  return wrap;
}

export function nbSource(text: string): HTMLElement {
  const wrap = h('div', 'nd-src');
  const b = h('button', 'nd-src-btn', 'ⓘ 來源') as HTMLButtonElement;
  b.type = 'button';
  b.setAttribute('aria-label', '來源');
  const t = h('div', 'nd-src-text', text);
  t.hidden = true;
  b.addEventListener('click', () => {
    t.hidden = !t.hidden;
  });
  wrap.append(b, t);
  return wrap;
}

const DISCLAIMER_ZH = /還要請族人|請族人確認|待部落審閱|待確認|為暫定|族語名暫定|遊戲中?只呈現族人同意|待後續版本|音檔之後再加/;
const DISCLAIMER_EN =
  /still needs? checking with the community|still needs? explaining by the community|only shows what the community agrees|provisional\b|to be confirmed|to be reviewed|audio comes later|coming in a later version/i;
const hasDisclaimer = (s: string): boolean => DISCLAIMER_ZH.test(s) || DISCLAIMER_EN.test(s);

/** S1 1.4: strip prototype/review disclaimer clauses from in-game notebook and codex pages. */
export function stripInGameDisclaimers(text: string): string {
  const raw = text.trim();
  if (!raw || !hasDisclaimer(raw)) return raw;
  const isZh = /[\u3400-\u9fff]/.test(raw);
  const sentences = raw.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
  const kept: string[] = [];
  for (const sent of sentences) {
    if (!hasDisclaimer(sent)) {
      kept.push(sent);
      continue;
    }
    const endPunct = /[。！？.!?]$/.exec(sent)?.[0] ?? (isZh ? '。' : '.');
    const body = sent.replace(/[。！？.!?]+$/, '');
    const semiSep = isZh ? '；' : ';';
    const semiParts = body.split(semiSep).map((p) => p.trim()).filter(Boolean);
    const semiKept = semiParts.filter((p) => !hasDisclaimer(p));
    if (semiKept.length > 0 && semiKept.length < semiParts.length) {
      kept.push(`${semiKept.join(isZh ? '；' : '; ')}${endPunct}`);
      continue;
    }
    const commaSep = isZh ? '，' : ',';
    const commaParts = body.split(commaSep);
    if (commaParts.length > 1 && hasDisclaimer(commaParts[commaParts.length - 1])) {
      const head = commaParts.slice(0, -1).join(commaSep).trim();
      if (head && !hasDisclaimer(head)) {
        kept.push(`${head}${endPunct}`);
      }
    }
  }
  const out = kept.join(isZh ? '' : ' ').trim();
  return out || raw;
}
