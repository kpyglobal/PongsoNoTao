/**
 * S3 3.4: Single-active side-quest picker.
 * Enforces at most ONE side quest in progress at a time; the player chooses from a curated short list
 * grouped by giver portraits. Feature-detects logic APIs (`currentSide`, `availableSides`, `pickSide`,
 * `clearSide`) when present, and falls back to UI-level single-slot selection persisted in
 * `localStorage['tao-active-side-quest']` until the logic branch is merged.
 */
import type { QuestCardVM } from './dom';
import { giverForQuest, giverPortraitKey, h, resolvePortrait, type NbCell, type NbChip, type NbGridPage } from './notebookV2';

export const ACTIVE_SIDE_STORAGE_KEY = 'tao-active-side-quest';
const SHORT_LIST_LIMIT = 6;

export interface SideQuestApi {
  /** Return the single currently active side-quest id, or null if none is active. */
  currentSide?: () => string | null;
  /** Return the short list of selectable side-quest ids (optional; UI curates up to 6 if omitted). */
  availableSides?: () => string[];
  /** Start or switch to the given side quest as the sole in-progress side quest. */
  pickSide?: (questId: string) => boolean | void;
  /** Clear / pause the currently in-progress side quest. */
  clearSide?: () => void;
}

export interface SidePickerInput {
  quests: QuestCardVM[];
  api: SideQuestApi | null;
  selectedGiver: string;
  showAllMode: boolean;
  onSelectGiver: (giverId: string) => void;
  onToggleShowAll: () => void;
  onPick: (q: QuestCardVM) => void;
  onClear: () => void;
  onFocusQuest: (questId: string) => void;
  renderDetail: (box: HTMLElement, q: QuestCardVM, picked: boolean, hasOtherActive: boolean) => void;
}

let memoryActiveSide: string | null | undefined = undefined;

/** Returns quest id when picked, '' when explicitly cleared, or null when never set. */
export function readStoredActiveSide(): string | null {
  try {
    const v = localStorage.getItem(ACTIVE_SIDE_STORAGE_KEY);
    if (v === '') {
      memoryActiveSide = '';
      return '';
    }
    if (v && v.trim()) {
      memoryActiveSide = v.trim();
      return memoryActiveSide;
    }
  } catch {
    /* private mode */
  }
  return memoryActiveSide === undefined ? null : memoryActiveSide;
}

export function writeStoredActiveSide(id: string | null): void {
  memoryActiveSide = id === null ? '' : id;
  try {
    if (id) localStorage.setItem(ACTIVE_SIDE_STORAGE_KEY, id);
    else localStorage.setItem(ACTIVE_SIDE_STORAGE_KEY, '');
  } catch {
    /* private mode */
  }
}

interface LogicQuestSideHost {
  oneSide?: boolean;
  sideCurrent?: () => { id?: string } | string | null;
  sideChoices?: (limit?: number) => { choices?: Array<{ id?: string } | string> } | null;
  startSide?: (questId: string) => { ok?: boolean } | boolean | void;
  stopSide?: () => void;
}

function sideId(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && v !== null && 'id' in v) {
    const id = (v as { id?: unknown }).id;
    return typeof id === 'string' && id ? id : null;
  }
  return null;
}

function sideIdList(v: unknown): string[] {
  const list = Array.isArray(v) ? v : (v && typeof v === 'object' && Array.isArray((v as { choices?: unknown }).choices)
    ? (v as { choices: unknown[] }).choices
    : []);
  return list.map(sideId).filter((id): id is string => !!id);
}

/** Adapt logic `availableSides()` / `currentSide()` shapes (object or id) into the UI SideQuestApi. */
export function normalizeSideQuestApi(api: SideQuestApi | null | undefined): SideQuestApi | null {
  if (!api) return null;
  return {
    currentSide: api.currentSide
      ? () => sideId(api.currentSide?.())
      : undefined,
    availableSides: api.availableSides
      ? () => sideIdList(api.availableSides?.())
      : undefined,
    pickSide: api.pickSide
      ? (questId: string) => {
          const r = api.pickSide?.(questId) as boolean | void | { ok?: boolean };
          return typeof r === 'boolean' ? r : r?.ok;
        }
      : undefined,
    clearSide: api.clearSide,
  };
}

export function probeGlobalSideApi(): SideQuestApi | null {
  const w = window as unknown as {
    __TAO_SIDE_QUESTS__?: SideQuestApi;
    __TAO_RPG__?: { quests?: LogicQuestSideHost };
  };
  if (w.__TAO_SIDE_QUESTS__) return normalizeSideQuestApi(w.__TAO_SIDE_QUESTS__);
  const q = w.__TAO_RPG__?.quests;
  if (q && q.oneSide && typeof q.sideCurrent === 'function' && typeof q.startSide === 'function') {
    return {
      currentSide: () => {
        const cur = q.sideCurrent?.();
        if (!cur) return null;
        return typeof cur === 'string' ? cur : (cur.id ?? null);
      },
      availableSides:
        typeof q.sideChoices === 'function'
          ? () => {
              const res = q.sideChoices?.(SHORT_LIST_LIMIT);
              const list = res?.choices ?? [];
              return list.map((c) => (typeof c === 'string' ? c : (c.id ?? ''))).filter(Boolean);
            }
          : undefined,
      pickSide: (questId: string) => {
        const r = q.startSide?.(questId);
        return typeof r === 'boolean' ? r : r?.ok;
      },
      clearSide: typeof q.stopSide === 'function' ? () => q.stopSide?.() : undefined,
    };
  }
  return null;
}

