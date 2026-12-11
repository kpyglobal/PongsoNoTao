/**
 * Shared "close this panel" pieces (one look, one back-gesture rule) for the notebook, the travel map, the help sheet and the story paper.
 * - `closeButton()` builds the ✕ + 回到遊戲 button (≥44×44 px, paper/ink style; `iconOnly` hides the words).
 * - `BackGuard` is now a no-op: UI state is decoupled from browser history (see the class comment).
 */
export function closeButton(id: string, opts: { cls?: string; label?: string; iconOnly?: boolean } = {}): string {
  const label = opts.label ?? '回到遊戲';
  const cls = ['panel-close', opts.iconOnly ? 'panel-close--icon' : '', opts.cls ?? ''].filter(Boolean).join(' ');
  return `<button type="button" class="${cls}" id="${id}" aria-label="${label}" title="${label}"><span class="pc-x" aria-hidden="true">✕</span><span class="pc-txt">${label}</span></button>`;
}

export class BackGuard {
  /**
   * r6-swipe: game UI state is deliberately NOT tied to browser history any more. The old version pushed a history entry
   * when an overlay opened and called history.back() when it closed. On iOS Safari that made the edge back / forward
   * swipe interact with the game (stale entries, swallowed popstates, the page navigating). Panels now close only by
   * their buttons, the backdrop and Esc; no history API is used, so no back / forward navigation can open or close anything.
   * The class and its calls stay (no-ops) so callers need no change.
   */
  constructor(_closeTop?: () => boolean) { /* no history listener on purpose */ }
  opened(): void { /* no-op */ }
  closed(): void { /* no-op */ }
}

/**
 * A tap on the dim area outside a panel closes it. Both the press and the release must land outside, so dragging
 * from inside the book out past its edge (a scroll that ends on the backdrop) does not close it.
 * `outside(target)` says whether a node counts as "outside"; default = the backdrop element itself.
 */
export function onBackdropTap(root: HTMLElement | Document, outside: (t: EventTarget | null) => boolean, close: () => void): void {
  let downOutside = false;
  root.addEventListener('pointerdown', (e) => { downOutside = outside((e as PointerEvent).target); }, true);
  root.addEventListener('click', (e) => {
    const was = downOutside;
    downOutside = false;
    if (was && outside(e.target)) close();
  });
}
