// Types for md-editor.mjs, for the TypeScript of the Obsidian plugin. The code is md-editor.mjs; this file only states the types.

/** One replacement in the text, with the selection it asks for. */
export interface TextEdit { from: number; to: number; insert: string; selFrom?: number; selTo?: number }

/** What the editor tells its host when the selection, the text or the focus changes. */
export interface BodyEditorState { context: "text" | "table"; active: string[]; canUndo: boolean; canRedo: boolean }

export interface BodyEditorLabels {
  note?: string;
  placeholder?: string;
  done?: string;
  table?: string;
  keys?: string;
  drag?: string;
  deleteItem?: string;
  addItem?: string;
  checkedItems?: (count: number) => string;
  showChecked?: string;
  hideChecked?: string;
  /** The labels of the table grid (table-grid.mjs). */
  grid?: Record<string, unknown>;
}

export interface BodyEditorOptions {
  parent: HTMLElement;
  value?: string;
  formatted?: boolean;
  labels?: BodyEditorLabels;
  onChange?: (text: string) => void;
  onState?: (state: BodyEditorState) => void;
  onItemDeleted?: (count: number) => void;
  isTableTool?: (element: Element | null) => boolean;
  moveChecked?: () => boolean;
  checkedFolded?: () => boolean;
  onCheckedFold?: (folded: boolean) => void;
  /** The address of the editor's style sheet, or the sheet itself where there is no address for it. */
  stylesheet?: string | CSSStyleSheet;
}

export interface BodyEditor {
  element: HTMLElement;
  getValue(): string;
  setValue(text: string): void;
  focus(): void;
  hasFocus(): boolean;
  /** Scrolls the line with the caret into view, in the editor and in what the editor stands in. */
  revealCaret(): void;
  getSelection(): { from: number; to: number };
  setSelection(from: number, to?: number): void;
  /** One replacement as one step for Undo. Without `focus` the editor does not take the focus. */
  replace(edit: TextEdit | null, focus?: boolean): boolean;
  insertText(text: string): boolean;
  apply(command: string): boolean;
  activeFormats(): string[];
  context(): "text" | "table";
  setFormatted(on: boolean): void;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  itemMove(direction: "up" | "down"): TextEdit | null;
  /** True while Escape has work inside the editor: a dragged item goes back, an open table cell closes without its change. */
  usesEscape(): boolean;
  refreshChecked(): void;
  flush(): void;
  destroy(): void;
}

export const RAW_ABOVE: number;
export function createBodyEditor(options: BodyEditorOptions): BodyEditor;
