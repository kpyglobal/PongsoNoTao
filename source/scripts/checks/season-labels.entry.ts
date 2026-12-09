/**
 * r6-p0 C4 (node only): the season / time badge of a quest is generated from `seasons` / `periods` / `time` / `tide`.
 * For every playable quest and every engine season × period:
 *  - the "wait" badge is empty exactly when the engine's windowOk allows the quest
 *  - when it is not empty it is one the player can act on: some clock fixes it (and it names season / time accordingly)
 *  - the static label names a season only when `seasons` is set, a time only when `time` / `periods` / `tide` is set
 * Also lists (INFO, not a failure) quests whose design-sheet text.season names a season that `seasons` does not.
 */
import fs from 'node:fs';
import { loadContentNode } from '../dev/content-node';
import { windowOk } from '../../src/systems/timeWindow';
import { whenLabel, waitBadge, seasonLabel, timeLabel } from '../../src/quests/whenLabels';
import type { Windowed } from '../../src/content/types';
import type { Period, Season } from '../../src/core/timeSeason';

const db = loadContentNode('content');
const fails: string[] = [];
const SEASONS: Season[] = ['rayon', 'off', 'meyvanwa', 'teyteyka', 'manoyotoyon'];
const PERIODS: Period[] = ['day', 'dawn', 'dusk', 'night'];
const photoWin = new Map(db.photoSpots.filter((p) => p.quest).map((p) => [p.quest as string, p as Windowed]));

for (const q of db.quests) {
  if (!q.playable) continue;
  const ps = photoWin.get(q.id);
  // the label: season word only if seasons is set, time word only if time / periods / tide is set
  const sl = seasonLabel(q);
  const tl = timeLabel(q);
  if (sl && !(q.seasons?.length)) fails.push(`${q.id}: season label "${sl}" without seasons`);
  if (!sl && q.seasons?.length && q.seasons.length < 3) fails.push(`${q.id}: seasons ${JSON.stringify(q.seasons)} but no season label`);
  if (tl && !(q.periods?.length || (q.time && q.time !== 'any') || q.tide)) fails.push(`${q.id}: time label "${tl}" without time`);
  if (!tl && (q.periods?.length || (q.time && q.time !== 'any') || q.tide)) fails.push(`${q.id}: time/periods/tide set but no time label`);
  // a quest and its photo spot encode the same season (the spot is what the engine checks first)
  if (ps && JSON.stringify(ps.seasons ?? []) !== JSON.stringify(q.seasons ?? [])) fails.push(`${q.id}: quest seasons ${JSON.stringify(q.seasons ?? [])} but photo spot ${JSON.stringify(ps.seasons ?? [])}`);
  // D10 (Larry, 2026-12-08): snorkel / dive U1-U3 run in summer (夏季 + 終食祭), as their text says
  if (['U1', 'U2', 'U3'].includes(q.id) && JSON.stringify(q.seasons) !== '["summer"]') fails.push(`${q.id}: D10 says seasons ["summer"], got ${JSON.stringify(q.seasons)}`);
  if (whenLabel(q) !== [sl, tl].filter(Boolean).join('・')) fails.push(`${q.id}: whenLabel is not season + time`);
  for (const season of SEASONS) for (const period of PERIODS) {
    const clock = { season, period };
    const ok = (w: Windowed): boolean => windowOk(w, clock).ok;
    const engine = ok(q) && (!ps || ok(ps));
    const badge = waitBadge(q, ok) || (ps ? waitBadge(ps, ok) : '');
    if (engine !== (badge === '')) fails.push(`${q.id} @ ${season}/${period}: engine ${engine ? 'allows' : 'blocks'} but badge is "${badge}"`);
    if (badge) {
      const fixable = SEASONS.some((s) => PERIODS.some((p) => windowOk(q, { season: s, period: p }).ok && (!ps || windowOk(ps, { season: s, period: p }).ok)));
      if (!fixable) fails.push(`${q.id}: badge "${badge}" but no clock ever allows it`);
      if (/夜晚|白天|清晨|黃昏/.test(badge) && !(q.periods?.length || q.time || ps?.time || ps?.periods?.length)) fails.push(`${q.id}: time badge "${badge}" without time/periods`);
      if (/飛魚季|夏季|冬季|換季/.test(badge) && !(q.seasons?.length || ps?.seasons?.length)) fails.push(`${q.id}: season badge "${badge}" without seasons`);
    }
  }
}

// text-vs-data mismatches of the design sheet (info for the content owner)
const WORD: [RegExp, string][] = [[/飛魚季|飛魚期|招魚祭/, 'spring'], [/夏|終食祭|陸蟹季/, 'summer'], [/冬|東北季風/, 'winter']];
const info: string[] = [];
for (const q of db.quests) {
  const t = q.text?.season ?? '';
  const named = WORD.filter(([re]) => re.test(t)).map(([, s]) => s);
  const set = q.seasons ?? [];
  if (named.length && !set.length) info.push(`${q.id}: text.season "${t}" but seasons [] (all year)`);
  else if (named.length && !named.some((s) => set.includes(s as never))) info.push(`${q.id}: text.season "${t}" vs seasons ${JSON.stringify(set)}`);
}

// UI wiring: the journal list reads the generated badge, no text-derived season badge
const side = fs.readFileSync('src/ui/sidePicker.ts', 'utf8');
if (!/q\.wait/.test(side) || !/dim:/.test(side)) fails.push('sidePicker.ts does not show q.wait / grey the cell');
const game = fs.readFileSync('src/core/game.ts', 'utf8');
if (!/whenLabel\(q\)/.test(game) || !/waitBadge\(q,/.test(game)) fails.push('game.ts questCards does not generate when/wait from the quest window');

if (info.length) console.log(`INFO season text vs data (${info.length}):\n  ${info.join('\n  ')}`);
if (fails.length) {
  console.log(`FAIL season-labels (${fails.length})`);
  for (const f of fails.slice(0, 60)) console.log('  ' + f);
  process.exit(1);
}
console.log('OK season-labels: badges follow seasons/time/periods/tide and match the engine window for every season × period');
