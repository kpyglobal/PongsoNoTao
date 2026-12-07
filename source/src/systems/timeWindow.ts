/**
 * Time / season / tide windows shared by quests, gather nodes and photo spots.
 * Content season tags: `spring` = 招魚祭 + 飛魚季 (meyvanwa, rayon); `summer` = 夏季 + 終食祭 (teyteyka, manoyotoyon);
 * `winter` = 冬季 / 東北季風 (off, tao amian).
 */
import type { Period, Season } from '../core/timeSeason';
import type { SeasonTag, Windowed } from '../content/types';

export interface Clock {
  season: Season;
  period: Period;
}

/** seasons in which flying fish are fished */
export const FISHING_SEASONS: Season[] = ['meyvanwa', 'rayon'];

/** content season tag of a game season */
export function seasonTag(s: Season): SeasonTag {
  return s === 'off' ? 'winter' : s === 'meyvanwa' || s === 'rayon' ? 'spring' : 'summer';
}

/** Placeholder tide (the real tide clock comes later): low tide at dawn and dusk. */
export function tideAt(period: Period): 'low' | 'high' {
  return period === 'dawn' || period === 'dusk' ? 'low' : 'high';
}

export function periodZh(p: string): string {
  return p === 'dawn' ? '清晨' : p === 'day' ? '白天' : p === 'dusk' ? '黃昏' : p === 'night' ? '夜晚' : p;
}

/** is the window open now? `why` = zh-TW reason when not */
export function windowOk(w: Windowed | undefined, c: Clock): { ok: boolean; why: string } {
  if (!w) return { ok: true, why: '' };
  if (w.seasons?.length && !w.seasons.includes(seasonTag(c.season))) {
    const t = w.seasons;
    const why = t.length > 1 ? (t.includes('spring') && t.includes('summer') ? '要等飛魚季或夏天' : '要等換個季節')
      : t[0] === 'spring' ? '要等飛魚季（春天）' : t[0] === 'summer' ? '要等夏天（飛魚季後）' : '要等東北季風的冬天';
    return { ok: false, why };
  }
  if (w.periods?.length) {
    if (!w.periods.includes(c.period)) return { ok: false, why: `時段要在${w.periods.map(periodZh).join('、')}` };
  } else if (w.time === 'day' && c.period === 'night') return { ok: false, why: '要等白天' };
  else if (w.time === 'night' && c.period !== 'night') return { ok: false, why: '要等晚上' };
  if (w.tide && tideAt(c.period) !== w.tide) return { ok: false, why: w.tide === 'low' ? '要等退潮（清晨或黃昏）' : '要等漲潮' };
  return { ok: true, why: '' };
}

/** a clock that satisfies the window (debug `fitWhen`), or null when none does */
export function fitClock(w: Windowed, cur: Clock): Clock | null {
  const seasons: Season[] = ['rayon', 'off', 'meyvanwa', 'teyteyka', 'manoyotoyon'];
  const periods: Period[] = ['day', 'dawn', 'dusk', 'night'];
  const ss = [cur.season, ...seasons.filter((s) => s !== cur.season)];
  const ps = [cur.period, ...periods.filter((p) => p !== cur.period)];
  for (const season of ss) for (const period of ps) if (windowOk(w, { season, period }).ok) return { season, period };
  return null;
}
