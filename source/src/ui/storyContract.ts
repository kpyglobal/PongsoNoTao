/**
 * S4 7.1: Story paper data contract, feature-detection for `window.__TAO_STORIES__` /
 * `window.__TAO_RPG__.stories`, and a small neutral stub when the logic API is not wired yet.
 *
 * Never edits, shortens, or invents Tao-language text: any `tao` fields supplied by logic
 * are rendered verbatim; fallback stub entries contain neutral Chinese/English UI copy only.
 */
import { assetUrl } from '../core/paths';
import { CARD_ART } from './cards';
import { isEn } from './i18n';
import { lookupStoryArt } from './storyArtManifest';

export interface StoryText {
  zh: string;
  en?: string;
  /** Optional Tao-language line supplied by content/logic; displayed verbatim, never altered. */
  tao?: string;
}

export interface StoryIllustration {
  /** Illustration slot / shot id (e.g. 'boat-beach'), resolved via storyArtManifest when no src/art/spot is given. */
  id?: string;
  shot?: string;
  /** Direct image URL (existing in-repo asset). */
  src?: string;
  /** Existing photo spot id (e.g. 'ps_p01') resolved via CARD_ART.photo(spot). */
  spot?: string;
  /** Logic-side asset path (same role as src). */
  art?: string;
  /** Paragraph index the picture follows (logic stories.json). */
  after?: number;
  caption?: string | StoryText;
  alt?: string | StoryText;
}

export interface StoryEntry {
  id: string;
  title: string | StoryText;
  kicker?: string | StoryText;
  /** Narrator / elder id (e.g. 'elder_yayo', 'elder_f_iranmeylek', 'weaver_elder', 'villager_taro'). */
  narrator?: string;
  elder?: string;
  narratorName?: string | StoryText;
  /** Optional portrait key or URL override. */
  portrait?: string;
  /** The elder the player is listening to (name + portrait as in the dialogue box); wins over narrator / portrait. */
  teller?: { id: string; portrait: string; zh: string; en: string };
  /** Story paragraphs (any of body / paragraphs / text accepted from logic layer). */
  body?: Array<string | StoryText> | { zh?: string[]; en?: string[]; tao?: string[] };
  paragraphs?: Array<string | StoryText>;
  text?: string | StoryText;
  /** Illustrations placed in the paper's illustration slots. Logic may pass a count or { art, alt, after }. */
  illustrations?: StoryIllustration[] | number | Array<StoryIllustration & { art?: string; after?: number; alt?: string | StoryText }>;
  illustration?: string | StoryIllustration;
  /** Defaults to true when omitted. */
  unlocked?: boolean;
  read?: boolean;
  village?: string;
  source?: string;
  /** True only for UI-side placeholder entries when no logic API is attached yet. */
  stub?: boolean;
}

export interface StoriesApi {
  list?: () => StoryEntry[];
  get?: (id: string) => StoryEntry | null | undefined;
  onOpen?: (cb: (storyOrId: StoryEntry | string) => void) => (() => void) | void;
  markRead?: (id: string) => void;
}

export interface StoryBlock {
  kind: 'para' | 'illus';
  zh?: string;
  en?: string;
  tao?: string;
  src?: string;
  caption?: string;
  alt?: string;
}

/** Pick zh or en text from a string or bilingual StoryText object without touching Tao text. */
export function pickStoryText(v: string | StoryText | undefined): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (isEn() && v.en) return v.en;
  return v.zh || v.en || '';
}

/** A raw slot id ("dream-fish", "mixed_pot", or the slot's own id) must never be shown to players as a caption. */
export function readableStoryText(text: string, slotId?: string): string {
  const t = text.trim();
  if (!t) return '';
  if (slotId && t.toLowerCase() === slotId.trim().toLowerCase()) return '';
  if (/^[a-z0-9]+(?:[_-][a-z0-9]+)+$/i.test(t)) return '';
  return t;
}

function toStoryAssetUrl(raw: string): string {
  const s = raw.trim();
  if (/^(?:https?:|data:|blob:|\.\.?\/)/i.test(s)) return s;
  return assetUrl(s);
}

export function resolveIllustrationSrc(ill: StoryIllustration, storyId?: string): string | null {
  const direct = ill.src?.trim() || ill.art?.trim();
  if (direct) return toStoryAssetUrl(direct);
  if (ill.spot && ill.spot.trim()) return CARD_ART.photo(ill.spot.trim());
  const shot = ill.shot?.trim() || ill.id?.trim();
  if (shot) {
    const manifestPath = lookupStoryArt(shot, storyId);
    if (manifestPath) return assetUrl(manifestPath);
  }
  return null;
}

