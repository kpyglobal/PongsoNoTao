/**
 * Small entry point for the world's sound effects. The synthesizer itself is fetched only after the player has
 * entered the game, and only when sound effects are on.
 */
import { audio } from './engine';

export interface WorldSoundProbe {
  /** the player is in the world (not on the title or arrival screens) */
  playing: boolean;
  /** the player can move (no dialogue, menu or other overlay) */
  active: boolean;
  paused: boolean;
  x: number;
  z: number;
  mode: 'walk' | 'scooter' | 'canoe';
  sea: boolean;
  travel: number;
  frame: number;
}
export type WorldSoundReader = () => WorldSoundProbe;

let started = false;

export function startWorldSound(read: WorldSoundReader): void {
  if (started) return;
  started = true;
  let loading = false;
  let retryAt = 0;
  let seenAt = 0;
  const timer = window.setInterval(() => {
    if (loading || document.hidden || performance.now() < retryAt) return;
    if (!read().playing) {
      seenAt = 0;
      return;
    }
    // let the first playable frames finish before fetching anything else
    if (!seenAt) seenAt = performance.now();
    if (performance.now() - seenAt < 800 || audio.sfxGain() <= 0) return;
    loading = true;
    import('./worldSound')
      .then((m) => {
        m.runWorldSound(read);
        window.clearInterval(timer);
      })
      .catch(() => {
        loading = false;
        retryAt = performance.now() + 5000;
      });
  }, 400);
}
