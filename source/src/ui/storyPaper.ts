/**
 * S4 7.1: Story Paper UI.
 * Handwritten-feel parchment sheet with illustration frames and gentle auto-scrolling body reveal.
 * Hooks into `window.__TAO_STORIES__` or `window.__TAO_RPG__.stories` (list / get / onOpen),
 * with a clean fallback stub until the logic layer provides live story data.
 */
import { reducedMotion } from './fly';
import { isEn } from './i18n';
import {
  buildStoryBlocks,
  pickStoryText,
  resolveStoriesApi,
  type StoriesApi,
  type StoryBlock,
  type StoryEntry,
} from './storyContract';
import { resolveStoryteller } from './storyteller';
import { closeButton, onBackdropTap } from './panelClose';

export interface StoryPaperHost {
  root: HTMLElement;
  taoText: (s: string) => string;
  rememberFocus: () => void;
  restoreFocus: () => void;
  onVisibilityChange?: (open: boolean) => void;
}

export type StoryPaperPhase = 'closed' | 'scrolling' | 'revealed';

const REVEAL_STEP_MS = 850;
const SCROLL_PX_PER_SEC = 22;

export class StoryPaper {
  private backdrop: HTMLElement;
  private sheet: HTMLElement;
  private tellerEl: HTMLElement;
  private tellerImg: HTMLImageElement;
  private tellerNameEl: HTMLElement;
  private kickerEl: HTMLElement;
  private titleEl: HTMLElement;
  private viewport: HTMLElement;
  private flow: HTMLElement;
  private hintEl: HTMLElement;
  private sourceEl: HTMLElement;
  private closeBtn: HTMLButtonElement;
  private doneBtn: HTMLButtonElement;

  private explicitApi: StoriesApi | null = null;
  private subscribedApi: StoriesApi | null = null;
  private unsubscribeOnOpen: (() => void) | null = null;

