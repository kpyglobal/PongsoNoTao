/**
 * r6-p0 C4: the season / time badges the player sees (journal list, quest card) are generated from a quest's own
 * `seasons` / `periods` / `time` / `tide`, never from its text. `waitBadge` says what to come back for when the
 * engine would not let the quest run right now.
 */
import type { Windowed } from '../content/types';

const SEASON_ZH: Record<string, string> = { spring: '飛魚季', summer: '夏季', winter: '冬季' };
const PERIOD_ZH: Record<string, string> = { dawn: '清晨', day: '白天', dusk: '黃昏', night: '夜晚' };

/** "飛魚季", "夏季", "飛魚季・夏季" … ('' = every season) */
export function seasonLabel(w: Windowed): string {
  const s = w.seasons ?? [];
  return s.length && s.length < 3 ? s.map((x) => SEASON_ZH[x] ?? x).join('・') : '';
}

/** "夜晚", "黃昏", "退潮" … ('' = any time of day) */
export function timeLabel(w: Windowed): string {
  if (w.periods?.length) return w.periods.map((p) => PERIOD_ZH[p] ?? p).join('・');
  const t = w.time === 'night' ? '夜晚' : w.time === 'day' ? '白天' : '';
  const tide = w.tide === 'low' ? '退潮' : w.tide === 'high' ? '漲潮' : '';
  return [t, tide].filter(Boolean).join('・');
}

/** the static "when can I do this" label, e.g. "冬季・白天" ('' = all year, any time) */
export function whenLabel(w: Windowed): string {
  return [seasonLabel(w), timeLabel(w)].filter(Boolean).join('・');
}

/** badge for a quest that cannot run right now ("夜晚再來", "冬季再來"); '' when it can. `ok` = the engine's window test */
export function waitBadge(w: Windowed, ok: (x: Windowed) => boolean): string {
  if (ok(w)) return '';
  if (w.seasons?.length && !ok({ seasons: w.seasons })) {
    const l = seasonLabel(w);
    return l.includes('・') || !l ? '換季再來' : `${l}再來`;
  }
  if (w.periods?.length && !ok({ periods: w.periods })) return `${w.periods.map((p) => PERIOD_ZH[p] ?? p).join('・')}再來`;
  if (!w.periods?.length && w.time && w.time !== 'any' && !ok({ time: w.time })) return w.time === 'night' ? '夜晚再來' : '白天再來';
  if (w.tide && !ok({ tide: w.tide })) return w.tide === 'low' ? '退潮再來' : '漲潮再來';
  return '時間再來';
}
