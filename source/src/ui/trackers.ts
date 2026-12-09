/**
 * r6-p1 U2: ONE on-screen next-step card (replaces the old main + side cards). Collapsed it is one line:
 * red tag 下一步, quest name, distance pill, ▾. Tapping the head expands objective, waiting badge, 「現在可以做」,
 * the picked side quest (a row only, the card never switches to it), the journal count and the buttons.
 * Collapsed state is saved in localStorage `tao-tracker-collapsed` (default collapsed).
 */
import { CARD_ART } from './cards';

export interface TrackerVM {
  line: string;
  name: string;
  objective: string;
  warn: string;
  /** optional explicit slot override ('main' | 'side' | 'photo') */
  lineKind?: 'main' | 'side' | 'photo';
  /** optional portrait key or URL for main-line step advance toasts (3.3+5.2) */
  portrait?: string;
  /** optional waiting reason for time/season badge (5.6) */
  waiting?: string | null;
}

/** what the card shows besides the quest itself */
export interface TrackerExtra {
  /** 「現在可以做：○○」: only shown while the card quest is waiting */
  alt?: string | null;
  /** 「進行中支線：○○」 */
  side?: string | null;
  /** 「手札裡還有 N 件可以做」 */
  more?: number;
}

export const TRACKER_COLLAPSED_KEY = 'tao-tracker-collapsed';
const OLD_HIDE_MAIN_KEY = 'tao-tracker-hide-main';
const OLD_HIDE_SIDE_KEY = 'tao-tracker-hide-side';

/** default collapsed; the old 「隱藏主線追蹤」 key is read once (hidden -> collapsed) and dropped */
function readCollapsed(): boolean {
  try {
    const v = localStorage.getItem(TRACKER_COLLAPSED_KEY);
    if (v !== null) return v !== '0';
    const old = localStorage.getItem(OLD_HIDE_MAIN_KEY);
    localStorage.removeItem(OLD_HIDE_MAIN_KEY);
    localStorage.removeItem(OLD_HIDE_SIDE_KEY);
    if (old !== null) localStorage.setItem(TRACKER_COLLAPSED_KEY, old === '1' ? '1' : '0');
    return old !== '0';
  } catch {
    return true;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(TRACKER_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    /* private browsing */
  }
}

function slotKey(vm: TrackerVM | null): string {
  if (!vm) return '';
  return `${vm.line}|${vm.name}|${vm.objective}|${vm.warn}|${vm.waiting ?? ''}`;
}

export type WaitKind = 'night' | 'day' | 'season' | 'tide' | 'other';

export interface WaitBadge {
  kind: WaitKind;
  label: string;
}

const WARN_WAIT_RE =
  /要等白天|要等晚上|要等飛魚季|要等夏天|要等換個季節|要等東北季風|時段要在|要等退潮|要等漲潮|Wait for daytime|Wait for night|Wait for flying fish|Wait for summer|Wait for the winter|Time of day must be|Wait for low tide|Wait for high tide/i;

export function parseWaitingReason(raw: string | null | undefined): WaitBadge | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === 'night' || /要等晚上|夜晚|wait for night/i.test(s)) {
    const periods = s.match(/時段要在([^再。]+)/);
    if (periods && /清晨|白天|黃昏/.test(periods[1])) return { kind: 'day', label: periods[1].trim() };
    return { kind: 'night', label: '夜晚' };
  }
  if (low === 'day' || /要等白天|wait for daytime/i.test(s) || s === '白天') return { kind: 'day', label: '白天' };
  if (low === 'dawn' || s === '清晨') return { kind: 'day', label: '清晨' };
  if (low === 'dusk' || s === '黃昏') return { kind: 'day', label: '黃昏' };
  const periodMatch = /時段要在([^再。]+)/.exec(s);
  if (periodMatch) {
    const p = periodMatch[1].trim();
    return { kind: p === '夜晚' ? 'night' : 'day', label: p };
  }
  const enPeriodMatch = /Time of day must be\s+([^.—]+)/i.exec(s);
  if (enPeriodMatch) {
    const p = enPeriodMatch[1].trim();
    return { kind: /night/i.test(p) ? 'night' : 'day', label: p };
  }
  if (/飛魚季或夏天/.test(s)) return { kind: 'season', label: '飛魚季・夏季' };
  if (low === 'spring' || low === 'rayon' || low === 'meyvanwa' || /飛魚季|春天|flying fish|spring/i.test(s)) {
    return { kind: 'season', label: '飛魚季' };
  }
  if (low === 'summer' || low === 'teyteyka' || low === 'manoyotoyon' || /夏天|夏季|summer/i.test(s)) {
    return { kind: 'season', label: '夏季' };
  }
  if (low === 'winter' || low === 'off' || low === 'amian' || /東北季風|冬天|冬季|休漁期|winter|off-season/i.test(s)) {
    return { kind: 'season', label: '冬季' };
  }
  if (low === 'season' || /歲時|season/i.test(s)) {
    return { kind: 'season', label: '歲時' };
  }
  if (low === 'low_tide' || low === 'low' || /退潮|low tide/i.test(s)) {
    return { kind: 'tide', label: '退潮' };
  }
  if (low === 'high_tide' || low === 'high' || /漲潮|high tide/i.test(s)) {
    return { kind: 'tide', label: '漲潮' };
  }
  return { kind: 'other', label: s.replace(/再來吧。?$/, '').replace(/^要等/, '').trim() || s };
}

