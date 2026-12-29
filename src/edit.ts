import { App, Modal, Notice, Platform, Scope, SuggestModal, TFile, normalizePath, setIcon } from "obsidian";
import type JotDropPlugin from "./main";
import { LightboxModal } from "./lightbox";
import { DrawingModal, isDrawingName, readDrawingAt, saveDrawingFile } from "./drawing";
import { voidAsync } from "./asyncUtil";
import { RepeatEditor } from "./repeat";
import { DEFAULT_WARN, WARN_OPTIONS, warnReminder, withPaperDrawer } from "../cloud/shared/paper.mjs";
import { MarkdownHelpModal } from "./markdownHelp";
import { t } from "./i18n";
import { keepModalAboveKeyboard } from "./mobileKeyboard";
import { createFormatBar, deletedWithSubs, FormatBar } from "./formatBar";
import { createBodyEditor } from "../cloud/web/editor-src/md-editor.mjs";
import type { BodyEditor, BodyEditorLabels } from "../cloud/web/editor-src/md-editor.mjs";
import editorCss from "../cloud/web/editor.css";
import editorObsidianCss from "./editor-obsidian.css";
import { AskJotDropModal } from "./askJotDrop";
import { draftAnswer } from "./ai";
import { fileKind, isFileEmbed, renderFileChip } from "./fileKinds";
import { isUnder } from "./labelManager";
import {
  colorLabel,
  COLOR_NAMES,
  ColorName,
  getAllVaultTags,
  NoteMeta,
  readMeta,
  stripFrontmatter,
  updateMeta,
} from "./metadata";

/**
 * Snapshot of the card grid at the moment a note was opened: the files in
 * display order (pinned first, then the rest) plus the opened note's position.
 * Lets the modal step to the previous/next card without going back to the grid.
 */
export interface NoteNavContext {
  files: TFile[];
  index: number;
}

/** A resource path already resolved by the card grid, including fallbacks. */
export interface AttachmentPreviewHint {
  notePath: string;
  resourcePath: string;
  file: TFile | null;
  vaultPath: string;
  fallbacks: { resourcePath: string; vaultPath: string }[];
}

/** Minimum horizontal swipe distance (px) before it counts as navigation. */
const SWIPE_MIN_DISTANCE = 60;

interface EditableNote {
  file?: TFile;
  title: string;
  body: string;
  embedLines: string[];
  color: ColorName;
  tags: string[];
  pinned: boolean;
  reminder: string | null;
  reminderRepeat: string | null;
  reminderUntil: string | null;
  reminderLimit: number | null;
  expires: string | null;
}

/**
 * Edit modal for an existing note. Shows color pills, pin toggle, tag chips
 * with autocomplete, link-insert button and the body editor. Saves via
 * processFrontMatter for metadata and vault.modify for body.
 *
 * A new note has the same window (QuickCaptureModal, src/capture.ts), so whatever is added here is there from the
 * start as well. It has no file yet: the protected methods are the places where that makes a difference.
 */
export class EditNoteModal extends Modal {
  protected plugin: JotDropPlugin;
  /** Null in the window of a new note. */
  private file: TFile | null;
  private nav: NoteNavContext | null;
  private attachmentHint: AttachmentPreviewHint | null;
  protected state!: EditableNote;
  private originalTitle = "";
  private originalBody = "";
  private originalEmbeds: string[] = [];
  private originalTags: string[] = [];
  // Heading depth of the loaded title line (1 for `#`, 2 for `##`, …),
  // written back on save so the level survives the round-trip.
  private titleLevel = 1;
  protected titleInputEl!: HTMLInputElement;
  private saveBtn!: HTMLButtonElement;
  private saving = false;
  private chipsEl!: HTMLElement;
  private tagInputEl: HTMLInputElement | null = null;
  private touchStartX: number | null = null;
  private touchStartY: number | null = null;
  private touchOnTextField = false;
  private cleanupKeyboard: (() => void) | null = null;
  private formatBar: FormatBar | null = null;
  // The note's text: the editor of the web app (cloud/web/editor-src), with the checklist grips (design checklists-77-v2).
  protected editor: BodyEditor | null = null;
  // The Markdown switch: the codes show in the text. Kept per device, as on the web.
  private markdownMode = false;
  private dropReady = false;
  protected footerEl: HTMLElement | null = null;
  private escapeScope: Scope | null = null;
  // The warning picked in this modal; it is not stored, the reminder it made is.
  protected warnChoice = "";
  // Files whose embed was taken off in this modal: after saving, the ones no note uses any more go to the trash.
  private removedFiles: string[] = [];

