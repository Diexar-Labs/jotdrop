import { App, ItemView, Menu, Modal, Notice, Platform, Scope, TFile, WorkspaceLeaf, normalizePath, setIcon } from "obsidian";
import { PAPER_DRAWER, drawerLabel, drawerName, inDrawer, isPaperDrawer } from "../cloud/shared/paper.mjs";
import { cardPreview, tagOnly } from "../cloud/shared/card-preview.mjs";
import { cardTable } from "../cloud/shared/format-dom.mjs";
import { textDirection } from "../cloud/shared/format.mjs";
import { cardDrag } from "../cloud/shared/card-drag.mjs";
import { watchFocusRing } from "./focusRing";
import { type PreviewRow, type Side, checklistPreviewRows, plainPreviewRows, previewPlain, wrapTaskText } from "./metadata";
import type JotDropPlugin from "./main";
import { ANDROID_APP } from "./otherDevices";
import { QuickCaptureModal } from "./capture";
import { AttachmentPreviewHint, EditNoteModal } from "./edit";
import { DrawingModal, saveDrawingFile } from "./drawing";
import { drawingEmbedBeforeImage, drawingTitle } from "./excalidraw";
import { collectEmbedBasenames, fileKind, isFileEmbed, renderFileChip } from "./fileKinds";
import { LOGO_ICON } from "./logo";
import { FolderPickerModal } from "./folderPicker";
import { TagPickerModal, TagItem } from "./tagPicker";
import { ConfirmModal } from "./confirmModal";
import { attachLongPress, cancelLongPress } from "./longPress";
import { VoiceMemoRecorder, RecordResult } from "./recorder";
import { LocalOcr } from "./ocr";
import {
  colorLabel,
  COLOR_NAMES,
  ColorName,
  DEFAULT_META,
  formatChangedAgo,
  formatExpiresBadge,
  formatReminderShort,
  formatRepeatShort,
  NoteMeta,
  parseReminderMs,
  readMeta,
  checklistBody,
  checklistToGlyphs,
  plainPreviewText,
  renderInlinePreview,
  stripFrontmatter,
  tickChecklistItem,
  updateMeta,
} from "./metadata";
import { discoverLabels, assignLabel, removeLabel, createLabel as managerCreateLabel, renameLabel as managerRenameLabel, deleteLabel as managerDeleteLabel, LabelInfo } from "./labelManager";
import { voidAsync } from "./asyncUtil";
import { ConflictReviewModal, MissingReviewModal, NoteHistoryModal } from "./cloudReview";
import { HOLD_APPS, goingOnHold, noticeShown, waitUntil } from "./syncHold";
import { EndListLinkModal, NoteLinkModal } from "./noteLink";
import { SharedGroupsModal, restartText } from "./cloud";
import { AskJotDropModal, type AskOptions, addAskButton } from "./askJotDrop";
import { DuplicatesModal, addDuplicatesButton } from "./duplicates";
import { setToolbarButton } from "./toolbarButton";
import { aiFileKinds } from "./ai";
import { betweenRank, rankForManualOrder, respaceRanks } from "./manualOrder";
import { t } from "./i18n";

export const VIEW_TYPE_JOTDROP = "jotdrop-view";

const TITLE_MAX_WORDS = 10;
const PREVIEW_MAX_WORDS = 25;
const TITLE_MAX_CHARS = 80;
const PREVIEW_MAX_CHARS = 240;
const LINK_CHIPS_VISIBLE = 3;
const CARD_CHIPS_VISIBLE = 4;
// Like the website: more than three files on a card become "+ N files".
const FILE_CHIPS_VISIBLE = 3;
// The pen's jotdrop-draw animation in styles.css.
const STRIKE_MS = 350;
// A paper tray for the Paper drawer label; "archive" already means the Archive here.
const PAPER_DRAWER_ICON = "inbox";
const TAG_CHIPS_TOP_N = 8;
// Cards are rendered in windows of this size; an IntersectionObserver sentinel
// appends the next window when the user scrolls near the bottom. Keeps the DOM
// small on large vaults — full up-front rendering made mobile scrolling stutter.
const RENDER_CHUNK = 60;
// Must match the flex gap of .jotdrop-grid-inner / .jotdrop-grid-col in styles.css.
const GRID_GAP = 12;
// One section of the board (pinned, the rest, or a label's archived notes): its row of columns and the cards drawn in it,
// in board order.
interface BoardSection {
  inner: HTMLElement;
  cols: HTMLElement[];
  cards: HTMLElement[];
}
type BoardPart = "pinned" | "rest" | "archive";
const SEARCH_DEBOUNCE_MS = 120;
// Playful details from design A (Eric, 27 Oct), as on the website. A note made in the last
// minute drops onto the board the first time it shows up, and gets a "Sealed" stamp once the
// cloud holds it. Each moment lasts this long; a render meanwhile plays the rest of it.
const FRESH_MS = 60_000;
const DROP_MS = 420;
const PIN_MS = 450;
const STAMP_MS = 1800;

// A paper card sits a little askew, always at the same angle for the same note.
const TILT_ANGLES = [-0.6, -0.35, 0.3, 0.5, -0.15, 0.2];
function tiltFor(path: string): string {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return `${TILT_ANGLES[Math.abs(hash) % TILT_ANGLES.length]}deg`;
}

// Extension-filtered (cloud/shared/filekinds.json): otherwise a `![[memo.m4a]]` ends up
// in image detection and the card thumbnail slot reserves space for an image that never loads.
function findEmbeddedImageBasenames(content: string): string[] {
  return collectEmbedBasenames(content, (n) => fileKind(n) === "image");
}

function findEmbeddedAudioBasenames(content: string): string[] {
  return collectEmbedBasenames(content, (n) => fileKind(n) === "audio");
}

/** Every attached file (photo, sound, pdf, anything) — used by the delete flow for refcount + cleanup. */
function findEmbeddedAttachmentBasenames(content: string): string[] {
  return collectEmbedBasenames(content, isFileEmbed);
}

/** The files on a card other than photos and sounds: they show as chips with name and size, like the website. */
function findEmbeddedDocumentBasenames(content: string): string[] {
  return collectEmbedBasenames(content, (n) => isFileEmbed(n) && fileKind(n) !== "image" && fileKind(n) !== "audio");
}

/** Frontmatter tags plus inline `#hashtags`, as Obsidian's tag pane counts them. */
function cardTags(meta: { tags: string[]; inlineTags: string[] }): string[] {
  return [...meta.tags, ...meta.inlineTags];
}

function formatMemoDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatStamp(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

interface CardData {
  file: TFile;
  content: string;
  meta: NoteMeta;
  archived: boolean;
  /** The note is an Excalidraw drawing: its text is data, not words. */
  isDrawing?: boolean;
}

interface AttachmentResource {
  resourcePath: string;
  file: TFile | null;
  vaultPath: string;
  /** Alternative locations to try when the primary path 404s (img.onerror). */
  fallbacks: { resourcePath: string; vaultPath: string }[];
}

// Labels for one note, or for every chosen note: a ticked label is one they all have.
class LabelPickerModal extends Modal {
  private files: TFile[];
  private plugin: JotDropPlugin;
  private items: { name: string; isLocal: boolean }[] = [];
  private checked: Set<string> = new Set();
  private originalChecked: Set<string> = new Set();
  private listEl!: HTMLElement;
  private searchEl!: HTMLInputElement;
  private newLabelEl!: HTMLInputElement;
  private saveBtn!: HTMLButtonElement;
  private cancelBtn!: HTMLButtonElement;
  private createBtn!: HTMLButtonElement;
  private saving = false;
  private query = "";

  constructor(app: App, plugin: JotDropPlugin, files: TFile[]) {
    super(app);
    this.plugin = plugin;
    this.files = files;
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this;
    titleEl.setText(t("label_picker_title"));
    contentEl.addClass("jotdrop-labelpicker");

    this.searchEl = contentEl.createEl("input", {
      cls: "jotdrop-labelpicker-search",
      attr: { type: "search", placeholder: t("label_picker_search") },
    });
    this.searchEl.addEventListener("input", () => {
      this.query = this.searchEl.value.toLowerCase().trim();
      this.renderList();
    });

    this.listEl = contentEl.createDiv({ cls: "jotdrop-labelpicker-list" });

    await this.loadItems();

    const newWrap = contentEl.createDiv({ cls: "jotdrop-labelpicker-new" });
    this.newLabelEl = newWrap.createEl("input", {
      cls: "jotdrop-edit-taginput",
      attr: { type: "text", placeholder: t("label_picker_new") },
    });
    this.newLabelEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void this.createNewLabel();
      }
    });
    this.createBtn = newWrap.createEl("button", { text: t("label_create") });
    this.createBtn.addEventListener("click", () => void this.createNewLabel());

    const footer = contentEl.createDiv({ cls: "jotdrop-labelpicker-footer" });
    this.saveBtn = footer.createEl("button", {
      text: t("action_save"),
      cls: "mod-cta",
    });
    this.saveBtn.addEventListener("click", () => void this.save());
    this.cancelBtn = footer.createEl("button", {
      text: t("action_cancel"),
    });
    this.cancelBtn.addEventListener("click", () => { if (!this.saving) this.close(); });

    window.setTimeout(() => this.searchEl.focus(), 0);
  }

  private async loadItems(): Promise<void> {
    const discovered = await discoverLabels(
      this.app,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
    );
    const local = this.plugin.labels.names();
    const seen = new Set<string>();
    const merged: { name: string; isLocal: boolean }[] = [];
    for (const name of local) {
      if (!seen.has(name.toLowerCase())) {
        merged.push({ name, isLocal: true });
        seen.add(name.toLowerCase());
      }
    }
    for (const d of discovered) {
      if (!seen.has(d.name.toLowerCase())) {
        merged.push({ name: d.name, isLocal: false });
        seen.add(d.name.toLowerCase());
      }
    }
    this.items = merged.sort((a, b) => a.name.localeCompare(b.name));

    const sets = this.files.map((file) => new Set(readMeta(this.app, file).labels.map((l) => l.toLowerCase())));
    this.checked = new Set([...(sets[0] ?? [])].filter((name) => sets.every((set) => set.has(name))));
    this.originalChecked = new Set(this.checked);

    this.renderList();
  }

  private renderList(): void {
    this.listEl.empty();
    const filtered = this.query
      ? this.items.filter((i) => i.name.toLowerCase().includes(this.query))
      : this.items;

    if (filtered.length === 0) {
      this.listEl.createDiv({
        cls: "jotdrop-labelpicker-empty",
        text: t("label_picker_empty"),
      });
      return;
    }

    for (const item of filtered) {
      const isChecked = this.checked.has(item.name.toLowerCase());
      const row = this.listEl.createEl("label", {
        cls: `jotdrop-labelpicker-row${isChecked ? " is-selected" : ""}`,
      });
      const check = row.createEl("input", { attr: { type: "checkbox" } });
      check.checked = isChecked;
      check.disabled = this.saving;
      row.createSpan({ cls: "jotdrop-labelpicker-name", text: item.name });

      check.addEventListener("change", () => {
        const lower = item.name.toLowerCase();
        if (check.checked) this.checked.add(lower);
        else this.checked.delete(lower);
        row.classList.toggle("is-selected", check.checked);
      });
    }
  }

  private async createNewLabel(): Promise<void> {
    if (this.saving) return;
    const name = this.newLabelEl.value.trim();
    if (!name) return;
    if (this.items.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
      new Notice(t("notice_target_exists"));
      return;
    }
    this.setBusy(true);
    try {
    const result = await managerCreateLabel(
      this.app,
      name,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
      this.plugin.labels.names(),
    );
    if (!result.success) {
      new Notice(result.error ?? t("notice_error", "Could not create label"));
      return;
    }
    await this.plugin.labels.change([{ op: "add", name, hard: true }]);
    this.items.push({ name, isLocal: true });
    this.items.sort((a, b) => a.name.localeCompare(b.name));
    this.checked.add(name.toLowerCase());
    this.newLabelEl.value = "";
    this.query = "";
    this.searchEl.value = "";
    this.renderList();
    } catch (err) {
      new Notice(t("notice_error", err instanceof Error ? err.message : String(err)));
    } finally {
      this.setBusy(false);
    }
  }

  private setBusy(busy: boolean): void {
    this.saving = busy;
    this.saveBtn.disabled = busy;
    this.cancelBtn.disabled = busy;
    this.createBtn.disabled = busy;
    this.searchEl.disabled = busy;
    this.newLabelEl.disabled = busy;
    this.renderList();
  }

  private async save(): Promise<void> {
    if (this.saving) return;
    this.setBusy(true);

    let errorMsg: string | null = null;
    const left: string[] = [];
    try {
      for (const name of this.checked) {
        if (!this.originalChecked.has(name)) {
          const item = this.items.find((i) => i.name.toLowerCase() === name);
          if (item) {
            for (const file of this.files) {
              try {
                await assignLabel(this.app, file, item.name);
              } catch (err) {
                errorMsg = err instanceof Error ? err.message : String(err);
              }
            }
          }
        }
      }
      for (const name of this.originalChecked) {
        if (!this.checked.has(name)) {
          const item = this.items.find((i) => i.name.toLowerCase() === name);
          if (item) {
            for (const file of this.files) {
              try {
                left.push(...await removeLabel(this.app, file, item.name));
              } catch (err) {
                errorMsg = err instanceof Error ? err.message : String(err);
              }
            }
          }
        }
      }
      // A label taken off its last card stays in the list (R2).
      await this.plugin.labels.keep(left);
    } finally {
      this.setBusy(false);
    }

    if (errorMsg) {
      new Notice(t("notice_error", errorMsg));
      this.plugin.refreshViews();
      return;
    }

    this.plugin.refreshViews();
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Every label with the words Rename and Delete beside it, as "Edit labels" in the web app. The view does the work. */
class EditLabelsModal extends Modal {
  private listEl!: HTMLElement;
  private statusEl!: HTMLElement;

  constructor(app: App, private labels: () => LabelInfo[], private rename: (name: string) => void, private remove: (name: string) => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t("label_edit_title"));
    this.contentEl.createEl("p", { text: t("label_edit_hint") });
    this.listEl = this.contentEl.createDiv({ cls: "jotdrop-labelpicker-list" });
    this.statusEl = this.contentEl.createDiv({ attr: { role: "status" } });
    this.render();
  }

  /** The labels as they are now. */
  render(): void {
    this.statusEl.empty();
    this.listEl.empty();
    const labels = this.labels();
    if (!labels.length) this.listEl.createDiv({ text: t("label_empty") });
    // Without a number, as in the web app: archived notes change too and are not in it, so "0" beside Delete would mislead.
    for (const { name } of labels) {
      const row = this.listEl.createDiv({ cls: "jotdrop-labeledit-row" });
      row.createSpan({ cls: "jotdrop-labeledit-name", text: name });
      const button = (text: string, label: string, run: (name: string) => void): HTMLElement => {
        const el = row.createEl("button", { text, attr: { type: "button", "aria-label": `${label}: ${name}` } });
        el.addEventListener("click", () => run(name));
        return el;
      };
      button(t("label_edit_rename"), t("label_rename"), this.rename);
      button(t("label_edit_delete"), t("label_delete"), this.remove).addClass("mod-warning");
    }
  }

  /** Every note with the label is written, which takes a while with many notes. */
  busy(): void {
    this.statusEl.setText(t("label_edit_busy"));
    this.listEl.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class JotDropView extends ItemView {
  plugin: JotDropPlugin;
  private gridEl!: HTMLElement;
  private searchEl!: HTMLInputElement;
  private filterBarEl!: HTMLElement;
  /** The chips of the filter bar, and the button behind which the ones that do not fit wait. */
  private filterListEl: HTMLElement | null = null;
  private filterMoreEl: HTMLElement | null = null;
  /** Every chip is shown, on as many lines as it takes. */
  private filtersOpen = false;
  private normalToolbarEl!: HTMLElement;
  private selectionToolbarEl!: HTMLElement;
  private selectionCountEl!: HTMLElement;
  private selectAllBtn!: HTMLButtonElement;
  private selectionColorBtn!: HTMLButtonElement;
  private selectionLabelsBtn!: HTMLButtonElement;
  private selectionArchiveBtn!: HTMLButtonElement;
  private selectionDeleteBtn!: HTMLButtonElement;
  private labelBtnEl!: HTMLButtonElement;
  /** Above the archive and the trash: what this is, and the way back to the notes. */
  private placeBarEl!: HTMLElement;
  private placeTextEl!: HTMLElement;
  private conflictBarEl!: HTMLElement;
  private cloudLineEl: HTMLElement | null = null;
  /** Someone asked to start this cloud over, and that waits 7 days: stays until cancelled, finished or put away. */
  private restartBarEl: HTMLElement | null = null;
  /** Sync on hold: the notice before the pause, or the line that stays while this device is on hold. */
  private holdBarEl: HTMLElement | null = null;
  /** Notes that are gone from this device and wait in the cloud for an answer. */
  private missingBarEl: HTMLElement | null = null;
  /** One closable card about the Android app, for whoever does not have it. */
  private phoneCardEl: HTMLElement | null = null;
  private phoneCardWanted = false;
  private offCloud: (() => void) | null = null;
  // Like the web app and Android: the board shows the notes, the archive or the trash (<notes folder>/Trash).
  private place: "notes" | "archive" | "trash" = "notes";
  private query = "";
  private selectedTags = new Set<string>();
  private selectedLabels = new Set<string>();
  private allLabels: { name: string; count: number }[] = [];
  private labelEditor: EditLabelsModal | null = null;
  private selectionMode = false;
  private selectedPaths = new Set<string>();
  private lastCards: CardData[] = [];
  private renderGeneration = 0;
  private lastFiltered: CardData[] = [];
  private micBtnEl: HTMLButtonElement | null = null;
  private recorder: VoiceMemoRecorder | null = null;
  private ocr: LocalOcr;
  // Windowed rendering state. renderLimit survives re-renders (selection
  // toggles, external modifies) so the scroll position is not thrown away;
  // it resets to one chunk whenever the filter set changes.
  private renderLimit = RENDER_CHUNK;
  private sentinelObserver: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastColumnCount = 0;
  private resizeTimer: number | null = null;
  // A board in a tab that is not in front has width 0; it is drawn again when it shows, and only if something changed.
  private dirtyHidden = false;
  // The sections of the last render, so a new column count only moves the drawn cards (moveCards).
  private layout: Partial<Record<BoardPart, BoardSection>> | null = null;
  private moveFrame: number | null = null;
  private searchTimer: number | null = null;
  // Manual order (#177): dragging a card onto another card, and the board drawn again once a press or drag is over.
  private cardDragging: ReturnType<typeof cardDrag> | null = null;
  private renderLater: number | null = null;
  // Playful moments: every path shown so far, notes that just dropped in (until the cloud
  // seals them), notes the cloud just sealed, and the pin pressed last.
  private seenPaths = new Set<string>();
  private hasRendered = false;
  private freshAt = new Map<string, number>();
  private cardPreviews: { fit(): void; destroy(): void }[] = [];
  private sealedAt = new Map<string, number>();
  private pinnedAt: { path: string; at: number } | null = null;
  // The audio player on a card draws its speed menu and, on the desktop, its volume slider itself, so the board cannot
  // see them (Diexar-Labs/joplin-plugin-jotdrop#52). A player counts as open from a press on it until that press has
  // done its job; the next press elsewhere on the board only closes it.
  private openPlayer: HTMLAudioElement | null = null;
  // The same for a menu of the board (Obsidian's own Menu): a press beside it, or on the button that opened it, only
  // closes it; no note opens and the button does not open it again (as Joplin 1.8.1 and the web app, #88).
  private openMenu: Menu | null = null;
  // The press that closes a player or a menu: it does nothing else.
  private closingPress = false;
  // A photo's size from an earlier render. A lazy photo has no height until it loads, so above the screen it stayed flat
  // and the board came back from a note too high (as Joplin 1.9.1). A photo seen before keeps its size from the start.
  private photoSizes = new Map<string, [number, number]>();
  // The height of each card at the last render, by path, and the card width it was measured at (rememberCardHeights).
  private cardHeights = new Map<string, number>();
  private cardHeightsWidth = 0;
  private toTopEl!: HTMLButtonElement;
  private searchClearEl!: HTMLButtonElement;

  constructor(leaf: WorkspaceLeaf, plugin: JotDropPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.ocr = new LocalOcr(this.app, plugin.manifest.dir ?? normalizePath(`${this.app.vault.configDir}/plugins/${plugin.manifest.id}`));
  }

  getViewType(): string {
    return VIEW_TYPE_JOTDROP;
  }

  getDisplayText(): string {
    return t("view_title");
  }

  getIcon(): string {
    return LOGO_ICON;
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("jotdrop-view");
    // A press outside an open audio player or menu only closes it: no note opens, nothing is selected or picked up.
    // Obsidian closes its menu only after the board has seen the press (measured), so the board closes it here itself.
    this.registerDomEvent(root, "pointerdown", (e) => {
      // A new render replaces the player and takes its focus: then nothing is open any more.
      if (this.openPlayer && this.openPlayer.doc.activeElement !== this.openPlayer) this.openPlayer = null;
      const player = !!this.openPlayer && !this.openPlayer.contains(e.target as Node);
      const menu = this.openMenu;
      this.closingPress = player || !!menu;
      if (!this.closingPress) return;
      e.stopPropagation();
      if (player) this.openPlayer?.blur();
      menu?.hide();
    }, { capture: true });
    for (const type of ["mousedown", "dragstart"] as const) {
      this.registerDomEvent(root, type, (e) => {
        if (!this.closingPress) return;
        e.preventDefault();
        e.stopPropagation();
      }, { capture: true });
    }
    // A drag that starts on the player (on a card you can drag, the time bar does not move) leaves nothing open.
    this.registerDomEvent(root, "dragstart", () => { if (!this.closingPress) this.openPlayer?.blur(); }, { capture: true });
    this.registerDomEvent(root, "click", (e) => {
      if (!this.closingPress) return;
      this.closingPress = false;
      e.preventDefault();
      e.stopPropagation();
    }, { capture: true });
    // A card with keyboard focus inside lifts (styles.css).
    this.register(watchFocusRing(root));

    this.normalToolbarEl = root.createDiv({ cls: "jotdrop-toolbar" });

    const newBtn = this.normalToolbarEl.createEl("button", { cls: "jotdrop-new-btn" });
    setIcon(newBtn.createSpan({ cls: "jotdrop-new-btn-icon" }), "plus");
    newBtn.createSpan({ text: t("action_new_note") });
    newBtn.addEventListener("click", () => {
      new QuickCaptureModal(this.app, this.plugin, Array.from(this.selectedLabels)).open();
    });

    this.micBtnEl = this.normalToolbarEl.createEl("button", { cls: "jotdrop-mic-btn" });
    this.setMicButtonState(false);
    this.micBtnEl.addEventListener("click", () => void this.toggleRecord());

    // Like the Android main screen: a photo note, or a photo with its recognized text.
    const photoBtn = this.normalToolbarEl.createEl("button", {
      cls: "jotdrop-mic-btn",
      attr: { "aria-haspopup": "true" },
    });
    setToolbarButton(photoBtn, "camera", t("action_photo"));
    photoBtn.addEventListener("click", (e) => {
      const menu = new Menu();
      menu.addItem((item) => item.setTitle(t("action_add_photo")).setIcon("image-plus").onClick(() => this.pickPhoto(false)));
      menu.addItem((item) => item.setTitle(t("action_text_from_photo")).setIcon("scan-text").onClick(() => void this.startTextFromPhoto()));
      this.showMenu(menu, e);
    });

    // Like the Android main screen: draw with a finger or a pen; drawing is for everyone (Eric, 2 Nov).
    const drawBtn = this.normalToolbarEl.createEl("button", { cls: "jotdrop-mic-btn jotdrop-draw-btn" });
    setToolbarButton(drawBtn, "pencil", t("action_new_drawing"));
    drawBtn.addEventListener("click", () => {
      new DrawingModal(this.app, null, (png) => this.saveDrawingNote(png)).open();
    });

    // Ask JotDrop: AI with the user's own key, for everyone (ontwerp-ai-eigen-sleutel.md, phase 4).
    addAskButton(this.normalToolbarEl, t("action_ask_jotdrop"), () => this.openAsk());
    // Find duplicates (phase 7): compared on this device, without AI.
    addDuplicatesButton(this.normalToolbarEl, t("action_find_duplicates"), () => this.openDuplicates());

    // Our own cross: it stays while there is text, also without focus (as in Joplin); Obsidian hides the browser's own.
    const searchBox = this.normalToolbarEl.createDiv({ cls: "jotdrop-searchbox" });
    this.searchEl = searchBox.createEl("input", {
      cls: "jotdrop-search",
      attr: { type: "search", placeholder: t("search_placeholder") },
    });
    this.searchClearEl = searchBox.createEl("button", {
      cls: "jotdrop-search-clear",
      attr: { type: "button", "aria-label": t("action_clear_search"), title: t("action_clear_search") },
    });
    setIcon(this.searchClearEl, "x");
    this.searchClearEl.addEventListener("click", () => {
      this.searchEl.value = "";
      this.searchEl.dispatchEvent(new Event("input"));
      this.searchEl.focus();
    });
    this.searchEl.addEventListener("input", () => {
      this.searchClearEl.toggleClass("is-shown", this.searchEl.value !== "");
      this.query = this.searchEl.value.toLowerCase();
      this.renderLimit = RENDER_CHUNK;
      // Debounced: a full re-render per keystroke stutters on large vaults.
      if (this.searchTimer != null) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => {
        this.searchTimer = null;
        void this.render();
      }, SEARCH_DEBOUNCE_MS);
    });

    this.labelBtnEl = this.normalToolbarEl.createEl("button", {
      cls: "jotdrop-mic-btn jotdrop-toolbar-label-btn",
      attr: { "aria-haspopup": "true" },
    });
    setToolbarButton(this.labelBtnEl, "folder", t("label_section"));
    this.labelBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showLabelMenu(e);
    });

    this.selectionToolbarEl = root.createDiv({
      cls: "jotdrop-toolbar jotdrop-selection-toolbar is-hidden",
    });
    this.buildSelectionToolbar();

    this.cloudLineEl = root.createDiv({ cls: "jotdrop-cloud-line is-hidden" });
    this.restartBarEl = root.createDiv({ cls: "jotdrop-hold-bar is-hidden", attr: { role: "status" } });
    this.holdBarEl = root.createDiv({ cls: "jotdrop-hold-bar is-hidden", attr: { role: "status" } });
    this.missingBarEl = root.createDiv({ cls: "jotdrop-hold-bar is-hidden", attr: { role: "status" } });
    this.phoneCardEl = root.createDiv({ cls: "jotdrop-hold-bar jotdrop-phone-card is-hidden" });
    this.buildPhoneCard(this.phoneCardEl);
    this.offCloud = this.plugin.cloud?.onChange(() => { this.renderCloudLine(); this.renderRestartBar(); this.renderHoldBar(); this.renderMissingBar(); this.renderPhoneCard(); this.sealFresh(); }) ?? null;
    this.renderCloudLine();
    this.renderRestartBar();
    this.renderHoldBar();
    this.renderMissingBar();

    this.filterBarEl = root.createDiv({ cls: "jotdrop-filter-bar" });
    // The chips are measured again when the bar gets another width, also when a hidden tab or the bar itself comes back.
    let barWidth = 0;
    const barObserver = new ResizeObserver(() => {
      const width = this.filterBarEl.clientWidth;
      if (width === barWidth) return;
      barWidth = width;
      // In the next frame: a bar that gets higher while it is being measured is an error for the browser.
      window.requestAnimationFrame(() => this.fitFilterBar());
    });
    barObserver.observe(this.filterBarEl);
    this.register(() => barObserver.disconnect());
    this.placeBarEl = root.createDiv({ cls: "jotdrop-trash-bar is-hidden" });
    this.placeTextEl = this.placeBarEl.createSpan();
    const backBtn = this.placeBarEl.createEl("button", { text: t("trash_back") });
    backBtn.addEventListener("click", () => this.setPlace("notes"));
    this.conflictBarEl = root.createDiv({ cls: "jotdrop-trash-bar jotdrop-conflict-bar is-hidden" });
    this.gridEl = root.createDiv({ cls: "jotdrop-grid" });
    this.applyCardWidth();
    this.gridEl.toggleClass("is-straight", this.plugin.settings.straightCards);

    // "Back to the top" (as in Joplin): in the pane, beside what scrolls, so it stays at the bottom right of the board.
    this.toTopEl = this.containerEl.createEl("button", {
      cls: "jotdrop-to-top",
      text: "↑",
      attr: { type: "button", "aria-label": t("action_back_to_top"), title: t("action_back_to_top") },
    });
    this.toTopEl.addEventListener("click", () => root.scrollTo({ top: 0 }));
    this.registerDomEvent(root, "scroll", () => this.updateToTop(), { passive: true });

    // Manual order (#177): a card is dragged onto another card and takes its place, with a mouse or a finger. The drag
    // code is the Joplin board's, shared with the web app. It listens in the board's window; Obsidian moves a pane into
    // a window of its own without opening the view again, so it starts over in the window the board moved to.
    this.listenForDrag();
    this.register(this.gridEl.onWindowMigrated(() => this.listenForDrag()));

    // Re-render only when the computed column count actually changes —
    // resizing within the same count needs no DOM work (flex handles it).
    // A hidden tab (width 0) is skipped: it would be drawn in 2 columns, and drawn again on the way back.
    this.resizeObserver = new ResizeObserver(() => {
      if (!root.clientWidth) return;
      if (!this.dirtyHidden && this.computeColumnCount() === this.lastColumnCount) return;
      if (this.resizeTimer != null) window.clearTimeout(this.resizeTimer);
      // Only the column count changed (the left sidebar, a wider window): the drawn cards move in the next frame
      // instead of all being drawn again after 100 ms.
      if (!this.dirtyHidden && this.layout) {
        this.moveFrame ??= window.requestAnimationFrame(() => {
          this.moveFrame = null;
          this.moveCards();
        });
        return;
      }
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        void this.render();
      }, 100);
    });
    this.resizeObserver.observe(root);

    // Ctrl+F (Cmd+F on macOS) jumps to the search field while this view is active (issue #44, point 7).
    // Obsidian handles hotkeys before the DOM sees them, so this goes through the view's own key scope.
    // In selection mode the toolbar is swapped, so the key keeps its normal meaning there.
    this.scope = new Scope(this.app.scope);
    this.scope.register(["Mod"], "f", () => {
      if (this.selectionMode) return;
      this.searchEl.focus();
      this.searchEl.select();
      return false;
    });

    // Escape exits selection mode (counterpart of Android's BackHandler).
    this.registerDomEvent(activeDocument, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && this.selectionMode) {
        ev.preventDefault();
        this.exitSelection();
      }
    });

    await this.render();
  }

  private buildSelectionToolbar(): void {
    const bar = this.selectionToolbarEl;
    bar.empty();

    const exitBtn = bar.createEl("button", {
      cls: "jotdrop-selection-exit",
      attr: { "aria-label": t("action_exit_selection") },
    });
    setIcon(exitBtn, "x");
    exitBtn.addEventListener("click", () => this.exitSelection());

    this.selectionCountEl = bar.createDiv({ cls: "jotdrop-selection-count" });

    const spacer = bar.createDiv({ cls: "jotdrop-selection-spacer" });
    void spacer;

    this.selectAllBtn = bar.createEl("button", {
      cls: "jotdrop-selection-action",
      attr: { "aria-label": t("action_select_all") },
    });
    setIcon(this.selectAllBtn, "check-check");
    this.selectAllBtn.addEventListener("click", () => this.selectAllFiltered());

    // Color and labels for every chosen note, like Android's selection bar.
    this.selectionColorBtn = bar.createEl("button", {
      cls: "jotdrop-selection-action",
      attr: { "aria-label": t("action_color") },
    });
    setIcon(this.selectionColorBtn, "palette");
    this.selectionColorBtn.addEventListener("click", (e) => this.showBulkColorMenu(e));

    this.selectionLabelsBtn = bar.createEl("button", {
      cls: "jotdrop-selection-action",
      attr: { "aria-label": t("label_picker_open") },
    });
    setIcon(this.selectionLabelsBtn, "tag");
    this.selectionLabelsBtn.addEventListener("click", () => {
      new LabelPickerModal(this.app, this.plugin, this.selectedFiles()).open();
    });

    // In the trash this button restores, like Android's selection bar; so it does when every chosen note is archived.
    this.selectionArchiveBtn = bar.createEl("button", { cls: "jotdrop-selection-action" });
    this.selectionArchiveBtn.addEventListener("click", () => {
      if (this.showTrash || this.selectionArchived()) void this.bulkRestore();
      else this.confirmBulkArchive();
    });

    this.selectionDeleteBtn = bar.createEl("button", { cls: "jotdrop-selection-action is-destructive" });
    setIcon(this.selectionDeleteBtn, "trash-2");
    this.selectionDeleteBtn.addEventListener("click", () => this.confirmBulkDelete());
    this.updateSelectionActions();
  }

  private updateSelectionActions(): void {
    this.selectionColorBtn.toggleClass("is-hidden", this.showTrash);
    this.selectionLabelsBtn.toggleClass("is-hidden", this.showTrash);
    const archived = this.selectionArchived();
    this.selectionArchiveBtn.setAttribute("aria-label", t(this.showTrash ? "action_restore" : archived ? "action_unarchive" : "action_archive"));
    setIcon(this.selectionArchiveBtn, this.showTrash || archived ? "archive-restore" : "archive");
    this.selectionDeleteBtn.setAttribute("aria-label", t(this.showTrash ? "action_delete_forever" : "action_move_to_trash"));
  }

  private get showTrash(): boolean {
    return this.place === "trash";
  }

  private get showArchive(): boolean {
    return this.place === "archive";
  }

  private setPlace(place: "notes" | "archive" | "trash"): void {
    if (this.selectionMode) this.exitSelection();
    // The archive opens with every archived note; those of one label are at the bottom of that label.
    if (place === "archive") this.selectedLabels.clear();
    this.place = place;
    this.placeTextEl.setText(place === "notes" ? "" : t(place === "archive" ? "archive_banner" : "trash_banner"));
    this.placeBarEl.toggleClass("is-hidden", place === "notes");
    this.updateSelectionActions();
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private inArchive(path: string): boolean {
    return isUnder(path, normalizePath(this.plugin.settings.archiveFolder));
  }

  /** Every chosen note is archived: the archive button restores them. Otherwise it archives the ones that are not (R7). */
  private selectionArchived(): boolean {
    return this.selectedPaths.size > 0 && Array.from(this.selectedPaths).every((path) => this.inArchive(path));
  }

  private trashFolder(): string {
    return normalizePath(`${this.plugin.settings.notesFolder}/Trash`);
  }

  private updateSelectionToolbar(): void {
    if (!this.selectionCountEl) return;
    this.selectionCountEl.setText(
      t("selection_count", String(this.selectedPaths.size)),
    );
    const allSelected =
      this.lastFiltered.length > 0 &&
      this.lastFiltered.every((c) => this.selectedPaths.has(c.file.path));
    this.selectAllBtn.toggleClass("is-active", allSelected);
    this.updateSelectionActions();
  }

  private enterSelection(initialPath: string): void {
    if (this.plugin.cloud?.spaceOf(initialPath)) return;
    this.selectionMode = true;
    this.selectedPaths = new Set([initialPath]);
    this.normalToolbarEl.toggleClass("is-hidden", true);
    this.filterBarEl.toggleClass("is-hidden", true);
    this.selectionToolbarEl.toggleClass("is-hidden", false);
    this.contentEl.toggleClass("is-selecting", true);
    this.updateSelectionToolbar();
    void this.render();
  }

  private exitSelection(): void {
    this.selectionMode = false;
    this.selectedPaths.clear();
    this.normalToolbarEl.toggleClass("is-hidden", false);
    this.selectionToolbarEl.toggleClass("is-hidden", true);
    this.contentEl.toggleClass("is-selecting", false);
    void this.render();
  }

  private toggleSelect(path: string): void {
    if (this.plugin.cloud?.spaceOf(path)) return;
    if (this.selectedPaths.has(path)) this.selectedPaths.delete(path);
    else this.selectedPaths.add(path);
    if (this.selectedPaths.size === 0) {
      // Auto-exit on last deselect — counterpart of Android behavior.
      this.exitSelection();
      return;
    }
    this.updateSelectionToolbar();
    // Update only the affected card visually instead of a full re-render —
    // otherwise the user loses scroll position on every toggle. Looping
    // is more robust than an attribute selector on file paths (which contain
    // slashes, dots and possibly quotes that are awkward to CSS-escape).
    const cards = this.gridEl.querySelectorAll<HTMLElement>(".jotdrop-card");
    for (const c of Array.from(cards)) {
      if (c.dataset.path === path) {
        this.applyCardSelectionVisual(c, this.selectedPaths.has(path));
        break;
      }
    }
  }

  private selectAllFiltered(): void {
    if (this.lastFiltered.length === 0) return;
    // Out of a group's folder means gone for everyone in it, so the bulk actions are for own notes.
    const allPaths = this.lastFiltered.map((c) => c.file.path).filter((path) => !this.plugin.cloud?.spaceOf(path));
    const allSelected = allPaths.every((p) => this.selectedPaths.has(p));
    if (allSelected) {
      for (const p of allPaths) this.selectedPaths.delete(p);
    } else {
      for (const p of allPaths) this.selectedPaths.add(p);
    }
    if (this.selectedPaths.size === 0) {
      this.exitSelection();
      return;
    }
    this.updateSelectionToolbar();
    void this.render();
  }

  private applyCardSelectionVisual(cardEl: HTMLElement, selected: boolean): void {
    cardEl.toggleClass("is-selected", selected);
    const marker = cardEl.querySelector(".jotdrop-card-select-marker");
    if (marker?.instanceOf(HTMLElement)) {
      marker.empty();
      setIcon(marker, selected ? "check-circle-2" : "circle");
    }
  }

  /**
   * One button starts and stops recording. The stop path opens a confirm
   * modal with duration + Save/Cancel. Mic permission is requested by the
   * browser/Electron on `getUserMedia` — no separate permission flow needed.
   */
  private async toggleRecord(): Promise<void> {
    if (this.recorder?.isRecording()) {
      const result = await this.recorder.stop();
      this.setMicButtonState(false);
      this.recorder = null;
      if (!result) {
        new Notice(t("record_too_short"));
        return;
      }
      this.openRecordConfirm(result);
      return;
    }
    try {
      const rec = new VoiceMemoRecorder();
      await rec.start();
      this.recorder = rec;
      this.setMicButtonState(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(t("record_start_failed", msg));
    }
  }

  private setMicButtonState(recording: boolean): void {
    if (!this.micBtnEl) return;
    if (recording) setToolbarButton(this.micBtnEl, "square", t("action_stop_recording"));
    else setToolbarButton(this.micBtnEl, "mic", t("voice_memo_card_label"), t("action_start_recording"));
    this.micBtnEl.toggleClass("is-recording", recording);
  }

  private openRecordConfirm(result: RecordResult): void {
    const durationLabel = formatMemoDuration(result.durationMs);
    new ConfirmModal(
      this.app,
      {
        title: t("record_confirm_title"),
        message: t("record_confirm_message", durationLabel),
        confirmLabel: t("action_save"),
      },
      () => void this.saveVoiceMemo(result),
    ).open();
  }

  private async saveVoiceMemo(result: RecordResult): Promise<void> {
    const stamp = formatStamp(new Date());
    const notesFolder = this.plugin.settings.notesFolder;
    let basename: string;
    try {
      basename = await this.plugin.saveAttachment(`diexar-${stamp}.${result.extension}`, await result.blob.arrayBuffer());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(t("record_save_failed", msg));
      return;
    }

    const durationLabel = formatMemoDuration(result.durationMs);
    const title = `Voicememo ${stamp}`;
    const body = [
      `# ${title}`,
      "",
      `![[${basename}]]`,
      "",
      durationLabel,
      "",
    ].join("\n");
    const safeTitle = title.replace(/[\\/:*?"<>|]/g, "");
    // Filename leads with the timestamp — the same `<stamp> <slug>` convention
    // as quick capture and the Android app, so noteCreatedMs() can read a
    // stable creation time from the name. The old `Voicememo <stamp>` name fell
    // back to ctime, which Syncthing does not preserve: memos landed mid-grid
    // on other devices.
    const notePath = normalizePath(`${notesFolder}/${stamp} ${safeTitle}.md`);
    try {
      if (!(await this.app.vault.adapter.exists(notesFolder))) {
        await this.app.vault.adapter.mkdir(notesFolder);
      }
      await this.app.vault.create(notePath, body);
      new Notice(t("record_saved"));
      void this.render();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(t("record_save_failed", msg));
    }
  }

  private async startTextFromPhoto(): Promise<void> {
    if (await this.ocr.hasData()) { this.pickPhoto(true); return; }
    new ConfirmModal(
      this.app,
      { title: t("ocr_download_title"), message: t("ocr_download_message"), confirmLabel: t("ocr_download_button") },
      () => void this.downloadOcrData(),
    ).open();
  }

  private async downloadOcrData(): Promise<void> {
    const notice = new Notice(t("ocr_downloading"), 0);
    try {
      await this.ocr.download();
      notice.hide();
      this.pickPhoto(true);
    } catch (err) {
      notice.hide();
      new Notice(t("ocr_download_failed", err instanceof Error ? err.message : String(err)));
    }
  }

  private pickPhoto(withOcr: boolean): void {
    // On a phone the system picker also offers the camera.
    const input = createEl("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/gif";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) void this.savePhotoNote(file, withOcr);
    });
    input.click();
  }

  /** Same note as the Android app: `# Foto <stamp>`, the image embed, then any recognized text. */
  private async savePhotoNote(file: File, withOcr: boolean): Promise<void> {
    const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" } as Record<string, string>)[file.type];
    if (!extension) { new Notice(t("photo_invalid")); return; }
    let text = "";
    if (withOcr) {
      const notice = new Notice(t("ocr_running", "0"), 0);
      try {
        text = await this.ocr.recognize(file, (progress) => notice.setMessage(t("ocr_running", String(Math.round(progress * 100)))));
        if (!text) new Notice(t("ocr_no_text"));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        new Notice(msg === "no-simd" ? t("ocr_no_simd") : msg === "data-missing" ? t("ocr_data_missing") : t("ocr_failed", msg));
      } finally {
        notice.hide();
      }
    }
    const stamp = formatStamp(new Date());
    const notesFolder = this.plugin.settings.notesFolder;
    const title = `Foto ${stamp}`;
    try {
      const basename = await this.plugin.saveAttachment(`diexar-${stamp}.${extension}`, await file.arrayBuffer());
      if (!(await this.app.vault.adapter.exists(notesFolder))) await this.app.vault.adapter.mkdir(notesFolder);
      const body = [`# ${title}`, "", `![[${basename}]]`, ...(text ? ["", text] : []), ""].join("\n");
      await this.app.vault.create(normalizePath(`${notesFolder}/${stamp} ${title}.md`), body);
      new Notice(t("photo_saved"));
      void this.render();
    } catch (err) {
      new Notice(t("notice_save_failed", err instanceof Error ? err.message : String(err)));
    }
  }

  /** Same note as Android's New drawing: `# Drawing` and the picture, as a new card. */
  private async saveDrawingNote(png: Uint8Array): Promise<void> {
    const basename = await saveDrawingFile(this.plugin, png);
    const notesFolder = this.plugin.settings.notesFolder;
    if (!(await this.app.vault.adapter.exists(notesFolder))) await this.app.vault.adapter.mkdir(notesFolder);
    const title = t("drawing_note_title");
    await this.app.vault.create(normalizePath(`${notesFolder}/${formatStamp(new Date())} ${title}.md`), `# ${title}\n\n![[${basename}]]\n`);
    new Notice(t("drawing_saved"));
    void this.render();
  }

  /** The chosen notes that are not archived yet: an archived note stays where it is, also in a folder of its own. */
  private notArchivedPaths(): string[] {
    return Array.from(this.selectedPaths).filter((path) => !this.inArchive(path));
  }

  private confirmBulkArchive(): void {
    const count = this.notArchivedPaths().length;
    if (count === 0) return;
    new ConfirmModal(
      this.app,
      {
        title: t("bulk_archive_title", String(count)),
        message: t("bulk_archive_message"),
        confirmLabel: t("action_archive"),
      },
      () => void this.bulkArchive(),
    ).open();
  }

  private confirmBulkDelete(): void {
    const count = this.selectedPaths.size;
    if (count === 0) return;
    const forever = this.showTrash;
    new ConfirmModal(
      this.app,
      {
        title: t(forever ? "bulk_delete_title" : "bulk_trash_title", String(count)),
        message: t(forever ? "bulk_delete_message" : "bulk_trash_message"),
        confirmLabel: t(forever ? "action_delete_forever" : "action_move_to_trash"),
        destructive: forever,
      },
      () => void (forever ? this.bulkDelete() : this.bulkMove(this.trashFolder(), "notice_bulk_trashed")),
    ).open();
  }

  private async bulkRestore(): Promise<void> {
    await this.bulkMove(normalizePath(this.plugin.settings.notesFolder), "notice_bulk_restored");
  }

  private selectedFiles(): TFile[] {
    return Array.from(this.selectedPaths)
      .map((path) => this.app.vault.getAbstractFileByPath(path))
      .filter((file): file is TFile => file instanceof TFile);
  }

  private showBulkColorMenu(event: MouseEvent): void {
    const files = this.selectedFiles();
    const colors = new Set(files.map((file) => readMeta(this.app, file).color));
    const menu = new Menu();
    for (const name of COLOR_NAMES) {
      menu.addItem((i) =>
        i
          .setTitle(colorLabel(name))
          .setIcon(colors.size === 1 && colors.has(name) ? "check" : "circle")
          .onClick(async () => {
            let fail = 0;
            for (const file of files) {
              try {
                await this.recolor(file, name);
              } catch {
                fail++;
              }
            }
            for (const cardEl of Array.from(this.gridEl.querySelectorAll<HTMLElement>(".jotdrop-card"))) {
              if (!cardEl.dataset.path || !this.selectedPaths.has(cardEl.dataset.path)) continue;
              if (name === "default") delete cardEl.dataset.color;
              else cardEl.dataset.color = name;
            }
            if (fail > 0) new Notice(t("notice_bulk_partial", String(files.length - fail), String(fail)));
          }),
      );
    }
    this.showMenu(menu, event);
  }

  // A snapshot of the paths: the selection may change during the operation
  // (unlikely) and we want to work sequentially.
  private async bulkMove(folder: string, successKey: string, paths = Array.from(this.selectedPaths)): Promise<void> {
    let ok = 0;
    let fail = 0;
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        fail++;
        continue;
      }
      try {
        await this.moveArchivedFile(file, folder);
        ok++;
      } catch {
        fail++;
      }
    }
    this.reportBulkResult(successKey, ok, fail);
    this.exitSelection();
  }

  private async bulkArchive(): Promise<void> {
    await this.bulkMove(normalizePath(this.plugin.settings.archiveFolder), "notice_bulk_archived", this.notArchivedPaths());
  }

  private async bulkDelete(): Promise<void> {
    const paths = Array.from(this.selectedPaths);
    // Refcount set pre-computed once: OG thumbnails are URL-hashed and can be
    // shared between cards. Only attachments that are not referenced anywhere
    // outside the selection may go to the trash.
    const stillReferenced = await this.collectReferencedAttachmentBasenames(new Set(paths));
    let ok = 0;
    let fail = 0;
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        fail++;
        continue;
      }
      try {
        await this.trashNoteWithOrphanedAttachments(file, stillReferenced);
        ok++;
      } catch {
        fail++;
      }
    }
    this.reportBulkResult("notice_bulk_deleted", ok, fail);
    this.exitSelection();
  }

  /**
   * Scans all markdown files in the vault — excluding [excludePaths] —
   * and returns the set of attachment basenames still in use. Mirrors
   * Storage.collectReferencedAttachments() in the Android app.
   */
  private async collectReferencedAttachmentBasenames(
    excludePaths: Set<string>,
  ): Promise<Set<string>> {
    const result = new Set<string>();
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (excludePaths.has(f.path)) continue;
      try {
        const content = await this.app.vault.cachedRead(f);
        for (const name of findEmbeddedAttachmentBasenames(content)) result.add(name);
      } catch {
        // An unreadable file must not block the cleanup.
      }
    }
    return result;
  }

  /**
   * Deletes orphaned attachments first (basenames not in [stillReferenced])
   * and then the note itself — both to the OS recycle bin so recovery is
   * possible. Attachments are looked up via multiple candidate paths because
   * Obsidian's metadataCache skips dot-prefixed folders (`.attachments/`).
   */
  private async trashNoteWithOrphanedAttachments(
    file: TFile,
    stillReferenced: Set<string>,
  ): Promise<void> {
    try {
      const content = await this.app.vault.cachedRead(file);
      for (const name of findEmbeddedAttachmentBasenames(content)) {
        if (stillReferenced.has(name)) continue;
        await this.trashAttachmentByBasename(file, name);
      }
    } catch {
      // Cleanup failures must not block the note deletion.
    }
    // Its labels stay in the list (R2).
    await this.plugin.labels.keep(readMeta(this.app, file).labels);
    await this.app.fileManager.trashFile(file);
  }

  private async trashAttachmentByBasename(noteFile: TFile, basename: string): Promise<void> {
    // After the vault-wide refcount check, every orphan copy of this basename
    // (effective assets folder AND legacy `.attachments` locations) may go to
    // the trash. Identical basenames can legitimately exist in both a visible
    // folder and the hidden `.attachments/`, so we must not stop at the first
    // hit. A failure on one candidate must not block the others or the note.
    const candidates = this.plugin.resolveAssetCandidates(noteFile, basename);
    for (const c of candidates) {
      // `![[Meeting 2024.05]]` is another note, never an attachment to clean up.
      if (c.file?.extension === "md") continue;
      try {
        if (c.file) {
          await this.app.fileManager.trashFile(c.file);
        } else if (await this.app.vault.adapter.exists(c.vaultPath)) {
          await this.app.vault.adapter.trashSystem(c.vaultPath);
        }
      } catch {
        // try next candidate
      }
    }
  }

  /** The player keeps presses on its controls to itself: the board only sees it take the focus. Keyboard focus is left
   * out, it opens nothing by itself. Play, pause, a new speed or a seek mean the press did its job and nothing stays
   * open; the player lets go of the focus then, so the next press on it takes the focus again and counts. A volume
   * change leaves the desktop slider out; without a mouse there is no slider (joplin #52). */
  private watchPlayer(audio: HTMLAudioElement): void {
    audio.addEventListener("focus", () => { if (!audio.matches(":focus-visible")) this.openPlayer = audio; });
    const done = () => {
      if (this.openPlayer !== audio) return;
      this.openPlayer = null;
      audio.blur();
    };
    for (const type of ["play", "ratechange", "seeked", "blur"]) audio.addEventListener(type, done);
    audio.addEventListener("pause", () => { if (!audio.ended) done(); });
    audio.addEventListener("volumechange", () => { if (!audio.win.matchMedia("(hover: hover)").matches) done(); });
  }

  /** While a card is pressed or dragged (#177) the board is drawn 100 ms later instead; true when it waits. */
  private laterIfPressed(): boolean {
    if (this.renderLater != null) window.clearTimeout(this.renderLater);
    this.renderLater = null;
    if (!this.cardDragging?.busy()) return false;
    this.renderLater = window.setTimeout(() => { this.renderLater = null; void this.render(); }, 100);
    return true;
  }

  /** Manual order (#177): the drag code, listening in the window the board is in now. */
  private listenForDrag(): void {
    this.cardDragging?.destroy();
    this.cardDragging = cardDrag({
      board: this.gridEl,
      // The copy that follows the pointer goes in the board, so it keeps the board's look (straight cards, card width).
      layer: this.gridEl,
      card: (part) => {
        const cardEl = part.closest<HTMLElement>(".jotdrop-card[data-drag]");
        return cardEl && this.gridEl.contains(cardEl) ? cardEl : null;
      },
      id: (cardEl) => cardEl.dataset.path ?? "",
      group: (cardEl) => cardEl.dataset.drag ?? "",
      // Not while selecting, and not with the press that only closes the audio player (joplin #52): that press does not
      // reach the board as a pointer event, but it does as a touch.
      allowed: () => !this.selectionMode && !this.closingPress,
      // As on the Joplin board and in the web app: not by a tick box, the buttons under the card, the pin or the player.
      skip: (part) => !!part.closest("input, textarea, select, label, audio, .jotdrop-checklist-toggle, .jotdrop-card-actions, .jotdrop-card-quick-pin"),
      view: () => {
        const box = this.contentEl.getBoundingClientRect();
        return { scroller: this.contentEl, top: box.top, bottom: box.bottom };
      },
      lifted: () => cancelLongPress(),
      drop: (path, targetPath) => void this.performDrop(path, targetPath),
      held: (path) => this.enterSelection(path),
    });
  }

  /**
   * Reorders a card within its pinned bucket (pinned↔pinned, other↔other) by
   * writing a minimal fractional `order` to only the moved card. When the float
   * gap between neighbors is exhausted, respaces the whole bucket.
   */
  private async performDrop(draggedPath: string, targetPath: string): Promise<void> {
    // Defensive: cards are only draggable in manual mode, but a concurrent
    // settings change could flip the mode out from under an in-flight drag.
    if (this.plugin.settings.sortMode !== "manual") {
      this.plugin.settings.sortMode = "manual";
      await this.plugin.saveSettings();
    }

    const dragged = this.lastFiltered.find((c) => c.file.path === draggedPath);
    const target = this.lastFiltered.find((c) => c.file.path === targetPath);
    if (!dragged || !target) return;
    if (dragged.meta.pinned !== target.meta.pinned) return;
    // The order is per person and a shared note has one file for everyone, so dragging leaves shared notes alone.
    if (this.plugin.cloud?.spaceOf(dragged.file.path)) return;

    // Keep hidden cards in the rank calculation so filtering does not move a
    // reordered card past unrelated notes when the filter is cleared.
    // A label's archived notes are not among them: they keep the archive's order (R8).
    const bucket = this.lastCards.filter((c) => c.meta.pinned === dragged.meta.pinned && c.archived === dragged.archived);
    const others = bucket.filter((c) => c.file.path !== dragged.file.path);
    let k = others.findIndex((c) => c.file.path === target.file.path);
    if (k < 0) return;
    // The card takes the target's place: after it when it came from above, before it when it came from below.
    const before = bucket.indexOf(dragged) > bucket.indexOf(target);
    if (!before) k += 1;

    const prev = k > 0 ? manualRank(others[k - 1]) : null;
    const next = k < others.length ? manualRank(others[k]) : null;

    // Obsidian reads a note's properties again a moment after the file is written; on a phone that can be after the
    // board was drawn again, and the moved card would stay in its old place (#177). So the board is drawn once every
    // written note has been read again, or after two seconds. Listening starts before the write: the reading can be quick.
    const reread: Promise<void>[] = [];
    const write = async (file: TFile, order: number): Promise<void> => {
      reread.push(new Promise((done) => {
        const timer = window.setTimeout(() => { this.app.metadataCache.offref(ref); done(); }, 2000);
        const ref = this.app.metadataCache.on("changed", (changed) => {
          if (changed.path !== file.path) return;
          window.clearTimeout(timer);
          this.app.metadataCache.offref(ref);
          done();
        });
      }));
      await updateMeta(this.app, file, { order });
    };

    const newRank = betweenRank(prev, next);
    if (newRank === null) {
      // ponytail: whole-bucket respace on exhaustion; per-window respacing if
      // this ever shows measurable churn on large vaults.
      const final = [...others];
      final.splice(k, 0, dragged);
      const ranks = respaceRanks(final.length);
      for (let i = 0; i < final.length; i++) {
        if (final[i].meta.order !== ranks[i] && !this.plugin.cloud?.spaceOf(final[i].file.path)) {
          await write(final[i].file, ranks[i]);
          final[i].meta.order = ranks[i];
        }
      }
    } else {
      await write(dragged.file, newRank);
    }
    await Promise.all(reread);
    void this.render();
  }

  private reportBulkResult(successKey: string, ok: number, fail: number): void {
    if (fail === 0) {
      new Notice(t(successKey, String(ok)));
    } else if (ok === 0) {
      new Notice(t("notice_error", t("notice_bulk_partial", "0", String(fail))));
    } else {
      new Notice(t("notice_bulk_partial", String(ok), String(fail)));
    }
  }

  async onClose(): Promise<void> {
    // The arrow lives beside the content, so emptying the content does not take it along.
    this.toTopEl?.remove();
    this.cardDragging?.destroy();
    this.cardDragging = null;
    if (this.renderLater != null) window.clearTimeout(this.renderLater);
    for (const preview of this.cardPreviews) preview.destroy();
    this.cardPreviews = [];
    // Release the mic stream if the view closes mid-recording.
    this.recorder?.discard();
    this.recorder = null;
    this.sentinelObserver?.disconnect();
    this.sentinelObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.resizeTimer != null) window.clearTimeout(this.resizeTimer);
    if (this.moveFrame != null) window.cancelAnimationFrame(this.moveFrame);
    if (this.searchTimer != null) window.clearTimeout(this.searchTimer);
    this.offCloud?.();
    this.offCloud = null;
    this.contentEl.empty();
  }

  /** The account this vault syncs with stays in sight on the main view, not only in Settings. */
  private renderCloudLine(): void {
    const el = this.cloudLineEl, cloud = this.plugin.cloud;
    if (!el) return;
    el.empty();
    const shown = !!cloud?.signedIn && !!cloud.email;
    el.toggleClass("is-hidden", !shown);
    if (!shown) return;
    const held = cloud.onHold;
    setIcon(el.createSpan({ cls: "jotdrop-cloud-line-icon" }), cloud.enabled && !held ? "cloud" : "cloud-off");
    el.createSpan({ cls: "jotdrop-cloud-line-email", text: cloud.email, attr: { title: `Logged in as ${cloud.email}` } });
    el.createSpan({ cls: "jotdrop-cloud-line-status", text: held ? t("hold_status") : cloud.enabled ? cloud.status : "Cloud sync is off." });
    const open = el.createEl("button", { cls: "clickable-icon jotdrop-cloud-line-settings", attr: { "aria-label": "JotDrop Cloud settings" } });
    setIcon(open, "settings");
    open.addEventListener("click", () => this.openCloudSettings());
  }

  /** The plugin's settings, where the cloud part lives; `devices` scrolls to the device choice ("here": this device ticked). */
  private openCloudSettings(devices?: { here: boolean }): void {
    if (this.plugin.cloud && devices) this.plugin.cloud.devicesWanted = devices;
    const setting = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
    setting.open();
    setting.openTabById(this.plugin.manifest.id);
  }

  /**
   * Sync on hold (Hand-off/ontwerp-sync-pauzeren-boven-free.md, deel 8). Before the pause: a notice naming the devices that
   * go on hold, which "Not now" puts away (it comes back in the last 3 days). On hold: one line that stays while it
   * lasts. Built again only when what it says changes, so a screen reader does not hear it again after every check.
   * A sign and words, never colour alone.
   */
  private renderHoldBar(): void {
    const el = this.holdBarEl, cloud = this.plugin.cloud;
    if (!el) return;
    const plan = cloud?.signedIn ? cloud.syncPlan : null, now = Date.now();
    let text = "", icon = "";
    let actions: Array<{ label: string; run: (button: HTMLButtonElement) => void; cta?: boolean }> = [];
    const site = cloud?.website;
    const plus = { label: t("hold_plus"), run: () => { if (site) window.open(site, "_blank"); } };
    if (cloud && plan && cloud.onHold) {
      const wait = waitUntil(plan, now);
      icon = "cloud-off";
      text = [t("hold_status"), plan.limit === 1 ? t("hold_limit_one") : plan.limit ? t("hold_limit", String(plan.limit)) : "", t("hold_stays"), wait ? t("hold_wait", new Date(wait).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })) : ""].filter(Boolean).join(" ");
      actions = [
        ...(wait ? [] : [{ label: t("hold_here"), run: () => this.openCloudSettings({ here: true }), cta: true }]),
        { label: t("hold_devices"), run: () => this.openCloudSettings({ here: false }) },
        plus,
        { label: t("hold_check"), run: (button) => {
          button.disabled = true;
          button.setText(t("hold_checking"));
          void cloud.checkAgain().then(() => { if (cloud.onHold) new Notice(t("hold_still")); }, (error) => new Notice(error instanceof Error ? error.message : String(error)))
            .finally(() => { button.disabled = false; button.setText(t("hold_check")); });
        } },
      ];
    } else if (cloud && plan && cloud.enabled && plan.pauseAt && noticeShown(plan, cloud.holdSkipped, now)) {
      const own = cloud.connection?.credentials.deviceId;
      const names = goingOnHold(cloud.holdDevices).map((device) => {
        if (device.id === own) return t("hold_this_device");
        return device.app && HOLD_APPS.includes(device.app) ? t("hold_device_app", device.name, t(`hold_app_${device.app}`)) : device.name;
      });
      icon = "clock";
      text = t(plan.limit === 1 ? "ending_text_one" : "ending_text", String(plan.limit), new Date(plan.pauseAt).toLocaleDateString(), names.join(", ") || t("ending_some"));
      actions = [
        { label: t(plan.limit === 1 ? "ending_choose_one" : "ending_choose"), run: () => this.openCloudSettings({ here: false }), cta: true },
        plus,
        { label: t("ending_later"), run: () => { void cloud.skipHoldNotice(); } },
      ];
    }
    const key = text && `${icon}|${text}`;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.empty();
    el.toggleClass("is-hidden", !text);
    if (!text) return;
    setIcon(el.createSpan({ cls: "jotdrop-hold-bar-icon", attr: { "aria-hidden": "true" } }), icon);
    el.createSpan({ cls: "jotdrop-hold-bar-text", text });
    const buttons = el.createDiv({ cls: "jotdrop-hold-bar-actions" });
    for (const action of actions) {
      const button = buttons.createEl("button", { text: action.label, cls: action.cta ? "mod-cta" : "" });
      button.addEventListener("click", () => action.run(button));
    }
  }

  /**
   * Someone chose "Forgot password" and "start an empty cloud" for this account, and that waits 7 days: the line stays
   * until the request is cancelled here, finished or over, or put away with "It was me". Built again only when what it
   * says changes. A sign and words, never colour alone.
   */
  private renderRestartBar(): void {
    const el = this.restartBarEl, cloud = this.plugin.cloud;
    if (!el) return;
    const asked = cloud?.restartWaiting ?? null, text = asked ? restartText(asked) : "";
    if (el.dataset.key === text) return;
    el.dataset.key = text;
    el.empty();
    el.toggleClass("is-hidden", !text);
    if (!cloud || !text) return;
    setIcon(el.createSpan({ cls: "jotdrop-hold-bar-icon", attr: { "aria-hidden": "true" } }), "alert-triangle");
    el.createSpan({ cls: "jotdrop-hold-bar-text", text });
    const buttons = el.createDiv({ cls: "jotdrop-hold-bar-actions" });
    buttons.createEl("button", { text: "Cancel the request", cls: "mod-cta" })
      .addEventListener("click", () => { void cloud.cancelRestart().catch((error) => new Notice(error instanceof Error ? error.message : String(error))); });
    buttons.createEl("button", { text: "It was me" }).addEventListener("click", () => { void cloud.keepRestart(); });
  }

  /**
   * Many notes gone from this device stay in the cloud until the person chooses (design A10): one line that stays while
   * a question is open, for the own notes and for each shared group. Built again only when what it says changes.
   * A sign and words, never colour alone.
   */
  private renderMissingBar(): void {
    const el = this.missingBarEl, cloud = this.plugin.cloud;
    if (!el) return;
    const text = (cloud?.missing ?? []).map((list) => cloud.missingWords(list)).map((said) => said ? `${said.title}. ${said.card}` : "").filter(Boolean).join(" ");
    if (el.dataset.key === text) return;
    el.dataset.key = text;
    el.empty();
    el.toggleClass("is-hidden", !text);
    if (!text) return;
    setIcon(el.createSpan({ cls: "jotdrop-hold-bar-icon", attr: { "aria-hidden": "true" } }), "alert-triangle");
    el.createSpan({ cls: "jotdrop-hold-bar-text", text });
    el.createDiv({ cls: "jotdrop-hold-bar-actions" }).createEl("button", { text: "Review", cls: "mod-cta" })
      .addEventListener("click", () => new MissingReviewModal(this.app, cloud).open());
  }

  /** On Free with one device the phone needs JotDrop Plus: then the card says that, with the way to get it. Built again only when that changes. */
  private buildPhoneCard(el: HTMLElement): void {
    const plus = this.plugin.cloud?.plusForMore ?? null, key = plus ? `plus|${plus.buy}` : "free";
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.empty();
    setIcon(el.createSpan({ cls: "jotdrop-hold-bar-icon", attr: { "aria-hidden": "true" } }), "smartphone");
    const text = el.createSpan({ cls: "jotdrop-hold-bar-text" });
    text.createEl("strong", { text: t("phone_card_title") });
    text.appendText(` ${t(plus ? "phone_card_text_plus" : "phone_card_text")}`);
    const buttons = el.createDiv({ cls: "jotdrop-hold-bar-actions" });
    if (plus?.buy) buttons.createEl("button", { text: t("hold_plus"), cls: "mod-cta" }).addEventListener("click", () => { window.open(plus.website, "_blank"); });
    buttons.createEl("button", { text: t("phone_card_get"), cls: plus?.buy ? "" : "mod-cta" }).addEventListener("click", () => { window.open(ANDROID_APP, "_blank"); });
    buttons.createEl("button", { text: t("phone_card_close") }).addEventListener("click", () => this.closePhoneCard());
  }

  private closePhoneCard(): void {
    this.plugin.settings.phoneCardClosed = true;
    void this.plugin.saveSettings();
    this.renderPhoneCard();
  }

  /**
   * Where else JotDrop runs, on the board: the Android app, until the card is closed or the account has that app. Never
   * next to a notice that needs an answer, never on an iPhone, and only once there are notes. With an account it waits
   * for the cloud to say which apps there are; without one nobody can know, so then it shows until it is closed.
   */
  private renderPhoneCard(): void {
    const { settings, cloud } = this.plugin;
    if (!settings.phoneCardClosed && !Platform.isIosApp) {
      void (cloud?.connectedApps() ?? Promise.resolve(new Set<string>())).then((apps) => {
        if (apps?.has("android") && !settings.phoneCardClosed) { this.closePhoneCard(); return; }
        const wanted = !!apps && !apps.has("android");
        if (this.phoneCardEl) this.buildPhoneCard(this.phoneCardEl);
        if (wanted === this.phoneCardWanted) return;
        this.phoneCardWanted = wanted;
        this.showPhoneCard();
      });
    }
    this.showPhoneCard();
  }

  private showPhoneCard(): void {
    const notices = [this.restartBarEl, this.holdBarEl, this.missingBarEl, this.conflictBarEl];
    const shown = this.phoneCardWanted && !this.plugin.settings.phoneCardClosed && this.lastCards.length > 0 && !this.showTrash
      && notices.every((bar) => !bar || bar.hasClass("is-hidden"));
    this.phoneCardEl?.toggleClass("is-hidden", !shown);
  }

  applyCardWidth(): void {
    if (this.gridEl) {
      this.gridEl.style.setProperty("--jotdrop-card-width", `${this.plugin.settings.cardWidth}px`);
    }
  }

  /** Cloud notes changed in two places stay in sight until the user chooses a version. */
  private async renderConflictBar(): Promise<void> {
    const cloud = this.plugin.cloud;
    const list = cloud?.enabled ? await cloud.conflicts().catch(() => []) : [];
    this.conflictBarEl.empty();
    this.conflictBarEl.toggleClass("is-hidden", !list.length);
    if (!list.length) return;
    this.conflictBarEl.createSpan({ text: `${list.length === 1 ? "1 note was" : `${list.length} notes were`} changed in two places. Both versions are kept.` });
    this.conflictBarEl.createEl("button", { cls: "mod-cta", text: "Resolve now" }).addEventListener("click", () => new ConflictReviewModal(this.app, cloud).open());
  }

  async render(): Promise<void> {
    if (!this.gridEl) return;
    // A press or a drag keeps the card it began on: the board is read and drawn again once it is over, as on the Joplin
    // board (#177). Never at the release itself: the click that follows must still find its card.
    if (this.laterIfPressed()) return;
    // A board in a hidden tab is not drawn; the resize observer draws it once it shows again.
    if (this.hasRendered && !this.contentEl.clientWidth) {
      this.dirtyHidden = true;
      return;
    }
    this.dirtyHidden = false;
    // Read the notes first and swap the grid in one go: a grid left empty while
    // they are read drops the scroll position to the top (a tick, every sync).
    // A newer render that started meanwhile wins, so cards are never doubled.
    const generation = ++this.renderGeneration;
    const conflictBar = this.renderConflictBar();
    const cards = await this.collectCards();
    await this.refreshLabels();
    if (generation !== this.renderGeneration) return;
    // A render that began before the press waits as well.
    if (this.laterIfPressed()) return;
    // Measuring the emptied grid (column count) also resets the scroll; it is put back below, before anything is drawn.
    const scrollTop = this.contentEl.scrollTop;
    this.rememberCardHeights();
    for (const preview of this.cardPreviews) preview.destroy();
    this.cardPreviews = [];
    this.applyCardWidth();
    this.gridEl.toggleClass("is-straight", this.plugin.settings.straightCards);
    this.sentinelObserver?.disconnect();
    this.sentinelObserver = null;
    this.gridEl.empty();
    this.layout = null;

    this.lastCards = cards;
    void conflictBar.then(() => this.renderPhoneCard());
    this.renderFilterBar(cards);

    // Drop selected tags that no longer exist after note mutations, so the
    // user cannot get stuck with a "dead" filter.
    const tagFreq = computeTagFrequency(cards);
    for (const sel of Array.from(this.selectedTags)) {
      if (!tagFreq.has(sel)) this.selectedTags.delete(sel);
    }

    const filtered = this.inBoardOrder(cards.filter((c) => this.matchesFilters(c)));
    this.lastFiltered = filtered;

    // Drop selected paths that are outside the current filtered set or no
    // longer exist, otherwise "N selected" counts incorrectly after a filter
    // change or file deletion. (Selection mode itself stays until the user
    // presses × or Escape.)
    const allPaths = new Set(cards.map((c) => c.file.path));
    for (const p of Array.from(this.selectedPaths)) {
      if (!allPaths.has(p)) this.selectedPaths.delete(p);
    }
    if (this.selectionMode) this.updateSelectionToolbar();

    // An empty drawer explains itself; a filled one shows a tip until it is closed.
    const paper = this.place === "notes" ? this.selectedPaper() : null;
    if (paper && filtered.length === 0 && !this.query && this.selectedTags.size === 0) {
      this.renderPaperIntro(this.gridEl, false);
      this.hasRendered = true;
      return;
    }
    if (paper && filtered.length > 0 && !this.plugin.settings.paperTipClosed) this.renderPaperIntro(this.gridEl, true);

    if (filtered.length === 0) {
      const empty = this.gridEl.createDiv({ cls: "jotdrop-empty" });
      if (cards.length === 0 && this.place !== "notes") {
        empty.createEl("h3", { text: t(this.showArchive ? "archive_empty" : "trash_empty") });
      } else if (cards.length === 0) {
        empty.createEl("h3", { text: t("empty_no_notes_title") });
        empty.createEl("p", { text: t("empty_no_notes_desc") });
        const hint = empty.createEl("p", { cls: "jotdrop-empty-hint" });
        // A drawn arrow up to the New note button.
        const arrow = hint.createSvg("svg", { attr: { viewBox: "0 0 64 44", "aria-hidden": "true" } });
        arrow.createSvg("path", { attr: { d: "M58 38C40 40 20 32 12 8" } });
        arrow.createSvg("path", { attr: { d: "M5 17l7-9 8 8" } });
        hint.appendText(t("empty_hint_new_note", t("action_new_note")));
        const appHint = empty.createEl("p", { cls: "jotdrop-empty-app-hint" });
        appHint.appendText(t("empty_no_notes_app_hint") + " ");
        appHint.createEl("a", {
          cls: "jotdrop-empty-app-link",
          text: t("empty_no_notes_app_link"),
          attr: {
            href: "https://github.com/Diexar-Labs/jotdrop#install",
            target: "_blank",
            rel: "noopener noreferrer",
          },
        });
      } else {
        empty.createEl("h3", { text: t("empty_no_results") });
        const clearBtn = empty.createEl("button", {
          cls: "jotdrop-empty-clear",
          text: t("empty_no_results_clear"),
        });
        clearBtn.addEventListener("click", () => this.clearAllFilters());
      }
      this.hasRendered = true;
      return;
    }

    const hasPinned = this.sectionOf(filtered[0]) === "pinned";

    // Row-major masonry: cards are distributed round-robin over explicit column
    // stacks, so the newest note sits top-LEFT and the next one to its RIGHT —
    // Google Keep / Android-app order. The previous CSS-multicolumn layout
    // filled column-wise (newest ran DOWN the first column, with old notes at
    // the top of the other columns), which read as a broken sort order.
    this.lastColumnCount = this.computeColumnCount();
    const layout: Partial<Record<BoardPart, BoardSection>> = {};
    this.layout = layout;

    // moveCards can change the column count while the lazy loader below still adds cards: new sections and cards
    // follow the columns the board has at that moment.
    const makeSection = (parent: HTMLElement): BoardSection => {
      const inner = parent.createDiv({ cls: "jotdrop-grid-inner" });
      return { inner, cols: this.addColumns(inner, this.lastColumnCount), cards: [] };
    };
    const place = (section: BoardSection, c: CardData): void => {
      const col = section.cols[section.cards.length % section.cols.length];
      this.renderCard(col, c);
      section.cards.push(col.lastElementChild as HTMLElement);
    };

    // Sections are created lazily so a render window that ends inside the
    // pinned section does not leave an empty "Other" header behind. Without
    // pinned notes the rest has no header; "Archive" always has its own.
    const headings: Record<BoardPart, string> = { pinned: "section_pinned", rest: hasPinned ? "section_other" : "", archive: "nav_archive" };
    const appendCard = (c: CardData): void => {
      const part = this.sectionOf(c);
      let section = layout[part];
      if (!section) {
        const parent = headings[part] ? this.gridEl.createDiv({ cls: "jotdrop-section" }) : this.gridEl;
        if (headings[part]) parent.createDiv({ cls: "jotdrop-section-label", text: t(headings[part]) });
        section = layout[part] = makeSection(parent);
      }
      place(section, c);
    };

    let renderedCount = 0;
    const renderUpTo = (n: number): void => {
      const target = Math.min(n, filtered.length);
      while (renderedCount < target) {
        appendCard(filtered[renderedCount]);
        renderedCount++;
      }
      this.renderLimit = Math.max(this.renderLimit, renderedCount);
    };

    renderUpTo(this.renderLimit);
    this.contentEl.scrollTop = scrollTop;
    this.hasRendered = true;

    if (renderedCount < filtered.length) {
      const sentinel = this.gridEl.createDiv({ cls: "jotdrop-grid-sentinel" });
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          renderUpTo(renderedCount + RENDER_CHUNK);
          if (renderedCount >= filtered.length) {
            observer.disconnect();
            sentinel.remove();
            if (this.sentinelObserver === observer) this.sentinelObserver = null;
          } else {
            // appendCard may have created a new section after the sentinel;
            // re-appending moves it back to the end of the grid.
            this.gridEl.appendChild(sentinel);
          }
        },
        // The scrollable ancestor is the view itself; the margin pre-renders
        // the next window well before the user reaches the bottom.
        { root: this.contentEl, rootMargin: "1200px 0px" },
      );
      observer.observe(sentinel);
      this.sentinelObserver = observer;
    }
  }

  /**
   * The part of the board a card is in. A label shows its archived notes last, under "Archive", as Keep does (design
   * archief-blijft-in-label, R1); a pin does not count there. The Archive itself is one part, without headings.
   */
  private sectionOf(card: CardData): BoardPart {
    if (this.showArchive) return "rest";
    return card.archived ? "archive" : card.meta.pinned ? "pinned" : "rest";
  }

  /** The cards as the board shows them: part by part, each in the order it had. */
  private inBoardOrder(cards: CardData[]): CardData[] {
    return (["pinned", "rest", "archive"] as const).flatMap((part) => cards.filter((card) => this.sectionOf(card) === part));
  }

  /** Number of masonry columns that fit the view at the configured card width. */
  private computeColumnCount(): number {
    const width = this.gridEl?.clientWidth || this.contentEl.clientWidth || 720;
    const cardWidth = Math.max(140, this.plugin.settings.cardWidth || 240);
    return Math.max(1, Math.floor((width + GRID_GAP) / (cardWidth + GRID_GAP)));
  }

  /** Fills a row of the board (.jotdrop-grid-inner) with `count` empty columns. */
  private addColumns(inner: HTMLElement, count: number): HTMLElement[] {
    return Array.from({ length: count }, () => inner.createDiv({ cls: "jotdrop-grid-col" }));
  }

  /**
   * Only the column count changed: the drawn cards move into new columns in the same order instead of all being drawn
   * again (the left sidebar redrew a board of 132 cards in about half a second). A hidden board waits until it shows; one
   * that changed while hidden, one without columns (empty, or a paper's intro) and one with a card pressed or dragged is
   * drawn by render() instead.
   */
  private moveCards(): void {
    const count = this.computeColumnCount();
    if (!this.contentEl.clientWidth || count === this.lastColumnCount) return;
    if (this.dirtyHidden || !this.layout || this.cardDragging?.busy()) {
      void this.render();
      return;
    }
    const scrollTop = this.contentEl.scrollTop;
    for (const section of Object.values(this.layout)) {
      const inner = section.inner.ownerDocument.createElement("div");
      inner.addClass("jotdrop-grid-inner");
      const cols = this.addColumns(inner, count);
      section.cards.forEach((card, i) => {
        // A height remembered at the old card width would size a card off screen wrongly; render() drops those too.
        card.style.removeProperty("--jotdrop-card-h");
        cols[i % count].appendChild(card);
      });
      section.inner.replaceWith(inner);
      section.inner = inner;
      section.cols = cols;
    }
    this.lastColumnCount = count;
    this.contentEl.scrollTop = scrollTop;
    // A list or table on a card measures again by itself when its width changes (its own ResizeObserver); a card off
    // screen does so once it comes into view. Fitting all of them here took ~0.5 s on 132 cards.
  }

  /**
   * Opens the edit modal with a navigation snapshot of the current grid in
   * display order (section by section), so the modal can step to the
   * previous/next card with arrows, swipe or the header buttons.
   */
  /** Ask JotDrop, for all notes or about one note; a note it names opens in the editor. */
  openAsk(options: Omit<AskOptions, "openNote" | "trash"> = {}): void {
    new AskJotDropModal(this.app, this.plugin, { ...options, openNote: (file) => this.openEditModal(file), trash: (file) => this.moveToFolder(file, this.trashFolder(), "notice_trashed") }).open();
  }

  /** Find duplicates, and from there "Merge with AI" in the Ask window. Moving a note to the trash is the user's own click. */
  openDuplicates(): void {
    new DuplicatesModal(this.app, this.plugin, {
      trash: (file) => this.moveToFolder(file, this.trashFolder(), "notice_trashed"),
      merge: (older, newer) => this.openAsk({ merge: { older, newer } }),
    }).open();
  }

  /** Every menu of the board opens here, so the next press on the board only closes it (onOpen). */
  private showMenu(menu: Menu, event: MouseEvent): void {
    this.openMenu = menu;
    menu.onHide(() => { if (this.openMenu === menu) this.openMenu = null; });
    menu.showAtMouseEvent(event);
  }

  /** The arrow shows once the board has scrolled more than a screen, as in Joplin. */
  private updateToTop(): void {
    const scroller = this.contentEl;
    this.toTopEl.toggleClass("is-shown", scroller.scrollTop > scroller.clientHeight);
  }

  /**
   * Cards out of view are not laid out (content-visibility in styles.css), and a new card counts as 180 px until it is:
   * after a render the board above the screen had other heights, so it came back from a note elsewhere than it was
   * (row 29, as Joplin 1.9.1). Each card keeps the height it had; one never drawn keeps the 180 px it had. Heights from
   * another card width are dropped.
   */
  private rememberCardHeights(): void {
    const cards = Array.from(this.gridEl.querySelectorAll<HTMLElement>(".jotdrop-card"));
    if (cards.length === 0) return;
    const width = cards[0].offsetWidth;
    if (width !== this.cardHeightsWidth) {
      this.cardHeights.clear();
      this.cardHeightsWidth = width;
    }
    // contain-intrinsic-size is the height inside the padding and border.
    const style = getComputedStyle(cards[0]);
    const frame = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    for (const card of cards) if (card.dataset.path) this.cardHeights.set(card.dataset.path, card.getBoundingClientRect().height - frame);
  }

  /** Remembers a photo's size once it has loaded and gives it that size before it loads the next time. */
  private keepPhotoSize(img: HTMLImageElement): void {
    // Without what follows "?": Obsidian can give the same file a new address on every render (a time after the "?").
    const key = (): string => img.src.split("?")[0];
    const size = this.photoSizes.get(key());
    if (size) {
      img.width = size[0];
      img.height = size[1];
    }
    img.addEventListener("load", () => {
      if (img.naturalWidth && img.naturalHeight) this.photoSizes.set(key(), [img.naturalWidth, img.naturalHeight]);
    });
  }

  private openEditModal(file: TFile, attachment?: AttachmentResource | null): void {
    // A drawing is opened by the Excalidraw plugin (or as plain Markdown without it), never in this editor:
    // saving here would rewrite its frontmatter.
    if (this.plugin.excalidraw.isDrawingFile(file)) {
      void this.app.workspace.getLeaf("tab").openFile(file);
      return;
    }
    const ordered = this.lastFiltered.filter((c) => !c.isDrawing).map((c) => c.file);
    const index = ordered.findIndex((f) => f.path === file.path);
    new EditNoteModal(
      this.app,
      this.plugin,
      file,
      index >= 0 ? { files: ordered, index } : undefined,
      attachment ? {
        notePath: file.path,
        resourcePath: attachment.resourcePath,
        file: attachment.file,
        vaultPath: attachment.vaultPath,
        fallbacks: [...attachment.fallbacks],
      } satisfies AttachmentPreviewHint : undefined,
    ).open();
  }

  /**
   * Builds the chip strip below the toolbar: the Paper drawer, the labels and the tags of the cards on this board, on one
   * line (fitFilterBar). The numbers count the notes that are not archived, also while a label shows its archived ones
   * below (R9). A label that is only on archived notes has no chip until it is chosen; the Labels menu has them all.
   */
  private renderFilterBar(cards: CardData[]): void {
    if (!this.filterBarEl) return;
    this.filterBarEl.empty();
    this.filterMoreEl = null;
    this.filterListEl = this.filterBarEl.createDiv({ cls: "jotdrop-filter-list" });

    const counted = this.showArchive ? cards : cards.filter((c) => !c.archived);
    // The Paper drawer is always there, also before the first paper, so people find it.
    if (!this.showTrash) this.renderPaperChips(counted);

    // Papers have their own chips above. A chosen label keeps its chip, so its filter can always be seen and undone.
    const labelFreq = computeLabelFrequency(counted);
    const boardLabels = this.allLabels
      .filter((label) => !isPaperDrawer(label.name))
      .map((label) => ({ name: label.name, count: labelFreq.get(label.name.toLowerCase()) ?? 0 }))
      .filter((label) => label.count > 0 || this.hasLabelSelected(label.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const label of boardLabels) this.renderLabelChip(label, this.hasLabelSelected(label.name));

    // Top-N tags by frequency, and always any selected tag outside the top (otherwise a selected tag would disappear
    // after a new note with different tags is added). The rest is in TagPickerModal, behind the last chip.
    const tagFreq = computeTagFrequency(cards);
    if (tagFreq.size > 0) {
      const byFreqDesc = Array.from(tagFreq.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const top = byFreqDesc.slice(0, TAG_CHIPS_TOP_N).map(([tag]) => tag);
      const topSet = new Set(top);
      const extraSelected = Array.from(this.selectedTags)
        .filter((t) => !topSet.has(t) && tagFreq.has(t))
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      const visibleTags = [...top, ...extraSelected];
      const overflowCount = Math.max(0, tagFreq.size - visibleTags.length);

      for (const tag of visibleTags) {
        this.renderTagChip(tag, this.selectedTags.has(tag));
      }

      if (overflowCount > 0) {
        const more = this.filterListEl.createEl("button", {
          cls: "jotdrop-filter-chip is-overflow",
          text: t("tag_overflow_more", String(overflowCount)),
          attr: { "data-more": String(overflowCount), title: t("tag_sheet_title") },
        });
        more.addEventListener("click", () => {
          const items: TagItem[] = byFreqDesc
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) =>
              a.tag.toLowerCase().localeCompare(b.tag.toLowerCase()),
            );
          new TagPickerModal(
            this.app,
            items,
            this.selectedTags,
            (tag) => this.toggleTagFilter(tag),
          ).open();
        });
      }
    }

    // Without chips (the trash, say) the bar goes, but not while something is chosen: "Clear filter" is in it.
    const chosen = this.selectedTags.size > 0 || this.selectedLabels.size > 0;
    this.filterBarEl.toggleClass("is-hidden", !chosen && !this.filterListEl.childElementCount);
    this.filterMoreEl = this.filterBarEl.createEl("button", { cls: "jotdrop-filter-chip is-overflow" });
    this.filterMoreEl.addEventListener("click", () => {
      this.filtersOpen = !this.filtersOpen;
      this.fitFilterBar();
    });

    if (chosen) {
      const clear = this.filterBarEl.createEl("button", {
        cls: "jotdrop-filter-clear",
        text: t("tag_filter_clear"),
      });
      clear.addEventListener("click", () => {
        this.selectedTags.clear();
        this.selectedLabels.clear();
        this.renderLimit = RENDER_CHUNK;
        void this.render();
      });
    }
    this.fitFilterBar();
  }

  /**
   * Keeps the chips on one line, as on the Joplin board: the last ones that do not fit wait behind "+N more", which opens
   * and closes the rest. A chosen chip never waits, so a filter that is on stays in sight.
   */
  private fitFilterBar(): void {
    const list = this.filterListEl, more = this.filterMoreEl, room = this.filterBarEl.clientWidth;
    if (!list || !more || !room) return;
    const chips = Array.from(list.children).filter((el) => el.instanceOf(HTMLElement));
    for (const chip of chips) chip.removeClass("is-hidden");
    more.removeClass("is-hidden");
    more.setText(t("tag_overflow_more", "999"));
    const gap = 6;
    const wide = (el: Element) => el.getBoundingClientRect().width + gap;
    const widths = chips.map(wide);
    // The buttons beside the chips: this one, and "Clear filter" while something is chosen.
    const beside = Array.from(this.filterBarEl.children).filter((el) => el !== list && el !== more).reduce((sum, el) => sum + wide(el), 0);
    let used = widths.reduce((sum, width) => sum + width, 0) + beside;
    // With every chip chosen there is none that can wait, also when they take more than one line.
    if (used <= room || chips.every((chip) => chip.hasClass("is-selected"))) {
      more.addClass("is-hidden");
      return;
    }
    more.setAttribute("aria-expanded", String(this.filtersOpen));
    if (this.filtersOpen) {
      more.setText(t("filter_show_less"));
      return;
    }
    used += wide(more);
    let waiting = 0;
    for (let i = chips.length - 1; i >= 0 && used > room; i--) {
      if (chips[i].hasClass("is-selected")) continue;
      chips[i].addClass("is-hidden");
      used -= widths[i];
      waiting += Number(chips[i].dataset.more ?? 1);
    }
    more.setText(t("tag_overflow_more", String(waiting)));
  }

  /** The selected Paper drawer or small drawer, or null. */
  private selectedPaper(): string | null {
    return Array.from(this.selectedLabels).find((label) => isPaperDrawer(label)) ?? null;
  }

  /** The Paper drawer chip; once open, its small drawers and "New drawer" follow it. */
  private renderPaperChips(cards: CardData[]): void {
    const open = this.selectedPaper();
    const count = (selected: string) => cards.filter((c) => inDrawer(c.meta.labels, selected)).length;
    const chip = (text: string, selected: boolean, icon: string | null, n: number | null, extra = "") => {
      const el = this.filterListEl!.createEl("button", {
        cls: `jotdrop-filter-chip jotdrop-filter-chip-label jotdrop-paper-chip${extra}${selected ? " is-selected" : ""}`,
      });
      el.createSpan({ cls: "jotdrop-filter-chip-check" }).setText(selected ? "✓" : "");
      if (icon) setIcon(el.createSpan({ cls: "jotdrop-filter-chip-icon" }), icon);
      el.createSpan({ cls: "jotdrop-filter-chip-label", text });
      if (n) el.createSpan({ cls: "jotdrop-filter-chip-count", text: String(n) });
      return el;
    };
    const drawer = chip(t("paper_drawer"), open !== null && !drawerName(open), PAPER_DRAWER_ICON, count(PAPER_DRAWER));
    drawer.addEventListener("click", () => this.selectPaper(open === null ? PAPER_DRAWER : null));
    if (open === null) return;
    const small = this.allLabels.filter((label) => drawerName(label.name))
      .sort((a, b) => drawerName(a.name).localeCompare(drawerName(b.name)));
    for (const label of small) {
      const selected = open.toLowerCase() === label.name.toLowerCase();
      chip(drawerName(label.name), selected, null, count(label.name), " is-small-drawer")
        .addEventListener("click", () => this.selectPaper(selected ? PAPER_DRAWER : label.name));
    }
    chip(t("paper_new_drawer"), false, "plus", null, " is-small-drawer is-new-drawer")
      .addEventListener("click", () => { void this.promptCreateDrawer(); });
  }

  /** Opens the drawer or one small drawer (other labels stay selected), or closes it with null. */
  private selectPaper(label: string | null): void {
    for (const sel of Array.from(this.selectedLabels)) if (isPaperDrawer(sel)) this.selectedLabels.delete(sel);
    if (label) this.selectedLabels.add(label);
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  /** A small drawer is a label "Paper drawer/<name>", made like any other empty label. */
  private async promptCreateDrawer(): Promise<void> {
    const input = (await this.prompt(t("paper_new_drawer_title"), t("paper_new_drawer_placeholder")))?.replace(/\//g, " ").trim();
    if (!input) return;
    const label = drawerLabel(input);
    const result = await managerCreateLabel(
      this.plugin.app,
      label,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
      this.plugin.labels.names(),
    );
    if (!result.success) {
      new Notice(result.error ?? t("notice_error", "Could not create label"));
      return;
    }
    await this.plugin.labels.change([{ op: "add", name: label, hard: true }]);
    await this.refreshLabels();
    this.selectPaper(label);
  }

  /** What the drawer does: in full while it is empty, as a closable tip above the papers. */
  private renderPaperIntro(parent: HTMLElement, tip: boolean): void {
    const box = parent.createDiv({ cls: `jotdrop-paper-intro${tip ? " is-tip" : ""}` });
    if (tip) {
      const close = box.createEl("button", { cls: "jotdrop-paper-intro-close clickable-icon", attr: { "aria-label": t("paper_tip_close"), title: t("paper_tip_close") } });
      setIcon(close, "x");
      close.addEventListener("click", voidAsync(async () => {
        this.plugin.settings.paperTipClosed = true;
        await this.plugin.saveSettings();
        box.remove();
      }));
    }
    const head = box.createDiv({ cls: "jotdrop-paper-intro-head" });
    setIcon(head.createSpan({ cls: "jotdrop-paper-intro-icon" }), PAPER_DRAWER_ICON);
    head.createEl(tip ? "strong" : "h3", { text: t("paper_intro_title") });
    if (!tip) box.createEl("p", { cls: "jotdrop-paper-intro-lead", text: t("paper_intro_lead") });
    const list = box.createEl("ul", { cls: "jotdrop-paper-intro-points" });
    for (const [icon, key] of [["scan", "paper_intro_scan"], ["search", "paper_intro_search"], ["alarm-clock", "paper_intro_alarm"]]) {
      const item = list.createEl("li");
      setIcon(item.createSpan({ cls: "jotdrop-paper-intro-point-icon" }), icon);
      item.createSpan({ text: t(key) });
    }
    box.createEl("p", { cls: "jotdrop-paper-intro-phone", text: t("paper_intro_phone") });
  }

  private renderTagChip(tag: string, isSelected: boolean): void {
    // A long name is cut with "…" in the row (styles.css); the whole name is the chip's tooltip.
    const chip = this.filterListEl!.createEl("button", {
      cls: `jotdrop-filter-chip${isSelected ? " is-selected" : ""}`,
      attr: { title: `#${tag}` },
    });
    const check = chip.createSpan({ cls: "jotdrop-filter-chip-check" });
    check.setText(isSelected ? "✓" : "");
    chip.createSpan({ cls: "jotdrop-filter-chip-label", text: `#${tag}` });
    chip.addEventListener("click", () => this.toggleTagFilter(tag));
  }

  private renderLabelChip(label: LabelInfo, isSelected: boolean): void {
    const chip = this.filterListEl!.createEl("button", {
      cls: `jotdrop-filter-chip jotdrop-filter-chip-label${isSelected ? " is-selected" : ""}`,
      attr: { title: label.name },
    });
    const check = chip.createSpan({ cls: "jotdrop-filter-chip-check" });
    check.setText(isSelected ? "✓" : "");
    if (isPaperDrawer(label.name)) setIcon(chip.createSpan({ cls: "jotdrop-filter-chip-icon" }), PAPER_DRAWER_ICON);
    chip.createSpan({ cls: "jotdrop-filter-chip-label", text: label.name });
    if (label.count > 0) {
      chip.createSpan({
        cls: "jotdrop-filter-chip-count",
        text: String(label.count),
      });
    }
    chip.addEventListener("click", () => this.toggleLabelFilter(label.name));
  }

  private toggleTagFilter(tag: string): void {
    if (this.selectedTags.has(tag)) this.selectedTags.delete(tag);
    else this.selectedTags.add(tag);
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private toggleLabelFilter(labelName: string): void {
    this.toggleLabelSelected(labelName);
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private async refreshLabels(): Promise<void> {
    const discovered = await discoverLabels(
      this.plugin.app,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
    );
    const local = this.plugin.labels.names();
    const seen = new Set<string>(discovered.map((label) => label.name.toLowerCase()));
    const merged: LabelInfo[] = [];
    for (const name of local) {
      if (!seen.has(name.toLowerCase())) {
        merged.push({ name, count: 0 });
        seen.add(name.toLowerCase());
      }
    }
    for (const d of discovered) merged.push(d);
    this.allLabels = merged.sort((a, b) => a.name.localeCompare(b.name));
    this.labelEditor?.render();
  }

  private openLabelEditor(): void {
    this.labelEditor = new EditLabelsModal(
      this.app,
      () => this.allLabels,
      (name) => void this.promptRenameLabel(name),
      (name) => void this.promptDeleteLabel(name),
    );
    this.labelEditor.open();
  }

  private showLabelMenu(event: MouseEvent): void {
    void this.refreshLabels().then(() => {
      const menu = new Menu();
      menu.addItem((i) =>
        i
          .setTitle(t("label_all_notes"))
          .setIcon(this.place === "notes" && this.selectedLabels.size === 0 ? "check" : "folder")
          .onClick(() => {
            this.selectedLabels.clear();
            this.setPlace("notes");
          }),
      );
      for (const label of this.allLabels) {
        const isSelected = this.hasLabelSelected(label.name);
        menu.addItem((i) =>
          i
            .setTitle(`${label.name}  (${label.count})`)
            .setIcon(isSelected ? "check" : isPaperDrawer(label.name) ? PAPER_DRAWER_ICON : "folder")
            .onClick(() => {
              if (isSelected) this.deleteLabelSelected(label.name);
              else this.selectedLabels.add(label.name);
              this.renderLimit = RENDER_CHUNK;
              void this.render();
            }),
        );
      }
      menu.addSeparator();
      if (this.selectedLabels.size === 1) {
        const selectedName = Array.from(this.selectedLabels)[0];
        menu.addItem((i) =>
          i
            .setTitle(t("label_rename"))
            .setIcon("pencil")
            .onClick(() => { void this.promptRenameLabel(selectedName); }),
        );
        menu.addItem((i) =>
          i
            .setTitle(t("label_delete"))
            .setIcon("trash-2")
            .onClick(() => { void this.promptDeleteLabel(selectedName); }),
        );
        menu.addSeparator();
      }
      if (this.allLabels.length > 0) {
        menu.addItem((i) =>
          i
            .setTitle(t("label_edit"))
            .setIcon("pencil")
            .onClick(() => this.openLabelEditor()),
        );
      }
      menu.addItem((i) =>
        i
          .setTitle(t("label_create"))
          .setIcon("plus")
          .onClick(() => {
            void this.promptCreateLabel();
          }),
      );
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle(t("nav_archive"))
          .setIcon(this.showArchive ? "check" : "archive")
          .onClick(() => this.setPlace(this.showArchive ? "notes" : "archive")),
      );
      menu.addItem((i) =>
        i
          .setTitle(t("nav_trash"))
          .setIcon(this.showTrash ? "check" : "trash-2")
          .onClick(() => this.setPlace(this.showTrash ? "notes" : "trash")),
      );
      this.showMenu(menu, event);
    });
  }

  private async promptRenameLabel(oldName: string): Promise<void> {
    const input = await this.prompt(t("label_confirm_rename"), t("label_placeholder"), oldName);
    if (!input || input.trim() === oldName) return;
    if (this.allLabels.some((label) => label.name.toLowerCase() === input.trim().toLowerCase()
      && label.name.toLowerCase() !== oldName.toLowerCase())) {
      new Notice(t("notice_target_exists"));
      return;
    }
    this.labelEditor?.busy();
    const result = await managerRenameLabel(
      this.plugin.app,
      oldName,
      input,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
    );
    if (!result.success) {
      new Notice(result.error ?? t("notice_error", "Could not rename label"));
      await this.refreshLabels();
      return;
    }
    if (this.hasLabelSelected(oldName)) {
      this.deleteLabelSelected(oldName);
      this.selectedLabels.add(input.trim());
    }
    // Every note was changed: the list follows, on all your devices (R5).
    await this.plugin.labels.change([{ op: "rename", name: oldName, to: input.trim() }]);
    await this.refreshLabels();
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private async promptDeleteLabel(name: string): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: t("label_confirm_delete"),
        message: t("label_confirm_delete_message", name),
        confirmLabel: t("label_delete"),
        destructive: true,
      },
      () => { void this.doDeleteLabel(name); },
    ).open();
  }

  private async doDeleteLabel(name: string): Promise<void> {
    this.labelEditor?.busy();
    const result = await managerDeleteLabel(
      this.plugin.app,
      name,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
    );
    if (!result.success) {
      new Notice(result.error ?? t("notice_error", "Could not delete label"));
      await this.refreshLabels();
      return;
    }
    this.deleteLabelSelected(name);
    // Off every note: gone from the list, on all your devices (R4).
    await this.plugin.labels.change([{ op: "remove", name }]);
    await this.refreshLabels();
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private async promptCreateLabel(): Promise<void> {
    const input = await this.prompt(t("label_placeholder"), t("label_placeholder"));
    if (!input) return;
    const result = await managerCreateLabel(
      this.plugin.app,
      input,
      normalizePath(this.plugin.settings.notesFolder),
      normalizePath(this.plugin.settings.archiveFolder),
      this.plugin.labels.names(),
    );
    if (!result.success) {
      new Notice(result.error ?? t("notice_error", "Could not create label"));
      return;
    }
    await this.plugin.labels.change([{ op: "add", name: input.trim(), hard: true }]);
    await this.refreshLabels();
    this.deleteLabelSelected(input.trim());
    this.selectedLabels.add(input.trim());
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private async prompt(label: string, placeholder: string, value = ""): Promise<string | null> {
    return new Promise((resolve) => {
      const modal = new Modal(this.app);
      let resolved = false;
      const done = (value: string | null) => {
        if (resolved) return;
        resolved = true;
        resolve(value);
      };
      modal.titleEl.setText(label);
      const input = modal.contentEl.createEl("input", {
        cls: "jotdrop-edit-taginput",
        attr: { type: "text", placeholder },
      });
      input.value = value;
      modal.onClose = () => { if (!resolved) done(null); };
      const footer = modal.contentEl.createDiv({ cls: "jotdrop-edit-footer" });
      const cancel = footer.createEl("button", { text: t("action_cancel") });
      cancel.addEventListener("click", () => { done(null); modal.close(); });
      const save = footer.createEl("button", { text: t("action_save"), cls: "mod-cta" });
      save.addEventListener("click", () => { done(input.value); modal.close(); });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); done(input.value); modal.close(); }
      });
      modal.scope.register([], "Escape", () => { done(null); modal.close(); return false; });
      modal.open();
      input.select();
    });
  }

  private clearAllFilters(): void {
    this.selectedTags.clear();
    this.selectedLabels.clear();
    this.query = "";
    if (this.searchEl) this.searchEl.value = "";
    this.searchClearEl?.removeClass("is-shown");
    this.renderLimit = RENDER_CHUNK;
    void this.render();
  }

  private promptAssignLabel(file: TFile): void {
    new LabelPickerModal(this.app, this.plugin, [file]).open();
  }

  private promptRemoveLabel(file: TFile): void {
    new LabelPickerModal(this.app, this.plugin, [file]).open();
  }

  private hasLabelSelected(name: string): boolean {
    for (const sel of this.selectedLabels) {
      if (sel.toLowerCase() === name.toLowerCase()) return true;
    }
    return false;
  }

  private toggleLabelSelected(name: string): void {
    for (const sel of this.selectedLabels) {
      if (sel.toLowerCase() === name.toLowerCase()) { this.selectedLabels.delete(sel); return; }
    }
    this.selectedLabels.add(name);
  }

  private deleteLabelSelected(name: string): void {
    for (const sel of this.selectedLabels) {
      if (sel.toLowerCase() === name.toLowerCase()) { this.selectedLabels.delete(sel); return; }
    }
  }

  /** The properties of a note as its card shows them. */
  private cardMeta(file: TFile): NoteMeta {
    const meta = readMeta(this.app, file);
    // The plugin tags every drawing "excalidraw"; that is its own bookkeeping, not a tag of the user.
    if (this.plugin.excalidraw.isDrawingFile(file)) { meta.tags = meta.tags.filter((tag) => tag.toLowerCase() !== "excalidraw"); meta.inlineTags = []; }
    return meta;
  }

  /** The board was drawn before Obsidian had read this note's properties: its card is missing, or shows the old ones. */
  showsOldProperties(file: TFile): boolean {
    const drawn = this.lastCards.find((card) => card.file.path === file.path);
    return !drawn || JSON.stringify(drawn.meta) !== JSON.stringify(this.cardMeta(file));
  }

  private async collectCards(): Promise<CardData[]> {
    const folder = normalizePath(this.plugin.settings.notesFolder);
    const trashPath = this.trashFolder();
    const all = this.app.vault.getMarkdownFiles().filter((f) => {
      const inTrash = isUnder(f.path, trashPath);
      if (this.showTrash || inTrash) return this.showTrash && inTrash;
      // A label also shows its archived notes (R1), chosen by their properties: only those are read below. The archive can
      // be a folder outside the notes folder.
      if (this.inArchive(f.path)) return this.showArchive || (this.selectedLabels.size > 0 && this.hasChosenLabel(this.cardMeta(f)));
      return !this.showArchive && isUnder(f.path, folder);
    });

    const manual = this.plugin.settings.sortMode === "manual";
    const files = manual ? all : sortFiles(all, this.plugin.settings.sortMode);

    const cards: CardData[] = [];
    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      cards.push({
        file,
        content,
        meta: this.cardMeta(file),
        archived: this.inArchive(file.path),
        isDrawing: this.plugin.excalidraw.isDrawingFile(file),
      });
    }

    // Manual mode sorts by `order` ascending (absent → -noteCreatedMs, so new
    // notes land on top) with a deterministic filename tie-break. Other modes
    // are unaffected and keep the pre-sort above via `sortFiles`.
    if (manual) cards.sort(compareManualCards);
    return cards;
  }

  /**
   * AND between search text, label filter, and tag filter; OR within selected
   * labels (a note matches as soon as it has at least one of the selected labels)
   * and OR within selected tags.
   */
  private matchesFilters(card: CardData): boolean {
    const q = this.query;
    const matchesQuery =
      !q ||
      card.file.basename.toLowerCase().includes(q) ||
      (!card.isDrawing && card.content.toLowerCase().includes(q)) ||
      cardTags(card.meta).some((t) => t.toLowerCase().includes(q)) ||
      card.meta.labels.some((l) => l.toLowerCase().includes(q));
    if (!matchesQuery) return false;

    if (this.selectedLabels.size > 0 && !this.hasChosenLabel(card.meta)) return false;

    if (this.selectedTags.size === 0) return true;
    return cardTags(card.meta).some((t) => this.selectedTags.has(t));
  }

  /** The Paper drawer holds its small drawers too; a small drawer only its own papers. */
  private hasChosenLabel({ labels }: NoteMeta): boolean {
    return Array.from(this.selectedLabels).some((sel) =>
      isPaperDrawer(sel) ? inDrawer(labels, sel) : labels.some((l) => l.toLowerCase() === sel.toLowerCase()));
  }

  private renderCard(parent: HTMLElement, card: CardData): void {
    const { file, content, meta, archived } = card;
    const isSelected = this.selectedPaths.has(file.path);
    const cardEl = parent.createDiv({
      cls: [
        "jotdrop-card",
        archived ? "is-archived" : "",
        meta.pinned ? "is-pinned" : "",
        isSelected ? "is-selected" : "",
      ].filter(Boolean).join(" "),
    });
    cardEl.dataset.path = file.path;
    if (meta.color !== "default") {
      cardEl.dataset.color = meta.color;
    }
    cardEl.style.setProperty("--jotdrop-tilt", tiltFor(file.path));
    const height = this.cardHeights.get(file.path);
    if (height !== undefined) cardEl.style.setProperty("--jotdrop-card-h", `${height}px`);
    // Only the paper is askew: turned text goes soft, so the words on it stay straight and sharp.
    cardEl.createSpan({ cls: "jotdrop-card-paper" });
    // The tape of a pinned note lies on top of everything, also over a cover photo, and turns with the paper.
    cardEl.createSpan({ cls: "jotdrop-card-tape" });
    const now = Date.now();
    if (this.hasRendered && !this.seenPaths.has(file.path) && now - file.stat.ctime < FRESH_MS) this.freshAt.set(file.path, now);
    this.seenPaths.add(file.path);
    this.playMoment(cardEl, "is-dropped", this.freshAt.get(file.path), DROP_MS);
    if (this.pinnedAt?.path === file.path) this.playMoment(cardEl, "just-pinned", this.pinnedAt.at, PIN_MS);
    const sealed = now - (this.sealedAt.get(file.path) ?? -Infinity);
    if (sealed < STAMP_MS) cardEl.appendChild(this.sealedStamp(sealed));
    else this.sealedAt.delete(file.path);

    // Cards are draggable only in manual sort mode. This is the "clearly
    // require manual" path: drag/reorder is unavailable until the user selects
    // "Manual" in settings, so card clicks/checklist/selection stay untouched.
    // The drag code (onOpen) moves a card that carries its group, within that group (pinned or not). Like the web app:
    // not a note of a shared group (the order is per person, the file is everyone's) and not a conflict copy. An archived
    // card stays where it is (R8): notes without a date in their name share one rank, so one drag could renumber, and so
    // write and sync, a whole archive.
    if (this.plugin.settings.sortMode === "manual" && !this.selectionMode && !this.showTrash && !archived
      && !this.plugin.cloud?.spaceOf(file.path) && !file.name.includes(".cloud-conflict-")) {
      cardEl.dataset.drag = meta.pinned ? "pinned" : "others";
    }

    attachLongPress(cardEl, () => (this.selectionMode ? this.toggleSelect(file.path) : this.enterSelection(file.path)), () => !this.selectionMode && !!cardEl.dataset.drag);

    // A file can be attached where the note can change: not in Trash, a read-only group, a conflict copy or a drawing file.
    const groupNote = this.plugin.cloud?.spaceOf(file.path);
    const canAttach = !this.showTrash && !card.isDrawing && !groupNote?.frozen && !groupNote?.gone && !file.name.includes(".cloud-conflict-");
    if (canAttach) this.attachFileDrop(cardEl, file);

    // Selection-marker overlay (top-right). Shape-based (filled vs empty
    // circle icon) so selected state is visible without color perception.
    // Shown only in selection mode via CSS.
    const marker = cardEl.createSpan({ cls: "jotdrop-card-select-marker" });
    setIcon(marker, isSelected ? "check-circle-2" : "circle");

    // Pinning is a primary card action: keep it directly available instead of
    // hiding it in the hover-only action row. The icon changes shape as well as
    // state, so the distinction does not rely on colour.
    const space = this.plugin.cloud?.spaceOf(file.path);
    // Words, never only a colour: who else is in this note. Pin is per person and not in a shared note, nor in the archive.
    if (space) cardEl.createDiv({ cls: "jotdrop-card-shared", text: space.gone ? "Shared, no access any more" : space.frozen ? "Shared, read-only" : space.others.length ? `Shared with ${space.others.join(", ")}` : "Shared, only you so far" });
    if (!this.showTrash && !space && !archived) {
      const quickPinBtn = cardEl.createEl("button", {
        cls: `jotdrop-card-quick-pin${meta.pinned ? " is-active" : ""}`,
        attr: {
          "aria-label": meta.pinned ? t("action_unpin") : t("action_pin"),
          "aria-pressed": String(meta.pinned),
        },
      });
      setIcon(quickPinBtn, meta.pinned ? "pin-off" : "pin");
      quickPinBtn.addEventListener("click", voidAsync(async (e) => {
        e.stopPropagation();
        this.pinnedAt = { path: file.path, at: Date.now() };
        await updateMeta(this.app, file, { pinned: !meta.pinned });
        this.plugin.refreshViews();
      }));
      quickPinBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    }

    // A drawing file holds data, not words: only its name is the card text.
    const isDrawing = Boolean(card.isDrawing);
    const titleText = isDrawing ? drawingTitle(file.basename) : extractTitle(content, file.basename);
    const previewText = isDrawing ? "" : extractPreview(content);
    // Every line reads from its own side (design rtl-per-regel, part 3 and 7): the title's side, else the app's, is where
    // the card starts. Obsidian marks a right-to-left interface with mod-rtl on the body.
    const appSide: Side = cardEl.ownerDocument.body.classList.contains("mod-rtl") ? "rtl" : "ltr";
    const titleSide = textDirection(titleText);
    const previewRows = isDrawing ? [] : checklistPreviewRows(content, titleSide || appSide, appSide);
    const fullPreview = previewRows.map((row) => row.text).join("\n");
    // Only a card that shows the plain preview instead of its rows can miss text the rows do not see; a table already
    // has its own sign ("+1 column · +8 rows"), so it must not add a second "…" (#41, R4).
    const plainRows = !previewRows.some((row) => row.index !== undefined || row.table) && Boolean(previewText);
    const plainTruncated = plainRows && previewText !== fullPreview;
    if (plainRows) previewRows.splice(0, previewRows.length, ...plainPreviewRows(previewText, titleSide || appSide, appSide));
    const urls = isDrawing ? [] : extractUrls(content);

    const body = cardEl.createDiv({ cls: "jotdrop-card-body" });

    // The drawing itself, or a drawing embedded above the first photo: it takes the picture slot of the card.
    const drawingLink = isDrawing ? null : drawingEmbedBeforeImage(stripFrontmatter(content));
    const embeddedDrawing = drawingLink ? this.plugin.excalidraw.resolveDrawing(drawingLink, file) : null;
    const firstImage = isDrawing ? null : extractFirstEmbeddedImage(content);
    // A drawing that cannot be pictured (no export, no plugin) gives way to a photo further down, as before.
    const drawing = isDrawing ? file : embeddedDrawing && (!firstImage || this.plugin.excalidraw.canPicture(embeddedDrawing)) ? embeddedDrawing : null;
    const thumbnailBasename = drawing ? null : firstImage;
    const attachment = thumbnailBasename
      ? this.resolveAttachmentResource(file, thumbnailBasename)
      : null;
    // "Show images on cards" off: the picture leaves the card only. The note still opens with its photo.
    const showImages = this.plugin.settings.showCardImages;
    const cardPhoto = showImages ? attachment : null;
    const cardDrawing = showImages ? drawing : null;
    // Voice-memo cards have no image thumb but do have an audio embed —
    // show an equalizer banner so the card type is visually recognizable.
    const audioBasename = isDrawing || cardPhoto || cardDrawing ? null : extractFirstEmbeddedAudio(content);

    // Every part of the card body, including the thumbnail, opens the editor.
    // The full image is available by clicking it inside the opened editor.
    let openedAttachment = attachment;
    body.addEventListener("click", () => {
      if (this.selectionMode) { this.toggleSelect(file.path); return; }
      this.openEditModal(file, openedAttachment);
    });

    // A photo, drawing or voice banner on top: the card turns about its top edge, so the photo lies on the paper.
    if (cardPhoto || cardDrawing || audioBasename) cardEl.addClass("has-cover");
    if (cardPhoto) {
      const thumbWrap = body.createDiv({ cls: "jotdrop-card-thumbnail" });
      const img = thumbWrap.createEl("img");
      let current = cardPhoto;
      const fallbacks = [...cardPhoto.fallbacks];
      img.src = current.resourcePath;
      this.keepPhotoSize(img);
      img.alt = "";
      img.loading = "lazy";
      // Keep large photo decodes off the main thread during scrolling.
      img.decoding = "async";
      // Prevent the browser's native image drag from hijacking a card drag.
      img.draggable = false;
      // On a broken path, walk the fallback locations (e.g. archived note →
      // attachment still in the notes folder) before hiding the wrapper.
      img.addEventListener("error", () => {
        const next = fallbacks.shift();
        if (next) {
          current = { resourcePath: next.resourcePath, file: null, vaultPath: next.vaultPath, fallbacks: [] };
          openedAttachment = current;
          img.src = next.resourcePath;
        } else {
          thumbWrap.remove();
        }
      });
    } else if (cardDrawing) {
      this.renderDrawingThumb(body, cardDrawing);
    } else if (audioBasename) {
      const banner = body.createDiv({ cls: "jotdrop-card-voice-banner" });
      banner.setAttribute("aria-label", t("voice_memo_card_label"));
      const iconEl = banner.createSpan({ cls: "jotdrop-card-voice-icon" });
      setIcon(iconEl, "audio-lines");
      // Like the website: the memo plays on the card, without opening the note (Eric, 29 Oct).
      const sound = this.resolveAttachmentResource(file, audioBasename);
      if (sound) {
        const player = body.createEl("audio", { cls: "jotdrop-card-voice-player", attr: { controls: "", preload: "none", src: sound.resourcePath, "aria-label": t("voice_memo_card_label") } });
        for (const type of ["click", "pointerdown", "mousedown"]) player.addEventListener(type, (e) => e.stopPropagation());
        this.watchPlayer(player);
      }
    }

    const titleEl = body.createEl("h3", { cls: "jotdrop-card-title", text: titleText });
    if (titleSide === "rtl" || appSide === "rtl") titleEl.dir = titleSide || appSide;

    if (meta.reminder) {
      const ms = parseReminderMs(meta.reminder);
      if (Number.isFinite(ms)) {
        const overdue = ms < Date.now();
        const badge = body.createDiv({
          cls: `jotdrop-card-reminder${overdue ? " is-overdue" : ""}`,
        });
        badge.createSpan({
          cls: "jotdrop-card-reminder-label",
          text: overdue ? t("reminder_badge_overdue") : t("reminder_badge_due"),
        });
        badge.createSpan({
          cls: "jotdrop-card-reminder-rel",
          text: formatReminderShort(meta.reminder),
        });
      }
    }

    // A paper's expiry date: the words say expired or not, the class only adds emphasis.
    const expiresBadge = formatExpiresBadge(meta.expires);
    if (expiresBadge) {
      body.createDiv({ cls: `jotdrop-card-expires${expiresBadge.expired ? " is-expired" : ""}`, text: expiresBadge.text });
    }

    if (meta.reminder && meta.reminderRepeat) {
      const repeatLabel = formatRepeatShort(meta.reminderRepeat);
      if (repeatLabel) {
        const rbadge = body.createDiv({ cls: "jotdrop-card-repeat" });
        rbadge.createSpan({ cls: "jotdrop-card-repeat-icon", text: "🔁" });
        rbadge.createSpan({ cls: "jotdrop-card-repeat-label", text: repeatLabel });
      }
    }

    // A cloud conflict copy says what it is and opens the comparison right here.
    if (file.name.includes(".cloud-conflict-") && this.plugin.cloud?.enabled) {
      const conflict = body.createDiv({ cls: "jotdrop-card-conflict" });
      conflict.createEl("p", { text: "Changed in two places: this is the other version." });
      // In a group the other version is simply a note here; the comparison only knows the own cloud.
      if (!this.plugin.cloud?.spaceOf(file.path)) {
        const review = conflict.createEl("button", { cls: "mod-cta", text: "Resolve now" });
        review.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.selectionMode) { this.toggleSelect(file.path); return; }
          new ConflictReviewModal(this.app, this.plugin.cloud, file.path).open();
        });
      }
    }

    if (previewRows.length) {
      const preview = body.createDiv({ cls: "jotdrop-card-preview" });
      let expectedContent = content;
      const controller = cardPreview(preview, previewRows, {
        isTask: (row: PreviewRow) => row.index !== undefined,
        // Only tasks: a checklist card. Tasks and other text: a mixed card, its tasks with real boxes too.
        isChecked: (row: PreviewRow) => Boolean(row.checked),
        isMeta: (row: PreviewRow) => tagOnly(row.text),
        atomic: (row: PreviewRow) => Boolean(row.table),
        level: (row: PreviewRow) => row.level ?? 0,
        render: (row: PreviewRow, asText: boolean) => {
          if (row.table) {
            const table = cardTable(preview.ownerDocument, row.table, {
              plain: previewPlain,
              more: (columns: number, rows: number) => [
                columns ? t(columns === 1 ? "table_more_column" : "table_more_columns", String(columns)) : "",
                rows ? t(rows === 1 ? "table_more_row" : "table_more_rows", String(rows)) : "",
              ].filter(Boolean).join(" · "),
            });
            if (row.dir) table.dir = row.dir;
            return table;
          }
          const el = createDiv({ cls: row.index === undefined || asText ? "jotdrop-preview-line" : "jotdrop-preview-task" });
          if (row.level) el.addClass(`jotdrop-level-${row.level}`);
          // On the row itself: the box and the pen's stroke follow its side.
          if (row.dir) el.dir = row.dir;
          if (row.index === undefined || asText) el.setText(row.text);
          else {
            renderInlinePreview(el, row.text, row.index);
            wrapTaskText(el);
            el.querySelector(".jotdrop-task-text")?.setAttribute("data-preview-task-text", "");
            el.querySelector("button")?.setAttribute("aria-label", row.text.replace(/^[ \t]*[☐☑][ \t]*/, ""));
          }
          return el;
        },
        truncated: plainTruncated,
        // "+3 more", "+3 checked items", or both in one line: "+5 more (3 checked)" (#41). A tap on it is a tap on the card.
        countLabel: (more: number, checked: number) => more && checked ? t("preview_more_checked", String(more + checked), String(checked))
          : more ? t("preview_more", String(more)) : t(checked === 1 ? "preview_checked_one" : "preview_checked_many", String(checked)),
      });
      this.cardPreviews.push(controller);
      preview.addEventListener("click", (e) => {
        if (this.selectionMode) {
          e.stopPropagation();
          this.toggleSelect(file.path);
          return;
        }
        const toggle = (e.target as HTMLElement).closest<HTMLElement>(".jotdrop-checklist-toggle");
        if (toggle) {
          e.preventDefault();
          e.stopPropagation();
          if (this.showTrash || space?.gone || space?.frozen || file.name.includes(".cloud-conflict-")) { this.openEditModal(file, openedAttachment); return; }
          const index = Number(toggle.dataset.checklistIndex);
          const ticking = toggle.textContent !== "☑";
          void this.toggleChecklist(file, index, toggle, expectedContent).then((result) => {
            if (result === undefined) return;
            const { updated, moved } = result;
            if (moved) {
              // The pen strikes the task in its own place first; then the card shows the new order. Until then the old
              // expected text stays, so another tap on this card meanwhile is refused instead of hitting the wrong task.
              window.setTimeout(() => {
                expectedContent = updated;
                previewRows.splice(0, previewRows.length, ...checklistPreviewRows(updated, titleSide || appSide, appSide));
                controller.fit();
              }, ticking ? STRIKE_MS + 50 : 0);
              return;
            }
            expectedContent = updated;
            const row = previewRows.find((item) => item.index === index);
            if (row) { row.checked = !row.checked; row.text = row.text.replace(/[☐☑]/, row.checked ? "☑" : "☐"); }
            // Once the pen has struck it through, the ticked task joins "+N checked items" (like Keep).
            window.setTimeout(() => controller.fit(), STRIKE_MS + 50);
          });
          return;
        }
        this.handlePreviewClick(e);
      });
    }

    if (urls.length > 0) {
      const linkWrap = body.createDiv({ cls: "jotdrop-card-links" });
      for (const url of urls.slice(0, LINK_CHIPS_VISIBLE)) {
        const chip = linkWrap.createEl("a", {
          cls: "jotdrop-card-link",
          text: hostnameOf(url),
          attr: { href: url, rel: "noopener noreferrer", title: url },
        });
        chip.addEventListener("click", (e) => {
          // Click on chip = open link, not trigger the edit modal.
          // In selection mode it becomes a toggle for the card instead.
          e.stopPropagation();
          e.preventDefault();
          if (this.selectionMode) { this.toggleSelect(file.path); return; }
          window.open(url, "_blank", "noopener,noreferrer");
        });
      }
      if (urls.length > LINK_CHIPS_VISIBLE) {
        const more = linkWrap.createSpan({
          cls: "jotdrop-card-link-more",
          text: `+${urls.length - LINK_CHIPS_VISIBLE}`,
          attr: { title: t("link_chip_more_tooltip") },
        });
        more.addEventListener("click", (e) => {
          // "+N" passes through to the card click → edit modal shows full content.
          // Do not stop.
          void e;
        });
      }
    }

    // Every other file (a pdf, an offer) as a chip with its name and size, like the website; a click opens it.
    const documents = isDrawing ? [] : findEmbeddedDocumentBasenames(stripFrontmatter(content))
      .filter((name) => this.app.metadataCache.getFirstLinkpathDest(name, file.path)?.extension !== "md");
    if (documents.length > 0) {
      const fileWrap = body.createDiv({ cls: "jotdrop-card-files" });
      for (const name of documents.slice(0, FILE_CHIPS_VISIBLE)) {
        renderFileChip(this.plugin, fileWrap, file, name, {
          open: () => { if (this.selectionMode) this.toggleSelect(file.path); else void this.plugin.openAttachment(file, name); },
        });
      }
      // "+ N files" passes through to the card click: the editor shows them all.
      const rest = documents.length - FILE_CHIPS_VISIBLE;
      if (rest > 0) fileWrap.createSpan({ cls: "jotdrop-card-link-more", text: rest === 1 ? t("attach_more_one") : t("attach_more_many", String(rest)) });
    }

    if (meta.labels.length > 0 || cardTags(meta).length > 0) {
      const tagWrap = body.createDiv({ cls: "jotdrop-card-tags" });
      // Like the website: a chip filters the view by its label or tag; while selecting it selects the card.
      const filterBy = (chip: HTMLElement, toggle: () => void): void => {
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.selectionMode) this.toggleSelect(file.path);
          else toggle();
        });
      };
      // Labels first, then #tags; at most four and the rest as "+N", which opens the note (Eric, 29 Oct).
      const chips: HTMLElement[] = [];
      // Label icon in front: a label differs from a #tag by shape, not by color.
      // A long name is cut with "…" on the card (styles.css); the whole name is the chip's tooltip.
      for (const label of meta.labels) {
        const name = drawerName(label) || label;
        const chip = tagWrap.createSpan({ cls: "jotdrop-card-tag jotdrop-card-label", attr: { role: "button", tabindex: "0", title: name } });
        setIcon(chip.createSpan({ cls: "jotdrop-card-label-icon" }), isPaperDrawer(label) ? PAPER_DRAWER_ICON : "tag");
        // A small drawer shows its own name next to the drawer icon and opens that drawer.
        chip.createSpan({ cls: "jotdrop-card-label-text", text: name });
        filterBy(chip, () => (isPaperDrawer(label) ? this.selectPaper(label) : this.toggleLabelFilter(label)));
        chips.push(chip);
      }
      for (const tag of cardTags(meta)) {
        const chip = tagWrap.createSpan({ cls: "jotdrop-card-tag", text: `#${tag}`, attr: { role: "button", tabindex: "0", title: `#${tag}` } });
        filterBy(chip, () => this.toggleTagFilter(tag));
        chips.push(chip);
      }
      for (const chip of chips.slice(CARD_CHIPS_VISIBLE)) chip.remove();
      if (chips.length > CARD_CHIPS_VISIBLE) {
        tagWrap.createSpan({ cls: "jotdrop-card-tag-more", text: `+${chips.length - CARD_CHIPS_VISIBLE}`, attr: { title: t("tag_chip_more_tooltip") } });
      }
    }

    // Like Android: when the note last changed.
    body.createDiv({ cls: "jotdrop-card-date", text: formatChangedAgo(file.stat.mtime), attr: { title: new Date(file.stat.mtime).toLocaleString() } });

    const actions = cardEl.createDiv({ cls: "jotdrop-card-actions" });

    if (this.showTrash) {
      const restoreBtn = actions.createEl("button", {
        cls: "jotdrop-card-action",
        attr: { "aria-label": t("action_restore") },
      });
      setIcon(restoreBtn, "archive-restore");
      restoreBtn.addEventListener("click", voidAsync(async (e) => {
        e.stopPropagation();
        await this.moveToFolder(file, normalizePath(this.plugin.settings.notesFolder), "notice_restored");
      }));
      const foreverBtn = actions.createEl("button", {
        cls: "jotdrop-card-action is-destructive",
        attr: { "aria-label": t("action_delete_forever") },
      });
      setIcon(foreverBtn, "trash-2");
      foreverBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        new ConfirmModal(
          this.app,
          {
            title: t("delete_forever_title", file.basename),
            message: t("bulk_delete_message"),
            confirmLabel: t("action_delete_forever"),
            destructive: true,
          },
          () => void this.deleteForever(file),
        ).open();
      });
      return;
    }

    const colorBtn = actions.createEl("button", {
      cls: "jotdrop-card-action",
      attr: { "aria-label": t("action_color") },
    });
    setIcon(colorBtn, "palette");
    colorBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showColorMenu(e, file, meta, cardEl);
    });

    const editBtn = actions.createEl("button", {
      cls: "jotdrop-card-action",
      attr: { "aria-label": t("action_edit") },
    });
    setIcon(editBtn, "pencil");
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openEditModal(file, openedAttachment);
    });

    const inGroup = this.plugin.cloud?.spaceOf(file.path);
    if (!inGroup) {
      const archiveBtn = actions.createEl("button", {
        cls: "jotdrop-card-action",
        attr: { "aria-label": archived ? t("action_unarchive") : t("action_archive") },
      });
      setIcon(archiveBtn, archived ? "archive-restore" : "archive");
      archiveBtn.addEventListener("click", voidAsync(async (e) => {
        e.stopPropagation();
        await this.toggleArchive(file, archived);
      }));
    }

    const moreBtn = actions.createEl("button", {
      cls: "jotdrop-card-action",
      attr: { "aria-label": t("action_more") },
    });
    setIcon(moreBtn, "more-vertical");
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = new Menu();
      const cloud = this.plugin.cloud;
      const sharedNote = cloud?.spaceOf(file.path);
      // A conflict copy is only on this device: in a group's folder it would never go up.
      if (cloud?.signedIn && cloud.enabled && !this.showTrash && !archived && (sharedNote || !file.name.includes(".cloud-conflict-"))) {
        menu.addItem((i) => sharedNote
          ? i.setTitle(sharedNote.frozen || sharedNote.gone ? "Copy to my notes" : "Move to my notes").setIcon("user").onClick(() => {
            if (sharedNote.frozen || sharedNote.gone) { void cloud.moveToMine(file); return; }
            new ConfirmModal(
              this.app,
              { title: "Move to my notes", message: "This removes the note for everyone in the group. You keep it in your own notes.", confirmLabel: "Move to my notes", destructive: true },
              () => void cloud.moveToMine(file),
            ).open();
          })
          : i.setTitle("Share…").setIcon("users").onClick(() => new SharedGroupsModal(this.app, cloud, file).open()));
      }
      if (canAttach) {
        menu.addItem((i) => i.setTitle(t("action_attach_file")).setIcon("paperclip").onClick(() => this.plugin.pickAttachments((files) => void this.attachFiles(file, files))));
      }
      menu.addItem((i) =>
        i
          .setTitle(t("action_open_in_tab"))
          .setIcon("file-plus")
          .onClick(async () => {
            await this.app.workspace.getLeaf("tab").openFile(file);
          })
      );
      if (!inGroup) menu.addItem((i) =>
        i
          .setTitle(t("action_move_to_folder"))
          .setIcon("folder-output")
          .onClick(() => {
            new FolderPickerModal(
              this.app,
              t("folder_picker_move_placeholder"),
              (folder) => { void this.moveNote(file, folder.path); },
            ).open();
          })
      );
      if (!inGroup) menu.addItem((i) =>
        i
          .setTitle(t("action_copy_to_folder"))
          .setIcon("copy")
          .onClick(() => {
            new FolderPickerModal(
              this.app,
              t("folder_picker_copy_placeholder"),
              (folder) => { void this.copyNote(file, folder.path); },
            ).open();
          })
      );
      if (this.plugin.cloud?.enabled && !file.name.includes(".cloud-conflict-") && !inGroup) {
        menu.addItem((i) =>
          i
            .setTitle("Version history")
            .setIcon("history")
            .onClick(() => new NoteHistoryModal(this.app, this.plugin.cloud, file.path).open())
        );
      }
      if (this.plugin.cloud?.enabled && !file.name.includes(".cloud-conflict-") && file.extension === "md") {
        menu.addItem((i) =>
          i
            .setTitle("Share as a link")
            .setIcon("link")
            .onClick(() => new NoteLinkModal(this.app, this.plugin.cloud, file).open())
        );
      }
      if (!this.showTrash && !this.plugin.excalidraw.isDrawingFile(file)) {
        menu.addItem((i) => i.setTitle(t("action_ask_about_note")).setIcon("sparkles").onClick(() => this.openAsk({ file })));
        menu.addItem((i) => i.setTitle(t("action_ai_summarize")).setIcon("sparkles").onClick(() => this.openAsk({ file, summarize: true })));
        // Version 2: only on a card with such a file; a receipt changes the note, so not in a group that is read-only.
        const kinds = aiFileKinds(content);
        if (kinds.has("audio")) menu.addItem((i) => i.setTitle(t("action_ai_transcribe")).setIcon("audio-lines").onClick(() => this.openAsk({ file, action: "transcribe" })));
        if (kinds.has("image")) menu.addItem((i) => i.setTitle(t("action_ai_read_photo")).setIcon("scan-text").onClick(() => this.openAsk({ file, action: "photo" })));
        if ((kinds.has("image") || kinds.has("pdf")) && !groupNote?.frozen && !groupNote?.gone) {
          menu.addItem((i) => i.setTitle(t("action_ai_receipt")).setIcon("receipt").onClick(() => this.openAsk({ file, action: "receipt" })));
        }
      }
      // Attachments stay: the note in Trash still shows them and can come back.
      menu.addItem((i) =>
        i
          .setTitle(t("action_move_to_trash"))
          .setIcon("trash-2")
          .onClick(async () => {
            // A conflict copy is only on this device; any other note in a group is the group's.
            if (!inGroup || file.name.includes(".cloud-conflict-")) {
              // A live list link stays on the note and does not bring it back: who throws the note away chooses whether the link ends too.
              const linked = cloud && !inGroup ? cloud.listLinksOf(file.path) : [];
              if (cloud && linked.length) { new EndListLinkModal(this.app, cloud, linked, () => void this.moveToFolder(file, this.trashFolder(), "notice_trashed")).open(); return; }
              await this.moveToFolder(file, this.trashFolder(), "notice_trashed");
              return;
            }
            new ConfirmModal(
              this.app,
              {
                title: t("action_move_to_trash"),
                message: "This removes the note for everyone in the group. A copy goes to your Trash; restoring it puts it in your own notes.",
                confirmLabel: t("action_move_to_trash"),
                destructive: true,
              },
              () => void this.moveToFolder(file, this.trashFolder(), "notice_trashed"),
            ).open();
          })
      );
      if (!inGroup) {
        menu.addSeparator();
        menu.addItem((i) =>
          i
            .setTitle(t("label_picker_open"))
            .setIcon("folder-plus")
            .onClick(() => { void this.promptAssignLabel(file); })
        );
      }
      this.showMenu(menu, e);
    });
  }

  /** Saves the files and puts their embeds at the end of the note, like "Attach file" in the editor. */
  private async attachFiles(note: TFile, files: File[]): Promise<void> {
    try {
      await this.plugin.appendEmbeds(note, await this.plugin.saveAttachedFiles(note, files));
    } catch (err) {
      new Notice(t("notice_save_failed", err instanceof Error ? err.message : String(err)));
    }
  }

  /** Desktop: files dragged from the computer onto a card are attached to that note. Card reordering is a different drag. */
  private attachFileDrop(cardEl: HTMLElement, note: TFile): void {
    const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    cardEl.addEventListener("dragover", (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      cardEl.addClass("is-file-over");
    });
    cardEl.addEventListener("dragleave", (e) => {
      if (!cardEl.contains(e.relatedTarget as Node | null)) cardEl.removeClass("is-file-over");
    });
    cardEl.addEventListener("drop", (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      cardEl.removeClass("is-file-over");
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) void this.attachFiles(note, files);
    });
  }

  /** Plays a moment that began at `at`, or the rest of it when the card was rebuilt meanwhile. */
  private playMoment(el: HTMLElement, cls: string, at: number | undefined, ms: number): void {
    const elapsed = Date.now() - (at ?? -Infinity);
    if (elapsed >= ms) return;
    el.addClass(cls);
    el.style.setProperty("--jotdrop-since", `-${elapsed}ms`);
  }

  private sealedStamp(elapsed: number): HTMLElement {
    const stamp = createSpan({ cls: "jotdrop-card-stamp", attr: { "aria-hidden": "true" } });
    setIcon(stamp.createSpan({ cls: "jotdrop-card-stamp-icon" }), "lock");
    stamp.appendText(t("stamp_sealed"));
    stamp.style.setProperty("--jotdrop-since", `-${elapsed}ms`);
    stamp.addEventListener("animationend", () => stamp.remove());
    return stamp;
  }

  /** The "Sealed" stamp, never before the cloud holds a note made here just now. */
  private sealFresh(): void {
    const uploaded = this.plugin.cloud?.lastUploaded;
    if (!uploaded?.size || !this.gridEl) return;
    const now = Date.now();
    for (const [path, at] of this.freshAt) {
      if (now - at > FRESH_MS) this.freshAt.delete(path);
      if (!uploaded.has(path) || !this.freshAt.delete(path)) continue;
      this.sealedAt.set(path, now);
      const card = Array.from(this.gridEl.querySelectorAll<HTMLElement>(".jotdrop-card")).find((el) => el.dataset.path === path);
      card?.appendChild(this.sealedStamp(0));
    }
  }

  private async toggleChecklist(file: TFile, index: number, toggle: HTMLElement, expected?: string): Promise<{ updated: string; moved: boolean } | undefined> {
    if (!Number.isInteger(index) || index < 0) return;
    try {
      const wasChecked = toggle.textContent === "☑";
      this.plugin.suppressModifyOnce(file.path);
      let result = { updated: "", moved: false };
      await this.app.vault.process(file, (content) => {
        // Only the body decides which task an index means; an own color change rewrites just the frontmatter.
        if (expected !== undefined && checklistBody(content) !== checklistBody(expected)) throw new Error(t("preview_changed"));
        result = tickChecklistItem(content, index, this.plugin.settings.moveChecked);
        return result.updated;
      });
      toggle.setText(wasChecked ? "☐" : "☑");
      toggle.setAttribute("aria-checked", String(!wasChecked));
      // The pen draws its line through a task just ticked.
      toggle.nextElementSibling?.toggleClass("just-struck", !wasChecked);
      return result;
    } catch (err) {
      new Notice(t("notice_error", err instanceof Error ? err.message : String(err)));
      void this.render();
    }
  }

  private handlePreviewClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const wiki = target.closest<HTMLElement>(".jotdrop-wikilink");
    if (wiki) {
      e.preventDefault();
      e.stopPropagation();
      const href = wiki.dataset.href;
      if (!href) return;
      const dest = this.app.metadataCache.getFirstLinkpathDest(href, "");
      if (dest) {
        void this.app.workspace.getLeaf(false).openFile(dest);
      } else {
        new Notice(t("notice_note_not_found", href));
      }
      return;
    }
    const url = target.closest<HTMLElement>(".jotdrop-url");
    if (url) {
      e.preventDefault();
      e.stopPropagation();
      const href = url.dataset.href;
      if (href) this.showLinkBar(url, href);
    }
  }

  private showLinkBar(anchor: HTMLElement, href: string): void {
    activeDocument.body.querySelectorAll(".jotdrop-link-bar").forEach((el) => el.remove());

    const bar = activeDocument.body.createDiv({ cls: "jotdrop-link-bar" });
    const urlSpan = bar.createSpan({ cls: "jotdrop-link-bar-url" });
    urlSpan.setText(href.length > 60 ? `${href.slice(0, 57)}…` : href);
    const openBtn = bar.createEl("button", {
      cls: "jotdrop-link-bar-open",
      text: t("action_open_link"),
    });
    const closeBtn = bar.createEl("button", {
      cls: "jotdrop-link-bar-close",
      attr: { "aria-label": t("action_close") },
      text: "×",
    });

    const dismiss = () => {
      if (bar.isConnected) bar.remove();
      activeDocument.removeEventListener("click", outsideHandler, true);
      window.clearTimeout(timer);
    };
    openBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      window.open(href, "_blank", "noopener,noreferrer");
      dismiss();
    });
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      dismiss();
    });

    const outsideHandler = (ev: MouseEvent) => {
      if (!bar.contains(ev.target as Node)) dismiss();
    };
    window.setTimeout(() => activeDocument.addEventListener("click", outsideHandler, true), 0);
    const timer = window.setTimeout(dismiss, 4500);

    const rect = anchor.getBoundingClientRect();
    // Render temporarily to know the bar width, then position correctly.
    const barRect = bar.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(window.innerWidth - barRect.width - 8, rect.left),
    );
    const top = rect.bottom + 6 + barRect.height > window.innerHeight
      ? rect.top - barRect.height - 6
      : rect.bottom + 6;
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
  }

  /**
   * Writes a color that the caller puts on the card itself. In place: drawing the board again would move the card to
   * the top, because the write bumps its time and the grid re-sorts.
   */
  private async recolor(file: TFile, color: ColorName): Promise<void> {
    this.plugin.suppressModifyOnce(file.path);
    const drawn = this.lastCards.find((card) => card.file.path === file.path)?.meta;
    const before = drawn?.color;
    // Before the write: showsOldProperties is asked as soon as Obsidian has read it.
    if (drawn) drawn.color = color;
    try {
      await updateMeta(this.app, file, { color });
    } catch (err) {
      if (drawn && before) drawn.color = before;
      throw err;
    }
  }

  private showColorMenu(event: MouseEvent, file: TFile, meta: NoteMeta, cardEl: HTMLElement): void {
    const menu = new Menu();
    for (const name of COLOR_NAMES) {
      menu.addItem((i) =>
        i
          .setTitle(colorLabel(name))
          .setIcon(name === meta.color ? "check" : "circle")
          .onClick(async () => {
            await this.recolor(file, name);
            meta.color = name;
            if (name === "default") {
              delete cardEl.dataset.color;
            } else {
              cardEl.dataset.color = name;
            }
          }),
      );
    }
    this.showMenu(menu, event);
  }

  /**
   * The picture slot of a card for an Excalidraw drawing. A fresh export next to
   * the drawing comes first (no plugin needed), then the Excalidraw plugin's own
   * rendering, then an older export; the words "Excalidraw drawing" show until a
   * picture is there, and stay when there is none.
   */
  private renderDrawingThumb(body: HTMLElement, drawing: TFile): void {
    const previews = this.plugin.excalidraw;
    const label = t("excalidraw_card_label");
    const wrap = body.createDiv({ cls: "jotdrop-card-thumbnail jotdrop-card-drawing" });
    const placeholder = (): void => {
      wrap.empty();
      wrap.addClass("is-placeholder");
      setIcon(wrap.createSpan({ cls: "jotdrop-card-drawing-icon" }), "pen-tool");
      wrap.createSpan({ cls: "jotdrop-card-drawing-label", text: label });
    };
    const show = (src: string, onError: () => void): void => {
      wrap.empty();
      wrap.removeClass("is-placeholder");
      const img = wrap.createEl("img");
      img.alt = label;
      img.decoding = "async";
      img.draggable = false;
      img.addEventListener("error", onError);
      img.src = src;
    };
    const found = previews.findExport(drawing);
    const old = found && !found.fresh ? found.file : null;
    const useOld = (): void => (old ? show(previews.resourcePath(old), placeholder) : placeholder());
    const usePlugin = (): void => {
      placeholder();
      void previews.render(drawing).then((url) => {
        if (!wrap.isConnected) return;
        if (url) show(url, useOld);
        else useOld();
      });
    };
    if (found?.fresh) show(previews.resourcePath(found.file), usePlugin);
    else usePlugin();
  }

  /**
   * Resolves an embedded image to a resource path usable as `<img src>`.
   *
   * Candidates are produced by `JotDropPlugin.resolveAssetCandidates()` and are
   * deterministic (effective folder first, then Obsidian-resolved, then legacy
   * `.attachments` locations). Existence checks are async, so the `<img>` error
   * handler walks the fallback list instead — an archived note's attachment
   * still lives in the configured assets folder (archiving moves only the .md).
   */
  private resolveAttachmentResource(
    noteFile: TFile,
    basename: string,
  ): AttachmentResource | null {
    const candidates = this.plugin.resolveAssetCandidates(noteFile, basename);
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

  /**
   * Moves the note to a different folder. Afterwards it falls outside
   * `notesFolder` → disappears automatically from the view on refresh.
   */
  private async moveNote(file: TFile, targetFolder: string): Promise<void> {
    const target = normalizePath(`${targetFolder}/${file.name}`);
    if (target === file.path) return;
    if (this.app.vault.getAbstractFileByPath(target)) {
      new Notice(t("notice_target_exists"));
      return;
    }
    try {
      // Out of the JotDrop folders: its labels stay in the list (R2).
      await this.plugin.labels.keep(readMeta(this.app, file).labels);
      await this.app.fileManager.renameFile(file, target);
      new Notice(t("notice_moved", targetFolder || "/"));
    } catch (err) {
      new Notice(t("notice_error", err instanceof Error ? err.message : String(err)));
    }
    this.plugin.refreshViews();
  }

  /**
   * Makes a copy of the note in a different folder. The original stays in
   * `notesFolder`; embedded attachments are NOT copied (wikilinks keep working
   * because it is the same vault).
   */
  private async copyNote(file: TFile, targetFolder: string): Promise<void> {
    const target = normalizePath(`${targetFolder}/${file.name}`);
    if (target === file.path) return;
    if (this.app.vault.getAbstractFileByPath(target)) {
      new Notice(t("notice_target_exists"));
      return;
    }
    try {
      const content = await this.app.vault.read(file);
      if (!this.app.vault.getAbstractFileByPath(targetFolder) && targetFolder) {
        await this.app.vault.createFolder(targetFolder);
      }
      await this.app.vault.create(target, content);
      new Notice(t("notice_copied", targetFolder || "/"));
    } catch (err) {
      new Notice(t("notice_error", err instanceof Error ? err.message : String(err)));
    }
    this.plugin.refreshViews();
  }

  private async moveArchivedFile(file: TFile, folder: string): Promise<void> {
    let target = normalizePath(`${folder}/${file.name}`);
    if (target === file.path) return;
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder);
    }
    let suffix = 1;
    while (this.app.vault.getAbstractFileByPath(target)) {
      target = normalizePath(`${folder}/${file.basename} (${suffix++}).${file.extension}`);
    }
    // To the trash: its labels stay in the list (R2); those of a group's note are not yours (R11).
    if (folder === this.trashFolder() && !this.plugin.cloud?.spaceOf(file.path)) await this.plugin.labels.keep(readMeta(this.app, file).labels);
    await this.app.fileManager.renameFile(file, target);
  }

  private async toggleArchive(file: TFile, currentlyArchived: boolean): Promise<void> {
    const archiveFolder = normalizePath(this.plugin.settings.archiveFolder);
    const notesFolder = normalizePath(this.plugin.settings.notesFolder);
    await this.moveToFolder(file, currentlyArchived ? notesFolder : archiveFolder,
      currentlyArchived ? "notice_unarchived" : "notice_archived");
  }

  private async deleteForever(file: TFile): Promise<void> {
    const stillReferenced = await this.collectReferencedAttachmentBasenames(new Set([file.path]));
    await this.trashNoteWithOrphanedAttachments(file, stillReferenced);
    new Notice(t("notice_deleted", file.basename));
    this.plugin.refreshViews();
  }

  private async moveToFolder(file: TFile, folder: string, noticeKey: string): Promise<void> {
    const name = file.basename;
    try {
      await this.moveArchivedFile(file, folder);
      new Notice(t(noticeKey, name));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(t("notice_error", message));
    }
    this.plugin.refreshViews();
  }
}

