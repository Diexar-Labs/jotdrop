const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_THRESHOLD_PX = 10;
// A press on one of these does its own job, so holding it never selects the card.
const CONTROLS = "button, a, input, textarea, select, audio, .jotdrop-checklist-toggle";

// The clock of the press going on now, on whichever card: picking that card up for a drag stops it (#177).
let running: (() => void) | null = null;

/** A card was picked up for a drag: the press is a drag now, not a long press. */
export function cancelLongPress(): void {
  running?.();
}

/**
 * Long-press detection via pointer events (works for mouse and touch).
 * Timer starts on pointerdown, cancels on movement > threshold or pointerup.
 * On fire: `fire` runs (the view enters selection mode, or toggles if already active). The subsequent
 * click event is consumed in the capture phase so normal click handlers do not also fire.
 * `dragOwns`: the card can be dragged now (manual order, #177). Like Android, a finger or pen that holds still on it
 * picks it up, and the drag code selects it when that finger lets go without moving; a mouse still selects it here.
 */
export function attachLongPress(cardEl: HTMLElement, fire: () => void, dragOwns?: () => boolean): void {
  let timer: number | null = null;
  let startX = 0;
  let startY = 0;
  let fired = false;

  const cancel = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (running === cancel) running = null;
  };

  cardEl.addEventListener("pointerdown", (e: PointerEvent) => {
    // Primary button / touch / pen only — leave right-click alone.
    if (e.button !== 0 && e.pointerType === "mouse") return;
    startX = e.clientX;
    startY = e.clientY;
    fired = false;
    cancel();
    if ((e.target as HTMLElement | null)?.closest(CONTROLS)) return;
    if (e.pointerType !== "mouse" && dragOwns?.()) return;
    running = cancel;
    timer = window.setTimeout(() => {
      if (running === cancel) running = null;
      timer = null;
      // The board was drawn again during the press: this card left the page, and the release went to its successor.
      if (!cardEl.isConnected) return;
      fired = true;
      fire();
    }, LONG_PRESS_MS);
  });

  cardEl.addEventListener("pointermove", (e: PointerEvent) => {
    if (timer === null) return;
    if (
      Math.abs(e.clientX - startX) > LONG_PRESS_MOVE_THRESHOLD_PX ||
      Math.abs(e.clientY - startY) > LONG_PRESS_MOVE_THRESHOLD_PX
    ) {
      cancel();
    }
  });
  cardEl.addEventListener("pointerup", cancel);
  cardEl.addEventListener("pointercancel", cancel);
  cardEl.addEventListener("pointerleave", cancel);

  cardEl.addEventListener(
    "click",
    (e) => {
      if (fired) {
        // Long-press already acted; consume the subsequent click.
        fired = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
}
