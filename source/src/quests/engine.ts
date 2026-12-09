/**
 * Quest engine: data-driven prerequisites (AND / OR / 任 N 個 / flags / respect / meters / counters),
 * finish conditions (season / time / tide), item gates, hidden quests and party-member requirements.
 * Pure logic, no DOM / three.js; Game feeds it the world context and runs the dialogue.
 */
import type { Period, Season } from '../core/timeSeason';
import type { Windowed } from '../content/types';
import { PartySplit, type MemberState, type PartySplitJSON } from '../systems/partySplit';
import { windowOk } from '../systems/timeWindow';
import type { CollectionQuestHost } from '../systems/collections';
import type { MemberTask, QuestDef, QuestFile, QuestStep, Req, RespectId, Role, SplitTask, StepGives } from './types';

export { ROLES_ALL, type MemberState } from '../systems/partySplit';
export { FISHING_SEASONS, tideAt, periodZh } from '../systems/timeWindow';

export type QuestStatus = 'done' | 'active' | 'locked' | 'hidden';

/** a locked main quest and the non-main things it still waits for (see QuestEngine.gates) */
export interface QuestGate {
  main: QuestDef;
  sides: QuestDef[];
  flags: string[];
}

export interface QuestCtx {
  season: Season;
  period: Period;
  /** learned glossary words */
  words: number;
}

export interface QuestEvent {
  type: 'unlock' | 'done';
  q: QuestDef;
}

export interface QuestSaveJSON {
  done: string[];
  active: Record<string, number>;
  flags: string[];
  items: Record<string, number>;
  respect: number;
  stats: Record<string, number>;
  counters: Record<string, number>;
  heard: string[];
  translated: string[];
  tracked: string | null;
  /** S2 3.2 (optional so older saves still load): the side tracker and which trackers are hidden */
  trackedSide?: string | null;
  /** S3 3.4: the one picked side quest (optional; an older save falls back to its side tracker) */
  sideStarted?: string | null;
  trackHidden?: { main?: boolean; side?: boolean };
  /** batch 1b (optional so batch 1 saves still load) */
  collect?: string[];
  /** unlocked outfits (content/outfits) and what each member wears (optional so older saves still load) */
  outfits?: string[];
  wear?: Partial<Record<Role, string>>;
  /** party split (optional so older saves still load): member states, solo member, regroup point, finished member tasks */
  members?: PartySplitJSON['members'];
  solo?: Role | null;
  meet?: string | null;
  tasksDone?: string[];
  /** r6-p1 (optional): quests seen in the journal; a save without it counts every active / done quest as seen */
  seen?: string[];
}

const RESPECT: RespectId[] = ['first', 'learning', 'trusted', 'friend'];

export class QuestEngine {
  readonly file: QuestFile;
  readonly defs: QuestDef[];
  readonly byId = new Map<string, QuestDef>();
  done = new Set<string>();
  /** unlocked, not finished: quest id → current step index */
  active = new Map<string, number>();
  flags = new Set<string>();
  items: Record<string, number> = {};
  /** traveller respect level index (-1 = not started) */
  respect = -1;
  stats: Record<string, number> = { relation: 0 };
  counters: Record<string, number> = {};
  /** quests whose Tao-only hint was heard / translated */
  heard = new Set<string>();
  translated = new Set<string>();
  tracked: string | null = null;
  /**
   * S3 5.4: photo quests are collection items, not quests. With a host set, finishing one records the photo instead of
   * adding it to `done`, no unlock / done event is sent for it, it never becomes the tracked quest, and a req naming it
   * (`"P01"`) reads the collection. Without a host (checks, old call sites) nothing changes.
   */
  collectionHost: CollectionQuestHost | null = null;
  /** photo quest ids an old save listed in `done`; Game hands them to Collections.migrateQuests() after load() */
  legacyCollected: string[] = [];
  /** batch 1b collections: underwater pictures (uw:A, uw:B), traveller POV set (pov:1–3), songs (song:s01) */
  collect = new Set<string>();
  /** unlocked outfit ids and what each member wears (src/systems/outfits.ts) */
  outfits = new Set<string>();
  wear: Partial<Record<Role, string>> = {};
  /** party split state (src/systems/partySplit.ts); the getters below keep the older call sites working */
  readonly party = new PartySplit();
  get members(): Record<Role, MemberState> { return this.party.members; }
  get solo(): Role | null { return this.party.solo; }
  get meet(): string | null { return this.party.meet; }
  get tasksDone(): Set<string> { return this.party.tasksDone; }
  /** fired when member states change (Game moves the followers / HUD) */
  onParty?: () => void;
  private ctx: QuestCtx = { season: 'rayon', period: 'day', words: 0 };
  /** M5: called for every finished step's rewards (also auto steps finished inside refresh), so Game can apply glossary / toast */
  onGives?: (g: StepGives, q: QuestDef) => void;