function computeTagFrequency(cards: CardData[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const c of cards) {
    for (const tag of cardTags(c.meta)) {
      freq.set(tag, (freq.get(tag) ?? 0) + 1);
    }
  }
  return freq;
}

/** How many of these cards have each label, by its name in lower case. */
function computeLabelFrequency(cards: CardData[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const c of cards) {
    for (const label of new Set(c.meta.labels.map((name) => name.toLowerCase()))) freq.set(label, (freq.get(label) ?? 0) + 1);
  }
  return freq;
}

function isUnder(filePath: string, folderPath: string): boolean {
  if (!folderPath) return false;
  const f = folderPath.replace(/\/+$/, "");
  return filePath === f || filePath.startsWith(`${f}/`);
}

/**
 * Stable creation timestamp (ms) used for ordering. Reads the timestamp baked
 * into the filename (`YYYY-MM-DD HHMMSS …`, written by both the Android app and
 * the plugin at capture time), which never changes when a note is later edited
 * — unlike mtime. That is what kept cards jumping to the top on every open/edit.
 * Falls back to the filesystem creation time for notes without a stamped name.
 */
function noteCreatedMs(file: TFile): number {
  const m = file.basename.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2})(\d{2})/);
  if (m) {
    const ms = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  // No stamped name: take the earliest of ctime/mtime. Syncthing preserves
  // mtime but NOT ctime — on a synced device ctime is the sync moment, which
  // pushed old unstamped notes above genuinely new ones. mtime-fallback also
  // matches the Android app (lastModified).
  return Math.min(file.stat.ctime, file.stat.mtime);
}

