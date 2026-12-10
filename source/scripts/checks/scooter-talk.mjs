// r6-toast B: Interact works from the scooter. Mount, stand next to an NPC, press interact -> the player is on foot and
// the dialog is open in the same action. Nothing in reach: the scooter stays. The tap-to-walk / talkTo path dismounts too.
import { withGame } from './_lib.mjs';

await withGame('scooter-talk', 8961, async (_page, ev) => {
  const out = await ev(() => {
    const g = window.__TAO_RPG__;
    g.pauseSim?.(true);
    g.closeAll();
    g.questEngine.flags.add('has_scooter');
    const res = { npc: null, none: null, talkTo: null };
    const npc = g.npcSys.actors.find((a) => a.def.role !== 'passerby' && a.def.id);
    g.teleport(npc.x + 1.1, npc.z + 0.6);
    g.v016.sync();
    g.setScooter(true);
    res.npc = { ridingBefore: g.playerPos().scooter };
    g.interactNearest();
    const p = g.playerPos();
    res.npc.ridingAfter = p.scooter;
    res.npc.mode = g.mode();
    res.npc.finite = Number.isFinite(p.x) && Number.isFinite(p.z);
    g.closeAll();
    // nothing in reach: the scooter stays
    g.teleport(-9999, -9999);
    g.setScooter(true);
    g.interactNearest();
    res.none = { riding: g.playerPos().scooter };
    g.setScooter(false);
    // tap-to-walk arrival / debug talkTo also dismounts
    g.teleport(npc.x + 1.1, npc.z + 0.6);
    g.setScooter(true);
    g.talkTo(npc.def.id);
    res.talkTo = { riding: g.playerPos().scooter, mode: g.mode() };
    g.closeAll();
    return res;
  });
  const bad = [];
  if (!out.npc.ridingBefore) bad.push('not riding before');
  if (out.npc.ridingAfter) bad.push('still riding after interact');
  if (out.npc.mode !== 'dialogue') bad.push(`mode ${out.npc.mode} (want dialogue)`);
  if (!out.npc.finite) bad.push('position invalid');
  if (!out.none.riding) bad.push('dismounted with nothing to interact with');
  if (out.talkTo.riding || out.talkTo.mode !== 'dialogue') bad.push('talkTo kept the scooter');
  if (bad.length) { console.error('FAIL scooter-talk:', bad.join('; ')); process.exitCode = 1; }
  return out;
});