  constructor(
    app: App,
    plugin: JotDropPlugin,
    file: TFile | null,
    nav?: NoteNavContext,
    attachmentHint?: AttachmentPreviewHint,
  ) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.nav = nav ?? null;
    this.attachmentHint = attachmentHint ?? null;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("jotdrop-edit-modal");
    this.markdownMode = this.app.loadLocalStorage(EDITOR_MODE) === "markdown";
    this.cleanupKeyboard = keepModalAboveKeyboard(this, () => { if (this.editor?.hasFocus()) this.editor.revealCaret(); });
    this.registerNavHandlers();
    this.registerEscapeSaves();
    await this.showNote();
    // After the note is built: made earlier, this button would be the first thing the dialog puts focus on.
    this.addExpandButton();
  }

  /** Fills the window when it opens. */
  protected async showNote(): Promise<void> {
    await this.loadNote(this.noteFile);
  }

  /** The file of the note in this window. Only for what a new note does in another way. */
  private get noteFile(): TFile {
    if (!this.file) throw new Error("This note has no file yet");
    return this.file;
  }

  /**
   * Esc saves the note and closes the editor (issue #44, point 6). A failed save keeps the editor open,
   * and Cancel still discards. Only a note with unsaved changes is written, so opening and closing a note
   * leaves the file as it was.
   */
  private registerEscapeSaves(): void {
    // The dialog's own Escape handler (close without saving) is registered first and would win in this.scope,
    // so ours sits in a child scope pushed on top of it. Nested dialogs push theirs above, so Esc there is theirs.
    const scope = new Scope(this.scope);
    scope.register([], "Escape", () => {
      // Obsidian hears the key before the editor does. An item that is being dragged goes back and an open table cell
      // closes without its change: then the key is the editor's, and the window stays as it is.
      if (this.editor?.usesEscape()) return true;
      void this.escapeWindow();
      return false;
    });
    this.app.keymap.pushScope(scope);
    this.escapeScope = scope;
  }

  /** What Esc does. */
  protected async escapeWindow(): Promise<void> {
    this.editor?.flush();
    if (this.isDirty() && !(await this.persist())) return;
    this.close();
  }

  /**
   * Desktop: a button beside the close button that lets the editor fill the window, and back (issue #44, point 5).
   * The state is per editor window; on a phone the editor already fills the screen.
   */
  private addExpandButton(): void {
    if (Platform.isMobile) return;
    const btn = this.modalEl.createEl("button", { cls: "jotdrop-edit-expand clickable-icon" });
    const sync = (): void => {
      const on = this.modalEl.hasClass("jotdrop-edit-fullscreen");
      const label = t(on ? "action_exit_fullscreen" : "action_fullscreen");
      setIcon(btn, on ? "minimize-2" : "maximize-2");
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    };
    btn.addEventListener("click", () => {
      this.modalEl.toggleClass("jotdrop-edit-fullscreen", !this.modalEl.hasClass("jotdrop-edit-fullscreen"));
      sync();
    });
    sync();
  }

  /** Loads a note into the modal. Called on open and again on prev/next navigation. */
  private async loadNote(file: TFile): Promise<void> {
    // Cloud sync never replaces the note that is open here; a change from elsewhere arrives as a conflict copy.
    if (this.file && this.file !== file) this.plugin.cloud?.endEdit(this.file.path);
    this.plugin.cloud?.beginEdit(file.path);
    this.file = file;
    this.titleEl.setText(file.basename);

    const raw = await this.app.vault.read(file);
    // Windows line ends are read as plain ones, as the text box did that stood here: the editor keeps a \r as a sign at
    // the end of its line, and typing would land behind it. A note that is changed is written with plain line ends.
    const rawBody = stripFrontmatter(raw).replace(/\r\n?/g, "\n").replace(/^\n+/, "");
    const { textPart, embeds } = splitBodyAndEmbeds(rawBody);
    // Split off the explicit title (first `# heading`). No heading → empty
    // title and the card keeps deriving one from the first words of the body.
    const { title, body, level } = splitHeadingTitle(textPart);
    this.titleLevel = level;
    const meta = readMeta(this.app, file);
    // A new expiry date warns a week before unless changed; a date that is already there keeps its reminder.
    this.warnChoice = meta.expires ? "" : DEFAULT_WARN;

    this.state = {
      file: this.file,
      title,
      body,
      embedLines: embeds,
      color: meta.color,
      tags: [...meta.tags],
      pinned: meta.pinned,
      reminder: meta.reminder,
      reminderRepeat: meta.reminderRepeat,
      reminderUntil: meta.reminderUntil,
      reminderLimit: meta.reminderLimit,
      expires: meta.expires,
    };
    this.originalTitle = title;
    this.originalBody = body;
    this.originalEmbeds = [...embeds];
    this.originalTags = [...meta.tags];
    this.removedFiles = [];

    // Another note starts with an editor of its own: nothing of the note before can come back with Undo.
    this.editor?.destroy();
    this.editor = null;
    this.buildLayout();
  }

  /**
   * Keyboard (arrow keys) and touch (swipe) handlers for prev/next navigation.
   * Registered once on the modal element; they no-op without a nav context.
   */
  private registerNavHandlers(): void {
    if (!this.nav || this.nav.files.length < 2) return;

    // Keys go through the modal's keymap scope, not a DOM listener — right
    // after opening, focus sits outside the modal content, so keydown events
    // would never reach the modal element itself.
    const arrowHandler = (delta: number, fromAlt: boolean) => (evt: KeyboardEvent): boolean | void => {
      // Plain arrows must keep moving the caret inside text fields;
      // Alt+arrow navigates from anywhere.
      if (!fromAlt && isTextFieldElement(evt.target)) return;
      void this.navigate(delta);
      return false;
    };
    this.scope.register([], "ArrowLeft", arrowHandler(-1, false));
    this.scope.register([], "ArrowRight", arrowHandler(1, false));
    this.scope.register(["Alt"], "ArrowLeft", arrowHandler(-1, true));
    this.scope.register(["Alt"], "ArrowRight", arrowHandler(1, true));

    this.modalEl.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) {
          this.touchStartX = null;
          this.touchStartY = null;
          return;
        }
        this.touchStartX = e.touches[0].clientX;
        this.touchStartY = e.touches[0].clientY;
        // Swiping inside a text field selects text, and swiping over the format
        // bar or emoji panel scrolls them sideways — never treat either as navigation.
        this.touchOnTextField =
          isTextFieldElement(e.target) ||
          (e.targetNode !== null && e.targetNode.instanceOf(Element) && e.targetNode.closest(".jotdrop-format-bar, .jotdrop-emoji-panel, .jd-editor-host") !== null);
      },
      { passive: true },
    );

    this.modalEl.addEventListener(
      "touchend",
      (e) => {
        const startX = this.touchStartX;
        const startY = this.touchStartY;
        this.touchStartX = null;
        this.touchStartY = null;
        if (startX === null || startY === null) return;
        if (this.touchOnTextField || e.touches.length > 0) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        // Require a clearly horizontal gesture so vertical scrolling never triggers it.
        if (Math.abs(dx) < SWIPE_MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
        // Swipe left = next card (card-swipe pattern), swipe right = previous.
        void this.navigate(dx < 0 ? 1 : -1);
      },
      { passive: true },
    );
  }

  /**
   * Moves to the previous/next note from the grid snapshot. Unsaved title/body/tag
   * edits are saved first (same as pressing Save); a failed save cancels navigation.
   * Files deleted since the snapshot are skipped.
   */
  private async navigate(delta: number): Promise<void> {
    if (!this.nav) return;
    let target = this.nav.index + delta;
    while (
      target >= 0 &&
      target < this.nav.files.length &&
      this.app.vault.getAbstractFileByPath(this.nav.files[target].path) === null
    ) {
      target += delta;
    }
    if (target < 0 || target >= this.nav.files.length) return;
    this.editor?.flush();
    if (this.isDirty() && !(await this.persist())) return;
    this.nav.index = target;
    await this.loadNote(this.nav.files[target]);
  }

  private isDirty(): boolean {
    const embedsChanged =
      this.state.embedLines.length !== this.originalEmbeds.length ||
      this.state.embedLines.some((e, i) => e !== this.originalEmbeds[i]);
    const tagsChanged =
      this.state.tags.length !== this.originalTags.length ||
      this.state.tags.some((t, i) => t !== this.originalTags[i]);
    return (
      this.state.title !== this.originalTitle ||
      this.state.body !== this.originalBody ||
      embedsChanged ||
      tagsChanged
    );
  }

  protected buildLayout(): void {
    const root = this.contentEl;
    this.formatBar?.destroy();
    this.formatBar = null;
    // The editor outlives a rebuild of this window (an attachment added or taken off): its text, caret and Undo stay,
    // and the focus comes back to it when it had it (a screenshot pasted while typing).
    const typing = this.editor?.hasFocus() ?? false;
    this.editor?.element.parentElement?.detach();
    root.empty();
    this.footerEl?.remove();

    this.renderNavHeader(root);
    // Like Keep and the web app: an archived note says so, also when it was opened from a label. In sight without scrolling.
    if (this.file && isUnder(this.file.path, normalizePath(this.plugin.settings.archiveFolder))) {
      root.createDiv({ cls: "jotdrop-edit-archived", text: t("note_in_archive") });
    }

    const controls = root.createDiv({ cls: "jotdrop-edit-controls" });
    this.renderControls(controls);

    this.renderAttachments(root);

    this.titleInputEl = root.createEl("input", {
      cls: "jotdrop-edit-title",
      attr: { type: "text", placeholder: t("title_input_placeholder") },
    });
    this.titleInputEl.value = this.state.title;
    this.titleInputEl.addEventListener("input", () => {
      this.state.title = this.titleInputEl.value;
    });

    // The editor stands in a box of its own, exactly as high as itself. When the keyboard opens, Obsidian Mobile brings
    // the place of the page's selection above it. A caret inside the editor's shadow root shows to the page as an empty
    // range on the editor's parent, and Obsidian then takes that parent's whole box. With the window's scrolling content
    // as the parent, that box ends at the bottom of the window, and the scroll pushed the line with the caret out of
    // view. With this box as the parent, Obsidian brings the editor above the keyboard.
    const box = this.editor?.element.parentElement ?? root.createDiv({ cls: "jotdrop-edit-editor-box" });
    root.append(box);
    const editor = this.editor ?? this.createEditor(box);
    this.editor = editor;
    // The formatting bar right above the text (design opmaak-editor, part 8).
    this.formatBar = createFormatBar(this.app, editor, { parentScope: () => this.escapeScope });
    box.before(this.formatBar.element);
    if (typing) editor.focus();

    // On a phone the note itself comes first (Eric, 10 dec 2026): the title and the text, and under them the colour,
    // the buttons, the reminder and the tags. Save and Cancel stand there under what scrolls, so they are always in
    // reach, above the keyboard and above Android's navigation buttons.
    if (Platform.isMobile) root.append(controls);
    const footer = (Platform.isMobile ? this.modalEl : root).createDiv({ cls: "jotdrop-edit-footer" });
    this.footerEl = footer;
    const cancel = footer.createEl("button", { text: t("action_cancel") });
    cancel.addEventListener("click", () => this.close());
    this.saveBtn = footer.createEl("button", { text: t("action_save"), cls: "mod-cta" });
    this.saveBtn.addEventListener("click", () => void this.save());

    // Desktop: files dragged onto the editor, or pasted (a screenshot), are attached like "Attach file".
    this.titleInputEl.addEventListener("paste", (e) => {
      const files = pastedFiles(e);
      if (!files.length) return;
      e.preventDefault();
      void this.addFiles(files);
    });
    if (!this.dropReady) {
      this.dropReady = true;
      const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
      this.modalEl.addEventListener("dragover", (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        this.modalEl.addClass("is-file-over");
      });
      this.modalEl.addEventListener("dragleave", (e) => {
        if (!this.modalEl.contains(e.relatedTarget as Node | null)) this.modalEl.removeClass("is-file-over");
      });
      this.modalEl.addEventListener("drop", (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        this.modalEl.removeClass("is-file-over");
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (files.length) void this.addFiles(files);
      });
    }
  }

  /**
   * The editor of the note's text: the one of the web app (cloud/web/editor-src), so a task has a box to tick, a handle
   * to drag it with and a cross, and the checked items stand in a part of their own that folds. The Markdown codes are
   * out of sight unless the Markdown switch is on. It draws in a shadow root: its own sheet goes in as a constructed
   * style sheet, and Obsidian's colours and this window's sizes through the custom properties in styles.css.
   */
  private createEditor(parent: HTMLElement): BodyEditor {
    const sheet = new (parent.win as Window & { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet();
    sheet.replaceSync(editorCss + editorObsidianCss);
    const editor = createBodyEditor({
      parent,
      value: this.state.body,
      formatted: !this.markdownMode,
      stylesheet: sheet,
      labels: editorLabels(),
      moveChecked: () => this.plugin.settings.moveChecked,
      checkedFolded: () => !!this.file && foldedNotes(this.app).includes(this.file.path),
      onCheckedFold: (folded) => { if (this.file) keepFolded(this.app, this.file.path, folded); },
      onChange: (text) => { this.state.body = text; },
      onState: (state) => this.formatBar?.show(state),
      // One item gone shows; sub-items that went along with it are told (design checklists-77-v2, 24.4).
      onItemDeleted: (count) => { if (count) new Notice(deletedWithSubs(count)); },
      isTableTool: (element) => this.formatBar?.owns(element) ?? false,
    });
    editor.element.addClass("jotdrop-edit-editor");
    // Before the editor's own keys and paste: Ctrl+Enter saves, and a pasted file (a screenshot) is attached.
    editor.element.addEventListener("keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      void this.save();
    }, true);
    editor.element.addEventListener("paste", (e) => {
      const files = pastedFiles(e);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      void this.addFiles(files);
    }, true);
    return editor;
  }

  /** The Markdown switch: the codes in the text, or the text as it reads. The choice stays on this device. */
  private setMarkdownMode(on: boolean): void {
    this.markdownMode = on;
    this.app.saveLocalStorage(EDITOR_MODE, on ? "markdown" : "simple");
    this.editor?.setFormatted(!on);
  }

  /**
   * Prev/next buttons plus a "3 / 12" position counter at the top of the modal.
   * Only rendered when the modal was opened from the grid with ≥2 notes; the
   * buttons make the navigation discoverable (arrows/swipe have no visual cue).
   */
  private renderNavHeader(parent: HTMLElement): void {
    if (!this.nav || this.nav.files.length < 2) return;
    const bar = parent.createDiv({ cls: "jotdrop-edit-nav" });

    const prev = bar.createEl("button", {
      cls: "jotdrop-edit-nav-btn",
      attr: { "aria-label": t("nav_prev_note"), title: t("nav_prev_note") },
    });
    setIcon(prev, "chevron-left");
    prev.disabled = this.nav.index <= 0;
    prev.addEventListener("click", () => void this.navigate(-1));

    bar.createSpan({
      cls: "jotdrop-edit-nav-counter",
      text: `${this.nav.index + 1} / ${this.nav.files.length}`,
    });

    const next = bar.createEl("button", {
      cls: "jotdrop-edit-nav-btn",
      attr: { "aria-label": t("nav_next_note"), title: t("nav_next_note") },
    });
    setIcon(next, "chevron-right");
    next.disabled = this.nav.index >= this.nav.files.length - 1;
    next.addEventListener("click", () => void this.navigate(1));
  }

  /** Writes a property of the note at once and shows it on the board. False when that did not work, which is told. */
  protected async changeMeta(patch: Partial<NoteMeta>): Promise<boolean> {
    try {
      const left = await updateMeta(this.app, this.noteFile, patch);
      // A small drawer the note leaves stays in the list (R2).
      if (left.length) await this.plugin.labels.keep(left);
      this.plugin.refreshViews();
      return true;
    } catch (err) {
      new Notice(t("notice_error", err instanceof Error ? err.message : String(err)));
      return false;
    }
  }

  protected noteLabels(): string[] {
    return readMeta(this.app, this.noteFile).labels;
  }

  protected renderControls(parent: HTMLElement): void {
    parent.empty();

    // Color picker — changes are saved immediately
    const colorWrap = parent.createDiv({ cls: "jotdrop-edit-colorrow" });
    colorWrap.createSpan({ text: t("label_color"), cls: "jotdrop-edit-label" });
    const swatches = colorWrap.createDiv({ cls: "jotdrop-edit-swatches" });
    for (const name of COLOR_NAMES) {
      const sw = swatches.createDiv({
        cls: `jotdrop-edit-swatch${name === this.state.color ? " is-active" : ""}`,
        attr: { "aria-label": colorLabel(name), title: colorLabel(name) },
      });
      sw.dataset.color = name;
      if (name === this.state.color) {
        sw.createSpan({ cls: "jotdrop-edit-swatch-check", text: "✓" });
      }
      sw.addEventListener("click", () => {
        if (this.state.color === name) return;
        this.state.color = name;
        this.renderControls(parent);
        void this.changeMeta({ color: name });
      });
    }

    // Pin toggle — save immediately
    // Pin and reminder are per person; in the group's file they would land with everyone.
    const inGroup = !!this.file && !!this.plugin.cloud?.spaceOf(this.file.path);
    const pinWrap = parent.createDiv({ cls: "jotdrop-edit-row" });
    if (inGroup) pinWrap.hide();
    const pinBtn = pinWrap.createEl("button", {
      cls: `jotdrop-edit-pin${this.state.pinned ? " is-active" : ""}`,
      text: this.state.pinned ? t("action_unpin_btn") : t("action_pin_btn"),
    });
    pinBtn.addEventListener("click", () => {
      this.state.pinned = !this.state.pinned;
      this.renderControls(parent);
      void this.changeMeta({ pinned: this.state.pinned });
    });

    // Link insert
    const linkBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn",
      text: t("action_insert_link"),
    });
    linkBtn.addEventListener("click", () => {
      new InsertLinkModal(this.app, (path) => this.insertLinkAtCursor(path)).open();
    });

    const checkBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn",
      text: t("action_checklist"),
    });
    // The Checklist button of the editor, with "Move checked items to the bottom".
    checkBtn.addEventListener("click", () => this.editor?.apply("checklist"));

    // Like "Drawing" in the photo menu of the Android editor: a new drawing goes into this note.
    const drawBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn jotdrop-edit-drawbtn",
      text: t("action_add_drawing"),
    });
    drawBtn.addEventListener("click", () => {
      new DrawingModal(this.app, null, (png) => this.addDrawing(png)).open();
    });

    // Like "Attach file" on the website: any file, several at once, as a chip in this note.
    const attachBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn jotdrop-edit-attachbtn",
      text: `📎 ${t("action_attach_file")}`,
    });
    attachBtn.addEventListener("click", () => this.plugin.pickAttachments((files) => void this.addFiles(files)));

    // Ask JotDrop on the draft: only the title and text in this editor go along, and nothing changes before Save.
    for (const [kind, label] of [["rewrite", t("action_ai_rewrite")], ["checklist", t("action_ai_checklist")]] as const) {
      const aiBtn = pinWrap.createEl("button", { cls: "jotdrop-edit-linkbtn jotdrop-edit-aibtn", text: label });
      aiBtn.addEventListener("click", () => this.askAi(kind));
    }

    // In words and with a tick, not only pressed: "Markdown" or "✓ Markdown".
    const markdownBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn jotdrop-edit-markdownbtn",
      text: t(this.markdownMode ? "editor_markdown_on" : "editor_markdown"),
      attr: { "aria-pressed": String(this.markdownMode), title: t("editor_markdown_hint") },
    });
    markdownBtn.addEventListener("click", () => {
      this.setMarkdownMode(!this.markdownMode);
      markdownBtn.setText(t(this.markdownMode ? "editor_markdown_on" : "editor_markdown"));
      markdownBtn.setAttribute("aria-pressed", String(this.markdownMode));
    });

    const helpBtn = pinWrap.createEl("button", {
      cls: "jotdrop-edit-linkbtn",
      text: t("md_help_button"),
    });
    helpBtn.addEventListener("click", () => new MarkdownHelpModal(this.app).open());

    // Reminder
    const reminderRow = parent.createDiv({ cls: "jotdrop-edit-row jotdrop-reminder-row" });
    if (inGroup) reminderRow.hide();
    reminderRow.createSpan({ text: t("label_reminder"), cls: "jotdrop-edit-label" });
    const reminderInput = reminderRow.createEl("input", {
      cls: "jotdrop-edit-reminder",
      attr: { type: "datetime-local" },
    });
    if (this.state.reminder) reminderInput.value = this.state.reminder;
    reminderInput.addEventListener("change", () => {
      this.state.reminder = reminderInput.value.trim() || null;
      void this.changeMeta({ reminder: this.state.reminder });
    });
    const clearReminder = reminderRow.createEl("button", {
      cls: "jotdrop-edit-linkbtn",
      text: t("action_clear_reminder"),
    });
    clearReminder.addEventListener("click", () => {
      reminderInput.value = "";
      this.state.reminder = null;
      this.state.reminderRepeat = null;
      this.state.reminderUntil = null;
      this.state.reminderLimit = null;
      // Re-render so the repeat picker resets to "None" too.
      this.renderControls(parent);
      void this.changeMeta({ reminder: null });
    });

    if (!inGroup) {
      this.renderRepeatControls(parent);
      this.renderExpiresControls(parent);
    }

    // Tags + chip input — input lives inside the chips container so it always
    // follows the last chip, even when chips wrap to a new line.
    const tagWrap = parent.createDiv({ cls: "jotdrop-edit-tagrow" });
    tagWrap.createSpan({ text: t("label_tags"), cls: "jotdrop-edit-label" });
    this.chipsEl = tagWrap.createDiv({ cls: "jotdrop-edit-chips" });
    this.tagInputEl = null;
    this.renderChips();

    this.tagInputEl = this.chipsEl.createEl("input", {
      cls: "jotdrop-edit-taginput",
      attr: { type: "text", placeholder: t("tag_input_placeholder") },
    });
    const datalistId = `jotdrop-tagcompletion-${Date.now()}`;
    const datalist = tagWrap.createEl("datalist", { attr: { id: datalistId } });
    this.tagInputEl.setAttribute("list", datalistId);
    for (const tag of getAllVaultTags(this.app)) {
      datalist.createEl("option", { attr: { value: tag } });
    }
    const commit = (restoreFocus = false) => {
      const input = this.tagInputEl;
      if (!input) return;
      const values = input.value
        .split(/[\s,]+/)
        .map((value) => value.replace(/^#/, "").trim())
        .filter((value) => value.length > 0);
      let added = false;
      for (const value of values) {
        if (!this.state.tags.includes(value)) {
          this.state.tags.push(value);
          added = true;
        }
      }
      input.value = "";
      if (added) this.renderChips();
      if (restoreFocus) input.focus();
    };
    this.tagInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "," || e.key === "Tab" || e.key === " ") {
        if (this.tagInputEl?.value.trim()) {
          e.preventDefault();
          commit(true);
        } else if (e.key === " ") {
          e.preventDefault();
        }
      } else if (e.key === "Backspace" && this.tagInputEl?.value === "" && this.state.tags.length > 0) {
        this.state.tags.pop();
        this.renderChips();
      }
    });
    this.tagInputEl.addEventListener("input", () => {
      if (/[\s,]/.test(this.tagInputEl?.value ?? "")) commit(true);
    });
    this.tagInputEl.addEventListener("blur", () => commit());
  }

  /**
   * Renders the repeat picker bound to the current state. Every change persists
   * immediately (same as color/pin), matching the live-edit feel of the modal.
   */
  private renderRepeatControls(parent: HTMLElement): void {
    const wrap = parent.createDiv();
    const editor = new RepeatEditor(
      wrap,
      {
        repeat: this.state.reminderRepeat ?? "",
        until: this.state.reminderUntil,
        limit: this.state.reminderLimit,
      },
      () => {
        const cfg = editor.getConfig();
        this.state.reminderRepeat = cfg.repeat || null;
        this.state.reminderUntil = cfg.until;
        this.state.reminderLimit = cfg.limit;
        void this.changeMeta({
          reminderRepeat: this.state.reminder ? this.state.reminderRepeat : null,
          reminderUntil: this.state.reminder ? this.state.reminderUntil : null,
          reminderLimit: this.state.reminder ? this.state.reminderLimit : null,
        });
      },
    );
    editor.render();
  }

  /**
   * "Expires on" for papers: the date goes to `expires`, the note into the Paper drawer, and a chosen
   * warning becomes the note's reminder (cloud/shared/paper.mjs, the same on the web and Android).
   */
  private renderExpiresControls(parent: HTMLElement): void {
    const row = parent.createDiv({ cls: "jotdrop-edit-row jotdrop-expires-row" });
    row.createSpan({ text: t("label_expires"), cls: "jotdrop-edit-label" });
    const dateInput = row.createEl("input", { cls: "jotdrop-edit-expires", attr: { type: "date" } });
    if (this.state.expires) dateInput.value = this.state.expires;
    row.createSpan({ text: t("label_warn"), cls: "jotdrop-edit-label" });
    const warnSelect = row.createEl("select", { cls: "dropdown jotdrop-edit-warn" });
    warnSelect.createEl("option", { value: "", text: t("warn_none") });
    for (const option of WARN_OPTIONS) warnSelect.createEl("option", { value: option.key, text: t(`warn_${option.key}`) });
    warnSelect.value = this.warnChoice;
    const clear = row.createEl("button", { cls: "jotdrop-edit-linkbtn", text: t("action_clear_expires") });
    parent.createDiv({ cls: "jotdrop-edit-hint", text: t("expires_hint") });
    const apply = voidAsync(async () => {
      this.warnChoice = warnSelect.value;
      const expires = dateInput.value.trim() || null;
      if (!expires) return;
      const reminder = warnReminder(expires, warnSelect.value);
      this.state.expires = expires;
      if (reminder) {
        this.state.reminder = reminder;
        this.state.reminderRepeat = null;
        this.state.reminderUntil = null;
        this.state.reminderLimit = null;
      }
      const written = await this.changeMeta({
        expires,
        labels: withPaperDrawer(this.noteLabels()),
        ...(reminder ? { reminder, reminderRepeat: null, reminderUntil: null, reminderLimit: null } : {}),
      });
      // Shows the new reminder in its own field and resets the repeat picker.
      if (written && reminder) this.renderControls(parent);
    });
    dateInput.addEventListener("change", apply);
    warnSelect.addEventListener("change", apply);
    clear.addEventListener("click", () => {
      dateInput.value = "";
      this.state.expires = null;
      void this.changeMeta({ expires: null });
    });
  }

  private renderChips(): void {
    if (!this.chipsEl) return;
    this.chipsEl.empty();
    for (const tag of this.state.tags) {
      const chip = this.chipsEl.createSpan({ cls: "jotdrop-edit-chip" });
      chip.createSpan({ text: `#${tag}` });
      const x = chip.createSpan({ cls: "jotdrop-edit-chip-x", text: "×" });
      x.addEventListener("click", () => {
        this.state.tags = this.state.tags.filter((t) => t !== tag);
        this.renderChips();
      });
    }
    // Keep the input at the end of the chips container after re-render.
    if (this.tagInputEl) this.chipsEl.appendChild(this.tagInputEl);
  }

  /** A link to another note at the caret (in a table, in the open cell): one step for Undo. */
  private insertLinkAtCursor(linkPath: string): void {
    this.editor?.insertText(`[[${linkPath}]]`);
  }

  /**
   * Embed lines are not in the text field (they are re-added on save), so they show here: the first photo
   * (or else the first sound) as a big preview, and every embed as a chip with a cross to take it off.
   */
  protected renderAttachments(parent: HTMLElement): void {
    if (this.state.embedLines.length === 0) return;
    const names = this.state.embedLines.map((line) => extractEmbedBasename(line));
    const preview = names.find((name) => name && fileKind(name) === "image") ?? names.find((name) => name && fileKind(name) === "audio");
    if (preview) this.renderEmbedThumbnail(parent, preview);
    const row = parent.createDiv({ cls: "jotdrop-edit-files" });
    this.state.embedLines.forEach((line, index) => {
      const name = names[index];
      if (!name) return;
      renderFileChip(this.plugin, row, this.noteFile, name, {
        // A photo opens in the lightbox, like the big preview; anything else in its own app.
        open: fileKind(name) === "image" ? () => this.openImage(name) : undefined,
        remove: () => {
          this.state.embedLines.splice(index, 1);
          if (isFileEmbed(name)) this.removedFiles.push(name);
          this.attachmentHint = null;
          this.buildLayout();
        },
      });
    });
  }

  private openImage(basename: string): void {
    const resolved = this.resolveAttachment(basename);
    if (!resolved) return;
    const editDrawing = isDrawingName(basename) ? () => void this.editDrawing(basename, resolved.vaultPath) : null;
    new LightboxModal(this.app, this.plugin, this.noteFile, resolved.resourcePath, resolved.file, resolved.vaultPath, editDrawing).open();
  }

  /** Saves picked, dropped or pasted files as attachments of this note and saves the note right away, like a drawing. */
  protected async addFiles(files: File[]): Promise<void> {
    const names = await this.plugin.saveAttachedFiles(this.noteFile, files);
    if (!names.length) return;
    this.state.embedLines.push(...names.map((name) => `![[${name}]]`));
    await this.persist();
    this.buildLayout();
  }

  /** A photo as a thumbnail, or a sound as a player, at the top of the modal. */
  private renderEmbedThumbnail(parent: HTMLElement, basename: string): void {
    // On mobile, adapter URLs for dot-folders can be expensive or unreliable to
    // reconstruct. Prefer the exact path that already rendered successfully in
    // the grid for the initially opened card, then use normal resolution for
    // keyboard/swipe navigation to another card.
    const resolved = this.attachmentHint?.notePath === this.noteFile.path && this.attachmentHint.vaultPath.split("/").pop() === basename
      ? {
          resourcePath: this.attachmentHint.resourcePath,
          file: this.attachmentHint.file,
          vaultPath: this.attachmentHint.vaultPath,
          fallbacks: [...this.attachmentHint.fallbacks],
        }
      : this.resolveAttachment(basename);
    if (!resolved) return;

    if (fileKind(basename) === "audio") {
      const wrap = parent.createDiv({ cls: "jotdrop-edit-audio" });
      const audio = wrap.createEl("audio");
      audio.controls = true;
      audio.src = resolved.resourcePath;
      audio.preload = "metadata";
      const audioFallbacks = [...resolved.fallbacks];
      audio.addEventListener("error", () => {
        const next = audioFallbacks.shift();
        if (next) audio.src = next.resourcePath;
        else wrap.remove();
      });
      return;
    }

    const wrap = parent.createDiv({ cls: "jotdrop-edit-thumbnail" });
    const img = wrap.createEl("img");
    let current = resolved;
    const fallbacks = [...resolved.fallbacks];
    img.src = current.resourcePath;
    img.alt = "";
    img.addEventListener("error", () => {
      const next = fallbacks.shift();
      if (next) {
        current = { resourcePath: next.resourcePath, file: null, vaultPath: next.vaultPath, fallbacks: [] };
        img.src = next.resourcePath;
      } else {
        wrap.remove();
      }
    });
    wrap.addEventListener("click", () => {
      const editDrawing = isDrawingName(basename)
        ? () => void this.editDrawing(basename, current.vaultPath)
        : null;
      new LightboxModal(
        this.app,
        this.plugin,
        this.noteFile,
        current.resourcePath,
        current.file,
        current.vaultPath,
        editDrawing,
      ).open();
    });
  }

  /** Opens the lines of an existing drawing to draw on; saving makes a new file that takes its place in this note. */
  private async editDrawing(basename: string, vaultPath: string): Promise<void> {
    const drawing = await readDrawingAt(this.app, vaultPath);
    if (!drawing) { new Notice(t("drawing_not_editable")); return; }
    new DrawingModal(this.app, drawing, (png) => this.addDrawing(png, basename)).open();
  }

  /**
   * Saves a drawing as a new file in the attachments folder and puts its embed in this note, saved right away.
   * With [replaces] the embed of that earlier drawing is pointed at the new file; the earlier picture stays.
   */
  protected async addDrawing(png: Uint8Array, replaces?: string): Promise<void> {
    const basename = await saveDrawingFile(this.plugin, png, this.noteFile);
    const index = replaces ? this.state.embedLines.findIndex((line) => extractEmbedBasename(line) === replaces) : -1;
    if (index >= 0) this.state.embedLines[index] = `![[${basename}]]`;
    else this.state.embedLines.push(`![[${basename}]]`);
    if (!(await this.persist())) throw new Error(t("notice_save_failed", basename));
    this.attachmentHint = null;
    this.buildLayout();
  }

  private resolveAttachment(
    basename: string,
  ): { resourcePath: string; file: TFile | null; vaultPath: string; fallbacks: { resourcePath: string; vaultPath: string }[] } | null {
    const candidates = this.plugin.resolveAssetCandidates(this.noteFile, basename);
    if (candidates.length === 0) return null;
    const [first, ...rest] = candidates;
    return {
      resourcePath: first.file
        ? this.app.vault.getResourcePath(first.file)
        : this.app.vault.adapter.getResourcePath(first.vaultPath),
      file: first.file,
      vaultPath: first.vaultPath,
      fallbacks: rest.map((c) => ({
        resourcePath: c.file
          ? this.app.vault.getResourcePath(c.file)
          : this.app.vault.adapter.getResourcePath(c.vaultPath),
        vaultPath: c.vaultPath,
      })),
    };
  }

  private askAi(kind: "rewrite" | "checklist"): void {
    // A table cell that is still open goes into the text first.
    this.editor?.flush();
    if (!this.state.body.trim()) { new Notice(t("notice_ai_write_first")); return; }
    const title = this.state.title;
    new AskJotDropModal(this.app, this.plugin, {
      editor: {
        title, text: this.state.body, kind,
        use: (answer, replace) => {
          const editor = this.editor;
          if (!editor) return;
          // One replacement in the editor, so Undo brings the text from before the answer back. The focus stays in
          // the Ask JotDrop window, which closes itself.
          const draft = draftAnswer(title, editor.getValue(), answer, replace);
          editor.replace({ from: 0, to: editor.getValue().length, insert: draft, selFrom: draft.length }, false);
          new Notice(t("notice_ai_save_to_keep"));
        },
      },
      openNote: () => {},
    }).open();
  }

  protected async save(): Promise<void> {
    // Large files and link previews take a while: a second press must not save twice.
    if (this.saving) return;
    this.saving = this.saveBtn.disabled = true;
    if (await this.persist()) this.close();
    else this.saving = this.saveBtn.disabled = false;
  }

  /** Writes the current state to the file without closing (also used by [navigate]). */
  protected async persist(): Promise<boolean> {
    // A table cell that is still open goes into the text first.
    this.editor?.flush();
    const file = this.noteFile;
    try {
      const embedsChanged =
        this.state.embedLines.length !== this.originalEmbeds.length ||
        this.state.embedLines.some((e, i) => e !== this.originalEmbeds[i]);
      const bodyChanged =
        this.state.body !== this.originalBody ||
        this.state.title !== this.originalTitle ||
        embedsChanged;
      await updateMeta(this.app, file, {
        color: this.state.color,
        tags: this.state.tags,
        ...(this.plugin.cloud?.spaceOf(file.path) ? {} : {
          pinned: this.state.pinned,
          reminder: this.state.reminder,
          reminderRepeat: this.state.reminder ? this.state.reminderRepeat : null,
          reminderUntil: this.state.reminder ? this.state.reminderUntil : null,
          reminderLimit: this.state.reminder ? this.state.reminderLimit : null,
        }),
      });
      if (bodyChanged) {
        // Re-read so our new frontmatter is preserved
        const current = await this.app.vault.read(file);
        const fmMatch = current.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
        const fm = fmMatch ? fmMatch[0] : "";
        // Re-attach the title as the leading `# heading`; empty title → none.
        // Hashtags the user typed or that were already in the note are kept: they are deliberate Obsidian tags.
        const merged = joinHeadingTitle(this.state.title, this.state.body, this.titleLevel);
        const combined = combineBodyAndEmbeds(merged, this.state.embedLines);
        const newContent = `${fm}${combined.replace(/^\n+/, "")}`;
        await this.app.vault.modify(file, newContent);
      }
      this.originalTitle = this.state.title;
      this.originalBody = this.state.body;
      this.originalEmbeds = [...this.state.embedLines];
      this.originalTags = [...this.state.tags];
      const removed = this.removedFiles.filter((name) => !this.state.embedLines.some((line) => extractEmbedBasename(line) === name));
      this.removedFiles = [];
      void this.plugin.trashUnusedAttachments(file, removed);
      new Notice(t("notice_saved", file.basename));
      this.plugin.refreshViews();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(t("notice_save_failed", message));
      return false;
    }
  }

  onClose(): void {
    if (this.escapeScope) this.app.keymap.popScope(this.escapeScope);
    this.escapeScope = null;
    if (this.file) this.plugin.cloud?.endEdit(this.file.path);
    this.formatBar?.destroy();
    this.formatBar = null;
    this.editor?.destroy();
    this.editor = null;
    this.footerEl = null;
    this.cleanupKeyboard?.();
    this.cleanupKeyboard = null;
    this.contentEl.empty();
  }
}