export function normalizeIllustrations(story: StoryEntry): StoryIllustration[] {
  const out: StoryIllustration[] = [];
  if (story.illustration) {
    if (typeof story.illustration === 'string') {
      const s = story.illustration.trim();
      out.push(s.includes('/') || s.includes('.') ? { src: s } : { spot: s });
    } else {
      out.push(story.illustration);
    }
  }
  if (Array.isArray(story.illustrations)) {
    for (const ill of story.illustrations) {
      if (!ill) continue;
      const caption = ill.caption ?? (ill.alt && typeof ill.alt !== 'string' ? ill.alt : undefined);
      const alt = typeof ill.alt === 'string' ? ill.alt : pickStoryText(ill.alt) || pickStoryText(ill.caption);
      if (ill.art && !ill.src && !ill.spot) {
        out.push({ ...ill, src: ill.art, alt, caption });
      } else if (ill.alt && typeof ill.alt !== 'string') {
        out.push({ ...ill, alt, caption });
      } else {
        out.push(ill);
      }
    }
  }
  return out;
}

/** Normalize body/paragraphs/text + illustrations into interleaved blocks for the story paper. */
export function buildStoryBlocks(story: StoryEntry): StoryBlock[] {
  const rawParas: Array<string | StoryText> = [];
  if (Array.isArray(story.body) && story.body.length) {
    rawParas.push(...story.body);
  } else if (story.body && typeof story.body === 'object' && !Array.isArray(story.body)) {
    const b = story.body;
    if (Array.isArray(b.zh) || Array.isArray(b.en) || Array.isArray(b.tao)) {
      const n = Math.max(b.zh?.length ?? 0, b.en?.length ?? 0, b.tao?.length ?? 0);
      for (let i = 0; i < n; i++) {
        rawParas.push({ zh: b.zh?.[i] ?? '', en: b.en?.[i], tao: b.tao?.[i] });
      }
    }
  } else if (Array.isArray(story.paragraphs) && story.paragraphs.length) {
    rawParas.push(...story.paragraphs);
  } else if (story.text) {
    if (typeof story.text === 'string') {
      rawParas.push(...story.text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean));
    } else {
      const zhParts = (story.text.zh || '').split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      const enParts = (story.text.en || '').split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      const n = Math.max(zhParts.length, enParts.length, story.text.tao ? 1 : 0);
      for (let i = 0; i < n; i++) {
        rawParas.push({
          zh: zhParts[i] ?? '',
          en: enParts[i],
          tao: i === 0 ? story.text.tao : undefined,
        });
      }
    }
  }

  const illus = normalizeIllustrations(story);
  const blocks: StoryBlock[] = [];

  // Place first illustration near the top after opening paragraph (or at top if no paragraphs)
  const paraBlocks: StoryBlock[] = rawParas
    .map((p): StoryBlock => {
      if (typeof p === 'string') return { kind: 'para', zh: p };
      return { kind: 'para', zh: p.zh, en: p.en, tao: p.tao };
    })
    .filter((b) => Boolean((b.zh && b.zh.trim()) || (b.en && b.en.trim()) || (b.tao && b.tao.trim())));

  const illusItems = illus.map((ill) => ({
    after: typeof ill.after === 'number' && Number.isFinite(ill.after) ? Math.floor(ill.after) : undefined,
    block: {
      kind: 'illus' as const,
      src: resolveIllustrationSrc(ill, story.id) ?? undefined,
      caption: readableStoryText(pickStoryText(ill.caption), ill.id) || undefined,
      alt: readableStoryText(pickStoryText(ill.alt), ill.id) || readableStoryText(pickStoryText(ill.caption), ill.id) || pickStoryText(story.title),
    },
  }));

  if (!paraBlocks.length) return illusItems.map((x) => x.block);
  if (!illusItems.length) return paraBlocks;

  const beforeStart: StoryBlock[] = [];
  const afterMap = new Map<number, StoryBlock[]>();
  const unpositioned: StoryBlock[] = [];

  for (const item of illusItems) {
    if (item.after !== undefined) {
      if (item.after < 0) {
        beforeStart.push(item.block);
      } else {
        const slot = Math.min(paraBlocks.length - 1, item.after);
        const list = afterMap.get(slot);
        if (list) list.push(item.block);
        else afterMap.set(slot, [item.block]);
      }
    } else {
      unpositioned.push(item.block);
    }
  }

  for (const b of beforeStart) blocks.push(b);

  const stride = unpositioned.length ? Math.max(1, Math.floor(paraBlocks.length / unpositioned.length)) : 0;
  let unposIdx = 0;
  for (let i = 0; i < paraBlocks.length; i++) {
    blocks.push(paraBlocks[i]);
    const pinned = afterMap.get(i);
    if (pinned) {
      for (const b of pinned) blocks.push(b);
    }
    if (unposIdx < unpositioned.length && (i + 1) % stride === 0) {
      blocks.push(unpositioned[unposIdx++]);
    }
  }
  while (unposIdx < unpositioned.length) blocks.push(unpositioned[unposIdx++]);
  return blocks;
}