/** Resolve the single active side-quest id from logic API (if present) or UI fallback storage. */
export function resolveActiveSideId(sides: QuestCardVM[], api: SideQuestApi | null): string | null {
  const effectiveApi = api ?? probeGlobalSideApi();
  if (effectiveApi?.currentSide) {
    const id = effectiveApi.currentSide();
    if (id && sides.some((q) => q.id === id && q.status !== 'done' && q.status !== 'locked')) return id;
    return null;
  }
  const stored = readStoredActiveSide();
  if (stored === '') return null;
  if (stored && sides.some((q) => q.id === stored && q.status === 'active')) return stored;
  // Fall back to tracked side quest if one is already explicitly tracked by QuestEngine
  const trackedSide = sides.find((q) => q.tracked && q.status === 'active');
  if (trackedSide) return trackedSide.id;
  return null;
}

/** Curate a short list (<= 6) of selectable side quests spread across distinct givers. */
function curateShortList(sides: QuestCardVM[], activeId: string | null, api: SideQuestApi | null): QuestCardVM[] {
  const effectiveApi = api ?? probeGlobalSideApi();
  if (effectiveApi?.availableSides) {
    const allowed = new Set(effectiveApi.availableSides());
    // a side quest the next main chapter waits for is never cut off the short list
    const matched = sides.filter((q) => allowed.has(q.id) || q.id === activeId).sort((a, b) => Number(!!b.gatesMain) - Number(!!a.gatesMain));
    if (matched.length) return matched.slice(0, SHORT_LIST_LIMIT);
  }
  const candidates = sides.filter((q) => q.status === 'active' && !q.placeholder);
  const pool = candidates.length ? candidates : sides.filter((q) => q.status === 'active');

  const picked: QuestCardVM[] = [];
  const usedIds = new Set<string>();
  const usedGivers = new Set<string>();

  // Put the single active side quest first if present
  if (activeId) {
    const cur = sides.find((q) => q.id === activeId);
    if (cur) {
      picked.push(cur);
      usedIds.add(cur.id);
      usedGivers.add(giverForQuest(cur).id);
    }
  }

  // First pass: one per giver for variety across portraits
  for (const q of pool) {
    if (picked.length >= SHORT_LIST_LIMIT) break;
    if (usedIds.has(q.id)) continue;
    const g = giverForQuest(q).id;
    if (usedGivers.has(g)) continue;
    picked.push(q);
    usedIds.add(q.id);
    usedGivers.add(g);
  }

  // Second pass: fill remaining slots up to SHORT_LIST_LIMIT
  for (const q of pool) {
    if (picked.length >= SHORT_LIST_LIMIT) break;
    if (usedIds.has(q.id)) continue;
    picked.push(q);
    usedIds.add(q.id);
  }

  return picked;
}

function buildActiveSlotBanner(
  activeQuest: QuestCardVM | null,
  onFocus: (id: string) => void,
  onClear: () => void,
): HTMLElement {
  const wrap = h('div', `sp-slot${activeQuest ? ' has-active' : ' is-empty'}`);
  wrap.id = 'side-active-slot';
  wrap.dataset.activeSide = activeQuest?.id ?? '';

  if (activeQuest) {
    const gv = giverForQuest(activeQuest);
    const go = h('button', 'sp-slot-main') as HTMLButtonElement;
    go.type = 'button';
    const img = document.createElement('img');
    img.className = 'sp-slot-ava';
    img.src = resolvePortrait(giverPortraitKey(gv, false));
    img.alt = '';
    img.decoding = 'async';
    img.onerror = () => img.remove();
    go.append(
      img,
      h('span', 'sp-slot-tag', '進行中'),
      h('span', 'sp-slot-name', activeQuest.name),
    );
    go.addEventListener('click', () => onFocus(activeQuest.id));

    const clearBtn = h('button', 'sp-slot-clear', '換別的') as HTMLButtonElement;
    clearBtn.type = 'button';
    clearBtn.dataset.sideClear = '1';
    clearBtn.setAttribute('aria-label', '暫停目前支線');
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClear();
    });
    wrap.append(go, clearBtn);
  } else {
    wrap.append(
      h('span', 'sp-slot-tag muted', '一次一個'),
      h('span', 'sp-slot-hint', '從下方清單選一個支線開始'),
    );
  }
  return wrap;
}