function extractWaitFromWarn(warn: string): string | null {
  return WARN_WAIT_RE.test(warn) ? warn : null;
}

export function trackersHtml(): string {
  return `
    <div class="quest-trackers" id="quest-tracker" hidden>
      <div class="quest-tracker is-main" id="quest-tracker-main" data-slot="main" hidden>
        <button type="button" class="qt-card qt-head" id="qt-card-main" aria-expanded="false" aria-controls="qt-body" aria-label="下一步">
          <span class="qt-line" id="qt-line">下一步</span>
          <span class="qt-name" id="qt-name"></span>
          <span class="qt-dist" id="qt-dist" hidden></span>
          <span class="qt-car" aria-hidden="true">▾</span>
        </button>
        <div class="qt-body" id="qt-body" hidden>
          <span class="qt-wait" id="qt-wait" hidden><img class="qt-wait-ico" id="qt-wait-ico" alt="" hidden><span class="qt-wait-tag">等待</span><span class="qt-wait-label" id="qt-wait-label"></span></span>
          <span class="qt-obj" id="qt-obj"></span>
          <span class="qt-warn" id="qt-warn" hidden></span>
          <span class="qt-alt" id="qt-alt" hidden><em>現在可以做</em>：<span id="qt-alt-name"></span></span>
          <span class="qt-side" id="qt-side" hidden><em>進行中支線</em>：<span id="qt-side-name"></span></span>
          <span class="qt-more" id="qt-more" hidden></span>
          <span class="qt-btns">
            <button type="button" class="qt-btn is-pri" id="qt-open">打開手札</button>
            <button type="button" class="qt-btn" id="qt-season" hidden>換個季節</button>
          </span>
        </div>
      </div>
    </div>
  `;
}

export interface QuestTrackersHost {
  el(sel: string): HTMLElement;
  onOpenQuests(): void;
  onChangeSeason(): void;
  onMainAdvance?: (vm: TrackerVM) => void;
}

export class QuestTrackers {
  private vm: TrackerVM | null = null;
  private key = '';
  private extra: Required<TrackerExtra> = { alt: null, side: null, more: 0 };
  private lastMainSig = '';
  private distMeters: number | null = null;
  private distLastText = '';
  private explicitWait: string | null = null;
  private collapsed = readCollapsed();

  constructor(private readonly host: QuestTrackersHost) {}

  bind(): void {
    const { el } = this.host;
    el('#qt-card-main').addEventListener('click', () => this.setCollapsed(!this.collapsed));
    el('#qt-open').addEventListener('click', () => this.host.onOpenQuests());
    el('#qt-season').addEventListener('click', () => this.host.onChangeSeason());
    this.syncVisibility();
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }

  setCollapsed(collapsed: boolean, save = true): void {
    this.collapsed = collapsed;
    if (save) writeCollapsed(collapsed);
    this.syncVisibility();
  }

  /** the card quest (null = no card) plus its extra rows */
  setCard(vm: TrackerVM | null, extra: TrackerExtra = {}): void {
    const prev = this.vm;
    this.vm = vm;
    if (!vm) {
      this.lastMainSig = '';
    } else {
      const sig = `${vm.name}|${vm.objective}`;
      if (this.lastMainSig && sig !== this.lastMainSig) this.host.onMainAdvance?.(vm);
      this.lastMainSig = sig;
    }
    const next = { alt: extra.alt ?? null, side: extra.side ?? null, more: extra.more ?? 0 };
    const key = slotKey(vm);
    const same = next.alt === this.extra.alt && next.side === this.extra.side && next.more === this.extra.more;
    if (key !== this.key || (prev === null) !== (vm === null) || !same) {
      this.key = key;
      this.extra = next;
      this.render();
    }
    this.syncVisibility();
  }

  /** only the 「進行中支線」 row changes (the journal just picked a side quest) */
  setSideName(name: string | null): void {
    if (this.extra.side === name) return;
    this.extra = { ...this.extra, side: name };
    this.render();
  }

