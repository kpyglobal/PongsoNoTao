import { Typewriter } from './typewriter';
import { assetUrl } from '../core/paths';
import type { LangMode } from '../core/state';
import { english, isBi } from './i18n';

/** What the dialogue box needs from the UI shell (focus handling and Tao orthography). */
export interface DialogueBoxHost {
  el(sel: string): HTMLElement;
  /** true while a journal / travel / help overlay is open */
  hasOverlay(): boolean;
  rememberFocus(): void;
  focusIn(sel: string): void;
  restoreFocus(): void;
  taoText(s: string): string;
}

/** The bottom dialogue box: portrait, speaker, zh / tao / en lines, typewriter. Moved out of ui/dom.ts (S0.4), behaviour unchanged. */
export class DialogueBox {
  /** 0.1.4: a tap / key while a dialogue line is typing shows the rest instead of advancing */
  readonly typer = new Typewriter();

  constructor(private readonly host: DialogueBoxHost) {}

  open(who: string, zh: string, tao: string, lang: LangMode, last: boolean, portrait?: string): void {
    const h = this.host;
    const box = h.el('#dialogue');
    const wasOpen = box.classList.contains('open');
    box.classList.add('open');
    const fig = h.el('#dlg-portrait');
    const img = fig.querySelector('img') as HTMLImageElement;
    if (portrait) {
      const src = assetUrl(`assets/portraits/${portrait}.webp`);
      // portraits load on demand; a missing one (new data-only NPC without art yet) just hides the frame
      img.onerror = () => box.classList.remove('has-portrait');
      if (img.getAttribute('src') !== src) {
        img.setAttribute('src', src);
        fig.classList.remove('pop');
        void fig.offsetWidth; // restart the little entrance bounce
        fig.classList.add('pop');
      }
    }
    box.classList.toggle('has-portrait', !!portrait);
    h.el('#dlg-who').textContent = who;
    h.el('#dlg-zh').textContent = zh;
    h.el('#dlg-tao').textContent = h.taoText(tao);
    // always keep at least one line visible: fall back to 繁中 if the Tao line is empty
    const taoEmpty = !tao.trim();
    h.el('#dlg-zh').classList.toggle('hidden', lang === 'tao' && !taoEmpty);
    h.el('#dlg-tao').classList.toggle('hidden', lang === 'zh' || taoEmpty);
    // 0.1.5 中文 + English: a small English line under the Chinese one (whenever the Chinese line shows)
    const enEl = h.el('#dlg-en');
    const en = isBi() ? english(zh) : null;
    enEl.textContent = en ?? '';
    enEl.classList.toggle('hidden', !en || h.el('#dlg-zh').classList.contains('hidden'));
    // 0.1.4: type the visible line(s) out with a soft blip
    this.typer.start([h.el('#dlg-zh'), enEl, h.el('#dlg-tao')].filter((e) => !e.classList.contains('hidden')));
    h.el('#dlg-next').textContent = last ? '結束對話' : '繼續';
    if (!wasOpen && !h.hasOverlay()) {
      h.rememberFocus();
      h.focusIn('#dlg-next');
    }
  }

  finishTyping(): boolean {
    return this.typer.finish();
  }

  close(): void {
    const box = this.host.el('#dialogue');
    if (!box.classList.contains('open')) return;
    this.typer.finish();
    box.classList.remove('open');
    if (box.contains(document.activeElement)) this.host.restoreFocus();
  }
}
