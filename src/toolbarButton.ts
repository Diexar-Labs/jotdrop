import { setIcon } from "obsidian";

/** A button above the board says what it does: its icon and a word (Eric, 25 Dec 2026). In a narrow pane only the icon has
 * room (styles.css); its name stays, for a screen reader and as Obsidian's tooltip. */
export function setToolbarButton(button: HTMLElement, icon: string, word: string, name = word): void {
  button.empty();
  setIcon(button.createSpan({ cls: "jotdrop-mic-btn-icon" }), icon);
  button.createSpan({ cls: "jotdrop-mic-btn-word", text: word });
  button.setAttribute("aria-label", name);
}