  constructor(file: QuestFile) {
    this.file = file;
    this.defs = file.quests;
    for (const q of file.quests) this.byId.set(q.id, q);
    for (const [trigger, ids] of Object.entries(file.tiers ?? {})) for (const id of ids) this.after.set(id, trigger);
  }

  /** r6-p1 tiers (content/quests/tiers.json): quest id → the quest that has to be done before it can unlock */
  readonly after = new Map<string, string>();

  /**
   * May this quest unlock (as far as its tier goes)? A tiered quest waits for its trigger quest. Never held back: a quest
   * already unlocked or done (an older save keeps what it has), and a side quest a waiting main quest needs (safety valve,
   * so a tier can never block the main line).
   */
  released(id: string): boolean {
    const t = this.after.get(id);
    if (!t || this.done.has(t) || this.active.has(id) || this.done.has(id)) return true;
    return this.gates().some((g) => g.sides.some((s) => s.id === id));
  }

  /** r6-p1: quests the player has looked at in the journal (the 「新」 dot is on every unlocked quest not in here) */
  seen = new Set<string>();

  markSeen(ids: string[]): void {
    for (const id of ids) if (this.byId.has(id)) this.seen.add(id);
  }

  /** unlocked and not looked at yet */
  isNew(id: string): boolean {
    return this.active.has(id) && !this.seen.has(id);
  }

  /** visible quests the tiers still hold back (not unlocked, not done): the journal's 「之後還會出現更多」 count */
  unreleasedCount(): number {
    let n = 0;
    for (const id of this.after.keys()) {
      const q = this.byId.get(id);
      if (!q || q.hidden || q.silent || q.line === 'photo' || this.isCollectionItem(q)) continue;
      if (!this.released(id)) n++;
    }
    return n;
  }

  setCtx(ctx: QuestCtx): void {
    this.ctx = ctx;
  }

  get(id: string): QuestDef | undefined {
    return this.byId.get(id);
  }

  /** S3 5.4: is this quest really a collection item? */
  isCollectionItem(q: QuestDef): boolean {
    return !!this.collectionHost?.isItem(q);
  }

  private collected(q: QuestDef): boolean {
    return !!this.collectionHost?.isItem(q) && this.collectionHost.has(q);
  }

  status(q: QuestDef): QuestStatus {
    if (this.done.has(q.id) || this.collected(q)) return 'done';
    if (this.active.has(q.id)) return 'active';
    return q.hidden ? 'hidden' : 'locked';
  }

  /**
   * One source of truth for the HUD and the journal: `available` = unlocked but not started (a side quest nobody picked
   * yet: the player accepts it in the journal), `started` = being worked on (every unlocked main quest, the picked side
   * quest), `done`, `locked`. `active` above means "unlocked" and must not be shown as "in progress" for a side quest.
   */
  phase(q: QuestDef): 'done' | 'started' | 'available' | 'locked' {
    const s = this.status(q);
    if (s === 'done') return 'done';
    if (s !== 'active') return 'locked';
    return this.sideWorkable(q) ? 'started' : 'available';
  }