  private activeStory: StoryEntry | null = null;
  private phase: StoryPaperPhase = 'closed';
  private blocks: HTMLElement[] = [];
  private rafId: number | null = null;
  private startTs = 0;
  private lastTs = 0;
  private scrollAccum = 0;
  private userScrolled = false;
  private ptrDown: { id: number; x: number; y: number } | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(private readonly host: StoryPaperHost) {
    const bd = document.createElement('div');
    bd.id = 'story-paper-backdrop';
    bd.className = 'story-paper-backdrop is-dimmed';
    bd.hidden = true;

    bd.innerHTML = `
      <div class="story-paper-stage" id="story-paper-stage">
        <figure class="story-teller" id="story-teller" aria-label="說書人">
          <div class="st-frame">
            <img class="st-img" id="sp-teller-img" alt="" decoding="async" draggable="false" />
          </div>
          <figcaption class="st-plate">
            <span class="st-role">說書人</span>
            <span class="st-name" id="sp-teller-name"></span>
          </figcaption>
        </figure>
        <article class="story-paper" id="story-paper" role="dialog" aria-modal="true" aria-labelledby="sp-title" data-story-phase="closed">
          <header class="sp-head">
            <div class="sp-head-text">
              <div class="sp-kicker" id="sp-kicker"></div>
              <h2 class="sp-title" id="sp-title"></h2>
            </div>
            ${closeButton('sp-close', { cls: 'sp-close', label: '關閉故事紙', iconOnly: true })}
          </header>
          <div class="sp-paper-viewport" id="sp-viewport" tabindex="0">
            <div class="sp-paper-flow" id="sp-flow"></div>
            <div class="sp-source" id="sp-source" hidden></div>
          </div>
          <footer class="sp-foot">
            <span class="sp-paper-hint" id="sp-hint">慢慢展開中……</span>
            <button type="button" class="btn-ghost sp-done-btn" id="sp-done">收起故事紙</button>
          </footer>
        </article>
      </div>
    `;

    this.host.root.append(bd);
    this.backdrop = bd;
    this.sheet = bd.querySelector('#story-paper') as HTMLElement;
    this.tellerEl = bd.querySelector('#story-teller') as HTMLElement;
    this.tellerImg = bd.querySelector('#sp-teller-img') as HTMLImageElement;
    this.tellerNameEl = bd.querySelector('#sp-teller-name') as HTMLElement;
    this.kickerEl = bd.querySelector('#sp-kicker') as HTMLElement;
    this.titleEl = bd.querySelector('#sp-title') as HTMLElement;
    this.viewport = bd.querySelector('#sp-viewport') as HTMLElement;
    this.flow = bd.querySelector('#sp-flow') as HTMLElement;
    this.hintEl = bd.querySelector('#sp-hint') as HTMLElement;
    this.sourceEl = bd.querySelector('#sp-source') as HTMLElement;
    this.closeBtn = bd.querySelector('#sp-close') as HTMLButtonElement;
    this.doneBtn = bd.querySelector('#sp-done') as HTMLButtonElement;

    this.closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
    this.doneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
    onBackdropTap(this.backdrop, (t) => t === this.backdrop, () => this.close());
    for (const ev of ['pointerdown', 'pointerup'] as const) {
      this.backdrop.addEventListener(ev, (e) => e.stopPropagation());
    }
    this.viewport.addEventListener('wheel', () => {
      this.userScrolled = true;
    }, { passive: true });
    this.viewport.addEventListener('touchmove', () => {
      this.userScrolled = true;
    }, { passive: true });

    // S4 7.3: Tap or click anywhere on the paper skips slow scroll and reveals all text + illustrations at once
    const isActionBtn = (t: EventTarget | null): boolean =>
      Boolean((t as HTMLElement | null)?.closest?.('#sp-close, #sp-done'));

    this.sheet.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (isActionBtn(e.target)) return;
      this.ptrDown = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    this.sheet.addEventListener('pointerup', (e: PointerEvent) => {
      if (!this.ptrDown || this.ptrDown.id !== e.pointerId) return;
      const dx = e.clientX - this.ptrDown.x;
      const dy = e.clientY - this.ptrDown.y;
      this.ptrDown = null;
      if (Math.hypot(dx, dy) > 14) return; // drag/scroll gesture, not a tap
      if (this.phase === 'scrolling') {
        e.stopPropagation();
        this.revealAll(true);
      }
    });
    this.sheet.addEventListener('pointercancel', () => {
      this.ptrDown = null;
    });
    this.sheet.addEventListener('click', (e: MouseEvent) => {
      if (isActionBtn(e.target)) return;
      if (this.phase === 'scrolling') {
        e.stopPropagation();
        this.revealAll(true);
      }
    });

    this.syncSubscription();
  }

  get isOpen(): boolean {
    return this.phase !== 'closed';
  }

  get currentPhase(): StoryPaperPhase {
    return this.phase;
  }

  get currentStoryId(): string | null {
    return this.activeStory?.id ?? null;
  }

  setApi(api: StoriesApi | null): void {
    this.explicitApi = api;
    this.syncSubscription();
  }

  /** Subscribe to `stories.onOpen` whenever an external API is attached or appears on window. */
  syncSubscription(): void {
    const { api } = resolveStoriesApi(this.explicitApi);
    if (api === this.subscribedApi) return;
    this.unsubscribeOnOpen?.();
    this.unsubscribeOnOpen = null;
    this.subscribedApi = api;
    if (typeof api.onOpen === 'function') {
      try {
        const unsub = api.onOpen((storyOrId) => {
          this.open(storyOrId);
        });
        if (typeof unsub === 'function') this.unsubscribeOnOpen = unsub;
      } catch {
        /* ignore hook errors */
      }
    }
  }

  list(): StoryEntry[] {
    this.syncSubscription();
    const { api } = resolveStoriesApi(this.explicitApi);
    try {
      const items = api.list?.();
      if (Array.isArray(items)) return items;
    } catch {
      /* fall back */
    }
    return [];
  }

  get(id: string): StoryEntry | null {
    this.syncSubscription();
    const { api } = resolveStoriesApi(this.explicitApi);
    try {
      const hit = api.get?.(id);
      if (hit) return hit;
    } catch {
      /* ignore */
    }
    return this.list().find((s) => s.id === id) ?? null;
  }

