/**
 * Player words only: quest codes (K1–K6, C1, G3 …) are names for the people who write the quests and must never reach
 * the screen. Content is kept free of them (validate-content.mjs fails on a bare code); this is the render-time guard
 * for anything that slips through: a bracket that holds nothing but codes, "（K1–K6）" / "(C1)", is dropped.
 */
import { stripReviewNotes } from '../content/reviewNotes';

const CODE = '[A-Z]{1,3}-?\\d{1,2}';
const CODE_BRACKET = new RegExp(`\\s*[（(]\\s*${CODE}(?:\\s*[–\\-—~～、,，/及和與]\\s*${CODE})*\\s*[）)]`, 'g');

export function plainQuestText(s: string): string {
  return stripReviewNotes(s.replace(CODE_BRACKET, ''));
}
