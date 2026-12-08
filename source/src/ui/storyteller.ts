/**
 * S4 7.2: Storyteller elder portrait catalog & resolver.
 * Uses the 12 existing elder portraits already shipped in `public/assets/portraits/*.webp`.
 */
import { assetUrl } from '../core/paths';
import { isEn } from './i18n';
import { pickStoryText, type StoryEntry } from './storyContract';

export interface ElderPortraitDef {
  id: string;
  portrait: string;
  village: string;
  gender: 'm' | 'f';
  zh: string;
  en: string;
}

/** The 12 existing elder NPCs / portraits from content/npcs/cast.json. */
export const ELDER_PORTRAITS: readonly ElderPortraitDef[] = [
  { id: 'elder_yayo', portrait: 'elder_yayo', village: 'yayo', gender: 'm', zh: '椰油的長輩', en: 'Yayo elder' },
  { id: 'elder_imorod', portrait: 'elder_imorod', village: 'imorod', gender: 'm', zh: '紅頭的長輩', en: 'Imorod elder' },
  { id: 'elder_ivalino', portrait: 'elder_ivalino', village: 'ivalino', gender: 'm', zh: '野銀的長輩', en: 'Ivalino elder' },
  { id: 'elder_iraraley', portrait: 'elder_iraraley', village: 'iraraley', gender: 'm', zh: '朗島的長輩', en: 'Iraraley elder' },
  { id: 'elder_iranmeylek', portrait: 'elder_iranmeylek', village: 'iranmeylek', gender: 'm', zh: '東清的長輩', en: 'Iranmeylek elder' },
  { id: 'elder_iratay', portrait: 'elder_iratay', village: 'iratay', gender: 'm', zh: '漁人的長輩', en: 'Iratay elder' },
  { id: 'elder_f_yayo', portrait: 'elder_f_yayo', village: 'yayo', gender: 'f', zh: '椰油的女性長輩', en: 'Yayo woman elder' },
  { id: 'elder_f_iraraley', portrait: 'elder_f_iraraley', village: 'iraraley', gender: 'f', zh: '朗島的女性長輩', en: 'Iraraley woman elder' },
  { id: 'elder_f_iranmeylek', portrait: 'elder_f_iranmeylek', village: 'iranmeylek', gender: 'f', zh: '東清的女性長輩', en: 'Iranmeylek woman elder' },
  { id: 'elder_f_iratay', portrait: 'elder_f_iratay', village: 'iratay', gender: 'f', zh: '漁人的女性長輩', en: 'Iratay woman elder' },
  { id: 'villager_taro', portrait: 'villager_taro', village: 'ivalino', gender: 'f', zh: '水芋田長輩', en: 'Taro field elder' },
  { id: 'weaver_elder', portrait: 'weaver_elder', village: 'imorod', gender: 'f', zh: '織布的婦女長輩', en: 'Weaving elder' },
] as const;

const ELDER_BY_ID = new Map<string, ElderPortraitDef>(ELDER_PORTRAITS.map((e) => [e.id, e]));

const ELDER_ALIASES: Record<string, string> = {
  elder_f_ivalino: 'villager_taro',
  elder_f_imorod: 'weaver_elder',
  taro_elder: 'villager_taro',
  weaver: 'weaver_elder',
  yayo: 'elder_yayo',
  imorod: 'elder_imorod',
  ivalino: 'elder_ivalino',
  iraraley: 'elder_iraraley',
  iranmeylek: 'elder_iranmeylek',
  iratay: 'elder_iratay',
};

export interface ResolvedStoryteller {
  id: string;
  portraitKey: string;
  portraitUrl: string;
  name: string;
}

function hashIndex(seed: string, len: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % len;
}

function lookupElder(raw?: string): ElderPortraitDef | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/\.webp$/, '').replace(/^.*\//, '');
  if (!key) return null;
  const direct = ELDER_BY_ID.get(key);
  if (direct) return direct;
  const alias = ELDER_ALIASES[key];
  if (alias) return ELDER_BY_ID.get(alias) ?? null;
  return null;
}

export function elderPortraitUrl(portraitKeyOrUrl: string): string {
  if (portraitKeyOrUrl.includes('/') || portraitKeyOrUrl.includes('.') || portraitKeyOrUrl.includes(':')) {
    return portraitKeyOrUrl;
  }
  return assetUrl(`assets/portraits/${portraitKeyOrUrl}.webp`);
}

/** Pick one of the 12 existing elder portraits by narrator/elder/portrait/village id. */
export function resolveStoryteller(story: StoryEntry): ResolvedStoryteller {
  // playfix r3 N4: the NPC who really tells it in game (same portrait and name as the dialogue box)
  if (story.teller) {
    const t = story.teller;
    return { id: t.id, portraitKey: t.portrait, portraitUrl: elderPortraitUrl(t.portrait), name: isEn() ? t.en || t.zh : t.zh };
  }
  const customName = pickStoryText(story.narratorName);
  const match =
    lookupElder(story.narrator) ??
    lookupElder(story.elder) ??
    lookupElder(story.portrait) ??
    lookupElder(story.village);

  if (match) {
    return {
      id: match.id,
      portraitKey: match.portrait,
      portraitUrl: elderPortraitUrl(match.portrait),
      name: customName || (isEn() ? match.en : match.zh),
    };
  }

  // If the story explicitly supplies another existing portrait key or URL, honor it
  const explicitPortrait = (story.portrait ?? '').trim();
  if (explicitPortrait) {
    const key = explicitPortrait.replace(/\.webp$/, '').replace(/^.*\//, '');
    return {
      id: story.narrator || story.elder || key || 'elder_yayo',
      portraitKey: key || 'elder_yayo',
      portraitUrl: elderPortraitUrl(explicitPortrait),
      name: customName || (isEn() ? 'Elder' : '部落長輩'),
    };
  }

  // Deterministic fallback among the 12 elders based on story id
  const fallback = ELDER_PORTRAITS[hashIndex(story.id || 'story', ELDER_PORTRAITS.length)];
  return {
    id: fallback.id,
    portraitKey: fallback.portrait,
    portraitUrl: elderPortraitUrl(fallback.portrait),
    name: customName || (isEn() ? fallback.en : fallback.zh),
  };
}