  open(storyOrId: StoryEntry | string): boolean {
    this.syncSubscription();
    const id = typeof storyOrId === 'string' ? storyOrId : storyOrId.id;
    const fetched = id ? this.get(id) : null;
    const story = fetched ?? (typeof storyOrId === 'string' ? null : storyOrId);
    if (!story) return false;

    this.stopAnimation();
    const wasOpen = this.isOpen;
    this.activeStory = story;
    this.userScrolled = false;
    this.scrollAccum = 0;

    const { api } = resolveStoriesApi(this.explicitApi);
    try {
      api.markRead?.(story.id);
    } catch {
      /* ignore */
    }

    const kicker = pickStoryText(story.kicker) || '長輩故事';
    const title = pickStoryText(story.title) || story.id;
    this.kickerEl.textContent = kicker;
    this.titleEl.textContent = title;
    this.sheet.dataset.storyId = story.id;

    // S4 7.2: Storyteller corner portrait (from existing 12 elder portraits)
    const teller = resolveStoryteller(story);
    this.tellerEl.dataset.elderId = teller.id;
    this.tellerEl.dataset.portraitKey = teller.portraitKey;
    this.tellerNameEl.textContent = teller.name;
    this.tellerImg.alt = teller.name;
    this.tellerImg.hidden = false;
    this.tellerImg.onerror = () => {
      this.tellerImg.hidden = true;
    };
    this.tellerImg.src = teller.portraitUrl;

    // an internal tag ("quest") is for the content files, not for the reader
    if (story.source && !/^[a-z][a-z0-9_-]*$/.test(story.source)) {
      this.sourceEl.textContent = `來源：${story.source}`;
      this.sourceEl.hidden = false;
    } else {
      this.sourceEl.textContent = '';
      this.sourceEl.hidden = true;
    }

    this.renderBlocks(buildStoryBlocks(story));
    this.viewport.scrollTop = 0;

    if (!wasOpen) this.host.rememberFocus();
    this.backdrop.hidden = false;
    this.backdrop.classList.add('open');
    this.bindKeys();
    this.host.onVisibilityChange?.(true);

    // S4 7.3: Honor prefers-reduced-motion (reveal everything immediately, no long scroll)
    const reduced = reducedMotion();
    this.sheet.dataset.storyMotion = reduced ? 'reduced' : 'scroll';
    this.sheet.dataset.skipUsed = '0';
    if (reduced) {
      this.revealAll(false);
    } else {
      this.startSlowScroll();
    }
    this.doneBtn.focus({ preventScroll: true });
    return true;
  }

  /** S4 7.3: Immediately reveal all paragraphs and illustrations, stopping the slow scroll. */
  revealAll(fromUserTap = true): boolean {
    if (!this.activeStory) return false;
    const wasScrolling = this.phase === 'scrolling';
    this.stopAnimation();
    for (const b of this.blocks) {
      b.dataset.revealed = '1';
      b.classList.add('is-revealed', 'is-instant');
    }
    if (fromUserTap) this.sheet.dataset.skipUsed = '1';
    this.setPhase('revealed');
    return wasScrolling;
  }

  /** fired after the paper is closed (UI flushes quest popups that waited for it) */
  onClosed?: () => void;

  close(): void {
    if (!this.isOpen) return;
    this.stopAnimation();
    this.unbindKeys();
    this.phase = 'closed';
    this.activeStory = null;
    this.sheet.dataset.storyPhase = 'closed';
    this.backdrop.classList.remove('open');
    this.backdrop.hidden = true;
    // Dispose decoded 1536×1024 story bitmaps on close so they don't linger in RAM
    for (const img of this.flow.querySelectorAll<HTMLImageElement>('img')) {
      img.removeAttribute('src');
      img.src = '';
    }
    this.tellerImg.removeAttribute('src');
    this.flow.replaceChildren();
    this.blocks = [];
    this.host.onVisibilityChange?.(false);
    this.host.restoreFocus();
    this.onClosed?.();
  }