// The Markdown switch of the edit window, kept on this device (the web app keeps it per browser).
const EDITOR_MODE = "jotdrop-editor-mode";
// Whether the checked items of a note are folded is kept on this device, by the note's path: only notes that differ
// from the usual, which is open, and the 300 folded last (as the web app, design checklists-77-v2, part 25).
const FOLDED_NOTES = "jotdrop-checked-folded";
const FOLDED_MAX = 300;

function foldedNotes(app: App): string[] {
  const kept: unknown = app.loadLocalStorage(FOLDED_NOTES);
  return Array.isArray(kept) ? (kept as unknown[]).filter((path): path is string => typeof path === "string") : [];
}

function keepFolded(app: App, path: string, folded: boolean): void {
  const others = foldedNotes(app).filter((own) => own !== path);
  app.saveLocalStorage(FOLDED_NOTES, folded ? [...others, path].slice(-FOLDED_MAX) : others);
}

/** Files that were pasted without text (a screenshot); a paste with text (from Word or a web page) stays a text paste. */
function pastedFiles(e: ClipboardEvent): File[] {
  return e.clipboardData && !Array.from(e.clipboardData.types).includes("text/plain") ? Array.from(e.clipboardData.files) : [];
}

/** What the editor calls its parts, in the language of Obsidian. */
function editorLabels(): BodyEditorLabels {
  return {
    note: t("editor_note"),
    placeholder: t("editor_placeholder"),
    done: t("editor_task_done"),
    table: t("table_title"),
    keys: t("editor_keys"),
    drag: t("list_drag"),
    deleteItem: t("list_delete_item"),
    addItem: t("list_add_item"),
    checkedItems: (count) => t(count === 1 ? "list_checked_item" : "list_checked_items", String(count)),
    showChecked: t("list_show_checked"),
    hideChecked: t("list_hide_checked"),
    grid: {
      table: t("table_title"),
      cell: (row: number, column: number) => (row === 0 ? t("table_cell_header", String(column + 1)) : t("table_cell", String(row), String(column + 1))),
      typeAbove: t("table_type_above"),
      typeBelow: t("table_type_below"),
    },
  };
}

