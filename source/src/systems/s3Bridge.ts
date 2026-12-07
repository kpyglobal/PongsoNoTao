/**
 * S4 item 0: thin adapter between the S3 engine APIs and what the S3 UI probes.
 *  - side quests: window.__TAO_SIDE_QUESTS__ and UI.setSideQuestApi({ currentSide, availableSides, pickSide, clearSide })
 *  - collections: UI.setCollectionsSnapshot(snapshot) whenever the snapshot may have changed
 * Both UI methods are feature-detected (the UI lives on another branch), so this file is safe without them.
 */
import type { QuestEngine } from '../quests/engine';
import type { QuestDef } from '../quests/types';
import type { Collections } from './collections';

export interface SideQuestInfo {
  id: string;
  name: { zh: string; en: string };
  giver?: 'f' | 'm';
  village?: string | null;
  step: number;
  steps: number;
}

export interface SideQuestApi {
  currentSide(): SideQuestInfo | null;
  availableSides(limit?: number): { current: SideQuestInfo | null; choices: SideQuestInfo[]; more: number };
  pickSide(id: string): { ok: boolean; replaced: string | null };
  clearSide(): void;
}

export function sideInfo(e: QuestEngine, q: QuestDef): SideQuestInfo {
  return { id: q.id, name: q.name, giver: q.giver, village: q.village, step: e.active.get(q.id) ?? 0, steps: q.steps.length };
}

export function makeSideQuestApi(e: QuestEngine, onChange: () => void): SideQuestApi {
  return {
    currentSide: () => {
      const q = e.sideCurrent();
      return q ? sideInfo(e, q) : null;
    },
    availableSides: (limit = 6) => {
      const r = e.sideChoices(limit);
      return { current: r.current ? sideInfo(e, r.current) : null, choices: r.choices.map((q) => sideInfo(e, q)), more: r.more };
    },
    pickSide: (id) => {
      const r = e.startSide(id);
      if (r.ok) onChange();
      return r;
    },
    clearSide: () => {
      e.stopSide();
      onChange();
    },
  };
}

type UIProbe = {
  setSideQuestApi?: (api: SideQuestApi) => void;
  setCollectionsSnapshot?: (s: ReturnType<Collections['snapshot']>) => void;
};

/** publish the side-quest API, switch the one-side rule on, and keep the UI's collections snapshot fresh */
export function wireS3(e: QuestEngine, c: Collections, ui: unknown, onChange: () => void): { pushCollections: () => void; sideApi: SideQuestApi } {
  const u = ui as UIProbe;
  const sideApi = makeSideQuestApi(e, onChange);
  (window as unknown as { __TAO_SIDE_QUESTS__: SideQuestApi }).__TAO_SIDE_QUESTS__ = sideApi;
  u.setSideQuestApi?.(sideApi);
  e.oneSide = true;
  const pushCollections = (): void => u.setCollectionsSnapshot?.(c.snapshot());
  const prevGroup = c.onGroupComplete;
  c.onGroupComplete = (g) => {
    prevGroup?.(g);
    pushCollections();
  };
  const prevClaim = c.onClaim;
  c.onClaim = (r, id) => {
    prevClaim?.(r, id);
    pushCollections();
  };
  pushCollections();
  return { pushCollections, sideApi };
}
