/**
 * The timing mini-game numbers (one place, so the game and its checks agree).
 * playfix r4 A2 (easier): the green window went from 0.62–0.78 (16% of the track) to 0.55–0.85 (30%),
 * and the needle from 0.85 to 0.60 track-lengths per second (a full there-and-back from 2.35 s to 3.33 s).
 */
export type MgKind = 'taro' | 'fish' | 'reef' | 'clear' | 'plant' | 'mend';
export const MG_KINDS: readonly MgKind[] = ['taro', 'fish', 'reef', 'clear', 'plant', 'mend'];
export const MG_S0 = 0.55;
export const MG_S1 = 0.85;
export const MG_SPEED = 0.6;