/**
 * Suggest modal with autocomplete from all markdown files in the vault.
 * Returns the chosen path (without .md) via callback.
 */
export class InsertLinkModal extends SuggestModal<TFile> {
  private onPick: (linkPath: string) => void;

  constructor(app: App, onPick: (linkPath: string) => void) {
    super(app);
    this.onPick = onPick;
    this.setPlaceholder(t("link_picker_placeholder"));
  }

  getSuggestions(query: string): TFile[] {
    const q = query.toLowerCase().trim();
    const files = this.app.vault.getMarkdownFiles();
    if (!q) return files.slice(0, 50);
    return files
      .filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      .slice(0, 50);
  }

  renderSuggestion(value: TFile, el: HTMLElement): void {
    el.createDiv({ text: value.basename });
    el.createDiv({ cls: "jotdrop-suggest-path", text: value.path });
  }

  onChooseSuggestion(item: TFile): void {
    // Obsidian convention: link with the basename if it is unique, otherwise the path without .md.
    const matches = this.app.vault.getMarkdownFiles().filter((f) => f.basename === item.basename);
    const linkPath = matches.length === 1 ? item.basename : item.path.replace(/\.md$/, "");
    this.onPick(linkPath);
  }
}

/** True when the event target is a text-editing element (input/textarea/contenteditable). */
function isTextFieldElement(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;
  // An event from inside the note editor arrives with the editor's own element as its target (a shadow root).
  return target instanceof HTMLElement && (target.isContentEditable || target.classList.contains("jd-editor-host"));
}

