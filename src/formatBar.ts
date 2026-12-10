import { App, Menu, Notice, Platform, Scope, getIcon, setIcon } from "obsidian";
import { deleteCheckedEdit, deleteItemEdit, uncheckAllEdit } from "../cloud/shared/format.mjs";
import type { BodyEditor, BodyEditorState, TextEdit } from "../cloud/web/editor-src/md-editor.mjs";
import { ConfirmModal } from "./confirmModal";
import { t } from "./i18n";

/**
 * The formatting bar of the edit window (design opmaak-editor, part 5.3 and 8; kaarten-en-lijsten, part 7), in the
 * order of the web app. Every button is one command of the note editor (cloud/web/editor-src/md-editor.mjs): one
 * replacement from the shared core (cloud/shared/format.mjs), which Undo takes back as one step. A button that is "on"
 * is pressed: a thicker edge and a line under it, never only a color. While a table cell has the focus, the table bar
 * stands in its place. Undo and Redo come first in both, and are switched off when they have nothing to do.
 */
const HISTORY: { step: "undo" | "redo"; icons: string[]; text: string; label: string; key: string; macKey: string }[] = [
  { step: "undo", icons: ["undo-2", "undo"], text: "↶", label: "format_undo", key: "Ctrl+Z", macKey: "Cmd+Z" },
  { step: "redo", icons: ["redo-2", "redo"], text: "↷", label: "format_redo", key: "Ctrl+Y", macKey: "Cmd+Shift+Z" },
];
const BUTTONS: { command: string; icons: string[]; text: string; label: string; key?: string; pressable?: boolean }[] = [
  { command: "bold", icons: ["bold"], text: "B", label: "format_bold", key: "B", pressable: true },
  { command: "italic", icons: ["italic"], text: "I", label: "format_italic", key: "I", pressable: true },
  { command: "heading", icons: ["heading"], text: "H", label: "format_heading", pressable: true },
  { command: "bullet", icons: ["list"], text: "•", label: "format_bullet", pressable: true },
  { command: "ordered", icons: ["list-ordered"], text: "1.", label: "format_ordered", pressable: true },
  { command: "checklist", icons: ["check-square", "square-check"], text: "☑", label: "format_checklist", pressable: true },
  { command: "indent", icons: ["indent-increase", "indent"], text: "⇥", label: "format_indent", key: "Tab" },
  { command: "outdent", icons: ["indent-decrease", "outdent"], text: "⇤", label: "format_outdent", key: "Shift+Tab" },
  { command: "highlight", icons: ["highlighter"], text: "A", label: "format_highlight", pressable: true },
  { command: "table", icons: ["table"], text: "▦", label: "format_table", pressable: true },
  { command: "emoji", icons: ["smile"], text: "☺", label: "format_emoji" },
  { command: "more", icons: ["more-horizontal", "ellipsis"], text: "⋯", label: "format_more" },
];
const MORE: [command: string, label: string][] = [
  ["strike", "format_strike"], ["quote", "format_quote"], ["code", "format_code"], ["rule", "format_rule"],
];

// Emoji (design part 10b, Eric's choice "a button with a panel"): the same set as the web app (cloud/web/app.js).
// The full set is the system's own: Windows key + . on Windows, Ctrl + Cmd + Space on a Mac, the keyboard on a phone.
const EMOJI: [group: string, list: [emoji: string, name: string][]][] = [
  ["emoji_smileys", [["😀", "grinning face"], ["😂", "tears of joy"], ["😊", "smiling face"], ["😍", "heart eyes"], ["🤔", "thinking face"], ["😎", "sunglasses"], ["😢", "crying face"], ["😮", "surprised face"], ["😴", "sleeping face"], ["🥳", "party face"]]],
  ["emoji_hands", [["👍", "thumbs up"], ["👎", "thumbs down"], ["👏", "clapping hands"], ["🙏", "folded hands"], ["👋", "waving hand"], ["💪", "flexed biceps"], ["🤝", "handshake"], ["✌️", "victory hand"]]],
  ["emoji_hearts", [["❤️", "red heart"], ["🧡", "orange heart"], ["💛", "yellow heart"], ["💚", "green heart"], ["💙", "blue heart"], ["💜", "purple heart"], ["🖤", "black heart"], ["💔", "broken heart"]]],
  ["emoji_ticks", [["✅", "check mark button"], ["✔️", "check mark"], ["☑️", "ticked box"], ["❌", "cross mark"], ["⭐", "star"], ["🌟", "glowing star"], ["✨", "sparkles"], ["⚡", "lightning"], ["🔥", "fire"], ["💯", "hundred points"]]],
  ["emoji_food", [["☕", "coffee"], ["🍕", "pizza"], ["🍎", "apple"], ["🥗", "salad"], ["🍰", "cake"], ["🍷", "wine"], ["🥖", "bread"], ["🧀", "cheese"]]],
  ["emoji_travel", [["✈️", "airplane"], ["🚗", "car"], ["🚲", "bicycle"], ["🏠", "house"], ["🏖️", "beach"], ["🗺️", "map"], ["🧳", "luggage"], ["⛰️", "mountain"]]],
  ["emoji_symbols", [["📌", "pin"], ["📅", "calendar"], ["⏰", "alarm clock"], ["💡", "light bulb"], ["📝", "memo"], ["🎁", "gift"], ["🎉", "party popper"], ["⚠️", "warning"], ["❓", "question mark"], ["💬", "speech balloon"]]],
];
const EMOJI_NAMES = new Map(EMOJI.flatMap(([, list]) => list));
const RECENT_EMOJI = "jotdrop-emoji-recent";

