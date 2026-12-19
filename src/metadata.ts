import { App, TFile } from "obsidian";
import { parseRepeat } from "./recurrence";
import { expiresBadge, shortDate, validExpires } from "../cloud/shared/paper.mjs";
import { blocks, cellText, lineDirections, listLevels, parseTable, tickEdit } from "../cloud/shared/format.mjs";

export type ColorName =
  | "default"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink"
  | "brown"
  | "gray";

export const COLOR_NAMES: ColorName[] = [
  "default",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "brown",
  "gray",
];

import { getLang, t } from "./i18n";

/** Localized display label for a note color (looks up `color_<name>`). */
export function colorLabel(name: ColorName): string {
  return t(`color_${name}`);
}

export interface NoteMeta {
  color: ColorName;
  /** Frontmatter `tags`: the only tags JotDrop's editors read and write. */
  tags: string[];
  /** `#hashtags` in the body as Obsidian indexes them; shown and filtered, never written to frontmatter. */
  inlineTags: string[];
  labels: string[];
  pinned: boolean;
  /** ISO 8601 local datetime string ("YYYY-MM-DDTHH:mm") for a reminder, or null. */
  reminder: string | null;
  /** `reminder_repeat` value (daily | weekly:… | monthly | yearly | every:… | ordinal:…), or null. */
  reminderRepeat: string | null;
  /** `reminder_until` inclusive date (YYYY-MM-DD), or null. */
  reminderUntil: string | null;
  /** `reminder_limit` total occurrences (positive integer), or null. */
  reminderLimit: number | null;
  /** `reminder_done` occurrences already fired (nonnegative). */
  reminderDone: number;
  /** Manual-sort `order` rank (finite number), or null when unset. */
  order: number | null;
  /** `expires` date (YYYY-MM-DD) of a paper in the Paper drawer, or null. */
  expires: string | null;
}

export const DEFAULT_META: NoteMeta = {
  color: "default",
  tags: [],
  inlineTags: [],
  labels: [],
  pinned: false,
  reminder: null,
  reminderRepeat: null,
  reminderUntil: null,
  reminderLimit: null,
  reminderDone: 0,
  order: null,
  expires: null,
};

export function isColorName(value: unknown): value is ColorName {
  return typeof value === "string" && (COLOR_NAMES as string[]).includes(value);
}

