/**
 * Default gameplay camera (orbit around the controlled member). 0.1.5: ~14% further than 0.1.4's 22;
 * the closest zoom stays 16; the farthest frames a whole village. Shared with the flora view check.
 */
/** WD-66: default distance 25 -> 20, so the party reads larger on screen */
export const CAM_DEFAULT = { yaw: 0.7, pitch: 0.58, dist: 20 };
/** 0.1.4's default distance (before / after screenshots and tests) */
export const CAM_DIST_014 = 22;
