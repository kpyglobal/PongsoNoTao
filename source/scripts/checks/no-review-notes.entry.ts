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

// UI source: no hard-coded caveat (the start-screen culture disclaimer and the guard's own patterns are the allowed ones)
const ALLOW = [/cover-foot/, /族語拼寫採教育部原住民族語言書寫系統/, /ZH_NOTE|EN_NOTE|DISCLAIMER_ZH|DISCLAIMER_EN/];
const walkSrc = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkSrc(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []));
for (const f of walkSrc('src')) {
  if (/content\/reviewNotes\.ts$|ui\/notebookV2\.ts$/.test(f)) continue; // the guard patterns themselves
  fs.readFileSync(f, 'utf8').split('\n').forEach((ln, i) => {
    if (hasReviewNote(ln) && !ALLOW.some((a) => a.test(ln))) fails.push(`src ${f}:${i + 1}: ${ln.trim().slice(0, 80)}`);
  });
}

if (fails.length) {
  console.log(`FAIL no-review-notes (${fails.length})`);
  for (const f of fails.slice(0, 60)) console.log('  ' + f);
  process.exit(1);
}
console.log('OK no-review-notes: no caveat in any player-visible string (zh + en), guard strips the samples');
