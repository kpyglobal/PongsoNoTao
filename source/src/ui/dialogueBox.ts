import { Typewriter } from './typewriter';
import { assetUrl } from '../core/paths';
import { portraitUrl } from '../systems/ceremonial';
import type { LangMode } from '../core/state';
import { english, isEn, setContentEn, tr } from './i18n';

export type DlgViewLang = 'tao' | 'zh' | 'en';

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

let pairDictsLoaded = false;
let pairDictsPromise: Promise<void> | null = null;
let enToZh: Map<string, string> | null = null;

function walkPairs(zhNode: unknown, enNode: unknown, zh2en: Map<string, string>, en2zh: Map<string, string>): void {
  if (!zhNode || !enNode || typeof zhNode !== 'object' || typeof enNode !== 'object') return;
  if (Array.isArray(zhNode) && Array.isArray(enNode)) {
    for (let i = 0; i < zhNode.length && i < enNode.length; i++) {
      if (enNode[i]) walkPairs(zhNode[i], enNode[i], zh2en, en2zh);
    }
    return;
  }
  if (Array.isArray(zhNode) || Array.isArray(enNode)) return;
  const zo = zhNode as Record<string, unknown>;
  const eo = enNode as Record<string, unknown>;
  const add = (z: string, e: string): void => {
    if (!z.trim() || !e.trim()) return;
    if (!zh2en.has(z)) zh2en.set(z, e);
    const zs = squash(z);
    if (!zh2en.has(zs)) zh2en.set(zs, e);
    if (!en2zh.has(e)) en2zh.set(e, z);
    const es = squash(e);
    if (!en2zh.has(es)) en2zh.set(es, z);
  };
  for (const k of Object.keys(zo)) {
    const zv = zo[k];
    const ek = k === 'zh' ? 'en' : `${k}En`;
    const ev = eo[ek];
    if (typeof zv === 'string' && typeof ev === 'string') {
      add(zv, ev);
    } else if (Array.isArray(zv) && Array.isArray(ev)) {
      for (let i = 0; i < zv.length && i < ev.length; i++) {
        if (typeof zv[i] === 'string' && typeof ev[i] === 'string') add(zv[i] as string, ev[i] as string);
      }
    } else if (eo[k] !== undefined) {
      walkPairs(zv, eo[k], zh2en, en2zh);
    }
  }
}

