import type { Modal } from "obsidian";

/** Fit mobile note dialogs to the space above the keyboard, not the layout viewport. */
export function keepModalAboveKeyboard(modal: Modal, afterUpdate?: () => void): () => void {
  const el = modal.modalEl;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  if (!win || !doc.body.classList.contains("is-mobile")) return () => {};
  const viewport = win.visualViewport;
  let frame = 0;
  // Whether a keyboard took room at the last look: more than a bar of suggestions does.
  let keyboardUp = false;
  const update = () => {
    frame = 0;
    const top = viewport?.offsetTop ?? 0;
    const style = win.getComputedStyle(doc.body);
    // Obsidian Android can overlay the IME without resizing visualViewport.
    const keyboard = parseFloat(style.getPropertyValue("--keyboard-height")) || 0;
    // With no keyboard, the strip of the system itself is what the dialog stays above (Android's navigation buttons).
    // Obsidian Android gives the keyboard's height here too while the keyboard is up, so the larger of the two counts.
    const inset = parseFloat(style.getPropertyValue("--safe-area-inset-bottom")) || 0;
    const height = Math.max(0, Math.min(viewport?.height ?? win.innerHeight, win.innerHeight - Math.max(keyboard, inset) - top));
    el.style.setProperty("--jotdrop-viewport-height", `${height}px`);
    el.style.setProperty("--jotdrop-viewport-top", `${top}px`);
    const active = doc.activeElement;
    const inside = active !== null && el.contains(active);
    const up = win.innerHeight - top - height > 100;
    if (keyboardUp && !up && inside && active.matches(".jd-editor-host")) {
      // The keyboard went away while the note editor has the focus (the back key on Android). The editor lets go of the
      // focus: with it, the next tick of a box moves its caret and Android brings the keyboard back.
      const inner = active.shadowRoot?.activeElement;
      if (inner?.instanceOf(HTMLElement)) inner.blur();
    } else if (inside && active.matches("input, textarea, .jd-editor-host")) {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    keyboardUp = up;
    afterUpdate?.();
  };
  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(update);
  };
  el.classList.add("jotdrop-keyboard-modal");
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  win.addEventListener("resize", schedule);
  el.addEventListener("focusin", schedule);
  el.addEventListener("input", schedule);
  const insets = new win.MutationObserver(schedule);
  insets.observe(doc.body, { attributes: true, attributeFilter: ["style"] });
  insets.observe(doc.documentElement, { attributes: true, attributeFilter: ["style"] });
  schedule();
  return () => {
    win.cancelAnimationFrame(frame);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    win.removeEventListener("resize", schedule);
    el.removeEventListener("focusin", schedule);
    el.removeEventListener("input", schedule);
    insets.disconnect();
    el.classList.remove("jotdrop-keyboard-modal");
    el.style.removeProperty("--jotdrop-viewport-height");
    el.style.removeProperty("--jotdrop-viewport-top");
  };
}
