import { type App, FileSystemAdapter, Modal, Notice, Platform, Setting, TFile, normalizePath, requestUrl } from "obsidian";
import type JotDropPlugin from "./main";
import { ConfirmModal } from "./confirmModal";
import { CloudClient } from "../cloud/shared/client.mjs";
import { acceptInvite, blockMember, createSpace, deleteSpace, leaveSpace, listSpaces, makeInvite, readInvite, removeMember, replaceSpace, reportSpace, saveSpacePrefs, setMemberName, spaceClient, spaceDetails, takeOverSpace, withdrawInvite } from "../cloud/shared/spaces.mjs";
import { accountInfo, availableProviders, cancelRestart, checkApproval, completeApproval, confirmLogin, confirmSignup, logIn, personCheckKey, providerApproval, providerRecover, providerSignUp, providerTicket, requestApproval, resetWithRecoveryCode, signUp, startOver, startProviderSignIn, startReset } from "../cloud/shared/account.mjs";
import type { Checkout, LoginPending, PaymentPage, SignupPending, WaitingRestart } from "../cloud/shared/account.mjs";
import { AuthenticatorModal, RecoveryCodeModal } from "./cloudAccount";
import { OtherDevicesModal, type PlusForMore } from "./otherDevices";
import { currencyFor, type FullAccount, offers, plusForMore, readFullAccount, replaceLabel, replaceQuestion, wallText, wallTitle } from "./planWall";
import { ConflictReviewModal, MissingReviewModal, TimeMachineModal } from "./cloudReview";
import { type Envelope, base64ToBytes, decryptEnvelope, isSpacePath, MAX_CHUNKED_BYTES, MAX_FILE_BYTES, objectId, sha256Hex } from "../cloud/shared/crypto.mjs";
import { cloudTimeline, conflictOriginal, copyName, fromHex, hash, isPreserved, remoteFiles, restorePlan, syncFolder, syncPath, unavailable } from "../cloud/shared/sync.mjs";
import type { MissingFile } from "../cloud/shared/sync.mjs";
import * as missing from "./cloudMissing";
import type { MissingList, MissingWords } from "./cloudMissing";
import { listListLinks, removeListLink, syncList } from "../cloud/shared/list-links.mjs";
import { splitNote } from "./noteLink";
import { mailKeyPair, mailToNote, openMailBody, openMailKey, openMailPart } from "../cloud/shared/mail.mjs";
import * as hold from "./syncHold";
import type { HoldDevice, SyncPlan } from "./syncHold";
import { labelKey, pullLabels, pushLabels, validLabel } from "../cloud/shared/labels.mjs";
import { PAPER_DRAWER } from "../cloud/shared/paper.mjs";
import { type LabelState, labelsInText, listNames, mirrorLabels, startLabels } from "./labelList";
import { readLabels } from "./metadata";

export const DEFAULT_CLOUD_SERVER = "https://app.jotdrop.net";
const PROVIDER_NAMES: Record<string, string> = { google: "Google", github: "GitHub" };
// The providers' own marks: Google's four-colour G and GitHub's Octocat.
const PROVIDER_LOGOS: Record<string, { viewBox: string; paths: Array<[string, string]> }> = {
  google: { viewBox: "0 0 48 48", paths: [
    ["#EA4335", "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"],
    ["#4285F4", "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"],
    ["#FBBC05", "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"],
    ["#34A853", "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"],
  ] },
  github: { viewBox: "0 0 16 16", paths: [
    ["currentColor", "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"],
  ] },
};
const providerLogo = (name: string): SVGSVGElement => {
  const logo = PROVIDER_LOGOS[name];
  const svg = createSvg("svg", { cls: "jotdrop-provider-logo", attr: { viewBox: logo.viewBox, "aria-hidden": "true" } });
  for (const [fill, d] of logo.paths) svg.createSvg("path", { attr: { fill, d } });
  return svg;
};
/** The privacy policy lives on the cloud server itself. */
export const privacyLink = (el: HTMLElement, server: string): HTMLAnchorElement => el.createEl("a", { text: "Privacy policy", href: `${server.replace(/\/+$/, "")}/privacy` });
const SYNCTHING = [".stfolder", ".stignore", ".stversions"];
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

type Base = { revision: number; hash: string; deleted: boolean };
type Prepared = { id: string; baseRevision: number; envelope: string };
type RemoteIndex = { cursor: number; objects: Record<string, { path: string; revision: number; deleted: boolean; hash: string }>; pending?: Record<string, number> };
/** A shared group as this device knows it, also after access ended: its folder stays until the person decides. */
export type KnownSpace = { id: string; key: string; name: string; others: string[]; frozen: boolean; gone: boolean; owner: boolean };
/** One of your live list links as `listListLinks` gives it; `key`, `path` and `base` are null when this device cannot open it. */
export type ListLink = { id: string; revision: number; updatedAt: string; expiresAt: string | null; title: string; path: string | null; key: string | null; address: string | null; base: { revision: number; noteRevision: number; text: string } | null };
/**
 * `missing`: the files gone from this device that the last sync left in the cloud for the person to answer (design A10).
 * It is kept with the baselines it belongs to, so the question stays open as long as they count: through sync off and
 * on, and through logging in again on this device. "Log out" drops the own baselines and the question with them; the
 * next sync then brings every file in the cloud back to this device as new.
 * `removed`: the same for the question the other way, the files deleted in the cloud that the last sync left on this device.
 */
type SpaceState = { tracked: Record<string, Base>; index: RemoteIndex; seen: Record<string, { size: number; modified: number; hash: string }>; upload?: Prepared; rescued: Record<string, string>; missing?: MissingFile[]; removed?: MissingFile[] };
type SyncState = {
  vaultId: string; enabled: boolean; binding: string; tracked: Record<string, Base>; index: RemoteIndex;
  seen?: Record<string, { size: number; modified: number; hash: string }>; upload?: Prepared; lastSynced?: string; message: string; conflicts: number;
  /** Like a group's `missing` and `removed`, for the own notes; `missingFolder`: the notes folder itself was not there at that sync. */
  missing?: MissingFile[];
  missingFolder?: boolean;
  removed?: MissingFile[];
  /** The server no longer knows this device (signed out elsewhere); logging in again clears it. */
  accessLost?: boolean;
  /** plan.sync as the cloud last said it (null: everything syncs), and when a device on hold last asked. */
  hold?: SyncPlan | null;
  holdCheckedAt?: number;
  /** The label list of this cloud as this device has it (labels that stay, design 5.4); there from the first label round. */
  labels?: LabelState;
};
/** The status of a device on hold: in the settings, and in the vault's state for the next start. */
export const HOLD_STATUS = "Sync is on hold on this device. Changes you make here stay on this device and go up once it syncs again.";
/**
 * The cloud the notes in these folders belong to, kept through "Log out". Signed in to another cloud (one that was
 * started over, or another account), nothing from these folders goes up before the person says so.
 */
type NotesCloud = { vaultId: string; binding: string };
/** The question before notes go up to another cloud; `restartedAt`: the day that cloud was started over, when the server names one. */
export type OtherCloud = { restartedAt?: string };
const shortTime = (value: string) => new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
/** Only what the server sends: a request to start over that waits, with two real dates. */
function readRestart(raw: unknown): WaitingRestart | null {
  const asked = raw as Partial<WaitingRestart> | null | undefined;
  if (!asked || typeof asked.requestedAt !== "string" || typeof asked.readyAt !== "string" || !Number.isFinite(Date.parse(asked.requestedAt)) || !Number.isFinite(Date.parse(asked.readyAt))) return null;
  return { requestedAt: asked.requestedAt, readyAt: asked.readyAt };
}
/** The notice on every signed-in device while a start-over waits, in the words of the web app. */
export const restartText = (asked: WaitingRestart) => `Someone asked to start your JotDrop cloud over. From ${shortTime(asked.readyAt)} they can delete everything in your cloud and sign out all devices. Was this not you? Then someone can read your email: change your email password and choose "Cancel the request".`;
type Session = { credentials: CloudClient["credentials"]; email: string };
type ProviderSignIn = Awaited<ReturnType<typeof providerTicket>> & { provider: string; email: string; account: boolean };
type MomentFile = { id: string; revision: number | null; deleted: boolean; locked: boolean; cleared: boolean };
export type CloudVersion = { revision: number; deleted: boolean; updatedAt: string; locked: boolean };
export type CloudMoment ={ at: string; then: MomentFile[]; files: Array<{ path: string; bytes: Uint8Array }>; trashed: number; locked: number; cleared: number };
export type Sealed = { key: CryptoKey; iv: Uint8Array; data: ArrayBuffer };
/** What a prepared upload holds: its path, the content of a small file, and the fingerprint of a large one. */
type DraftFile = { path: string; content?: string; hash: string };

/** fetch() on top of Obsidian's requestUrl: no CORS, so the same code works on desktop and mobile. */
export async function cloudFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const signal = init.signal ?? undefined;
  signal?.throwIfAborted();
  const headers = { ...(init.headers as Record<string, string> | undefined) };
  const raw = init.body;
  const body = raw instanceof Uint8Array ? new Uint8Array(raw).buffer : raw as string | ArrayBuffer | undefined;
  const pending = requestUrl({ url, method: init.method || "GET", headers, contentType: headers["Content-Type"], body, throw: false });
  let response;
  try {
    response = await (signal ? Promise.race([pending, new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))), { once: true }))]) : pending);
  } catch (error) {
    if (signal?.aborted) throw error;
    // fetch reports an unreachable server as a TypeError; the upload code retries on that.
    throw new TypeError(error instanceof Error ? error.message : "Network request failed");
  }
  return new Response(response.status === 204 ? null : response.arrayBuffer, { status: response.status, headers: response.headers });
}

/** Per device and per vault, outside data.json: that file lives in the vault and can travel to other devices. */
export type KeyValues = { get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> };
export class CloudStore implements KeyValues {
  private db: Promise<IDBDatabase>;
  constructor(name: string) {
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("values");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("Local storage for JotDrop Cloud is unavailable."));
    });
  }
  private async run<T>(mode: IDBTransactionMode, action: (values: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("values", mode);
      const request = action(transaction.objectStore("values"));
      transaction.oncomplete = () => resolve(request.result as T);
      transaction.onerror = transaction.onabort = () => reject(new Error("Could not save JotDrop Cloud data on this device."));
    });
  }
  get<T>(key: string): Promise<T | undefined> { return this.run("readonly", (values) => values.get(key)); }
  put(key: string, value: unknown): Promise<void> { return this.run("readwrite", (values) => values.put(value, key)); }
  delete(key: string): Promise<void> { return this.run("readwrite", (values) => values.delete(key)); }
}

// Signed in until Log out, like Keep: the connection is sealed with a key this device keeps but cannot export.
export async function seal(value: unknown): Promise<Sealed> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { key, iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value))) };
}
export async function unseal<T = Session>(saved: Sealed): Promise<T> {
  return JSON.parse(decoder.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(saved.iv) }, saved.key, saved.data))) as T;
}

// The phone first: Obsidian on Android also reports Linux, and an iPad can report Mac; the device list must tell them apart.
const deviceName = () => `Obsidian on ${Platform.isAndroidApp ? "Android" : Platform.isIosApp ? "iPhone or iPad" : Platform.isWin ? "Windows" : Platform.isMacOS ? "Mac" : Platform.isLinux ? "Linux" : "this device"}`;
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);

/** The cloud version a ".cloud-conflict" copy holds, like Android's CloudSyncEngine.conflictRevision. */
const conflictRevision = (path: string) => Number(/\.cloud-conflict-r(\d+)(?:-[0-9a-f-]{36})?(?:\.[^./]*)?$/.exec(path)?.[1]);

/**
 * The ".cloud-conflict" copies of one cloud version that go when a sync finds that conflict again, the same rule as
 * Android's CloudSyncEngine.spareCopies. `same`: for each copy of that version in this vault, whether it still holds
 * the cloud's version; the answer is their places in it.
 *
 * One copy for each cloud version is enough, and a sync writes one only when there is none: the cloud itself keeps
 * that version. A copy changes in the vault without anyone editing it (dropping a card can write a place into every
 * card of the board), and a sync that wrote a new copy next to a changed one did so at every sync, for as long as the
 * conflict waited. Those go here: next to a changed copy every unchanged one, and without a changed copy all but the
 * first.
 */
export function spareCopies(same: boolean[]): number[] {
  const unchanged = same.flatMap((held, index) => held ? [index] : []);
  return unchanged.length < same.length ? unchanged : unchanged.slice(1);
}

/**
 * The person's answer for files a sync left in the cloud, on its way through one sync (`space`: the group it is for).
 * The sync of that folder says what became of it: the paths it was `applied` to, and the files that wait when it is done.
 * `removed`: the answer is for the question the other way, files deleted in the cloud that a sync left on this device.
 */
type CarriedAnswer = { space?: string; shown: MissingFile[]; restore: boolean; removed?: boolean; applied?: Set<string>; waiting?: MissingFile[] };

/**
 * The two sides of a sync for syncFolder. A file iCloud took off this device (`VaultFolder.offline`) is listed as too
 * big for any plan, so the sync leaves it alone instead of reading it as deleted. A sync that carries the person's
 * `answer` notes where it was applied: a file put back here, or deleted in the cloud; for the question the other way
 * a file put back in the cloud, or removed here. `asked`: the open question the answer is for.
 */
function sides<Remote extends { write(path: string, bytes: Uint8Array, baseRevision: number): Promise<unknown>; delete(path: string, baseRevision: number): Promise<unknown> }>(remote: Remote, folder: VaultFolder, asked: MissingFile[], answer?: CarriedAnswer) {
  const answers = answer ? missing.answers(answer.shown, asked, answer.restore) : {};
  const applied = new Set<string>();
  if (answer) answer.applied = applied;
  const there = !!answer?.removed;
  return {
    answers,
    remote: { ...remote, write: async (path: string, bytes: Uint8Array, baseRevision: number) => {
      const saved = await remote.write(path, bytes, baseRevision);
      if (there && answers[path]?.restore === true) applied.add(path);
      return saved;
    }, delete: async (path: string, baseRevision: number) => {
      const saved = await remote.delete(path, baseRevision);
      if (answers[path]?.restore === false) applied.add(path);
      return saved;
    } },
    local: {
      list: async () => {
        const files = await folder.list();
        for (const path of folder.offline) if (!files.has(path)) files.set(path, { size: Infinity, modified: 0 });
        return files;
      },
      read: (path: string) => folder.read(path),
      conflict: (path: string, revision: number, bytes: Uint8Array) => folder.conflict(path, revision, bytes),
      compareAndSet: async (path: string, expected: Uint8Array | null, replacement: Uint8Array | null) => {
        const done = await folder.compareAndSet(path, expected, replacement);
        if (done && !expected && replacement && answers[path]?.restore) applied.add(path);
        // The other way. Only then: a file of the other question that is back here and was deleted in the cloud since
        // is removed here by the sync itself, not by the answer.
        if (done && there && expected && !replacement && answers[path]?.restore === false) applied.add(path);
        return done;
      },
    },
  };
}

/** The JotDrop folders as the cloud sees them: `notes/` (with Archive and Trash) and `attachments/`, like Android. */
class VaultFolder {
  readonly notes: string;
  readonly assets: string;
  readonly legacy: string;
  readonly binding: string;
  /**
   * Cloud paths of files iCloud took off this device, as `list` saw them (each sync lists its own folder object once):
   * ".<name>.icloud" stands where the file was. Such a file is not gone. The sync leaves it alone until iCloud has
   * brought it back.
   */
  readonly offline = new Set<string>();

  /** `spaceId`: a shared group, with its notes and attachments together in notes/Shared/<id>/, under the same cloud paths. */
  constructor(private plugin: JotDropPlugin, private editing: Set<string>, private spaceId?: string) {
    const { settings } = plugin;
    const vaultNotes = normalizePath(settings.notesFolder).replace(/\/+$/, "");
    this.notes = spaceId ? `${vaultNotes}/Shared/${spaceId}` : vaultNotes;
    this.assets = spaceId ? `${this.notes}/attachments` : plugin.resolveAssetsFolder().replace(/\/+$/, "");
    this.legacy = spaceId ? this.assets : `${this.notes}/.attachments`;
    this.binding = [this.notes, this.assets].join("\n");
    if (spaceId) return;
    if (!this.notes || this.notes === "/") throw new Error("Choose a notes folder before turning on cloud sync.");
    if (normalizePath(settings.archiveFolder) !== `${this.notes}/Archive`) throw new Error(`Cloud sync keeps archived notes in ${this.notes}/Archive, like the website and Android. Set the archive folder to that first.`);
    if (this.assets === this.notes || this.notes.startsWith(`${this.assets}/`) || this.assets === `${this.notes}/Archive` || this.assets === `${this.notes}/Trash`) throw new Error("The notes and attachments folders overlap. Choose separate folders.");
    if (this.assets !== this.legacy && this.assets.startsWith(`${this.notes}/`)) throw new Error("Keep a custom attachments folder outside the notes folder.");
  }

  private get adapter() { return this.plugin.app.vault.adapter; }