/**
 * Small neutral UI stub used only until the logic agent attaches `window.__TAO_STORIES__`,
 * `window.__TAO_RPG__.stories`, or calls `ui.setStoriesApi(api)`.
 * Uses existing in-repo spot watercolors and elder narrator ids; zero invented Tao text.
 */
export const STUB_STORIES: StoryEntry[] = [
  {
    id: 'story_harbor_welcome',
    title: { zh: '開元港的風向與潮水', en: 'Wind and Tide at Kaiyuan Harbour' },
    kicker: { zh: '椰油・長輩口述', en: 'Yayo · Elder Story' },
    narrator: 'elder_yayo',
    village: 'yayo',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '靠岸之前，長輩總是先看海面的顏色與風的方向。海流怎麼走，船頭就順著它轉，不硬碰浪頭。',
        en: 'Before landing, the elders read the colour of the sea and the turn of the wind, letting the bow follow the current rather than fight the swell.',
      },
      {
        zh: '剛踏上島嶼的人往往急著趕路，但在涼亭裡坐一會兒，聽聽海風吹過岸邊的聲音，整座島的步調自然會慢下來。',
        en: 'New arrivals often hurry along the road, yet resting a moment in the cool pavilion lets the rhythm of the island settle in.',
      },
      {
        zh: '遇見正在工作的族人，先打聲招呼，再問能不能靠近或拍照，這是島上最基本的禮貌。',
        en: 'When you meet someone at work, offer a greeting first and ask before stepping close or taking a photo.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p01',
        caption: { zh: '岸邊的岩石與海面', en: 'Coastal rock and sea' },
      },
    ],
  },
  {
    id: 'story_taro_water',
    title: { zh: '水芋田裡流動的山水', en: 'Mountain Water in the Taro Fields' },
    kicker: { zh: '野銀・長輩口述', en: 'Ivalino · Elder Story' },
    narrator: 'villager_taro',
    village: 'ivalino',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '順著山坡往下看，每一塊水芋田都連著細細的水路，讓清涼的山水慢慢流過田埂。',
        en: 'Looking down the slope, every taro plot is linked by narrow channels carrying cool mountain water past the bunds.',
      },
      {
        zh: '芋田是各家長期照顧的田地，走過時沿著田埂外緣慢慢走，不隨意踏進田裡，也不摘取地裡的葉子。',
        en: 'Each field is tended by a family over generations. Walk along the outer edge and leave the plants untouched.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p04',
        caption: { zh: '山坡與海灣的風景', en: 'Hillside and bay' },
      },
    ],
  },
  {
    id: 'story_canoe_wood',
    title: { zh: '上山看樹與拼板舟', en: 'Choosing Mountain Timber for the Boat' },
    kicker: { zh: '朗島・長輩口述', en: 'Iraraley · Elder Story' },
    narrator: 'elder_iraraley',
    village: 'iraraley',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '造一艘拼板舟不是從海邊開始，而是從山裡的樹林開始。不同的船板各有適合的木頭。',
        en: 'Building a plank boat begins not on the beach, but in the mountain forest, where each plank calls for its own kind of tree.',
      },
      {
        zh: '停在海灘上的船隻屬於各個家族。欣賞船身時保持距離，不任意觸碰或爬上船頭。',
        en: 'Boats resting on the shore belong to local families. Admire them from a respectful distance without touching or climbing aboard.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p09',
        caption: { zh: '海岸與岩石的輪廓', en: 'Coastline silhouette' },
      },
    ],
  },
  {
    id: 'story_dongqing_dawn',
    title: { zh: '東清灣的第一道光', en: 'First Light Over Dongqing Bay' },
    kicker: { zh: '東清・長輩口述', en: 'Iranmeylek · Elder Story' },
    narrator: 'elder_iranmeylek',
    village: 'iranmeylek',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '天還沒亮透，海面上就先亮起一條淡金色的線。早起的人在岸邊看著浪花一次一次推上來。',
        en: 'Before full dawn, a pale gold line appears on the water while early risers watch the surf roll gently ashore.',
      },
      {
        zh: '白天的太陽升起後，海的顏色會從深藍轉成清透的綠，每個時段看到的島嶼都不一樣。',
        en: 'As the sun climbs, the sea shifts from deep blue to clear green, giving each hour its own look.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p13',
        caption: { zh: '東清灣的晨光', en: 'Morning light at Dongqing Bay' },
      },
    ],
  },
  {
    id: 'story_weaving_hands',
    title: { zh: '苧麻線與織布的節奏', en: 'Ramie Thread and the Rhythm of Weaving' },
    kicker: { zh: '紅頭・長輩口述', en: 'Imorod · Elder Story' },
    narrator: 'weaver_elder',
    village: 'imorod',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '從採下植物、取出纖維到曬乾捻線，織布前的準備往往比坐上織布機花上更多時間。',
        en: 'From gathering stalks and scraping fibre to drying and twisting thread, preparing to weave takes far longer than sitting at the loom.',
      },
      {
        zh: '一來一回的紋路裡，記著家的記憶與長輩留下的手作工夫。',
        en: 'Row by row, the woven bands carry family memory and careful handwork passed down through elders.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p15',
        caption: { zh: '島上的山海之間', en: 'Between mountain and sea' },
      },
    ],
  },
  {
    id: 'story_tide_gathering',
    title: { zh: '退潮時的礁岩與海菜', en: 'Reef Flats and Seaweed at Low Tide' },
    kicker: { zh: '東清・女性長輩口述', en: 'Iranmeylek · Woman Elder Story' },
    narrator: 'elder_f_iranmeylek',
    village: 'iranmeylek',
    unlocked: true,
    stub: true,
    body: [
      {
        zh: '退潮的時候，礁岩露出淺淺的水池，懂得看潮水的人會選在平穩的天氣下海採集貝類與海菜。',
        en: 'At low tide the reef reveals shallow pools, where those who know the water gather shellfish and seaweed in calm weather.',
      },
      {
        zh: '只拿當餐需要的份量，留下小貝殼與還沒長大的海菜，下一次再來時礁岩依然豐富。',
        en: 'Taking only what is needed for the meal keeps the reef rich for the next tide.',
      },
    ],
    illustrations: [
      {
        spot: 'ps_p20',
        caption: { zh: '黃昏與海面光影', en: 'Dusk light over the water' },
      },
    ],
  },
];

