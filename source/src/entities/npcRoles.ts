import type { NpcDef } from '../content/types';

/**
 * S2 NPC behaviour classes. Kept apart from npcs.ts so checks and the guide code can ask "what kind of NPC is this"
 * without touching the actor class.
 */

/** 4.1 desk / post staff: counters (harbour, car rental, clinic, school, shop, dive shop). They stand at their post. */
const STAFF_IDS = new Set([
  'clinic_nurse',
  'clinic_doctor',
  'harbor_staff',
  'teacher_yayo',
  'rental_owner',
  'shop_yayo',
  'dive_coach',
]);

export function isStaff(def: NpcDef): boolean {
  return STAFF_IDS.has(def.id);
}

/** 4.2 elders and craftspeople (the weaver is an elder_f): they keep within ELDER_LEASH of their work point */
export function isElderOrCraft(def: NpcDef): boolean {
  return def.role === 'elder_m' || def.role === 'elder_f';
}
export const ELDER_LEASH = 3;

/** 4.3 the geologist and the cultural worker move with the period (one post per period) and stop when tracked */
const PERIOD_MOVERS = new Set(['geologist', 'culture_worker']);
export function isPeriodMover(def: NpcDef): boolean {
  return PERIOD_MOVERS.has(def.id);
}

/** 4.5 passers-by stay out of this radius around key NPCs */
export const KEY_NPC_EXCLUSION = 4;
export function isPasserby(def: NpcDef): boolean {
  return def.role === 'passerby';
}
/** key NPC: anyone with a name and a job (elders, quest villagers, service staff, outsiders); not ambient crowd or passers-by */
export function isKeyNpc(def: NpcDef): boolean {
  return !!def.role && def.role !== 'passerby' && def.role !== 'ambient';
}

/** max distance (m) from the work point, or Infinity when the NPC roams freely */
export function leashOf(def: NpcDef): number {
  if (isStaff(def) || isPeriodMover(def)) return 0;
  if (isElderOrCraft(def)) return ELDER_LEASH;
  return Infinity;
}
