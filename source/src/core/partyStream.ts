import * as THREE from 'three';
import { assetUrl } from './paths';
import { quality } from './quality';
import type { SpriteBillboard } from '../entities/billboard';
import type { Player } from '../entities/player';
import type { Party } from '../entities/party';

export type PartyTier = 'high' | 'standard' | 'smooth';
export type PartyPose = 'walk' | 'ride' | 'canoe';

const MIB = 1024 * 1024;
/** GPU budgets include mipmaps. Smooth uploads smaller versions of the same HD art. */
export const PARTY_TEXTURE_BUDGET: Record<PartyTier, { maxBytes: number; maxSheets: number; scale: number; concurrency: number }> = {
  high:     { maxBytes: 16 * MIB, maxSheets: 3, scale: 1,     concurrency: 2 },
  standard: { maxBytes: 12 * MIB, maxSheets: 3, scale: 5 / 6, concurrency: 2 },
  smooth:   { maxBytes: 7 * MIB,  maxSheets: 3, scale: 2 / 3, concurrency: 1 },
};

const KEYS = new Set(['player', 'player_f', 'player_visitor', 'player_visitor_f', 'player_trad', 'player_f_trad', 'player_visitor_acc', 'player_visitor_f_acc']);
const DIMS: Record<PartyPose, [number, number]> = {
  walk: [384, 2304],
  ride: [576, 1152],
  canoe: [768, 1152],
};

export function partySheet(rel: string): { pose: PartyPose; prefix: string; key: string } | null {
  const m = /^characters[/](ride_|canoe_modern_|canoe_)?([a-z_]+?)_sheet[.]png$/.exec(rel);
  if (!m || !KEYS.has(m[2])) return null;
  const prefix = m[1] ?? '';
  return { pose: prefix === 'ride_' ? 'ride' : prefix ? 'canoe' : 'walk', prefix, key: m[2] };
}

const sheet = (prefix: string, key: string): string => {
  if (KEYS.has(key)) return `characters/${prefix}${key}_sheet.png`;
  const base = key.split('__')[0];
  if (KEYS.has(base)) return `characters/${prefix}${base}_sheet.png`;
  throw new Error(`Unknown party outfit: ${key}`);
};

export function partyBlank(pose: PartyPose): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  t.userData.partyWidth = DIMS[pose][0];
  t.userData.partyHeight = DIMS[pose][1];
  t.name = 'party-unloaded';
  return t;
}


export function textureBytes(w: number, h: number, mipmaps = true): number {
  let bytes = w * h * 4;
  if (mipmaps) {
    while (w > 1 || h > 1) {
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
      bytes += w * h * 4;
    }
  }
  return bytes;
}

interface Entry {
  rel: string;
  base: THREE.Texture;
  scale: number;
  bytes: number;
  baseBytes: number;
}
interface Binding {
  pose: PartyPose;
  rel: string | null;
}
interface Wanted {
  rel: string;
  pose: PartyPose;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

function sheetUrls(rel: string): string[] | null {
  const p = partySheet(rel);
  if (!p) return null;
  return [
    'assets/sprites/characters/' + p.prefix + p.key + '_8dir_hd_sheet.webp',
    'assets/sprites/characters/' + p.prefix + p.key + '_8dir_sheet.webp',
    'assets/sprites/' + rel.replace(/\.png$/, '.webp'),
  ];
}

async function fetchSheet(rel: string): Promise<HTMLImageElement> {
  const urls = sheetUrls(rel);
  if (!urls) throw new Error('Not a party sheet: ' + rel);
  let error: unknown;
  for (const url of urls) {
    try { return await loadImage(assetUrl(url)); } catch (e) { error = e; }
  }
  throw error;
}

function freeImage(image: unknown): void {
  if (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) {
    image.width = 1;
    image.height = 1;
  } else if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
    image.removeAttribute('src');
  }
}

function clone(base: THREE.Texture): THREE.Texture {
  const t = base.clone();
  t.needsUpdate = true;
  return t;
}