/**
 * Splits a note body into an explicit title (the first `# heading` line) and
 * the rest. If the first non-blank line is not a heading, the title is empty
 * and the whole text stays as the body — the card then derives a title from the
 * first words of the body (the long-standing fallback behavior, kept intact).
 */
export function splitHeadingTitle(text: string): { title: string; body: string; level: number } {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  const heading = i < lines.length ? lines[i].match(/^(#{1,6})\s+(.*\S)\s*$/) : null;
  if (!heading) return { title: "", body: text, level: 1 };
  const body = lines.slice(i + 1).join("\n").replace(/^\n+/, "");
  return { title: heading[2].trim(), body, level: heading[1].length };
}

/**
 * Re-joins an explicit title and body. An empty title yields the body only (no
 * heading), so the card falls back to auto-deriving its title. [level] keeps
 * the original heading depth on round-trip — saving a `## title` note must not
 * silently demote it to `#`.
 */
export function joinHeadingTitle(title: string, body: string, level = 1): string {
  const t = title.trim();
  const b = body.replace(/^\n+/, "").replace(/\n+$/, "");
  if (!t) return b;
  const marker = "#".repeat(Math.min(Math.max(level, 1), 6));
  return b ? `${marker} ${t}\n\n${b}` : `${marker} ${t}`;
}

const EMBED_LINE_REGEX = /^\s*(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\))\s*$/;

/**
 * Gets the filename from either an Obsidian embed (`![[path/name.jpg|alias]]`)
 * or a standard Markdown image (`![alt](path/name.jpg "title")`). The grid
 * accepts both forms, so the opened editor must do the same or mobile users can
 * see a thumbnail on the card that disappears as soon as they open it.
 */
function extractEmbedBasename(line: string): string | null {
  const wiki = line.match(/!\[\[([^\]|]+?)(?:\|[^\]]*)?\]\]/);
  const standard = line.match(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
  const target = (wiki?.[1] ?? standard?.[1])?.trim();
  if (!target) return null;
  const withoutQuery = target.split(/[?#]/, 1)[0];
  return withoutQuery.split("/").pop() || null;
}

/**
 * Splits the body into text (without embed-only lines) and the embed lines separately.
 * Keeps blank-line structure intact but collapses consecutive blank lines that
 * result from filtering out an embed.
 */
export function splitBodyAndEmbeds(body: string): { textPart: string; embeds: string[] } {
  const embeds: string[] = [];
  const kept: string[] = [];
  for (const line of body.split("\n")) {
    if (EMBED_LINE_REGEX.test(line)) {
      embeds.push(line.trim());
    } else {
      kept.push(line);
    }
  }
  const cleaned: string[] = [];
  let prevBlank = false;
  for (const line of kept) {
    const blank = line.trim() === "";
    if (blank && prevBlank) continue;
    cleaned.push(line);
    prevBlank = blank;
  }
  while (cleaned.length > 0 && cleaned[0].trim() === "") cleaned.shift();
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].trim() === "") cleaned.pop();
  return { textPart: cleaned.join("\n"), embeds };
}

export function combineBodyAndEmbeds(bodyText: string, embedLines: string[]): string {
  if (embedLines.length === 0) return bodyText;
  const body = bodyText.replace(/\n+$/, "");
  if (body === "") return embedLines.join("\n");
  return `${body}\n\n${embedLines.join("\n")}`;
}
