// Baseline: how many times visible NPCs jump (stuck → snap) during 120 simulated seconds near the starting village.
// Known bug (redesign 0.5): ~100 snaps / minute, some on screen. This records today's count; it does not fail on it.
import { withGame } from './_lib.mjs';

await withGame('npc-teleports', 8881, async (page, ev) => {
  return ev(async () => {
    const g = window.__TAO_RPG__;
    const p = g.places.yayo || Object.values(g.places)[0];
    g.teleport(p.x, p.z);
    g.gatherParty?.();
    g.v016.sync();
    // Headless / paused runs never stream sprites, so npcsNear (which needs a visible sprite) saw nobody.
    // Stream in the NPCs near the village exactly as the game does, then wait for every one of them to get its sprite.
    const cam0 = g.cam?.();
    const sys = g.npcSys;
    const inRange = sys.stream(g.player?.x ?? p.x, g.player?.z ?? p.z, cam0?.dist ?? 19, 1).inRange;
    let wanted = [];
    for (let i = 0; i < 100; i++) {
      wanted = sys.actors.filter((a) => a.wanted).map((a) => a.def.id);
      if (wanted.length && wanted.every((id) => g.npcHasSprite(id))) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    const missing = wanted.filter((id) => !g.npcHasSprite(id));
    if (!wanted.length || missing.length) throw new Error('npc-teleports: sprites not loaded after 10 s, wanted=' + wanted.length + ' inRange=' + inRange + ' missing=' + missing.join(','));
    const DT = 0.1;
    const SECONDS = 120;
    const maxStep = g.npcSpeeds().walk * DT * 2 + 0.5; // anything faster than this in one tick is a snap
    const last = new Map();
    const jumps = {};
    const seen = new Set();
    let total = 0;
    let onScreen = 0;
    const cam = g.cam?.();
    for (let i = 0; i < SECONDS / DT; i++) {
      g.tickNpcs(DT, 1);
      for (const n of g.v016.npcsNear(1e9)) {
        seen.add(n.id);
        const l = last.get(n.id);
        if (l && Math.hypot(n.x - l.x, n.z - l.z) > maxStep) {
          total++;
          jumps[n.id] = (jumps[n.id] || 0) + 1;
          const s = g.v016.npcScreen(n.id);
          if (s && s.x > 0 && s.y > 0 && s.x < innerWidth && s.y < innerHeight) onScreen++;
        }
        last.set(n.id, { x: n.x, z: n.z });
      }
    }
    return {
      simulatedSeconds: SECONDS,
      dt: DT,
      snapThresholdUnits: Math.round(maxStep * 100) / 100,
      npcsInStreamRange: inRange,
      npcsSeen: seen.size,
      teleports: total,
      teleportsOnScreen: onScreen,
      teleportsPerMinute: Math.round((total / SECONDS) * 60 * 10) / 10,
      perNpc: Object.fromEntries(Object.entries(jumps).sort()),
      camDist: cam?.dist,
    };
  });
});
