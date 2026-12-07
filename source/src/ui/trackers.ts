/**
 * S2 3.2: Split on-screen quest tracker (main-line slot + side-quest slot).
 * Each slot has its own state, dedup key, and persisted hide toggle in localStorage
 * so updating one slot never overwrites or jumps the other.
 */
import { CARD_ART } from './cards';

export type TrackerSlot = 'main' | 'side';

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

export const TRACKER_HIDE_KEYS: Record<TrackerSlot, string> = {
  main: 'tao-tracker-hide-main',
  side: 'tao-tracker-hide-side',
};

function readHidden(slot: TrackerSlot): boolean {
  try {
    return localStorage.getItem(TRACKER_HIDE_KEYS[slot]) === '1';
  } catch {
    return false;
  }
}

function writeHidden(slot: TrackerSlot, hidden: boolean): void {
  try {
    localStorage.setItem(TRACKER_HIDE_KEYS[slot], hidden ? '1' : '0');
  } catch {
    /* private browsing */
  }
}

function isMainLine(vm: TrackerVM): boolean {
  if (vm.lineKind) return vm.lineKind === 'main';
  return vm.line === '主線' || vm.line === 'Main';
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
        <button type="button" class="qt-card" id="qt-card-main" aria-label="打開任務頁">
          <span class="qt-head">
            <span class="qt-line" id="qt-line"></span>
            <span class="qt-name" id="qt-name"></span>
            <span class="qt-dist" id="qt-dist" hidden></span>
          </span>
          <span class="qt-wait" id="qt-wait" hidden><img class="qt-wait-ico" id="qt-wait-ico" alt="" hidden><span class="qt-wait-tag">等待</span><span class="qt-wait-label" id="qt-wait-label"></span></span>
          <span class="qt-obj" id="qt-obj"></span>
          <span class="qt-warn" id="qt-warn" hidden></span>
        </button>
        <button type="button" class="qt-hide" id="qt-hide-main" data-hide-slot="main" aria-label="隱藏主線追蹤" title="隱藏">−</button>
      </div>
      <div class="quest-tracker is-side" id="quest-tracker-side" data-slot="side" hidden>
        <button type="button" class="qt-card" id="qt-card-side" aria-label="打開任務頁">
          <span class="qt-head">
            <span class="qt-line is-side" id="qt-side-line"></span>
            <span class="qt-name" id="qt-side-name"></span>
            <span class="qt-dist" id="qt-side-dist" hidden></span>
          </span>
          <span class="qt-wait" id="qt-side-wait" hidden><img class="qt-wait-ico" id="qt-side-wait-ico" alt="" hidden><span class="qt-wait-tag">等待</span><span class="qt-wait-label" id="qt-side-wait-label"></span></span>
          <span class="qt-obj" id="qt-side-obj"></span>
          <span class="qt-warn" id="qt-side-warn" hidden></span>
        </button>
        <button type="button" class="qt-hide" id="qt-hide-side" data-hide-slot="side" aria-label="隱藏支線追蹤" title="隱藏">−</button>
      </div>
      <div class="qt-restore-bar" id="qt-restore-bar" hidden>
        <button type="button" class="qt-restore is-main" id="qt-restore-main" data-show-slot="main" aria-label="顯示主線追蹤" hidden>顯示主線</button>
        <button type="button" class="qt-restore is-side" id="qt-restore-side" data-show-slot="side" aria-label="顯示支線追蹤" hidden>顯示支線</button>
      </div>
    </div>
  `;
}

export interface QuestTrackersHost {
  el(sel: string): HTMLElement;
  onOpenQuests(slot: TrackerSlot): void;
  onMainAdvance?: (vm: TrackerVM) => void;
}

export class QuestTrackers {
  private vms: Record<TrackerSlot, TrackerVM | null> = { main: null, side: null };
  private keys: Record<TrackerSlot, string> = { main: '', side: '' };
  private lastMainSig = '';
  private lastLegacySlot: TrackerSlot = 'main';
  private distMeters: number | null = null;
  private distSlot: TrackerSlot | null = null;
  private distLastText = '';
  private explicitWait: Record<TrackerSlot, string | null> = { main: null, side: null };
  private hiddenPref: Record<TrackerSlot, boolean> = {
    main: readHidden('main'),
    side: readHidden('side'),
  };

  constructor(private readonly host: QuestTrackersHost) {}

  bind(): void {
    const { el, onOpenQuests } = this.host;
    el('#qt-card-main').addEventListener('click', () => onOpenQuests('main'));
    el('#qt-card-side').addEventListener('click', () => onOpenQuests('side'));
    el('#qt-hide-main').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHidden('main', true);
    });
    el('#qt-hide-side').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHidden('side', true);
    });
    el('#qt-restore-main').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHidden('main', false);
    });
    el('#qt-restore-side').addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHidden('side', false);
    });
  }

  isHidden(slot: TrackerSlot): boolean {
    return this.hiddenPref[slot];
  }

  setHidden(slot: TrackerSlot, hidden: boolean, save = true): void {
    this.hiddenPref[slot] = hidden;
    if (save) writeHidden(slot, hidden);
    this.syncVisibility();
  }

  setSlot(slot: TrackerSlot, vm: TrackerVM | null): void {
    const key = slotKey(vm);
    const prev = this.vms[slot];
    this.vms[slot] = vm;
    if (slot === 'main') {
      if (!vm) {
        this.lastMainSig = '';
      } else {
        const sig = `${vm.name}|${vm.objective}`;
        if (this.lastMainSig && sig !== this.lastMainSig) {
          this.host.onMainAdvance?.(vm);
        }
        this.lastMainSig = sig;
      }
    }
    if (key === this.keys[slot] && (prev === null) === (vm === null)) {
      this.syncVisibility();
      return;
    }
    this.keys[slot] = key;
    this.renderSlot(slot, vm);
    this.syncVisibility();
  }

  setBoth(vms: { main: TrackerVM | null; side: TrackerVM | null }): void {
    this.setSlot('main', vms.main);
    this.setSlot('side', vms.side);
    // the guide distance label sits on the main card, or on the side card when that is all there is
    this.lastLegacySlot = vms.main ? 'main' : vms.side ? 'side' : this.lastLegacySlot;
    this.renderDistance();
  }

  /** Backward-compatible single-tracker entry: routes to main or side without clobbering the other slot. */
  setLegacy(vm: TrackerVM | null): void {
    if (!vm) {
      this.setBoth({ main: null, side: null });
      return;
    }
    const slot: TrackerSlot = isMainLine(vm) ? 'main' : 'side';
    this.lastLegacySlot = slot;
    this.setSlot(slot, vm);
    this.renderDistance();
  }

  /** S2 2.2: show a short distance label on the active tracker (null hides it) */
  setDistance(meters: number | null, slot?: TrackerSlot): void {
    const clean = meters !== null && Number.isFinite(meters) && meters >= 0 ? meters : null;
    const targetSlot = slot ?? null;
    if (clean === this.distMeters && targetSlot === this.distSlot) return;
    this.distMeters = clean;
    this.distSlot = targetSlot;
    this.renderDistance();
  }

  private renderDistance(): void {
    const mEl = this.host.el('#qt-dist');
    const sEl = this.host.el('#qt-side-dist');
    if (this.distMeters === null) {
      if (!mEl.hidden) mEl.hidden = true;
      if (!sEl.hidden) sEl.hidden = true;
      this.distLastText = '';
      return;
    }
    const rounded = Math.round(this.distMeters);
    const label = `${rounded} m`;
    const slot: TrackerSlot =
      this.distSlot ??
      (this.vms[this.lastLegacySlot] ? this.lastLegacySlot : this.vms.main ? 'main' : 'side');
    const active = slot === 'main' ? mEl : sEl;
    const other = slot === 'main' ? sEl : mEl;
    if (!other.hidden) other.hidden = true;
    active.hidden = false;
    const key = `${slot}|${label}`;
    if (key !== this.distLastText) {
      this.distLastText = key;
      active.textContent = label;
    }
    active.classList.toggle('is-near', rounded < 8);
    active.classList.toggle('is-mid', rounded >= 8 && rounded <= 60);
  }

  /** S2 5.6: explicitly set waiting state (time / season / tide) on a tracker slot (null clears override) */
  setWaiting(reason: string | null, slot?: TrackerSlot): void {
    const target: TrackerSlot =
      slot ?? (this.vms[this.lastLegacySlot] ? this.lastLegacySlot : this.vms.main ? 'main' : 'side');
    const clean = reason?.trim() ? reason.trim() : null;
    if (this.explicitWait[target] === clean) return;
    this.explicitWait[target] = clean;
    this.renderWait(target);
  }

  getSlot(slot: TrackerSlot): TrackerVM | null {
    return this.vms[slot];
  }

  private renderSlot(slot: TrackerSlot, vm: TrackerVM | null): void {
    const p = slot === 'main' ? '#qt' : '#qt-side';
    if (!vm) {
      this.renderWait(slot);
      return;
    }
    this.host.el(`${p}-line`).textContent = vm.line;
    this.host.el(`${p}-name`).textContent = vm.name;
    this.host.el(`${p}-obj`).textContent = vm.objective;
    this.renderWait(slot);
  }

  private renderWait(slot: TrackerSlot): void {
    const p = slot === 'main' ? '#qt' : '#qt-side';
    const vm = this.vms[slot];
    const waitEl = this.host.el(`${p}-wait`);
    const labelEl = this.host.el(`${p}-wait-label`);
    const icoEl = this.host.el(`${p}-wait-ico`) as HTMLImageElement;
    const warnEl = this.host.el(`${p}-warn`);
    const cardWrap = this.host.el(slot === 'main' ? '#quest-tracker-main' : '#quest-tracker-side');
    if (!vm) {
      waitEl.hidden = true;
      icoEl.hidden = true;
      warnEl.hidden = true;
      cardWrap.classList.remove('is-waiting');
      return;
    }
    const rawWait = this.explicitWait[slot] ?? vm.waiting ?? extractWaitFromWarn(vm.warn);
    const badge = parseWaitingReason(rawWait);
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
    const hasMain = !!this.vms.main;
    const hasSide = !!this.vms.side;
    const showMainCard = hasMain && !this.hiddenPref.main;
    const showSideCard = hasSide && !this.hiddenPref.side;
    const showMainRestore = hasMain && this.hiddenPref.main;
    const showSideRestore = hasSide && this.hiddenPref.side;

    this.host.el('#quest-tracker-main').hidden = !showMainCard;
    this.host.el('#quest-tracker-side').hidden = !showSideCard;
    this.host.el('#qt-restore-main').hidden = !showMainRestore;
    this.host.el('#qt-restore-side').hidden = !showSideRestore;
    this.host.el('#qt-restore-bar').hidden = !showMainRestore && !showSideRestore;
    this.host.el('#quest-tracker').hidden = !hasMain && !hasSide;
  }
}
