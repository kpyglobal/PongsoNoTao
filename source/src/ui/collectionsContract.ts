/**
 * S3 5.7: Collections / Album snapshot contract and feature-detecting shim.
 *
 * When `systems/collections.ts` (logic branch) is merged, pass its snapshot via
 * `ui.setCollectionsSnapshot(snapshot)` (or register a provider via `ui.collectionsProvider`).
 * Until then, `buildFallbackAlbumSnapshot()` groups the existing 34 photo spots, underwater
 * scenes, and activity songs into island album groups with story/card/lookout rewards.
 */
import type { PhotoSpotDef } from '../content/types';
import type { GameState } from '../core/state';
import { CARD_ART } from './cards';
import { diveImageIds, diveUrl } from './dive';
import type { AlbumVM, SongVM } from './phase1b';

export type CollectionRewardKind = 'story' | 'card' | 'lookout';

export interface CollectionRewardVM {
  kind: CollectionRewardKind;
  id?: string;
  title: string;
  detail?: string;
  /** optional existing portrait id (e.g. 'elder_yayo') for story rewards */
  portrait?: string;
  /** optional existing photo spot id (e.g. 'ps_p04') for card / lookout rewards */
  spot?: string;
}

export interface CollectionItemVM {
  id: string;
  name: string;
  collected: boolean;
  /** existing photo spot id (e.g. 'ps_p01'); used for full photo + silhouette source */
  spot?: string;
  /** thumbnail URL (defaults to CARD_ART.thumb(spot) when spot is set) */
  thumb?: string;
  /** optional note shown in detail pane */
  note?: string;
  /** underwater scene metadata (when this item is an underwater photo) */
  uwKind?: 'A' | 'B';
  uwTitle?: string;
  /** activity song metadata (when this item is a song) */
  song?: SongVM;
}

export interface CollectionGroupVM {
  id: string;
  title: string;
  category?: 'photo' | 'underwater' | 'song' | 'ingredient' | 'recipe' | 'word' | 'marine';
  items: CollectionItemVM[];
  /** optional precomputed counts from logic layer (UI computes from items if omitted) */
  collected?: number;
  total?: number;
  /** explicit completion flag from logic layer (defaults to collected >= total && total > 0) */
  completed?: boolean;
  reward?: CollectionRewardVM | null;
}

export interface CollectionsSnapshot {
  groups: CollectionGroupVM[];
}

export const REWARD_KIND_ZH: Record<CollectionRewardKind, string> = {
  story: '長輩故事',
  card: '卡片',
  lookout: '觀景台',
};

export function groupProgress(g: CollectionGroupVM): { collected: number; total: number; completed: boolean } {
  const total = g.total ?? g.items.length;
  const collected = g.collected ?? g.items.filter((i) => i.collected).length;
  const completed = g.completed ?? (total > 0 && collected >= total);
  return { collected, total, completed };
}

function cleanSpotName(raw: string): string {
  return raw.replace(/（[^）]*）$/, '').replace(/\s*\([^)]*\)$/, '').trim();
}

const ROCK_IDS = new Set([
  'ps_p01', 'ps_p02', 'ps_p03', 'ps_p05', 'ps_p06', 'ps_p08', 'ps_p10',
  'ps_p11', 'ps_p12', 'ps_p14', 'ps_p15', 'ps_p17', 'ps_p19', 'ps_p22',
]);
const SKY_IDS = new Set(['ps_p09', 'ps_p13', 'ps_p20', 'ps_p28', 'ps_p29', 'ps_p30']);

interface LogicCollectionReward {
  kind: 'elder-story' | 'story' | 'card' | 'lookout';
  id?: string;
  name?: { zh?: string; en?: string } | string;
  title?: string;
  detail?: string;
  portrait?: string;
  spot?: string;
  unlocked?: boolean;
  claimed?: boolean;
}

interface LogicCollectionGroup {
  id: string;
  kind?: string;
  name?: { zh?: string; en?: string } | string;
  title?: string;
  items?: Array<{
    id: string;
    name?: string | { zh?: string; en?: string };
    found?: boolean;
    collected?: boolean;
    spot?: string;
    thumb?: string;
    note?: string;
  }>;
  found?: number;
  collected?: number;
  total?: number;
  complete?: boolean;
  completed?: boolean;
  reward?: LogicCollectionReward | null;
}