  /** Two sync systems on the same files make duplicates or lose changes, so the cloud refuses to start. */
  async guard(): Promise<void> {
    const app = this.plugin.app as unknown as { internalPlugins?: { plugins?: Record<string, { enabled?: boolean; instance?: { vaultId?: string | null; filter?: { ignoreFolders?: unknown } } }> } };
    // The Sync core plugin is on by default; only a connected remote vault means Obsidian Sync is in use.
    const sync = app.internalPlugins?.plugins?.sync;
    if (sync?.enabled && sync.instance?.vaultId) {
      // Obsidian Sync can leave folders alone on this device ("Excluded folders"): like Obsidian, a folder and everything under it.
      const ignored = sync.instance.filter?.ignoreFolders;
      const excluded = (folder: string) => Array.isArray(ignored) && ignored.some((entry) => typeof entry === "string" && entry !== "" && (folder === entry || folder.startsWith(`${entry}/`)));
      // The legacy attachments folder is inside the notes folder or is the attachments folder.
      const missing = [...new Set([this.notes, this.assets])].filter((folder) => !excluded(folder));
      // Excluding a folder excludes what is inside it, so only the outer one is named.
      const named = missing.filter((folder) => !missing.some((other) => folder.startsWith(`${other}/`)));
      if (named.length) throw new Error(`Obsidian Sync is on for this vault. To use JotDrop Cloud next to it, exclude ${named.map((folder) => `"${folder}"`).join(" and ")} in Settings > Sync > Excluded folders on this device. Or use only one of them: two sync systems on the same notes make duplicates.`);
    }
    const folders = new Set([""]);
    for (const path of [this.notes, this.assets, this.legacy]) {
      let parent = "";
      for (const part of path.split("/")) { parent = parent ? `${parent}/${part}` : part; folders.add(parent); }
    }
    for (const folder of folders) {
      for (const marker of SYNCTHING) {
        if (await this.adapter.exists(folder ? `${folder}/${marker}` : marker)) throw syncthing();
      }
    }
    // Desktop: a Syncthing folder can also start above the vault.
    if (Platform.isDesktopApp && this.adapter instanceof FileSystemAdapter) {
      const fs = (window as unknown as { require: (name: string) => typeof import("fs") }).require("fs");
      const path = (window as unknown as { require: (name: string) => typeof import("path") }).require("path");
      for (let dir = this.adapter.getBasePath(); ; dir = path.dirname(dir)) {
        if (SYNCTHING.some((marker) => fs.existsSync(path.join(dir, marker)))) throw syncthing();
        if (path.dirname(dir) === dir) break;
      }
    }
  }

  local(path: string): string {
    syncPath(path, true);
    return path.startsWith("notes/") ? `${this.notes}/${path.slice(6)}` : `${this.assets}/${path.slice(12)}`;
  }

  private candidates(path: string): string[] {
    const mapped = this.local(path);
    return path.startsWith("attachments/") ? [...new Set([mapped, `${this.legacy}/${path.slice(12)}`])] : [mapped];
  }

  private async readFile(path: string): Promise<Uint8Array> {
    const stat = await this.adapter.stat(path);
    if (!stat || stat.type !== "file") throw new Error("Expected a local file. No deletions were inferred.");
    // The sync leaves files over the plan's maximum alone; this is the largest any plan allows.
    if (stat.size > MAX_CHUNKED_BYTES) throw new Error(`${path} is larger than the 200 MB cloud limit.`);
    return new Uint8Array(await this.adapter.readBinary(path));
  }

  /** Size and modification time of each file, without reading it: the sync reads only what changed. */
  async list(): Promise<Map<string, { size: number; modified: number }>> {
    await this.guard();
    const result = new Map<string, { size: number; modified: number; file: string }>();
    const walk = async (folder: string, prefix: string, attachments: boolean, depth = 0): Promise<void> => {
      if (depth > 16) throw new Error("Cloud folder nesting exceeds the sync limit.");
      const listing = await this.adapter.list(folder);
      for (const child of listing.folders) {
        const name = child.split("/").pop() || "";
        if (SYNCTHING.includes(name.toLowerCase())) throw syncthing();
        // A group keeps its attachments inside its note folder; they are listed once, as attachments.
        if (this.spaceId && !attachments && depth === 0 && name === "attachments") continue;
        if (!name.startsWith(".")) await walk(child, `${prefix}/${name}`, attachments, depth + 1);
      }
      for (const file of listing.files) {
        const name = file.split("/").pop() || "";
        if (SYNCTHING.includes(name.toLowerCase())) throw syncthing();
        const evicted = /^\.(.+)\.icloud$/.exec(name)?.[1];
        if (evicted && !evicted.startsWith(".") && !isPreserved(evicted) && (attachments || /\.md$/i.test(evicted))) {
          try { this.offline.add(syncPath(`${prefix}/${evicted}`)); } catch { /* Not a name the sync takes; a hidden file like any other. */ }
        }
        if (name.startsWith(".") || isPreserved(name) || (!attachments && !/\.md$/i.test(name))) continue;
        const path = syncPath(`${prefix}/${name}`);
        // Obsidian keeps the size and time of the files it shows; hidden folders like ".attachments" are asked for.
        const indexed = this.plugin.app.vault.getAbstractFileByPath(file);
        const stat = indexed instanceof TFile ? indexed.stat : await this.adapter.stat(file);
        if (!stat) throw new Error("Expected a local file. No deletions were inferred.");
        const old = result.get(path);
        if (old) {
          if (!sameBytes(await this.readFile(old.file), await this.readFile(file))) throw new Error("The legacy and configured attachments folders hold different files with the same name. Resolve them before syncing.");
          continue;
        }
        result.set(path, { size: stat.size, modified: stat.mtime, file });
      }
    };
    if (await this.adapter.exists(this.notes)) await walk(this.notes, "notes", false);
    for (const folder of new Set([this.assets, this.legacy])) if (await this.adapter.exists(folder)) await walk(folder, "attachments", true);
    return result;
  }

  private async ensureParent(path: string): Promise<void> {
    const parent = path.split("/").slice(0, -1).join("/");
    if (parent && !await this.adapter.exists(parent)) await this.adapter.mkdir(parent);
  }

  private async write(path: string, bytes: Uint8Array, expected: Uint8Array | null): Promise<boolean> {
    const vault = this.plugin.app.vault;
    const file = vault.getAbstractFileByPath(path);
    if (file instanceof TFile && file.extension === "md" && expected) {
      // Compare and replace in one step, so a change typed in Obsidian meanwhile is never overwritten.
      let original: string, replacement: string;
      try { original = decoder.decode(expected); replacement = decoder.decode(bytes); } catch { original = ""; replacement = ""; }
      if (original || replacement) {
        let replaced = false;
        await vault.process(file, (current) => { if (current !== original) return current; replaced = true; return replacement; });
        return replaced;
      }
    }
    const data = bytes.slice().buffer;
    if (file instanceof TFile) await vault.modifyBinary(file, data);
    else if (!expected && !path.split("/").some((part) => part.startsWith("."))) { await this.ensureParent(path); await vault.createBinary(path, data); }
    else { await this.ensureParent(path); await this.adapter.writeBinary(path, data); }
    if (!sameBytes(await this.readFile(path), bytes)) throw new Error("A local write could not be verified. Your notes were kept.");
    return true;
  }

  async compareAndSet(path: string, expected: Uint8Array | null, replacement: Uint8Array | null): Promise<boolean> {
    await this.guard();
    const files: string[] = [];
    for (const candidate of this.candidates(path)) if (await this.adapter.exists(candidate)) files.push(candidate);
    const actual = files.length ? await this.readFile(files[0]) : null;
    if ((actual === null) !== (expected === null) || (actual && expected && !sameBytes(actual, expected))) return false;
    for (const file of files) {
      if (this.editing.has(file) || !sameBytes(await this.readFile(file), expected as Uint8Array)) return false;
    }
    if (!replacement) {
      for (const file of files) await this.trash(file);
      return true;
    }
    if (!files.length) {
      const target = this.local(path);
      if (await this.adapter.exists(target)) return false;
      return this.write(target, replacement, null);
    }
    for (const file of files) if (!await this.write(file, replacement, expected)) return false;
    return true;
  }

  // Removed notes go to the trash Obsidian is set to use, so they can always come back.
  private async trash(file: string): Promise<void> {
    const indexed = this.plugin.app.vault.getAbstractFileByPath(file);
    if (indexed instanceof TFile) await this.plugin.app.fileManager.trashFile(indexed);
    else await this.adapter.trashLocal(file);
  }

  /** The cloud path of a file in the JotDrop folders, or null for any other file. */
  cloudPath(path: string): string | null {
    const under = (root: string) => path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
    const attachment = under(this.legacy) ?? under(this.assets);
    const note = under(this.notes);
    try { return attachment !== null ? syncPath(`attachments/${attachment}`) : note !== null ? syncPath(`notes/${note}`) : null; }
    catch { return null; }
  }

  /** The file at a cloud path in this vault, or null. */
  async get(path: string): Promise<Uint8Array | null> {
    for (const candidate of this.candidates(path)) if (await this.adapter.exists(candidate)) return this.readFile(candidate);
    return null;
  }

  /** The file at a cloud path, for the sync. */
  async read(path: string): Promise<Uint8Array> {
    const bytes = await this.get(path);
    if (!bytes) throw new Error("Expected a local file. No deletions were inferred.");
    return bytes;
  }

  /** The ".cloud-conflict" copies in the JotDrop folders, by the cloud path of their original. */
  async conflicts(): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const walk = async (folder: string, prefix: string, depth = 0): Promise<void> => {
      if (depth > 16) return;
      const listing = await this.adapter.list(folder);
      for (const child of listing.folders) {
        const name = child.split("/").pop() || "";
        if (!name.startsWith(".")) await walk(child, `${prefix}/${name}`, depth + 1);
      }
      for (const file of listing.files) {
        const original = conflictOriginal(`${prefix}/${file.split("/").pop()}`);
        if (original) result.set(original, [...(result.get(original) ?? []), file]);
      }
    };
    if (await this.adapter.exists(this.notes)) await walk(this.notes, "notes");
    for (const folder of new Set([this.assets, this.legacy])) if (await this.adapter.exists(folder)) await walk(folder, "attachments");
    return result;
  }

  async trashConflicts(path: string): Promise<void> {
    for (const copy of (await this.conflicts()).get(path) ?? []) await this.trash(copy);
  }

  private async preserve(path: string, bytes: Uint8Array, suffix: string): Promise<void> {
    let target = this.local(copyName(path, suffix));
    if (await this.adapter.exists(target)) {
      if (sameBytes(await this.readFile(target), bytes)) return;
      target = this.local(copyName(path, `${suffix}-${crypto.randomUUID()}`));
    }
    await this.write(target, bytes, null);
  }

  /** The ".cloud-conflict" copies of one file in this vault that hold one cloud version, the one with the plain name first. */
  private async copies(path: string, revision: number): Promise<string[]> {
    const parent = path.slice(0, path.lastIndexOf("/"));
    const name = (file: string) => file.split("/").pop() || "";
    const result: string[] = [];
    for (const folder of new Set(this.candidates(path).map((file) => file.slice(0, file.lastIndexOf("/"))))) {
      if (!await this.adapter.exists(folder)) continue;
      for (const file of (await this.adapter.list(folder)).files) {
        const copy = `${parent}/${name(file)}`;
        if (conflictOriginal(copy) === path && conflictRevision(copy) === revision) result.push(file);
      }
    }
    return result.sort((a, b) => name(a).length - name(b).length || (name(a) < name(b) ? -1 : 1));
  }

  /** The cloud's version stays next to the file as a copy: one for each cloud version, however often a sync finds the conflict. */
  async conflict(path: string, revision: number, bytes: Uint8Array): Promise<void> {
    await this.guard();
    const copies = await this.copies(path, revision);
    if (!copies.length) { await this.write(this.local(copyName(path, `.cloud-conflict-r${revision}`)), bytes, null); return; }
    const same: boolean[] = [];
    for (const copy of copies) same.push(sameBytes(await this.readFile(copy), bytes));
    for (const index of spareCopies(same)) {
      // A copy open in the editor stays: the editor would save into a file that is gone.
      if (this.editing.has(copies[index])) continue;
      // A copy that cannot go stays; no sync adds one.
      try { await this.trash(copies[index]); } catch { /* It stays. */ }
    }
  }

  async recover(path: string, bytes: Uint8Array): Promise<void> {
    await this.preserve(path, bytes, `.cloud-recovery-${(await hash(bytes)).slice(0, 12)}`);
  }
}

const syncthing = () => new Error("Syncthing is syncing this vault. Use either Syncthing or JotDrop Cloud for these notes, not both: two sync systems on the same notes make duplicates.");

/** JotDrop Cloud in Obsidian: the same account, encryption and sync rules as the website and Android. */
export class CloudController {
  status = "Not signed in.";
  email = "";
  private client?: CloudClient;
  private state?: SyncState;
  private store: KeyValues;
  private running?: Promise<void>;
  private next?: Promise<void>;
  private timer?: number;
  private abort?: AbortController;
  private generation = 0;
  private readonly editing = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private ready: Promise<void>;
  /** The open sign-in window, so the way back from Google or GitHub continues in it. */
  signInWindow?: CloudSignInModal;
  private personWaiting?: (token: string) => void;
  /** Vault paths the current or last sync stored in the cloud, for the "Sealed" stamp on a new card. */
  readonly lastUploaded = new Set<string>();
  /** Your live list links as the last check saw them, for the question when a note with one goes to the trash. */
  listLinks: ListLink[] = [];
  /** The plan's maximum per file as the last sync heard it, kept for offline; unknown before the first sync. */
  maxFileBytes?: number;
  /** Sync on hold: the devices of the notice before the pause (read again when the plan's answer changes or after 30 minutes). */
  holdDevices: HoldDevice[] = [];
  private holdKey = "";
  private holdDevicesAt = 0;
  /** The pause date whose notice was put away with "Not now". */
  holdSkipped?: string;
  /** The apps this account ever connected, asked at most once an hour ({@link connectedApps}). */
  private apps?: { client: CloudClient; at: number; known: Promise<Set<string> | undefined> };
  /** {@link plusForMore}, for the cloud that said it. */
  private more?: { client: CloudClient; plus: { buy: boolean } | null };
  /** A sync asked for as a check: on hold, only a check (or 30 minutes) asks the cloud again. */
  private pendingCheck = false;
  /** "Sync here instead" on the board: the settings open with this device ticked and the choice in sight. */
  devicesWanted?: { here: boolean };
  /** A start-over that waits 7 days, as the cloud last named it; the request put away with "It was me"; and its notice. */
  private restartAsked: WaitingRestart | null = null;
  private restartSeen?: string;
  private restartNotice?: { key: string; notice: Notice };

  constructor(private plugin: JotDropPlugin, store?: KeyValues) {
    const app = plugin.app as unknown as { appId?: string };
    this.store = store ?? new CloudStore(`jotdrop-cloud-${app.appId || plugin.app.vault.getName()}`);
    this.ready = this.restore().catch(() => { this.status = "Could not open the saved cloud connection. Log in again."; });
  }

