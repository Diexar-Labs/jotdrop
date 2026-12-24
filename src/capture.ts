import { App, Notice, Platform, TFile, normalizePath } from "obsidian";
import type JotDropPlugin from "./main";
import { DEFAULT_WARN } from "../cloud/shared/paper.mjs";
import { drawingFileName } from "../cloud/shared/drawing.mjs";
import { EditNoteModal, joinHeadingTitle } from "./edit";
import { cleanFileName, fileKind, renderPendingChip, visibleName } from "./fileKinds";
import { neutralizeBodyHashtags, NoteMeta, updateMeta } from "./metadata";
import { buildLinkNote, detectAllUrls, fetchOg, OgPreview } from "./ogfetch";
import { t } from "./i18n";

/**
 * A new note. It is the window of a note that is opened again (src/edit.ts), so everything that can be done there can be
 * done from the start (Eric, 24 Dec 2026). Nothing is in the vault before Save: files and properties wait here, and
 * Cancel leaves nothing behind.
 */
export class QuickCaptureModal extends EditNoteModal {
  private labels: string[];
  private labelChipsEl!: HTMLElement;
  private labelInputEl: HTMLInputElement | null = null;
  private files: File[] = [];
  private photoUrl = "";

  constructor(app: App, plugin: JotDropPlugin, initialLabels: string[] = []) {
    super(app, plugin, null);
    this.labels = initialLabels.filter((l) => typeof l === "string" && l.length > 0);
  }

  protected showNote(): Promise<void> {
    this.titleEl.setText(t("capture_title"));
    this.warnChoice = DEFAULT_WARN;
    this.state = {
      title: "",
      body: "",
      embedLines: [],
      color: "default",
      tags: [],
      pinned: false,
      reminder: null,
      reminderRepeat: null,
      reminderUntil: null,
      reminderLimit: null,
      expires: null,
    };
    this.buildLayout();
    window.setTimeout(() => this.editor?.focus(), 50);
    return Promise.resolve();
  }

  protected buildLayout(): void {
    super.buildLayout();
    if (!Platform.isMobile) this.footerEl?.createSpan({ cls: "jotdrop-capture-hint", text: t("capture_hint"), prepend: true });
  }

  /** Esc closes a new note without saving it, as the hint next to Save says. */
  protected escapeWindow(): Promise<void> {
    this.close();
    return Promise.resolve();
  }

  /** The window keeps what was chosen; Save writes it. */
  protected changeMeta(patch: Partial<NoteMeta>): Promise<boolean> {
    if (patch.labels) {
      this.labels = patch.labels;
      this.renderLabelChips();
    }
    return Promise.resolve(true);
  }

  protected noteLabels(): string[] {
    return this.labels;
  }