function sortFiles(files: TFile[], mode: string): TFile[] {
  const sorted = [...files];
  switch (mode) {
    case "modified-asc":
      sorted.sort((a, b) => a.stat.mtime - b.stat.mtime);
      break;
    case "created-asc":
      sorted.sort((a, b) => noteCreatedMs(a) - noteCreatedMs(b));
      break;
    case "title-asc":
      sorted.sort((a, b) => a.basename.localeCompare(b.basename));
      break;
    case "modified-desc":
      sorted.sort((a, b) => b.stat.mtime - a.stat.mtime);
      break;
    // Stable, edit-proof order is the default: newest on top, older at the
    // bottom, and opening a card no longer reshuffles the grid.
    case "created-desc":
    default:
      sorted.sort((a, b) => noteCreatedMs(b) - noteCreatedMs(a));
      break;
  }
  return sorted;
}

/**
 * Manual-sort rank for a card: its explicit `order`, or the fallback
 * negative filename stamp for stamped notes (newest first), or zero for unstamped
 * notes whose mutable filesystem timestamps cannot provide a stable rank.
 */
function manualRank(card: CardData): number {
  return rankForManualOrder(card.meta.order, card.file.basename);
}

/** Manual order comparison: ascending rank, then deterministic filename tie-break. */
function compareManualCards(a: CardData, b: CardData): number {
  const ra = manualRank(a);
  const rb = manualRank(b);
  if (ra !== rb) return ra - rb;
  return a.file.name.localeCompare(b.file.name);
}

