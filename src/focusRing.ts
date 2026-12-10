/**
 * A card with keyboard focus inside gets `has-focus-ring`, and styles.css lifts it. A class in place of
 * `.jotdrop-card:has(:focus-visible)`, because the Obsidian review counts :has as slow. Returns a function that stops.
 */
export function watchFocusRing(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  let marked: Element | null = null;
  const mark = () => {
    const active = doc.activeElement;
    const card = active?.matches(":focus-visible") ? active.parentElement?.closest(".jotdrop-card") ?? null : null;
    if (card === marked) return;
    marked?.classList.remove("has-focus-ring");
    card?.classList.add("has-focus-ring");
    marked = card;
  };
  const later = () => queueMicrotask(mark);
  const types = ["focusin", "focusout", "keydown"] as const;
  for (const type of types) root.addEventListener(type, later, true);
  return () => {
    for (const type of types) root.removeEventListener(type, later, true);
    marked?.classList.remove("has-focus-ring");
  };
}
