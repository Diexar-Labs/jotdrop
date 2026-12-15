// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md). A label lives from when you make it until you
// delete it in "Edit labels", also without notes, and every device on the same JotDrop Cloud shows the same ones.
// The list is sealed with the workspace key and kept in a place of its own on the server (/labels), never as a file
// in the notes: apps from before 2 Dec 2026 stop syncing on a file they do not know. The server cannot open it.
// Each device keeps a copy and a queue of its own changes; deel 5.9 gives the rules, label-vectors.json the cases
// that every app (Android too) must get right.
import { decryptEnvelope, encryptEnvelope } from './crypto.mjs';
import { PAPER_DRAWER } from './paper.mjs';

export const LABELS_VERSION = 1;
export const MAX_LABEL_LENGTH = 200, MAX_LABELS = 2000, MAX_REMOVED = 500;
// The server takes 256 KiB at most.
const MAX_SEALED = 256 * 1024;
// A write that loses the race reads the list again and tries again this often; after that, at the next sync.
const ATTEMPTS = 3;
const DRAWER = PAPER_DRAWER.toLowerCase();
// As the server writes ids: the workspace is part of the AAD, so another spelling would not open anywhere.
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function aad(vaultId) {
  if (typeof vaultId !== 'string' || !idPattern.test(vaultId)) throw new Error('Invalid workspace ID.');
  return `jotdrop:labels:v1:${vaultId}`;
}

/** One label per key: the name without the spaces around it, in small letters. */
export const labelKey = (name) => String(name).trim().toLowerCase();

/** A name the list takes: not empty, no control characters, at most 200 characters (without the spaces around it). */
export function validLabel(name) {
  if (typeof name !== 'string') return false;
  const text = name.trim();
  return text !== '' && text.length <= MAX_LABEL_LENGTH && !/[\x00-\x1f]/.test(text);
}

export const emptyLabels = () => ({ v: LABELS_VERSION, revision: 0, labels: [], removed: {} });

// Working form: removed as a Map, so a label called "__proto__" or "constructor" is a label like any other.
const working = (list) => ({ rest: list, labels: [...list.labels], removed: new Map(Object.entries(list.removed ?? {})) });
function finished({ rest, labels, removed }) {
  // The 500 newest; on the same time the first keys in order stay (the same on every platform: compared as text).
  const entries = [...removed].sort(([a, at], [b, bt]) => (at < bt ? 1 : at > bt ? -1 : a < b ? -1 : a > b ? 1 : 0)).slice(0, MAX_REMOVED);
  const kept = new Set(entries.map(([key]) => key));
  return { ...rest, labels, removed: Object.fromEntries([...removed].filter(([key]) => kept.has(key))) };
}
const has = (state, key) => state.labels.some((name) => labelKey(name) === key);

function add(state, name, hard) {
  if (!validLabel(name)) return;
  const key = labelKey(name);
  if (key === DRAWER || has(state, key)) return;
  if (!hard && state.removed.has(key)) return;
  if (state.labels.length >= MAX_LABELS) return;
  state.labels.push(name.trim());
  state.removed.delete(key);
}
function remove(state, name, now) {
  if (!validLabel(name)) return;
  const key = labelKey(name);
  state.labels = state.labels.filter((label) => labelKey(label) !== key);
  state.removed.set(key, now);
}
function rename(state, from, to, now) {
  if (validLabel(from) && validLabel(to) && labelKey(from) === labelKey(to)) {
    const index = state.labels.findIndex((label) => labelKey(label) === labelKey(to));
    if (index >= 0) state.labels[index] = to.trim();
    else add(state, to, true);
    return;
  }
  remove(state, from, now);
  add(state, to, true);
}

/** The list after these changes ({ op: 'add', name, hard } | { op: 'remove', name } | { op: 'rename', name, to }), in order, at `now`. Pure. */
export function applyChanges(list, changes, now) {
  const state = working(list);
  for (const change of changes) {
    if (change?.op === 'add') add(state, change.name, change.hard === true);
    else if (change?.op === 'remove') remove(state, change.name, now);
    else if (change?.op === 'rename') rename(state, change.name, change.to, now);
  }
  return finished(state);
}

/**
 * R6, after a complete and clean sync: each label on a note that the list with the queue does not have becomes a hard
 * add, except a name that a remove or rename in the queue gives up. `notes` are the labels on the device's own notes in
 * Notes and Archive; the app leaves out the trash, shared spaces and conflict copies.
 */
export function fromNotes(list, queue, notes) {
  const known = new Set(applyChanges(writable(list) ? list : { labels: shown(list), removed: {} }, queue, '').labels.map(labelKey));
  const given = new Set(queue.filter((change) => change?.op === 'remove' || change?.op === 'rename').map((change) => labelKey(change.name)));
  const result = [];
  for (const name of notes) {
    if (!validLabel(name)) continue;
    const key = labelKey(name);
    if (key === DRAWER || known.has(key) || given.has(key)) continue;
    known.add(key);
    result.push({ op: 'add', name, hard: true });
  }
  return result;
}

const writable = (list) => list.v === LABELS_VERSION;
const shown = (list) => list.labels.filter((name) => typeof name === 'string');

/** What a device shows: the list with its queue applied, then the labels on its notes that are not in it. */
export function visibleLabels(list, queue, notes) {
  const names = applyChanges(writable(list) ? list : { labels: shown(list), removed: {} }, queue, '').labels;
  const keys = new Set(names.map(labelKey));
  for (const name of notes) {
    const key = labelKey(name);
    if (keys.has(key)) continue;
    keys.add(key);
    names.push(name);
  }
  return names;
}