export function adaptLogicSnapshot(
  raw: { groups?: LogicCollectionGroup[] | unknown[] } | null | undefined,
  spots?: PhotoSpotDef[],
): CollectionsSnapshot | null {
  if (!raw || !Array.isArray(raw.groups) || raw.groups.length === 0) return null;
  const spotById = new Map<string, PhotoSpotDef>();
  if (spots) {
    for (const sp of spots) spotById.set(sp.id, sp);
  }
  const groups: CollectionGroupVM[] = [];
  for (const g of raw.groups as LogicCollectionGroup[]) {
    const rawItems = Array.isArray(g.items) ? g.items : [];
    const title =
      typeof g.title === 'string' && g.title
        ? g.title
        : typeof g.name === 'string'
          ? g.name
          : (g.name?.zh ?? g.name?.en ?? g.id);
    const kindNorm = g.kind ?? '';
    const category: CollectionGroupVM['category'] =
      kindNorm === 'photos' || kindNorm === 'photo'
        ? 'photo'
        : kindNorm === 'underwater'
          ? 'underwater'
          : kindNorm === 'marine'
            ? 'marine'
            : kindNorm === 'song' || kindNorm === 'songs'
              ? 'song'
              : kindNorm === 'ingredients' || kindNorm === 'ingredient'
                ? 'ingredient'
                : kindNorm === 'recipes' || kindNorm === 'recipe'
                  ? 'recipe'
                  : kindNorm === 'words' || kindNorm === 'word'
                    ? 'word'
                    : undefined;

    const items: CollectionItemVM[] = rawItems.map((it) => {
      const sp = spotById.get(it.spot ?? it.id);
      const isUw = it.id === 'uw:A' || it.id === 'uw:B';
      const uwKind = it.id === 'uw:A' ? 'A' : it.id === 'uw:B' ? 'B' : undefined;
      const itemName =
        typeof it.name === 'string' && it.name
          ? it.name
          : typeof it.name === 'object' && it.name
            ? (it.name.zh ?? it.name.en ?? it.id)
            : sp
              ? cleanSpotName(sp.name.zh)
              : isUw
                ? (uwKind === 'A' ? '水下美景 A' : '水下美景 B')
                : it.id;
      const diveSpot = it.id === 'uw:A' ? 'ps_u1' : it.id === 'uw:B' ? 'ps_u2' : it.id.startsWith('pov:') ? 'ps_u3' : undefined;
      const spotId = it.spot ?? (sp ? sp.id : /^ps_/.test(it.id) ? it.id : diveSpot);
      return {
        id: it.id,
        name: itemName,
        collected: Boolean(it.collected ?? it.found),
        spot: spotId,
        thumb: it.thumb ?? (spotId ? CARD_ART.thumb(spotId) : uwKind ? diveUrl(diveImageIds(uwKind)[0], true) : undefined),
        note: it.note ?? (sp && sp.name.zh !== cleanSpotName(sp.name.zh) ? sp.name.zh : undefined),
        uwKind,
      };
    });

    let reward: CollectionRewardVM | null = null;
    if (g.reward) {
      const rk: CollectionRewardKind =
        g.reward.kind === 'elder-story' || g.reward.kind === 'story'
          ? 'story'
          : g.reward.kind === 'lookout'
            ? 'lookout'
            : 'card';
      const rTitle =
        g.reward.title ??
        (typeof g.reward.name === 'string' ? g.reward.name : (g.reward.name?.zh ?? g.reward.name?.en ?? REWARD_KIND_ZH[rk]));
      reward = {
        kind: rk,
        id: g.reward.id,
        title: rTitle,
        detail: g.reward.detail,
        portrait: g.reward.portrait,
        spot: g.reward.spot,
      };
    }

    groups.push({
      id: g.id,
      title,
      category,
      items,
      collected: g.collected ?? g.found,
      total: g.total,
      completed: g.completed ?? g.complete,
      reward,
    });
  }
  return groups.length > 0 ? { groups } : null;
}

