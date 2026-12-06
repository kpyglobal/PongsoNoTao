// S2 regression: NPC behaviour classes (4.1 staff stay put, 4.2 elders within 3 u of the work point,
// 4.5 passers-by keep out of 4 u around key NPCs). Simulates 150 s per world period and records the worst values.
// Expected: staffMaxRoam ~0, elderMaxRoam <= 3, passerbyMinKeyDist >= 4 (after settling).
import { withGame } from './_lib.mjs';

await withGame('npc-roles', 8885, async (_page, ev) => {
  return ev(() => {
    const g = window.__TAO_RPG__;
    const round = (n) => Math.round(n * 100) / 100;
    const sys = g.npcSys;
    const STAFF = ['clinic_nurse', 'clinic_doctor', 'harbor_staff', 'teacher_yayo', 'rental_owner', 'shop_yayo', 'dive_coach'];
    const isElder = (a) => a.def.role === 'elder_m' || a.def.role === 'elder_f';
    const isKey = (a) => a.def.role && a.def.role !== 'passerby' && a.def.role !== 'ambient';
    const out = { periods: {} };
    // nothing is "on screen" here: period changes snap, so every period starts at the post
    sys.isOnScreen = () => false;
    for (const period of ['day', 'dusk', 'night', 'dawn']) {
      g.setTime(period);
      sys.tickMoves(0.1); // let the snap settle
      let staffMax = 0;
      let elderMax = 0;
      let passMin = 99;
      let worst = '';
      let samples = 0;
      let inside = 0;
      const staffWorst = {};
      const elderWorst = {};
      for (let i = 0; i < 1500; i++) {
        sys.tickMoves(0.1);
        for (const a of sys.actors) {
          if (i < 300) continue; // 30 s to settle (walk to the post)
          if (STAFF.includes(a.def.id)) {
            const d = Math.hypot(a.x - a.homeX, a.z - a.homeZ);
            if (d > staffMax) staffMax = d;
            staffWorst[a.def.id] = Math.max(staffWorst[a.def.id] ?? 0, d);
          } else if (isElder(a)) {
            const d = Math.hypot(a.x - a.homeX, a.z - a.homeZ);
            if (d > elderMax) elderMax = d;
            elderWorst[a.def.id] = Math.max(elderWorst[a.def.id] ?? 0, d);
          } else if (a.def.role === 'passerby' && i > 200) {
            let near = 99;
            for (const k of sys.actors) {
              if (!isKey(k)) continue;
              const d = Math.hypot(a.x - k.x, a.z - k.z);
              if (d < near) near = d;
              if (d < passMin) { passMin = d; worst = `${a.def.id}|${k.def.id}|t${i}|${a.x.toFixed(1)},${a.z.toFixed(1)}|${k.x.toFixed(1)},${k.z.toFixed(1)}`; }
            }
            samples++;
            if (near < 4) inside++;
          }
        }
      }
      out.periods[period] = {
        staffMaxRoam: round(staffMax),
        elderMaxRoam: round(elderMax),
        passerbyMinKeyDist: round(passMin),
        passerbyWorstPair: worst,
        // share of passer-by samples inside 4 u of a key NPC (a key walking up gives a brief overlap; expected ~0)
        passerbyInsideShare: Math.round((inside / Math.max(1, samples)) * 1000) / 1000,
        staffWorst: Object.fromEntries(Object.entries(staffWorst).map(([k, v]) => [k, round(v)])),
        elderWorst: Object.fromEntries(Object.entries(elderWorst).map(([k, v]) => [k, round(v)])),
      };
    }
    // 4.3: geologist / culture worker hold one post per period and stop while tracked
    const posts = {};
    for (const period of ['dawn', 'day', 'dusk', 'night']) {
      g.setTime(period);
      for (const id of ['geologist', 'culture_worker']) {
        const a = sys.byId(id);
        (posts[id] ??= {})[period] = { stops: a.waypoints.length, x: round(a.x), z: round(a.z) };
      }
    }
    out.posts = posts;
    const hold = {};
    for (const id of ['geologist', 'culture_worker']) {
      const a = sys.byId(id);
      g.setTime('day');
      sys.tickMoves(0.1);
      a.setRoute([{ x: a.x + 6, z: a.z }, { x: a.x, z: a.z + 6 }, { x: a.x - 6, z: a.z }, { x: a.x, z: a.z - 6 }]);
      a.wait = 0;
      sys.setTracked([id]);
      const x0 = a.x, z0 = a.z;
      for (let i = 0; i < 400; i++) sys.tickMoves(0.1);
      const heldMoved = Math.hypot(a.x - x0, a.z - z0);
      sys.setTracked([]);
      let far = 0;
      for (let i = 0; i < 400; i++) {
        sys.tickMoves(0.1);
        far = Math.max(far, Math.hypot(a.x - x0, a.z - z0));
      }
      hold[id] = { movedWhileTracked: round(heldMoved), movedAfterUntracked: far > 1 };
    }
    out.hold = hold;
    return out;
  });
});