/** The list as another device must have written it, or null. A later version only needs labels to show. */
function checked(list, revision) {
  if (!list || typeof list !== 'object' || Array.isArray(list) || !Number.isSafeInteger(list.v) || list.v < 1) return null;
  if (!Number.isSafeInteger(list.revision) || list.revision < 1 || list.revision !== revision || !Array.isArray(list.labels)) return null;
  if (list.v > LABELS_VERSION) return list.labels.every((name) => typeof name === 'string') ? list : null;
  const { labels, removed } = list;
  if (labels.length > MAX_LABELS || !labels.every((name) => validLabel(name) && name === name.trim() && labelKey(name) !== DRAWER)) return null;
  const keys = new Set(labels.map(labelKey));
  if (keys.size !== labels.length) return null;
  if (!removed || typeof removed !== 'object' || Array.isArray(removed)) return null;
  const entries = Object.entries(removed);
  if (entries.length > MAX_REMOVED || !entries.every(([key, time]) => typeof time === 'string' && !keys.has(key))) return null;
  return list;
}

/** The sealed list for the server, as text: bound to this purpose and this workspace. */
export async function sealLabels(vaultKey, vaultId, list) {
  return JSON.stringify(await encryptEnvelope(vaultKey, list, aad(vaultId)));
}

/**
 * The list from a sealed blob, or null when it does not open or is not one: made for another workspace or purpose,
 * changed on the way, broken, or with another number inside than `revision`, the one the server names (a server
 * must not pass an old list off as new). Never throws.
 */
export async function openLabels(vaultKey, vaultId, sealed, revision) {
  try {
    if (typeof sealed !== 'string' || sealed.length > MAX_SEALED) return null;
    return checked(await decryptEnvelope(vaultKey, JSON.parse(sealed), aad(vaultId)), revision);
  } catch { return null; }
}

/** The server's list, opened: { list } with list null when there is none, or { failed } when it cannot be used. */
async function fetchLabels(client, seen) {
  try {
    const answer = await client.labels();
    if (!Number.isSafeInteger(answer?.revision) || answer.revision < seen) return { failed: 'refused' };
    const { vaultKey, vaultId } = client.credentials;
    const list = await openLabels(vaultKey, vaultId, answer.sealed, answer.revision);
    return list ? { list } : { failed: 'refused' };
  } catch (error) {
    // "No list" needs the server's own code: an older server answers this address with a plain 404.
    if (error?.status === 404 && error.code === 'no-labels') return seen > 0 ? { failed: 'refused' } : { list: null };
    return { failed: 'unavailable' };
  }
}

/**
 * Step 1 of the label round (5.5), right after the status at the start of a sync: when the status names another number
 * than the copy's, the server's list replaces the copy. `copy` is the device's last list or null. A lower number than
 * the copy's, a list that does not open, or no labels in the status (an older server) leave the copy as it is.
 * Returns { copy, outcome }: 'unchanged', 'updated', 'refused' or 'unavailable'. Never throws.
 */
export async function pullLabels(client, copy, status) {
  const number = status?.labels, seen = copy?.revision ?? 0;
  if (!Number.isSafeInteger(number) || number < 0) return { copy, outcome: 'unavailable' };
  if (number === seen) return { copy, outcome: 'unchanged' };
  if (number < seen) return { copy, outcome: 'refused' };
  const read = await fetchLabels(client, seen);
  if (read.failed) return { copy, outcome: read.failed };
  return read.list ? { copy: read.list, outcome: 'updated' } : { copy, outcome: 'unchanged' };
}

const same = (a, b) => JSON.stringify(a.labels) === JSON.stringify(b.labels) && JSON.stringify(Object.entries(a.removed).sort()) === JSON.stringify(Object.entries(b.removed).sort());

/**
 * Step 3 of the label round (5.5), only after a complete and clean sync: R6 for `notes`, the queue applied to the copy,
 * and the list written under the copy's number. On a 409 the list is read again and only the queue applied again: R6
 * runs in the first attempt only, because the list read then is newer than the notes, and a label deleted elsewhere
 * must not come back from them. R6 waits for the next full sync, which reads that list and the notes after it.
 * Returns { copy, done, outcome }: `done` holds the ids of the queue entries that are now in the server's list (or
 * changed nothing), and only those leave the queue; whatever the user did meanwhile stays. outcome is 'saved',
 * 'unchanged', 'later-version' (a list of a later version is shown, never written) or 'failed' (copy and queue stay
 * for the next sync). Never throws: a failing label round never stops the sync of notes.
 */
export async function pushLabels(client, { copy, queue, notes, now }) {
  let base = copy;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = base ?? emptyLabels();
    if (!writable(current)) return { copy: base, done: [], outcome: 'later-version' };
    const next = applyChanges(current, attempt === 0 ? [...queue, ...fromNotes(current, queue, notes)] : queue, now);
    if (same(current, next)) return { copy: base, done: queue.map((change) => change.id), outcome: 'unchanged' };
    try {
      const { vaultKey, vaultId } = client.credentials, revision = current.revision + 1;
      const saved = { ...next, revision };
      const answer = await client.saveLabels(current.revision, await sealLabels(vaultKey, vaultId, saved));
      if (answer?.revision !== revision) return { copy: base, done: [], outcome: 'failed' };
      return { copy: saved, done: queue.map((change) => change.id), outcome: 'saved' };
    } catch (error) {
      if (error?.status !== 409 || error.code !== 'labels-changed') return { copy: base, done: [], outcome: 'failed' };
      const read = await fetchLabels(client, current.revision);
      if (read.failed || !read.list) return { copy: base, done: [], outcome: 'failed' };
      base = read.list;
    }
  }
  return { copy: base, done: [], outcome: 'failed' };
}