  private renderBlocks(blocks: StoryBlock[]): void {
    this.blocks = [];
    const nodes: HTMLElement[] = [];
    const enMode = isEn();

    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      if (blk.kind === 'illus') {
        const fig = document.createElement('figure');
        fig.className = 'sp-block sp-illus-slot';
        fig.dataset.blockIndex = String(i);
        fig.dataset.revealed = '0';

        const frame = document.createElement('div');
        frame.className = 'sp-illus-frame';
        if (blk.src) {
          const img = document.createElement('img');
          img.className = 'sp-illus-img';
          img.src = blk.src;
          img.alt = blk.alt ?? '';
          img.decoding = 'async';
          img.draggable = false;
          img.onerror = () => {
            img.remove();
            frame.classList.add('is-placeholder');
          };
          frame.append(img);
        } else {
          frame.classList.add('is-placeholder');
        }
        fig.append(frame);
        if (blk.caption) {
          const cap = document.createElement('figcaption');
          cap.className = 'sp-illus-cap';
          cap.textContent = blk.caption;
          fig.append(cap);
        }
        this.blocks.push(fig);
        nodes.push(fig);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'sp-block sp-para';
        wrap.dataset.blockIndex = String(i);
        wrap.dataset.revealed = '0';
        if (blk.tao) {
          const t = document.createElement('p');
          t.className = 'sp-para-tao';
          t.lang = 'tao';
          t.textContent = this.host.taoText(blk.tao);
          wrap.append(t);
        }
        const mainText = enMode && blk.en ? blk.en : (blk.zh || blk.en || '');
        if (mainText) {
          const p = document.createElement('p');
          p.className = 'sp-para-text';
          if (enMode && blk.en) p.lang = 'en';
          p.textContent = mainText;
          wrap.append(p);
        }
        this.blocks.push(wrap);
        nodes.push(wrap);
      }
    }

    if (!nodes.length) {
      const empty = document.createElement('p');
      empty.className = 'sp-block sp-para sp-empty';
      empty.dataset.revealed = '1';
      empty.textContent = '這篇故事正在整理中。';
      this.blocks.push(empty);
      nodes.push(empty);
    }

    this.flow.replaceChildren(...nodes);
  }

  private setPhase(next: StoryPaperPhase): void {
    this.phase = next;
    this.sheet.dataset.storyPhase = next;
    if (next === 'scrolling') {
      this.hintEl.textContent = '點一下紙面一次看完全文';
      this.hintEl.hidden = false;
    } else if (next === 'revealed') {
      this.hintEl.textContent = '已展開全文';
      this.hintEl.hidden = false;
    }
  }

  private startSlowScroll(): void {
    this.setPhase('scrolling');
    if (this.blocks.length > 0) {
      this.blocks[0].dataset.revealed = '1';
      this.blocks[0].classList.add('is-revealed');
    }
    this.startTs = performance.now();
    this.lastTs = this.startTs;

    const tick = (now: number): void => {
      if (this.phase !== 'scrolling') return;
      const elapsed = now - this.startTs;
      const dt = Math.min(0.1, Math.max(0, (now - this.lastTs) / 1000));
      this.lastTs = now;

      const revealCount = Math.min(this.blocks.length, 1 + Math.floor(elapsed / REVEAL_STEP_MS));
      for (let i = 0; i < revealCount; i++) {
        const b = this.blocks[i];
        if (b.dataset.revealed !== '1') {
          b.dataset.revealed = '1';
          b.classList.add('is-revealed');
        }
      }

      const maxScroll = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      if (!this.userScrolled && maxScroll > 2 && elapsed > REVEAL_STEP_MS * 0.7) {
        this.scrollAccum += dt * SCROLL_PX_PER_SEC;
        const step = Math.floor(this.scrollAccum);
        if (step >= 1) {
          this.scrollAccum -= step;
          this.viewport.scrollTop = Math.min(maxScroll, this.viewport.scrollTop + step);
        }
      }

      const allRevealed = revealCount >= this.blocks.length;
      const scrollDone = this.userScrolled || maxScroll <= 2 || this.viewport.scrollTop >= maxScroll - 2;
      if (allRevealed && scrollDone) {
        this.stopAnimation();
        this.setPhase('revealed');
        return;
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopAnimation(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private bindKeys(): void {
    this.unbindKeys();
    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
        return;
      }
      if ((e.code === 'Space' || e.code === 'Enter') && this.phase === 'scrolling') {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('#sp-close, #sp-done')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.revealAll(true);
      }
    };
    window.addEventListener('keydown', this.keyHandler, true);
  }

  private unbindKeys(): void {
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler, true);
      this.keyHandler = null;
    }
  }
}
