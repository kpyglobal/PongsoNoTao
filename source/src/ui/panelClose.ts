/**
 * Shared "close this panel" pieces (one look, one back-gesture rule) for the notebook, the travel map, the help sheet and the story paper.
 * - `closeButton()` builds the ✕ + 回到遊戲 button (≥44×44 px, paper/ink style; `iconOnly` hides the words).
 * - `BackGuard` ties the browser / iOS back gesture to the topmost overlay: one history entry is pushed when an overlay opens
 *   and removed again (history.back) when the overlay is closed any other way, so nothing piles up and the page never navigates away.
 */
export function closeButton(id: string, opts: { cls?: string; label?: string; iconOnly?: boolean } = {}): string {
  const label = opts.label ?? '回到遊戲';
  const cls = ['panel-close', opts.iconOnly ? 'panel-close--icon' : '', opts.cls ?? ''].filter(Boolean).join(' ');
  return `<button type="button" class="${cls}" id="${id}" aria-label="${label}" title="${label}"><span class="pc-x" aria-hidden="true">✕</span><span class="pc-txt">${label}</span></button>`;
}

export class BackGuard {
  private pushed = false;
  private swallow = 0;
  /** close the topmost layer; return true when something is still open afterwards (so the entry must stay) */
  constructor(private readonly closeTop: () => boolean) {
    window.addEventListener('popstate', () => this.onPop());
  }

  /** an overlay just opened */
  opened(): void {
    if (this.pushed) return;
    try {
      history.pushState({ taoOverlay: 1 }, '');
      this.pushed = true;
    } catch { /* sandboxed / file: no history API: Esc and buttons still work */ }
  }

  /** the last overlay just closed by a button / Esc / backdrop: drop our history entry without navigating anywhere */
  closed(): void {
    if (!this.pushed) return;
    this.pushed = false;
    if (history.state && (history.state as { taoOverlay?: number }).taoOverlay) {
      this.swallow++;
      try { history.back(); } catch { this.swallow--; }
    }
  }

  private onPop(): void {
    if (this.swallow > 0) {
      this.swallow--;
      return;
    }
    if (!this.pushed) return; // not our entry: leave the browser alone
    this.pushed = false; // the gesture already consumed the entry
    if (this.closeTop()) this.opened(); // closed only the top layer (e.g. story paper): keep one entry for the layer below
  }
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