const stubReadIds = new Set<string>();

export function createStubStoriesApi(): StoriesApi {
  return {
    list: () => STUB_STORIES.map((s) => ({ ...s, read: stubReadIds.has(s.id) })),
    get: (id: string) => {
      const hit = STUB_STORIES.find((s) => s.id === id);
      return hit ? { ...hit, read: stubReadIds.has(hit.id) } : null;
    },
    markRead: (id: string) => {
      stubReadIds.add(id);
    },
  };
}

/** Feature-detect `window.__TAO_STORIES__` or `window.__TAO_RPG__.stories`. */
export function probeGlobalStoriesApi(): StoriesApi | null {
  const w = window as unknown as {
    __TAO_STORIES__?: StoriesApi;
    __TAO_RPG__?: { stories?: StoriesApi };
  };
  const a = w.__TAO_STORIES__;
  if (a && (typeof a.list === 'function' || typeof a.get === 'function' || typeof a.onOpen === 'function')) {
    return a;
  }
  const b = w.__TAO_RPG__?.stories;
  if (b && (typeof b.list === 'function' || typeof b.get === 'function' || typeof b.onOpen === 'function')) {
    return b;
  }
  return null;
}

const DEFAULT_STUB = createStubStoriesApi();

export function resolveStoriesApi(explicit: StoriesApi | null): { api: StoriesApi; isStub: boolean } {
  const live = explicit ?? probeGlobalStoriesApi();
  if (live) return { api: live, isStub: false };
  return { api: DEFAULT_STUB, isStub: true };
}
