import * as THREE from 'three';
import { assetUrl } from './paths';
import { PartyStream, partyBlank, partySheet, textureBytes } from './partyStream';

/** Player outfits (族人 / 旅人 x gender); each has a walk, a scooter (ride_) and a tatala (canoe_) sheet. */
export const PLAYER_OUTFITS = ['player', 'player_f', 'player_visitor', 'player_visitor_f'] as const;
export type PlayerOutfit = (typeof PLAYER_OUTFITS)[number];

/** public/assets/sprites/npc_atlas.json (format: docs/phase1/PROGRESS.md「# NPC cast rev」step 6) */
export interface NpcAtlasFile {
  version: number;
  sheet: { w: number; h: number; cols: number; rows: number };
  atlases: Record<string, { file: string; w: number; h: number; bytes?: number; village?: string; sheets: Record<string, { x: number; y: number; /** [atlas x, atlas y, width, height, offset x, offset y] per logical frame */ frames?: number[][] }> }>;
  npcs: Record<string, { atlas: string; sheet: string }>;
}

export interface NpcSheetRef {
  /** texture path under assets/sprites/ */
  rel: string;
  /** slot inside an atlas (absent for a single sheet) */
  region?: { x: number; y: number; w: number; h: number; atlasW: number; atlasH: number; frames?: number[][] };
  /** atlas group (village / harbor), null for a single sheet */
  group: string | null;
}

/**
 * 0.1.4: the playable characters have 8-direction sheets (docs/phase1/ASSET_MANIFEST.md): `<sheet>_8dir_sheet.png`
 * holds the base sheet as its top half plus the diagonal rows. They are loaded in place of the base sheet
 * (same texture key), and SpriteBillboard sees the double height and shows 8 facings. NPCs stay 4-way.
 */
export const EIGHT_DIR_KEYS = new Set(['player', 'player_f', 'player_visitor', 'player_visitor_f', 'player_trad', 'player_f_trad', 'player_visitor_acc', 'player_visitor_f_acc']);
/** `characters/(ride_|canoe_|canoe_modern_)?<key>_sheet.png` → its 8dir file, or null */
export function eightDirRel(rel: string): string | null {
  const m = /^characters\/(ride_|canoe_modern_|canoe_)?([a-z_]+?)_sheet\.png$/.exec(rel);
  if (!m || !EIGHT_DIR_KEYS.has(m[2])) return null;
  return `characters/${m[1] ?? ''}${m[2]}_8dir_sheet.png`;
}
/** `?dir8=0` keeps the 4-direction sheets (A/B check) */
const USE_8DIR = typeof location === 'undefined' || new URLSearchParams(location.search).get('dir8') !== '0';

/** HD-2D sprites are the default: 96x144 HD party / NPC sheets and time-of-day light/rim. `?hd2d=0` falls back to the old sprites. */
export const HD2D = typeof location === 'undefined' || new URLSearchParams(location.search).get('hd2d') !== '0';

export class Assets {
  readonly partyStream: PartyStream | null = HD2D && USE_8DIR ? new PartyStream() : null;
  textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();

  /** outfit availability without retaining a texture in HD-2D */
  ensureOutfitSheet(rel: string): Promise<unknown> {
    return this.partyStream ? this.partyStream.probe(rel).then((ok) => {
      if (!ok) throw new Error(`Unknown party outfit sheet: ${rel}`);
      return true;
    }) : this.acquire(rel);
  }

  partyInitialTexture(rel: string): THREE.Texture {
    const p = this.partyStream ? partySheet(rel) : null;
    return p ? partyBlank(p.pose) : this.sheetClone(rel);
  }

  get(path: string): THREE.Texture {
    const t = this.textures.get(path);
    if (!t) throw new Error(`Texture not loaded: ${path}`);
    return t;
  }