/** One resident set for the whole HD-2D party. Incoming images stay decoded off the GPU until committed. */
export class PartyStream {
  private player: Player | null = null;
  private party: Party | null = null;
  private preloadParty = false;
  private bindings = new Map<SpriteBillboard, Binding>();
  private entries = new Map<string, Entry>();
  private probes = new Map<string, Promise<boolean>>();
  private generation = 0;
  private signature = '';
  private retrySignature = '';
  private retryAt = 0;
  private retryTimer = 0;
  private scheduled = false;
  private loading = false;
  private errors: string[] = [];
  private peakBytes = 0;
  private peakBaseBytes = 0;
  private loads = 0;
  private disposed = 0;
  private discarded = 0;

  constructor() {
    window.addEventListener('tao:quality-change', () => {
      this.request();
    });
    window.addEventListener('storage', () => this.request());
  }

  tier(): PartyTier {
    if (typeof location === 'undefined') return 'high';
    // Follow the shared quality setting (perf line): URL override, manual 高品質/標準/順暢, auto-detect and auto-demote.
    return quality().tier;
  }


  attachPlayer(player: Player): void {
    this.player = player;
    this.bindings.set(player.sprite, { pose: 'walk', rel: null });
    this.bindings.set(player.rideSprite, { pose: 'ride', rel: null });
    this.bindings.set(player.canoeSprite, { pose: 'canoe', rel: null });
    player.sprite.streamBlank(partyBlank('walk'));
    this.request();
  }

  attachParty(party: Party): void {
    this.party = party;
    for (const f of party.followers) {
      this.bindings.set(f.sprite, { pose: 'walk', rel: null });
      this.bindings.set(f.ride, { pose: 'ride', rel: null });
      f.sprite.streamBlank(partyBlank('walk'));
    }
    this.request();
  }

  /** Load the starting companions while their group is still hidden behind the title / loading screen. */
  prepareParty(): void {
    this.preloadParty = true;
    this.request();
  }

  /** Availability check only: unlocking or selecting an outfit must not retain other modes. */
  probe(rel: string): Promise<boolean> {
    const urls = sheetUrls(rel);
    if (!urls) return Promise.resolve(false);
    let p = this.probes.get(rel);
    if (!p) {
      p = (async () => {
        let networkError = false;
        for (const url of urls) {
          try {
            const res = await fetch(assetUrl(url), { method: 'HEAD' });
            const type = res.headers.get('content-type') ?? '';
            // some static hosts answer missing files with index.html
            if (res.ok && !type.includes('text/html')) return true;
          } catch {
            networkError = true;
          }
        }
        if (networkError) this.probes.delete(rel);
        return false;
      })();
      this.probes.set(rel, p);
    }
    return p;
  }