/** Obsidian's icon when it has one, else the same sign as on the web. */
function drawIcon(button: HTMLElement, icons: string[], text: string): void {
  const icon = icons.find((id) => getIcon(id));
  if (icon) setIcon(button, icon);
  else button.setText(text);
}

const shortcut = (key: string): string => (key.length === 1 ? `${Platform.isMacOS ? "Cmd" : "Ctrl"}+${key}` : key);

const TABLE_BUTTONS: [command: string, text: string, label: string][] = [
  ["addRow", "table_add_row", "table_add_row_label"],
  ["addColumn", "table_add_column", "table_add_column_label"],
  ["deleteRow", "table_delete_row", "table_delete_row_label"],
  ["deleteColumn", "table_delete_column", "table_delete_column_label"],
  ["alignLeft", "table_align_left", "table_align_left_label"],
  ["alignCenter", "table_align_center", "table_align_center_label"],
  ["alignRight", "table_align_right", "table_align_right_label"],
  ["bold", "", "format_bold"],
  ["italic", "", "format_italic"],
  ["highlight", "", "format_highlight"],
  ["deleteTable", "table_delete", "table_delete"],
];
const CELL_COMMANDS = new Set(["bold", "italic", "highlight"]);

/** What a list action took along that was not in view: the sub-items of a deleted item. */
export const deletedWithSubs = (count: number): string => t(count === 1 ? "list_deleted_sub" : "list_deleted_subs", String(count));

let panelCount = 0;

export interface FormatBar {
  element: HTMLElement;
  /** Shows what the editor says: the text bar or the table bar, which buttons are on, and what Undo and Redo can do. */
  show(state?: BodyEditorState): void;
  /** Whether the focus in this element still belongs to a table: a table button, the emoji panel, the question before a table goes. */
  owns(element: Element | null): boolean;
  destroy(): void;
}

/**
 * The bar for `editor`. `parentScope` is the window's own key scope, so Esc closes the emoji panel first and the next
 * Esc does what it does in the window (save and close).
 */