  get signedIn(): boolean { return !!this.client; }
  /** The signed-in device, for the account screens. */
  get connection(): CloudClient | undefined { return this.client; }
  get enabled(): boolean { return !!this.state?.enabled; }
  get accessLost(): boolean { return !!this.state?.accessLost; }
  get lastSynced(): string | undefined { return this.state?.lastSynced; }
  /** plan.sync of the own cloud as the last sync or check heard it; null while everything syncs. */
  get syncPlan(): SyncPlan | null { return this.state?.hold ?? null; }
  /** Sync is on: this device is not one of the devices the plan syncs, so nothing goes up or comes in. */
  get onHold(): boolean { return this.enabled && hold.onHold(this.state?.hold); }
  /** The cloud's own website, for JotDrop Plus. */
  get website(): string { return this.client?.credentials.url ?? (this.plugin.settings.cloudServer || DEFAULT_CLOUD_SERVER); }
  onChange(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  // A copy: a listener may re-register itself, and a live Set would then call it forever.
  private changed(): void { for (const listener of [...this.listeners]) listener(); }

  register(): void {
    const plugin = this.plugin;
    plugin.addCommand({ id: "cloud-sync-now", name: "Cloud: sync now", callback: () => { void this.syncNow().catch((error) => new Notice(error instanceof Error ? error.message : String(error))); } });
    plugin.addCommand({ id: "cloud-review-conflicts", name: "Cloud: review conflicts", callback: () => new ConflictReviewModal(plugin.app, this).open() });
    plugin.addCommand({ id: "cloud-review-missing", name: "Cloud: review missing notes", callback: () => new MissingReviewModal(plugin.app, this).open() });
    plugin.addCommand({ id: "cloud-shared-groups", name: "Cloud: shared groups", callback: () => new SharedGroupsModal(plugin.app, this).open() });
    plugin.addCommand({ id: "cloud-time-machine", name: "Cloud: time machine", callback: () => new TimeMachineModal(plugin.app, this).open() });
    const touched = (path: string) => {
      if (!this.enabled) return;
      const folder = (value: string) => value.replace(/\/+$/, "");
      const notes = folder(normalizePath(plugin.settings.notesFolder)), assets = folder(plugin.resolveAssetsFolder());
      if ([notes, assets].some((root) => path === root || path.startsWith(`${root}/`))) this.request();
    };
    plugin.registerEvent(plugin.app.vault.on("create", (file) => touched(file.path)));
    plugin.registerEvent(plugin.app.vault.on("modify", (file) => touched(file.path)));
    plugin.registerEvent(plugin.app.vault.on("delete", (file) => touched(file.path)));
    plugin.registerEvent(plugin.app.vault.on("rename", (file, old) => { touched(file.path); touched(old); }));
    // Opening Obsidian and coming back to it count as a check (a device on hold then asks once); the timer does not.
    plugin.registerInterval(window.setInterval(() => this.request(0), 60_000));
    plugin.registerDomEvent(window, "focus", () => this.request(0, true));
    plugin.app.workspace.onLayoutReady(() => { void this.ready.then(() => this.request(0, true)); });
    // Google or GitHub sends the browser back here: obsidian://jotdrop-cloud?oauth=<ticket>
    plugin.registerObsidianProtocolHandler("jotdrop-cloud", (params) => {
      // The person check comes back as obsidian://jotdrop-cloud?human=<token>.
      if (params.human) { this.personWaiting?.(params.human); this.personWaiting = undefined; return; }
      void this.providerReturn(params).then((signIn) => this.showSignIn(false, signIn), (error) => new Notice(error instanceof Error ? error.message : String(error), 10000));
    });
  }

  /** Cloudflare Turnstile for a new email account, when the server asks for it: it runs in the browser and its token comes back here. */
  async personCheck(url: string): Promise<string | undefined> {
    if (!await personCheckKey(url, { fetcher: cloudFetch })) return undefined;
    window.open(`${url}/human?client=obsidian`);
    // A token stays valid for five minutes; after that a new check is needed anyway.
    return new Promise((resolve, reject) => {
      const expired = window.setTimeout(() => { this.personWaiting = undefined; reject(new Error("The person check did not come back. Try again.")); }, 5 * 60_000);
      this.personWaiting = (token) => { window.clearTimeout(expired); resolve(token); };
    });
  }

  /** Sign in with Google or GitHub: the verifier waits on this device for the ticket that comes back. Returns the page to open. */
  async startProvider(url: string, provider: string): Promise<string> {
    const { verifier, href } = await startProviderSignIn({ url, provider, client: "obsidian" });
    await this.store.put("provider", { url, verifier });
    return href;
  }

  /** Back from the browser: the ticket only works with this device's verifier, and only once. */
  async providerReturn(params: Record<string, string>): Promise<ProviderSignIn> {
    const started = await this.store.get<{ url: string; verifier: string }>("provider");
    await this.store.delete("provider");
    if (!params.oauth) throw new Error(params["oauth-error"] || "The sign-in did not finish. Try again.");
    if (!started) throw new Error("This sign-in was started in another vault or app. Start again here.");
    return await providerTicket({ ...started, ticket: params.oauth, fetcher: cloudFetch });
  }

  private async restore(): Promise<void> {
    this.restartSeen = await this.store.get<string>("restart-notice");
    const saved = await this.store.get<Sealed>("session");
    if (!saved) return;
    const session = await unseal(saved);
    this.client = new CloudClient({ ...session.credentials, fetcher: cloudFetch });
    this.email = session.email;
    this.state = await this.store.get<SyncState>("state");
    // A vault that synced before the cloud of its folders was kept: the state names it, also the state of an earlier cloud.
    if (this.state?.binding && !await this.store.get<NotesCloud>("notes-cloud")) await this.store.put("notes-cloud", { vaultId: this.state.vaultId, binding: this.state.binding });
    if (this.state?.vaultId !== this.client.credentials.vaultId) this.state = undefined;
    const spaces = await this.store.get<Sealed>("spaces");
    this.spaces = spaces ? await unseal<KnownSpace[]>(spaces) : [];
    for (const space of this.spaces) this.noteSpaceMissing(space.id, await this.store.get<SpaceState>(`space:${space.id}`));
    this.putAside = await this.store.get<string[]>("spaces-aside") ?? [];
    this.maxFileBytes = await this.store.get<number>("max-file-bytes");
    this.holdSkipped = await this.store.get<string>("hold-notice");
    this.status = this.state?.message || "Signed in. Cloud sync is off.";
    this.changed();
  }

  /**
   * Called by the sign-in window with a connected device. `own`: the key of this cloud was made on this device just now
   * (a new account, or starting over here), so sending this vault's notes to it needs no question.
   */
  async finishSignIn(client: CloudClient, email: string, own = false): Promise<void> {
    await this.ready;
    await this.stop();
    if (own) await this.store.delete("notes-cloud");
    this.learnRestart(null);
    // Signed in in place of a device while the cloud has more devices than its plan syncs (sync pause rule 11).
    const replaced = (client as { onHold?: { id: string; name: string } }).onHold;
    this.client = new CloudClient({ ...client.credentials, fetcher: cloudFetch });
    this.email = email;
    await this.store.put("session", await seal({ credentials: this.client.credentials, email }));
    const old = await this.store.get<SyncState>("state");
    // Same cloud as before: keep its baselines. Another cloud starts fresh. A new sign-in always syncs: the plan is read again.
    this.state = old && old.vaultId === client.credentials.vaultId ? { ...old, enabled: false, accessLost: false, hold: null, holdCheckedAt: 0, message: "Signed in. Cloud sync is off." } : undefined;
    if (this.state) await this.store.put("state", this.state);
    this.resetHoldDevices();
    this.status = "Signed in. Turn on cloud sync to sync this vault.";
    this.changed();
    if (replaced) new HoldSignInModal(this.plugin.app, `Sync now runs on this device, and ${replaced.name} is on hold. You can change that under Devices in the JotDrop settings.`).open();
  }

  /** Checks the folders before asking the person to confirm. */
  async checkFolders(): Promise<string> {
    const folder = new VaultFolder(this.plugin, this.editing);
    await folder.guard();
    const files = await folder.list();
    return `${[...files.keys()].filter((path) => path.startsWith("notes/")).length} notes in ${folder.notes}`;
  }

  /**
   * These folders hold notes of another cloud than the one this device is signed in to: a cloud that was started over,
   * or another account. Then nothing goes up before the person says so (`setEnabled` with `upload`). Null when there is
   * nothing to ask: the same cloud, a vault that never synced, or no files to send.
   */
  async otherCloud(): Promise<OtherCloud | null> {
    await this.ready;
    const client = this.client;
    if (!client) return null;
    const folder = new VaultFolder(this.plugin, this.editing);
    if (!await this.belongsElsewhere(client, folder, (await folder.list()).size)) return null;
    // The day comes from the server; when it cannot be asked, the question names no day.
    const account = await accountInfo(client).catch(() => undefined);
    return { restartedAt: account?.restartedAt };
  }

  private async belongsElsewhere(client: CloudClient, folder: VaultFolder, files: number): Promise<boolean> {
    const known = await this.store.get<NotesCloud>("notes-cloud");
    return !!known && files > 0 && known.binding === folder.binding && known.vaultId !== client.credentials.vaultId;
  }

  /** `upload`: the person chose "Upload my notes" for a cloud these folders did not sync with before (`otherCloud`). */
  async setEnabled(on: boolean, upload = false): Promise<void> {
    if (!this.client) throw new Error("Log in first.");
    if (!on) {
      await this.stop();
      if (this.state) { this.state = { ...this.state, enabled: false, message: "Cloud sync is off. Your notes stay on this device." }; await this.store.put("state", this.state); }
      this.status = this.state?.message || "Cloud sync is off.";
      this.changed();
      return;
    }
    const folder = new VaultFolder(this.plugin, this.editing);
    await folder.guard();
    const files = await folder.list();
    const vaultId = this.client.credentials.vaultId;
    if (!upload && await this.belongsElsewhere(this.client, folder, files.size)) throw new Error("The notes in this vault belong to another cloud. Turn on cloud sync in the JotDrop settings and choose there whether they go up.");
    let state = this.state;
    if (state && state.binding !== folder.binding) {
      if (state.upload) throw new Error("A change from the previous folders is still waiting to upload. Switch back to those folders and sync once before changing them.");
      // Baselines name cloud paths; for other folders they would make every note look deleted.
      state = undefined;
    }
    // From here on these folders belong to this cloud.
    await this.store.put("notes-cloud", { vaultId, binding: folder.binding });
    this.state = { ...(state ?? { vaultId, tracked: {}, index: { cursor: 0, objects: {} }, conflicts: 0 }), enabled: true, binding: folder.binding, message: "Cloud sync is on." };
    await this.store.put("state", this.state);
    this.status = "Cloud sync is on. Syncing...";
    this.changed();
    this.request(0, true);
  }

  whenReady(): Promise<void> { return this.ready; }

  /**
   * The label list of this vault's cloud (design 5.4), kept with the sync state: per device and per cloud, through
   * sync off and on. The first time, the labels made on this device go in softly (5.7). Null without a cloud state:
   * then settings.localLabels is the list.
   */
  labelState(): LabelState | null {
    if (!this.state) return null;
    return this.state.labels ??= startLabels(this.plugin.settings.localLabels ?? []);
  }

  async saveLabelState(): Promise<void> { if (this.state) await this.store.put("state", this.state); }

  beginEdit(path: string): void { this.editing.add(path); }
  endEdit(path: string): void { this.editing.delete(path); this.request(); }

  /** Sync soon; changes in quick succession share one sync. `check`: also on hold, ask the cloud once. */
  request(delay = 2000, check = false): void {
    if (!this.client || !this.state?.enabled) return;
    if (check) this.pendingCheck = true;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { void this.syncNow(false).catch(() => {}); }, delay);
  }

  /** `check` (a person asked): on hold this asks the cloud again; otherwise a device on hold asks at most every 30 minutes. */
  async syncNow(check = true): Promise<void> {
    await this.ready;
    if (!this.client) throw new Error("Log in to JotDrop Cloud first.");
    if (!this.state?.enabled) throw new Error("Turn on cloud sync first.");
    if (check) this.pendingCheck = true;
    // A sync under way may have read the cloud before this was asked: the next one starts after it, shared by everyone who asks meanwhile.
    if (this.running) return this.next ??= this.running.catch(() => {}).then(() => { this.next = undefined; return this.syncNow(false); });
    const asked = this.pendingCheck;
    this.pendingCheck = false;
    this.running = this.run(asked).finally(() => { this.running = undefined; });
    return this.running;
  }

  /** "Check again" on the board and in the settings. */
  checkAgain(): Promise<void> { return this.syncNow(true); }

  /** "Not now" on the notice before the pause: away for this date; it comes back in the last 3 days. */
  async skipHoldNotice(): Promise<void> {
    const at = this.state?.hold?.pauseAt;
    if (!at) return;
    this.holdSkipped = at;
    await this.store.put("hold-notice", at).catch(() => {});
    this.changed();
  }

  /** The devices of the notice are read again at the next sync, after a choice made here. */
  resetHoldDevices(): void { this.holdKey = ""; this.holdDevicesAt = 0; this.holdDevices = []; }

  /**
   * The apps this account ever connected, as /devices names them ("android", "web", ...), signed-out ones too: who had an app
   * knows it. Empty without an account, undefined when the cloud did not say. Whether another device needs JotDrop Plus is
   * read along with it ({@link plusForMore}).
   */
  async connectedApps(fresh = false): Promise<Set<string> | undefined> {
    await this.ready;
    const client = this.client;
    if (!client) return new Set();
    if (fresh || this.apps?.client !== client || Date.now() - this.apps.at >= 3_600_000) {
      const known = Promise.all([client.devices() as Promise<{ devices: HoldDevice[] }>, client.status()]).then(([{ devices }, status]) => {
        this.more = { client, plus: plusForMore(status.plan) };
        return new Set(devices.flatMap((device) => device.app ?? []));
      }, () => undefined);
      this.apps = { client, at: Date.now(), known };
    }
    return this.apps.known;
  }

  /** Free with one device: another device needs JotDrop Plus, and the texts about other devices say so. Null when more devices sync, or while the cloud has not said. */
  get plusForMore(): PlusForMore | null { return this.more?.plus && this.more.client === this.client ? { ...this.more.plus, website: this.website } : null; }

  /** The start-over that waits and was not put away here with "It was me": what the notice, the board and the settings show. */
  get restartWaiting(): WaitingRestart | null { return this.restartAsked && this.restartSeen !== this.restartAsked.requestedAt ? this.restartAsked : null; }

  /**
   * `restart` as /status just said it, at every sync and when the settings open: someone chose "Forgot password" and
   * "start an empty cloud" with a code from the mail, and that waits 7 days because this cloud is in use or has an
   * authenticator. The notice stays on screen until the request is cancelled, finished or over, or put away here.
   */
  learnRestart(raw: unknown): void {
    const asked = readRestart(raw), changed = JSON.stringify(asked) !== JSON.stringify(this.restartAsked);
    this.restartAsked = asked;
    this.showRestartNotice();
    if (changed) this.changed();
  }

  private showRestartNotice(): void {
    const asked = this.unloaded ? null : this.restartWaiting, key = asked ? `${asked.requestedAt}|${asked.readyAt}` : "";
    if ((this.restartNotice?.key ?? "") === key) return;
    this.restartNotice?.notice.hide();
    this.restartNotice = undefined;
    if (!asked) return;
    const notice = new Notice(restartText(asked), 0);
    this.restartNotice = { key, notice };
    // Obsidian's notice element; the test stub has none.
    const actions = notice.messageEl?.createDiv({ cls: "jotdrop-hold-bar-actions" });
    actions?.createEl("button", { cls: "mod-cta", text: "Cancel the request" }).addEventListener("click", () => { void this.cancelRestart().catch((error) => new Notice(error instanceof Error ? error.message : String(error), 10000)); });
    actions?.createEl("button", { text: "It was me" }).addEventListener("click", () => { void this.keepRestart(); });
  }

  /** "Cancel the request": nothing is deleted, and the email code that asked for it is used up. */
  async cancelRestart(): Promise<void> {
    await this.ready;
    if (!this.client) throw new Error("Log in to JotDrop Cloud first.");
    await cancelRestart(this.client);
    this.learnRestart(null);
    new Notice("The request to start over is cancelled. Nothing was deleted.");
  }

  /** "It was me": the notice goes away on this device, for this request; the request itself stays. */
  async keepRestart(): Promise<void> {
    if (!this.restartAsked) return;
    this.restartSeen = this.restartAsked.requestedAt;
    await this.store.put("restart-notice", this.restartSeen).catch(() => {});
    this.showRestartNotice();
    this.changed();
  }

  /** plan.sync as the settings just read it: when this device's state changed, the board follows and a sync asks once. */
  learnPlan(raw: unknown): void {
    if (!this.state?.enabled) return;
    const plan = hold.readSyncPlan(raw);
    if (JSON.stringify(plan) === JSON.stringify(this.state.hold ?? null)) return;
    this.request(0, true);
  }

  /**
   * Reads plan.sync from /status. Returns true when this device is on hold: then nothing else goes to the cloud.
   * During the grace it also reads which devices go on hold, for the notice.
   */
  private async notePlan(client: CloudClient, state: SyncState, raw: unknown): Promise<boolean> {
    const plan = hold.readSyncPlan(raw);
    state.hold = plan;
    if (hold.onHold(plan)) { state.holdCheckedAt = Date.now(); return true; }
    state.holdCheckedAt = 0;
    if (plan?.state !== "ending") { this.resetHoldDevices(); return false; }
    const key = JSON.stringify(plan);
    if (key !== this.holdKey || Date.now() - this.holdDevicesAt >= hold.RECHECK_MS) {
      try {
        this.holdDevices = ((await client.devices()) as { devices: HoldDevice[] }).devices;
        this.holdKey = key;
        this.holdDevicesAt = Date.now();
      } catch { /* The notice says "some of your devices" until the list can be read. */ }
    }
    return false;
  }

