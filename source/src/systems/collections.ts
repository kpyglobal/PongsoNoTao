/**
 * S3 5.4 / 5.7: grouped collections. Photos, ingredients, recipes, words and marine pictures are things the player
 * gathers, not quests: finding one never goes through the quest engine as a quest completion (no "任務完成" toast,
 * no quest log entry). Pure logic, no DOM / three.js. Group definitions live in content/collections.json.
 *
 * Where each kind is stored:
 *  - photos: the traveller's album (GameState.album, spot ids) plus `found.photos` here (photo quests finished
 *    through the quest engine, and old saves migrated from finished photo quests).
 *  - ingredients / recipes / words: read straight from the journal sets (GameState.ingredients / recipes / glossary),
 *    so every existing unlock path keeps working. `record()` also remembers them in `found`.
 *  - marine: the quest engine's `collect` keys (uw:A, uw:B, pov:1..3).
 * The save field `collections` holds `found` (what `record()` stored) and `claimed` (rewards the player took).
 */
import type { QuestDef } from '../quests/types';
import type { PhotoSpotDef } from '../content/types';
import { contentFile } from '../content/loader';

export type CollectionKind = 'photos' | 'ingredients' | 'recipes' | 'words' | 'marine';
export type RewardKind = 'elder-story' | 'card' | 'lookout';

export interface RewardDef {
  kind: RewardKind;
  id: string;
  /** true while the elder story / card / lookout itself is not written yet (UI shows a generic entry) */
  placeholder?: boolean;
  name: { zh: string; en: string };
}

export interface GroupDef {
  id: string;
  kind: CollectionKind;
  name: { zh: string; en: string };
  items: string[];
  reward?: RewardDef;
}

export interface CollectionsSaveJSON {
  v: 1;
  found: Partial<Record<CollectionKind, string[]>>;
  claimed: string[];
  /** groups already reported as complete (missing in a save from before: nothing is announced again) */
  announced?: string[];
}

/** live views of the places that already store the items */
export interface CollectionSources {
  album: () => Iterable<string>;
  ingredients: () => Iterable<string>;
  recipes: () => Iterable<string>;
  words: () => Iterable<string>;
  marine: () => Iterable<string>;
}

export interface GroupSnapshot {
  id: string;
  kind: CollectionKind;
  name: { zh: string; en: string };
  items: { id: string; found: boolean }[];
  found: number;
  total: number;
  complete: boolean;
  /** null: the group has no reward */
  reward: (RewardDef & { unlocked: boolean; claimed: boolean }) | null;
}

export interface CollectionsSnapshot {
  groups: GroupSnapshot[];
  /** per kind: items found / items in all groups of the kind */
  totals: Record<CollectionKind, { found: number; total: number }>;
  /** rewards that are unlocked but not claimed yet (group ids) */
  pending: string[];
}

/** what the quest engine needs to treat a photo quest as a collection item (see QuestEngine.collectionHost) */
export interface CollectionQuestHost {
  isItem(q: QuestDef): boolean;
  has(q: QuestDef): boolean;
  add(q: QuestDef): void;
  count(): number;
}

export const COLLECTION_KINDS: readonly CollectionKind[] = ['photos', 'ingredients', 'recipes', 'words', 'marine'];
/** the groups of content/collections.json, in the interface language (read after boot, see contentFile) */
export const collectionGroups = (): GroupDef[] => contentFile<{ groups: GroupDef[] }>('collections').groups;

const strs = (a: unknown): string[] => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []);

export class Collections {
  private found: Record<CollectionKind, Set<string>> = { photos: new Set(), ingredients: new Set(), recipes: new Set(), words: new Set(), marine: new Set() };
  private claimed = new Set<string>();
  private readonly spotOfQuest = new Map<string, string>();
  private announced = new Set<string>();
  /** a save without `announced`: the first newlyComplete() only marks what is already complete */
  private seedQuiet = false;
  /** fired by newlyComplete() for each group that just completed (UI toast / card) */
  onGroupComplete?: (g: GroupSnapshot) => void;
  /** fired by claim() with the reward taken (Game sets the quest flag `reward:<id>`) */
  onClaim?: (r: RewardDef, groupId: string) => void;

  constructor(
    private readonly src: CollectionSources,
    spots: readonly PhotoSpotDef[],
    readonly defs: readonly GroupDef[] = collectionGroups(),
  ) {
    // underwater spots (ps_u*) are driven by the dives, not by a photo quest that is an album item
    for (const p of spots) if (p.quest && !p.id.startsWith('ps_u')) this.spotOfQuest.set(p.quest, p.id);
  }

  private view(kind: CollectionKind): Iterable<string> {
    switch (kind) {
      case 'photos': return this.src.album();
      case 'ingredients': return this.src.ingredients();
      case 'recipes': return this.src.recipes();
      case 'words': return this.src.words();
      case 'marine': return this.src.marine();
    }
  }

  has(kind: CollectionKind, id: string): boolean {
    if (this.found[kind].has(id)) return true;
    for (const x of this.view(kind)) if (x === id) return true;
    return false;
  }