/**
 * Title source: first non-blank, non-embed line. Markdown heading markers
 * (`#`, `*`, `_`, `` ` ``, `>`) plus the supported list markers (including
 * checklists) are stripped. Result is truncated to `TITLE_MAX_WORDS` with "…".
 * Empty title → fall back to `fallback` (filename).
 */
function extractTitle(content: string, fallback: string): string {
  const body = stripFrontmatter(content);
  const lines = body.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  for (const line of lines) {
    if (/^!\[\[[^\]]+\]\]$/.test(line)) continue;
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(line)) continue;
    if (/^<!--/.test(line)) continue;
    // plainPreviewText also shows escaped `\#tag` from shared text as Obsidian's reading view does.
    const cleaned = plainPreviewText(line
      .replace(/^-[ \t]+\[[ xX]\](?:[ \t]+|$)/, "")
      .replace(/^(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)/, "")
      .replace(/^#+\s*/, ""))
      .replace(/^[*_`>]+\s*/, "")
      .trim();
    if (!cleaned) continue;
    return truncateWords(cleaned, TITLE_MAX_WORDS, TITLE_MAX_CHARS);
  }
  return fallback;
}

/**
 * Body for the card: without frontmatter, embeds, heading signs, URLs,
 * preview-comment markers and Markdown formatting marks. Leading list
 * indentation is preserved. Truncated to
 * `PREVIEW_MAX_WORDS` with "…".
 * URLs are stripped because they are shown separately as chips at the bottom.
 */
function extractPreview(content: string): string {
  const all = stripFrontmatter(content).split("\n");
  // Like Android: the first line, a heading too, is the card title, so the text does not repeat it; a list item stays.
  const first = all.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !/^!\[\[[^\]]+\]\]$|^!\[[^\]]*\]\([^)]+\)$|^<!--/.test(trimmed);
  });
  const body = first >= 0 && !/^\s*(?:[-*+][ \t]|\d{1,9}[.)][ \t])/.test(all[first])
    ? all.filter((_line, index) => index !== first).join("\n")
    : all.join("\n");
  const stripped = body
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/<!--\s*(?:jotdrop|diexar)-preview:.*?-->/g, "")
    // A heading further down keeps its words without the # signs, like on Android and the website.
    .replace(/^\s{0,3}#{1,6}[ \t]+/gm, "")
    // A card shows no Markdown signs (Eric): any link keeps only its label.
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, "$1")
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_link: string, name: string, alias?: string) => alias || name.replace(/#.*$/, ""))
    .replace(/https?:\/\/\S+/g, "");
  const lines = plainPreviewText(stripped)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const rest = checklistToGlyphs(lines.join("\n"));
  if (!rest) return "";
  // Every task stays on the card, however many, so all of them tick from the overview (Eric, 7 nov).
  if (/^[ \t]*[☐☑]/m.test(rest)) return rest;
  return truncateWords(rest, PREVIEW_MAX_WORDS, PREVIEW_MAX_CHARS);
}

/**
 * Truncates after `maxWords` words or `maxChars` characters, whichever comes
 * first, while preserving the original whitespace (newlines included). The card
 * preview renders with `white-space: pre-wrap`, and `renderInlinePreview` matches
 * checklist syntax against line starts — collapsing newlines here would leave
 * every checklist item after the first as raw `- [ ]` text (issue #1).
 *
 * Uses `Array.from(text)` for Unicode-safe character counting so surrogate pairs
 * (emoji) are never split mid-codepoint. At most one ellipsis is appended.
 */
function truncateWords(text: string, maxWords: number, maxChars: number): string {
  const chars = Array.from(text);
  const re = /\S+/g;
  let wordCount = 0;
  let wordEnd = 0;
  let charIdx = 0;
  let bytePos = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    wordCount++;
    const endByte = m.index + m[0].length;
    wordEnd = endByte;
    // Advance charIdx past the characters covered by this match + gap
    while (bytePos < endByte && charIdx < chars.length) {
      bytePos += chars[charIdx].length;
      charIdx++;
    }
    if (wordCount >= maxWords) break;
  }

  const wordTruncated = wordCount >= maxWords && re.exec(text) !== null;
  const charTruncated = chars.length > maxChars;

  if (!wordTruncated && !charTruncated) return text;

  // Pick whichever cut is tighter, preferring the earlier byte position
  if (charTruncated) {
    // Walk the char array to find the byte offset of the maxChars boundary
    let b = 0;
    let c = 0;
    for (const ch of chars) {
      if (c >= maxChars) break;
      b += ch.length;
      c++;
    }
    if (b < wordEnd || !wordTruncated) {
      return `${chars.slice(0, maxChars).join("")}…`;
    }
  }

  return `${text.slice(0, wordEnd)}…`;
}

/**
 * Collects unique `http(s)://` URLs from the body, for the link chips.
 *
 * - Strips embeds so local image paths are excluded.
 * - Drops the first heading line (the title): a URL that is shown as the card
 *   title must not also appear as a separate link chip. This is what produced
 *   two identical links per card on shared TikTok videos — the short link
 *   (`vm.tiktok.com/…`) landed in the title heading while the canonical link
 *   sat in the markdown link.
 * - Parses markdown links `[text](url)` by their target and removes the whole
 *   construct, so a URL used as link *text* is never counted a second time.
 *
 * Dedupe is normalized (lowercase host, no `www.`, no trailing slash) so the
 * same page shared as `www.tiktok.com/x` and `tiktok.com/x/` collapses to one.
 * Insertion order is preserved.
 */
function extractUrls(content: string): string[] {
  let body = stripFrontmatter(content)
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "");
  // Remove the first heading line — its URL (if any) is the card title.
  body = body.replace(/^[ \t]*#{1,6}[ \t]+.*$/m, "");

  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string): void => {
    const clean = raw.replace(/[.,)\]}"'!?;:]+$/, "");
    if (!clean) return;
    const key = canonicalUrlKey(clean);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  // Markdown link targets first; drop the whole `[text](url)` so a URL inside
  // the link text is not matched again below as a bare URL.
  body = body.replace(/\[[^\]\n]*\]\((https?:\/\/[^)\s]+)\)/g, (_m, url: string) => {
    push(url);
    return " ";
  });
  for (const raw of body.match(/https?:\/\/[^\s)<>"']+/g) || []) push(raw);
  return out;
}

/**
 * Normalized key for URL de-duplication: lowercase host without a leading
 * `www.`, path without a trailing slash. Query and hash are kept because they
 * can identify distinct content. Falls back to the trimmed lowercase string.
 */
function canonicalUrlKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.host.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Finds the basename of the first embedded image in the note (extension-
 * filtered — voice memos are handled separately via [extractFirstEmbeddedAudio]).
 */
function extractFirstEmbeddedImage(content: string): string | null {
  return findEmbeddedImageBasenames(stripFrontmatter(content))[0] ?? null;
}

function extractFirstEmbeddedAudio(content: string): string | null {
  return findEmbeddedAudioBasenames(stripFrontmatter(content))[0] ?? null;
}

// Kept for backwards-compat in case main.ts imported this. No longer used.
export { DEFAULT_META };
