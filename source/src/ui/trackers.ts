/**
 * S2 3.2: Split on-screen quest tracker (main-line slot + side-quest slot).
 * Each slot has its own state, dedup key, and persisted hide toggle in localStorage
 * so updating one slot never overwrites or jumps the other.
 */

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
          <span class="qt-obj" id="qt-side-obj"></span>
          <span class="qt-warn" id="qt-side-warn" hidden></span>
        </button>
        <button type="button" class="qt-hide" id="qt-hide-side" data-hide-slot="side" aria-label="隱藏支線追蹤" title="隱藏">−</button>
      </div>
      <div class="qt-restore-bar" id="qt-restore-bar" hidden>
        <button type="button" class="qt-restore is-main" id="qt-restore-main" data-show-slot="main" aria-label="顯示主線追蹤" hidden>主線 +</button>
        <button type="button" class="qt-restore is-side" id="qt-restore-side" data-show-slot="side" aria-label="顯示支線追蹤" hidden>支線 +</button>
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

  getSlot(slot: TrackerSlot): TrackerVM | null {
    return this.vms[slot];
  }

  private renderSlot(slot: TrackerSlot, vm: TrackerVM | null): void {
    const p = slot === 'main' ? '#qt' : '#qt-side';
    if (!vm) return;
    this.host.el(`${p}-line`).textContent = vm.line;
    this.host.el(`${p}-name`).textContent = vm.name;
    this.host.el(`${p}-obj`).textContent = vm.objective;
    const w = this.host.el(`${p}-warn`);
    w.textContent = vm.warn;
    w.hidden = !vm.warn;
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