export function readLabels(value: unknown): string[] {
  const values = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const seen = new Set<string>();
  return values.filter((label): label is string => typeof label === "string")
    .map((label) => label.trim())
    .filter((label) => {
      const key = label.toLowerCase();
      if (!label || /\p{Cc}/u.test(label) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * Reads metadata from the Obsidian metadataCache. Works without a custom YAML parser.
 */
export function readMeta(app: App, file: TFile): NoteMeta {
  const cache = app.metadataCache.getFileCache(file);
  const fm = cache?.frontmatter ?? {};

  const color = isColorName(fm.color) ? fm.color : "default";

  const tags: string[] = [];
  const seen = new Set<string>();
  const pushTag = (t: string) => {
    const clean = t.replace(/^#/, "").trim();
    if (!clean) return;
    if (seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    tags.push(clean);
  };
  if (Array.isArray(fm.tags)) {
    for (const t of fm.tags) {
      if (typeof t === "string") pushTag(t);
    }
  } else if (typeof fm.tags === "string") {
    for (const t of fm.tags.split(/[\s,]+/)) pushTag(t);
  }
  // Inline #hashtags count as tags, as in Obsidian. Shared and clipped text is
  // escaped on save (`\#fyp`), which Obsidian's own parser does not index.
  const frontmatterTagCount = tags.length;
  for (const tag of cache?.tags ?? []) pushTag(tag.tag);
  const inlineTags = tags.splice(frontmatterTagCount);

  const labels = readLabels(fm.jotdrop_labels);

  const pinned = fm.pinned === true || fm.pinned === "true";

  let reminder: string | null = null;
  if (typeof fm.reminder === "string" && fm.reminder.trim().length > 0) {
    // Accept both "YYYY-MM-DDTHH:mm" and full ISO. We store the entered
    // local datetime string verbatim; conversion to epoch happens only
    // in the scheduler.
    reminder = fm.reminder.trim();
  }

  let reminderRepeat: string | null = null;
  if (typeof fm.reminder_repeat === "string" && fm.reminder_repeat.trim().length > 0) {
    reminderRepeat = fm.reminder_repeat.trim();
  }

  let reminderUntil: string | null = null;
  if (typeof fm.reminder_until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fm.reminder_until.trim())) {
    reminderUntil = fm.reminder_until.trim();
  }

  let reminderLimit: number | null = null;
  if (
    typeof fm.reminder_limit === "number" &&
    Number.isInteger(fm.reminder_limit) &&
    fm.reminder_limit > 0
  ) {
    reminderLimit = fm.reminder_limit;
  }

  let reminderDone = 0;
  if (
    typeof fm.reminder_done === "number" &&
    Number.isInteger(fm.reminder_done) &&
    fm.reminder_done >= 0
  ) {
    reminderDone = fm.reminder_done;
  }

  let order: number | null = null;
  if (typeof fm.order === "number" && Number.isFinite(fm.order)) {
    order = fm.order;
  }

  const expires = typeof fm.expires === "string" ? validExpires(fm.expires) || null : null;

  return { color, tags, inlineTags, labels, pinned, reminder, reminderRepeat, reminderUntil, reminderLimit, reminderDone, order, expires };
}

/**
 * Updates metadata in a note via processFrontMatter (read-modify-write safe).
 * Returns the labels the write took off the note, read from the note itself: they stay in the label list (R2).
 */
export async function updateMeta(
  app: App,
  file: TFile,
  patch: Partial<NoteMeta>,
): Promise<string[]> {
  let left: string[] = [];
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    // An edited schedule starts over; advancement supplies reminderDone explicitly.
    if (patch.reminderDone === undefined && (
      (patch.reminder !== undefined && patch.reminder !== (fm.reminder ?? null)) ||
      (patch.reminderRepeat !== undefined && patch.reminderRepeat !== (fm.reminder_repeat ?? null)) ||
      (patch.reminderUntil !== undefined && patch.reminderUntil !== (fm.reminder_until ?? null)) ||
      (patch.reminderLimit !== undefined && patch.reminderLimit !== (fm.reminder_limit ?? null))
    )) delete fm.reminder_done;
    if (patch.color !== undefined) {
      if (patch.color === "default") delete fm.color;
      else fm.color = patch.color;
    }
    if (patch.pinned !== undefined) {
      if (patch.pinned) fm.pinned = true;
      else delete fm.pinned;
    }
    if (patch.tags !== undefined) {
      const cleaned = patch.tags
        .map((t) => t.replace(/^#/, "").trim())
        .filter((t) => t.length > 0);
      if (cleaned.length === 0) delete fm.tags;
      else fm.tags = Array.from(new Set(cleaned));
    }
    if (patch.labels !== undefined) {
      const cleaned = readLabels(patch.labels);
      const kept = new Set(cleaned.map((label) => label.toLowerCase()));
      left = readLabels(fm.jotdrop_labels).filter((label) => !kept.has(label.toLowerCase()));
      if (cleaned.length === 0) delete fm.jotdrop_labels;
      else fm.jotdrop_labels = cleaned;
    }
    if (patch.reminder !== undefined) {
      if (patch.reminder === null || patch.reminder === "") {
        delete fm.reminder;
        // A cleared reminder also clears the whole recurrence config, so no
        // dangling `reminder_repeat` survives without a base datetime.
        delete fm.reminder_repeat;
        delete fm.reminder_until;
        delete fm.reminder_limit;
        delete fm.reminder_done;
      } else {
        fm.reminder = patch.reminder;
      }
    }
    if (patch.reminderRepeat !== undefined) {
      if (patch.reminderRepeat === null || patch.reminderRepeat === "") delete fm.reminder_repeat;
      else fm.reminder_repeat = patch.reminderRepeat;
    }
    if (patch.reminderUntil !== undefined) {
      if (patch.reminderUntil === null || patch.reminderUntil === "") delete fm.reminder_until;
      else fm.reminder_until = patch.reminderUntil;
    }
    if (patch.reminderLimit !== undefined) {
      if (patch.reminderLimit === null || patch.reminderLimit <= 0) delete fm.reminder_limit;
      else fm.reminder_limit = patch.reminderLimit;
    }
    if (patch.reminderDone !== undefined) {
      if (patch.reminderDone <= 0) delete fm.reminder_done;
      else fm.reminder_done = patch.reminderDone;
    }
    if (patch.order !== undefined) {
      if (patch.order === null || !Number.isFinite(patch.order)) delete fm.order;
      else fm.order = patch.order;
    }
    if (patch.expires !== undefined) {
      const day = validExpires(patch.expires);
      if (day) fm.expires = day;
      else delete fm.expires;
    }
  });
  return left;
}

/**
 * Applies labels to a note via processFrontMatter, preserving all other
 * frontmatter fields and the body. Only the `jotdrop_labels` field is
 * touched. YAML serialization may normalize the tag-block representation.
 */
export async function applyLabels(app: App, file: TFile, labels: string[]): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const cleaned = readLabels(labels);
    if (cleaned.length === 0) delete fm.jotdrop_labels;
    else fm.jotdrop_labels = cleaned;
  });
}

/**
 * Parses a reminder string to epoch-ms. Returns NaN for invalid input.
 * Accepts "YYYY-MM-DDTHH:mm" (local time) and full ISO 8601.
 */
export function parseReminderMs(reminder: string | null): number {
  if (!reminder) return NaN;
  const ms = Date.parse(reminder);
  return Number.isFinite(ms) ? ms : NaN;
}

/** The card badge for `expires`: "Expires 12 Mar 2027" or "Expired 12 Mar 2027", in the UI language. Null without a date. */
export function formatExpiresBadge(expires: string | null): { expired: boolean; text: string } | null {
  const badge = expiresBadge(expires);
  if (!badge || !expires) return null;
  const [year, month, day] = expires.split("-").map(Number);
  const date = getLang() === "en" ? shortDate(expires)
    : new Date(year, month - 1, day).toLocaleDateString(getLang(), { day: "numeric", month: "short", year: "numeric" });
  return { expired: badge.expired, text: t(badge.expired ? "expired_badge" : "expires_badge", date) };
}

/**
 * Formats a reminder briefly relative to now. Returns labels in the plugin UI
 * language via `t()`. Deliberately colorless — color-blind friendly:
 * overdue reminders are identified by the "Overdue" label, not by color alone.
 */
/** Android's card footer: when the note last changed, "5 sec. ago" up to a date. */
export function formatChangedAgo(mtime: number, now: number = Date.now()): string {
  if (!Number.isFinite(mtime) || mtime <= 0) return "";
  const seconds = Math.max(0, Math.round((now - mtime) / 1000));
  if (seconds < 60) return t("changed_sec_ago", String(seconds));
  if (seconds < 3600) return t("changed_min_ago", String(Math.floor(seconds / 60)));
  if (seconds < 86400) return t("changed_hr_ago", String(Math.floor(seconds / 3600)));
  const days = Math.floor(seconds / 86400);
  if (days < 7) return t(days === 1 ? "changed_day_ago" : "changed_days_ago", String(days));
  const date = new Date(mtime);
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}

export function formatReminderShort(reminder: string | null, now: number = Date.now()): string {
  const ms = parseReminderMs(reminder);
  if (!Number.isFinite(ms)) return "";
  const diff = ms - now;
  const absMin = Math.abs(diff) / 60000;
  const overdue = diff < 0;
  if (absMin < 1) return t(overdue ? "reminder_just_overdue" : "reminder_now");
  if (absMin < 60) {
    const n = Math.round(absMin);
    return t(overdue ? "reminder_min_overdue" : "reminder_in_min", String(n));
  }
  const absHr = absMin / 60;
  if (absHr < 24) {
    const n = Math.round(absHr);
    return t(overdue ? "reminder_hr_overdue" : "reminder_in_hr", String(n));
  }
  const absDay = absHr / 24;
  if (absDay < 30) {
    const n = Math.round(absDay);
    return t(overdue ? "reminder_day_overdue" : "reminder_in_day", String(n));
  }
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Short localized label for a `reminder_repeat` value, used by the card's
 * repeat indicator badge. Returns "" for an empty or invalid value.
 */
export function formatRepeatShort(repeat: string | null): string {
  if (!repeat) return "";
  const spec = parseRepeat(repeat);
  if (!spec) return "";
  switch (spec.type) {
    case "daily":
      return t("repeat_daily");
    case "weekly":
      return t("repeat_weekly");
    case "monthly":
      return t("repeat_monthly");
    case "yearly":
      return t("repeat_yearly");
    case "every": {
      const unit = spec.every?.unit ?? "days";
      const unitKey = unit === "days" ? "repeat_unit_days" : unit === "weeks" ? "repeat_unit_weeks" : "repeat_unit_months";
      return `${t("repeat_every")} ${spec.every?.n ?? 1} ${t(unitKey)}`;
    }
    case "ordinal": {
      const k = spec.ordinal?.k ?? 1;
      const wd = spec.ordinal?.weekday ?? 1;
      return `${t(`ordinal_${k}`)} ${t(`weekday_${wd}`)}`;
    }
  }
}

/**
 * Returns all known tags in the vault as a sorted list (for autocomplete).
 */
export function getAllVaultTags(app: App): string[] {
  const raw = (app.metadataCache as unknown as { getTags?: () => Record<string, number> }).getTags?.() ?? {};
  return Object.keys(raw)
    .map((t) => t.replace(/^#/, ""))
    .filter((t) => t.length > 0)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Returns the body of a note without the frontmatter block.
 */
export function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

/**
 * Escapes inline `#hashtag` syntax in free text so Obsidian does NOT index
 * them as tags. `#fyp` → `\#fyp`. In reading view it still renders as `#fyp`,
 * but graph view and tag pane stay clean.
 *
 * Operates outside code fences (of any length), inline code, wiki links, link
 * targets and bare URLs. Like Obsidian, a tag may hold any letter and must not be
 * only digits (`#16` stays). Skips heading markers (`# Title`) and anchors after a
 * word (`example.com#x`). Running it twice is safe: `\#` does not match again.
 */
export function neutralizeInlineHashtags(text: string): string {
  const skipped = /(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]+`|\[\[[^\]\n]*\]\]|\]\([^)\n]*\)|https?:\/\/[^\s<>]+/g;
  // The character before `#` is captured and put back: a lookbehind breaks loading the plugin on iOS before 16.4.
  const hashtag = /(^|[^\\\p{L}\p{N}\p{M}_/])#(?=\p{N}*[\p{L}\p{M}_/\p{Extended_Pictographic}-])/gu;
  let out = "", at = 0;
  for (const match of text.matchAll(skipped)) {
    out += text.slice(at, match.index).replace(hashtag, "$1\\#") + match[0];
    at = match.index + match[0].length;
  }
  return out + text.slice(at).replace(hashtag, "$1\\#");
}

/**
 * Applies `neutralizeInlineHashtags` to only the body of a markdown document.
 * The frontmatter block is left untouched.
 */
export function neutralizeBodyHashtags(content: string): string {
  const fmMatch = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  if (fmMatch) {
    const fm = fmMatch[0];
    const body = content.slice(fm.length);
    return fm + neutralizeInlineHashtags(body);
  }
  return neutralizeInlineHashtags(content);
}

/**
 * Normalizes the supported Markdown list subset for compact card previews:
 * checklists become shape glyphs, unordered markers become bullets, and ordered
 * `N)` markers become `N.`. Leading indentation is preserved. Idempotent: the
 * preview markers no longer match the source syntax. Called before truncation
 * so markers neither eat the word budget nor get cut mid-marker.
 */
export function checklistToGlyphs(text: string): string {
  return text
    .replace(/^([ \t]*)-[ \t]+\[ \]([ \t]|$)/gm, "$1☐$2")
    .replace(/^([ \t]*)-[ \t]+\[[xX]\]([ \t]|$)/gm, "$1☑$2")
    .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1• ")
    .replace(/^([ \t]*)(\d{1,9})[.)][ \t]+/gm, "$1$2. ");
}

/**
 * Turns note Markdown into plain card text: drops code-fence lines, rules,
 * table separator rows and quote/callout markers, joins table cells with " · ",
 * and removes emphasis, highlight, inline-code, `<br>` and escape marks. Lines
 * inside a code fence keep their text. Links, wikilinks and list markers stay
 * for `checklistToGlyphs` and `renderInlinePreview`.
 */
export function plainPreviewText(text: string): string {
  const lines: string[] = [];
  let fence = "";
  for (const line of text.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      continue;
    }
    if (fence) { lines.push(line); continue; }
    if (/^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) continue;
    if (/^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(line)) continue;
    // A quoted checklist keeps its `>`: toggleChecklistItem does not count it, so it must not become a checkbox.
    const unquoted = line.replace(/^(?:\s{0,3}>[ \t]?)+/, "");
    const plain = (unquoted !== line && /^\s*[-*+][ \t]+\[[ xX]\]/.test(unquoted) ? line : unquoted).replace(/^\[![\w-]+\][+-]?[ \t]*/, "");
    if (/^\s*\|.*\|\s*$/.test(plain)) {
      const cells = (plain.match(/(?:\\.|[^|\\])+/g) ?? []).map((cell) => cell.trim()).filter(Boolean);
      lines.push(cells.map(stripInlineMarks).join(" · "));
    } else {
      lines.push(stripInlineMarks(plain));
    }
  }
  return lines.join("\n");
}

function stripInlineMarks(text: string): string {
  return text.replace(
    /\\([!-/:-@[-`{-~])|(`+)([^`\n]+?)\2|(\*{3}|_{3}|\*\*|__|~~|==)(?=\S)(.*?\S)\4|(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)|(^|[^\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)|<br\s*\/?>/gi,
    (_whole, escaped?: string, _ticks?: string, code?: string, _strong?: string, strongText?: string,
      starLead?: string, starText?: string, underLead?: string, underText?: string) => {
      if (escaped !== undefined) return escaped;
      if (code !== undefined) return code;
      if (strongText !== undefined) return stripInlineMarks(strongText);
      if (starText !== undefined) return `${starLead ?? ""}${stripInlineMarks(starText)}`;
      if (underText !== undefined) return `${underLead ?? ""}${stripInlineMarks(underText)}`;
      return " ";
    },
  );
}

/**
 * Renders a limited inline preview into `parent` as real DOM nodes — never via
 * innerHTML, so user text is inserted as text content and can never inject
 * markup. Handles indented checklist glyphs, `[[wikilink]]` / `[[link|alias]]` as styled
 * spans, `[text](url)` plus bare http(s) URLs as clickable `.jotdrop-url`
 * anchors, and checklist glyphs as buttons. Clicks are caught by the view via
 * delegation on data attributes.
 */
export function wrapTaskText(preview: HTMLElement): void {
  for (const toggle of Array.from(preview.querySelectorAll(".jotdrop-checklist-toggle"))) {
    const text = createSpan({ cls: "jotdrop-task-text" });
    toggle.after(text);
    let node = text.nextSibling;
    while (node && !(node.instanceOf(HTMLElement) && node.hasClass("jotdrop-checklist-toggle"))) {
      if (node.instanceOf(Text) && node.data.includes("\n")) {
        node.splitText(node.data.indexOf("\n"));
        text.appendChild(node);
        break;
      }
      const next = node.nextSibling;
      text.appendChild(node);
      node = next;
    }
    const strike = text.createSvg("svg", { cls: "jotdrop-strike", attr: { viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": "true" } });
    strike.createSvg("path", { attr: { pathLength: "1", d: "M1 6 C 18 2, 30 8, 50 5 S 82 3, 99 6" } });
  }
}

export function renderInlinePreview(parent: HTMLElement, text: string, firstChecklistIndex = 0): void {
  const src = checklistToGlyphs(text);

  // Single ordered scan: indented checklist glyph | wikilink | markdown-link | bare-url.
  // Alternation consumes a markdown link whole, so its href is never re-matched
  // as a separate bare URL.
  const tokenRe =
    /^([ \t]*)([☐☑])(?=[ \t]|$)|\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/\S+)/gm;

  let lastIndex = 0;
  let checklistIndex = firstChecklistIndex;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(src)) !== null) {
    if (m.index > lastIndex) parent.appendText(src.slice(lastIndex, m.index));

    if (m[2] !== undefined) {
      if (m[1]) parent.appendText(m[1]);
      const checked = m[2] === "☑";
      const button = parent.createEl("button", {
        cls: "jotdrop-checklist-toggle",
        text: m[2],
        attr: {
          type: "button",
          "aria-label": t(checked ? "checklist_mark_unchecked" : "checklist_mark_checked"),
          "aria-checked": String(checked),
          role: "checkbox",
        },
      });
      button.dataset.checklistIndex = String(checklistIndex++);
    } else if (m[3] !== undefined) {
      // [[target]] or [[target|alias]]
      const span = parent.createSpan({
        cls: "jotdrop-wikilink",
        text: (m[4] ?? m[3]).trim(),
      });
      span.dataset.href = m[3].trim();
    } else if (m[5] !== undefined) {
      // [label](https://url)
      const a = parent.createEl("a", {
        cls: "jotdrop-url",
        text: m[5],
        attr: { rel: "noopener noreferrer" },
      });
      a.dataset.href = m[6];
    } else if (m[7] !== undefined) {
      // Bare URL — strip trailing sentence punctuation back into plain text.
      const raw = m[7];
      const trail = raw.match(/[).,;:!?\]"']+$/)?.[0] ?? "";
      const clean = trail ? raw.slice(0, raw.length - trail.length) : raw;
      if (clean) {
        const a = parent.createEl("a", {
          cls: "jotdrop-url",
          text: clean,
          attr: { rel: "noopener noreferrer" },
        });
        a.dataset.href = clean;
        if (trail) parent.appendText(trail);
      } else {
        parent.appendText(raw);
      }
    }

    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < src.length) parent.appendText(src.slice(lastIndex));
}

/** A card line without embeds, preview markers, heading signs, link targets or bare web addresses. */
function previewClean(line: string): string {
  return line.replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/<!--\s*(?:jotdrop|diexar)-preview:.*?-->/g, "")
    .replace(/^\s{0,3}#{1,6}[ \t]+/, "")
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, "$1")
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_link, name: string, alias?: string) => alias || name.replace(/#.*$/, ""))
    .replace(/https?:\/\/\S+/g, "");
}

/** A table cell as the card shows it: also without other Markdown marks. */
export function previewPlain(text: string): string {
  return plainPreviewText(previewClean(text));
}

export type CardTable = ReturnType<typeof parseTable>;

export type Side = "ltr" | "rtl";

export type PreviewRow = { text: string; index?: number; checked?: boolean; table?: CardTable; level?: number; dir?: Side };

/**
 * A display row retains the index used by the existing writer, including its code-fence counting. A table is one row.
 * A task, bullet or numbered line carries its level (0 to 2: the card shows 3 levels) instead of its indent.
 * Every row also carries its side (`dir`, design rtl-per-regel, part 3 and 7): the first letter of its line decides,
 * the first lines take `start` (the title's side, else the app's). Only when the note has right-to-left letters or the
 * app reads right to left; any other card stays as it was. A table always reads left to right.
 */
export function checklistPreviewRows(content: string, start: Side = "ltr", app: Side = "ltr"): PreviewRow[] {
  const body = stripFrontmatter(content);
  const lines = body.split("\n");
  const sides = lineDirections(body, start);
  const sided = app === "rtl" || sides.includes("rtl");
  const levels = listLevels(body);
  const first = lines.findIndex((line) => line.trim() && !/^\s*(?:!\[\[|!\[|<!--)/.test(line));
  // Count exactly the writer's matches before any display normalization removes rows.
  const indices = new Map<number, number>();
  let index = 0;
  for (const match of body.matchAll(/^(\s*-\s+\[)([ xX])(\](?:\s|$))/gm)) {
    const marker = match.index + match[1].indexOf("-");
    indices.set(body.slice(0, marker).split("\n").length - 1, index++);
  }
  const rows: PreviewRow[] = [];
  const tables = new Map(blocks(body).filter((run) => run.kind === "table").map((run) => [run.fromLine, run.toLine]));
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const tableEnd = tables.get(i);
    if (tableEnd !== undefined) {
      const table = parseTable(lines.slice(i, tableEnd + 1));
      // The text is the table in words, as plain text showed it before: cells joined with " · ".
      const text = [table.header, ...table.rows].map((cells) => cells.map((cell) => previewPlain(cellText(cell)).trim()).filter(Boolean).join(" · ")).join("\n");
      rows.push(sided ? { text, table, dir: "ltr" } : { text, table });
      i = tableEnd;
      continue;
    }
    const line = lines[i].replace(/\r$/, "");
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = ""; continue; }
    if (i === first && !/^\s*(?:[-*+][ \t]|\d{1,9}[.)][ \t])/.test(line)) continue;
    const task = !fence && /^[ \t]*-[ \t]+\[([ xX])\](?:[ \t]+|$)(.*)$/.exec(line);
    const cleaned = previewClean(line);
    const text = fence ? cleaned : plainPreviewText(cleaned);
    if (!text.trim()) continue;
    const level = !fence && levels[i] >= 0 ? Math.min(levels[i], 2) : undefined;
    const shown = checklistToGlyphs(level === undefined ? text : text.replace(/^[ \t]+/, ""));
    const row: PreviewRow = task && indices.has(i) ? { text: shown, index: indices.get(i), checked: task[1] !== " ", level } : { text: shown, level };
    if (sided) row.dir = sides[i];
    rows.push(row);
  }
  return rows;
}

/**
 * The plain card text (a card without tasks or a table) as rows of one side each: one row, as before, while no line
 * reads right to left and the app does not either.
 */
export function plainPreviewRows(text: string, start: Side = "ltr", app: Side = "ltr"): PreviewRow[] {
  const sides = lineDirections(text, start);
  if (app !== "rtl" && !sides.includes("rtl")) return [{ text }];
  const rows: PreviewRow[] = [];
  text.split("\n").forEach((line, i) => {
    const last = rows[rows.length - 1];
    if (last?.dir === sides[i]) last.text += `\n${line}`;
    else rows.push({ text: line, dir: sides[i] });
  });
  return rows;
}

/**
 * Ticks the Nth task as `toggleChecklistItem` counts them, through the shared core: with `move` ("Move checked items to
 * the bottom") the task also moves in the note (design kaarten-en-lijsten, part 6). A task that only this count sees
 * (for example in a code block) is just ticked, as before. `moved`: more than this one box changed, so the card reads
 * the note again: the lines changed order, or the tick took other tasks along (design checklists-77-v2, part 7).
 */
export function tickChecklistItem(content: string, targetIndex: number, move: boolean): { updated: string; moved: boolean } {
  const plain = toggleChecklistItem(content, targetIndex);
  if (plain === content) return { updated: content, moved: false };
  const bodyStart = checklistBodyStart(content);
  let index = 0;
  for (const match of content.slice(bodyStart).matchAll(/^(\s*-\s+\[)([ xX])(\](?:\s|$))/gm)) {
    if (index++ !== targetIndex) continue;
    const line = content.slice(0, bodyStart + match.index + match[1].indexOf("-")).split("\n").length - 1;
    const edit = tickEdit(content, line, move);
    if (!edit) break;
    const updated = content.slice(0, edit.from) + edit.insert + content.slice(edit.to);
    return { updated, moved: updated !== plain };
  }
  return { updated: plain, moved: false };
}

function checklistBodyStart(content: string): number {
  return content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length ?? 0;
}

/**
 * The part of a note whose checklist items `toggleChecklistItem` counts. A
 * metadata-only change (such as a card color) leaves it equal, so task indices
 * taken from it still point at the same source lines.
 */
export function checklistBody(content: string): string {
  return content.slice(checklistBodyStart(content));
}

/**
 * Toggles the Nth Markdown checklist item in the note body. Frontmatter is
 * deliberately skipped so YAML list values that resemble checkboxes are never
 * changed. Returns the original content when the requested item no longer
 * exists, for example after a concurrent external edit.
 */
export function toggleChecklistItem(content: string, targetIndex: number): string {
  if (!Number.isInteger(targetIndex) || targetIndex < 0) return content;

  const bodyStart = checklistBodyStart(content);
  const head = content.slice(0, bodyStart);
  const body = content.slice(bodyStart);
  let currentIndex = 0;
  const updated = body.replace(
    /^(\s*-\s+\[)([ xX])(\](?:\s|$))/gm,
    (full, before: string, state: string, after: string) => {
      if (currentIndex++ !== targetIndex) return full;
      return `${before}${state === " " ? "x" : " "}${after}`;
    },
  );
  return head + updated;
}