export function createFormatBar(app: App, editor: BodyEditor, options: { parentScope: () => Scope | null }): FormatBar {
  const element = createDiv({ cls: "jotdrop-format" });
  const bar = element.createDiv({ cls: "jotdrop-format-bar", attr: { role: "toolbar", "aria-label": t("format_bar") } });
  const tableBar = element.createDiv({ cls: "jotdrop-format-bar jotdrop-table-bar", attr: { role: "toolbar", "aria-label": t("table_bar") } });
  tableBar.hide();
  const panelId = `jotdrop-emoji-panel-${++panelCount}`;
  const panel = element.createDiv({ cls: "jotdrop-emoji-panel", attr: { id: panelId, role: "group", "aria-label": t("format_emoji") } });
  panel.hide();

  const history: HTMLButtonElement[] = [];
  const pressable: [command: string, button: HTMLButtonElement][] = [];
  const buttons = new Map<string, HTMLButtonElement>();
  for (const row of [bar, tableBar]) {
    for (const spec of HISTORY) {
      const button = row.createEl("button", { cls: "jotdrop-format-btn", attr: { type: "button", "data-history": spec.step } });
      drawIcon(button, spec.icons, spec.text);
      button.setAttribute("aria-label", t(spec.label));
      button.setAttribute("title", `${t(spec.label)} (${Platform.isMacOS ? spec.macKey : spec.key})`);
      button.disabled = true;
      history.push(button);
    }
  }
  for (const spec of BUTTONS) {
    const button = bar.createEl("button", { cls: "jotdrop-format-btn", attr: { type: "button", "data-format": spec.command } });
    drawIcon(button, spec.icons, spec.text);
    const name = t(spec.label);
    button.setAttribute("aria-label", name);
    button.setAttribute("title", spec.key ? `${name} (${shortcut(spec.key)})` : name);
    if (spec.pressable) { button.setAttribute("aria-pressed", "false"); pressable.push([spec.command, button]); }
    if (spec.command === "emoji") { button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", panelId); }
    if (spec.command === "more") button.setAttribute("aria-haspopup", "menu");
    buttons.set(spec.command, button);
  }
  for (const [command, text, label] of TABLE_BUTTONS) {
    const button = tableBar.createEl("button", { cls: "jotdrop-format-btn", attr: { type: "button", "data-table": command, "aria-label": t(label), title: t(label) } });
    if (CELL_COMMANDS.has(command)) {
      drawIcon(button, [command === "highlight" ? "highlighter" : command], command === "bold" ? "B" : command === "italic" ? "I" : "A");
      button.setAttribute("aria-pressed", "false");
      pressable.push([command, button]);
    } else button.setText(t(text));
    if (command === "deleteTable") button.addClass("mod-warning");
  }

  // The question "Delete this table?" takes the focus out of the cell; the table is still the one that is meant.
  let asking = false;

  function show(state?: BodyEditorState): void {
    const table = (state?.context ?? editor.context()) === "table";
    const active = state?.active ?? editor.activeFormats();
    if (table) { bar.hide(); tableBar.show(); } else { tableBar.hide(); bar.show(); }
    const canUndo = state?.canUndo ?? editor.canUndo(), canRedo = state?.canRedo ?? editor.canRedo();
    for (const button of history) button.disabled = !(button.dataset.history === "undo" ? canUndo : canRedo);
    for (const [command, button] of pressable) button.setAttribute("aria-pressed", String(active.includes(command)));
  }

  function run(command: string, button?: HTMLElement): void {
    if (command === "emoji") { togglePanel(); return; }
    if (command === "more" && button) { showMore(button); return; }
    editor.apply(command);
    show();
  }

  /**
   * The checklist actions under More (design checklists-77, 6.4): "Move up", "Move down" and "Delete item" for the
   * item with the caret, "Uncheck all items" and "Delete checked items" for the whole note. Each is one replacement
   * from the shared core and is only offered when it would change something: the way to move an item without dragging.
   */
  function listActions(): { label: string; act: () => void }[] {
    const text = editor.getValue(), { from, to } = editor.getSelection();
    const line = text.slice(0, from).split("\n").length - 1;
    const actions: { label: string; act: () => void }[] = [];
    const offer = (label: string, edit: TextEdit | null, notice = ""): void => {
      if (edit) actions.push({ label: t(label), act: () => { editor.replace(edit); if (notice) new Notice(notice); show(); } });
    };
    // The editor knows where a header of checked items stands in the way: nothing moves past one.
    offer("list_move_up", editor.itemMove("up"));
    offer("list_move_down", editor.itemMove("down"));
    const gone = deleteItemEdit(text, line, from, to) as (TextEdit & { count: number }) | null;
    offer("list_delete_item", gone, gone?.count ? deletedWithSubs(gone.count) : "");
    offer("list_uncheck_all", uncheckAllEdit(text, from, to) as TextEdit | null, t("list_unchecked_all"));
    const checked = deleteCheckedEdit(text, from, to) as (TextEdit & { count: number }) | null;
    offer("list_delete_checked", checked, checked ? t(checked.count === 1 ? "list_deleted_checked_one" : "list_deleted_checked", String(checked.count)) : "");
    return actions;
  }

  function showMore(button: HTMLElement): void {
    const menu = new Menu();
    for (const [command, label] of MORE) menu.addItem((item) => item.setTitle(t(label)).onClick(() => run(command)));
    const actions = listActions();
    if (actions.length) menu.addSeparator();
    for (const action of actions) menu.addItem((item) => item.setTitle(action.label).onClick(action.act));
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom }, button.ownerDocument);
  }

  function runTable(command: string): void {
    if (command !== "deleteTable") { editor.apply(command); show(); return; }
    // The open cell goes into the text first; then the question, and only "Delete table" there takes the table away.
    editor.flush();
    let gone = false;
    asking = true;
    const ask = new ConfirmModal(app, { title: t("table_delete"), message: t("table_delete_confirm"), confirmLabel: t("table_delete"), destructive: true }, () => {
      gone = true;
      editor.apply("deleteTable");
      show();
    });
    const closed = ask.onClose.bind(ask);
    ask.onClose = () => {
      closed();
      // After the answer has been handled: without it the editor gets the focus back and the text bar returns.
      window.setTimeout(() => { asking = false; if (!gone) editor.focus(); }, 0);
    };
    ask.open();
  }

  // Emoji: about 60 common ones and the last 8 used on this device.
  let panelScope: Scope | null = null;
  function recentEmoji(): string[] {
    const saved: unknown = app.loadLocalStorage(RECENT_EMOJI);
    return (Array.isArray(saved) ? (saved as unknown[]) : []).filter((emoji): emoji is string => typeof emoji === "string" && EMOJI_NAMES.has(emoji)).slice(0, 8);
  }
  function renderPanel(): void {
    panel.empty();
    const group = (title: string, list: [string, string][]): void => {
      const section = panel.createEl("section");
      section.createEl("h3", { text: title });
      const row = section.createDiv({ cls: "jotdrop-emoji-row" });
      for (const [emoji, name] of list) {
        row.createEl("button", { text: emoji, attr: { type: "button", title: name, "aria-label": name, "data-emoji": emoji } });
      }
    };
    const recent = recentEmoji();
    if (recent.length) group(t("emoji_recent"), recent.map((emoji) => [emoji, EMOJI_NAMES.get(emoji) ?? emoji]));
    for (const [title, list] of EMOJI) group(t(title), list);
    panel.createEl("p", { cls: "jotdrop-emoji-hint", text: t("emoji_hint") });
  }
  function openPanel(): void {
    renderPanel();
    panel.show();
    buttons.get("emoji")?.setAttribute("aria-expanded", "true");
    panelScope = new Scope(options.parentScope() ?? undefined);
    panelScope.register([], "Escape", () => { closePanel(); editor.focus(); return false; });
    app.keymap.pushScope(panelScope);
  }
  function closePanel(): void {
    panel.hide();
    buttons.get("emoji")?.setAttribute("aria-expanded", "false");
    if (panelScope) app.keymap.popScope(panelScope);
    panelScope = null;
  }
  function togglePanel(): void {
    if (panel.isShown()) closePanel();
    else openPanel();
  }

  // Pressing a button keeps the caret, the selection and an open table cell where they are.
  const keepCaret = (event: MouseEvent): void => { if ((event.target as HTMLElement).closest("button")) event.preventDefault(); };
  for (const row of [bar, tableBar, panel]) row.addEventListener("mousedown", keepCaret);
  for (const row of [bar, tableBar]) {
    row.addEventListener("click", (event) => {
      const step = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-history]")?.dataset.history;
      if (!step) return;
      if (step === "undo") editor.undo();
      else editor.redo();
      show();
    });
  }
  bar.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-format]");
    if (button?.dataset.format) run(button.dataset.format, button);
  });
  tableBar.addEventListener("click", (event) => {
    const command = (event.target as HTMLElement).closest<HTMLElement>("button[data-table]")?.dataset.table;
    if (command) runTable(command);
  });
  panel.addEventListener("click", (event) => {
    const emoji = (event.target as HTMLElement).closest<HTMLElement>("button[data-emoji]")?.dataset.emoji;
    if (!emoji) return;
    // An emoji is plain text in the note: one insertion at the caret (in a table, in the open cell), as any other button.
    editor.insertText(emoji);
    app.saveLocalStorage(RECENT_EMOJI, [emoji, ...recentEmoji().filter((own) => own !== emoji)].slice(0, 8));
    closePanel();
    show();
  });
  show();

  return {
    element,
    show,
    owns: (target) => asking || (target !== null && (tableBar.contains(target) || panel.contains(target))),
    destroy() {
      closePanel();
      element.remove();
    },
  };
}
