/**
 * S4 7.1 / 7.4: story paper data. Long talk lives here instead of in a dialogue box; the UI (not built here) shows it as
 * a handwritten paper with illustrations and a narrator portrait in the corner. Pure data + API, no DOM / three.js.
 *
 * Content: content/stories.json. A story has { id, title, body, narrator, illustrations, source }.
 *  - body.zh / body.en are paragraph arrays (same length is expected, but the UI must cope with a shorter side).
 *  - body.tao (optional) is a paragraph array of Tao-language lines moved here VERBATIM from a dialogue; never edited.
 *  - narrator: an npc id, or '@host' / '@npc' (resolved by the caller to whoever is talking).
 *  - illustrations: slots { id, after, art?, alt } — `after` is the paragraph index the picture follows; `art` is an asset
 *    path that may be missing (the UI shows a blank frame with `alt`). Nothing here imports art.
 *  - source: 'quest' (opened by a quest step: step.story) or 'collection' (a claimed elder-story group reward).
 *
 * Readable = seen (opened once, saved) for quest stories, or claimed for collection story rewards. list() is the story
 * collection (7.4); get(id) returns null for a story the player cannot read yet.
 */
import RAW from '../../content/stories.json';
import type { Collections, RewardDef } from './collections';

export interface StoryIllustration {
  id: string;
  after: number;
  art?: string;
  alt: { zh: string; en: string };
}

export interface StoryDef {
  id: string;
  title: { zh: string; en: string };
  body: { zh: string[]; en: string[]; tao?: string[] };
  narrator: string;
  illustrations: StoryIllustration[];
  source: 'quest' | 'collection';
  /** a Tao cultural consultant still has to confirm this story (shown nowhere in game) */
  review?: string[];
}

export interface StoryEntry {
  id: string;
  title: { zh: string; en: string };
  narrator: string;
  source: 'quest' | 'collection';
  /** the story text is not written yet (a collection reward whose elder story is still a placeholder) */
  placeholder: boolean;
  illustrations: number;
}

export interface StoriesSaveJSON {
  v: 1;
  seen: string[];
}

export class Stories {
  private defs = new Map<string, StoryDef>();
  private seen = new Set<string>();
  /** the UI sets this to show the story paper; unset means "no story paper UI", callers keep their plain dialogue */
  onOpen?: (story: StoryDef) => void;
  /** fired when a story is opened for the first time (toast, notebook badge) */
  onFirstRead?: (story: StoryDef) => void;

  constructor(
    private collections?: () => Collections | undefined,
    raw: { stories: StoryDef[] } = RAW as unknown as { stories: StoryDef[] },
  ) {
    for (const s of raw.stories) this.defs.set(s.id, s);
  }

  /** register a story at run time (checks, future content hot-loading); replaces a story with the same id */
  add(s: StoryDef): void {
    this.defs.set(s.id, s);
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  /** is a story-paper UI listening? */
  get hasPaper(): boolean {
    return !!this.onOpen;
  }

  private claimedRewards(): RewardDef[] {
    const snap = this.collections?.()?.snapshot();
    if (!snap) return [];
    return snap.groups.filter((g) => g.reward?.kind === 'elder-story' && g.reward.claimed).map((g) => g.reward as RewardDef);
  }

  private entry(s: StoryDef, placeholder = false): StoryEntry {
    return { id: s.id, title: s.title, narrator: s.narrator, source: s.source, placeholder, illustrations: s.illustrations.length };
  }

  /** the story collection: quest stories already read, then collection story rewards already claimed (content order) */
  list(): StoryEntry[] {
    const out: StoryEntry[] = [];
    for (const s of this.defs.values()) if (s.source === 'quest' && this.seen.has(s.id)) out.push(this.entry(s));
    for (const r of this.claimedRewards()) {
      const s = this.defs.get(r.id);
      if (s) out.push(this.entry(s));
      else out.push({ id: r.id, title: r.name, narrator: '@host', source: 'collection', placeholder: true, illustrations: 0 });
    }
    return out;
  }

  /** can this story be read now? */
  readable(id: string): boolean {
    return this.list().some((e) => e.id === id);
  }

  /** the full story for a readable id (a placeholder reward returns a story with empty paragraphs); null when locked / unknown */
  get(id: string): StoryDef | null {
    if (!this.readable(id)) return null;
    const s = this.defs.get(id);
    if (s) return s;
    const e = this.list().find((x) => x.id === id)!;
    return { id, title: e.title, body: { zh: [], en: [] }, narrator: e.narrator, illustrations: [], source: 'collection' };
  }

  /**
   * A quest step shows a story: marks it seen and calls onOpen. Returns true when the story paper took it (a UI is
   * listening and the story exists); false means the caller should play its normal dialogue lines.
   */
  open(id: string): boolean {
    const s = this.defs.get(id);
    if (!s || !this.onOpen) return false;
    const first = !this.seen.has(id);
    this.seen.add(id);
    if (first) this.onFirstRead?.(s);
    this.onOpen(s);
    return true;
  }

  /** re-read a story from the story collection (notebook); false when it is not readable or no UI is listening */
  reopen(id: string): boolean {
    const s = this.get(id);
    if (!s || !this.onOpen) return false;
    this.onOpen(s);
    return true;
  }

  toJSON(): StoriesSaveJSON {
    return { v: 1, seen: [...this.seen] };
  }

  load(j: Partial<StoriesSaveJSON> | undefined): void {
    this.seen.clear();
    for (const id of j?.seen ?? []) if (typeof id === 'string' && this.defs.has(id)) this.seen.add(id);
  }

  reset(): void {
    this.seen.clear();
  }
}
