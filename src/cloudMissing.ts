/**
 * The question a sync leaves when many files are gone from this device (asksFirst in cloud/shared/sync.mjs, design A10):
 * which answers may go to a sync, and what the plugin says about the files that wait. The same rules and words as
 * Android's CloudMissing in CloudSyncEngine.kt, with "this device" for "this phone".
 *
 * No Obsidian here, so scripts/check-cloud-missing.cjs plays every case.
 */
import type { MissingAnswer, MissingFile } from "../cloud/shared/sync.mjs";

/** Deleted notes live here until they are deleted forever; the heading does not count them. */
const TRASH = "notes/Trash/";

/**
 * Files that wait for an answer, as the last sync left them: the own notes, or a shared group's (`space`: its id,
 * `group`: its name, empty when it has none). `folderGone`: the notes folder itself was not there. `removed`: the
 * question the other way, files deleted in the cloud that the last sync left on this device.
 */
export type MissingList = { files: MissingFile[]; folderGone?: boolean; space?: string; group?: string; removed?: boolean };

/** The question to show of the ones that are open: the one the person clicked (`from`) while it is still open, then the first. */
export const pick = (lists: MissingList[], from?: MissingList): MissingList | undefined =>
  (from && lists.find((list) => list.space === from.space && !list.removed === !from.removed)) ?? lists[0];

/** The notes the question is about: the heading counts these. A note that was in the trash is not one of them. */
export const notes = (files: MissingFile[]): MissingFile[] => files.filter((file) => file.path.startsWith("notes/") && !file.path.startsWith(TRASH));
export const attachments = (files: MissingFile[]): MissingFile[] => files.filter((file) => file.path.startsWith("attachments/"));
export const trashed = (files: MissingFile[]): MissingFile[] => files.filter((file) => file.path.startsWith(TRASH));

/**
 * The person's answer as `answers` for syncFolder: `restore` brings the files back to this device, otherwise they are
 * deleted in the cloud too. An answer goes only for a file the person saw (`shown`) that the last sync still asked
 * about in that cloud version (`asked`). The sync itself takes it only while this device still shares that version.
 * The same for the question the other way, with the lists of files deleted in the cloud: `restore` puts them back in
 * the cloud, otherwise they are removed here too.
 */
export function answers(shown: MissingFile[], asked: MissingFile[], restore: boolean): Record<string, MissingAnswer> {
  const waiting = new Map(asked.map((file) => [file.path, file.revision]));
  return Object.fromEntries(shown.filter((file) => waiting.get(file.path) === file.revision).map((file) => [file.path, { revision: file.revision, restore }]));
}

/**
 * What the plugin says about files that wait: `title` and `card` on the line in the notes view, `body`, `names` and
 * `also` in the window, `restore` and `remove` on its buttons, `status` in the sync message.
 */
export type MissingWords = { title: string; card: string; body: string; names: string; also: string | null; restore: string; remove: string; status: string };

const some = (count: number, one: string, more: string): string => count === 1 ? `1 ${one}` : `${count} ${more}`;

const name = (file: MissingFile) => { const last = file.path.split("/").pop() as string; return file.path.startsWith("notes/") && /\.md$/i.test(last) ? last.slice(0, -3) : last; };

/**
 * The same words the other way: the files were deleted in the cloud (or in the group) and are still on this device.
 * The safe answer puts them back there, and the number on the other button is the number of files it removes here.
 */
function removedWords(files: MissingFile[], group: string | undefined): MissingWords {
  const noted = notes(files), attached = attachments(files), thrown = trashed(files);
  const inGroup = group !== undefined;
  const onlyFiles = !noted.length && attached.length > 0;
  const main = noted.length ? noted : onlyFiles ? attached : thrown;
  const count = main.length, one = count === 1;
  const what = onlyFiles ? some(count, "attached file", "attached files") : some(count, "note", "notes");
  const was = one ? "was" : "were", it = one ? "it" : "them";
  const title = inGroup ? `${what} of ${group ? `"${group}"` : "a shared group"} ${was} deleted in the group` : `${what} ${was} deleted in your cloud`;
  const safe = `${one ? "It is still" : "They are still"} on this device`;
  // Attachments alone: the notes are here and show them.
  const body = `${one ? "It was" : "They were"} ${inGroup ? "in the group" : "in your cloud"} at the last sync and ${was} deleted there since. ${safe}.${onlyFiles ? ` Notes that show ${it} lose ${it} if you remove ${it}.` : ""}`;
  const names = main.slice(0, 5).map(name).join(", ") + (count > 5 ? ` and ${count - 5} more` : "");
  const moreFiles = onlyFiles ? 0 : attached.length;
  const moreTrashed = !noted.length && !onlyFiles ? 0 : thrown.length;
  const more = [moreFiles ? some(moreFiles, "attached file", "attached files") : "", moreTrashed ? some(moreTrashed, "note from the trash", "notes from the trash") : ""].filter(Boolean);
  const also = more.length ? `Also deleted there: ${more.join(" and ")}. The same choice goes for ${moreFiles + moreTrashed === 1 ? "it" : "them"}.` : null;
  const number = more.length ? `all ${files.length} files` : `${count}`;
  const back = files.length === 1 ? "Put it back" : "Put them back";
  return {
    title, card: `${safe}. Choose what should happen.`, body, names, also,
    restore: inGroup ? `${back} for everyone` : `${back} in the cloud`,
    remove: `Remove ${number} from this device too`,
    status: `${title}. ${safe}: choose what should happen with "Review".`,
  };
}