  respectId(): RespectId | null {
    return this.respect >= 0 ? RESPECT[this.respect] : null;
  }

  counter(key: string): number {
    if (key === 'words') return this.ctx.words;
    if (key === 'photos' && this.collectionHost) return this.collectionHost.count();
    if (key === 'photos') return this.defs.filter((q) => q.group === 'photo' && q.id.startsWith('P') && this.done.has(q.id)).length;
    return this.counters[key] ?? 0;
  }

  evalReq(r: Req): boolean {
    if (typeof r === 'string') {
      const rq = this.collectionHost ? this.byId.get(r) : undefined;
      return rq && this.collectionHost!.isItem(rq) ? this.collectionHost!.has(rq) : this.done.has(r);
    }
    if ('all' in r) return r.all.every((x) => this.evalReq(x));
    if ('any' in r) return r.any.filter((x) => this.evalReq(x)).length >= (r.n ?? 1);
    if ('flag' in r) return this.flags.has(r.flag);
    if ('respect' in r) {
      const k = RESPECT.indexOf(r.respect);
      return k >= 0 && this.respect >= k; // S5: an unknown id never passes
    }
    if ('stat' in r) return (this.stats[r.stat] ?? 0) >= r.min;
    if ('count' in r) return this.counter(r.count) >= r.min;
    if ('item' in r) return (this.items[r.item] ?? 0) >= r.min;
    return false; // pending: waits for the community
  }

  /** the leaves of a req that are not met yet (quest ids, flags, counts …); an unmet `any` counts as one leaf */
  unmetLeaves(r: Req): Req[] {
    if (this.evalReq(r)) return [];
    if (typeof r === 'object' && 'all' in r) return r.all.flatMap((x) => this.unmetLeaves(x));
    return [r];
  }

  /**
   * Main quests that wait only on things outside the main line: side quests (and flags) in their req.
   * A main quest still waiting for an earlier main quest is not listed (its turn has not come), so this is the "what
   * is the next main beat missing" list. Generic: any side quest in the req of such a main quest shows up here.
   */
  gates(): QuestGate[] {
    const out: QuestGate[] = [];
    for (const q of this.defs) {
      if (q.line !== 'main' || !q.playable || q.silent) continue;
      if (this.done.has(q.id) || this.active.has(q.id) || this.collected(q)) continue;
      const sides: QuestDef[] = [];
      const flags: string[] = [];
      let blocked = false;
      for (const leaf of this.unmetLeaves(q.req)) {
        if (typeof leaf === 'string') {
          const r = this.byId.get(leaf);
          if (!r || r.line === 'main' || this.isCollectionItem(r)) blocked = true;
          else sides.push(r);
        } else if ('flag' in leaf) flags.push(leaf.flag);
        else blocked = true;
      }
      if (!blocked && (sides.length || flags.length)) out.push({ main: q, sides, flags });
    }
    return out;
  }

  /** side quests that gate the next main beat and can be started now (unlocked, not finished) */
  gatingSides(): QuestDef[] {
    const seen = new Set<string>();
    const out: QuestDef[] = [];
    for (const g of this.gates()) for (const s of g.sides) if (this.active.has(s.id) && s.playable && !s.silent && !seen.has(s.id)) { seen.add(s.id); out.push(s); }
    return out;
  }