  protected renderControls(parent: HTMLElement): void {
    super.renderControls(parent);

    // Labels — chips and input share the same flex container.
    const labelRow = parent.createDiv({ cls: "jotdrop-edit-labelrow" });
    labelRow.createSpan({ text: t("label_section"), cls: "jotdrop-edit-label" });
    this.labelChipsEl = labelRow.createDiv({ cls: "jotdrop-edit-chips" });
    this.labelInputEl = null;
    this.renderLabelChips();

    this.labelInputEl = this.labelChipsEl.createEl("input", {
      cls: "jotdrop-edit-taginput",
      attr: { type: "text", placeholder: t("label_placeholder") },
    });
    const labelDatalistId = `jotdrop-labelcompletion-capture-${Date.now()}`;
    const labelDatalist = labelRow.createEl("datalist", { attr: { id: labelDatalistId } });
    this.labelInputEl.setAttribute("list", labelDatalistId);
    for (const label of this.labels) {
      labelDatalist.createEl("option", { attr: { value: label } });
    }
    const labelCommit = (restoreFocus = false) => {
      const input = this.labelInputEl;
      if (!input) return;
      const value = input.value.trim();
      if (value && !this.labels.includes(value)) {
        this.labels.push(value);
        this.renderLabelChips();
      }
      input.value = "";
      if (restoreFocus) input.focus();
    };
    this.labelInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "Tab") {
        if (this.labelInputEl?.value.trim()) {
          e.preventDefault();
          labelCommit(true);
        }
      } else if (e.key === "Backspace" && this.labelInputEl?.value === "" && this.labels.length > 0) {
        this.labels.pop();
        this.renderLabelChips();
      }
    });
    this.labelInputEl.addEventListener("blur", () => labelCommit());
  }

  private renderLabelChips(): void {
    if (!this.labelChipsEl) return;
    this.labelChipsEl.empty();
    for (const label of this.labels) {
      const chip = this.labelChipsEl.createSpan({ cls: "jotdrop-edit-chip" });
      chip.createSpan({ text: label });
      const x = chip.createSpan({ cls: "jotdrop-edit-chip-x", text: "×" });
      x.addEventListener("click", () => {
        this.labels = this.labels.filter((l) => l !== label);
        this.renderLabelChips();
      });
    }
    if (this.labelInputEl) this.labelChipsEl.appendChild(this.labelInputEl);
  }

  /** Picked, dropped or pasted files: one over the plan's maximum is refused here, before there is a note. */
  protected addFiles(files: File[]): Promise<void> {
    this.files.push(...this.plugin.withinFileLimit(files));
    this.buildLayout();
    return Promise.resolve();
  }

  protected addDrawing(png: Uint8Array): Promise<void> {
    return this.addFiles([new File([png.slice().buffer], drawingFileName(), { type: "image/png" })]);
  }

  /** As in the edit window: the first photo big, and every file as a chip with a cross. */
  protected renderAttachments(parent: HTMLElement): void {
    URL.revokeObjectURL(this.photoUrl);
    this.photoUrl = "";
    if (!this.files.length) return;
    const photo = this.files.find((file) => fileKind(file.name) === "image");
    if (photo) {
      this.photoUrl = URL.createObjectURL(photo);
      const wrap = parent.createDiv({ cls: "jotdrop-edit-thumbnail jotdrop-edit-thumbnail-pending" });
      const img = wrap.createEl("img", { attr: { src: this.photoUrl, alt: "" } });
      img.addEventListener("error", () => wrap.remove());
    }
    const row = parent.createDiv({ cls: "jotdrop-edit-files" });
    this.files.forEach((file, index) => {
      renderPendingChip(row, file, () => {
        this.files.splice(index, 1);
        this.buildLayout();
      });
    });
  }

  /** Makes the note. False when there is nothing in it yet, or when it could not be made. */
  protected async persist(): Promise<boolean> {
    // A table cell that is still open goes into the text first.
    this.editor?.flush();
    // Title is optional; an empty title means the card derives one from the
    // first words of the body (same fallback as everywhere else).
    const titleVal = this.state.title.trim();
    const bodyVal = this.state.body.trim();
    if (!titleVal && !bodyVal && !this.files.length) {
      new Notice(t("notice_empty"));
      return false;
    }
    let content = joinHeadingTitle(titleVal, bodyVal);
    let fromPreview = false;

    // If the text contains a URL, fetch OG meta and embed the thumbnail.
    // With multiple URLs we try them sequentially until one yields an OG image.
    // Soft-fail: on timeout or error we simply save the original text.
    const urls = detectAllUrls(content).slice(0, 3);
    if (urls.length > 0) {
      const notice = new Notice(t("notice_fetching_preview"), 0);
      try {
        const attachmentsFolder = this.plugin.resolveAssetsFolder();
        let chosenUrl: string | null = null;
        let chosenPreview: OgPreview | null = null;
        for (const candidate of urls) {
          const preview = await withTimeout(
            fetchOg(this.app, attachmentsFolder, candidate, this.plugin.settings.downloadImages),
            10_000,
          );
          if (!preview) continue;
          if (!chosenPreview) {
            chosenUrl = candidate;
            chosenPreview = preview;
          }
          if (preview.imageBasename) {
            chosenUrl = candidate;
            chosenPreview = preview;
            break;
          }
        }
        if (chosenUrl && chosenPreview) {
          // A bare URL is replaced by the page's own title and description: outside text.
          fromPreview = content.trim() === chosenUrl;
          content = buildLinkNote(chosenUrl, chosenPreview, content);
        }
      } catch (e) {
        console.error("JotDrop: preview fetch failed:", e);
      } finally {
        notice.hide();
      }
    }

    // Only files: the note is called after the first one, as in the web app.
    if (!content) content = `# ${visibleName(cleanFileName(this.files[0].name)).replace(/\.[^.]*$/, "")}`;

    try {
      // Only text from a link preview is escaped, so a page's #hashtags do not
      // pollute Obsidian's tag index. Hashtags the user typed are kept.
      const safeContent = fromPreview ? neutralizeBodyHashtags(content) : content;
      const file = await createNoteInFolder(this.app, this.plugin.settings.notesFolder, safeContent);
      if (
        this.state.color !== "default" ||
        this.state.tags.length > 0 ||
        this.labels.length > 0 ||
        this.state.pinned ||
        this.state.reminder ||
        this.state.expires
      ) {
        await this.afterMade(updateMeta(this.app, file, {
          color: this.state.color,
          tags: this.state.tags,
          labels: this.labels,
          pinned: this.state.pinned,
          reminder: this.state.reminder,
          reminderRepeat: this.state.reminder ? this.state.reminderRepeat : null,
          reminderUntil: this.state.reminder ? this.state.reminderUntil : null,
          reminderLimit: this.state.reminder ? this.state.reminderLimit : null,
          expires: this.state.expires,
        }));
      }
      if (this.files.length) {
        await this.afterMade((async () => this.plugin.appendEmbeds(file, await this.plugin.saveAttachedFiles(file, this.files)))());
      }
      new Notice(t("notice_saved", file.basename));
      this.plugin.refreshViews();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(t("notice_save_failed", message));
      return false;
    }
    return true;
  }

  /** The note exists by now, so what fails is told and the window still closes: another Save would make a second note. */
  private async afterMade(work: Promise<unknown>): Promise<void> {
    try {
      await work;
    } catch (err) {
      new Notice(t("notice_save_failed", err instanceof Error ? err.message : String(err)));
    }
  }

  onClose(): void {
    super.onClose();
    URL.revokeObjectURL(this.photoUrl);
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return await Promise.race([
    promise,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ms)),
  ]);
}

export async function createNoteInFolder(app: App, folderPath: string, content: string): Promise<TFile> {
  const folder = normalizePath(folderPath);
  if (!app.vault.getAbstractFileByPath(folder)) {
    await app.vault.createFolder(folder);
  }
  const fileName = generateFilename(content);
  const fullPath = normalizePath(`${folder}/${fileName}`);
  return await app.vault.create(fullPath, content);
}

function generateFilename(content: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

  const lines = content.split("\n");
  const isEmbedLine = (line: string) =>
    /^!\[\[[^\r\n]*\]\]$/.test(line) || /^!\[[^\]]*\]\([^)]*\)$/.test(line);
  // Prefer the first content line; leading blank lines and complete
  // image-embed lines (web clipper article images) do not name the note.
  let firstLine = lines[0].trim();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "" || isEmbedLine(trimmed)) continue;
    firstLine = trimmed;
    break;
  }
  const slug = firstLine
    .replace(/^- \[[ xX]\]\s*/, "")
    .replace(/[#*_`>[\]()]/g, "")
    .replace(/[\\/:*?"<>|]/g, "")
    .trim()
    .slice(0, 40);

  const base = slug ? `${stamp} ${slug}` : stamp;
  return `${base}.md`;
}
