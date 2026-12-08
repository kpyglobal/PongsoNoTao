/**
 * playfix r3 N1 (node only): reviewer caveats ("還要請族人確認", "名稱待確認", "待校訂", "still needs checking with the
 * community" …) are not player text. Fails when (1) any player-visible string of content/ still carries one (raw data, zh and
 * en), (2) the built content after the render guard carries one, (3) the guard itself does not strip the sample phrases,
 * (4) a UI source file hard-codes one, (5) a talk step ended up without any line.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readContentRaw, loadContentNode } from '../dev/content-node';
import { hasReviewNote, stripReviewNotes } from '../../src/content/reviewNotes';
import { plainQuestText } from '../../src/quests/plain';

const DEV = new Set(['review', 'reviewNote', 'notes', 'note', 'reviewEn']);
// the quest planning table (who / coop / season / pre / unlock / kind) is a design sheet, never shown (coop only for n>=2, through plainQuestText)
const TABLE = new Set(['who', 'whoEn', 'coop', 'coopEn', 'season', 'seasonEn', 'pre', 'preEn', 'unlock', 'unlockEn', 'kind', 'kindEn']);
const fails: string[] = [];
const hits = (root: unknown, label: string): void => {
  const walk = (v: unknown, p: string, inTable: boolean): void => {
    if (typeof v === 'string') {
      if (!inTable && hasReviewNote(v)) fails.push(`${label} ${p}: ${v.slice(0, 80)}`);
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${p}[${i}]`, inTable));
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (DEV.has(k)) continue;
        walk(x, `${p}.${k}`, inTable || (p.endsWith('.text') && TABLE.has(k)) || (p.endsWith('.text') && false));
      }
    }
  };
  walk(root, '', false);
};

const raw = readContentRaw('content');
for (const [file, v] of Object.entries(raw)) hits(v, `raw ${file}`);
hits(loadContentNode('content'), 'built');

// playfix r3 N10: the game does not talk about itself (simplified / prototype / teaching toy / 'the game only shows …').
// The 文化聲明 at the start (who: 文化聲明) and the start-screen footer are the real disclaimers and stay.
const META_ZH = /簡化|遊戲(?:裡|中)?(?:只|不|先)|只呈現|體驗點|教學用|教學田|目前先|現在先|教學草稿|教學原型|遊戲世界|本遊戲|在遊戲中|遊戲一律/;
const META_EN = /\b(?:the|this) game (?:only|doesn't|won't|shows|uses|always)|in the game|simplif|teaching (?:field|draft|prototype)|practice spot|prototype/i;
const metaHits = (v: unknown, label: string, p = '', key = ''): void => {
  if (typeof v === 'string') {
    if (DEV.has(key) || key === 'tao') return;
    if (META_ZH.test(v) || META_EN.test(v)) fails.push(`meta ${label} ${p}: ${v.slice(0, 80)}`);
    return;
  }
  if (Array.isArray(v)) return v.forEach((x, i) => metaHits(x, label, `${p}[${i}]`, key));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.who === '文化聲明') return;
    for (const [k, x] of Object.entries(o)) if (!DEV.has(k)) metaHits(x, label, `${p}.${k}`, k);
  }
};
for (const [file, v] of Object.entries(raw)) {
  const o = v as { text?: unknown };
  // the planning table of a quest (text: { who, coop, season … }) is a design sheet, never shown
  metaHits(v, file);
  void o;
}

// the guard strips what leaks
const samples: [string, string][] = [
  ['這道菜各家不同，細節還要請族人確認。', '這道菜各家不同。'],
  ['芋頭田（待校訂）', '芋頭田'],
  ['飛魚收藏（名稱待確認）', '飛魚收藏'],
  ['The details still need checking with the community.', ''],
  ['Taro field (name to be confirmed)', 'Taro field'],
];
for (const [i, o] of samples) if (stripReviewNotes(i) !== o) fails.push(`guard: "${i}" → "${stripReviewNotes(i)}" (want "${o}")`);
if (plainQuestText('飛魚收藏（名稱待確認）') !== '飛魚收藏') fails.push('plainQuestText does not strip');

// no talk step may be left without lines
const db = loadContentNode('content');
for (const q of db.quests) for (const st of q.steps ?? []) {
  if (st.kind === 'talk' && !st.lines?.length && !(st as { tasks?: unknown }).tasks) fails.push(`talk step without lines: ${q.id} step ${(q.steps ?? []).indexOf(st)}`);
}

// r6-p0 F2: what the journal / tracker / card really show of a quest (game.ts questCards: plainQuestText of name, coop (n >= 2
// only), objective = step text, hint) never carries a review placeholder. The design sheet (text.who / pre / season / unlock /
// kind) is not displayed; the check also fails if a src file starts to show one of those fields.
const PLACEHOLDER = /待確認|待族人|尚待確認|to be confirmed|TBC/i;
for (const q of db.quests) {
  const shown: [string, string][] = [['name', q.name.zh], ['name.en', q.name.en], ['hint', q.hint?.zh ?? ''], ['hint.en', (q.hint as { en?: string } | undefined)?.en ?? '']];
  if (q.n >= 2) shown.push(['coop', q.text?.coop ?? ''], ['coopEn', (q.text as { coopEn?: string } | undefined)?.coopEn ?? '']);
  for (const st of [...q.steps, ...(q.twoHomes?.steps ?? [])]) shown.push(['step.text', st.text], ['step.textEn', (st as { textEn?: string }).textEn ?? '']);
  for (const [k, v] of shown) if (PLACEHOLDER.test(plainQuestText(v))) fails.push(`shown quest text ${q.id}.${k}: ${v.slice(0, 80)}`);
}

// UI source: no hard-coded caveat (the start-screen culture disclaimer and the guard's own patterns are the allowed ones)
const ALLOW = [/cover-foot/, /族語拼寫採教育部原住民族語言書寫系統/, /ZH_NOTE|EN_NOTE|DISCLAIMER_ZH|DISCLAIMER_EN/];
const walkSrc = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkSrc(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []));
for (const f of walkSrc('src')) {
  if (!/systems\/homes\.ts$/.test(f)) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((ln, i) => {
      if (/\.text\.(season|who|pre|unlock|kind)\b/.test(ln) && !/^\s*(?:\/\/|\*)/.test(ln)) fails.push(`src shows a design-sheet field ${f}:${i + 1}: ${ln.trim().slice(0, 80)}`);
    });
  }
  if (/content\/reviewNotes\.ts$|ui\/notebookV2\.ts$/.test(f)) continue; // the guard patterns themselves
  fs.readFileSync(f, 'utf8').split('\n').forEach((ln, i) => {
    if (hasReviewNote(ln) && !ALLOW.some((a) => a.test(ln))) fails.push(`src ${f}:${i + 1}: ${ln.trim().slice(0, 80)}`);
    if (/^\s*(?:\/\/|\*|\/\*)/.test(ln) || !/['"`]/.test(ln)) return; // comments and code without strings
    if (META_ZH.test(ln) && !ALLOW.some((a) => a.test(ln)) && !/教學草稿/.test(ln)) fails.push(`src meta ${f}:${i + 1}: ${ln.trim().slice(0, 80)}`);
  });
}

if (fails.length) {
  console.log(`FAIL no-review-notes (${fails.length})`);
  for (const f of fails.slice(0, 60)) console.log('  ' + f);
  process.exit(1);
}
console.log('OK no-review-notes: no caveat in any player-visible string (zh + en), guard strips the samples');