/** Lazily load the Chinese↔English content map when toggling dialogue language on demand. */
function ensurePairDicts(): Promise<void> {
  if (pairDictsLoaded) return Promise.resolve();
  if (pairDictsPromise) return pairDictsPromise;
  pairDictsPromise = (async () => {
    try {
      const zhRaw = import.meta.glob('/content/**/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
      const enRaw = ((await import('virtual:tao-content-en')) as { default: Record<string, unknown> }).default;
      const zh2en = new Map<string, string>();
      const en2zh = new Map<string, string>();
      for (const p of Object.keys(zhRaw)) {
        if (enRaw[p] !== undefined) walkPairs(zhRaw[p], enRaw[p], zh2en, en2zh);
      }
      setContentEn(zh2en);
      enToZh = en2zh;
    } catch {
      /* offline or missing chunk: fall back gracefully */
    } finally {
      pairDictsLoaded = true;
    }
  })();
  return pairDictsPromise;
}

function lookupZh(enText: string): string | null {
  if (!enText || CJK.test(enText)) return enText;
  return enToZh?.get(enText) ?? enToZh?.get(squash(enText)) ?? null;
}

function defaultViewLang(lang: LangMode): DlgViewLang {
  if (lang === 'tao') return 'tao';
  if (lang === 'zh') return 'zh';
  return isEn() ? 'en' : 'zh';
}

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

/**
 * The bottom dialogue box: portrait, speaker, single active language line (Tao / Chinese / English)
 * with an inline language toggle on the dialogue bar, and typewriter reveal.
 */
export class DialogueBox {
  /** 0.1.4: a tap / key while a dialogue line is typing shows the rest instead of advancing */
  readonly typer = new Typewriter();
  private prefLang: DlgViewLang | null = null;
  private lastHostLang: LangMode | null = null;
  private lastLine: { zh: string; tao: string; lang: LangMode } | null = null;
  private renderToken = 0;

  constructor(private readonly host: DialogueBoxHost) {}

  /** Sync when settings or start-screen dialogue language changes. */
  onHostLang(lang: LangMode): void {
    this.lastHostLang = lang;
    this.prefLang = defaultViewLang(lang);
  }

  /** Switch the visible dialogue language from the inline toggle on the dialogue box. */
  setViewLang(v: DlgViewLang): void {
    this.prefLang = v;
    if (this.lastLine && this.host.el('#dialogue').classList.contains('open')) {
      this.renderLine(false);
    }
  }

  get viewLang(): DlgViewLang {
    return this.prefLang ?? defaultViewLang(this.lastHostLang ?? 'zh');
  }

  open(who: string, zh: string, tao: string, lang: LangMode, last: boolean, portrait?: string, art?: string): void {
    const h = this.host;
    const box = h.el('#dialogue');
    const wasOpen = box.classList.contains('open');
    if (this.lastHostLang !== lang) {
      this.lastHostLang = lang;
      this.prefLang = defaultViewLang(lang);
    }
    this.lastLine = { zh, tao, lang };
    box.classList.add('open');
    const fig = h.el('#dlg-portrait');
    const img = fig.querySelector('img') as HTMLImageElement;
    if (portrait) {
      const src = portraitUrl(portrait);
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
    // optional step illustration above the box (QuestStep.art): a missing file just hides it
    const artImg = h.el('#dlg-art').querySelector('img') as HTMLImageElement;
    if (art) {
      const aSrc = assetUrl(`assets/${art}.webp`);
      artImg.onerror = () => box.classList.remove('has-art');
      if (artImg.getAttribute('src') !== aSrc) artImg.setAttribute('src', aSrc);
    }
    box.classList.toggle('has-art', !!art);
    h.el('#dlg-who').textContent = who;
    this.renderLine(true);
    h.el('#dlg-next').textContent = last ? '結束對話' : '繼續';
    if (!wasOpen && !h.hasOverlay()) {
      h.rememberFocus();
      h.focusIn('#dlg-next');
    }
  }

  private renderLine(animate: boolean): void {
    const line = this.lastLine;
    if (!line) return;
    const h = this.host;
    const zhEl = h.el('#dlg-zh');
    const enEl = h.el('#dlg-en');
    const taoEl = h.el('#dlg-tao');
    const taoStr = h.taoText(line.tao);
    const taoEmpty = !taoStr.trim();

    const enUi = isEn();
    const enStr = enUi ? tr(line.zh) : (english(line.zh) ?? '');
    const zhStr = enUi ? (lookupZh(line.zh) ?? line.zh) : line.zh;

    const want = this.prefLang ?? defaultViewLang(line.lang);
    let shown: DlgViewLang = want;

    if (shown === 'tao' && taoEmpty) {
      shown = enUi ? 'en' : 'zh';
    }
    if (shown === 'en' && !enStr) {
      if (!pairDictsLoaded) {
        const tok = ++this.renderToken;
        void ensurePairDicts().then(() => {
          if (tok === this.renderToken && this.lastLine === line && h.el('#dialogue').classList.contains('open')) {
            this.renderLine(false);
          }
        });
      }
      shown = 'zh';
    }
    if (shown === 'zh' && enUi && !CJK.test(zhStr) && !pairDictsLoaded) {
      const tok = ++this.renderToken;
      void ensurePairDicts().then(() => {
        if (tok === this.renderToken && this.lastLine === line && h.el('#dialogue').classList.contains('open')) {
          this.renderLine(false);
        }
      });
      shown = 'en';
    }

    this.typer.finish();
    if (enUi) zhEl.dataset.keepLang = '';
    zhEl.textContent = zhStr;
    enEl.textContent = enStr;
    taoEl.textContent = taoStr;

    // 0.10 + 1.2: strictly one language line visible at a time
    zhEl.classList.toggle('hidden', shown !== 'zh');
    enEl.classList.toggle('hidden', shown !== 'en');
    taoEl.classList.toggle('hidden', shown !== 'tao');

    // 僅族語 but this line has no Tao: say so instead of silently showing the translation
    const note = h.el('#dlg-note');
    note.hidden = !(want === 'tao' && taoEmpty);
    note.textContent = note.hidden ? '' : '這位還沒有族語台詞，先顯示翻譯。';
    const toggle = h.el('#dlg-lang-toggle');
    for (const btn of toggle.querySelectorAll<HTMLButtonElement>('button[data-dlg-lang]')) {
      const id = btn.dataset.dlgLang as DlgViewLang;
      const on = id === shown;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', String(on));
      if (id === 'tao') {
        btn.disabled = taoEmpty;
        btn.title = taoEmpty ? tr('這一句沒有族語') : '';
      }
    }

    const activeEl = shown === 'tao' ? taoEl : shown === 'en' ? enEl : zhEl;
    if (animate) this.typer.start([activeEl]);
  }

  finishTyping(): boolean {
    return this.typer.finish();
  }

  close(): void {
    const box = this.host.el('#dialogue');
    if (!box.classList.contains('open')) return;
    this.renderToken++;
    this.lastLine = null;
    this.typer.finish();
    box.classList.remove('open');
    if (box.contains(document.activeElement)) this.host.restoreFocus();
  }
}
