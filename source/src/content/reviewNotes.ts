/**
 * Reviewer caveats ("還要請族人確認", "名稱待確認", "待校訂", "still needs checking with the community" …) belong to the
 * content data (`review` arrays, `reviewNote`), never to the screen. content/*.json is kept free of them; this is the
 * guard that runs once when the content is built (loader.ts buildContent) and again on quest text (plain.ts), so new
 * content cannot leak one. Pure string code: also used by scripts (strip + check).
 */
const ZH_NOTE = /還要請族人|請族人(?:確認|提供|告訴我們|改寫|審閱|校對)|待族人|等族人(?:提供|校對|確認)|待校訂|待確認|待部落審閱|族人校對/;
const EN_NOTE =
  /still needs? (?:to be )?(?:checking|checked|confirm\w*|explain\w*|review\w*)|still needs? to come from the community|to be (?:confirmed|checked by|reviewed)|we still need the (?:Tao )?community|needs? to be (?:checked|confirmed) with/i;

export const hasReviewNote = (s: string): boolean => ZH_NOTE.test(s) || EN_NOTE.test(s);

const CJK = /[\u3400-\u9fff]/;
const SEP = /([，；;]|,\s+)/;

/** drop only the note clause(s) of one sentence (no end punctuation); '' when nothing is left */
function stripClauses(body: string): string {
  const parts = body.split(SEP); // clause, sep, clause, …
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (hasReviewNote(parts[i])) continue;
    if (out.length) out.push(parts[i - 1]);
    out.push(parts[i]);
  }
  let r = out.join('').trim();
  if (r && !CJK.test(r)) r = r[0].toUpperCase() + r.slice(1);
  return r;
}

/** （…待確認） / (… to be confirmed): drop the note part of a bracket, keep the rest ("（選用，整段待確認）" → "（選用）") */
function stripBrackets(s: string): string {
  return s.replace(/(\s*)([（(])([^）)]*)([）)])/g, (m, sp: string, o: string, inner: string, c: string) => {
    if (!hasReviewNote(inner)) return m;
    const kept = inner.split(/[，,]\s*/).filter((p) => p.trim() && !hasReviewNote(p));
    return kept.length ? `${sp}${o}${kept.join(CJK.test(inner) ? '，' : ', ')}${c}` : '';
  });
}

/** the text without its reviewer caveats; '' when the whole text was a caveat */
export function stripReviewNotes(text: string): string {
  if (!text || !hasReviewNote(text)) return text;
  const raw = stripBrackets(text).trim();
  if (!hasReviewNote(raw)) return raw;
  const sentences = raw.split(/(?<=[。！？])|(?<=[.!?])\s+/).filter((x) => x.trim());
  const kept: string[] = [];
  for (const sent of sentences) {
    if (!hasReviewNote(sent)) {
      kept.push(sent.trim());
      continue;
    }
    const end = /[。！？.!?]+$/.exec(sent.trim())?.[0] ?? '';
    const body = sent.trim().replace(/[。！？.!?]+$/, '');
    const r = stripClauses(body);
    if (r) kept.push(r + end);
  }
  return kept.join(CJK.test(raw) ? '' : ' ').trim();
}

/** keys whose content is for reviewers, never for players */
const DEV_KEYS = new Set(['review', 'reviewNote', 'notes', 'note', 'reviewEn']);

/**
 * Deep copy of the raw content with every caveat removed from every player-visible string. A dialogue line (an object
 * with `who` and `zh`) whose text was only a caveat is dropped; a step left without lines is the data's business
 * (check:no-review-notes lists them). Strings in DEV_KEYS and the planning table `text` of a quest are left alone.
 */
export function scrubReviewNotes<T>(raw: T): T {
  const walk = (v: unknown, key: string, inLines: boolean): unknown => {
    if (typeof v === 'string') {
      if (DEV_KEYS.has(key) || !hasReviewNote(v)) return v;
      const r = stripReviewNotes(v);
      return r || (inLines ? '' : v);
    }
    if (Array.isArray(v)) {
      if (DEV_KEYS.has(key)) return v;
      const il = key === 'lines' || key === 'body' || key === 'toast' || key === 'toastEn';
      const out: unknown[] = [];
      for (const x of v) {
        const w = walk(x, key, il);
        if (il && w === '') continue; // a plain string that was only a caveat
        if (il && w && typeof w === 'object' && 'who' in (w as object) && (w as { zh?: unknown }).zh === '') continue;
        out.push(w);
      }
      return out;
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o)) out[k] = DEV_KEYS.has(k) ? x : walk(x, k, inLines && (k === 'zh' || k === 'en'));
      return out;
    }
    return v;
  };
  return walk(raw, '', false) as T;
}