  /** `answer`: the person's answer for files that are gone from this device (`answerMissing`), when this sync carries one. */
  private async run(check = false, answer?: CarriedAnswer): Promise<void> {
    const client = this.client!, generation = this.generation;
    const state = this.state!;
    // On hold nothing goes to the cloud between checks: not the minute timer, not an edit, not a focus within 30 minutes.
    if (hold.onHold(state.hold) && !hold.mayAsk(check, true, state.holdCheckedAt ?? 0, Date.now())) return;
    // Only label changes made before this sync go up in it: the notes they changed were written before this sync read
    // them (5.5). A label deleted while the sync runs waits for the next one, with its notes.
    const labels = this.labelState()!, labelsAsked = new Set(labels.queue.map((change) => change.id));
    const abort = this.abort = new AbortController();
    const active = () => { abort.signal.throwIfAborted(); if (this.generation !== generation) throw new Error("Cloud sync stopped. Your notes were kept."); };
    const save = () => this.store.put("state", state);
    // A big first sync takes a while: show how far it is, twice a second at most.
    let shownAt = 0;
    const progress = (label: string) => (done: number, total: number) => {
      if (Date.now() - shownAt < 500) return;
      shownAt = Date.now();
      this.status = `${label} ${done} / ${total}`;
      this.changed();
    };
    this.status = hold.onHold(state.hold) ? "Checking whether this device may sync again..." : "Syncing...";
    this.lastUploaded.clear();
    this.changed();
    // A sync that only sent changes up leaves the cards as they are: no redraw, so closing a card or a tick never moves the view.
    const conflictsBefore = state.conflicts;
    let redraw = true;
    try {
      const folder = new VaultFolder(this.plugin, this.editing);
      if (folder.binding !== state.binding) throw new Error("The notes or attachments folder changed. Turn cloud sync off and on again for the new folder.");
      await folder.guard();
      const { vaultKey, vaultId } = client.credentials;
      // The plan first, before anything goes up: a device on hold stops here, also with an upload cut off by a restart.
      const cloudStatus = await client.status();
      this.learnRestart(cloudStatus.restart);
      this.more = { client, plus: plusForMore(cloudStatus.plan) };
      if (await this.notePlan(client, state, cloudStatus.plan?.sync)) {
        state.message = HOLD_STATUS;
        await save();
        this.status = HOLD_STATUS;
        redraw = false;
        return;
      }
      // The label list first (5.5 step 1): read when the cloud names another number than the copy's. Never throws.
      const shown = listNames(labels).join("\n");
      const pulled = await pullLabels(client, labels.copy, cloudStatus);
      if (pulled.copy !== labels.copy) {
        labels.copy = pulled.copy;
        await save();
        await mirrorLabels(this.plugin, listNames(labels));
      }
      // A label made or deleted elsewhere changes no note here; the label row on the board shows it after a redraw.
      const labelsMoved = listNames(labels).join("\n") !== shown;
      if (state.upload) {
        // An upload cut off by a restart: finish it, or keep it as a copy when the cloud moved on.
        const prepared = state.upload;
        const file = await decryptEnvelope<DraftFile>(vaultKey, JSON.parse(prepared.envelope) as Envelope, `jotdrop:object:v1:${vaultId}:${prepared.id}`);
        const path = syncPath(file.path);
        // A large v2 file is not inside its manifest: the local file finishes it, if it is still the same.
        let bytes: Uint8Array | null = typeof file.content === "string" ? base64ToBytes(file.content) : null;
        if (!bytes) {
          const local = await folder.read(path).catch(() => null);
          if (local && await sha256Hex(local) === file.hash) bytes = local;
        }
        try {
          const saved = await client.commitWrite(prepared, { resumable: true, signal: abort.signal, source: bytes ?? undefined });
          const fingerprint = bytes ? await hash(bytes) : fromHex(file.hash);
          if ((state.tracked[path]?.revision ?? 0) < saved.revision) state.tracked[path] = { revision: saved.revision, hash: fingerprint, deleted: false };
        } catch (error) {
          // Changed since: the cloud did not get it, and the file here is newer; the sync takes it from here.
          if (!bytes && error instanceof Error && /file is needed/.test(error.message)) { state.upload = undefined; await save(); }
          else {
            if ((error as { status?: number }).status !== 409) throw error;
            if (bytes) await folder.recover(path, bytes);
            await client.discardWrite(prepared);
          }
        }
        state.upload = undefined;
        await save();
      }
      const remote = {
        list: () => remoteFiles(client, state.index, { checkActive: active, save, progress: progress("Reading the cloud...") }),
        write: async (path: string, bytes: Uint8Array, baseRevision: number) => {
          active();
          const object = await this.upload(client, state, path, bytes, baseRevision, abort.signal);
          this.lastUploaded.add(folder.local(path));
          return object;
        },
        delete: async (path: string, baseRevision: number) => {
          active();
          const id = await objectId(vaultKey, path);
          const saved = await client.remove(id, baseRevision);
          const object = { path, revision: saved.revision, deleted: true, hash: state.index.objects[id]?.hash ?? "" };
          state.index.objects[id] = object;
          return object;
        },
        // The version both devices last shared, to merge a note changed on both; a locked or cleared one gives null.
        base: async (path: string, revision: number) => {
          active();
          const id = await objectId(vaultKey, path);
          try {
            const { manifest } = await client.readManifest(id, revision);
            return await client.readPieces(id, manifest);
          } catch (error) {
            const status = (error as { status?: number }).status;
            if (status !== undefined && status >= 400 && status < 500) return null;
            throw error;
          }
        },
      };
      // The plan's maximum per file; a server without encrypted pieces takes 4 MiB.
      const pieces = cloudStatus.pieces;
      const maxFileBytes: number = pieces?.maxFileBytes ?? MAX_FILE_BYTES;
      if (this.maxFileBytes !== maxFileBytes) { this.maxFileBytes = maxFileBytes; await this.store.put("max-file-bytes", maxFileBytes); }
      // Mail to JotDrop: open waiting sealed mail into local files first; the sync below uploads them like any other note.
      let convertedMail: { wrote: boolean; items: { id: string; paths: string[] }[] } = { wrote: false, items: [] };
      if (cloudStatus.mail?.enabled && cloudStatus.mail.pending) convertedMail = await this.convertMail(client, folder, cloudStatus.mail, active);
      // Many files gone from this device stay in the cloud until the person answers. The sync gets the question the
      // last one left, so what it asked about waits on, and whether the notes folder itself is gone: then one note is enough.
      // The same the other way: many files deleted in the cloud stay on this device until the person answers.
      const asked = state.missing ?? [], askedRemoved = state.removed ?? [];
      const folderMissing = !await this.plugin.app.vault.adapter.exists(folder.notes);
      const mine = answer && answer.space === undefined ? answer : undefined;
      const carried = sides(remote, folder, mine?.removed ? askedRemoved : asked, mine);
      const report = await syncFolder(carried.remote, carried.local, state.tracked, (next: Record<string, Base>) => this.store.put("state", { ...state, tracked: next }),
        { checkActive: active, seen: state.seen ??= {}, progress: progress("Syncing..."), maxFileBytes, asked, askedRemoved, answers: carried.answers, folderMissing });
      if (mine) mine.waiting = mine.removed ? report.removed : report.missing;
      state.missing = report.missing.length ? report.missing : undefined;
      state.missingFolder = report.missing.length ? folderMissing : undefined;
      state.removed = report.removed.length ? report.removed : undefined;
      // Files saved before encrypted pieces move into pieces once, so storage counts their real size.
      if (pieces?.legacy) {
        const shrinking = progress("Making your cloud storage smaller...");
        await client.convertLegacy({ signal: abort.signal, onProgress: ({ done, total }: { done: number, total: number }) => { active(); shrinking(done, total); } });
      }
      state.lastSynced = new Date().toISOString();
      redraw = report.downloaded > 0 || report.deleted > 0 || report.conflicts !== conflictsBefore || convertedMail.wrote || labelsMoved;
      // A sealed mail item leaves the server only when every file of it is confirmed in the cloud.
      for (const item of convertedMail.items) {
        if (item.paths.every((path) => { const tracked = state.tracked[path]; return tracked && !tracked.deleted && tracked.revision > 0; })) {
          await client.call(`/mail/${item.id}`, "DELETE", {}).catch(() => {});
        }
      }
      state.conflicts = report.conflicts;
      const names = (paths: string[]) => `${paths.slice(0, 3).map((path) => path.split("/").pop()).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}`;
      const large = report.skipped.filter((path: string) => !folder.offline.has(path)), away = report.skipped.filter((path: string) => folder.offline.has(path));
      const big = (large.length
        ? ` ${large.length === 1 ? "1 file is" : `${large.length} files are`} larger than ${Math.round(maxFileBytes / 1048576)} MB, your plan's maximum per file, and ${large.length === 1 ? "stays" : "stay"} only on this device: ${names(large)}.`
        : "") + (away.length
        ? ` ${away.length === 1 ? "1 file is" : `${away.length} files are`} in iCloud and not on this device right now: ${names(away)}. ${away.length === 1 ? "It syncs" : "They sync"} once iCloud has downloaded ${away.length === 1 ? "it" : "them"}.`
        : "");
      // Files that wait for an answer: the message says so and how to choose.
      const waiting = this.missingWords({ files: report.missing, folderGone: folderMissing }), leaving = this.missingWords({ files: report.removed, removed: true });
      state.message = (report.conflicts
        ? `${report.conflicts} ${report.conflicts === 1 ? "note was" : "notes were"} changed in two places. Both versions are kept: choose one with "Resolve now".`
        : `Synced. ${report.uploaded} up, ${report.downloaded} down, ${report.deleted} removed.`) + (waiting ? ` ${waiting.status}` : "") + (leaving ? ` ${leaving.status}` : "") + big;
      await save();
      this.status = state.message;
      // The label list last (5.5 step 3), only after a complete and clean sync of the own notes: every note here is
      // as in the cloud. A note open in the editor that the sync could not write counts as a conflict.
      // An older server has no list (no `labels` in its status): then the list stays on this device, as without cloud.
      if (Number.isSafeInteger(cloudStatus.labels) && !report.conflicts && !report.missing.length && !report.removed.length && !report.skipped.some((path: string) => path.startsWith("notes/"))) {
        // Labels another device made can come in here too, when this device's write met a newer list.
        if (await this.pushLabelList(client, folder, labels, labelsAsked, active)) redraw = true;
      }
      if (report.conflicts) this.conflictNotice(report.conflicts);
      if (await this.checkListLinks(client, folder, state, active)) redraw = true;
      // The own vault is done; a group that fails says so itself and never stops this.
      if (await this.syncSpaces(client, active, abort.signal, answer)) redraw = true;
      const failed = this.spaces.filter((space) => this.spaceErrors.has(space.id));
      // A group whose notes wait says so too, as stored: also one that did not sync this time.
      const groups = this.missing.filter((list) => list.space !== undefined).map((list) => this.missingWords(list)?.status ?? "");
      if (failed.length || groups.length) this.status = [this.status, ...groups, ...failed.map((space) => `Group "${space.name || "Shared group"}" did not sync: ${this.spaceErrors.get(space.id)}`)].join(" ");
      // Ask JotDrop on a device that follows the shared AI key: once a day, whether it was replaced or removed elsewhere.
      void this.plugin.aiKeys.daily().then((said) => { if (said) new Notice(said, 10000); }, () => {});
    } catch (error) {
      if (this.generation !== generation) return;
      // Refused mid-round because this device went on hold: the own plan, which it may still read, says the rest.
      if (hold.refused(error)) {
        const plan = await client.status().then((answer) => hold.readSyncPlan(answer.plan?.sync), () => hold.REFUSED);
        if (hold.onHold(plan)) {
          state.hold = plan;
          state.holdCheckedAt = Date.now();
          state.message = HOLD_STATUS;
          await save().catch(() => {});
          this.status = HOLD_STATUS;
          return;
        }
      }
      const status = (error as { status?: number }).status;
      state.message = status === 401 ? "This device no longer has access. Your notes were kept. Log in again to sync."
        : error instanceof TypeError ? "The cloud is unreachable. Your changes stay on this device and sync later."
        : error instanceof Error ? error.message : "Cloud sync failed. Your notes were kept.";
      // Signed out: a request that waited is finished or no longer this device's to stop.
      if (status === 401) { state.enabled = false; state.accessLost = true; this.learnRestart(null); }
      await save().catch(() => {});
      this.status = state.message;
      throw error;
    } finally {
      if (this.abort === abort) this.abort = undefined;
      // The notices follow the questions as they are now, also after a sync that failed. A sync that was stopped says
      // nothing more.
      if (this.generation === generation) this.missingNotice();
      this.changed();
      if (redraw) this.plugin.refreshViews();
    }
  }

  /**
   * Step 3 of the label round (5.5): R6 for the own notes, then the changes in `asked` into the cloud's list. Only
   * the changes that are in it leave the queue; what the person did meanwhile stays. Never throws: a label round
   * that fails leaves the copy and the queue for the next sync, and the sync of notes goes on (5.9).
   */
  private async pushLabelList(client: CloudClient, folder: VaultFolder, labels: LabelState, asked: Set<string>, active: () => void): Promise<boolean> {
    const before = listNames(labels).join("\n");
    try {
      const notes = await this.labelsOnNotes(folder, labels);
      active();
      const pushed = await pushLabels(client, { copy: labels.copy, queue: labels.queue.filter((change) => asked.has(change.id)), notes, now: new Date().toISOString() });
      // Kept at once, also when the sync was stopped meanwhile: the server has this list, and a change sent twice
      // could bring back a label deleted elsewhere in between. Saved with the state as it is now (sync may be off).
      const done = new Set(pushed.done);
      if (!done.size && pushed.copy === labels.copy) return false;
      labels.copy = pushed.copy;
      labels.queue = labels.queue.filter((change) => !done.has(change.id));
      await this.saveLabelState();
      await mirrorLabels(this.plugin, listNames(labels));
    } catch { /* The copy and the queue wait for the next sync. */ }
    return listNames(labels).join("\n") !== before;
  }

  /**
   * R6 (5.5): the labels on the own notes in Notes and Archive, without the trash, groups and conflict copies, as the
   * files are on disk. Obsidian's metadata cache can still show a label another device just took off a note the sync
   * wrote; it only picks the notes to read. A name a delete or rename in the queue gives up does not count, also when
   * that change goes up in a later sync. A note is not read when it has nothing to add: the Paper drawer itself is
   * never in the list, and a name the list does not take stays on its note.
   */
  private async labelsOnNotes(folder: VaultFolder, labels: LabelState): Promise<string[]> {
    const given = new Set(labels.queue.filter((change) => change.op !== "add").map((change) => labelKey(change.name)));
    const known = new Set([...listNames(labels).map(labelKey), ...given, labelKey(PAPER_DRAWER)]);
    const { vault, metadataCache } = this.plugin.app;
    const found: string[] = [];
    for (const file of vault.getMarkdownFiles()) {
      const path = folder.cloudPath(file.path);
      if (!path?.startsWith("notes/") || path.startsWith("notes/Trash/") || isSpacePath(path) || isPreserved(file.name)) continue;
      const cached = readLabels(metadataCache.getFileCache(file)?.frontmatter?.jotdrop_labels);
      if (cached.every((name) => known.has(labelKey(name)) || !validLabel(name))) continue;
      const bytes = await folder.get(path).catch(() => null);
      if (bytes) found.push(...labelsInText(new TextDecoder().decode(bytes)));
    }
    return found.filter((name) => !given.has(labelKey(name)));
  }

  /**
   * Live list links, right after a sync of your own notes: what guests ticked or added goes into the note, and the
   * note's own changes go to the link. Only a note that is in the cloud as it is here takes part; one still on its
   * way up waits for the next round. A changed note is uploaded by the sync this asks for.
   */
  private async checkListLinks(client: CloudClient, folder: VaultFolder, state: SyncState, active: () => void): Promise<boolean> {
    let changed = false;
    try {
      this.listLinks = await listListLinks(client, client.credentials.url) as ListLink[];
      for (const link of this.listLinks) {
        active();
        try {
          const path = link.path as string, tracked = link.key && link.path ? state.tracked[path] : undefined;
          if (!tracked || tracked.deleted || tracked.revision < 1 || this.editing.has(folder.local(path))) continue;
          const bytes = await folder.get(path);
          if (!bytes || await hash(bytes) !== tracked.hash) continue;
          const text = decoder.decode(bytes);
          const { title, body } = splitNote(text);
          const result = await syncList(client, link, { note: body, noteRevision: tracked.revision, title, ownerName: "Owner", now: Date.now(), fetcher: cloudFetch });
          if (!result.noteChanged) continue;
          if (await folder.compareAndSet(path, bytes, encoder.encode(text.slice(0, text.length - body.length) + result.text))) changed = true;
        } catch (error) { console.warn("List link check failed:", error); }
      }
    } catch (error) { console.warn("List links could not be read:", error); }
    if (changed) this.request(0);
    return changed;
  }

  /** The live list links on a note in this vault, as the last check saw them. */
  listLinksOf(path: string): ListLink[] {
    try { const cloud = new VaultFolder(this.plugin, this.editing).cloudPath(path); return this.listLinks.filter((link) => link.path === cloud); }
    catch { return []; }
  }

  /** Ends these links: the page says the link has ended, and the note stays as it is. */
  async endListLinks(links: ListLink[]): Promise<void> {
    await this.withClient(async (client) => { for (const link of links) await removeListLink(client, link.id); });
    this.listLinks = this.listLinks.filter((link) => !links.includes(link));
  }

  /** The cloud path and uploaded version of a note that is in the cloud as it is now, or null while a change is still on its way up. */
  async uploadedNote(path: string, text: string): Promise<{ path: string; revision: number } | null> {
    const cloud = new VaultFolder(this.plugin, this.editing).cloudPath(path);
    const tracked = cloud ? this.state?.tracked[cloud] : undefined;
    if (!cloud || !tracked || tracked.deleted || tracked.revision < 1 || await hash(encoder.encode(text)) !== tracked.hash) return null;
    return { path: cloud, revision: tracked.revision };
  }

  private mailWarned = false;

  /**
   * Mail to JotDrop: opens waiting sealed mail with the key derived from the vault key and writes the notes
   * and attachments into this vault, skipping anything that already exists. Returns what was handled, so the
   * sealed items can be deleted once their files are confirmed in the cloud.
   */
  private async convertMail(client: CloudClient, folder: VaultFolder, mail: { publicKey: string | null }, active: () => void): Promise<{ wrote: boolean; items: { id: string; paths: string[] }[] }> {
    const { vaultKey, vaultId } = client.credentials;
    const nothing = { wrote: false, items: [] };
    let pair: { privateKey: CryptoKey; publicKey?: string };
    try { pair = await mailKeyPair(vaultKey); }
    catch { if (!this.mailWarned) { this.mailWarned = true; new Notice("This device cannot open mail for notes yet. Update Obsidian for it."); } return nothing; }
    if (pair.publicKey !== mail.publicKey) {
      if (!this.mailWarned) { this.mailWarned = true; new Notice("The mail key on the server does not match this vault. Turn Mail to JotDrop off and on again."); }
      return nothing;
    }
    const { items } = await client.call<{ items: { id: string; receivedAt: string }[] }>("/mail", "GET");
    const handled: { id: string; paths: string[] }[] = [];
    let wrote = false, saved = 0;
    for (const item of items.slice(0, 25)) {
      active();
      try {
        const detail = await client.call<{ ephemeralKey: string; body: string }>(`/mail/${item.id}`, "GET");
        const key = await openMailKey(pair.privateKey, pair.publicKey, detail.ephemeralKey, item.id);
        const payload = await openMailBody(key, vaultId, item.id, detail.body);
        const note = mailToNote(payload, item.id, item.receivedAt);
        const paths: string[] = [note.path];
        for (const attachment of note.attachments) {
          const path = `attachments/${attachment.name}`;
          paths.push(path);
          if (await folder.get(path)) continue;
          const part = await client.call<{ sealed: string }>(`/mail/${item.id}/parts/${attachment.part}`, "GET");
          if (await folder.compareAndSet(path, null, await openMailPart(key, vaultId, item.id, attachment.part, part.sealed))) wrote = true;
        }
        if (!await folder.get(note.path) && await folder.compareAndSet(note.path, null, new TextEncoder().encode(note.content))) { wrote = true; saved++; }
        handled.push({ id: item.id, paths });
      } catch { /* One unreadable mail stays safe on the server for a later try and never stops the sync. */ }
    }
    if (saved) new Notice(saved === 1 ? "1 email was saved as a note." : `${saved} emails were saved as notes.`);
    return { wrote, items: handled };
  }

