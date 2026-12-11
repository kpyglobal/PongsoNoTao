/**
 * Viewfinder gyro: phone tilt / pan moves the view. Relative to the pose when the viewfinder opened (re-centred on open).
 * iOS needs DeviceOrientationEvent.requestPermission() from a user gesture: `askGyroPermission` is called straight from
 * the open tap (before any await), once per page load. Denied / unavailable -> the viewfinder silently stays on touch drag.
 */
import { readGyroPref } from './pref';

export type GyroPerm = 'granted' | 'denied' | 'unavailable';

type PermFn = () => Promise<'granted' | 'denied'>;

let asked: Promise<GyroPerm> | null = null;

/** the device may have a motion sensor worth asking about (touch device with the event class) */
export function gyroSupported(): boolean {
  if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  } catch {
    return false;
  }
}

/** call synchronously inside the tap handler that opens the viewfinder */
export function askGyroPermission(): Promise<GyroPerm> {
  if (!gyroSupported()) return Promise.resolve('unavailable');
  if (!readGyroPref()) return Promise.resolve('denied');
  if (asked) return asked;
  const fn = (window.DeviceOrientationEvent as unknown as { requestPermission?: PermFn }).requestPermission;
  if (typeof fn !== 'function') asked = Promise.resolve('granted'); // Android / others: no prompt needed
  else {
    try {
      asked = fn.call(window.DeviceOrientationEvent).then(
        (r): GyroPerm => (r === 'granted' ? 'granted' : 'denied'),
        (): GyroPerm => 'denied',
      );
    } catch {
      asked = Promise.resolve('denied');
    }
  }
  return asked;
}

/** result of the permission ask of this page load (null when it was never asked) */
export function gyroPermission(): Promise<GyroPerm> | null {
  return asked;
}

/** degrees of phone turn that sweep the whole look range */
export const GYRO_DEG = 30;
const DEAD = 0.4; // degrees

export interface GyroTracker {
  /** look offset (offset units) to add to the touch offset */
  read: () => [number, number];
  /** seen at least one real reading */
  live: () => boolean;
  recenter: () => void;
  stop: () => void;
}

const wrap = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

interface Pose {
  a: number | null;
  b: number;
  g: number;
}

/** start listening; `range` is the look range (offset units) a full GYRO_DEG sweep maps to */
export function trackGyro(range: { x: number; y: number }, onLive: () => void): GyroTracker {
  let base: Pose | null = null;
  let cur: Pose | null = null;
  let live = false;
  const onEv = (e: DeviceOrientationEvent): void => {
    if (e.beta == null && e.gamma == null) return;
    cur = { a: e.alpha, b: e.beta ?? 0, g: e.gamma ?? 0 };
    if (!base) base = { ...cur };
    if (!live) {
      live = true;
      onLive();
    }
  };
  window.addEventListener('deviceorientation', onEv);
  const ang = (): number => {
    try {
      return (((screen.orientation?.angle ?? 0) % 360) + 360) % 360;
    } catch {
      return 0;
    }
  };
  let sx = 0;
  let sy = 0;
  return {
    live: () => live,
    recenter: () => {
      base = cur ? { ...cur } : null;
      sx = 0;
      sy = 0;
    },
    read: () => {
      if (!base || !cur) return [0, 0];
      const a = ang();
      // portrait: panning the phone left / right = alpha, tilting it back / forward = beta;
      // landscape: the tilt axis is gamma. Rolling the phone (gamma) adds a little sideways look in portrait.
      const dA = base.a != null && cur.a != null ? wrap(cur.a - base.a) : 0;
      const dB = cur.b - base.b;
      const dG = cur.g - base.g;
      let dx: number;
      let dy: number;
      if (a === 90) {
        dx = -dA;
        dy = dG;
      } else if (a === 270) {
        dx = -dA;
        dy = -dG;
      } else {
        dx = -dA - dG * 0.5;
        dy = -dB * (a === 180 ? -1 : 1);
      }
      const f = (d: number): number => (Math.abs(d) < DEAD ? 0 : d);
      // light smoothing of the sensor noise
      sx += (f(dx) - sx) * 0.35;
      sy += (f(dy) - sy) * 0.35;
      const lim = (v: number, r: number): number => Math.max(-r, Math.min(r, v));
      return [lim((sx / GYRO_DEG) * range.x, range.x), lim((sy / GYRO_DEG) * range.y, range.y)];
    },
    stop: () => window.removeEventListener('deviceorientation', onEv),
  };
}