  /** progress on an 任 N 個 prerequisite, for the log (e.g. Q05 2/4) */
  reqProgress(q: QuestDef): { have: number; need: number } | null {
    const st = this.step(q);
    const r = st?.until ?? q.req;
    if (typeof r === 'object' && 'count' in r) return { have: Math.min(this.counter(r.count), r.min), need: r.min };
    if (typeof r === 'object' && 'any' in r && (r.n ?? 1) > 1) return { have: r.any.filter((x) => this.evalReq(x)).length, need: r.n ?? 1 };
    if (typeof r === 'object' && 'all' in r && r.all.every((x) => typeof x === 'object' && 'item' in x)) {
      const items = r.all as { item: string; min: number }[];
      return { have: items.reduce((n, x) => n + Math.min(this.items[x.item] ?? 0, x.min), 0), need: items.reduce((n, x) => n + x.min, 0) };
    }
    if (st?.kind === 'tasks' && st.tasks) return { have: st.tasks.filter((_, k) => this.taskDone(q, k)).length, need: st.tasks.length };
    return null;
  }

  /** can the quest / node / spot be done right now (time / season / tide)? reason in zh-TW when not */
  windowOk(w: Windowed | undefined): { ok: boolean; why: string } {
    return windowOk(w, this.ctx);
  }

  step(q: QuestDef): QuestStep | null {
    const i = this.active.get(q.id);
    return i === undefined ? null : q.steps[i] ?? null;
  }

  /**
   * item gate (checked from the quest's first step): the missing item (zh) and where to get it, as the giver quest's own
   * name ("向租車行老闆借救生衣"), never its quest code
   */
  missingItem(q: QuestDef): { zh: string; from: string } | null {
    const g = q.needsItem;
    if (!g || (this.items[g.item] ?? 0) > 0) return null;
    return { zh: this.file.items[g.item]?.zh ?? g.item, from: this.byId.get(g.from)?.name.zh ?? '問問部落的人' };
  }

  canAct(step: QuestStep, q: QuestDef, role: Role): boolean {
    return (step.actor ?? q.roles).includes(role);
  }

  // ------------------------------------------------------------------ party split

  private taskKey(q: QuestDef, k: number): string {
    return `${q.id}:${this.active.get(q.id)}:${k}`;
  }

  taskDone(q: QuestDef, k: number): boolean {
    return this.tasksDone.has(this.taskKey(q, k));
  }

  /** the step(s) that can be done now: the current step, or the unfinished member parts of a `tasks` step (sub = part index) */
  openSteps(q: QuestDef): { st: QuestStep; sub: number }[] {
    const st = this.step(q);
    if (!st) return [];
    if (!this.sideWorkable(q)) return []; // S3 3.4: an unpicked side quest has no open step (talk / spot / guide skip it)
    if (st.kind !== 'tasks' || !st.tasks) return [{ st, sub: -1 }];
    return st.tasks.map((t, k) => ({ t, k })).filter(({ k }) => !this.taskDone(q, k)).map(({ t, k }) => ({ st: taskStep(t), sub: k }));
  }

  /** zh-TW reason a member cannot be switched to / act right now (null = fine) */
  memberBlock(r: Role): string | null {
    return this.party.block(r);
  }

  /** members that are not with the party (away or waiting somewhere) */
  awayRoles(): Role[] {
    return this.party.awayRoles();
  }

  isSplit(): boolean {
    return this.party.isSplit();
  }

  /** a member part of a `tasks` step is done: rewards, the member waits at the regroup point; all parts → the step finishes */
  completeTask(q: QuestDef, k: number): QuestEvent[] {
    const st = this.step(q);
    const t = st?.tasks?.[k];
    if (!st || !t || this.taskDone(q, k)) return [];
    this.tasksDone.add(this.taskKey(q, k));
    if (t.gives) this.applyGives(t.gives, q);
    this.party.partDone(t.role);
    this.onParty?.();
    if (st.tasks!.every((_, j) => this.taskDone(q, j))) return this.advance(q);
    return [];
  }

  private applyParty(st: QuestStep, q: QuestDef, idx: number): void {
    if (st.split) this.party.split(st.split as Partial<Record<Role, SplitTask>>, q.id, st.meet);
    if (st.solo) this.party.startSolo(st.solo, q.id, idx);
    if (st.regroup) this.party.regroup();
    if (st.split || st.solo || st.regroup) this.onParty?.();
  }