export function buildSideQuestPage(inp: SidePickerInput): NbGridPage {
  const sides = inp.quests.filter((q) => q.line === 'side');
  const activeId = resolveActiveSideId(sides, inp.api);
  const activeQuest = activeId ? sides.find((q) => q.id === activeId) ?? null : null;

  // Source pool: curated short list by default (<= 6) unless user toggled "全部" or picked a giver portrait
  const shortList = curateShortList(sides, activeId, inp.api);
  const baseList = inp.showAllMode || inp.selectedGiver !== 'all' ? sides : shortList;

  // Giver portrait strip built from all available/active sides (or all sides in showAllMode)
  const giverSource = inp.showAllMode ? sides : sides.filter((q) => q.status === 'active');
  const groups = new Map<string, { id: string; label: string; portrait: string; quests: QuestCardVM[] }>();
  for (const q of giverSource.length ? giverSource : sides) {
    const g = giverForQuest(q);
    const rec = groups.get(g.id) ?? { ...g, quests: [] };
    rec.quests.push(q);
    groups.set(g.id, rec);
  }
  const orderedGroups = [...groups.values()].sort((a, b) => b.quests.length - a.quests.length);

  const chips: NbChip[] = [
    {
      id: 'all',
      label: inp.showAllMode ? '全部支線' : '小清單',
      count: String(inp.showAllMode ? sides.length : shortList.length),
      active: inp.selectedGiver === 'all',
      onClick: () => inp.onSelectGiver('all'),
    },
    ...orderedGroups.map((g) => ({
      id: g.id,
      label: g.label,
      count: String(g.quests.length),
      portrait: giverPortraitKey(g, g.quests.every((q) => q.status === 'locked')),
      locked: g.quests.every((q) => q.status === 'locked'),
      active: inp.selectedGiver === g.id,
      onClick: () => inp.onSelectGiver(g.id),
    })),
  ];

  const order = { active: 0, done: 1, locked: 2 } as const;
  const filtered = (inp.selectedGiver === 'all' ? baseList : (groups.get(inp.selectedGiver)?.quests ?? []))
    .map((q, i) => ({ q, i }))
    .sort(
      (a, b) =>
        Number(b.q.id === activeId) - Number(a.q.id === activeId) ||
        Number(!!b.q.gatesMain) - Number(!!a.q.gatesMain) ||
        order[a.q.status] - order[b.q.status] ||
        a.i - b.i,
    )
    .map((x) => x.q);

  const shown = inp.selectedGiver === 'all' && !inp.showAllMode ? filtered.slice(0, SHORT_LIST_LIMIT) : filtered;

  const cells: NbCell[] = shown.map((q) => {
    const gv = giverForQuest(q);
    const isPicked = q.id === activeId;
    // Strictly only the single picked side quest carries mark='active'
    const mark = q.status === 'done' ? 'done' : q.status === 'locked' ? 'locked' : isPicked ? 'active' : 'none';
    return {
      key: q.id,
      title: q.name,
      mark,
      art: resolvePortrait(giverPortraitKey(gv, q.status === 'locked')),
      artStyle: q.status === 'locked' ? 'silhouette' : 'portrait',
      tracked: isPicked,
      badge: q.isNew ? '新' : q.status === 'active' && q.wait ? q.wait : !isPicked && q.status === 'active' ? (q.gatesMain ? '主線需要' : '可接') : undefined,
      dim: q.status === 'active' && !!q.wait,
      data: { qid: q.id, line: 'side', giver: gv.id, picked: isPicked ? '1' : '0' },
      render: (box) => inp.renderDetail(box, q, isPicked, !!activeId && !isPicked),
    };
  });

  const tools = h('div', 'nb-tools sp-tools');
  const modeBtn = h(
    'button',
    'nb-filter-btn sp-toggle-all',
    inp.showAllMode ? '回到小清單' : `看全部支線（${sides.length}）`,
  ) as HTMLButtonElement;
  modeBtn.type = 'button';
  modeBtn.addEventListener('click', () => inp.onToggleShowAll());
  tools.append(h('span', 'nb-legend', '支線一次進行一個'), modeBtn);

  const doneCount = sides.filter((q) => q.status === 'done').length;
  // every side quest the player could accept right now (not the 6-card cap); it drops as quests are accepted or finished
  const readyCount = sides.filter((q) => q.status === 'active' && !q.placeholder && q.id !== activeId).length;
  const hiddenReady = inp.showAllMode ? 0 : Math.max(0, readyCount - shortList.filter((q) => q.status === 'active' && q.id !== activeId).length);
  if (hiddenReady > 0) tools.append(h('span', 'nb-legend sp-more', `還有 ${hiddenReady} 個可接，點「看全部支線」`));
  return {
    heading: '支線任務',
    sub: `進行中 ${activeQuest ? 1 : 0} / 1・可接 ${readyCount}・完成 ${doneCount}`,
    banner: buildActiveSlotBanner(activeQuest, inp.onFocusQuest, inp.onClear),
    chips,
    chipsStyle: 'portraits',
    cells,
    tools,
    perPage: 6,
    preferKey: activeId ?? shown[0]?.id,
    empty: '目前沒有可接的支線。完成主線任務、拜訪各部落的長輩後，會有新的支線開放。',
  };
}