  /** The groups this device knows, for the mark on a card and the groups window. */
  spaces: KnownSpace[] = [];
  /** Why a group did not sync last time, for the status and the groups window. Not kept: the next sync finds out again. */
  spaceErrors = new Map<string, string>();
  // Read-only groups this device let go; the server lists them for up to 30 days more.
  private putAside: string[] = [];
  spaceOf(path: string): KnownSpace | undefined {
    const notes = normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, "");
    return this.spaces.find((space) => path.startsWith(`${notes}/Shared/${space.id}/`));
  }
  // The keys of the groups, sealed like the session.
  private async saveSpaces(): Promise<void> { await this.store.put("spaces", await seal(this.spaces)); }

  /** Every group with its own state. A 401 here means this group, not this device; nothing here stops the own vault. */
  private async syncSpaces(client: CloudClient, active: () => void, signal: AbortSignal, answer?: CarriedAnswer): Promise<boolean> {
    let items;
    try { items = await listSpaces(client); } catch { return false; }
    let changed = false;
    const listed = new Set(items.map((item: { id: string }) => item.id));
    for (const item of items) {
      active();
      try {
        const details = await spaceDetails(client, item.id);
        const known = this.spaces.find((space) => space.id === item.id);
        const key = details.key ?? known?.key;
        // Back after losing access: what was thrown away here meanwhile must not read as a deletion for everyone.
        if (known?.gone && !item.frozen) await this.forgetSynced(item.id);
        // Nothing to open yet, or read-only and not on this device. A group someone can still take over does show on a device that never had it.
        if (!key || details.unfinished || (item.frozen && !known && (this.putAside.includes(item.id) || !details.canTakeOver))) continue;
        const next: KnownSpace = { id: item.id, key, name: details.name ?? "", others: details.members.filter((m: { accountId: string }) => m.accountId !== details.me.accountId).map((m: { name: string | null }) => m.name || "Someone"), frozen: item.frozen, gone: false, owner: details.role === "owner" };
        if (!known || JSON.stringify(known) !== JSON.stringify(next)) changed = true;
        this.spaces = [...this.spaces.filter((space) => space.id !== item.id), next];
        await this.saveSpaces();
        if (item.frozen) { if (await this.rescueUnsent(next)) changed = true; }
        else if (await this.syncSpace(client, next, active, signal, answer?.space === next.id ? answer : undefined)) changed = true;
        this.spaceErrors.delete(item.id);
      } catch (error) {
        if ((error as { name?: string }).name === "AbortError") throw error;
        console.warn("JotDrop: shared group not synced", (error as Error).name);
        const known = this.spaces.find((space) => space.id === item.id);
        if ((error as { status?: number }).status === 401) {
          this.spaceErrors.delete(item.id);
          if (known && !known.gone) { known.gone = true; changed = true; await this.saveSpaces(); }
        } else this.spaceErrors.set(item.id, error instanceof Error ? error.message : "Something went wrong.");
      }
    }
    // Not in the list any more: nothing is removed here without asking.
    for (const space of this.spaces) if (!listed.has(space.id) && !space.gone) { space.gone = true; changed = true; }
    if (changed) await this.saveSpaces();
    for (const id of this.spaceErrors.keys()) if (!listed.has(id)) this.spaceErrors.delete(id);
    if (this.putAside.some((id) => !listed.has(id))) { this.putAside = this.putAside.filter((id) => listed.has(id)); await this.store.put("spaces-aside", this.putAside); }
    return changed;
  }

  private async forgetSynced(id: string): Promise<void> {
    const key = `space:${id}`, state = await this.store.get<SpaceState>(key);
    // Nothing is shared any more, so no question about it is open either.
    if (state) await this.store.put(key, { ...state, tracked: {}, seen: {}, missing: undefined, removed: undefined });
    this.noteSpaceMissing(id, undefined);
  }

  /** `answer`: the person's answer for this group's files that are gone from this device, when this sync carries one. */
  private async syncSpace(own: CloudClient, space: KnownSpace, active: () => void, signal: AbortSignal, answer?: CarriedAnswer): Promise<boolean> {
    const client = spaceClient(own, space.id, space.key);
    const folder = new VaultFolder(this.plugin, this.editing, space.id);
    const key = `space:${space.id}`;
    const state: SpaceState = await this.store.get<SpaceState>(key) ?? { tracked: {}, index: { cursor: 0, objects: {}, pending: {} }, seen: {}, rescued: {} };
    const save = () => this.store.put(key, state);
    // The folder itself is gone, whatever took it. That says nothing about the notes: starting over brings them back,
    // while reading it as deletions would remove them for everyone.
    if (Object.keys(state.tracked).length && !await this.plugin.app.vault.adapter.exists(folder.notes)) { state.tracked = {}; state.missing = undefined; state.removed = undefined; await save(); }
    else if (!await this.plugin.app.vault.adapter.exists(folder.assets) && Object.keys(state.tracked).some((path) => path.startsWith("attachments/"))) {
      state.tracked = Object.fromEntries(Object.entries(state.tracked).filter(([path]) => !path.startsWith("attachments/")));
      await save();
    }
    const { vaultKey, vaultId } = client.credentials;
    if (state.upload) {
      const prepared = state.upload;
      const file = await decryptEnvelope<DraftFile>(vaultKey, JSON.parse(prepared.envelope) as Envelope, `jotdrop:object:v1:${vaultId}:${prepared.id}`);
      const path = syncPath(file.path);
      let bytes: Uint8Array | null = typeof file.content === "string" ? base64ToBytes(file.content) : null;
      if (!bytes) { const local = await folder.read(path).catch(() => null); if (local && await sha256Hex(local) === file.hash) bytes = local; }
      try {
        const saved = await client.commitWrite(prepared, { resumable: true, signal, source: bytes ?? undefined });
        const fingerprint = bytes ? await hash(bytes) : fromHex(file.hash);
        if ((state.tracked[path]?.revision ?? 0) < saved.revision) state.tracked[path] = { revision: saved.revision, hash: fingerprint, deleted: false };
      } catch (error) {
        if ((error as { status?: number }).status === 409) { if (bytes) await folder.recover(path, bytes); }
        else if (!(!bytes && error instanceof Error && /file is needed/.test(error.message))) throw error;
      }
      state.upload = undefined;
      await save();
    }
    const remote = {
      list: () => remoteFiles(client, state.index, { checkActive: active, save, skipBad: (path: string) => path.startsWith("notes/attachments/") }),
      write: async (path: string, bytes: Uint8Array, baseRevision: number) => {
        active();
        const prepared = state.upload = await client.prepareWrite(path, bytes, baseRevision);
        await save();
        const saved = await client.commitWrite(prepared, { resumable: true, signal, source: bytes });
        state.upload = undefined;
        const object = { path, revision: saved.revision, deleted: false, hash: await hash(bytes) };
        state.index.objects[prepared.id] = object;
        return object;
      },
      delete: async (path: string, baseRevision: number) => {
        active();
        const id = await objectId(vaultKey, path);
        const saved = await client.remove(id, baseRevision);
        const object = { path, revision: saved.revision, deleted: true, hash: state.index.objects[id]?.hash ?? "" };
        state.index.objects[id] = object;
        return object;
      },
      base: async (path: string, revision: number) => {
        active();
        const id = await objectId(vaultKey, path);
        try { const { manifest } = await client.readManifest(id, revision); return await client.readPieces(id, manifest); }
        catch (error) {
          const { status, name } = error as { status?: number; name?: string };
          // An old version that does not open is no base to merge from.
          if (status !== undefined ? status >= 400 && status < 500 : !(error instanceof TypeError) && name !== "AbortError" && name !== "TimeoutError") return null;
          throw error;
        }
      },
    };
    const maxFileBytes: number = (await client.status()).pieces?.maxFileBytes ?? MAX_FILE_BYTES;
    // Many notes of the group gone from this device: they stay in the group and wait, like the own notes. A folder that
    // is gone starts over above, so here only the open question goes to the sync.
    // And the other way: many notes deleted in the group stay on this device and wait.
    const asked = state.missing ?? [], askedRemoved = state.removed ?? [];
    const carried = sides(remote, folder, answer?.removed ? askedRemoved : asked, answer);
    const report = await syncFolder(carried.remote, carried.local, state.tracked, (next: Record<string, Base>) => this.store.put(key, { ...state, tracked: next }),
      { checkActive: active, seen: state.seen, maxFileBytes, asked, askedRemoved, answers: carried.answers });
    if (answer) answer.waiting = answer.removed ? report.removed : report.missing;
    state.missing = report.missing.length ? report.missing : undefined;
    state.removed = report.removed.length ? report.removed : undefined;
    await save();
    this.noteSpaceMissing(space.id, state);
    return report.downloaded > 0 || report.deleted > 0;
  }

  /**
   * A read-only group takes nothing more. What differs from the last synced state is copied to the own notes as an
   * ordinary note, once per version; nothing in the group's folder is moved, so a group that comes back loses nothing.
   */
  private async rescueUnsent(space: KnownSpace): Promise<boolean> {
    const folder = new VaultFolder(this.plugin, this.editing, space.id), own = new VaultFolder(this.plugin, this.editing);
    const key = `space:${space.id}`;
    const state = await this.store.get<SpaceState>(key);
    if (!state) return false;
    let rescued = false;
    const mine = await own.list();
    for (const path of (await folder.list()).keys()) {
      const bytes = await folder.read(path), fingerprint = await hash(bytes);
      const base = state.tracked[path];
      if ((base && !base.deleted && base.hash === fingerprint) || state.rescued?.[path] === fingerprint) continue;
      const name = path.split("/").pop() as string;
      const wanted = path.startsWith("notes/") ? `notes/Not sent - ${name}` : `attachments/${name}`;
      let free = wanted;
      for (let copy = 2; mine.has(free); copy++) free = copyName(wanted, ` ${copy}`);
      if (!await own.compareAndSet(free, null, bytes)) throw new Error("Could not save an unsent change. It is still in the shared folder.");
      (state.rescued ??= {})[path] = fingerprint;
      await this.store.put(key, state);
      rescued = true;
    }
    if (rescued) new Notice("Changes that could not be sent to a shared group are now in your own notes, named \"Not sent\".");
    return rescued;
  }

  private async withClient<T>(action: (client: CloudClient) => Promise<T>): Promise<T> {
    await this.ready;
    if (!this.client) throw new Error("Log in to JotDrop Cloud first.");
    return this.exclusive(() => action(this.client!));
  }
  details(id: string) { return this.withClient((client) => spaceDetails(client, id)); }
  invite(id: string, name: string) { return this.withClient(async (client) => (await makeInvite(client, this.spaces.find((space) => space.id === id) as KnownSpace, name, client.credentials.url)).link); }
  withdraw(id: string, inviteId: string) { return this.withClient((client) => withdrawInvite(client, id, inviteId)); }
  takeOver(id: string) { return this.withClient((client) => takeOverSpace(client, id)); }

  /** Takes effect on the next sync, which brings the group's notes. Joining sends none of your own notes. */
  async join(link: string, name: string): Promise<string> {
    if (!this.enabled) throw new Error("Turn on cloud sync first.");
    await this.withClient((client) => acceptInvite(client, readInvite(link), name));
    await this.syncNow();
    return "You joined this group.";
  }

  /** Into the group's folder, destination first. What is per person stays behind, and a reminder too: it would go off for everyone. */
  async share(file: TFile, spaceId: string | null, groupName: string, me: string): Promise<void> {
    if (!this.enabled) throw new Error("Turn on cloud sync first.");
    const app = this.plugin.app;
    const target = await this.withClient(async (client) => {
      if (spaceId) { await setMemberName(client, this.spaces.find((space) => space.id === spaceId) as KnownSpace, me); return spaceId; }
      const made = await createSpace(client, groupName, { memberName: me });
      this.spaces = [...this.spaces, { id: made.id, key: made.key, name: groupName, others: [], frozen: false, gone: false, owner: true }];
      await this.saveSpaces();
      return made.id;
    });
    const space = this.spaces.find((item) => item.id === target) as KnownSpace;
    const files = await this.withClient(async (client) => (await spaceClient(client, space.id, space.key).status()).plan?.name);
    const folder = new VaultFolder(this.plugin, this.editing, target);
    const existing = await folder.list();
    if (files !== "plus" && [...existing.keys()].some((path) => path.startsWith("notes/"))) throw new Error("The free plan shares one note. JotDrop Plus shares more.");
    await folder.guard();
    const adapter = app.vault.adapter;
    if (!await adapter.exists(`${folder.notes.split("/Shared/")[0]}/Shared`)) await adapter.mkdir(`${folder.notes.split("/Shared/")[0]}/Shared`);
    if (!await adapter.exists(folder.notes)) await adapter.mkdir(folder.notes);
    if (!await adapter.exists(folder.assets)) await adapter.mkdir(folder.assets);
    const text = await app.vault.read(file);
    for (const match of text.matchAll(/!\[\[([^\]|#]+)|!\[[^\]]*\]\(([^)#]+)\)/g)) {
      const link = decodeURI((match[1] ?? match[2]).trim());
      const source = app.metadataCache.getFirstLinkpathDest(link, file.path);
      if (!source || source.extension === "md") continue;
      const copy = `${folder.assets}/${source.name}`;
      if (!await adapter.exists(copy)) await adapter.writeBinary(copy, await app.vault.readBinary(source));
    }
    let target_path = `${folder.notes}/${file.name}`;
    for (let copy = 2; await adapter.exists(target_path); copy++) target_path = `${folder.notes}/${file.basename} ${copy}.md`;
    const created = await app.vault.create(target_path, text);
    let left: string[] = [];
    await app.fileManager.processFrontMatter(created, (fm: Record<string, unknown>) => {
      left = readLabels(fm.jotdrop_labels);
      for (const field of ["pinned", "jotdrop_labels", "order", "reminder", "reminder_repeat", "reminder_until", "reminder_limit", "reminder_done"]) delete fm[field];
    });
    await app.fileManager.trashFile(file);
    // Its labels stay in your own list (R2).
    await this.plugin.labels.keep(left);
    this.request(0);
  }

  /** A note out of its group, into the own notes. A read-only group keeps its copy. */
  async moveToMine(file: TFile): Promise<void> {
    const space = this.spaceOf(file.path);
    if (!space) return;
    const app = this.plugin.app, notes = normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, "");
    let target = `${notes}/${file.name}`;
    for (let copy = 2; await app.vault.adapter.exists(target); copy++) target = `${notes}/${file.basename} ${copy}.md`;
    const text = await app.vault.read(file);
    const group = new VaultFolder(this.plugin, this.editing, space.id), own = new VaultFolder(this.plugin, this.editing);
    for (const match of text.matchAll(/!\[\[([^\]|#]+)|!\[[^\]]*\]\(([^)#]+)\)/g)) {
      const source = app.metadataCache.getFirstLinkpathDest(decodeURI((match[1] ?? match[2]).trim()), file.path);
      if (!source || !source.path.startsWith(`${group.assets}/`)) continue;
      if (!await app.vault.adapter.exists(own.assets)) await app.vault.adapter.mkdir(own.assets);
      const copy = `${own.assets}/${source.name}`;
      if (!await app.vault.adapter.exists(copy)) await app.vault.adapter.writeBinary(copy, await app.vault.readBinary(source));
    }
    await app.vault.create(target, text);
    if (!space.frozen && !space.gone) await app.fileManager.trashFile(file);
    this.request(0);
  }

  /** Keep the notes of a group as own notes, or remove its folder. Asked first, in the window. */
  async release(space: KnownSpace, keep: boolean): Promise<void> {
    await this.exclusive(async () => {
      const app = this.plugin.app, folder = new VaultFolder(this.plugin, this.editing, space.id), adapter = app.vault.adapter;
      if (keep) {
        const own = new VaultFolder(this.plugin, this.editing), mine = await own.list();
        for (const path of (await folder.list()).keys()) {
          let free = path;
          for (let copy = 2; mine.has(free); copy++) free = copyName(path, ` ${copy}`);
          await own.compareAndSet(free, null, await folder.read(path));
        }
      }
      // Through the trash: what no sync had sent yet can still come back.
      if (await adapter.exists(folder.notes)) await adapter.trashLocal(folder.notes);
      this.spaces = this.spaces.filter((item) => item.id !== space.id);
      await this.saveSpaces();
      await this.store.put(`space:${space.id}`, undefined);
      this.putAside = [...this.putAside.filter((id) => id !== space.id), space.id];
      await this.store.put("spaces-aside", this.putAside);
    });
    this.plugin.refreshViews();
    this.changed();
  }

  async leave(space: KnownSpace): Promise<void> {
    await this.withClient((client) => leaveSpace(client, space.id));
    space.gone = true;
    await this.saveSpaces();
    this.changed();
  }
  async report(spaceId: string, input: { reason: string; about?: string; details?: string }): Promise<void> {
    await this.withClient((client) => reportSpace(client, spaceId, input));
  }
  /** The mark first; removing takes a new key, which only a device can make. */
  async block(space: KnownSpace, accountId: string, owner: boolean): Promise<string> {
    await this.withClient((client) => blockMember(client, space.id, accountId));
    if (owner) return this.removePerson(space, accountId);
    await this.leave(space);
    return "You left this group and blocked this person.";
  }
  async deleteGroup(space: KnownSpace): Promise<void> {
    await this.rescueUnsent(space);
    await this.withClient((client) => deleteSpace(client, space.id));
    await this.release(space, false);
  }

  /** Removing a person. The mark goes first, under your own key, so a crash shows "Finish removing" on any device. */
  async removePerson(space: KnownSpace, accountId: string): Promise<string> {
    const details = await this.details(space.id);
    await this.withClient(async (client) => { await saveSpacePrefs(client, space.id, { ...details.prefs, finishRemoval: true }); await removeMember(client, space.id, accountId); });
    return this.finishRemoval(space);
  }
  async finishRemoval(space: KnownSpace): Promise<string> {
    // What this device did not send yet goes first.
    await this.syncNow().catch(() => {});
    const details = await this.details(space.id);
    if (details.members.length <= 1) {
      // In this order, because a failure in between then leaves a group without access whose notes are still here, to keep.
      await this.withClient((client) => deleteSpace(client, space.id));
      await this.release(space, true);
      this.request(0);
      return "The person is removed. The notes are back in your own notes.";
    }
    const me = details.members.find((m: { accountId: string }) => m.accountId === details.me.accountId)?.name ?? "Someone";
    const others = details.members.filter((m: { accountId: string }) => m.accountId !== details.me.accountId).map((m: { name: string | null }) => m.name || "Someone").join(", ");
    await this.withClient((client) => replaceSpace(client, { ...details, key: details.key ?? space.key }, { memberName: me }));
    // Right before the folder goes: what was changed since the sync gets a copy in the own notes.
    await this.exclusive(() => this.rescueUnsent(space));
    await this.release(space, false);
    await this.syncNow();
    return `The person is removed. Send the others a new link: ${others}.`;
  }

  /** An upload that survives a restart: the next sync finishes it, or keeps it as a copy when the cloud moved on. */
  private async upload(client: CloudClient, state: SyncState, path: string, bytes: Uint8Array, baseRevision: number, signal?: AbortSignal) {
    const prepared = state.upload = await client.prepareWrite(path, bytes, baseRevision);
    await this.store.put("state", state);
    const saved = await client.commitWrite(prepared, { resumable: true, signal, source: bytes });
    state.upload = undefined;
    const object = { path, revision: saved.revision, deleted: false, hash: await hash(bytes) };
    state.index.objects[prepared.id] = object;
    return object;
  }

  /** Runs `action` on its own, never during a sync; a sync asked for meanwhile runs afterwards. */
  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    await this.ready;
    while (this.running) await this.running.catch(() => {});
    const result = action();
    this.running = result.then(() => {}, () => {}).finally(() => { this.running = undefined; });
    return result;
  }

  private syncing(): { client: CloudClient; state: SyncState; folder: VaultFolder } {
    if (!this.client) throw new Error("Log in to JotDrop Cloud first.");
    if (!this.state?.enabled) throw new Error("Turn on cloud sync first.");
    const folder = new VaultFolder(this.plugin, this.editing);
    if (folder.binding !== this.state.binding) throw new Error("The notes or attachments folder changed. Turn cloud sync off and on again for the new folder.");
    return { client: this.client, state: this.state, folder };
  }

  /**
   * The files of each group that wait for an answer, as its last sync left them (kept in the group's own state): the
   * ones gone from this device, and the ones deleted in the group that are still here.
   */
  private readonly spaceMissing = new Map<string, MissingFile[]>();
  private readonly spaceRemoved = new Map<string, MissingFile[]>();
  private noteSpaceMissing(id: string, state: { missing?: MissingFile[]; removed?: MissingFile[] } | undefined): void {
    if (state?.missing?.length) this.spaceMissing.set(id, state.missing); else this.spaceMissing.delete(id);
    if (state?.removed?.length) this.spaceRemoved.set(id, state.removed); else this.spaceRemoved.delete(id);
  }
  /** The notices about the open questions, by what they say: a sync that changes nothing does not say them again. */
  private readonly missingShown = new Map<string, Notice>();
  /** The plugin unloaded (`lock`): whatever still runs here, this controller shows no notice any more. */
  private unloaded = false;

  /**
   * The files gone from this device that the last sync left in the cloud: the own notes first, then each shared group
   * that is on this device. Only while this device syncs, because an answer runs as a sync. Each can have a second
   * question, the other way (`removed`): files deleted in the cloud that the last sync left on this device.
   */
  get missing(): MissingList[] {
    if (!this.client || !this.state?.enabled) return [];
    const own: MissingList[] = [...(this.state.missing?.length ? [{ files: this.state.missing, folderGone: !!this.state.missingFolder }] : []),
      ...(this.state.removed?.length ? [{ files: this.state.removed, removed: true }] : [])];
    return [...own, ...this.spaces.filter((space) => !space.gone && !space.frozen).flatMap((space): MissingList[] => [
      ...(this.spaceMissing.has(space.id) ? [{ files: this.spaceMissing.get(space.id) as MissingFile[], space: space.id, group: space.name }] : []),
      ...(this.spaceRemoved.has(space.id) ? [{ files: this.spaceRemoved.get(space.id) as MissingFile[], space: space.id, group: space.name, removed: true }] : [])])];
  }

  /** What to say about files that wait, with the folders as they are named in this vault. */
  missingWords(list: MissingList): MissingWords | null {
    return missing.words(list, normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, ""), this.plugin.resolveAssetsFolder().replace(/\/+$/, ""));
  }

  /**
   * Right after a sync that left files waiting: the way to answer stays on screen until dismissed, one notice for each
   * open question. A question is said once, and again only when its words change, not for each file that joins it.
   * Its notice goes away when the question is answered or says something else, and when syncing stops here.
   */
  private missingNotice(): void {
    if (this.unloaded) return;
    const open = new Map(this.missing.map((list) => { const said = this.missingWords(list); return [said ? `${said.title}. ${said.card}` : "", list] as const; }));
    for (const [text, notice] of this.missingShown) if (!open.has(text)) { notice.hide(); this.missingShown.delete(text); }
    for (const [text, list] of open) {
      if (this.missingShown.has(text)) continue;
      const notice = new Notice(text, 0);
      this.missingShown.set(text, notice);
      // Obsidian's notice element; the test stub has none.
      notice.messageEl?.createEl("button", { cls: "mod-cta", text: "Review" }).addEventListener("click", () => {
        notice.hide();
        new MissingReviewModal(this.plugin.app, this, list).open();
      });
    }
  }

  /**
   * The person's answer for files a sync left in the cloud: put them back on this device, or delete them in the cloud
   * too. It is for the files `shown` to the person, and of those only for the ones the last sync still asked about.
   * The answer runs as a sync, so everything a sync guards holds here too. Gives what to tell the person.
   * The same for files deleted in the cloud that a sync left on this device (`shown.removed`): put them back in the
   * cloud, or remove them here too.
   */
  async answerMissing(shown: MissingList, restore: boolean): Promise<string> {
    await this.ready;
    this.syncing();
    const answer: CarriedAnswer = { space: shown.space, shown: shown.files, restore, removed: !!shown.removed };
    // The sync of that folder says what became of the answer (`waiting`). When something after it stops the sync, the
    // answer was applied all the same: the person hears what it did, and the status says what went wrong.
    try { await this.exclusive(() => this.run(true, answer)); } catch (error) { if (!answer.waiting) throw error; }
    // On hold nothing ran; a group that did not sync says why.
    if (!answer.waiting) throw new Error(this.onHold ? HOLD_STATUS : (shown.space && this.spaceErrors.get(shown.space)) || "This did not finish. Sync again to see what is left to do.");
    // Of what the person saw, a file still waits when the question still names it: also with another deletion, for a
    // file that came back in the cloud and was deleted there again.
    const applied = answer.applied ?? new Set<string>(), waiting = new Set(answer.waiting.map((file) => file.path));
    return missing.done(shown.files.filter((file) => applied.has(file.path)), restore, shown.space !== undefined, shown.files.filter((file) => waiting.has(file.path)).length, !!shown.removed);
  }

  /** Right after a sync that kept two versions: the way to choose stays on screen until dismissed. */
  private conflictNotice(count: number): void {
    const notice = new Notice(`${count === 1 ? "1 note was" : `${count} notes were`} changed in two places. Both versions are kept.`, 0);
    // Obsidian's notice element; the test stub has none.
    notice.messageEl?.createEl("button", { cls: "mod-cta", text: "Resolve now" }).addEventListener("click", () => {
      notice.hide();
      new ConflictReviewModal(this.plugin.app, this).open();
    });
  }

  /** The notes changed in two places: each original with its ".cloud-conflict" copies, as vault paths. */
  async conflicts(): Promise<Array<{ path: string; local: string; copies: string[] }>> {
    await this.ready;
    const { folder } = this.syncing();
    // Comparing looks in the own cloud; choosing a side for a group's note there would remove it for everyone.
    return [...(await folder.conflicts())].filter(([path]) => !isSpacePath(path)).sort(([a], [b]) => a.localeCompare(b)).map(([path, copies]) => ({ path, local: folder.local(path), copies }));
  }

  /** This vault's version and the newest cloud version of a file; null when it is not there or in the cloud trash. */
  async compare(path: string): Promise<{ local: Uint8Array | null; cloud: Uint8Array | null }> {
    await this.ready;
    const { client, folder } = this.syncing();
    const cloud = await this.newest(client, path);
    return { local: await folder.get(path), cloud: cloud.deleted ? null : cloud.bytes };
  }

  private async newest(client: CloudClient, path: string): Promise<{ id: string; revision: number; deleted: boolean; bytes: Uint8Array | null }> {
    const id = await objectId(client.credentials.vaultKey, path);
    try {
      const entry = await client.read(id);
      return { id, revision: entry.revision, deleted: Boolean(entry.deleted), bytes: entry.file.bytes };
    } catch (error) {
      // Cleared from a full free cloud after 30 days in the trash: the name starts over.
      if ((error as { status?: number }).status === 404) return { id, revision: 0, deleted: true, bytes: null };
      throw error;
    }
  }

  /**
   * Settle a conflict like Android: keep this vault's version (it becomes the newest cloud version) or use the
   * cloud version (this vault's version goes to the trash). Then the ".cloud-conflict" copies go to the trash.
   */
  async resolve(path: string, keepLocal: boolean): Promise<void> {
    await this.exclusive(async () => {
      const { client, state, folder } = this.syncing();
      if (state.upload) throw new Error("A change is still waiting to upload. Sync first, then choose again.");
      const local = await folder.get(path);
      const cloud = await this.newest(client, path);
      if (keepLocal) {
        if (!local) { if (!cloud.deleted) await client.remove(cloud.id, cloud.revision); }
        else if (cloud.deleted || !cloud.bytes || !sameBytes(local, cloud.bytes)) await this.upload(client, state, path, local, cloud.revision);
      } else {
        const replacement = cloud.deleted ? null : cloud.bytes;
        if (!(local && replacement && sameBytes(local, replacement))) {
          const busy = "The note changed or is open in the editor. Close it and choose again.";
          if (local && !await folder.compareAndSet(path, local, null)) throw new Error(busy);
          if (replacement && !await folder.compareAndSet(path, null, replacement)) throw new Error(busy);
        }
      }
      await folder.trashConflicts(path);
      await this.store.put("state", state);
    });
    this.plugin.refreshViews();
    this.request(0);
  }

  /** The saved versions of a note in this vault, newest first, like "History" on the website and Android. */
  async history(vaultPath: string): Promise<{ path: string; id: string; versions: CloudVersion[] }> {
    await this.ready;
    const { client, folder } = this.syncing();
    const path = folder.cloudPath(vaultPath);
    if (!path) throw new Error("Only notes and attachments in the JotDrop folders have a cloud history.");
    const id = await objectId(client.credentials.vaultKey, path);
    try { return { path, id, versions: (await client.history(id) as { versions: CloudVersion[] }).versions }; }
    catch (error) {
      if ((error as { status?: number }).status === 404) throw new Error("This note is not in the cloud yet. Sync first.");
      throw error;
    }
  }

  async readVersion(id: string, revision: number): Promise<Uint8Array> {
    await this.ready;
    const { client } = this.syncing();
    return (await client.read(id, revision)).file.bytes;
  }

  /** An older version becomes the newest one; history keeps every version, so this can be undone. */
  async restoreVersion(path: string, revision: number): Promise<void> {
    // Send this vault's changes first, so they become a version too.
    await this.syncNow();
    await this.exclusive(async () => {
      const { client } = this.syncing();
      const current = await this.newest(client, path);
      await client.restore(current.id, revision, current.revision);
    });
    await this.syncNow();
  }

  /** The moments of the time machine, oldest first; the last one is now. */
  async timeline(): Promise<string[]> {
    await this.ready;
    if (!this.client) throw new Error("Log in to JotDrop Cloud first.");
    return (await cloudTimeline(this.client)).steps;
  }

  /** The cloud as it was at `at`, read-only. Files the free plan cannot open are counted, not shown. */
  async moment(at: string, isCurrent: () => boolean = () => true): Promise<CloudMoment> {
    await this.ready;
    const client = this.client;
    if (!client) throw new Error("Log in to JotDrop Cloud first.");
    const { current } = await cloudTimeline(client);
    const { objects: then } = await client.snapshot(at);
    const missing = unavailable(current, then) as MomentFile[];
    const now = new Map(current.map((file: { id: string; revision: number }) => [file.id, file.revision]));
    const open = then.filter((file) => !file.deleted && !missing.includes(file));
    const files: CloudMoment["files"] = [];
    // A few at a time: the server serves a limited number of requests at once.
    for (let start = 0; start < open.length; start += 8) {
      if (!isCurrent()) throw new Error("A newer moment was chosen.");
      // The newest version is always open; older ones by revision.
      const read = await Promise.all(open.slice(start, start + 8).map((file) => now.get(file.id) === file.revision ? client.read(file.id) : client.read(file.id, file.revision!)));
      for (const entry of read) files.push({ path: entry.file.path, bytes: entry.file.bytes });
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { at, then, files, trashed: then.filter((file) => file.deleted).length, locked: missing.filter((file) => !file.cleared).length, cleared: missing.filter((file) => file.cleared).length };
  }

  /** Back to a moment: files from then come back as new versions, files made later move to the trash. */
  async restoreMoment(moment: CloudMoment): Promise<number> {
    await this.ready;
    const client = this.client;
    if (!client) throw new Error("Log in to JotDrop Cloud first.");
    // Send this vault's changes first, then compare against the newest cloud versions.
    if (this.enabled) await this.syncNow();
    let done = 0;
    try {
      await this.exclusive(async () => {
        for (const step of restorePlan((await cloudTimeline(client)).current, moment.then)) {
          if (step.delete) await client.remove(step.id, step.baseRevision);
          else await client.restore(step.id, step.revision, step.baseRevision);
          done++;
        }
      });
    } catch (error) {
      if (!done) throw error;
      throw new Error(`${done} file(s) were restored, then this stopped: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.request(0);
    }
    return done;
  }

  private async stop(): Promise<void> {
    window.clearTimeout(this.timer);
    this.generation++;
    this.abort?.abort();
    this.dropMissingNotices();
    await this.running?.catch(() => {});
  }

  /** Syncing stops here (sync off, logged out, the plugin unloads): nothing is looked at any more, so the notices go. */
  private dropMissingNotices(): void {
    for (const notice of this.missingShown.values()) notice.hide();
    this.missingShown.clear();
  }

  /** Forget this device's keys; the notes stay in the vault and in the cloud. */
  async logOut(): Promise<void> {
    await this.ready;
    // On hold an upload cannot finish; the change itself stays in the vault, so logging out loses nothing.
    if (this.state?.upload && !this.onHold) throw new Error("A change is still waiting to upload. Sync first, then log out.");
    const client = await this.forget("Logged out. Your notes stay in this vault and in the cloud.");
    // Give the device slot back, like the website; the server keeps the last active device.
    if (client) void client.revokeDevice(client.credentials.deviceId).catch(() => {});
  }

  /** After "Delete account": the cloud is gone, so a waiting upload is dropped too. The notes stay in this vault. */
  async forgetDeletedCloud(): Promise<void> {
    await this.ready;
    await this.forget("Your account and cloud were deleted. Your notes stay in this vault.");
  }

  private async forget(status: string): Promise<CloudClient | undefined> {
    await this.stop();
    const client = this.client;
    this.client = undefined;
    this.email = "";
    this.state = undefined;
    await this.store.delete("session");
    await this.store.delete("spaces");
    this.spaces = [];
    await this.store.delete("spaces-aside");
    this.putAside = [];
    await this.store.delete("state");
    this.status = status;
    this.learnRestart(null);
    this.changed();
    return client;
  }

  /** Plugin unload: stop syncing, keep the session for next time. */
  lock(): void {
    window.clearTimeout(this.timer);
    this.generation++;
    this.abort?.abort();
    this.unloaded = true;
    this.dropMissingNotices();
    this.showRestartNotice();
  }

  showSignIn(signup = false, signIn?: ProviderSignIn): void {
    if (signIn && this.signInWindow) this.signInWindow.provider(signIn);
    else new CloudSignInModal(this.plugin, this, signup, signIn).open();
  }

  /** `onDone` runs when the question closes either way, so the settings toggle shows the real state. */
  confirmEnable(onDone: () => void): void {
    const fail = (error: unknown) => { new Notice(error instanceof Error ? error.message : String(error), 10000); onDone(); };
    void this.checkFolders().then(async (found) => {
      // Notes of another cloud: that question comes first, and its "Upload my notes" turns sync on.
      const other = await this.otherCloud();
      const modal = other ? new OtherCloudModal(this.plugin.app, other, found,
        () => { void this.setEnabled(true, true).catch(fail); },
        () => { void this.logOut().then(() => new Notice("Logged out. Nothing from this vault was uploaded."), fail); })
        : new ConfirmModal(this.plugin.app, {
          title: "Turn on cloud sync for this vault?",
          message: `${found}. Notes and attachments sync with your JotDrop Cloud, end-to-end encrypted. Changes from your other devices can update and remove notes here; removed notes go to the trash. Do not use Syncthing or Obsidian Sync on these folders at the same time.`,
          confirmLabel: "Turn on cloud sync",
        }, () => { void this.setEnabled(true).catch(fail); });
      const close = modal.onClose.bind(modal);
      modal.onClose = () => { close(); onDone(); };
      modal.open();
    }).catch(fail);
  }
}

/**
 * Before the notes of this vault go up to a cloud they did not sync with before. After "start an empty cloud" an
 * account has a new cloud, and that can be someone else's doing: the notes here go up only when the person says so.
 * "Stop" logs out; nothing was sent.
 */
class OtherCloudModal extends Modal {
  constructor(app: App, private other: OtherCloud, private found: string, private upload: () => void, private stop: () => void) { super(app); }
  onOpen(): void {
    const day = this.other.restartedAt && Number.isFinite(Date.parse(this.other.restartedAt)) ? new Date(this.other.restartedAt).toLocaleDateString([], { dateStyle: "long" }) : "";
    this.titleEl.setText(day ? "This cloud was started over" : "This is another cloud");
    this.contentEl.createEl("p", { text: day
      ? `This account's cloud was started over on ${day}. The notes in this vault are not in it yet (${this.found}). Did you start over yourself?`
      : `This vault synced with another JotDrop cloud before. Its notes are not in the cloud you are signed in to now (${this.found}). Did you choose that yourself, for example with another account?` });
    this.contentEl.createEl("p", { text: `If you did not, someone else ${day ? "controls" : "may control"} this account. Do not upload: choose "Stop", then "Forgot password?" and "Start over with an empty cloud" to take it back.` });
    const footer = this.contentEl.createDiv({ cls: "jotdrop-confirm-footer" });
    footer.createEl("button", { text: "Stop" }).addEventListener("click", () => { this.close(); this.stop(); });
    footer.createEl("button", { text: "Upload my notes" }).addEventListener("click", () => { this.close(); this.upload(); });
  }
  onClose(): void { this.contentEl.empty(); }
}

/** Which device went on hold when this one signed in in its place (sync pause rule 11): one message that waits for OK, like Android's dialog. */
class HoldSignInModal extends Modal {
  constructor(app: App, readonly text: string) { super(app); }
  onOpen(): void {
    this.titleEl.setText("Signed in");
    this.contentEl.createEl("p", { text: this.text });
    this.contentEl.createDiv({ cls: "jotdrop-confirm-footer" }).createEl("button", { cls: "mod-cta", text: "OK" }).addEventListener("click", () => this.close());
  }
  onClose(): void { this.contentEl.empty(); }
}

/** After the email and password: a new account waits for its email code, a login for its email or app code. */
type Pending = (SignupPending | LoginPending) & { secondFactor?: string };
/** What the person chose on the wall: the device to sign out, or JotDrop Plus. Never both. */
type WallChoice = { replaceDeviceId?: string; checkout?: Checkout };
/** A sign-in step that a full account can refuse. The server keeps its code or ticket, so the same step goes again with the choice. */
type SignInStep = {
  /** Signs in, or gives the address of the payment page when the choice is to buy. */
  connect: (choice: WallChoice) => Promise<string | undefined>;
  /** Only with a code from an authenticator app, which runs out while the wall shows: whether it probably did, and asking for a new one. */
  isOld?: () => boolean;
  renew?: (choice: WallChoice) => void;
  /** The payment page that was opened here: from then on this step sells nothing again. */
  page?: string;
};
// Half a minute after a code was typed the authenticator app shows another one, and until then the server still takes it.
const CODE_FRESH_MS = 30_000;
const SIGN_IN_EXPIRED = "The sign-in has expired. Start again.";

/** Log in or create an account, with the email code, the free device limit, the recovery code and "forgot password". */
/** The groups on this device, the people in them, and using an invitation link. */
export class SharedGroupsModal extends Modal {
  private open_?: string;
  constructor(app: App, private cloud: CloudController, private note?: TFile) { super(app); }
  onOpen(): void { void this.draw(); }
  onClose(): void { this.contentEl.empty(); }

  private act(action: () => Promise<unknown>, done?: (result: unknown) => void): void {
    action().then((result) => { if (typeof result === "string") new Notice(result); done?.(result); void this.draw(); }, (error) => new Notice((error as Error).message));
  }

  private async myName(): Promise<string> {
    for (const space of this.cloud.spaces.filter((item) => !item.gone)) {
      const details = await this.cloud.details(space.id).catch(() => null);
      const name = details?.members.find((m: { accountId: string }) => m.accountId === details.me.accountId)?.name;
      if (name) return name;
    }
    return "";
  }

  private async draw(): Promise<void> {
    const el = this.contentEl;
    el.empty();
    if (this.note) { await this.drawShare(el, this.note); return; }
    this.titleEl.setText("Shared groups");
    el.createEl("p", { text: "Share a note from the menu on its card. Everyone in a group can read and change its notes. JotDrop's server cannot read them." });
    for (const space of this.cloud.spaces) {
      const state = space.gone ? "No access any more" : space.frozen ? "Read-only" : space.others.length ? `Shared with ${space.others.join(", ")}` : "Only you so far";
      const problem = this.cloud.spaceErrors.get(space.id);
      new Setting(el).setName(space.name || "Shared group").setDesc(problem ? `${state}. Did not sync: ${problem}` : state).addButton((button) => button.setButtonText(this.open_ === space.id ? "Close" : "Open").onClick(() => { this.open_ = this.open_ === space.id ? undefined : space.id; void this.draw(); }));
      if (this.open_ === space.id) await this.drawGroup(el, space);
    }
    let link = "", name = await this.myName();
    el.createEl("h4", { text: "Use an invitation link" });
    // Obsidian plugins can run code from a note, so what others write is worth a thought before joining.
    el.createEl("p", { text: "Accept only a link from someone you know. These people write in your vault: plugins such as Dataview JS or Templater can run code from a note. The owner can see your email address; the others see the name below." });
    new Setting(el).setName("Invitation link").addText((input) => input.onChange((value) => { link = value; }));
    new Setting(el).setName("Your name for the others").addText((input) => input.setValue(name).onChange((value) => { name = value; }));
    this.termsNotice(el, "joining");
    new Setting(el).addButton((button) => button.setButtonText("Join").setCta().onClick(() => this.act(() => this.cloud.join(link, name))));
  }

  private async drawGroup(el: HTMLElement, space: KnownSpace): Promise<void> {
    if (space.gone || space.frozen) {
      el.createEl("p", { text: space.gone ? "You can no longer reach this group. This device still has a copy of its notes." : "Ask the owner for a new link. This group goes away after 30 days. What you changed and could not send is in your own notes, named \"Not sent\"." });
      new Setting(el).setClass("jotdrop-button-row").addButton((button) => button.setButtonText("Keep a copy in my notes").onClick(() => this.act(() => this.cloud.release(space, true))))
        .addButton((button) => button.setButtonText("Remove from this device").setWarning().onClick(() => this.confirmThen(`The notes of "${space.name}" are removed from this device.`, () => this.cloud.release(space, false))));
      if (space.gone) return;
    }
    const details = await this.cloud.details(space.id).catch(() => null);
    if (!details) return;
    if (details.canTakeOver) new Setting(el).addButton((button) => button.setButtonText("Take over this group").setCta().onClick(() => this.act(() => this.cloud.takeOver(space.id).then(() => this.cloud.syncNow()))));
    if (details.prefs.finishRemoval && !details.frozen && !details.replacedBy) new Setting(el).addButton((button) => button.setButtonText("Finish removing the person").setCta().onClick(() => this.act(() => this.cloud.finishRemoval(space))));
    const owner = details.role === "owner";
    const mine = details.members.find((m: { accountId: string }) => m.accountId === details.me.accountId)?.name ?? "Someone";
    for (const member of details.members) {
      const me = member.accountId === details.me.accountId;
      const row = new Setting(el).setName([member.name || "Someone", me ? "(you)" : "", member.role === "owner" ? "(owner)" : ""].filter(Boolean).join(" ")).setDesc(member.email ?? "");
      if (!me) row.addButton((button) => button.setButtonText("Report").onClick(() => new ReportModal(this.app, this.cloud, space.id, member.name || "this person", member.accountId).open()));
      if (!me && !details.frozen && !details.replacedBy) row.addButton((button) => button.setButtonText("Block").setWarning().onClick(() => this.confirmThen(`${owner ? "They are removed from this group" : "You leave this group"} and the two of you cannot join a new group together. Other groups you share stay as they are. To undo this, write to hello@jotdrop.net.`, () => this.cloud.block(space, member.accountId, owner))));
      if (owner && !me && !details.frozen) row.addButton((button) => button.setButtonText("Remove").setWarning().onClick(() => this.confirmThen(`${member.name || "This person"} loses access right away to all notes in this group. What they already downloaded stays with them.`, () => this.cloud.removePerson(space, member.accountId))));
    }
    for (const invite of (details.invites ?? []).filter((item: { claimed: boolean }) => !item.claimed)) new Setting(el).setName("Link not used yet").addButton((button) => button.setButtonText("Withdraw").onClick(() => this.act(() => this.cloud.withdraw(space.id, invite.id))));
    const actions = new Setting(el).setClass("jotdrop-button-row");
    if (owner && !details.frozen) actions.addButton((button) => button.setButtonText("Invite someone").setCta().onClick(() => this.act(async () => {
      const link = await this.cloud.invite(space.id, mine);
      await navigator.clipboard.writeText(link);
      return "Invitation link copied. Send it yourself, to one person. It works once and expires after 7 days.";
    })));
    if (!details.frozen && !details.replacedBy) actions.addButton((button) => button.setButtonText("Leave group").onClick(() => this.confirmThen("You lose access, and can keep a copy of the notes next.", () => this.cloud.leave(space))));
    if (details.members.length > 1) actions.addButton((button) => button.setButtonText("Report this group").onClick(() => new ReportModal(this.app, this.cloud, space.id).open()));
    if (owner) actions.addButton((button) => button.setButtonText("Delete group").setWarning().onClick(() => this.confirmThen("The group and all of its notes are deleted for everyone. This cannot be undone. Move notes you want to keep to your own notes first.", () => this.cloud.deleteGroup(space))));
  }

  private termsNotice(el: HTMLElement, action: string): void {
    const line = el.createEl("p", { text: `By ${action} you accept the ` });
    line.createEl("a", { text: "terms of use", href: `${DEFAULT_CLOUD_SERVER}/terms` });
    line.appendText(".");
  }

  private confirmThen(text: string, action: () => Promise<unknown>): void {
    new ConfirmModal(this.app, { title: "Are you sure?", message: text, confirmLabel: "Continue" }, () => this.act(action)).open();
  }

  private async drawShare(el: HTMLElement, note: TFile): Promise<void> {
    this.titleEl.setText("Share this note");
    el.createEl("p", { text: "The note moves to a shared group. Pin, labels, order and a reminder stay behind. Everyone in the group can read and change it." });
    let choice = "", name = note.basename.slice(0, 80), me = await this.myName();
    new Setting(el).setName("Group").addDropdown((list) => {
      list.addOption("", "New group");
      for (const space of this.cloud.spaces.filter((item) => !item.gone && !item.frozen)) list.addOption(space.id, space.name || "Shared group");
      list.onChange((value) => { choice = value; });
    });
    new Setting(el).setName("Name of the new group").addText((input) => input.setValue(name).onChange((value) => { name = value; }));
    new Setting(el).setName("Your name for the others").addText((input) => input.setValue(me).onChange((value) => { me = value; }));
    this.termsNotice(el, "sharing");
    new Setting(el).addButton((button) => button.setButtonText("Share").setCta().onClick(() => {
      this.cloud.share(note, choice || null, name, me).then(() => { new Notice("The note is shared. Invite someone with \"Cloud: shared groups\" in the command palette."); this.close(); }, (error) => new Notice((error as Error).message));
    }));
  }
}

class ReportModal extends Modal {
  constructor(app: App, private cloud: CloudController, private spaceId: string, private name?: string, private about?: string) { super(app); }
  onOpen(): void {
    this.titleEl.setText(this.name ? `Report ${this.name}` : "Report this group");
    let reason = "abuse", details = "";
    this.contentEl.createEl("p", { text: "We cannot read the notes in this group, so we only see what you write here. Your email address goes along, so we can reply." });
    new Setting(this.contentEl).setName("What is wrong?").addDropdown((list) => list.addOptions({ abuse: "Threats, harassment or hate", illegal: "Illegal content", spam: "Spam or a scam", other: "Something else" }).onChange((value) => { reason = value; }));
    new Setting(this.contentEl).setName("Tell us more (optional)").addTextArea((input) => { input.inputEl.maxLength = 2000; input.onChange((value) => { details = value; }); });
    new Setting(this.contentEl).addButton((button) => button.setButtonText("Send report").setCta().onClick(() => {
      this.cloud.report(this.spaceId, { reason, about: this.about, details: details.trim() }).then(() => { new Notice("Thanks. Your report was sent to JotDrop."); this.close(); }, (error) => new Notice((error as Error).message));
    }));
  }
  onClose(): void { this.contentEl.empty(); }
}

class CloudSignInModal extends Modal {
  private message!: HTMLElement;

  constructor(private plugin: JotDropPlugin, private cloud: CloudController, private signup: boolean, private signIn?: ProviderSignIn) { super(plugin.app); }

  private get url(): string { return this.plugin.settings.cloudServer || DEFAULT_CLOUD_SERVER; }

  onOpen(): void {
    this.cloud.signInWindow = this;
    if (this.signIn) this.provider(this.signIn);
    else this.form();
  }
  onClose(): void {
    if (this.cloud.signInWindow === this) this.cloud.signInWindow = undefined;
    this.contentEl.empty();
  }

  private start(title: string): HTMLElement {
    this.contentEl.empty();
    this.titleEl.setText(title);
    return this.contentEl;
  }

  private status(text: string): void { this.message.setText(text); }

  private async busy(button: HTMLButtonElement, action: () => Promise<void>): Promise<void> {
    button.disabled = true;
    this.status("Working securely on this device...");
    try { await action(); }
    catch (error) { this.status(error instanceof Error ? error.message : "Something went wrong. Try again."); }
    finally { button.disabled = false; }
  }

  private field(el: HTMLElement, name: string, type: string, autocomplete: AutoFill, set: (value: string) => void, desc = ""): void {
    new Setting(el).setName(name).setDesc(desc).addText((input) => { input.inputEl.type = type; input.inputEl.autocomplete = autocomplete; input.onChange(set); });
  }

  /** Off unless the person turns it on, like on the website. */
  private newsletter(el: HTMLElement, set: (value: boolean) => void): void {
    new Setting(el).setName("Email me news about JotDrop").addToggle((toggle) => toggle.setValue(false).onChange(set));
  }

  /** The end of a sign-in step: the notes open here, or the address of the payment page when the answer is that. */
  private async opened(answer: CloudClient | PaymentPage, email: string): Promise<string | undefined> {
    if ("checkoutUrl" in answer) return answer.checkoutUrl;
    await this.cloud.finishSignIn(answer, email);
    this.done();
    return undefined;
  }

  /** Runs a sign-in step. A full account refuses it: then the wall takes over this window, and the step goes again with the choice made there. */
  private async signInWith(step: SignInStep, choice: WallChoice = {}): Promise<void> {
    let page: string | undefined;
    try { page = await step.connect(choice); }
    catch (error) {
      const full = readFullAccount(error);
      if (!full) throw error;
      if (step.page) this.paying(step, "Not confirmed yet. Wait a moment and try again.");
      else this.wall(step, full);
      return;
    }
    if (!page) return;
    step.page = page;
    window.open(page);
    this.paying(step);
  }

  /** The same from a button on the wall or on the payment screen. All `buttons` wait meanwhile: two tries would use the same code twice. */
  private async goOn(step: SignInStep, choice: WallChoice, buttons: HTMLButtonElement[]): Promise<void> {
    // The server counts a code that ran out as a wrong guess, so such a code is not sent.
    if (step.isOld?.()) { step.renew?.(choice); return; }
    for (const button of buttons) button.disabled = true;
    this.status("Working securely on this device...");
    try { await this.signInWith(step, choice); }
    catch (error) {
      if ((error as { status?: number }).status !== 401) this.status(error instanceof Error ? error.message : "Something went wrong. Try again.");
      else if (step.renew) step.renew(choice);
      else { this.form(); this.status(step.page ? "This sign-in has expired. JotDrop Plus turns on as soon as Stripe confirms your payment. Log in again to open your notes here." : SIGN_IN_EXPIRED); }
    } finally { for (const button of buttons) button.disabled = false; }
  }

  /** A screen of the wall: what it is about, and one button per choice. */
  private wallScreen(title: string, text: string): (label: string, run: () => unknown, cta?: boolean) => HTMLButtonElement {
    const el = this.start(title);
    el.createEl("p", { text });
    this.message = createEl("p", { attr: { role: "status" } });
    const choices = el.createDiv({ cls: "jotdrop-wall" });
    el.appendChild(this.message);
    return (label, run, cta = false) => {
      const button = choices.createEl("button", { text: label, cls: cta ? "mod-cta" : "" });
      button.addEventListener("click", () => { void run(); });
      return button;
    };
  }

  /** The wall (Hand-off/ontwerp-free-een-apparaat.md, deel 5): JotDrop Plus, which takes no device place, or this device in the place of another one. */
  private wall(step: SignInStep, full: FullAccount): void {
    const currency = currencyFor(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const add = this.wallScreen(wallTitle(full), wallText(full, currency)), buttons: HTMLButtonElement[] = [];
    for (const { interval, label } of offers(full, currency)) buttons.push(add(label, () => this.goOn(step, { checkout: { interval, plan: "plus", currency } }, buttons), true));
    for (const device of full.devices) buttons.push(add(replaceLabel(full, device), () => {
      new ConfirmModal(this.app, { title: `Sign out ${device.name}?`, message: replaceQuestion(device), confirmLabel: "Sign out that device" }, () => this.goOn(step, { replaceDeviceId: device.id }, buttons)).open();
    }));
    buttons.push(add("Cancel", () => this.form()));
  }

  /** The payment page is open in the browser; this window keeps the sign-in, so nobody logs in again after paying. It never asks the server by itself. */
  private paying(step: SignInStep, status = ""): void {
    const add = this.wallScreen("Finish paying in your browser", "JotDrop Plus turns on as soon as Stripe confirms your payment. Then come back to this window and choose \"I have paid\": your notes open here."), buttons: HTMLButtonElement[] = [];
    buttons.push(add("I have paid", () => this.goOn(step, {}, buttons), true), add("Open the payment page again", () => { window.open(step.page); }), add("Cancel", () => this.form()));
    this.status(status);
  }

  private form(): void {
    const el = this.start(this.signup ? "Create a JotDrop Cloud account" : "Log in to JotDrop Cloud");
    el.createEl("p", { text: this.signup ? "Your notes are encrypted on this device with a key made from your password. The server never sees your password or your notes." : "Use the same email and password as on the website and in the Android app." });
    privacyLink(el.createEl("p"), this.url);
    // Google or GitHub only say who you are; the key to the notes still comes from your own devices.
    const providers = el.createDiv();
    void availableProviders(this.url, { fetcher: cloudFetch }).then((list: string[]) => {
      const known = list.filter((name) => PROVIDER_NAMES[name]);
      if (!known.length || !providers.isConnected) return;
      const row = new Setting(providers).setClass("jotdrop-button-row");
      for (const name of known) row.addButton((button) => {
        button.setButtonText(`Continue with ${PROVIDER_NAMES[name]}`).setClass(`jotdrop-provider-${name}`).onClick(() => this.busy(button.buttonEl, async () => {
          window.open(await this.cloud.startProvider(this.url, name));
          this.waiting(name);
        }));
        button.buttonEl.prepend(providerLogo(name));
      });
      providers.createEl("p", { text: "Or with email and password:" });
    }, () => {});
    let email = "", password = "", confirm = "", newsletter = false;
    this.field(el, "Email", "email", "email", (value) => { email = value.trim(); });
    this.field(el, "Password", "password", this.signup ? "new-password" : "current-password", (value) => { password = value; }, this.signup ? "At least 12 characters." : "");
    if (this.signup) this.field(el, "Repeat password", "password", "new-password", (value) => { confirm = value; });
    if (this.signup) this.newsletter(el, (value) => { newsletter = value; });
    this.message = el.createEl("p", { attr: { role: "status" } });
    const actions = new Setting(el).setClass("jotdrop-button-row");
    if (!this.signup) actions.addButton((button) => button.setButtonText("Forgot password?").onClick(() => this.forgot(email)));
    actions
      .addButton((button) => button.setButtonText(this.signup ? "I have an account" : "Create an account").onClick(() => { this.signup = !this.signup; this.form(); }))
      .addButton((button) => button.setButtonText(this.signup ? "Create account" : "Log in").setCta().onClick(() => this.busy(button.buttonEl, async () => {
        if (this.signup && password !== confirm) throw new Error("The passwords do not match.");
        if (this.signup) this.message?.setText("Confirm in your browser that you are a person. Obsidian continues here.");
        const human = this.signup ? await this.cloud.personCheck(this.url) : undefined;
        const pending = this.signup
          ? await signUp({ url: this.url, email, password, deviceName: deviceName(), newsletter, human, fetcher: cloudFetch })
          : await logIn({ url: this.url, email, password, deviceName: deviceName(), fetcher: cloudFetch });
        this.code(pending, email, password);
      })));
  }

  private waiting(provider: string): void {
    const el = this.start(`Continue with ${PROVIDER_NAMES[provider]}`);
    el.createEl("p", { text: `Sign in with ${PROVIDER_NAMES[provider]} in your browser. Obsidian comes back here when you are done.` });
    this.message = el.createEl("p", { attr: { role: "status" } });
    new Setting(el).addButton((button) => button.setButtonText("Back").onClick(() => this.form()));
  }

  /** Back from Google or GitHub: a new cloud, or the key from a signed-in device or the recovery code. */
  provider(signIn: ProviderSignIn): void {
    const el = this.start(signIn.account ? "Open your notes in this vault" : "Create your JotDrop cloud");
    el.createEl("p", { text: `Signed in with ${PROVIDER_NAMES[signIn.provider] ?? signIn.provider} as ${signIn.email}.` });
    const options = { deviceName: deviceName() };
    if (!signIn.account) {
      el.createEl("p", { text: "Your notes are encrypted on this device before they leave it. You get a recovery code: keep it safe, it opens your notes if you lose your devices." });
      let newsletter = false;
      this.newsletter(el, (value) => { newsletter = value; });
      new Setting(el).addButton((button) => button.setButtonText("Create my JotDrop cloud").setCta().onClick(() => this.busy(button.buttonEl, async () => {
        const { client, recoveryCode } = await providerSignUp(signIn, { ...options, newsletter }, { fetcher: cloudFetch });
        await this.cloud.finishSignIn(client, signIn.email, true);
        this.done(recoveryCode, undefined, true);
      })));
    } else {
      el.createEl("p", { text: "Only your own devices hold the key to your notes. Get it from a device that is signed in, or with your recovery code." });
      new Setting(el).addButton((button) => button.setButtonText("Approve on a signed-in device").setCta().onClick(() => this.busy(button.buttonEl, async () => {
        this.waitForApproval(await providerApproval(signIn, { fetcher: cloudFetch }), options, signIn.email);
      })));
      let recoveryCode = "";
      new Setting(el).setName("Or use your recovery code").addTextArea((input) => input.onChange((value) => { recoveryCode = value.trim(); }));
      new Setting(el).addButton((button) => button.setButtonText("Use recovery code").onClick(() => this.busy(button.buttonEl, () => this.signInWith({
        connect: async (choice) => this.opened(await providerRecover(signIn, { ...options, recoveryCode, ...choice }, { fetcher: cloudFetch }), signIn.email),
      }))));
    }
    this.message = el.createEl("p", { attr: { role: "status" } });
    new Setting(el).addButton((button) => button.setButtonText("Back").onClick(() => this.form()));
  }

  /** `renewed`: the code of the authenticator app ran out after a choice on the wall, and a new one goes on with that choice. */
  private code(pending: Pending, email: string, password: string, renewed?: { choice: WallChoice; page?: string }): void {
    const el = this.start("Enter your code");
    el.createEl("p", { text: pending.secondFactor === "totp" ? "Enter the 6-digit code from your authenticator app." : `Enter the 6-digit code we emailed to ${email}.` });
    let code = "", refused = 0;
    new Setting(el).setName("Code").addText((input) => { input.inputEl.inputMode = "numeric"; input.inputEl.autocomplete = "one-time-code"; input.onChange((value) => { code = value.trim(); }); });
    this.message = el.createEl("p", { attr: { role: "status" } });
    if (renewed) this.status("That code has expired. Enter the new code from your authenticator app to go on.");
    new Setting(el).addButton((button) => button.setButtonText("Continue").setCta().onClick(() => this.busy(button.buttonEl, async () => {
      if (this.signup) {
        const { client, recoveryCode } = await confirmSignup(pending as SignupPending, code, { fetcher: cloudFetch });
        if (!client || !recoveryCode) throw new Error("The server did not finish creating the account. Try again.");
        await this.cloud.finishSignIn(client, email, true);
        this.done(recoveryCode, password, true);
        return;
      }
      const sent = code, typedAt = Date.now();
      const step: SignInStep = { page: renewed?.page, connect: async (choice) => this.opened(await confirmLogin(pending as LoginPending, sent, { fetcher: cloudFetch, ...choice }), email) };
      if (pending.secondFactor === "totp") {
        step.isOld = () => Date.now() - typedAt > CODE_FRESH_MS;
        step.renew = (choice) => this.code(pending, email, password, { choice, page: step.page });
      }
      try { await this.signInWith(step, renewed?.choice); }
      catch (error) {
        // The server does not say whether the code is wrong or the sign-in is over. After the wall one refusal can be a
        // typing error; after two new codes in vain it is over.
        if ((error as { status?: number }).status !== 401 || !renewed || ++refused < 2) throw error;
        this.form();
        throw new Error(SIGN_IN_EXPIRED);
      }
    })));
  }

  /** Forgot password: a mailed code, then one of the three routes the website offers. */
  private forgot(known: string): void {
    const el = this.start("Forgot your password?");
    el.createEl("p", { text: "We email you a code. Then you choose how to get back in." });
    let email = known;
    new Setting(el).setName("Email").addText((input) => { input.inputEl.type = "email"; input.inputEl.autocomplete = "email"; input.setValue(known).onChange((value) => { email = value.trim(); }); });
    this.message = el.createEl("p", { attr: { role: "status" } });
    new Setting(el)
      .addButton((button) => button.setButtonText("Back").onClick(() => this.form()))
      .addButton((button) => button.setButtonText("Email me a code").setCta().onClick(() => this.busy(button.buttonEl, async () => {
        this.reset(await startReset({ url: this.url, email, fetcher: cloudFetch }), email);
      })));
  }

  private reset(reset: Awaited<ReturnType<typeof startReset>>, email: string): void {
    const el = this.start("Choose a new password");
    el.createEl("p", { text: "If this address has an account, we emailed it a code." });
    let code = "", password = "", repeat = "", route = "approve", recoveryCode = "", confirmed = false;
    // Starting over on an account with an authenticator: the server asks for its code first, or for "I lost it too".
    let authenticator = false, totp = "", lost = false;
    new Setting(el).setName("Code from the email").addText((input) => { input.inputEl.inputMode = "numeric"; input.inputEl.autocomplete = "one-time-code"; input.onChange((value) => { code = value.trim(); }); });
    this.field(el, "New password", "password", "new-password", (value) => { password = value; }, "At least 12 characters.");
    this.field(el, "Repeat new password", "password", "new-password", (value) => { repeat = value; });
    const extra = el.createDiv();
    const showRoute = () => {
      extra.empty();
      if (route === "recover") new Setting(extra).setName("Recovery code").addTextArea((input) => input.onChange((value) => { recoveryCode = value.trim(); }));
      if (route === "restart") {
        extra.createEl("p", { text: "This deletes the notes in your cloud for good and starts an empty cloud. Notes on your devices are not touched. Use it only when you have no signed-in device and no recovery code." });
        new Setting(extra).setName("Delete my old cloud notes").addToggle((toggle) => toggle.setValue(confirmed).onChange((value) => { confirmed = value; }));
        if (authenticator) {
          new Setting(extra).setName("Code from your authenticator app").addText((input) => { input.inputEl.inputMode = "numeric"; input.inputEl.autocomplete = "one-time-code"; input.inputEl.maxLength = 6; input.setValue(totp).onChange((value) => { totp = value.trim(); }); });
          new Setting(extra).setName("I lost my authenticator app too").addToggle((toggle) => toggle.setValue(lost).onChange((value) => { lost = value; }));
        }
      }
    };
    new Setting(el).setName("How do you get back in?").addDropdown((dropdown) => dropdown
      .addOption("approve", "Approve on a device that is still signed in")
      .addOption("recover", "Use my recovery code")
      .addOption("restart", "Start over with an empty cloud")
      .setValue(route).onChange((value) => { route = value; showRoute(); }));
    showRoute();
    this.message = el.createEl("p", { attr: { role: "status" } });
    new Setting(el).addButton((button) => button.setButtonText("Continue").setCta().onClick(() => this.busy(button.buttonEl, async () => {
      if (password !== repeat) throw new Error("The passwords do not match.");
      const options = { newPassword: password, deviceName: deviceName() };
      if (route === "recover") {
        // Setting a new password: the server sells nothing here, because a refusal takes that password back too.
        await this.signInWith({ connect: async ({ replaceDeviceId }) => this.opened(await resetWithRecoveryCode(reset, { ...options, code, recoveryCode, replaceDeviceId }, { fetcher: cloudFetch }), email) });
      } else if (route === "restart") {
        if (!confirmed) throw new Error("Turn on \"Delete my old cloud notes\" to confirm.");
        const withoutAuthenticator = authenticator && lost;
        let started;
        try { started = await startOver(reset, { ...options, code, totp: authenticator && !lost ? totp : undefined, withoutAuthenticator }, { fetcher: cloudFetch }); } catch (error) {
          const refused = error as { code?: string; readyAt?: unknown };
          // The email code stays valid, so the same form goes again with the code from the app.
          if (refused.code === "authenticator-required") {
            if (!authenticator) { authenticator = true; showRoute(); }
            throw new Error("This account is protected by an authenticator app. Enter its code above, or turn on \"I lost my authenticator app too\".");
          }
          // Starting over waits 7 days: nothing is deleted yet, and this email code is used up.
          if (refused.code === "restart-waiting" && typeof refused.readyAt === "string" && Number.isFinite(Date.parse(refused.readyAt))) { this.restartWaits(refused.readyAt); return; }
          throw error;
        }
        await this.cloud.finishSignIn(started.client, email, true);
        this.done(started.recoveryCode);
      } else this.waitForApproval(await requestApproval(reset, code, { fetcher: cloudFetch }), options, email);
    })));
  }

  /** Starting over waits while the cloud is in use or has an authenticator: the same choice works from that moment, for a week. */
  private restartWaits(readyAt: string): void {
    const el = this.start("Your request is in");
    el.createEl("p", { text: `For your safety this takes 7 days, and nothing is deleted until then. We emailed you about it, so you can stop this if it was not you. From ${shortTime(readyAt)}, come back here and choose "Forgot password?" and "Start over with an empty cloud" again.` });
    this.message = el.createEl("p", { attr: { role: "status" } });
    new Setting(el).addButton((button) => button.setButtonText("Back to log in").setCta().onClick(() => this.form()));
  }

  /** Without `newPassword` (Google or GitHub) the account keeps its password, or stays without one. */
  private waitForApproval(pending: Awaited<ReturnType<typeof requestApproval>>, options: { newPassword?: string; deviceName: string }, email: string): void {
    const el = this.start("Approve on your other device");
    el.createEl("p", { text: "On a device that is still signed in, open JotDrop Cloud (website: Devices & recovery; Obsidian: JotDrop settings). Approve only if it shows exactly these words:" });
    el.createEl("p", { cls: "jotdrop-approval-words", text: pending.words.join("  ") });
    this.message = el.createEl("p", { attr: { role: "status" }, text: "Waiting for approval..." });
    let active = true;
    new Setting(el).addButton((button) => button.setButtonText("Cancel").onClick(() => { active = false; this.form(); }));
    const poll = async () => {
      if (!active || !this.contentEl.isConnected) return;
      try {
        const approved = await checkApproval(pending, { fetcher: cloudFetch });
        if (!active) return;
        if (!approved) { window.setTimeout(() => void poll(), 3000); return; }
        active = false;
        this.status(options.newPassword === undefined ? "Approved. Opening your notes..." : "Approved. Setting your new password...");
        await this.signInWith({ connect: async (choice) => this.opened(await completeApproval(approved, { ...options, ...choice }, { fetcher: cloudFetch }), email) });
      } catch (error) {
        active = false;
        this.status((error as { status?: number }).status === 401 ? "The request was rejected or has expired. Go back and start again." : error instanceof Error ? error.message : "Something went wrong.");
      }
    };
    window.setTimeout(() => void poll(), 3000);
  }

  /** With `password` (a new account with a password) the recovery code is followed by the recommended authenticator step, and a
   *  brand-new account ends with where else JotDrop runs. */
  private done(recoveryCode?: string, password?: string, newAccount = false): void {
    this.close();
    new Notice("Signed in to JotDrop Cloud.");
    const elsewhere = newAccount ? () => new OtherDevicesModal(this.app, this.cloud).open() : undefined;
    const secure = password === undefined ? elsewhere : () => new AuthenticatorModal(this.app, this.cloud, { password, then: elsewhere }).open();
    if (recoveryCode) new RecoveryCodeModal(this.app, recoveryCode, secure).open();
  }
}