  /** S2 2.2: show a short distance label on the card (null hides it) */
  setDistance(meters: number | null): void {
    const clean = meters !== null && Number.isFinite(meters) && meters >= 0 ? meters : null;
    if (clean === this.distMeters) return;
    this.distMeters = clean;
    this.renderDistance();
  }

  private renderDistance(): void {
    const d = this.host.el('#qt-dist');
    if (this.distMeters === null) {
      if (!d.hidden) d.hidden = true;
      this.distLastText = '';
      return;
    }
    const rounded = Math.round(this.distMeters);
    const label = `${rounded} m`;
    d.hidden = false;
    if (label !== this.distLastText) {
      this.distLastText = label;
      d.textContent = label;
    }
    d.classList.toggle('is-near', rounded < 8);
    d.classList.toggle('is-mid', rounded >= 8 && rounded <= 60);
  }

  /** S2 5.6: explicitly set waiting state (time / season / tide) on the card (null clears override) */
  setWaiting(reason: string | null): void {
    const clean = reason?.trim() ? reason.trim() : null;
    if (this.explicitWait === clean) return;
    this.explicitWait = clean;
    this.renderWait();
  }

  getCard(): TrackerVM | null {
    return this.vm;
  }

  private render(): void {
    const { el } = this.host;
    const vm = this.vm;
    if (vm) {
      el('#qt-name').textContent = vm.name;
      el('#qt-obj').textContent = vm.objective;
      el('#qt-card-main').setAttribute('aria-label', `下一步：${vm.name}`);
    }
    this.setRow('#qt-alt', '#qt-alt-name', vm ? this.extra.alt : null);
    this.setRow('#qt-side', '#qt-side-name', vm ? this.extra.side : null);
    const more = el('#qt-more');
    more.hidden = !vm || this.extra.more <= 0;
    if (!more.hidden) more.textContent = `手札裡還有 ${this.extra.more} 件可以做`;
    this.renderWait();
  }

  private setRow(row: string, name: string, text: string | null): void {
    this.host.el(row).hidden = !text;
    if (text) this.host.el(name).textContent = text;
  }

  private renderWait(): void {
    const { el } = this.host;
    const vm = this.vm;
    const waitEl = el('#qt-wait');
    const labelEl = el('#qt-wait-label');
    const icoEl = el('#qt-wait-ico') as HTMLImageElement;
    const warnEl = el('#qt-warn');
    const cardWrap = el('#quest-tracker-main');
    const seasonBtn = el('#qt-season');
    if (!vm) {
      waitEl.hidden = true;
      icoEl.hidden = true;
      warnEl.hidden = true;
      seasonBtn.hidden = true;
      cardWrap.classList.remove('is-waiting');
      return;
    }
    const rawWait = this.explicitWait ?? vm.waiting ?? extractWaitFromWarn(vm.warn);
    const badge = parseWaitingReason(rawWait);
    seasonBtn.hidden = badge?.kind !== 'season';
    if (badge) {
      waitEl.hidden = false;
      waitEl.dataset.waitKind = badge.kind;
      labelEl.textContent = badge.label;
      const hudName = badge.kind === 'night' ? 'hud_waiting_moon' : badge.kind === 'day' ? 'hud_waiting_sun' : badge.kind === 'season' ? 'hud_waiting_season' : null;
      if (hudName) {
        icoEl.hidden = false;
        icoEl.src = CARD_ART.hud(hudName);
        icoEl.onerror = () => { icoEl.hidden = true; };
      } else {
        icoEl.removeAttribute('src');
        icoEl.hidden = true;
      }
      cardWrap.classList.add('is-waiting');
      // Avoid duplicating the same time/season wait text in .qt-warn
      const dupWarn = !!extractWaitFromWarn(vm.warn);
      warnEl.textContent = dupWarn ? '' : vm.warn;
      warnEl.hidden = dupWarn || !vm.warn;
    } else {
      waitEl.hidden = true;
      icoEl.hidden = true;
      delete waitEl.dataset.waitKind;
      cardWrap.classList.remove('is-waiting');
      warnEl.textContent = vm.warn;
      warnEl.hidden = !vm.warn;
    }
  }

  private syncVisibility(): void {
    const { el } = this.host;
    const has = !!this.vm;
    el('#quest-tracker-main').hidden = !has;
    el('#quest-tracker').hidden = !has;
    el('#qt-body').hidden = this.collapsed;
    el('#qt-card-main').setAttribute('aria-expanded', String(!this.collapsed));
    el('#quest-tracker-main').classList.toggle('is-collapsed', this.collapsed);
  }
}
