// S2 4.4 regression: at a period change no NPC pops or teleports while it is visible.
// Off screen: snap. On screen and near: walk. On screen and far: fade out, then fade in at the new post.
// A "pop" = a jump bigger than a walking step while the NPC is shown (has a sprite and alpha > 0.05) and its old or new spot is on screen.
// Expected: visiblePops = 0 for every change; fades / snaps / walks are recorded for information.
import { withGame } from './_lib.mjs';

await withGame('npc-period-change', 8886, async (_page, ev) => {
  return ev(async () => {
    const g = window.__TAO_RPG__;
    const sys = g.npcSys;
    const round = (n) => Math.round(n * 100) / 100;
    const p = g.places.yayo || Object.values(g.places)[0];
    g.teleport(p.x, p.z);
    g.gatherParty?.();
    g.v016.sync();
    const DT = 0.1;
    const maxStep = g.npcSpeeds().walk * DT * 2 + 0.5;
    const out = { changes: [] };
    let from = 'day';
    g.setTime(from);
    for (let i = 0; i < 100; i++) sys.tickMoves(DT);
    for (const to of ['dusk', 'night', 'dawn', 'day', 'dusk']) {
      const before = new Map(sys.actors.map((a) => [a.def.id, { x: a.x, z: a.z, a: a.alpha, spr: !!a.sprite }]));
      g.setTime(to);
      const row = { from, to, visiblePops: 0, snappedOffscreen: false,fadingOnScreen: 0, walkingOnScreen: 0, pops: [] };
      const last = new Map(sys.actors.map((a) => [a.def.id, { x: a.x, z: a.z }]));
      for (const a of sys.actors) {
        const b = before.get(a.def.id);
        const jumped = Math.hypot(a.x - b.x, a.z - b.z) > 0.6;
        const seen = sys.isOnScreen(b.x, b.z) || sys.isOnScreen(a.x, a.z);
        if (jumped && !seen) row.snappedOffscreen = true;
        // a jump right at the change while on screen is a pop
        // an NPC with no sprite yet (not streamed in) shows nothing, so moving it is not a visible pop
        if (jumped && seen && b.spr && b.a > 0.05) { row.visiblePops++; row.pops.push(a.def.id + '@change'); }
        if (a.fading) row.fadingOnScreen++;
      }
      for (let i = 0; i < 400; i++) {
        sys.tickMoves(DT);
        for (const a of sys.actors) {
          const l = last.get(a.def.id);
          const d = Math.hypot(a.x - l.x, a.z - l.z);
          if (d > maxStep) {
            // a jump is allowed only while fully faded out (alpha 0) or fully off screen both before and after
            const seen = sys.isOnScreen(l.x, l.z) || sys.isOnScreen(a.x, a.z);
            const hidden = a.alpha <= 0.05 || !a.sprite;
            if (seen && !hidden) { row.visiblePops++; row.pops.push(a.def.id); }
          }
          if (d > 0.01 && i < 200 && (sys.isOnScreen(l.x, l.z))) row.walkingOnScreen++;
          last.set(a.def.id, { x: a.x, z: a.z });
        }
      }
      row.pops = [...new Set(row.pops)];
      row.walkingOnScreen = row.walkingOnScreen > 0 ? 'some' : 'none';
      out.changes.push(row);
      from = to;
    }
    // forced scenes: an NPC in view with a far post fades; with a near post it walks
    const scene = async (id, setup) => {
      const a = sys.byId(id);
      const r = { id, onScreenAtStart: false, minAlpha: 1, maxJumpWhileShown: 0, endsAtPost: false, mode: '' };
      if (!a) { r.mode = 'missing'; return r; }
      g.setTime('day');
      for (let i = 0; i < 50; i++) sys.tickMoves(DT);
      setup(a);
      // let the game's own frames stream the sprite in (fade needs a sprite to be seen)
      g.loadNpc?.(id);
      for (let i = 0; i < 100 && !a.sprite; i++) await new Promise((res) => setTimeout(res, 100));
      r.hadSprite = !!a.sprite;
      r.onScreenAtStart = !!sys.isOnScreen(a.x, a.z);
      const x0 = a.x, z0 = a.z;
      g.setTime('dawn');
      r.mode = a.fading ? 'fade' : Math.hypot(a.x - x0, a.z - z0) > 0.6 ? 'snap' : 'walk';
      let lx = a.x, lz = a.z;
      for (let i = 0; i < 600; i++) {
        sys.tickMoves(DT);
        r.minAlpha = Math.min(r.minAlpha, a.alpha);
        const d = Math.hypot(a.x - lx, a.z - lz);
        if (a.alpha > 0.05 && d > r.maxJumpWhileShown) r.maxJumpWhileShown = d;
        lx = a.x; lz = a.z;
      }
      const post = a.waypoints[0];
      r.endsAtPost = !!post && Math.hypot(a.x - post.x, a.z - post.z) < 3.5;
      r.minAlpha = round(r.minAlpha);
      r.maxJumpWhileShown = round(r.maxJumpWhileShown);
      return r;
    };
    // geologist: day post lovers_cave, dawn post tank_rock (far across the island)
    out.farScene = await scene('geologist', () => sys.place('geologist', p.x + 2, p.z + 2));
    // elder_yayo: dawn post is his village spot; stand 8 m away in view
    out.nearScene = await scene('elder_yayo', () => sys.place('elder_yayo', p.x + 3, p.z + 3));
    out.totalVisiblePops =out.changes.reduce((s, r) => s + r.visiblePops, 0);
    out.camDist = round(g.cam?.().dist ?? 0);
    return out;
  });
});