/** Null when nothing waits. */
export function words({ files, folderGone = false, group, removed = false }: MissingList, notesFolder: string, attachmentsFolder: string): MissingWords | null {
  if (!files.length) return null;
  if (removed) return removedWords(files, group);
  const noted = notes(files), attached = attachments(files), thrown = trashed(files);
  const inGroup = group !== undefined;
  // The heading counts the notes. Without any it counts the attached files: a folder of attachments that is gone.
  const onlyFiles = !noted.length && attached.length > 0;
  const main = noted.length ? noted : onlyFiles ? attached : thrown;
  const count = main.length, one = count === 1;
  const what = onlyFiles ? some(count, "attached file", "attached files") : some(count, "note", "notes");
  const are = one ? "is" : "are";
  const goneFolder = folderGone && !inGroup && noted.length > 0;
  const title = inGroup ? `${what} of ${group ? `"${group}"` : "a shared group"} ${are} missing on this device`
    : goneFolder ? "Your notes folder is missing on this device"
    : `${what} ${are} missing on this device`;
  const was = one ? "It was" : "They were", still = one ? "It is still" : "They are still", it = one ? "it" : "them";
  // Said about the files that wait only: the same sync may have deleted other things in the cloud, as it should.
  const safe = inGroup ? `${still} in the group`
    : goneFolder ? `${one ? "Your note is" : `Your ${count} notes are`} still in your cloud`
    : `${still} in your cloud`;
  const body = inGroup ? `${was} in this group's folder at the last sync and ${are} not there now. ${safe}.`
    : goneFolder ? `"${notesFolder}" was there at the last sync and is gone now. ${safe}.`
    // Attachments alone: the notes are here and show them.
    : onlyFiles ? `${was} in "${attachmentsFolder}" at the last sync and ${are} not there now. ${safe}. Notes that show ${it} lose ${it} if you delete ${it}.`
    : `${was} in "${notesFolder}" at the last sync and ${are} not there now. ${safe}.`;
  const names = main.slice(0, 5).map(name).join(", ") + (count > 5 ? ` and ${count - 5} more` : "");
  // What waits with them, under the same answer: the attached files, and the notes that were in the trash.
  const moreFiles = onlyFiles ? 0 : attached.length;
  const moreTrashed = !noted.length && !onlyFiles ? 0 : thrown.length;
  const more = [moreFiles ? some(moreFiles, "attached file", "attached files") : "", moreTrashed ? some(moreTrashed, "note from the trash", "notes from the trash") : ""].filter(Boolean);
  const also = more.length ? `Also missing: ${more.join(" and ")}. The same choice goes for ${moreFiles + moreTrashed === 1 ? "it" : "them"}.` : null;
  // The number on the button is the number of files it deletes: with more waiting than the heading counts, all of them.
  const number = more.length ? `all ${files.length} files` : `${count}`;
  return {
    title, card: `${safe}. Choose what should happen.`, body, names, also,
    restore: files.length === 1 ? "Put it back on this device" : "Put them back on this device",
    remove: inGroup ? `Delete ${number} for everyone` : `Delete ${number} from the cloud too`,
    status: `${title}. ${safe}: choose what should happen with "Review".`,
  };
}

/**
 * What an answer did, for the person: the files it was `applied` to, and how many of the files they saw still wait
 * (`left`). A free cloud brings a deleted file back for 30 days, a plan with more history for longer: 30 days is true
 * for both. `removed`: the answer was for files deleted in the cloud that waited on this device; a file deleted
 * forever there is in no trash, so that one is not promised.
 */
export function done(applied: MissingFile[], restore: boolean, inGroup: boolean, left = 0, removed = false): string {
  const waits = left > 0 ? ` ${some(left, "file still waits", "files still wait")}: choose again with "Review".` : "";
  if (!applied.length) return left > 0 ? `Nothing was changed.${waits}` : "Nothing was changed: the files you saw do not wait for an answer any more.";
  const noted = notes(applied).length, rest = applied.length - noted;
  const what = [noted ? some(noted, "note", "notes") : "", rest ? (noted ? some(rest, "other file", "other files") : some(rest, "file", "files")) : ""].filter(Boolean).join(" and ");
  const one = applied.length === 1;
  if (removed) return (restore ? `${what} ${one ? "is" : "are"} back in the ${inGroup ? "group" : "cloud"}.`
    : inGroup ? `Removed ${what} from this device too.`
    : `Removed ${what} from this device too. The cloud's trash may still have ${one ? "it" : "them"}.`) + waits;
  return (restore ? `${what} ${one ? "is" : "are"} back on this device.`
    : inGroup ? `Deleted ${what} for everyone.`
    : `Deleted ${what} in the cloud too. You can bring ${one ? "it" : "them"} back from the cloud's trash for 30 days.`) + waits;
}
