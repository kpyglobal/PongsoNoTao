/**
 * S5: glue between the game and the viewfinder overlay. The overlay chunk is loaded on demand; while it is open
 * `g.vf` is set, which makes the game modal (3D scene paused, input swallowed). No world coordinates in here.
 */
import type { Game } from '../core/game';
import { hasViewfinder, resolveMode, type VfMode, type VfShot } from '../ui/viewfinder/data';
import { readSnapMode } from '../ui/viewfinder/pref';
import { askGyroPermission } from '../ui/viewfinder/gyro';

/** the viewfinder is used for this spot (art exists + the player did not choose the one-tap snap) */
export function viewfinderWanted(spot: string | null): spot is string {
  return !!spot && hasViewfinder(spot) && readSnapMode() === 'viewfinder';
}

/** the day / night mode a photo spot is shot in */
export function spotMode(g: Game, spot: string): VfMode {
  const def = g.db.photoSpots.find((p) => p.id === spot);
  return resolveMode(spot, def?.time === 'night' ? 'night' : 'day');
}

/** warm the layers of a spot the player just walked up to (lazy chunk; never throws) */
export function prefetchViewfinder(g: Game, spot: string): void {
  if (!viewfinderWanted(spot)) return;
  const mode = spotMode(g, spot);
  void import('../ui/viewfinder/render').then((m) => m.prefetchSpot(spot, mode)).catch(() => undefined);
}

let opening = false;

/**
 * open the viewfinder at a spot. `done(shot)` runs once the overlay is gone after the shutter (shot = crop params),
 * `done(null)` when it was closed without a photo. Resolves false when the overlay could not be loaded.
 */
export async function openViewfinderFor(
  g: Game,
  spot: string,
  done: (shot: VfShot | null) => void,
  want?: VfMode,
): Promise<'opened' | 'busy' | 'failed'> {
  if (g.vf || opening) return 'busy';
  // iOS: the motion-sensor permission must be asked inside the tap that opened the viewfinder (before any await)
  void askGyroPermission();
  opening = true;
  let mod: typeof import('../ui/viewfinder/overlay');
  try {
    mod = await import('../ui/viewfinder/overlay');
  } catch {
    return 'failed';
  } finally {
    opening = false;
  }
  if (g.vf) return 'busy';
  const name = g.db.photoSpots.find((p) => p.id === spot)?.name.zh ?? spot;
  let shot: VfShot | null = null;
  g.vf = mod.openViewfinder({
    spot,
    mode: want ?? spotMode(g, spot),
    name,
    onShot: (s) => {
      shot = s;
    },
    onClose: () => {
      g.vf = null;
      done(shot);
    },
  });
  return 'opened';
}

/** ?debug hook (window.__TAO_RPG__.viewfinder): lets screenshots and checks drive the viewfinder */
export function debugViewfinderApi(g: Game) {
  return {
    /** open the viewfinder at a spot id (mode 'day' | 'night'); a shot is stored like a real photo (album + crop params) */
    open: async (spot: string, mode?: VfMode): Promise<boolean> => {
      const ok = await openViewfinderFor(
        g,
        spot,
        (shot) => {
          if (!shot) return;
          g.state.album.add(spot);
          g.state.shots[spot] = shot;
          g.saveNow();
        },
        mode,
      );
      if (ok === 'opened') await g.vf?.ready;
      return ok === 'opened';
    },
    state: () => g.vf?.state() ?? null,
    setOffset: (o: [number, number]) => g.vf?.setOffset(o),
    setZoom: (z: number) => g.vf?.setZoom(z),
    shutter: () => g.vf?.shutter(),
    close: () => g.vf?.close(),
    isOpen: () => !!g.vf,
    shots: () => ({ ...g.state.shots }),
    has: (spot: string) => hasViewfinder(spot),
    mode: () => readSnapMode(),
    wanted: (spot: string) => viewfinderWanted(spot),
  };
}