  request(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.sync();
    });
  }

  private wanted(): Map<SpriteBillboard, Wanted> {
    const out = new Map<SpriteBillboard, Wanted>();
    const p = this.player;
    if (!p) return out;
    if (p.mode === 'scooter') out.set(p.rideSprite, { pose: 'ride', rel: sheet('ride_', p.outfit) });
    else if (p.mode === 'canoe') out.set(p.canoeSprite, { pose: 'canoe', rel: sheet(p.canoeModern ? 'canoe_modern_' : 'canoe_', p.outfit) });
    else out.set(p.sprite, { pose: 'walk', rel: sheet('', p.outfit) });

    if (this.party?.group.visible) this.preloadParty = false;
    if (this.party && (this.party.group.visible || this.preloadParty)) {
      for (const f of this.party.followers) {
        const riding = !f.stay && p.mode === 'scooter';
        const hidden = !f.stay && p.mode === 'canoe';
        if (hidden) continue;
        if (riding) out.set(f.ride, { pose: 'ride', rel: sheet('ride_', f.outfit) });
        else out.set(f.sprite, { pose: 'walk', rel: sheet('', f.outfit) });
      }
    }
    return out;
  }

  private scaleFor(rels: Set<string>, tier: PartyTier): number {
    const b = PARTY_TEXTURE_BUDGET[tier];
    if (rels.size > b.maxSheets) throw new Error(`Party needs ${rels.size} sheets; ${tier} allows ${b.maxSheets}`);
    let scale = b.scale;
    for (let i = 0; i < 12; i++) {
      let total = 0;
      for (const rel of rels) {
        const p = partySheet(rel)!;
        const [w, h] = DIMS[p.pose];
        total += textureBytes(Math.round(w * scale), Math.round(h * scale));
      }
      if (total <= b.maxBytes) return scale;
      scale *= 0.8;
    }
    throw new Error(`Party textures exceed the ${tier} memory budget`);
  }

  private disposeEntry(e: Entry): void {
    e.base.dispose();
    freeImage(e.base.image);
    this.entries.delete(e.rel);
    this.disposed++;
  }

  private prepare(rel: string, img: HTMLImageElement, scale: number): Entry {
    let image: HTMLImageElement | HTMLCanvasElement = img;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (scale < 1) {
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('Could not resize party texture');
      // Nearest sampling preserves the sheet's palette and binary alpha.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, w, h);
      c.dataset.partySheet = rel;
      image = c;
      freeImage(img);
    }
    const t = new THREE.Texture(image);
    const p = partySheet(rel)!;
    t.name = assetUrl(`assets/sprites/characters/${p.prefix}${p.key}_8dir_hd_sheet.webp`);
    t.userData.partyRel = rel;
    t.userData.partyWidth = w;
    t.userData.partyHeight = h;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return { rel, base: t, scale, bytes: textureBytes(w, h), baseBytes: w * h * 4 };
  }

  private totals(): { base: number; total: number } {
    let base = 0, total = 0;
    for (const e of this.entries.values()) {
      base += e.baseBytes;
      total += e.bytes;
    }
    return { base, total };
  }

  private recordPeak(): void {
    const t = this.totals();
    this.peakBytes = Math.max(this.peakBytes, t.total);
    this.peakBaseBytes = Math.max(this.peakBaseBytes, t.base);
  }

  /** Called before rendering and after any outfit, member, mode or quality change. */
  sync(): void {
    if (!this.player) return;
    const wanted = this.wanted();
    const rels = new Set([...wanted.values()].map((w) => w.rel));
    const tier = this.tier();
    let scale: number;
    try {
      scale = this.scaleFor(rels, tier);
    } catch (e) {
      const msg = String(e);
      if (!this.errors.includes(msg)) {
        this.errors.push(msg);
        console.error(e);
      }
      return;
    }
    const sig = JSON.stringify([tier, scale, [...this.bindings.keys()].map((s) => wanted.get(s)?.rel ?? '')]);
    if (sig === this.signature) return;
    if (sig === this.retrySignature && performance.now() < this.retryAt) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.retrySignature = '';
    this.retryAt = 0;
    this.signature = sig;
    const gen = ++this.generation;

    // Release everything that the current party and mode no longer need.
    // Preserve reusable clones so switching the controlled member does not re-upload a sheet.
    const spare = new Map<string, THREE.Texture[]>();
    for (const [sprite, binding] of this.bindings) {
      const need = wanted.get(sprite)?.rel ?? null;
      const entry = binding.rel ? this.entries.get(binding.rel) : undefined;
      if (binding.rel && entry && binding.rel === need && entry.scale === scale) continue;
      if (binding.rel) {
        const old = sprite.takeStreamTexture(partyBlank(binding.pose));
        const list = spare.get(binding.rel) ?? [];
        list.push(old);
        spare.set(binding.rel, list);
        binding.rel = null;
      }
    }

    for (const [rel, entry] of [...this.entries]) {
      if (!rels.has(rel) || entry.scale !== scale) {
        for (const t of spare.get(rel) ?? []) t.dispose();
        spare.delete(rel);
        this.disposeEntry(entry);
      }
    }

    const bind = (): void => {
      for (const [sprite, w] of wanted) {
        const binding = this.bindings.get(sprite)!;
        if (binding.rel === w.rel) continue;
        const entry = this.entries.get(w.rel);
        if (!entry) continue;
        const t = spare.get(w.rel)?.pop() ?? clone(entry.base);
        sprite.swapSheet(t);
        sprite.setStreamVisible(true);
        sprite.setCell(sprite.dir, sprite.frame);
        binding.rel = w.rel;
      }
      for (const list of spare.values()) for (const t of list) t.dispose();
      spare.clear();
    };
    bind();

    const missing = [...rels].filter((rel) => !this.entries.has(rel));
    if (!missing.length) {
      this.loading = false;
      this.recordPeak();
      return;
    }
    this.loading = true;
    void this.load(missing, scale, PARTY_TEXTURE_BUDGET[tier].concurrency, gen);
  }

  private async load(missing: string[], scale: number, concurrency: number, gen: number): Promise<void> {
    const incoming = new Map<string, HTMLImageElement>();
    let next = 0;
    let failure: unknown = null;
    const worker = async (): Promise<void> => {
      while (next < missing.length && gen === this.generation) {
        const rel = missing[next++];
        try {
          this.loads++;
          let img: HTMLImageElement;
          try {
            img = await fetchSheet(rel);
          } catch {
            img = await fetchSheet(rel);
          }
          if (gen !== this.generation) {
            freeImage(img);
            this.discarded++;
            return;
          }
          incoming.set(rel, img);
        } catch (e) {
          failure = e;
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
      if (gen !== this.generation) {
        for (const img of incoming.values()) freeImage(img);
        this.discarded += incoming.size;
        return;
      }
      if (failure) throw failure;

      const prepared = missing.map((rel) => this.prepare(rel, incoming.get(rel)!, scale));
      incoming.clear();
      const budget = PARTY_TEXTURE_BUDGET[this.tier()];
      const total = this.totals().total + prepared.reduce((n, e) => n + e.bytes, 0);
      if (total > budget.maxBytes) {
        for (const e of prepared) freeImage(e.base.image);
        this.signature = '';
        throw new Error(`Party texture upload would exceed the ${this.tier()} memory budget`);
      }
      for (const e of prepared) {
        this.entries.set(e.rel, e);
      }
      const wanted = this.wanted();
      for (const [sprite, w] of wanted) {
        const binding = this.bindings.get(sprite)!;
        if (binding.rel === w.rel) continue;
        const e = this.entries.get(w.rel);
        if (!e) continue;
        sprite.swapSheet(clone(e.base));
        sprite.setStreamVisible(true);
        sprite.setCell(sprite.dir, sprite.frame);
        binding.rel = w.rel;
      }
      this.loading = false;
      this.recordPeak();
    } catch (e) {
      for (const img of incoming.values()) freeImage(img);
      if (gen === this.generation) {
        this.loading = false;
        this.errors.push(String(e));
        this.retrySignature = this.signature;
        this.signature = '';
        this.retryAt = performance.now() + 5000;
        clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = 0;
          this.request();
        }, 5000);
        console.error('Party texture loading failed', e);
      }
    }
  }

  async settled(): Promise<void> {
    // Flush coalesced changes first.
    await Promise.resolve();
    this.sync();
    for (let i = 0; i < 1200; i++) {
      if (!this.scheduled && !this.loading) {
        this.sync();
        if (!this.loading && !this.scheduled) return;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Timed out waiting for party textures');
  }

  stats() {
    const tier = this.tier();
    const t = this.totals();
    const b = PARTY_TEXTURE_BUDGET[tier];
    return {
      tier,
      capMiB: b.maxBytes / MIB,
      maxSheets: b.maxSheets,
      scale: b.scale,
      baseMiB: t.base / MIB,
      gpuMiB: t.total / MIB,
      peakBaseMiB: this.peakBaseBytes / MIB,
      peakGpuMiB: this.peakBytes / MIB,
      loading: this.loading || this.scheduled,
      loads: this.loads,
      disposed: this.disposed,
      discarded: this.discarded,
      errors: [...this.errors],
      sheets: [...this.entries.values()].map((e) => ({
        rel: e.rel,
        name: e.base.name.split('/').pop(),
        width: (e.base.image as { width: number }).width,
        height: (e.base.image as { height: number }).height,
        baseMiB: e.baseBytes / MIB,
        gpuMiB: e.bytes / MIB,
      })),
      bindings: [...this.bindings].map(([s, binding]) => ({
        pose: binding.pose,
        rel: binding.rel,
        visible: s.mesh.visible,
      })),
    };
  }
}