  regroupAll(): void {
    this.party.regroup();
  }

  /** lines for 放棄出海 (from the solo step), shown by Game */
  soloGiveUpLines(): QuestStep['lines'] {
    return this.party.soloGiveUp ?? undefined;
  }

  /** 放棄出海: the solo member gives up; the quest goes back to its abortTo step and everyone regroups */
  abortSolo(): QuestDef | null {
    if (!this.solo) return null;
    const qid = this.members[this.solo].quest ?? this.party.soloFrom?.quest;
    const q = qid ? this.byId.get(qid) : undefined;
    if (q && this.active.has(q.id)) this.active.set(q.id, q.abortTo ?? 0);
    this.regroupAll();
    this.onParty?.();
    return q ?? null;
  }

  /** debug: send members away (ctrl = switchable) / make one member solo */
  forceSplit(spec: Partial<Record<Role, SplitTask>>, meet?: string): void {
    this.applyParty({ kind: 'auto', text: '', split: spec, meet }, { id: 'debug' } as QuestDef, 0);
  }

  forceSolo(role: Role, at = 'harbor', waitAt = 'harbor', task = '出海'): void {
    this.applyParty({ kind: 'auto', text: '', solo: { role, at, task, waitAt } }, { id: 'debug' } as QuestDef, 0);
  }

  forceRegroup(): void {
    this.regroupAll();
    this.onParty?.();
  }

  private applyGives(g: StepGives, q: QuestDef): void {
    g.flags?.forEach((f) => this.flags.add(f));
    g.items?.forEach((it) => (this.items[it] = (this.items[it] ?? 0) + 1));
    g.outfits?.forEach((o) => this.outfits.add(o));
    if (g.consume) for (const [it, n] of Object.entries(g.consume)) this.items[it] = Math.max(0, (this.items[it] ?? 0) - n);
    if (g.respect) this.respect = Math.max(this.respect, RESPECT.indexOf(g.respect));
    this.onGives?.(g, q);
    if (g.relation) this.stats.relation = (this.stats.relation ?? 0) + g.relation;
    if (g.counter) for (const [k, v] of Object.entries(g.counter)) this.counters[k] = (this.counters[k] ?? 0) + v;
  }

  /** unlock everything whose prerequisites are now met, run auto steps; returns what changed */
  refresh(): QuestEvent[] {
    const ev: QuestEvent[] = [];
    for (let guard = 0; guard < 8; guard++) {
      let changed = false;
      for (const q of this.defs) {
        if (this.done.has(q.id) || this.active.has(q.id) || this.collected(q)) continue;
        if (this.evalReq(q.req) && this.released(q.id)) {
          this.active.set(q.id, 0);
          if (!this.isCollectionItem(q)) ev.push({ type: 'unlock', q });
          changed = true;
        }
      }
      for (const [id] of this.active) {
        const q = this.byId.get(id)!;
        const st = this.step(q);
        if (st?.kind === 'auto' && !st.lines?.length && this.windowOk(q).ok && !this.outfitMissing(q).length && (!st.until || this.evalReq(st.until))) {
          ev.push(...this.advance(q));
          changed = true;
        }
      }
      if (!changed) break;
    }
    if (this.tracked && !this.active.has(this.tracked)) this.tracked = null;
    if (this.trackedSide && !this.active.has(this.trackedSide)) this.trackedSide = null;
    if (this.sideStarted && !this.active.has(this.sideStarted)) this.sideStarted = null;
    return ev;
  }

  /**
   * 0.1.4: members still to change into the outfit the quest needs before its first step ([] = fine).
   * Only the first step checks, so a member may change back to everyday clothes mid-quest.
   */
  outfitMissing(q: QuestDef): { role: 'm' | 'f'; outfit: string }[] {
    if (!q.requiresOutfit || (this.active.get(q.id) ?? 0) !== 0) return [];
    const out: { role: 'm' | 'f'; outfit: string }[] = [];
    for (const [r, o] of Object.entries(q.requiresOutfit) as ['m' | 'f', string][]) if (o && this.wear[r] !== o) out.push({ role: r, outfit: o });
    return out;
  }