/** Feature-detect optional global collections bridge (`__TAO_COLLECTIONS__` or `__TAO_RPG__.collections`). */
export function probeGlobalCollections(spots?: PhotoSpotDef[]): CollectionsSnapshot | null {
  const w = window as unknown as {
    __TAO_COLLECTIONS__?: { snapshot?: () => CollectionsSnapshot | null };
    __TAO_RPG__?: { collections?: { snapshot?: () => { groups?: LogicCollectionGroup[] } | null } };
  };
  try {
    const snap = w.__TAO_COLLECTIONS__?.snapshot?.();
    if (snap && Array.isArray(snap.groups) && snap.groups.length > 0) return snap;
  } catch {
    /* ignore */
  }
  try {
    const logicSnap = w.__TAO_RPG__?.collections?.snapshot?.();
    const adapted = adaptLogicSnapshot(logicSnap, spots);
    if (adapted) return adapted;
  } catch {
    /* ignore */
  }
  return null;
}

/** Fallback album groups built from existing in-repo photoSpots + AlbumVM when collections.ts is absent. */
export function buildFallbackAlbumSnapshot(
  state: GameState,
  spots: PhotoSpotDef[],
  albumVM: AlbumVM | null,
): CollectionsSnapshot {
  const shot = state.album;
  const landSpots = spots.filter((s) => !s.id.startsWith('ps_u'));

  const toItem = (sp: PhotoSpotDef): CollectionItemVM => ({
    id: sp.id,
    name: cleanSpotName(sp.name.zh),
    collected: shot.has(sp.id),
    spot: sp.id,
    thumb: CARD_ART.thumb(sp.id),
    note: sp.name.zh !== cleanSpotName(sp.name.zh) ? sp.name.zh : undefined,
  });

  const rockItems = landSpots.filter((s) => ROCK_IDS.has(s.id)).map(toItem);
  const skyItems = landSpots.filter((s) => SKY_IDS.has(s.id)).map(toItem);
  const villageItems = landSpots.filter((s) => !ROCK_IDS.has(s.id) && !SKY_IDS.has(s.id)).map(toItem);

  const seaSongItems: CollectionItemVM[] = [];
  if (albumVM) {
    for (const u of albumVM.uw) {
      const imgId = diveImageIds(u.kind)[0];
      seaSongItems.push({
        id: `uw:${u.kind}`,
        name: u.title.replace(/^水下美景 [AB]｜/, ''),
        collected: u.have,
        spot: u.kind === 'A' ? 'ps_u1' : 'ps_u2',
        thumb: diveUrl(imgId, true),
        uwKind: u.kind,
        uwTitle: u.title,
      });
    }
    for (const s of albumVM.songs) {
      seaSongItems.push({
        id: `song:${s.id}`,
        name: s.have ? s.title : s.activity,
        collected: s.have,
        song: s,
      });
    }
  }

  const groups: CollectionGroupVM[] = [];
  if (rockItems.length) {
    groups.push({
      id: 'rocks',
      title: '海岸奇岩',
      category: 'photo',
      items: rockItems,
      reward: {
        kind: 'card',
        id: 'card_coastal_rocks',
        title: '海岸奇岩明信片',
        detail: '已拍齊環島海岸的岩石地標，整理成一張收藏卡片。',
        spot: 'ps_p01',
      },
    });
  }
  if (skyItems.length) {
    groups.push({
      id: 'sky',
      title: '日出與夜色',
      category: 'photo',
      items: skyItems,
      reward: {
        kind: 'lookout',
        id: 'lookout_sky_view',
        title: '高處觀景台',
        detail: '拍齊清晨、黃昏與夜晚的天色後，手札記下了能俯瞰整片海面的觀景台。',
        spot: 'ps_p04',
      },
    });
  }
  if (villageItems.length) {
    groups.push({
      id: 'villages',
      title: '部落與山海',
      category: 'photo',
      items: villageItems,
      reward: {
        kind: 'story',
        id: 'story_six_villages',
        title: '長輩口中的六部落',
        detail: '走過六個部落、港口與山林，長輩在涼亭裡細細說起島上各部落彼此走動的故事。',
        portrait: 'elder_yayo',
      },
    });
  }
  if (seaSongItems.length) {
    groups.push({
      id: 'sea_song',
      title: '水下與歌謠',
      category: 'underwater',
      items: seaSongItems,
      reward: {
        kind: 'story',
        id: 'story_sea_songs',
        title: '海與歌謠的記憶',
        detail: '見過海底的魚群，也聽見族人在工作與海上唱起的歌謠。',
        portrait: 'elder_f_yayo',
      },
    });
  }

  return { groups };
}