  async load(onProgress?: (p: number, label: string) => void): Promise<void> {
    // only sheets the game actually samples (characters, flying fish, flora atlas)
    const spriteFiles = [
      'characters/player_sheet.png',
      'characters/player_f_sheet.png',
      'characters/player_visitor_f_sheet.png',
      ...PLAYER_OUTFITS.flatMap((o) => [`characters/ride_${o}_sheet.png`, `characters/canoe_${o}_sheet.png`]),
      'characters/player_visitor_sheet.png',
      'props/flying_fish_sheet.png',
      'props/flora_atlas.webp',
    ];
    if (this.partyStream) {
      // HD-2D party sheets are loaded and released by PartyStream.
      for (let i = spriteFiles.length - 1; i >= 0; i--) {
        if (partySheet(spriteFiles[i])) spriteFiles.splice(i, 1);
      }
    }
    // game data (quests, items, NPCs, dialogue, places, UI text) is bundled from content/ at build time:
    // src/content/loader.ts. Only textures are fetched here.
    const total = spriteFiles.length;
    let done = 0;
    const tick = (label: string) => {
      done++;
      onProgress?.(done / total, label);
    };

    await Promise.all([
      ...spriteFiles.map(async (rel) => {
        const tex = await this.loadSheetTex(rel);
        this.textures.set(rel, tex);
        this.pinned.add(rel);
        tick(rel);
      }),
    ]);
    // NPC walk sheets are NOT loaded here any more: NpcSystem streams the per-village atlases in near the player
    // (acquire / release). The manifest says which atlas + slot each NPC's sheet is in (NPC cast rev, 2026-11-14).
    try {
      const url = HD2D ? 'assets/sprites/npc_atlas_hd.json' : 'assets/sprites/npc_atlas.json';
      let res = await fetch(assetUrl(url));
      if (!res.ok && HD2D) res = await fetch(assetUrl('assets/sprites/npc_atlas.json'));
      if (res.ok) this.atlas = (await res.json()) as NpcAtlasFile;
    } catch {
      this.atlas = null;
    }
  }

  private atlas: NpcAtlasFile | null = null;

