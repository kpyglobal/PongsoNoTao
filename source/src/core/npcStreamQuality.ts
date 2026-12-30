/** HD-2D NPC texture budgets. All tiers use the same art. */
export type NpcStreamTier = 'high' | 'standard' | 'smooth';

export interface NpcStreamBudget {
  maxAtlases: number;
  maxBytes: number;
  hysteresis: number;
}

const MIB = 1024 * 1024;
export const NPC_STREAM_BUDGET: Record<NpcStreamTier, NpcStreamBudget> = {
  high:     { maxAtlases: 10, maxBytes: 12 * MIB, hysteresis: 12 },
  standard: { maxAtlases: 8, maxBytes: 10 * MIB, hysteresis: 12 },
  smooth:   { maxAtlases: 6, maxBytes: 7 * MIB,  hysteresis: 12 },
};

export function parseNpcStreamTier(raw: unknown): NpcStreamTier | null {
  if (raw === 'high') return 'high';
  if (raw === 'standard' || raw === 'med' || raw === 'mobile') return 'standard';
  if (raw === 'smooth' || raw === 'low') return 'smooth';
  return null;
}

export function defaultNpcStreamTier(): NpcStreamTier {
  if (typeof location === 'undefined') return 'high';
  const q = parseNpcStreamTier(new URLSearchParams(location.search).get('quality'));
  if (q) return q;
  try {
    return parseNpcStreamTier(localStorage.getItem('tao-quality-pref')) ?? 'high';
  } catch {
    return 'high';
  }
}