  /** finish the current step of q (rewards are applied by the caller via gives) */
  advance(q: QuestDef): QuestEvent[] {
    const i = this.active.get(q.id);
    if (i === undefined) return [];
    const st = q.steps[i];
    // a tasks step finished early (debug / forceDone): the parts not done yet still give their rewards
    if (st?.kind === 'tasks' && st.tasks) st.tasks.forEach((t, k) => { if (!this.taskDone(q, k) && t.gives) this.applyGives(t.gives, q); });
    for (const k of [...this.tasksDone]) if (k.startsWith(`${q.id}:${i}:`)) this.tasksDone.delete(k);
    if (st?.gives) this.applyGives(st.gives, q);
    if (st) this.applyParty(st, q, i);
    if (i + 1 < q.steps.length) {
      this.active.set(q.id, i + 1);
      return [];
    }
    this.active.delete(q.id);
    if (this.collectionHost?.isItem(q)) {
      // S3 5.4: a collection item, not a quest completion
      this.collectionHost.add(q);
      return this.refresh();
    }
    this.done.add(q.id);
    return [{ type: 'done', q }, ...this.refresh()];
  }

  /** debug: force a quest done (prerequisites are not checked) */
  forceDone(id: string): QuestEvent[] {
    const q = this.byId.get(id);
    if (!q || this.done.has(id)) return [];
    if (!this.active.has(id)) this.active.set(id, 0);
    let ev: QuestEvent[] = [];
    while (this.active.has(id)) ev = ev.concat(this.advance(q));
    return ev;
  }

  /**
   * S2 3.2 state for two separate trackers (the UI agent draws them; `current()` below is unchanged until it does).
   * `track(id)` routes by quest line: a main-line quest sets `tracked`, anything else sets `trackedSide`. The side
   * tracker only ever holds what the player picked: it does not fall back to another quest, so it never jumps by
   * itself. Each tracker can be hidden on its own; hiding does not untrack.
   */
  trackedSide: string | null = null;

  /**
   * S3 3.4 one active side quest. Unlocked side quests all sit in `active` as before; with `oneSide` on, only the one
   * the player picked (`sideStarted`) has open steps, so talking / spots / guidance ignore the rest until the player
   * swaps. Progress of a swapped-out quest is kept (its step index stays in `active`). Feature flag, off by default:
   * turn it on together with the picker UI (otherwise no side quest could be started).
   */
  oneSide = false;
  sideStarted: string | null = null;

  /** a side quest the rule applies to: playable, visible, not a collection item (main quests and story beats are exempt) */
  isSideQuest(q: QuestDef): boolean {
    return q.line === 'side' && q.playable && !q.silent && !this.isCollectionItem(q);
  }

  /** may the player work on this quest now? (always true unless oneSide is on and q is a side quest nobody picked) */
  sideWorkable(q: QuestDef): boolean {
    return !this.oneSide || !this.isSideQuest(q) || this.sideStarted === q.id;
  }

  /** the picked side quest (null when none is picked or it ended) */
  sideCurrent(): QuestDef | null {
    const q = this.sideStarted && this.active.has(this.sideStarted) ? this.byId.get(this.sideStarted) : undefined;
    return q ?? null;
  }