  /** where an NPC's walk sheet lives: an atlas slot (preferred) or the old single sheet */
  npcSheet(id: string, sheet: string): NpcSheetRef {
    const a = this.atlas;
    const ref = a?.npcs[id];
    const at = ref ? a!.atlases[ref.atlas] : undefined;
    const slot = at?.sheets[ref!.sheet] ?? (at ? undefined : undefined);
    if (a && at && slot) {
      return {
        rel: at.file.replace(/^sprites\//, ''),
        region: { x: slot.x, y: slot.y, w: a.sheet.w, h: a.sheet.h, atlasW: at.w, atlasH: at.h, frames: slot.frames },
        group: ref!.atlas,
      };
    }
    // not in the manifest (or no manifest): look the sheet name up in any atlas, else the single sheet file
    if (a) {
      for (const [g, at2] of Object.entries(a.atlases)) {
        const sl = at2.sheets[sheet];
        if (sl) return { rel: at2.file.replace(/^sprites\//, ''), region: { x: sl.x, y: sl.y, w: a.sheet.w, h: a.sheet.h, atlasW: at2.w, atlasH: at2.h, frames: sl.frames }, group: g };
      }
    }
    return { rel: `characters/${sheet}_sheet.png`, group: null };
  }

  /** streamed sheets: refcount per file, the in-flight load shared by everyone who asks */
  private refs = new Map<string, number>();
  private pending = new Map<string, Promise<THREE.Texture>>();
  /** sheets that belong to the boot set (player / ride / canoe / props) are never released */
  private pinned = new Set<string>();

  /** load (once) and hold a sprite sheet; pair every acquire with a release */
  acquire(rel: string): Promise<THREE.Texture> {
    this.refs.set(rel, (this.refs.get(rel) ?? 0) + 1);
    const t = this.textures.get(rel);
    if (t) return Promise.resolve(t);
    let p = this.pending.get(rel);
    if (!p) {
      p = this.loadSheetTex(rel).then((tex) => {
        this.pending.delete(rel);
        // released while loading → drop it again
        if ((this.refs.get(rel) ?? 0) <= 0 && !this.pinned.has(rel)) {
          tex.dispose();
          return tex;
        }
        this.textures.set(rel, tex);
        return tex;
      }, (e: unknown) => {
        this.pending.delete(rel);
        throw e;
      });
      this.pending.set(rel, p);
    }
    return p;
  }

  /** drop one hold; the last one disposes the base texture (its clones were disposed by their sprites) */
  release(rel: string): void {
    const n = (this.refs.get(rel) ?? 0) - 1;
    if (n > 0) {
      this.refs.set(rel, n);
      return;
    }
    this.refs.delete(rel);
    if (this.pinned.has(rel)) return;
    const t = this.textures.get(rel);
    if (t) {
      t.dispose();
      this.textures.delete(rel);
    }
  }

  /** GPU size (including mipmaps) of any streamed sheet in the manifest, including textures still in flight */
  streamedSheetBytes(rel: string): number {
    const mipmaps = rel.startsWith('characters/') || rel.startsWith('npc_atlas');
    if (this.atlas) {
      for (const at of Object.values(this.atlas.atlases)) {
        if (at.file.replace(/^sprites\//, '') === rel) return textureBytes(at.w, at.h, mipmaps);
      }
    }
    const img = this.textures.get(rel)?.image as { width?: number; height?: number } | undefined;
    return img?.width && img?.height ? textureBytes(img.width, img.height, mipmaps) : textureBytes(256, 768, mipmaps);
  }

  /** village prefetch helper: returns the atlas file path(s) belonging to a village */
  atlasFilesForVillage(villageId: string): string[] {
    if (this.atlas) {
      const out: string[] = [];
      for (const [key, at] of Object.entries(this.atlas.atlases)) {
        if (at.village === villageId || key === villageId || key.startsWith(villageId + '_')) {
          out.push('assets/' + at.file.replace(/\.png$/, '.webp'));
        }
      }
      if (out.length) return out;
    }
    return [`assets/sprites/npc_atlas_${villageId}.webp`];
  }

  /** live GPU RGBA bytes of all currently resident (non-pinned) streamed NPC textures */
  streamedGpuBytes(): number {
    let bytes = 0;
    for (const [k, tex] of this.textures) {
      if (this.pinned.has(k)) continue;
      const img = tex.image as { width?: number; height?: number } | undefined;
      // the sprite draws a mipmapped clone of the base texture (sheetClone)
      if (img?.width && img?.height) bytes += textureBytes(img.width, img.height, k.startsWith('characters/') || k.startsWith('npc_atlas'));
    }
    return bytes;
  }

  /** streaming stats (debug / perf scripts) */
  streamStats(): { sheets: number; held: Record<string, number>; gpuBytes: number; gpuMiB: number } {
    const gpuBytes = this.streamedGpuBytes();
    return {
      sheets: [...this.textures.keys()].filter((k) => !this.pinned.has(k)).length,
      held: Object.fromEntries(this.refs),
      gpuBytes,
      gpuMiB: +(gpuBytes / (1024 * 1024)).toFixed(2),
    };
  }

  /** a sprite sheet: the 8dir version first for the playable characters, the base sheet otherwise / as fallback */
  private loadSheetTex(rel: string): Promise<THREE.Texture> {
    const base = (): Promise<THREE.Texture> => this.loadTex(assetUrl(`assets/sprites/${rel.replace(/\.png$/, '.webp')}`), true);
    const e8 = USE_8DIR ? eightDirRel(rel) : null;
    const HD_KEYS = new Set(['player', 'player_f', 'player_visitor', 'player_visitor_f', 'player_trad', 'player_f_trad', 'player_visitor_acc', 'player_visitor_f_acc']);
    const hm = /^characters\/((?:ride_|canoe_modern_|canoe_)?)([a-z_]+)_sheet\.png$/.exec(rel);
    const key = hm?.[2];
    if (HD2D && e8 && hm && key && HD_KEYS.has(key)) {
      return this.loadTex(assetUrl(`assets/sprites/characters/${hm[1]}${key}_8dir_hd_sheet.webp`), true)
        .catch(() => this.loadTex(assetUrl(`assets/sprites/${e8.replace(/\.png$/, '.webp')}`), true))
        .catch(base);
    }
    return e8 ? this.loadTex(assetUrl(`assets/sprites/${e8.replace(/\.png$/, '.webp')}`), true).catch(base) : base();
  }

  private loadTex(url: string, nearest: boolean): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          if (nearest) {
            t.magFilter = THREE.NearestFilter;
            t.minFilter = THREE.NearestFilter;
            t.generateMipmaps = false;
          } else {
            t.anisotropy = 8;
          }
          t.needsUpdate = true;
          resolve(t);
        },
        undefined,
        (err) => reject(err),
      );
    });
  }

  sheetClone(rel: string): THREE.Texture {
    const t = this.get(rel).clone();
    t.needsUpdate = true;
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    if (rel.startsWith('characters/') || rel.startsWith('npc_atlas')) {
      // fine-pixel sprites: nearest when magnified (crisp pixels), trilinear when minified (no shimmer/tearing)
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
    } else {
      t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
    }
    return t;
  }
}