  /** an item was found; returns true when it is new. Group completion is reported by newlyComplete() */
  record(kind: CollectionKind, id: string): boolean {
    const fresh = !this.has(kind, id);
    this.found[kind].add(id);
    return fresh;
  }

  /**
   * Groups that became complete since the last call (each is reported once, and kept in the save). One path for every
   * kind, including the journal sets that fill without record() (words, ingredients, recipes). Game calls it on save.
   * Groups already complete in a save from before this field existed are not announced again. Fires onGroupComplete.
   */
  newlyComplete(): GroupSnapshot[] {
    const fresh: GroupSnapshot[] = [];
    for (const d of this.defs) {
      if (this.announced.has(d.id) || !d.items.every((i) => this.has(d.kind, i))) continue;
      this.announced.add(d.id);
      if (!this.seedQuiet) fresh.push(this.group(d));
    }
    this.seedQuiet = false;
    for (const g of fresh) this.onGroupComplete?.(g);
    return fresh;
  }

  private group(g: GroupDef): GroupSnapshot {
    const items = g.items.map((id) => ({ id, found: this.has(g.kind, id) }));
    const found = items.filter((i) => i.found).length;
    const complete = found === items.length && items.length > 0;
    return {
      id: g.id,
      kind: g.kind,
      name: g.name,
      items,
      found,
      total: items.length,
      complete,
      reward: g.reward ? { ...g.reward, unlocked: complete, claimed: this.claimed.has(g.id) } : null,
    };
  }

  /** everything the album / notebook UI needs: groups, items, found, reward, claimed */
  snapshot(): CollectionsSnapshot {
    const groups = this.defs.map((g) => this.group(g));
    const totals = Object.fromEntries(COLLECTION_KINDS.map((k) => [k, { found: 0, total: 0 }])) as CollectionsSnapshot['totals'];
    for (const g of groups) {
      totals[g.kind].found += g.found;
      totals[g.kind].total += g.total;
    }
    return { groups, totals, pending: groups.filter((g) => g.reward?.unlocked && !g.reward.claimed).map((g) => g.id) };
  }

  groupOf(kind: CollectionKind, id: string): GroupSnapshot | null {
    const g = this.defs.find((d) => d.kind === kind && d.items.includes(id));
    return g ? this.group(g) : null;
  }

  /** take a complete group's reward; null when the group is not complete, has no reward, or was already claimed */
  claim(groupId: string): RewardDef | null {
    const g = this.defs.find((d) => d.id === groupId);
    if (!g?.reward || this.claimed.has(groupId) || !this.group(g).complete) return null;
    this.claimed.add(groupId);
    this.announced.add(groupId);
    this.onClaim?.(g.reward, groupId);
    return g.reward;
  }

  // ------------------------------------------------------------------ photo quests as collection items

  /** the quest engine host: photo quests (P01…) are album items, not quests */
  questHost(): CollectionQuestHost {
    return {
      isItem: (q) => this.spotOfQuest.has(q.id),
      has: (q) => this.has('photos', this.spotOfQuest.get(q.id) ?? ''),
      add: (q) => {
        const s = this.spotOfQuest.get(q.id);
        if (s) this.record('photos', s);
      },
      count: () => [...this.spotOfQuest.values()].filter((s) => this.has('photos', s)).length,
    };
  }

  /** an old save listed these photo quests as finished: they become found photos (no callbacks, no rewards claimed) */
  migrateQuests(questIds: readonly string[]): void {
    for (const id of questIds) {
      const s = this.spotOfQuest.get(id);
      if (s) this.record('photos', s);
    }
  }

  // ------------------------------------------------------------------ save

  toJSON(): CollectionsSaveJSON {
    const found: CollectionsSaveJSON['found'] = {};
    for (const k of COLLECTION_KINDS) if (this.found[k].size) found[k] = [...this.found[k]];
    return { v: 1, found, claimed: [...this.claimed], announced: [...this.announced] };
  }

  /** a missing field (older save) loads as empty; unknown ids are dropped */
  load(j: Partial<CollectionsSaveJSON> | undefined): void {
    this.reset();
    if (!j || typeof j !== 'object') {
      this.seedQuiet = true; // an older save: what is already complete is not announced
      return;
    }
    const f = j.found && typeof j.found === 'object' ? j.found : {};
    for (const k of COLLECTION_KINDS) {
      const known = new Set(this.defs.filter((g) => g.kind === k).flatMap((g) => g.items));
      for (const id of strs((f as Record<string, unknown>)[k])) if (known.has(id)) this.found[k].add(id);
    }
    const ids = new Set(this.defs.map((g) => g.id));
    for (const id of strs(j.claimed)) if (ids.has(id)) this.claimed.add(id);
    for (const id of strs(j.announced)) if (ids.has(id)) this.announced.add(id);
    this.seedQuiet = !Array.isArray(j.announced);
  }

  reset(): void {
    for (const k of COLLECTION_KINDS) this.found[k].clear();
    this.claimed.clear();
    this.announced.clear();
    this.seedQuiet = false;
  }
}