  /**
   * the short list for the picker: unlocked side quests that are not the picked one, those with progress first, then
   * content order; `limit` caps the list (default 6). `more` is how many were left out.
   */
  sideChoices(limit = 6): { current: QuestDef | null; choices: QuestDef[]; more: number } {
    const cur = this.sideCurrent();
    const all = this.defs.filter((q) => this.active.has(q.id) && this.isSideQuest(q) && q.id !== cur?.id);
    const progress = (q: QuestDef): number => ((this.active.get(q.id) ?? 0) > 0 ? 0 : 1);
    // a side quest the next main beat waits for always leads the short list
    const gating = new Set(this.gatingSides().map((q) => q.id));
    const lead = (q: QuestDef): number => (gating.has(q.id) ? 0 : 1);
    const sorted = all.map((q, i) => ({ q, i })).sort((a, b) => lead(a.q) - lead(b.q) || progress(a.q) - progress(b.q) || a.i - b.i).map((x) => x.q);
    return { current: cur, choices: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
  }

  /** pick a side quest to work on; if another one was picked it is swapped out (progress kept). Returns the swapped-out quest id */
  startSide(id: string): { ok: boolean; replaced: string | null } {
    const q = this.byId.get(id);
    if (!q || !this.active.has(id) || !this.isSideQuest(q)) return { ok: false, replaced: null };
    const replaced = this.sideStarted && this.sideStarted !== id ? this.sideStarted : null;
    this.sideStarted = id;
    this.trackedSide = id; // the side tracker follows the pick
    return { ok: true, replaced };
  }

  /** put the picked side quest down (it stays unlocked, with its progress) */
  stopSide(): void {
    if (this.sideStarted && this.trackedSide === this.sideStarted) this.trackedSide = null;
    this.sideStarted = null;
  }
  hidden = { main: false, side: false };

  track(id: string | null): void {
    if (id === null) { this.tracked = null; this.trackedSide = null; return; }
    const q = this.byId.get(id);
    if (!q || this.isCollectionItem(q)) return;
    if (q.line === 'main') this.tracked = id;
    else this.trackedSide = id;
  }

  /** untrack a quest whichever tracker holds it */
  untrack(id: string): void {
    if (this.tracked === id) this.tracked = null;
    if (this.trackedSide === id) this.trackedSide = null;
  }

  /** main tracker: the tracked main-line quest, else the first active playable main quest (hidden: null) */
  currentMain(): QuestDef | null {
    if (this.hidden.main) return null;
    const t = this.tracked && this.active.has(this.tracked) ? this.byId.get(this.tracked) : undefined;
    if (t && t.line === 'main' && !t.silent) return t;
    return this.defs.find((q) => q.line === 'main' && this.active.has(q.id) && q.playable && !q.silent) ?? null;
  }

  /** side tracker: exactly the side quest the player tracked while it is active; never a fallback (hidden: null) */
  currentSide(): QuestDef | null {
    if (this.hidden.side) return null;
    const t = this.trackedSide && this.active.has(this.trackedSide) ? this.byId.get(this.trackedSide) : undefined;
    return t && !t.silent ? t : null;
  }

  /** the quest the HUD tracker shows: the tracked one, else the first active playable main quest */
  current(): QuestDef | null {
    if (this.tracked && this.active.has(this.tracked) && !this.byId.get(this.tracked)?.silent) return this.byId.get(this.tracked)!;
    const act = this.defs.filter((q) => this.active.has(q.id) && q.playable && !q.silent && !this.isCollectionItem(q));
    return act.find((q) => q.line === 'main') ?? act[0] ?? null;
  }

  toJSON(): QuestSaveJSON {
    return {
      done: [...this.done],
      active: Object.fromEntries(this.active),
      flags: [...this.flags],
      items: { ...this.items },
      respect: this.respect,
      stats: { ...this.stats },
      counters: { ...this.counters },
      heard: [...this.heard],
      translated: [...this.translated],
      tracked: this.tracked,
      trackedSide: this.trackedSide,
      sideStarted: this.sideStarted,
      trackHidden: { ...this.hidden },
      collect: [...this.collect],
      outfits: [...this.outfits],
      wear: { ...this.wear },
      seen: [...this.seen],
      ...this.party.toJSON(),
    };
  }

  /** M3: restore a save, dropping or clamping anything that no longer fits the quest data */
  load(j: Partial<QuestSaveJSON>): void {
    const strs = (a: unknown): string[] => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []);
    const nums = (o: unknown): Record<string, number> => {
      const out: Record<string, number> = {};
      if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      return out;
    };
    this.done = new Set(strs(j.done).filter((id) => this.byId.has(id)));
    // S3 5.4: finished photo quests of an older save become found photos (Game passes them to Collections)
    this.legacyCollected = [...this.done].filter((id) => this.isCollectionItem(this.byId.get(id)!));
    for (const id of this.legacyCollected) this.done.delete(id);
    this.active = new Map();
    const act = j.active && typeof j.active === 'object' ? j.active : {};
    for (const [id, i] of Object.entries(act)) {
      const q = this.byId.get(id);
      if (!q || this.done.has(id) || !Number.isInteger(i) || i < 0) continue; // dropped → refresh() re-unlocks at step 0
      this.active.set(id, Math.min(i, Math.max(0, q.steps.length - 1))); // steps removed since the save → clamp
    }
    this.flags = new Set(strs(j.flags));
    this.items = nums(j.items);
    const r = typeof j.respect === 'number' && Number.isFinite(j.respect) ? Math.round(j.respect) : -1;
    this.respect = Math.min(Math.max(r, -1), RESPECT.length - 1);
    this.stats = { relation: 0, ...nums(j.stats) };
    this.counters = nums(j.counters);
    this.heard = new Set(strs(j.heard));
    this.translated = new Set(strs(j.translated));
    this.tracked = typeof j.tracked === 'string' && this.active.has(j.tracked) ? j.tracked : null;
    this.trackedSide = typeof j.trackedSide === 'string' && this.active.has(j.trackedSide) ? j.trackedSide : null;
    // 3.4: the picked side quest; a save from before falls back to the side quest the player was tracking
    const pick = typeof j.sideStarted === 'string' ? j.sideStarted : this.trackedSide;
    const pq = pick ? this.byId.get(pick) : undefined;
    this.sideStarted = pq && this.active.has(pq.id) && this.isSideQuest(pq) ? pq.id : null;
    // r6-p1: an older save has no `seen`: everything already unlocked or finished counts as seen (no 「新」 dot on old progress)
    this.seen = new Set(Array.isArray(j.seen) ? strs(j.seen).filter((id) => this.byId.has(id)) : [...this.active.keys(), ...this.done]);
    this.hidden = { main: j.trackHidden?.main === true, side: j.trackHidden?.side === true };
    // 2026-11: one underwater picture per spot (uw:A:<outfit> → uw:A) and a 3-photo POV set
    this.collect = new Set(
      strs(j.collect)
        .map((k) => (/^uw:[AB]:/.test(k) ? k.slice(0, 4) : k))
        .filter((k) => !/^pov:[4-9]$/.test(k)),
    );
    this.outfits = new Set(strs(j.outfits));
    this.wear = {};
    if (j.wear && typeof j.wear === 'object') for (const r of ['m', 'f', 't'] as Role[]) { const id = (j.wear as Record<string, unknown>)[r]; if (typeof id === 'string' && this.outfits.has(id)) this.wear[r] = id; }
    // party split: unknown / broken member entries fall back to "in the party"
    this.party.load(j);
    // a split whose quest is gone / finished cannot be finished any more → regroup
    const owner = this.party.ownerQuest();
    if (owner && !this.active.has(owner)) this.regroupAll();
  }

  reset(): void {
    this.load({});
  }
}

const taskCache = new WeakMap<MemberTask, QuestStep>();
/** a member part as a step (talk / spot) for the shared talk / spot / marker code */
export function taskStep(t: MemberTask): QuestStep {
  let s = taskCache.get(t);
  if (!s) {
    s = { kind: t.kind, npc: t.npc, spot: t.spot, r: t.r, actor: [t.role], need: [], text: t.text, lines: t.lines, gives: t.gives };
    taskCache.set(t, s);
  }
  return s;
}
