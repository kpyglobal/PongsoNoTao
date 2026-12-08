/**
 * playfix r3 N7: the end card after the main finale (Z1). A full-screen paper (the story paper's look) that says a plain
 * thank-you and sums the year up from the save: quests done (main / side), stories read, Tao words learned, photos taken.
 * 繼續 goes back to free play; 尾聲 (only when the optional epilogue quest is there) starts tracking it.
 * Shown once per save (the Game sets a quest flag), reopenable from 設定 and the journal as 「年終回顧」.
 * No Tao text, no cultural claims: numbers and thanks only.
 */
import { closeButton } from './panelClose';

export interface EndCardData {
  main: number;
  side: number;
  stories: number;
  words: number;
  photos: number;
  /** the optional epilogue quest (親從子名) can be started */
  epilogue: boolean;
}

export interface EndCardHost {
  root: HTMLElement;
  onVisibilityChange?: (open: boolean) => void;
  /** 尾聲 */
  onEpilogue: () => void;
}

const ROWS: { key: keyof Omit<EndCardData, 'epilogue'>; label: string }[] = [
  { key: 'main', label: '主線任務完成' },
  { key: 'side', label: '支線任務完成' },
  { key: 'stories', label: '聽過的故事' },
  { key: 'words', label: '學到的族語詞' },
  { key: 'photos', label: '拍下的照片' },
];

export class EndCard {
  private backdrop: HTMLElement;
  private statsEl: HTMLElement;
  private epilogueBtn: HTMLButtonElement;
  private contBtn: HTMLButtonElement;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private opened = false;
  private shownData: EndCardData | null = null;

  constructor(private readonly host: EndCardHost) {
    const bd = document.createElement('div');
    bd.id = 'end-card-backdrop';
    bd.className = 'story-paper-backdrop is-dimmed end-card-backdrop';
    bd.hidden = true;
    bd.innerHTML = `
      <div class="ec-stage">
        <article class="story-paper end-card" id="end-card" role="dialog" aria-modal="true" aria-labelledby="ec-title">
          <header class="sp-head">
            <div class="sp-head-text">
              <div class="sp-kicker">年終回顧</div>
              <h2 class="sp-title" id="ec-title">一個遊戲年結束了</h2>
            </div>
            ${closeButton('ec-close', { cls: 'sp-close', label: '回到遊戲', iconOnly: true })}
          </header>
          <div class="ec-body">
            <p class="ec-thanks">謝謝你陪著這一家人，把這一年走完。</p>
            <ul class="ec-stats" id="ec-stats"></ul>
          </div>
          <footer class="sp-foot ec-foot">
            <button type="button" class="btn-ghost ec-btn" id="ec-epilogue" hidden>尾聲</button>
            <button type="button" class="btn-primary ec-btn" id="ec-continue">繼續</button>
          </footer>
        </article>
      </div>`;
    host.root.append(bd);
    this.backdrop = bd;
    this.statsEl = bd.querySelector('#ec-stats') as HTMLElement;
    this.epilogueBtn = bd.querySelector('#ec-epilogue') as HTMLButtonElement;
    this.contBtn = bd.querySelector('#ec-continue') as HTMLButtonElement;
    (bd.querySelector('#ec-close') as HTMLElement).addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
    this.contBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
    this.epilogueBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
      this.host.onEpilogue();
    });
    for (const ev of ['pointerdown', 'pointerup'] as const) bd.addEventListener(ev, (e) => e.stopPropagation());
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** what the card shows now (debug / checks) */
  get shown(): EndCardData | null {
    return this.opened ? this.shownData : null;
  }

  open(data: EndCardData): void {
    this.shownData = data;
    this.statsEl.replaceChildren(
      ...ROWS.map((r) => {
        const li = document.createElement('li');
        li.className = 'ec-stat';
        li.dataset.stat = r.key;
        const n = document.createElement('span');
        n.className = 'ec-num';
        n.textContent = String(data[r.key]);
        const l = document.createElement('span');
        l.className = 'ec-label';
        l.textContent = r.label;
        li.append(n, l);
        return li;
      }),
    );
    this.epilogueBtn.hidden = !data.epilogue;
    if (this.opened) return;
    this.opened = true;
    this.backdrop.hidden = false;
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.keyHandler, true);
    this.host.onVisibilityChange?.(true);
    this.contBtn.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.backdrop.hidden = true;
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler, true);
      this.keyHandler = null;
    }
    this.host.onVisibilityChange?.(false);
  }
}
