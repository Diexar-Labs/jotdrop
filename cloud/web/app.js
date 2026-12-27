import { CloudClient, identifyClient, request } from '/shared/client.mjs';
import { mergeNote } from '/shared/merge.mjs';
import { cardPreview, tagOnly } from '/shared/card-preview.mjs';
import { cardDrag } from '/shared/card-drag.mjs';
import { activeFormats, applyFormat, blocks, checklistEdit, deleteCheckedEdit, deleteItemEdit, indentEdit, itemSpan, lineDirections, linePrefix, listLevels, moveItemEdit, parseTable, pasteLinesEdit, textDirection, tickEdit, uncheckAllEdit } from '/shared/format.mjs';
import { cardTable } from '/shared/format-dom.mjs';
import { diffLines, foldUnchanged } from '/shared/diff.mjs';
import { findDuplicates, pairKey } from '/shared/similar.mjs';
import { digestRequest, weekDigest } from '/shared/ai/digest.mjs';
import { createLink, listLinks, removeLink } from '/shared/links.mjs';
import { createListLink, hasChecklist, listListLinks, openList, removeListLink, syncList } from '/shared/list-links.mjs';
import { acceptInvite, blockMember, createSpace, deleteSpace, leaveSpace, listSpaces, makeInvite, readInvite, removeMember, replaceSpace, reportSpace, saveSpacePrefs, setMemberName, spaceClient, spaceDetails, takeOverSpace, unreadableFile, withdrawInvite, writeUnderFreeName } from '/shared/spaces.mjs';
import { accountInfo, approveDevice, attachAccount, availableProviders, cancelRestart, changePassword, checkApproval, completeApproval, confirmLogin, confirmSignup, deleteAccount, disableTotp, enableTotp, listApprovals, logIn, newRecoveryCode, personCheckKey, providerApproval, providerRecover, providerSignUp, providerTicket, rejectDevice, requestApproval, resetWithRecoveryCode, setupTotp, signUp, startOver, startProviderSignIn, startReset } from '/shared/account.mjs';
import { base64ToBytes, bytesToBase64, decodeRecovery, decryptEnvelope, encryptEnvelope, hashToken, isSpacePath, objectId, randomToken, sealLocal, unsealLocal } from '/shared/crypto.mjs';
import { exportZip } from '/export.mjs';
import { noteSummary, updateMetadata, toggleTask, attachmentPath, plainPreviewText, splitNote, joinNote, noteFilename, manualRank, betweenRank, noteUrls, urlHost, reminderBadge, repeatLabel, changedAgo, replaceAttachment } from '/note.mjs';
import { drawingFileName, isDrawingName, read as readDrawing } from '/shared/drawing.mjs';
import { addressHash, mailAddress, mailKeyPair, mailToNote, openMailBody, openMailKey, openMailPart, senderHash } from '/shared/mail.mjs';
import { createDrawingEditor } from '/shared/drawing-editor.mjs';
import { AiError, TRANSCRIBE_MODEL, createProvider, pickDefaultModel } from '/shared/ai/providers.mjs';
import { FILE_TIMEOUT_MS, runAssistant } from '/shared/ai/assistant.mjs';
import { selectNotes } from '/shared/ai/context.mjs';
import { decideKeySync, keyLabel, readSharedKey, removeSharedKey, sameService, saveSharedKey, sharedKey } from '/shared/ai/keysync.mjs';
import { parseMarkdown } from '/shared/ai/markdown.mjs';
import { LIMITS, capabilities, decodedLength, explain } from '/shared/ai/parts.mjs';
import { KEEP_YEARS, keepUntil, parseReceipt, receiptRequest } from '/shared/ai/receipt.mjs';
import { AI_STORE_PATH, PHOTO_SYSTEM, WEB_PROVIDERS, aiFileKind, aiNotes, modelGroups, aiSettings, appendedText, describeChange, editorRequest, expiryChanges, fileRequest, labelChanges, newNoteText, plainBase64, receiptApplied, receiptLines, reminderChanges, replacedText } from '/ai-web.mjs';
import { DEFAULT_WARN, INTRO, PAPER_DRAWER, SUGGESTED_DRAWERS, WARN_OPTIONS, drawerLabel, drawerName, expiresBadge, inDrawer, isPaperDrawer, validExpires, warnReminder, withPaperDrawer } from '/shared/paper.mjs';
import { emptyLabels, labelKey, pullLabels, pushLabels, visibleLabels } from '/shared/labels.mjs';

// The server sees this page as the web app; it has no version of its own, because a reload always brings the current one.
identifyClient('web');

const $ = (id) => document.getElementById(id);
try {
  const theme = localStorage.getItem('jotdrop-theme');
  if (['light', 'dark'].includes(theme)) $('theme').value = theme;
} catch { /* System appearance remains available when site storage is blocked. */ }
document.documentElement.dataset.theme = $('theme').value;
$('theme').addEventListener('change', () => {
  document.documentElement.dataset.theme = $('theme').value;
  try { localStorage.setItem('jotdrop-theme', $('theme').value); } catch { /* Keep the selection for this page. */ }
});
// "Move checked items to the bottom", per device and off by default (design kaarten-en-lijsten, part 6).
let moveChecked = false;
try { moveChecked = localStorage.getItem('jotdrop-move-checked') === 'on'; } catch { /* Off by default. */ }
const showMoveChecked = () => {
  $('move-checked').setAttribute('aria-pressed', String(moveChecked));
  // The state is in words too, not only in a color.
  $('move-checked').textContent = moveChecked ? '✓ Move checked items to the bottom' : 'Move checked items to the bottom';
};
showMoveChecked();
$('move-checked').addEventListener('click', () => {
  moveChecked = !moveChecked;
  showMoveChecked();
  try { localStorage.setItem('jotdrop-move-checked', moveChecked ? 'on' : 'off'); } catch { /* Keep the choice for this page. */ }
});
// "Straight cards", per device and off by default (Diexar-Labs/joplin-plugin-jotdrop#48). Only the look changes, in style.css.
let straightCards = false;
try { straightCards = localStorage.getItem('jotdrop-straight-cards') === 'on'; } catch { /* Off by default. */ }
const showStraightCards = () => {
  document.documentElement.dataset.cards = straightCards ? 'straight' : '';
  $('straight-cards').setAttribute('aria-pressed', String(straightCards));
  $('straight-cards').textContent = straightCards ? '✓ Straight cards' : 'Straight cards';
};
showStraightCards();
$('straight-cards').addEventListener('click', () => {
  straightCards = !straightCards;
  showStraightCards();
  try { localStorage.setItem('jotdrop-straight-cards', straightCards ? 'on' : 'off'); } catch { /* Keep the choice for this page. */ }
});
// "Show images on cards", per device and on by default, as in JotDrop for Joplin (Diexar-Labs/joplin-plugin-jotdrop#70).
// Off, the photo or drawing leaves the card only: it stays in the note, and recordings and file chips stay on the card.
let cardImages = true;
try { cardImages = localStorage.getItem('jotdrop-card-images') !== 'off'; } catch { /* On by default. */ }
const showCardImages = () => {
  $('card-images').setAttribute('aria-pressed', String(cardImages));
  $('card-images').textContent = cardImages ? '✓ Show images on cards' : 'Show images on cards';
};
showCardImages();
$('card-images').addEventListener('click', () => {
  cardImages = !cardImages;
  showCardImages();
  try { localStorage.setItem('jotdrop-card-images', cardImages ? 'on' : 'off'); } catch { /* Keep the choice for this page. */ }
  render();
});
// Which notes have their checked items folded away, on this browser (design checklists-77-v2, 6.1): only the notes that
// differ from the usual, which is open, and the 300 folded last. By the note's id in the cloud, which says nothing
// about the note. A note that was never saved has none yet and opens unfolded.
const FOLDED_NOTES = 'jotdrop-checked-folded', FOLDED_MAX = 300;
let foldedNotes = [];
try {
  const kept = JSON.parse(localStorage.getItem(FOLDED_NOTES) || '[]');
  if (Array.isArray(kept)) foldedNotes = kept.filter((id) => typeof id === 'string');
} catch { /* Every note opens unfolded. */ }
const checkedFolded = () => Boolean(editing) && foldedNotes.includes(editing.id);
function keepCheckedFold(folded) {
  if (!editing) return;
  foldedNotes = foldedNotes.filter((id) => id !== editing.id);
  if (folded) foldedNotes = [...foldedNotes, editing.id].slice(-FOLDED_MAX);
  try { localStorage.setItem(FOLDED_NOTES, JSON.stringify(foldedNotes)); } catch { /* Kept for this page. */ }
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const files = new Map();
const cardPreviews = [];
// One photo or recording element per card and file, kept across renders: a photo never reloads, so its card never shrinks.
const media = new Map();
const shownMedia = new Set();
// A change that syncs within this time never shows as waiting, so a tick does not reshape its card twice.
const QUIET_PENDING_MS = 3000;
// Playful details from design A (Eric, 27 Oct). A note you just created drops onto the board and gets a "Sealed" stamp
// once the cloud holds it; a pin you just pressed wiggles and a task you just ticked is struck through with a pen.
// Cards are rebuilt on every render, so these remember what just happened until the rebuilt card shows it.
const FRESH_MS = 60_000;
const STAMP_MS = 1800;
const STRIKE_MS = 350; // the pen's `draw` animation in style.css
const freshNotes = new Map();
const stamps = new Map();
let justPinned;
let justStruck;
let client;
// `client` is the cloud on screen; this one is always the account's own.
let ownClient;
let activeSpace;
let spacePlan;
let spacePeopleOpen = false;
let refreshingSpaces;
const spaces = new Map();
const goneSpaces = new Map();
let view = 'notes';
let labelFilter = '';
// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md): { copy, queue } of your own cloud, null while locked
// and in a group, which has no list (R11).
let labelState = null;
const selectedTags = new Set();
const selectedIds = new Set();
let selectableIds = new Set();
let editing;
let editingRevision;
let syncing;
let syncController;
let syncPaused = false;
let cursor = 0;
// The plan's maximum per file, from the cloud status; 4 MiB until it is known.
let maxFileBytes = 4 * 1024 * 1024;
const maxFileText = () => `${Math.round(maxFileBytes / 1048576)} MB`;
let generation = 0;
let cameraStream;
let cameraRequest = 0;
let photoJob;
let voiceJob;
// The time machine: `moment` holds the files as they were while an earlier moment is shown.
let moment;
// Card order of the notes shown, for previous/next in the editor.
let navOrder = [];
// Paths the board leaves out while a note moves between the notes and the archive: the arriving copy waits until the
// leaving note is gone, so a label, which shows both parts, never has the card twice (design archief-blijft-in-label).
const movingAway = new Set();
// Notes on their way between the notes, the archive and the trash folder: the card shows at once where it goes (id → that
// path) while the cloud work runs, and cannot be opened, chosen or moved again until it is there (design A15, reparatie 1).
const moving = new Map();
let momentRequest = 0;
const moments = new Map();
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('jotdrop-cloud-v1', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('values');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(new Error('Browser storage is unavailable. Enable site storage to keep encrypted drafts.'));
});

async function store(action, key, value) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('values', action === 'get' || action === 'entries' ? 'readonly' : 'readwrite');
    const values = transaction.objectStore('values');
    let result;
    if (action === 'entries') {
      result = [];
      const request = values.openCursor();
      request.onsuccess = () => {
        const entry = request.result;
        if (entry) {
          if (String(entry.key).startsWith(key)) result.push([entry.key, entry.value]);
          entry.continue();
        }
      };
    } else if (action === 'queue' || action === 'ack') {
      const request = values.get(key);
      request.onsuccess = () => {
        const latest = request.result;
        // Compare and mutate together: a newer draft must survive an older receipt.
        if (action === 'queue') {
          value.prepared.baseRevision = latest?.prepared.baseRevision ?? value.prepared.baseRevision;
          values.put(value, key);
        } else {
          if (latest?.queueId === value.queueId) values.delete(key);
          else if (latest) {
            latest.prepared.baseRevision = value.revision;
            values.put(latest, key);
          }
          values.delete(key.replace('pending:', 'upload:'));
        }
      };
    } else if (action === 'replace') {
      // Only when the draft is still the one this was based on: a newer draft stays.
      const request = values.get(key);
      request.onsuccess = () => {
        result = request.result?.queueId === value.queueId;
        if (result) values.put(value.record, key);
      };
    } else if (action === 'delete' && Array.isArray(key)) {
      for (const item of key) values.delete(item);
    } else {
      const request = action === 'get' ? values.get(key) : action === 'put' ? values.put(value, key) : values.delete(key);
      request.onsuccess = () => { result = request.result; };
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(new Error('Could not save browser data. Keep this window open and download your changes.'));
    transaction.onabort = transaction.onerror;
  });
}

const cachePrefix = () => `cache:${client.credentials.vaultId}:`;
const pendingPrefix = () => `pending:${client.credentials.vaultId}:`;
const aad = (id) => `jotdrop:object:v1:${client.credentials.vaultId}:${id}`;
// What this browser keeps of a file: all of it, encrypted with the workspace key. The cloud gets a manifest and pieces.
async function sealFile(path, bytes, revision, modifiedAt = new Date().toISOString()) {
  const id = await objectId(client.credentials.vaultKey, path);
  return { id, baseRevision: revision, envelope: JSON.stringify(await encryptEnvelope(client.credentials.vaultKey, { path, content: bytesToBase64(bytes), modifiedAt }, aad(id))) };
}
// Plus is offered where a free limit is in the way, not as a standing button: at the start nobody notices
// the difference, and the trial works once per account (Eric, 27 Oct). The error says what happened, the offer what helps.
const filePlus = 'JotDrop Plus takes files up to 200 MB.';
let currentPlan, storageShare = 0, storageFilesShare = 0, plusReason = '', plusQuiet = false;
// Every new account starts with 14 days of Plus (Eric, 2 Nov 2026); the last 3 days say so, once per page.
const trialDaysLeft = (plan) => plan?.trialEnds ? Math.max(1, Math.ceil((Date.parse(plan.trialEnds) - Date.now()) / 86400000)) : 0;
function plusChoice() {
  if (!currentPlan) return undefined;
  if (currentPlan.name === 'plus') return currentPlan.trialEnds && currentPlan.checkout && !currentPlan.subscribed ? 'buy' : undefined;
  if (currentPlan.trialAvailable) return 'trial';
  return currentPlan.checkout && !currentPlan.subscribed ? 'buy' : undefined;
}
function showPlusNudge() {
  const nearlyFull = !plusQuiet && storageShare >= .8 ? `Your cloud storage is ${Math.round(storageShare * 100)}% full${storageFilesShare > .5 ? ', mostly with attached files' : ''}. JotDrop Plus has 10 GB and takes files up to 200 MB.` : '';
  const days = trialDaysLeft(currentPlan);
  const trialEnding = !plusQuiet && days && days <= 3 ? `Your JotDrop Plus trial ends in ${days === 1 ? '1 day' : `${days} days`}. After that you are on Free: nothing is deleted. Free has 250 MB, 30 days of history and sync on ${deviceCount(currentPlan.freeDevices)}. With more devices signed in, sync can go on hold on the others. We email you first, and their notes stay on them.` : '';
  const reason = plusReason || trialEnding || nearlyFull, choice = plusChoice();
  $('plus-nudge').hidden = !reason || !choice;
  $('plus-reason').textContent = reason;
  $('start-trial').hidden = choice !== 'trial';
  $('get-plus').hidden = choice !== 'buy';
}
function offerPlus(reason) { plusReason = reason; showPlusNudge(); }
const deviceCount = (count) => (count === 1 ? '1 device' : `${count} devices`);
const ALL_DEVICES = 'JotDrop Plus has no device limit.';
function fileTooLarge(text) { offerPlus(filePlus); return new Error(text); }
const errorText = (error) => {
  // The owner's plan and storage: a member cannot do anything about those.
  if (activeSpace && error?.code === 'storage-full') return 'The storage of this group is full. Your change stays on this browser and goes along as soon as there is room.';
  if (activeSpace && activeSpace.role !== 'owner' && error?.code === 'plus-required') return error.message;
  if (error?.code === 'storage-full') offerPlus('JotDrop Plus has 10 GB of cloud storage.');
  else if (error?.code === 'plus-required') offerPlus(error.status === 413 ? filePlus : 'JotDrop Plus keeps every version and deleted note.');
  else if (error?.code === 'device-limit') offerPlus(ALL_DEVICES);
  return errorMessage(error);
};
// This browser's device was signed out somewhere else: revoked on another device, replaced at the device limit, or
// signed out with a new password. Unlocking opens the same refused connection, so the way out is Log out, which then
// works with changes waiting (they can never go up from this device) and says what stays behind.
const SIGNED_OUT = 'This browser was signed out of your cloud. Log out and log in again to go on. Changes you made here stay encrypted on this browser and go up after you log in here again.';
let signedOut = false;
const errorMessage = (error) => activeSpace && error?.status === 401 ? 'You no longer have access to this group.' : error?.status === 401 ? SIGNED_OUT : error?.message || 'The operation failed. Your local files have not been changed.';
const message = (text = '') => { $('workspace-message').textContent = text; };

// Undo, like Keep: after archive, trash, restore or pin a toast offers Undo for 10 seconds. Only the last action, only on
// this browser, only while the toast shows. Each step puts one note back and says true, or leaves it alone and says false
// when the note changed since. Undo is a new, ordinary change; nothing is rewound.
const UNDO_MS = 10000, UNDONE_MS = 4000;
let toastTimer, undoSteps, undoGeneration;
// Counts every show and hide, so a move that ends late sees whether its "Moving…" is still the toast.
let toastVersion = 0;
/** `ms` 0: the toast stays until something replaces or hides it. */
function toast(text, steps, ms = steps ? UNDO_MS : UNDONE_MS) {
  clearTimeout(toastTimer);
  toastVersion++;
  undoSteps = steps;
  undoGeneration = generation;
  $('toast').replaceChildren(text);
  if (steps) $('toast').append(button('Undo', runUndo, 'toast-undo'));
  $('toast').hidden = false;
  if (ms) toastTimer = setTimeout(hideToast, ms);
}
function hideToast() {
  clearTimeout(toastTimer);
  toastVersion++;
  undoSteps = undefined;
  $('toast').hidden = true;
}
async function runUndo() {
  const steps = undoSteps, at = generation;
  hideToast();
  if (!steps || undoGeneration !== at) return;
  let undone = 0, failure;
  // What other devices changed in the meantime comes in first, so a step sees it and leaves that note alone.
  await syncAgain();
  if (generation !== at) return;
  // The last change first, so several notes go back in the order they came.
  for (const step of [...steps].reverse()) {
    try { if (await step()) undone++; } catch (error) { failure = error; }
  }
  if (generation !== at) return;
  render();
  // A newer action came in meanwhile: its own Undo stays in sight.
  if (undoSteps) return;
  const left = steps.length - undone;
  const why = failure ? errorText(failure) : `The ${undone ? 'other ' : ''}${left === 1 ? 'note' : 'notes'} changed.`;
  toast(left ? `${undone ? `${undone} of ${steps.length} undone.` : 'Could not undo.'} ${why}` : 'Undone', undefined, left ? UNDO_MS : UNDONE_MS);
}
// Undo works on what the cloud confirmed: a change still on its way goes up first. Without the cloud there is no Undo.
async function settled(id) {
  if (syncing) await syncing;
  if (files.get(id)?.pending) await syncAgain();
  if (files.get(id)?.pending) throw new Error('The cloud cannot be reached right now.');
  return files.get(id);
}
// A card action that can be undone: the toast says what happened once it did.
async function withUndo(text, action) {
  const undo = await action;
  if (undo) toast(text, [undo]);
}
// A move: the card is already in its new place, so "Moving…" shows while the cloud works, then the toast with Undo.
// Something newer in the toast keeps its place (Undo rule 3), and nothing offers Undo under an open note (rule 10).
async function whileMoving(text, action) {
  toast('Moving…', undefined, 0);
  const shown = toastVersion, at = generation;
  let undo;
  try { undo = await action; }
  catch (error) { if (toastVersion === shown) hideToast(); throw error; }
  if (toastVersion !== shown) return;
  // Locked or another group meanwhile: the move is gone from the board, so its "Moving…" goes too (A15, rule 7).
  if (undo && generation === at && !$('editor').open) toast(text, [undo]);
  else hideToast();
}
// What a move between notes, archive and trash does, said for one note or several.
function movedText(path, count = 1) {
  const notes = count === 1 ? 'Note' : `${count} notes`;
  return path.startsWith('notes/Archive/') ? `${notes} back in your notes` : path.startsWith('notes/Trash/') ? `${notes} restored` : `${notes} archived`;
}

function button(text, action, className) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  if (className) element.className = className;
  element.addEventListener('click', () => Promise.resolve().then(action).catch((error) => message(errorText(error))));
  return element;
}

// Lucide icons (ISC licence), the same set as the plugin's buttons.
const icons = {
  pin: '<path d="M12 17v5"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.56-2.5 5.56-5.55C21.97 6.01 17.46 2 12 2z"/>',
  tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  // A cabinet with two drawers, for the Paper drawer label.
  drawer: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 12h18"/><path d="M10 7.5h4"/><path d="M10 16.5h4"/>',
  // The three things the Paper drawer does, each with its own picture (never an emoji).
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  alarm: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/>',
};

// A paper card sits a little askew, always at the same angle for the same note.
const tiltAngles = [-0.6, -0.35, 0.3, 0.5, -0.15, 0.2];
function tiltFor(path) {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.codePointAt(0)) | 0;
  return `${tiltAngles[Math.abs(hash) % tiltAngles.length]}deg`;
}
const strikeLine = '<svg class="strike" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M1 6 C 18 2, 30 8, 50 5 S 82 3, 99 6"/></svg>';

function sealedStamp(elapsed) {
  const stamp = document.createElement('span');
  stamp.className = 'card-stamp';
  stamp.setAttribute('aria-hidden', 'true');
  stamp.innerHTML = `<svg viewBox="0 0 24 24">${icons.lock}</svg>Sealed`;
  stamp.style.animationDelay = `-${elapsed}ms`;
  stamp.addEventListener('animationend', () => stamp.remove());
  return stamp;
}

function iconButton(icon, label, action, className = '') {
  const element = button('', action, `icon-button ${className}`.trim());
  element.setAttribute('aria-label', label);
  element.title = label;
  element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>`;
  return element;
}

let taskBoxes = 0;

// One small popup menu at a time, closed by Escape, its own button, a press outside it or a choice.
let openMenu;
// The press that closes a menu does nothing else: no note opens, nothing is ticked or selected (#88).
let closingPress = false;
// The audio player on a card draws its speed menu and, on the desktop, its volume slider itself, so the page cannot see
// them (joplin #52). A player counts as open from a press on it until that press has done its job; the next press
// outside it only closes it, as for a menu.
let openPlayer;
document.addEventListener('pointerdown', (event) => {
  // A new render puts the player back on its card and takes its focus: then nothing is open any more.
  if (openPlayer && document.activeElement !== openPlayer) openPlayer = undefined;
  const player = Boolean(openPlayer) && !openPlayer.contains(event.target);
  closingPress = player || (Boolean(openMenu) && !openMenu.menu.contains(event.target) && !openMenu.anchor.contains(event.target));
  if (!closingPress) return;
  event.stopPropagation();
  closeMenu();
  if (player) openPlayer.blur();
}, true);
// Stopping the click is not enough: the press itself would focus a field, open a list or drag a card.
for (const type of ['mousedown', 'dragstart']) {
  document.addEventListener(type, (event) => {
    if (!closingPress) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}
// A drag by the browser that starts on the player leaves nothing open.
document.addEventListener('dragstart', () => { if (!closingPress) openPlayer?.blur(); }, true);
document.addEventListener('click', (event) => {
  // detail is 0 for a key or a script, which never belong to that press.
  if (!closingPress || !event.detail) return;
  closingPress = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
function closeMenu() {
  if (!openMenu) return;
  const { menu, anchor, onKey } = openMenu;
  openMenu = undefined;
  menu.remove();
  document.removeEventListener('keydown', onKey, true);
  if (anchor.isConnected) anchor.focus();
}

function showMenu(anchor, items) {
  const same = openMenu?.anchor === anchor;
  closeMenu();
  if (same) return;
  const menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    const entry = document.createElement('button');
    entry.type = 'button';
    entry.setAttribute('role', item.checked === undefined ? 'menuitem' : item.radio ? 'menuitemradio' : 'menuitemcheckbox');
    if (item.checked !== undefined) entry.setAttribute('aria-checked', String(item.checked));
    if (item.swatch) { const swatch = document.createElement('span'); swatch.className = `swatch note-${item.swatch}`; entry.append(swatch); }
    entry.append(item.label);
    if (item.checked) { const mark = document.createElement('span'); mark.className = 'menu-check'; mark.textContent = '✓'; mark.setAttribute('aria-hidden', 'true'); entry.append(mark); }
    entry.addEventListener('click', () => { closeMenu(); Promise.resolve().then(item.action).catch((error) => message(errorText(error))); });
    menu.append(entry);
  }
  // Inside an open dialog the menu must live in the dialog, or the modal hides it.
  (anchor.closest('dialog') || document.body).append(menu);
  const box = anchor.getBoundingClientRect(), size = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - size.width - 8))}px`;
  menu.style.top = `${box.bottom + size.height + 8 <= innerHeight ? box.bottom + 4 : Math.max(8, box.top - size.height - 4)}px`;
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); }
    else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      const entries = [...menu.children], index = entries.indexOf(document.activeElement);
      entries[(index + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length].focus();
      event.preventDefault();
    }
  };
  document.addEventListener('keydown', onKey, true);
  openMenu = { menu, anchor, onKey };
  menu.firstChild?.focus();
}

const colorNames = [['default', 'Default'], ['red', 'Red'], ['orange', 'Orange'], ['yellow', 'Yellow'], ['green', 'Cream'], ['teal', 'Slate blue'], ['blue', 'Blue'], ['purple', 'Purple'], ['pink', 'Pink'], ['brown', 'Brown'], ['gray', 'Gray']];

// Draws the server's QR rows ("1" = dark) as one SVG path, with the quiet zone scanners need.
function qrCode(rows) {
  const svgNs = 'http://www.w3.org/2000/svg', size = rows.length + 8, svg = document.createElementNS(svgNs, 'svg'), path = document.createElementNS(svgNs, 'path');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code for your authenticator app');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const background = document.createElementNS(svgNs, 'rect');
  background.setAttribute('width', size);
  background.setAttribute('height', size);
  background.setAttribute('fill', '#fff');
  path.setAttribute('d', rows.flatMap((row, y) => [...row].map((dark, x) => (dark === '1' ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join(''));
  path.setAttribute('fill', '#000');
  svg.append(background, path);
  return svg;
}

function paragraph(text, className) {
  const element = document.createElement('p');
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function noteText(file) { return decoder.decode(base64ToBytes(file.content)); }
function isMarkdown(path) { return /\.md$/i.test(path); }
function noteParts(text, path) {
  return noteSummary(text, path);
}
function noteTags(entry) {
  const parts = noteParts(noteText(entry.file), entry.file.path);
  return [...parts.tags, ...parts.inlineTags];
}

// Like the plugin and Android: the most used #tags as filter chips, the rest under "+N more";
// a note shows when it has any chosen tag. A chosen chip carries a ✓, not only a colour.
function renderTagFilter(tagCounts) {
  const bar = $('tag-filter');
  const toggle = (key) => { if (!selectedTags.delete(key)) selectedTags.add(key); render(); };
  const top = [...tagCounts].sort((a, b) => b[1].count - a[1].count || a[1].tag.localeCompare(b[1].tag)).slice(0, 8).map(([key]) => key);
  const shown = [...top, ...[...selectedTags].filter((key) => !top.includes(key)).sort()];
  bar.replaceChildren(...shown.map((key) => {
    const chip = button(`#${tagCounts.get(key).tag}`, () => toggle(key), 'filter-chip');
    chip.setAttribute('aria-pressed', String(selectedTags.has(key)));
    if (selectedTags.has(key)) { const mark = document.createElement('span'); mark.textContent = '✓ '; mark.setAttribute('aria-hidden', 'true'); chip.prepend(mark); }
    return chip;
  }));
  if (tagCounts.size > shown.length) {
    const more = button(`+${tagCounts.size - shown.length} more`, () => showMenu(more, [...tagCounts].sort((a, b) => a[1].tag.localeCompare(b[1].tag))
      .map(([key, { tag, count }]) => ({ label: `#${tag} (${count})`, checked: selectedTags.has(key), action: () => toggle(key) }))), 'filter-chip');
    bar.append(more);
  }
  if (selectedTags.size) bar.append(button('Clear filter', () => { selectedTags.clear(); render(); }, 'filter-clear'));
  bar.hidden = !tagCounts.size;
}

function download(bytes, filename, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.split('/').pop();
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Photos and sounds shown on the card: the image and audio kinds of cloud/shared/filekinds.json (filekinds-parity.test.mjs keeps them equal).
const MEDIA_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', '3gp': 'audio/3gpp', amr: 'audio/amr', webm: 'audio/webm' };
function mediaType(path) {
  return MEDIA_TYPES[path.split('.').pop().toLowerCase()];
}

// Any other file in a note (a PDF, a document) shows as a chip with its name and size, and a click downloads it (Eric, 3 Nov).
function sizeText(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : `${Math.max(1, Math.ceil(bytes / 1024))} KiB`; }
function contentBytes(content) { return Math.floor(content.length * 3 / 4) - (content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0); }
function fileChip(attachment) {
  const name = attachment.file.path.split('/').pop(), size = sizeText(contentBytes(attachment.file.content));
  const chip = button(`${name} · ${size}`, () => download(base64ToBytes(attachment.file.content), name), 'file-chip');
  chip.title = `Download ${name}`;
  chip.setAttribute('aria-label', `Download ${name}, ${size}`);
  return chip;
}
function appendFileChips(card, attachments) {
  if (!attachments.length) return;
  const row = document.createElement('div');
  row.className = 'file-chips';
  row.append(...attachments.map(fileChip));
  card.append(row);
}

// Like the plugin and Android: up to three links as chips with the site's name, the rest as "+N".
const LINK_CHIPS_VISIBLE = 3, CARD_CHIPS_VISIBLE = 4;
function appendLinkChips(card, urls, owner) {
  if (!urls.length) return;
  const row = document.createElement('div');
  row.className = 'link-chips';
  for (const url of urls.slice(0, LINK_CHIPS_VISIBLE)) {
    const chip = document.createElement('a');
    chip.className = 'link-chip';
    chip.href = url;
    chip.target = '_blank';
    chip.rel = 'noopener noreferrer';
    chip.title = url;
    chip.textContent = urlHost(url);
    // A chip opens its link, not the note; while selecting, it selects the card like the rest of it.
    chip.addEventListener('click', (event) => {
      if (selectedIds.size && selectableIds.has(owner)) event.preventDefault();
      else event.stopPropagation();
    });
    row.append(chip);
  }
  if (urls.length > LINK_CHIPS_VISIBLE) {
    const more = document.createElement('span');
    more.className = 'link-more';
    more.textContent = `+${urls.length - LINK_CHIPS_VISIBLE}`;
    more.title = 'More links in this note';
    row.append(more);
  }
  card.append(row);
}

function appendMedia(card, entry, owner, alt = '') {
  const type = mediaType(entry.file.path);
  if (!type || entry.deleted) return;
  const key = `${owner}\n${entry.id}`;
  let kept = media.get(key);
  if (kept?.entry !== entry || kept.alt !== alt) {
    if (kept) URL.revokeObjectURL(kept.url);
    const url = URL.createObjectURL(new Blob([base64ToBytes(entry.file.content)], { type }));
    const element = document.createElement(type.startsWith('image/') ? 'img' : 'audio');
    element.src = url;
    element.dataset.id = entry.id;
    if (element.tagName === 'IMG') { element.alt = alt || entry.file.path.split('/').pop(); element.loading = 'lazy'; }
    else { element.controls = true; element.preload = 'none'; element.setAttribute('aria-label', alt || entry.file.path.split('/').pop()); watchPlayer(element); }
    kept = { entry, alt, url, element };
    media.set(key, kept);
  }
  shownMedia.add(key);
  card.append(kept.element);
}

// The player keeps presses on its controls to itself: the page only sees it take the focus. Keyboard focus is left out,
// it opens nothing by itself. Play, pause, a new speed or a seek mean the press did its job and nothing stays open; the
// player lets go of the focus then, so the next press on it takes the focus again and counts. A volume change leaves the
// desktop slider out; without a mouse there is no slider (joplin #52).
function watchPlayer(audio) {
  audio.addEventListener('focus', () => { if (!audio.matches(':focus-visible')) openPlayer = audio; });
  const done = () => {
    if (openPlayer !== audio) return;
    openPlayer = undefined;
    audio.blur();
  };
  for (const type of ['play', 'ratechange', 'seeked', 'blur']) audio.addEventListener(type, done);
  audio.addEventListener('pause', () => { if (!audio.ended) done(); });
  audio.addEventListener('volumechange', () => { if (!matchMedia('(hover: hover)').matches) done(); });
}

// Photos and recordings no card shows any more let go of their memory.
function releaseMedia(all = false) {
  for (const [key, kept] of media) if (all || !shownMedia.has(key)) { URL.revokeObjectURL(kept.url); media.delete(key); }
  shownMedia.clear();
}

// The files a note links to that this cloud holds, once each, in the note's own order.
function noteAttachments(entry, parts, available) {
  const paths = available.map((item) => item.file.path), found = [];
  for (const target of parts.body.matchAll(/!\[\[([^\]]+)\]\]|!?\[[^\]]*\]\(([^)]+)\)/g)) {
    const path = attachmentPath(target[1] || target[2], entry.file.path, paths);
    const attachment = available.find((item) => item.file.path === path);
    if (attachment && !found.includes(attachment)) found.push(attachment);
  }
  return found;
}

// Like the plugin's lightbox: a photo opens large, with its note and a download.
let photoShown;
function showPhoto(attachment, note) {
  if (photoShown) URL.revokeObjectURL(photoShown.url);
  const bytes = base64ToBytes(attachment.file.content);
  const url = URL.createObjectURL(new Blob([bytes], { type: mediaType(attachment.file.path) }));
  const name = attachment.file.path.split('/').pop();
  // A JotDrop drawing (its lines travel inside the PNG) opens again to draw on, from the note that shows it.
  const drawing = isDrawingName(name) ? readDrawing(bytes) : null;
  photoShown = { attachment, note, url, drawing };
  $('photo-title').textContent = name;
  $('photo-large').src = url;
  $('photo-large').alt = name;
  $('photo-open-note').hidden = !note || note.deleted || Boolean(moment) || $('editor').open;
  $('photo-edit-drawing').hidden = !drawing || Boolean(moment) || readOnlyHere() || !($('editor').open || (note && !note.deleted));
  if (!$('photo-viewer').open) $('photo-viewer').showModal();
}
$('close-photo').addEventListener('click', () => $('photo-viewer').close());
$('photo-download').addEventListener('click', () => download(base64ToBytes(photoShown.attachment.file.content), photoShown.attachment.file.path));
$('photo-open-note').addEventListener('click', () => {
  const note = files.get(photoShown.note.id);
  $('photo-viewer').close();
  if (note && !note.deleted) openEditor(note);
});
$('photo-edit-drawing').addEventListener('click', () => {
  const { attachment, note, drawing } = photoShown;
  $('photo-viewer').close();
  if (!$('editor').open) {
    const current = note && files.get(note.id);
    if (!current || current.deleted) return;
    openEditor(current);
  }
  openDrawing(drawing, attachment.file.path);
});
$('photo-viewer').addEventListener('close', () => {
  $('photo-large').removeAttribute('src');
  if (photoShown) URL.revokeObjectURL(photoShown.url);
  photoShown = undefined;
});

// Drawing, for everyone (Eric, 2 Nov): the shared editor in a dialog over the note editor. Saving always makes a NEW
// file, drawing-<date time>.png, kept like a photo; editing an existing drawing points the note at the new file and
// leaves the earlier picture as it was, exactly like Android.
let drawingEditor;
function closeDrawing() {
  $('drawing-dialog').close();
  drawingEditor?.element.remove();
  drawingEditor = undefined;
}
function openDrawing(initial, replaces) {
  if (!$('editor').open || drawingEditor) return;
  drawingEditor = createDrawingEditor({
    initial,
    confirm: async (text) => confirm(text),
    onCancel: closeDrawing,
    onSave: async ({ png }) => {
      if (png.length > maxFileBytes) throw fileTooLarge(`This drawing is larger than ${maxFileText()}, your plan's maximum per file.`);
      const path = `attachments/${drawingFileName()}`;
      await queueFile(path, png);
      if (!$('editor').open) return;
      const text = $('note-content').value;
      const replaced = replaces ? replaceAttachment(text, $('note-path').value, replaces, path) : text;
      if (replaced !== text) { $('note-content').value = replaced; syncSimple(); refreshProperties(); }
      else appendToNote(text.trim() ? `

![[${path.split('/').pop()}]]
` : `# Drawing

![[${path.split('/').pop()}]]
`);
      $('editor-message').textContent = 'Drawing kept as an encrypted attachment. Select Save note to keep it in this note.';
      closeDrawing();
    },
  });
  $('drawing-dialog').replaceChildren(drawingEditor.element);
  $('drawing-dialog').showModal();
}
$('drawing-dialog').addEventListener('cancel', (event) => { event.preventDefault(); void drawingEditor?.close(); });
$('add-drawing').addEventListener('click', () => openDrawing());

// Any file in a note (Eric, 3 Nov): kept encrypted in attachments/ like a photo and linked as ![[name]], the embed that
// Obsidian, Android and the import use. A name that is taken by other bytes gets the next number, like the import.
async function keepAttachment(original, bytes) {
  const base = original.replace(/[\\/:?#^|[\]\x00-\x1f]/g, '_').trim() || 'file';
  const dot = base.lastIndexOf('.') > 0 ? base.lastIndexOf('.') : base.length;
  const find = (path) => [...files.values()].find((entry) => entry.file.path === path);
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base.slice(0, dot)} ${n}${base.slice(dot)}`;
    const current = find(`attachments/${name}`);
    if (current && !current.deleted && current.file.content !== bytesToBase64(bytes)) continue;
    if (!current || current.deleted) await queueFile(`attachments/${name}`, bytes, current?.revision);
    return name;
  }
}
// Files from the picker, a drop or a paste go in the same way: every size is checked before anything is uploaded.
async function keepAttachments(picked, wanted = () => true) {
  for (const file of picked) if (file.size > maxFileBytes) throw fileTooLarge(`"${file.name}" is larger than ${maxFileText()}, your plan's maximum per file. It has not been uploaded.`);
  const names = [];
  for (const file of picked) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!wanted()) return names;
    names.push(await keepAttachment(file.name, bytes));
  }
  return names;
}
// The line that links an attachment: the first file in an empty note also gives it its title.
function embedSuffix(hasText, name) {
  const stem = name.slice(0, name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length);
  return hasText ? `\n\n![[${name}]]\n` : `# ${stem}\n\n![[${name}]]\n`;
}
async function attachToEditor(picked) {
  if (!picked.length) return;
  try {
    const names = await keepAttachments(picked, () => $('editor').open);
    if (!$('editor').open) return;
    for (const name of names) appendToNote(embedSuffix($('note-content').value.trim(), name));
    $('editor-message').textContent = `${picked.length === 1 ? 'File' : 'Files'} kept as encrypted attachments. Select Save note to keep ${picked.length === 1 ? 'it' : 'them'} in this note.`;
  } catch (error) { $('editor-message').textContent = errorText(error); }
}
$('attach-file').addEventListener('change', () => {
  const picked = [...$('attach-file').files];
  $('attach-file').value = '';
  return attachToEditor(picked);
});

// "Attach file…" in a card's menu, or a file dropped on the card: the file is kept and linked in the note without opening it.
async function attachToCard(entry, picked) {
  if (!picked.length) return;
  if (readOnlyHere() || moment) throw new Error(onHold ? HOLD_READ_ONLY : 'This note is read-only here.');
  const names = await keepAttachments(picked);
  const latest = files.get(entry.id);
  if (!latest || latest.deleted) throw new Error('This note is no longer available. The files are kept in Files.');
  let text = noteText(latest.file);
  for (const name of names) text = text.trimEnd() + embedSuffix(text.trim(), name);
  await queueFile(latest.file.path, encoder.encode(text), latest.revision);
  message(names.length === 1 ? `Attached ${names[0]}. It is encrypted like your notes.` : `Attached ${names.length} files. They are encrypted like your notes.`);
}
let attachTarget;
function chooseCardFiles(entry) { attachTarget = entry; $('card-attach-file').click(); }
$('card-attach-file').addEventListener('change', () => {
  const picked = [...$('card-attach-file').files], entry = attachTarget;
  $('card-attach-file').value = '';
  attachTarget = undefined;
  if (entry) attachToCard(entry, picked).catch((error) => message(errorText(error)));
});

// Dragging files over a card or the editor: a dashed edge and words, not only a colour (Eric is colour blind).
const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');
function fileDropTarget(element, attach) {
  element.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    element.classList.add('is-file-target');
  });
  element.addEventListener('dragleave', (event) => { if (!element.contains(event.relatedTarget)) element.classList.remove('is-file-target'); });
  element.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    element.classList.remove('is-file-target');
    attach([...event.dataTransfer.files]);
  });
}
fileDropTarget($('editor'), attachToEditor);
// A pasted screenshot is a file; text pasted from elsewhere stays text, even when it brings a picture along.
$('editor').addEventListener('paste', (event) => {
  const pasted = [...(event.clipboardData?.files || [])];
  if (!pasted.length || [...event.clipboardData.types].includes('text/plain')) return;
  event.preventDefault();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  void attachToEditor(pasted.map((file) => /^image\.\w+$/i.test(file.name) ? new File([file], `Pasted ${stamp}.${file.name.split('.').pop()}`, { type: file.type }) : file));
});

// The editor shows the note's photos and recordings above the text, like the plugin; a photo opens large.
let editorMediaUrls = [];
function renderNoteMedia(entry) {
  for (const url of editorMediaUrls) URL.revokeObjectURL(url);
  editorMediaUrls = [];
  const strip = $('note-media');
  strip.replaceChildren();
  const markdown = Boolean(entry) && isMarkdown(entry.file.path);
  const available = markdown ? [...files.values()].filter((item) => !item.deleted && !isMarkdown(item.file.path)) : [];
  const shown = markdown ? noteAttachments(entry, noteParts(noteText(entry.file), entry.file.path), available) : [];
  for (const attachment of shown) {
    const type = mediaType(attachment.file.path), name = attachment.file.path.split('/').pop();
    if (!type) { strip.append(fileChip(attachment)); continue; }
    const url = URL.createObjectURL(new Blob([base64ToBytes(attachment.file.content)], { type }));
    editorMediaUrls.push(url);
    if (type.startsWith('image/')) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'note-media-photo';
      open.setAttribute('aria-label', `Show photo ${name}`);
      const image = document.createElement('img');
      image.src = url;
      image.alt = '';
      open.append(image);
      open.addEventListener('click', () => showPhoto(attachment));
      strip.append(open);
    } else {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.src = url;
      audio.setAttribute('aria-label', name);
      strip.append(audio);
    }
  }
  strip.hidden = !shown.length;
}

// Masonry like Keep: each grid child spans as many 8px rows as its height needs, so
// short cards pack under each other while the DOM (and reading) order stays row-wise.
const gridSpans = new ResizeObserver((entries) => {
  // offsetHeight, not the bounding box: a tilted card is not taller, and straightening it on hover must not move it.
  for (const { target } of entries) target.style.gridRowEnd = `span ${Math.ceil((target.offsetHeight + 16) / 8)}`;
});

// The cards of the view in manual order, with the ones a search or filter hides; undefined where cards do not move.
let manualOrder;
let renderLater;

function render() {
  // A press or a drag keeps the card it began on: the board is drawn again once it is over, as on the Joplin board.
  // Never at the release itself: the click that follows must still find its card.
  clearTimeout(renderLater);
  if (cardDragging.busy()) { renderLater = setTimeout(render, 100); return; }
  closeMenu();
  // Another workspace or group: an Undo from before belongs to notes that are no longer shown.
  if (undoSteps && undoGeneration !== generation) hideToast();
  // Notes changed in two places stay in sight until a version is chosen.
  $('resolve-now').hidden = ![...files.values()].some((entry) => entry.conflict);
  // The rebuilt cards keep what the pointer, the keyboard and the grid had: a tick or a sync never blinks or reflows the screen.
  const shownCards = [...$('items').querySelectorAll('.note-card')];
  const hovered = shownCards.find((card) => card.matches(':hover, .is-hovered'))?.dataset.path;
  const focusedCard = document.activeElement?.closest('#items .note-card');
  const focused = focusedCard && { path: focusedCard.dataset.path, index: [...focusedCard.querySelectorAll('button, input, audio')].indexOf(document.activeElement) };
  const spans = new Map(shownCards.map((card) => [card.dataset.path, card.style.gridRowEnd]));
  let refocus;
  gridSpans.disconnect();
  for (const preview of cardPreviews) preview.destroy();
  cardPreviews.length = 0;
  $('items').replaceChildren();
  $('items').hidden = view === 'devices';
  $('devices-panel').hidden = view !== 'devices';
  $('tag-filter').hidden = true;
  $('selection-bar').hidden = true;
  const labelName = renderLabelList();
  renderSpaceList();
  renderSpacePanel();
  $('time-machine').hidden = $('import-label').hidden = Boolean(activeSpace);
  document.querySelector('.sidebar-labels').hidden = $('drawer-nav').hidden = Boolean(activeSpace);
  const descriptions = {
    notes: labelFilter ? [labelName, isPaperDrawer(labelFilter) ? INTRO.lead : 'Notes with this label.'] : ['Notes', 'psst, only you can read these'],
    archive: ['Archive', 'Kept notes, out of your everyday list.'],
    files: ['Files', 'Images, recordings, and the files you choose to keep.'],
    trash: ['Trash', 'Deleted files stay recoverable until you delete them forever. Restoring adds a new cloud version.'],
    devices: ['Devices & recovery', 'You control which devices can access this workspace.'],
  };
  $('view-title').textContent = activeSpace ? spaceName(activeSpace) : descriptions[view][0];
  $('view-description').textContent = activeSpace ? `${sharedWith(activeSpace)}. The server cannot read these.` : descriptions[view][1];
  if (!activeSpace) $('note-count').textContent = String([...files.values()].filter((entry) => !entry.deleted && isMarkdown(entry.file.path) && !isSpacePath(entry.file.path) && !/^notes\/(Archive|Trash)\//.test(entry.file.path)).length);
  if (view === 'devices') {
    onPlainBoard = false;
    renderPhoneCard();
    return releaseMedia();
  }
  const source = moment ? moment.files : files;
  const query = $('search').value.toLowerCase().trim();
  // Where the board puts a note: a note on its way shows where it goes (A15); its content stays its own.
  const placed = (entry) => (!moment && moving.get(entry.id)) || entry.file.path;
  const inView = (entry) => {
    const path = placed(entry);
    // What "Delete forever" left is only there so other devices see the note as deleted.
    if (entry.purged || isSpacePath(path)) return false;
    if (view === 'trash' ? !entry.deleted && !path.startsWith('notes/Trash/') : entry.deleted) return false;
    if (view === 'notes' && !isMarkdown(path)) return false;
    if (view === 'archive' && (!isMarkdown(path) || !path.startsWith('notes/Archive/'))) return false;
    if (view === 'notes' && /^notes\/(Archive|Trash)\//.test(path)) return false;
    return !(view === 'files' && isMarkdown(path));
  };
  // Like Keep: a label also shows its archived notes, last, under "Archive" (design archief-blijft-in-label, R1/R2).
  const inLabelArchive = (entry) => view === 'notes' && Boolean(labelFilter) && !activeSpace && !entry.deleted && !entry.purged
    && isMarkdown(entry.file.path) && placed(entry).startsWith('notes/Archive/') && inLabel(noteParts(noteText(entry.file), entry.file.path).labels);
  // Tags of the notes in this view; a chosen tag that no longer occurs stops filtering.
  const tagCounts = new Map();
  for (const entry of source.values()) if ((inView(entry) || inLabelArchive(entry)) && isMarkdown(entry.file.path)) for (const tag of noteTags(entry)) {
    const known = tagCounts.get(tag.toLowerCase());
    tagCounts.set(tag.toLowerCase(), { tag: known?.tag || tag, count: (known?.count || 0) + 1 });
  }
  for (const key of selectedTags) if (!tagCounts.has(key)) selectedTags.delete(key);
  renderTagFilter(tagCounts);
  const compare = (a, b) => {
    const left = isMarkdown(a.file.path) ? noteParts(noteText(a.file), a.file.path) : {};
    const right = isMarkdown(b.file.path) ? noteParts(noteText(b.file), b.file.path) : {};
    const pinned = Number(Boolean(right.pinned)) - Number(Boolean(left.pinned));
    if (pinned) return pinned;
    if ($('sort').value === 'title') return (left.title || a.file.path).localeCompare(right.title || b.file.path);
    // Like the plugin and Android: a card keeps its place until it is dragged; the filename settles a tie.
    if ($('sort').value === 'manual') return manualRank(left.order, a.file.path) - manualRank(right.order, b.file.path) || a.file.path.split('/').pop().localeCompare(b.file.path.split('/').pop());
    const modified = String(b.file.modifiedAt).localeCompare(String(a.file.modifiedAt));
    return $('sort').value === 'oldest' ? -modified : modified;
  };
  const found = [...source.values()].filter((entry) => {
    if (!inView(entry) && !inLabelArchive(entry)) return false;
    if (movingAway.has(entry.file.path)) return false;
    if (selectedTags.size && !(isMarkdown(entry.file.path) && noteTags(entry).some((tag) => selectedTags.has(tag.toLowerCase())))) return false;
    if (labelFilter && (!isMarkdown(entry.file.path) || !inLabel(noteParts(noteText(entry.file), entry.file.path).labels))) return false;
    return !query || entry.file.path.toLowerCase().includes(query) || (isMarkdown(entry.file.path) && noteText(entry.file).toLowerCase().includes(query));
  }).sort(compare);
  // The view's own notes on top, as before; a label's archived notes below them, in the archive's order.
  const matching = found.filter((entry) => !inLabelArchive(entry));
  const archivedHere = found.filter(inLabelArchive);
  const shown = [...matching, ...archivedHere];
  // Dragging counts the notes a search or filter hides too, so clearing it never reshuffles them.
  const draggable = $('sort').value === 'manual' && !moment && !activeSpace && (view === 'notes' || view === 'archive');
  manualOrder = draggable ? () => [...source.values()].filter((entry) => inView(entry) && isMarkdown(entry.file.path)).sort(compare) : undefined;
  renderPaperTip(view === 'notes' && !activeSpace && isPaperDrawer(labelFilter) && shown.length > 0);
  onPlainBoard = view === 'notes' && !activeSpace && !labelFilter && !query && !selectedTags.size && !moment && shown.length > 0;
  renderPhoneCard();
  // Only archived notes in a label: they show under their heading, without an empty message (R6).
  if (!shown.length && view === 'notes' && isPaperDrawer(labelFilter) && !query && !selectedTags.size) $('items').append(paperIntro());
  else if (!shown.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const heading = document.createElement('h2');
    heading.textContent = query ? 'No matching files' : labelFilter ? 'No notes with this label yet' : view === 'trash' ? 'Nothing in the trash' : view === 'files' ? 'A place for your attachments' : 'Room for your next thought';
    empty.append(heading, paragraph(query ? 'Try a different word or filename.' : labelFilter ? 'Give a note this label with the label button on its card or in the editor.' : view === 'notes' ? 'Create a note or upload a Markdown file. Existing notes on your computer are never imported automatically.' : view === 'files' ? `Upload an image, recording, or document, up to ${maxFileText()} each.` : view === 'archive' ? 'Notes you archive will appear here.' : 'Files you move to trash will appear here.'));
    if (view === 'notes' && !query && !labelFilter) {
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      // A drawn arrow up to the New note button.
      hint.innerHTML = '<svg viewBox="0 0 64 44" aria-hidden="true"><path d="M58 38C40 40 20 32 12 8"/><path d="M5 17l7-9 8 8"/></svg>';
      hint.append('jot the first one with New note');
      empty.append(hint);
    }
    $('items').append(empty);
  }
  // Previous/Next in the editor step over a note on its way (A15).
  navOrder = shown.filter((entry) => !entry.deleted && isMarkdown(entry.file.path) && !moving.has(entry.id)).map((entry) => entry.id);
  // Like Keep: notes can be chosen together; a note that left this view is no longer chosen. In a label both parts (R7).
  selectableIds = new Set(moment || view === 'files' || activeSpace ? [] : shown.filter((entry) => isMarkdown(entry.file.path) && !moving.has(entry.id)).map((entry) => entry.id));
  for (const id of selectedIds) if (!selectableIds.has(id)) selectedIds.delete(id);
  renderSelectionBar();
  // "Pinned" and "Others" are for the top part only: a pinned note under "Archive" makes no heading.
  const sections = view === 'notes' && matching.some((entry) => isMarkdown(entry.file.path) && noteParts(noteText(entry.file), entry.file.path).pinned);
  let section, archiveHeading = false;
  for (const entry of shown) {
    // Per card, not per view: a label shows archived cards too. A note thrown away from the archive is not one.
    const archivedCard = !entry.deleted && placed(entry).startsWith('notes/Archive/');
    const labelArchive = archivedCard && view === 'notes';
    // On its way (A15): no buttons, no choosing, no opening, until the cloud has it where it shows.
    const inTransit = !moment && moving.has(entry.id);
    const card = document.createElement('article');
    const waiting = entry.pending && !(Date.now() - entry.queuedAt < QUIET_PENDING_MS);
    card.className = `note-card${waiting ? ' is-pending' : ''}`;
    const title = document.createElement('h3');
    const markdown = isMarkdown(entry.file.path);
    const parts = markdown ? noteParts(noteText(entry.file), entry.file.path) : { title: entry.file.path.split('/').pop() };
    if (markdown) card.classList.add(`note-${parts.color}`);
    if (markdown && parts.pinned) card.classList.add('is-pinned');
    card.style.setProperty('--tilt', tiltFor(entry.file.path));
    // Only the paper is askew: turned text goes soft, so the words on it stay straight and sharp.
    const paper = document.createElement('span');
    paper.className = 'card-paper';
    // The tape of a pinned note lies on top of everything, also over a cover photo, and turns with the paper.
    const tape = document.createElement('span');
    tape.className = 'card-tape';
    card.append(paper, tape);
    if (sections && !labelArchive && section !== Boolean(parts.pinned)) {
      section = Boolean(parts.pinned);
      const heading = document.createElement('h2');
      heading.className = 'grid-section';
      heading.textContent = section ? 'Pinned' : 'Others';
      $('items').append(heading);
    }
    // A word, not a colour, marks where the archive part starts, as Keep has it (R1).
    if (labelArchive && !archiveHeading) {
      archiveHeading = true;
      const heading = document.createElement('h2');
      heading.className = 'grid-section';
      heading.textContent = 'Archive';
      $('items').append(heading);
    }
    title.textContent = markdown ? plainPreviewText(parts.title) : parts.title;
    // Like the plugin and Android: without a heading the first line is the title, and a list item also stays in the text.
    const bodyLines = markdown ? parts.body.split('\n') : [];
    const firstLine = bodyLines.findIndex((line) => line.trim() && !/^\s*(?:!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|<!--.*-->)\s*$/.test(line));
    const headed = markdown && /^#\s+.+$/m.test(parts.body);
    if (markdown && !headed && firstLine >= 0) {
      title.textContent = plainPreviewText(bodyLines[firstLine].trim().replace(/^[-*+][ \t]+(?:\[[ xX]\][ \t]*)?/, '').replace(/https?:\/\/[^\s)<>"']+/g, '').trim()) || parts.title;
    }
    // Every line reads from its own side: the first letter decides (design rtl-per-regel, part 3 and 7). Only a card
    // with right-to-left letters says so; any other card stays as it was.
    const titleSide = textDirection(title.textContent);
    if (titleSide === 'rtl') title.dir = 'rtl';
    const sides = markdown ? lineDirections(parts.body, titleSide || 'ltr') : [];
    const sided = sides.includes('rtl');
    card.append(title);
    if (markdown) {
      const fullText = noteText(entry.file);
      const bodyOffset = fullText.slice(0, fullText.length - parts.body.length).split('\n').length - 1;
      // Show the body in its own order: text as text, checklist lines only as checkboxes.
      const titleLine = /^\s*#\s+/.test(parts.body) ? bodyLines.findIndex((line) => line.trim())
        : !headed && firstLine >= 0 && !/^\s*[-*+][ \t]/.test(bodyLines[firstLine]) ? firstLine : -1;
      let text = [], fence, textSide;
      const previewRows = [];
      const preview = document.createElement('div');
      preview.className = 'compact-card-preview';
      card.append(preview);
      const available = [...source.values()].filter((item) => !item.deleted && !isMarkdown(item.file.path));
      const shownAsMedia = (target) => {
        const path = attachmentPath(target, entry.file.path, available.map((item) => item.file.path));
        return Boolean(path && mediaType(path) && available.some((item) => item.file.path === path));
      };
      // Media show below the text, so their links go; any other link shows only its label (Eric: no Markdown signs on a card).
      // A heading keeps its words without the # signs, like in Obsidian and on Android.
      const cardText = (value) => plainPreviewText(value.replace(/^\s{0,3}#{1,6}[ \t]+/gm, '').replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/g, '')
          .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_link, label, target) => (!/^https?:/i.test(target) && shownAsMedia(target) ? '' : label))
          .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_link, name, alias) => alias || name.replace(/#.*$/, ''))
          // A bare web address shows as a link chip below the text, like the plugin and Android.
          .replace(/https?:\/\/[^\s)<>"']+/g, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,;:!?])/g, '$1'))
          .replace(/\n{3,}/g, '\n\n').trim();
      const flush = () => {
        const value = cardText(text.join('\n'));
        if (value) previewRows.push({ text: value, dir: sided ? textSide : undefined });
        text = [];
      };
      // Rows in the note's own order (design kaarten-en-lijsten, part 5): a task with its box, a bullet or numbered line
      // with its level, a block of text, a table. Only tasks: a checklist card; tasks and other text: a mixed card, its
      // tasks with real boxes too. A table is a row of its own: a small real table (design opmaak-editor, part 9).
      const tables = new Map(blocks(parts.body).filter((run) => run.kind === 'table').map((run) => [run.fromLine, run]));
      // The card shows 3 levels; deeper items stay on the third.
      const levels = listLevels(parts.body).map((level) => Math.min(Math.max(level, 0), 2));
      let inTable = -1;
      parts.body.split('\n').forEach((line, bodyIndex) => {
        if (bodyIndex <= inTable) return;
        const table = tables.get(bodyIndex);
        if (table) {
          flush();
          previewRows.push({ table: parseTable(bodyLines.slice(table.fromLine, table.toLine + 1)) });
          inTable = table.toLine;
          return;
        }
        if (bodyIndex === titleLine) return;
        const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined; }
        const plainLine = !marker && !fence;
        const task = plainLine && /^\s*[-*+] \[([ xX])\] (.*)\r?$/.exec(line);
        const level = levels[bodyIndex];
        const dir = sided ? sides[bodyIndex] : undefined;
        // In the trash a tap opens the note, so a task there is a ☐/☑ line without a box.
        if (task && !entry.deleted) { flush(); previewRows.push({ task, bodyIndex, level, dir }); return; }
        if (task) { flush(); previewRows.push({ item: task[1] === ' ' ? '☐' : '☑', text: cardText(task[2]), level, dir }); return; }
        const prefix = plainLine ? linePrefix(line) : undefined;
        if (prefix?.kind === 'bullet' || prefix?.kind === 'ordered') {
          flush();
          previewRows.push({ item: prefix.kind === 'bullet' ? '•' : `${prefix.number}${prefix.delimiter}`, text: cardText(line.replace(/\r$/, '').slice(prefix.markTo)), level, dir });
          return;
        }
        // Lines of one side stay one block of text; where the side changes, a new block starts.
        if (text.length && dir !== textSide) flush();
        textSide = dir;
        text.push(line.replace(/\r$/, ''));
      });
      flush();
      const isTask = (row) => Boolean(row.task), isMeta = (row) => tagOnly(row.text);
      const renderRow = (rowData) => {
        if (rowData.table) return cardTable(document, rowData.table, { plain: cardText });
        if (rowData.item) {
          const node = paragraph(rowData.text, 'note-preview list-row');
          // The sign in a part of its own, so it can hang in front of the words (style.css).
          const mark = document.createElement('span');
          mark.className = 'list-mark';
          mark.textContent = `${rowData.item} `;
          node.prepend(mark);
          node.dataset.level = String(rowData.level);
          if (rowData.dir) node.dir = rowData.dir;
          return node;
        }
        if (!rowData.task) {
          const node = paragraph(rowData.text, 'note-preview');
          if (rowData.dir) node.dir = rowData.dir;
          return node;
        }
        const { task, bodyIndex } = rowData;
        // Only the box ticks; the words open the note, like the rest of the card (#81).
        const row = document.createElement('div'); row.className = 'task-row';
        row.dataset.level = String(rowData.level);
        // On the row itself: the box, the tick area and the pen's stroke all follow its side.
        if (rowData.dir) row.dir = rowData.dir;
        const input = document.createElement('input'); input.type = 'checkbox'; input.checked = task[1] !== ' ';
        input.id = `task-box-${++taskBoxes}`;
        const tick = document.createElement('label'); tick.className = 'task-tick'; tick.htmlFor = input.id;
        input.setAttribute('aria-label', plainPreviewText(task[2]));
        input.disabled = entry.conflict || $('editor').open || Boolean(moment) || readOnlyHere() || inTransit;
        // Busy instead of disabled while saving: a disabled box loses keyboard focus.
        let saving = false;
        input.addEventListener('click', (event) => { if (saving) event.preventDefault(); });
        input.addEventListener('change', async () => {
          saving = true;
          const at = performance.now();
          justStruck = input.checked ? { key: `${entry.file.path}:${bodyIndex}`, at } : undefined;
          row.classList.toggle('just-struck', input.checked);
          try {
            const stale = () => { if (files.get(entry.id) !== entry) throw new Error('This checklist changed. Sync and try again.'); };
            stale();
            const before = noteText(entry.file), line = bodyOffset + bodyIndex;
            // The core ticks the task and, with "Move checked items to the bottom", moves it (design kaarten-en-lijsten,
            // part 6); a line only this card reads as a task is just ticked, as before.
            const edit = tickEdit(before, line, moveChecked);
            const after = edit ? before.slice(0, edit.from) + edit.insert + before.slice(edit.to) : toggleTask(before, line, input.checked);
            if (edit && edit.line !== line) {
              // The pen strikes the task in its own place first; then it moves.
              if (input.checked) await new Promise((resolve) => { setTimeout(resolve, Math.max(0, STRIKE_MS - (performance.now() - at))); });
              stale();
              if (justStruck) justStruck = { key: `${entry.file.path}:${edit.line - bodyOffset}`, at };
            }
            await queueFile(entry.file.path, encoder.encode(after), entry.revision);
          }
          catch (error) { input.checked = !input.checked; message(errorText(error)); }
          finally { saving = false; }
        });
        const label = document.createElement('span'); label.className = 'task-text';
        label.dataset.previewTaskText = '';
        label.append(plainPreviewText(task[2])); label.insertAdjacentHTML('beforeend', strikeLine);
        // Rendering never consumes the stroke: card measurements and re-renders continue it from the tick.
        const struckAgo = input.checked && justStruck?.key === `${entry.file.path}:${bodyIndex}` ? performance.now() - justStruck.at : Infinity;
        if (struckAgo < STRIKE_MS) { row.classList.add('just-struck'); row.style.setProperty('--strike-delay', `${-struckAgo}ms`); }
        row.append(input, label, tick);
        return row;
      };
      // The board waits while a card is pressed, so a card can be older than its note: the note opens as it is now.
      const openNote = () => {
        const now = files.get(entry.id);
        openEditor(now && !now.deleted ? now : entry);
      };
      const previewControl = cardPreview(preview, previewRows, {
        isTask, isMeta, render: renderRow, atomic: (row) => Boolean(row.table),
        isChecked: (row) => row.task[1] !== ' ', level: (row) => row.level,
        // A task ticked here keeps its place until the pen has struck it through.
        lingering: (row) => justStruck?.key === `${entry.file.path}:${row.bodyIndex}` ? Math.max(0, STRIKE_MS - (performance.now() - justStruck.at)) : 0,
        // "+3 more", "+3 checked items", or both in one line: "+5 more (3 checked)" (#41). A tap on it is a tap on the card.
        countLabel: (more, checked) => more && checked ? `+${more + checked} more (${checked} checked)`
          : more ? `+${more} more` : `+${checked} checked ${checked === 1 ? 'item' : 'items'}`,
        changed: () => {
          if (card.isConnected) card.style.gridRowEnd = `span ${Math.ceil((card.offsetHeight + 16) / 8)}`;
        },
      });
      cardPreviews.push(previewControl);
      card._fitPreview = previewControl.fit;
      if (!entry.deleted && !moment && !inTransit) card.classList.add('opens');
      // Like the plugin: in manual order a card moves by dragging (cardDrag, below), within its own group (pinned or not).
      // Not under a label's "Archive": those keep the archive's order (R8).
      if (draggable && !entry.deleted && !entry.conflict && !labelArchive && !inTransit) card.dataset.drag = parts.pinned ? 'pinned' : 'others';
      // Like the plugin and Android: pressing a card for half a second selects it.
      let pressed = false;
      card.addEventListener('pointerdown', (event) => {
        pressed = false;
        if (!selectableIds.has(entry.id) || event.button || event.target.closest('button, input, label, audio, a')) return;
        // Like Android: on a card that can move, a finger that holds still picks it up, and letting go without moving
        // selects it (cardDrag). Only once a note is selected does a long press select straight away.
        if (event.pointerType !== 'mouse' && card.dataset.drag && !selectedIds.size) return;
        clearTimeout(pressClock);
        pressClock = setTimeout(() => { pressed = true; toggleSelected(entry.id); }, 500);
      });
      for (const end of ['pointerup', 'pointerleave', 'pointercancel', 'dragstart']) card.addEventListener(end, () => clearTimeout(pressClock));
      card.addEventListener('contextmenu', (event) => { if (pressed) event.preventDefault(); });
      card.addEventListener('click', (event) => {
        if (pressed) { pressed = false; return; }
        if (event.target.closest('button, input, label, audio')) return;
        if (inTransit) message('This note is still moving.');
        else if (selectedIds.size && selectableIds.has(entry.id)) toggleSelected(entry.id);
        else if (!entry.deleted && !moment) openNote();
      });
      if (!entry.deleted && !moment && !readOnlyHere() && view !== 'trash' && !inTransit) fileDropTarget(card, (picked) => attachToCard(entry, picked).catch((error) => message(errorText(error))));
      if (selectableIds.has(entry.id)) {
        card.dataset.id = entry.id;
        card.append(iconButton('check', 'Select note', () => toggleSelected(entry.id), 'card-select'));
        markSelected(card, selectedIds.has(entry.id));
      }
      // Like the plugin: "Due" or "Overdue" in words with how far off it is, and the repeat beside it.
      const due = reminderBadge(parts.reminder);
      if (due) {
        const badge = paragraph(`${due.label} · ${due.relative}`, `card-reminder${due.overdue ? ' is-overdue' : ''}`);
        badge.title = 'Android sends the reminder after sync.';
        card.append(badge);
        const repeat = parts.reminder && repeatLabel(parts.repeat);
        if (repeat) card.append(paragraph(`🔁 ${repeat}`, 'card-repeat'));
      }
      // "Expires" or "Expired" in words with the date, so it never depends on colour.
      const expiry = expiresBadge(parts.expires);
      if (expiry) card.append(paragraph(`${expiry.expired ? '⚠' : '📄'} ${expiry.text}`, `card-expires${expiry.expired ? ' is-expired' : ''}`));
      // Like the plugin and Android: only the first photo shows, as the cover; a voice memo plays on the card.
      let photo = false;
      const documents = [];
      for (const attachment of noteAttachments(entry, parts, available)) {
        if (!mediaType(attachment.file.path)) { documents.push(attachment); continue; }
        if (mediaType(attachment.file.path).startsWith('image/')) { if (photo || !cardImages) continue; photo = true; }
        appendMedia(card, attachment, entry.id);
      }
      // Like Keep: a note's first photo is the cover, edge to edge on top of the card.
      const cover = card.querySelector(':scope > img');
      if (cover) { cover.classList.add('card-cover'); card.prepend(cover); }
      appendFileChips(card, documents);
    } else appendMedia(card, entry, entry.id);
    if (waiting) card.append(paragraph('Encrypted draft on this browser. Waiting for cloud.', 'note-meta'));
    if (entry.conflict) card.append(paragraph('Another device saved a different version. Review both before choosing.', 'message'));
    if (markdown) appendLinkChips(card, noteUrls(noteText(entry.file)), entry.id);
    if (markdown && activeSpace) card.append(paragraph(sharedWith(activeSpace), 'card-shared'));
    if (markdown && !activeSpace && liveLists.some((link) => link.path === entry.file.path)) card.append(button('Live list link', () => showLink(entry, 'list'), 'live-link-chip'));
    if (markdown) {
      // Labels first, then #tags; at most four on a card and the rest as "+N", which opens the note (Eric, 29 Oct).
      const chips = [...parts.labels.map((label) => button(label, () => showLabel(label.toLowerCase()), 'label-chip is-label')),
        ...[...parts.tags, ...parts.inlineTags].map((tag) => button(`#${tag}`, () => { selectedTags.add(tag.toLowerCase()); render(); }, 'label-chip'))];
      card.append(...chips.slice(0, CARD_CHIPS_VISIBLE));
      if (chips.length > CARD_CHIPS_VISIBLE) {
        const more = paragraph(`+${chips.length - CARD_CHIPS_VISIBLE}`, 'chip-more');
        more.title = 'More labels and tags in this note';
        card.append(more);
      }
    }
    // Like Android: when the note last changed.
    if (markdown && entry.file.modifiedAt) {
      const changed = paragraph(changedAgo(entry.file.modifiedAt), 'card-date');
      changed.title = new Date(entry.file.modifiedAt).toLocaleString();
      card.append(changed);
    }
    // Like the plugin: an archived note is a little paler.
    if (archivedCard) card.classList.add('is-archived');
    if (entry.conflict) card.append(button('Resolve now', () => reviewConflict(entry)));
    // Like Keep and the plugin: actions and file details show on hover or focus (always on touch).
    // An earlier moment is read-only; the time machine restores it as a whole.
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const save = () => download(base64ToBytes(entry.file.content), entry.file.path);
    // Only in the trash, and only for your own notes: a group's notes belong to everyone in it.
    const forever = view === 'trash' && !activeSpace ? button('Delete forever', () => purgeEntry(entry), 'danger') : undefined;
    if (entry.deleted) actions.append(button('Restore', () => withUndo('Note restored', restoreEntry(entry, entry.revision, false))), ...(forever ? [forever] : []));
    else if (markdown && view !== 'trash') {
      // The plugin's card bar: edit, color, labels, archive and a menu with the rest.
      // An archived card keeps the archive's buttons, also in a label: no pin (R3).
      if (view === 'notes' && !archivedCard && !moment && !activeSpace) {
        const pin = iconButton('pin', parts.pinned ? 'Unpin' : 'Pin', async () => {
          const was = Boolean(parts.pinned);
          justPinned = { path: entry.file.path, pinned: !was };
          await changeNote(entry, { pinned: was ? null : true });
          // Undo writes only `pinned`, back to what it was, while it is still what this tap made it.
          toast(was ? 'Note unpinned' : 'Note pinned', [async () => {
            const current = await settled(entry.id);
            if (!current || current.deleted || current.conflict || Boolean(noteParts(noteText(current.file), current.file.path).pinned) === was) return false;
            justPinned = { path: current.file.path, pinned: was };
            await changeNote(current, { pinned: was ? true : null });
            return true;
          }]);
        }, 'card-pin');
        pin.setAttribute('aria-pressed', String(Boolean(parts.pinned)));
        if (justPinned?.path === entry.file.path && justPinned.pinned === Boolean(parts.pinned)) {
          pin.classList.add('wiggling');
          if (parts.pinned) card.classList.add('just-pinned');
          justPinned = undefined;
        }
        card.append(pin);
        card.classList.add('has-pin');
      }
      const color = iconButton('palette', 'Color', () => showMenu(color, colorNames.map(([value, label]) => ({
        label, swatch: value, radio: true, checked: parts.color === value, action: () => changeNote(entry, { color: value === 'default' ? null : value }),
      }))));
      const labels = iconButton('tag', 'Labels', () => showMenu(labels, [
        ...allLabels().map((label) => ({ label, checked: parts.labels.some((own) => own.toLowerCase() === label.toLowerCase()), action: () => toggleLabel(entry, parts.labels, label) })),
        { label: 'New label…', action: () => { const label = prompt('Label name')?.trim(); if (label) { void queueLabelChange({ op: 'add', name: label, hard: true }); return toggleLabel(entry, parts.labels, label); } } },
      ]));
      const more = iconButton('more', 'More', () => showMenu(more, [
        { label: 'Download', action: save },
        ...(moment || readOnlyHere() ? [] : [{ label: 'Attach file…', action: () => chooseCardFiles(entry) }]),
        ...(activeSpace ? [{ label: activeSpace.frozen ? 'Copy to my notes' : 'Move to my notes', action: () => moveToOwn(entry) }] : view === 'notes' && !archivedCard ? [{ label: 'Share…', action: () => showShare(entry) }, ...(isMarkdown(entry.file.path) ? [{ label: 'Share by link…', action: () => showLink(entry) }, ...(hasChecklist(noteText(entry.file)) ? [{ label: 'Share list by link…', action: () => showLink(entry, 'list') }] : [])] : [])] : []),
        ...(moment ? [] : [{ label: 'Ask JotDrop about this note…', action: () => openAi({ entry }) }, { label: 'Summarize with AI', action: () => openAi({ entry, summarize: true }) }]),
        // Version 2: only on a card that has such a file, never on an earlier moment.
        ...(moment ? [] : aiFileActions(entry, readOnlyHere()).map(([label, kind]) => ({ label, action: () => openAi({ entry, kind }) }))),
        ...(readOnlyHere() ? [] : [{ label: 'Move to trash', action: () => withUndo('Note moved to trash', deleteEntry(entry, true, false)) }]),
      ]));
      if (activeSpace) actions.append(iconButton('pencil', 'Open note', () => openEditor(entry)), color, more);
      else actions.append(iconButton('pencil', 'Open note', () => openEditor(entry)), color, labels,
        iconButton('archive', archivedCard ? 'Unarchive' : 'Archive', () => whileMoving(movedText(entry.file.path), moveArchive(entry, false)), 'archive-note'), more);
    } else {
      if (markdown) actions.append(button('Open note', () => openEditor(entry)), button('Restore note', () => whileMoving(movedText(entry.file.path), moveArchive(entry, false)), 'archive-note'));
      actions.append(button('Download', save));
      if (!markdown) actions.append(button('Move to trash', () => withUndo('File moved to trash', deleteEntry(entry, true, false)), 'danger'));
      if (forever) actions.append(forever);
    }
    // A word, not only a look, says the card is on its way (Eric is colour-blind).
    if (inTransit) { card.classList.add('is-moving'); card.append(paragraph('Moving…', 'note-meta card-moving')); }
    else if (!moment) card.append(actions);
    // Path and confirmed revision stay out of sight: the editor shows the filename and version history.
    card.dataset.path = entry.file.path;
    if (!entry.pending) card.dataset.revision = entry.revision;
    // Only a card that was not on screen yet fades in; one that was stays as it is.
    if (spans.has(card.dataset.path)) card.classList.add('is-kept');
    const fresh = Date.now() - (freshNotes.get(card.dataset.path) ?? -Infinity) < FRESH_MS;
    if (fresh && !card.classList.contains('is-kept')) card.classList.add('is-dropped');
    // Never before the cloud has it: the stamp says the encrypted note is stored.
    if (fresh && !entry.pending) { freshNotes.delete(card.dataset.path); stamps.set(card.dataset.path, Date.now()); }
    const stamped = Date.now() - (stamps.get(card.dataset.path) ?? -Infinity);
    if (stamped < STAMP_MS) card.append(sealedStamp(stamped));
    else stamps.delete(card.dataset.path);
    if (spans.get(card.dataset.path)) card.style.gridRowEnd = spans.get(card.dataset.path);
    // Until the pointer moves, the card it rests on shows its buttons as before; then real hover takes over.
    if (card.dataset.path === hovered) card.classList.add('is-hovered');
    $('items').append(card);
    card._fitPreview?.();
    if (card.dataset.path === focused?.path) refocus = [...card.querySelectorAll('button, input, audio')][focused.index];
  }
  // Only once every card is back: focusing lays out the page, and a half-built list is shorter, so the browser would scroll up.
  refocus?.focus({ preventScroll: true });
  releaseMedia();
  for (const child of $('items').children) gridSpans.observe(child);
}

document.addEventListener('pointermove', () => { for (const card of $('items').querySelectorAll('.is-hovered')) card.classList.remove('is-hovered'); }, { passive: true });

// Classes in place of :has, which the Obsidian review counts as slow. A card with keyboard focus inside lifts.
let focusRingCard = null;
const markFocusRing = () => {
  const active = document.activeElement;
  const card = active?.matches(':focus-visible') ? active.parentElement?.closest('.note-card') ?? null : null;
  if (card === focusRingCard) return;
  focusRingCard?.classList.remove('has-focus-ring');
  card?.classList.add('has-focus-ring');
  focusRingCard = card;
};
for (const type of ['focusin', 'focusout', 'keydown']) document.addEventListener(type, () => queueMicrotask(markFocusRing), true);
// While a card or another window is open, the page behind it holds still (style.css).
const markOpenDialog = () => document.documentElement.classList.toggle('has-open-dialog', Boolean(document.querySelector('dialog[open]')));
new MutationObserver(markOpenDialog).observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ['open'] });
markOpenDialog();

$('items').addEventListener('click', (event) => {
  const image = event.target.closest('.note-card img');
  if (!image || selectedIds.size) return;
  const source = moment ? moment.files : files;
  const attachment = source.get(image.dataset.id);
  if (!attachment) return;
  event.stopPropagation();
  const path = image.closest('.note-card').dataset.path;
  showPhoto(attachment, isMarkdown(path) ? [...source.values()].find((entry) => entry.file.path === path) : undefined);
}, true);

// The half second after which a press selects its card. One clock for the board: picking a card up stops it.
let pressClock;

// Manual order (#177): a card is dragged onto another card and takes its place, with a mouse or a finger. The drag code
// is the Joplin board's, shared with the plugin.
const cardDragging = cardDrag({
  board: $('items'),
  card: (part) => {
    const card = part.closest('.note-card[data-drag]');
    return card && $('items').contains(card) ? card : null;
  },
  id: (card) => card.dataset.id,
  group: (card) => card.dataset.drag,
  // Not while notes are selected, and not with the press that only closes a menu or the player's own menu (#88,
  // joplin #52): that press does not reach the board as a pointer event, but it does as a touch.
  allowed: () => !selectedIds.size && !openMenu && !openPlayer && !closingPress,
  // As on the Joplin board: not by a tick box, the buttons under the card, the pin, the select button or the player.
  skip: (part) => Boolean(part.closest('input, label, audio, .card-actions, .card-pin, .card-select')),
  view: () => ({ scroller: document.scrollingElement, top: 0, bottom: window.innerHeight }),
  lifted: () => clearTimeout(pressClock),
  drop: (id, targetId) => {
    const moved = files.get(id), target = files.get(targetId), order = manualOrder?.();
    if (!moved || !target || !order) return;
    // The card takes the target's place: after it when it came from above, before it when it came from below.
    moveCard(moved, target, order.indexOf(moved) > order.indexOf(target), order).catch((error) => message(errorText(error)));
  },
  held: (id) => toggleSelected(id),
});

// Like the plugin: only the moved card gets a new `order`, unless no number fits between its neighbours; then its group is renumbered.
async function moveCard(moved, target, before, viewNotes) {
  const parts = (entry) => noteParts(noteText(entry.file), entry.file.path);
  const pinned = Boolean(parts(moved).pinned);
  const group = viewNotes.filter((entry) => entry !== moved && Boolean(parts(entry).pinned) === pinned);
  let index = group.indexOf(target);
  if (index < 0) return;
  if (!before) index++;
  const rank = (entry) => manualRank(parts(entry).order, entry.file.path);
  const order = betweenRank(index > 0 ? rank(group[index - 1]) : null, index < group.length ? rank(group[index]) : null);
  if (order !== null) return changeNote(moved, { order });
  group.splice(index, 0, moved);
  for (const [position, entry] of group.entries()) if (parts(entry).order !== position) await changeNote(entry, { order: position });
}

// Card actions write the same frontmatter as the editor, on the version shown.
async function changeNote(entry, changes) {
  if (files.get(entry.id) !== entry) throw new Error('This note changed. Sync and try again.');
  await queueFile(entry.file.path, encoder.encode(updateMetadata(noteText(entry.file), changes)), entry.revision);
}

// A note whose labels count (R6): every Markdown file, as the sidebar counted them before, except the trash folder and a
// group's folder.
const labelsCount = (path) => isMarkdown(path) && !path.startsWith('notes/Trash/') && !isSpacePath(path);
// The labels on those notes, from now, never from an earlier moment; `round` leaves out a version that conflicts.
function noteLabels(round = false) {
  const names = [];
  for (const entry of files.values()) if (!entry.deleted && !entry.purged && !(round && entry.conflict) && labelsCount(entry.file.path)) names.push(...noteParts(noteText(entry.file), entry.file.path).labels);
  return names;
}
// What the menus show (deel 5.4): the list with this browser's queue applied, then the labels on notes.
function allLabels() {
  const labels = new Map();
  for (const label of labelState ? visibleLabels(labelState.copy ?? emptyLabels(), labelState.queue, noteLabels()) : noteLabels()) if (!labels.has(label.toLowerCase())) labels.set(label.toLowerCase(), label);
  return [...labels.values()].sort((a, b) => a.localeCompare(b));
}

function markSelected(card, on) {
  card.classList.toggle('is-selected', on);
  card.querySelector('.card-select').setAttribute('aria-pressed', String(on));
}

function toggleSelected(id) {
  if (!selectedIds.delete(id)) selectedIds.add(id);
  for (const card of $('items').querySelectorAll('.note-card[data-id]')) if (card.dataset.id === id) markSelected(card, selectedIds.has(id));
  renderSelectionBar();
}

// A change made while a sync runs would otherwise wait for the next 30-second round.
async function syncAgain() {
  if (syncing) await syncing;
  await sync();
}

// One choice for all chosen notes, like the plugin and Android. A note that fails stays chosen and unchanged. What
// is chosen while this runs stays chosen too: each note leaves the choice on its own turn.
// With `done` (the toast text for that many notes) one Undo puts them all back.
// `moves` says which chosen notes move between the notes, the archive and the trash folder: those cards go to their new
// place at once and the toast says "Moving…" while the cloud takes them one by one (A15, rule 6).
async function runBulk(action, keepSelection = false, done, moves) {
  const ids = [...selectedIds], failed = [], steps = [];
  let shown;
  const at = generation;
  if (moves) {
    let count = 0;
    // A note that cannot go now stays where it is; its own turn below says why.
    for (const id of ids) {
      const entry = files.get(id);
      if (entry && moves(entry)) try { moving.set(id, moveTarget(entry)); count++; } catch { /* refused below */ }
    }
    if (count) { render(); toast(count === 1 ? 'Moving…' : `Moving ${count} notes…`, undefined, 0); shown = toastVersion; }
  }
  for (const id of ids) {
    try { const undo = await action(files.get(id)); if (done && undo) steps.push(undo); if (!keepSelection) selectedIds.delete(id); } catch { failed.push(id); }
    finally { moving.delete(id); }
  }
  // A card on its way is not chosen, so one that came back is chosen again here.
  if (!keepSelection) for (const id of failed) selectedIds.add(id);
  render();
  // After a move only while its "Moving…" is still the toast, and never under an open note (Undo rules 3 and 10).
  if (shown === undefined) { if (steps.length) toast(done(steps.length), steps); }
  else if (toastVersion === shown) {
    // Locked or another group meanwhile: "Moving…" goes, without an Undo for notes no longer shown (rule 7).
    if (steps.length && generation === at && !$('editor').open) toast(done(steps.length), steps);
    else hideToast();
  }
  await syncAgain();
  if (failed.length) message(`${failed.length} of ${ids.length} notes could not be changed. They stay selected; sync and try again.`);
}

function renderSelectionBar() {
  const bar = $('selection-bar');
  $('items').classList.toggle('selecting', selectedIds.size > 0);
  bar.hidden = !selectedIds.size;
  if (!selectedIds.size) return bar.replaceChildren();
  const chosen = [...selectedIds].map((id) => files.get(id));
  const count = selectedIds.size;
  const notes = `${count} ${count === 1 ? 'note' : 'notes'}`;
  const done = button('Done', () => { selectedIds.clear(); render(); });
  // Once everything is chosen the same spot offers the way back (Eric, 3 Nov).
  const everything = selectableIds.size > 0 && [...selectableIds].every((id) => selectedIds.has(id));
  const all = everything
    ? button('Deselect all', () => { selectedIds.clear(); render(); })
    : button('Select all', () => { for (const id of selectableIds) selectedIds.add(id); render(); });
  bar.replaceChildren(done, paragraph(`${count} selected`, 'selection-count'), all);
  // On a phone the actions wait behind one ⋮, by name, so the bar stays one row (#177, Eric 9 Dec, like the Android
  // app). The buttons stay for a wide screen; the style sheet shows one or the other. Each action gets its anchor.
  const withMore = (actions) => {
    const more = iconButton('more', 'More', () => showMenu(more, actions.map(([label, run]) => ({ label, action: () => run(more) }))), 'selection-more');
    bar.append(more);
  };
  if (view === 'trash') {
    // One note asks nothing first, it has Undo; several still ask (Eric, 19 Nov).
    const restore = () => (count === 1 || confirm(`Restore ${notes}?`))
      && runBulk((entry) => (entry.deleted ? restoreEntry(entry, entry.revision, false) : moveArchive(entry, false)), false, (n) => (n === 1 ? 'Note restored' : `${n} notes restored`), (entry) => !entry.deleted);
    // There is no undo, so this one asks first, and says so (Eric, 3 Nov).
    const purge = () => confirm(`Delete ${notes} forever? ${count === 1 ? 'It is' : 'They are'} removed from your cloud and its history. This cannot be undone.`)
      && runBulk((entry) => purgeEntry(entry, false));
    bar.append(button('Restore', restore, 'selection-action'));
    if (!activeSpace) bar.append(button('Delete forever', purge, 'selection-action danger'));
    return withMore([['Restore', restore], ...(activeSpace ? [] : [['Delete forever', purge]])]);
  }
  const labelSets = chosen.map((entry) => noteParts(noteText(entry.file), entry.file.path).labels);
  const everyHas = (label) => labelSets.every((labels) => labels.some((own) => own.toLowerCase() === label.toLowerCase()));
  // Ticking a label gives it to every chosen note; unticking one they all have takes it off.
  const setLabel = (label, add) => runBulk((entry) => {
    const labels = noteParts(noteText(entry.file), entry.file.path).labels.filter((own) => own.toLowerCase() !== label.toLowerCase());
    if (add) labels.push(label);
    return changeNote(entry, { jotdrop_labels: labels.length ? labels : null });
  }, true);
  const colors = new Set(chosen.map((entry) => noteParts(noteText(entry.file), entry.file.path).color));
  const colorMenu = (anchor) => showMenu(anchor, colorNames.map(([value, label]) => ({
    label, swatch: value, radio: true, checked: colors.size === 1 && colors.has(value), action: () => runBulk((entry) => changeNote(entry, { color: value === 'default' ? null : value }), true),
  })));
  const labelMenu = (anchor) => showMenu(anchor, [
    ...allLabels().map((label) => ({ label, checked: everyHas(label), action: () => setLabel(label, !everyHas(label)) })),
    { label: 'New label…', action: () => { const label = prompt('Label name')?.trim(); if (label) { void queueLabelChange({ op: 'add', name: label, hard: true }); return setLabel(label, true); } } },
  ]);
  // All chosen notes archived: Unarchive. Otherwise Archive, for the ones not archived yet; the rest stays (R7).
  const allArchived = chosen.every((entry) => entry.file.path.startsWith('notes/Archive/'));
  const archive = allArchived ? 'Unarchive' : 'Archive';
  // Archiving can always be undone, so it asks nothing first (Eric, 3 Nov).
  const moves = (entry) => allArchived || !entry.file.path.startsWith('notes/Archive/');
  const archiveAll = () => runBulk((entry) => (moves(entry) ? moveArchive(entry, false) : undefined), false, (n) => movedText(allArchived ? 'notes/Archive/' : 'notes/', n), moves);
  const trash = () => (count === 1 || confirm(`Move ${notes} to trash?`)) && runBulk((entry) => deleteEntry(entry, false), false, (n) => (n === 1 ? 'Note moved to trash' : `${n} notes moved to trash`));
  const color = button('Color', () => colorMenu(color), 'selection-action');
  const labels = button('Labels', () => labelMenu(labels), 'selection-action');
  bar.append(color, labels, button(archive, archiveAll, 'selection-action'), button('Move to trash', trash, 'selection-action danger'));
  withMore([['Color…', colorMenu], ['Labels…', labelMenu], [archive, archiveAll], ['Move to trash', trash]]);
}

// The Paper drawer opens every paper, a small drawer only its own; any other label matches itself.
const inLabel = (labels) => (isPaperDrawer(labelFilter) ? inDrawer(labels, labelFilter) : labels.some((label) => label.toLowerCase() === labelFilter));
const PAPER_KEY = PAPER_DRAWER.toLowerCase();

// What the drawer does for you, with a picture per point.
function paperPoints() {
  const list = document.createElement('ul');
  list.className = 'paper-points';
  list.append(...INTRO.points.map(({ icon, text }) => {
    const item = document.createElement('li');
    item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>`;
    item.append(paragraph(text));
    return item;
  }));
  return list;
}
// An empty drawer explains itself instead of saying "no notes".
function paperIntro() {
  const panel = document.createElement('div');
  panel.className = 'empty-state paper-intro';
  const heading = document.createElement('h2');
  heading.textContent = INTRO.title;
  // The lead line is already the page's subtitle.
  panel.append(heading, paperPoints(), paragraph(INTRO.phone, 'paper-phone'));
  return panel;
}
// Above the papers the same points come as a short tip; closing it is remembered on this device for this workspace.
const paperTipKey = () => `jotdrop-paper-tip:${client.credentials.vaultId}`;
function paperTipClosed() {
  try { return localStorage.getItem(paperTipKey()) === 'closed'; } catch { return false; }
}
function renderPaperTip(show) {
  const tip = $('paper-tip');
  tip.hidden = !show || paperTipClosed();
  if (tip.hidden) { tip.replaceChildren(); return; }
  const close = button('✕', () => {
    try { localStorage.setItem(paperTipKey(), 'closed'); } catch { /* Hidden for this page only. */ }
    tip.hidden = true;
    tip.replaceChildren();
  }, 'paper-tip-close');
  close.setAttribute('aria-label', 'Close tip');
  const heading = document.createElement('p');
  heading.className = 'paper-tip-title';
  heading.textContent = INTRO.title;
  tip.replaceChildren(close, heading, paperPoints());
}

// The Paper drawer always has its place under Notes, also before the first paper, with its small drawers below it.
function renderDrawerList(counts) {
  const subs = [...counts].filter(([, { label }]) => drawerName(label)).sort((a, b) => drawerName(a[1].label).localeCompare(drawerName(b[1].label)));
  let total = 0;
  for (const entry of files.values()) {
    if (entry.deleted || !isMarkdown(entry.file.path) || isSpacePath(entry.file.path) || /^notes\/(Archive|Trash)\//.test(entry.file.path)) continue;
    if (inDrawer(noteParts(noteText(entry.file), entry.file.path).labels, PAPER_DRAWER)) total++;
  }
  const navItem = (key, name, count, sub) => {
    const item = button('', () => showLabel(key), `label-nav ${sub ? 'drawer-sub' : 'paper-nav'}`);
    item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons.drawer}</svg>`;
    const text = document.createElement('span');
    text.className = 'label-name';
    text.textContent = name;
    item.title = sub ? `${PAPER_DRAWER}: ${name}` : name;
    item.append(text, String(count));
    if (view === 'notes' && labelFilter === key) item.setAttribute('aria-current', 'page');
    return item;
  };
  $('drawer-list').replaceChildren(navItem(PAPER_KEY, PAPER_DRAWER, total, false), ...subs.map(([key, { label, count }]) => navItem(key, drawerName(label), count, true)));
  const taken = new Set(subs.map(([, { label }]) => drawerName(label).toLowerCase()));
  $('drawer-suggestions').replaceChildren(...SUGGESTED_DRAWERS.filter((name) => !taken.has(name.toLowerCase())).map((name) => new Option(name)));
}

// Labels live in the sidebar, like Keep: each opens the notes with that label, with their count.
// Returns the name of the label shown, if any.
function renderLabelList() {
  const counts = new Map();
  // The list with this browser's queue first; the labels on notes join below, as in allLabels, reading each note once.
  if (labelState) for (const label of visibleLabels(labelState.copy ?? emptyLabels(), labelState.queue, [])) counts.set(label.toLowerCase(), { label, count: 0 });
  for (const entry of files.values()) {
    if (entry.deleted || entry.purged || !labelsCount(entry.file.path)) continue;
    for (const label of noteParts(noteText(entry.file), entry.file.path).labels) {
      const known = counts.get(label.toLowerCase());
      counts.set(label.toLowerCase(), { label: known?.label || label, count: (known?.count || 0) + Number(!entry.file.path.startsWith('notes/Archive/')) });
    }
  }
  if (!counts.has(labelFilter) && labelFilter !== PAPER_KEY) labelFilter = '';
  renderDrawerList(counts);
  // Paper drawer labels have their own place above; the rest are ordinary labels.
  $('label-list').replaceChildren(...[...counts].filter(([, { label }]) => !isPaperDrawer(label)).sort((a, b) => a[1].label.localeCompare(b[1].label)).map(([key, { label, count }]) => {
    const item = button('', () => showLabel(key), 'label-nav');
    item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons.tag}</svg>`;
    const name = document.createElement('span');
    name.className = 'label-name';
    name.textContent = label;
    item.title = label;
    item.append(name, String(count));
    if (view === 'notes' && labelFilter === key) item.setAttribute('aria-current', 'page');
    return item;
  }));
  for (const item of document.querySelectorAll('[data-view]')) {
    if (item.dataset.view === view && !labelFilter && !activeSpace) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  if (labelFilter === PAPER_KEY) return PAPER_DRAWER;
  return drawerName(counts.get(labelFilter)?.label) || counts.get(labelFilter)?.label;
}

function showLabel(key) {
  view = 'notes';
  labelFilter = key;
  message();
  render();
}

// The copy of your cloud's list and the queue of changes made here, sealed in this browser like the cache (deel 5.4), so
// a label stays after a reload and without the cloud. Always your own cloud's, also while a group is open. A place of its
// own: `labels:` holds what the sidebar made before, a list of names that an older page still reads.
const labelListKey = (own) => `label-list:${own.credentials.vaultId}`;
const oldLabelsKey = (own) => `labels:${own.credentials.vaultId}`;
const LABELS_FILE = 'local/labels.json';
async function openLabelRecord(own, prepared) {
  const file = await decryptEnvelope(own.credentials.vaultKey, JSON.parse(prepared.envelope), `jotdrop:object:v1:${own.credentials.vaultId}:${prepared.id}`);
  return JSON.parse(decoder.decode(base64ToBytes(file.content)));
}
async function sealLabelRecord(own, value) {
  const id = await objectId(own.credentials.vaultKey, LABELS_FILE);
  return { id, baseRevision: 0, envelope: JSON.stringify(await encryptEnvelope(own.credentials.vaultKey, { path: LABELS_FILE, content: bytesToBase64(encoder.encode(JSON.stringify(value))), modifiedAt: new Date().toISOString() }, `jotdrop:object:v1:${own.credentials.vaultId}:${id}`)) };
}
async function loadLabelState() {
  labelState = null;
  if (activeSpace) return;
  const own = ownClient, opened = generation;
  const kept = await store('get', labelListKey(own));
  let state = { copy: null, queue: [] };
  // A record that does not open never keeps your notes from opening: the list comes back from the cloud at the next sync.
  try {
    if (kept) {
      const value = await openLabelRecord(own, kept);
      state = { copy: value.copy ?? null, queue: Array.isArray(value.queue) ? value.queue : [] };
    } else {
      // The step over (deel 5.7), once: labels made in the sidebar before go into the queue as soft adds, so one that
      // was deleted elsewhere meanwhile does not come back. The old place stays as it was.
      const old = await store('get', oldLabelsKey(own));
      const names = old ? await openLabelRecord(own, old) : [];
      state = { copy: null, queue: (Array.isArray(names) ? names : []).filter((name) => typeof name === 'string').map((name) => ({ id: crypto.randomUUID(), op: 'add', name, hard: false })) };
    }
  } catch { /* an empty list and queue, as above */ }
  if (opened !== generation || own !== ownClient || activeSpace) return;
  labelState = state;
  if (!kept) await saveLabelState();
}
// One write at a time, each with what is in memory when it runs, so a later change is never overwritten by an earlier one.
let labelWrites = Promise.resolve();
function saveLabelState() {
  const own = ownClient, opened = generation;
  labelWrites = labelWrites.then(async () => {
    if (opened !== generation || own !== ownClient || !labelState) return;
    const state = labelState;
    await store('put', labelListKey(own), await sealLabelRecord(own, { migrated: true, copy: state.copy, queue: state.queue }));
  }).catch(() => {});
  return labelWrites;
}
// A change made here (5.9): { op: 'add', name, hard } | { op: 'remove', name } | { op: 'rename', name, to }.
function queueLabelChange(change) {
  if (!labelState) return Promise.resolve();
  labelState = { ...labelState, queue: [...labelState.queue, { id: crypto.randomUUID(), ...change }] };
  return saveLabelState();
}
// A label that leaves a note stays in the list (R2), as a soft add: one deleted on another device does not come back.
// Only a label the list does not have yet, so archiving many notes does not fill the queue.
function keepLabels(names) {
  if (!labelState || !names.length) return;
  const listed = new Set(visibleLabels(labelState.copy ?? emptyLabels(), labelState.queue, []).map(labelKey));
  const added = new Set();
  for (const name of names) {
    const key = labelKey(name);
    if (listed.has(key) || added.has(key)) continue;
    added.add(key);
    void queueLabelChange({ op: 'add', name, hard: false });
  }
}
// The labels of a note that no longer has them in Notes or Archive after this change (`text` null: it leaves).
function labelsLeaving(entry, text = null, path = entry?.file.path) {
  if (!entry || entry.deleted || !labelsCount(entry.file.path)) return [];
  const after = text !== null && labelsCount(path) ? noteParts(text, path).labels.map(labelKey) : [];
  return noteParts(noteText(entry.file), entry.file.path).labels.filter((label) => !after.includes(labelKey(label)));
}

function renderLabelRows() {
  $('label-rows').replaceChildren(...allLabels().map((label) => {
    const row = document.createElement('li');
    const form = document.createElement('form');
    form.className = 'label-row';
    const input = document.createElement('input');
    input.value = label;
    input.maxLength = 100;
    input.setAttribute('aria-label', `New name for ${label}`);
    const rename = document.createElement('button');
    rename.type = 'submit';
    rename.textContent = 'Rename';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${label}`);
    form.addEventListener('submit', (event) => { event.preventDefault(); void editLabel(label, input.value); });
    remove.addEventListener('click', () => editLabel(label, null));
    form.append(input, rename, remove);
    row.append(form);
    return row;
  }));
}

// Like the plugin: rename or delete a label on every note in Notes, Archive and the trash folder (R4); notes always stay.
// Only when every note changed does the list follow; otherwise the label stays, with the notes that still have it (5.5).
async function editLabel(oldName, newName) {
  $('labels-message').textContent = '';
  try {
    if (moment) throw new Error('Go back to now before changing labels.');
    const key = oldName.toLowerCase();
    if (newName !== null) {
      newName = newName.trim();
      if (!newName || /[\x00-\x1f]/.test(newName)) throw new Error('Type a label name.');
      if (newName === oldName) return;
    }
    if (syncing) await syncing;
    const targets = [...files.values()].filter((entry) => !entry.deleted && isMarkdown(entry.file.path) && entry.file.path.startsWith('notes/')
      && noteParts(noteText(entry.file), entry.file.path).labels.some((label) => label.toLowerCase() === key));
    if (newName === null && !confirm(`Delete the label "${oldName}"? It is removed from ${targets.length} ${targets.length === 1 ? 'note' : 'notes'}. The notes stay.`)) return;
    let failed = 0;
    for (const entry of targets) {
      const next = new Map();
      for (const label of noteParts(noteText(entry.file), entry.file.path).labels) {
        const name = label.toLowerCase() === key ? newName : label;
        if (name && !next.has(name.toLowerCase())) next.set(name.toLowerCase(), name);
      }
      try { await changeNote(entry, { jotdrop_labels: next.size ? [...next.values()] : null }); } catch { failed++; }
    }
    if (!failed) await queueLabelChange(newName === null ? { op: 'remove', name: oldName } : { op: 'rename', name: oldName, to: newName });
    if (labelFilter === key) labelFilter = newName ? newName.toLowerCase() : '';
    render();
    renderLabelRows();
    await syncAgain();
    if (failed) throw new Error(`${failed} ${failed === 1 ? 'note' : 'notes'} could not be changed. Sync and try again.`);
  } catch (error) { $('labels-message').textContent = errorText(error); }
}

function toggleLabel(entry, current, label) {
  const has = current.some((own) => own.toLowerCase() === label.toLowerCase());
  const next = has ? current.filter((own) => own.toLowerCase() !== label.toLowerCase()) : [...current, label];
  return changeNote(entry, { jotdrop_labels: next.length ? next : null });
}

async function cacheEntry(entry) {
  const prepared = await sealFile(entry.file.path, base64ToBytes(entry.file.content), entry.revision, entry.file.modifiedAt);
  await store('put', `${cachePrefix()}${entry.id}`, { prepared, revision: entry.revision, deleted: entry.deleted, ...(entry.purged ? { purged: true } : {}), updatedAt: entry.updatedAt });
}

async function loadLocal() {
  for (const [, record] of await store('entries', cachePrefix())) {
    const file = await decryptEnvelope(client.credentials.vaultKey, JSON.parse(record.prepared.envelope), aad(record.prepared.id));
    files.set(record.prepared.id, { id: record.prepared.id, file, revision: record.revision, deleted: record.deleted, ...(record.purged ? { purged: true } : {}) });
  }
  for (const [, record] of await store('entries', pendingPrefix())) {
    // `local` holds the whole file; a draft from before encrypted pieces has it in its envelope.
    const file = await decryptEnvelope(client.credentials.vaultKey, JSON.parse(record.local ?? record.prepared.envelope), aad(record.prepared.id));
    files.set(record.prepared.id, { id: record.prepared.id, file, revision: record.prepared.baseRevision, deleted: record.deleted, pending: true });
  }
}

async function queueFile(path, bytes, expectedRevision, modifiedAt = new Date().toISOString()) {
  const activeClient = client, activeGeneration = generation;
  if (!activeClient) throw new Error('Unlock the workspace before saving.');
  if (onHold) throw new Error(HOLD_READ_ONLY);
  if (activeSpace?.frozen) throw new Error('This group is read-only.');
  // The server cannot tell notes from attachments in a group, so the free plan's one note is kept here.
  if (activeSpace && expectedRevision === undefined && isMarkdown(path) && spacePlan && spacePlan.name !== 'plus' && [...files.values()].some((entry) => !entry.deleted && isMarkdown(entry.file.path))) throw new Error('The free plan shares one note. JotDrop Plus shares more.');
  const prepared = await activeClient.prepareWrite(path, bytes, 0, modifiedAt);
  if (generation !== activeGeneration) throw new Error('Workspace changed before saving. Reopen the original workspace.');
  const current = files.get(prepared.id);
  if (expectedRevision === undefined && current) throw new Error('That filename already exists. Choose another filename or open the existing note to edit it.');
  if (expectedRevision !== undefined && current?.revision !== expectedRevision) throw new Error('This note changed while you were editing. Download your draft, then reopen the current version before saving.');
  if (current?.conflict) throw new Error('Review the cloud conflict before saving another edit. Download this draft to keep a separate copy.');
  const key = `${pendingPrefix()}${prepared.id}`;
  prepared.baseRevision = current?.revision ?? 0;
  const record = { prepared, local: (await sealFile(path, bytes, 0, modifiedAt)).envelope, deleted: false, queueId: crypto.randomUUID() };
  await store('queue', key, record);
  if (generation !== activeGeneration) return;
  // Card menu, selection bar, the open note, Ask JotDrop: a label taken off stays in the list (R2). Never in the way of the note.
  try { if (!activeSpace && current && isMarkdown(path)) keepLabels(labelsLeaving(current, decoder.decode(bytes), path)); } catch {}
  files.set(prepared.id, { id: prepared.id, revision: prepared.baseRevision, deleted: false, pending: true, queuedAt: Date.now(), file: { path, content: bytesToBase64(bytes), modifiedAt } });
  render();
  void sync();
  setTimeout(() => { if (generation === activeGeneration && files.get(prepared.id)?.pending) render(); }, QUIET_PENDING_MS);
}

// Gives the Undo step: back where it was. From a card or the open note nothing is asked first, there is Undo (`confirmFirst` false).
async function deleteEntry(entry, ask = true, confirmFirst = ask) {
  if (onHold) throw new Error(HOLD_READ_ONLY);
  if (activeSpace?.frozen) throw new Error('This group is read-only.');
  if (confirmFirst && !confirm(`Move "${entry.file.path}" to trash?`)) return;
  // A list link stays on the note, and does not pull the note back: who throws the note away is asked whether the link ends with it.
  const linked = ask && !activeSpace ? liveLists.filter((link) => link.path === entry.file.path) : [];
  if (linked.length && confirm('This note has a live list link. End the link too?')) {
    await Promise.all(linked.map((link) => removeListLink(ownClient, link.id)));
    liveLists = liveLists.filter((link) => link.path !== entry.file.path);
  }
  if (syncing) await syncing;
  entry = files.get(entry.id);
  if (!entry) return;
  if (entry.conflict) throw new Error('Resolve the conflicting versions before moving this file to trash.');
  const key = `${pendingPrefix()}${entry.id}`;
  const prior = await store('get', key);
  const { file } = entry, trashed = entry.revision + 1;
  // The last note with a label goes to the trash: the label stays, with 0 (R2).
  const leaving = activeSpace ? [] : labelsLeaving(entry);
  let undo;
  if (prior && prior.prepared.baseRevision === 0 && !await store('get', key.replace('pending:', 'upload:'))) {
    await store('delete', key);
    files.delete(entry.id);
    // It never reached the cloud: Undo saves it again as it was.
    undo = async () => {
      if (files.has(entry.id)) return false;
      await queueFile(file.path, base64ToBytes(file.content), undefined, file.modifiedAt);
      return true;
    };
  } else {
    const prepared = prior?.prepared || await sealFile(entry.file.path, base64ToBytes(entry.file.content), entry.revision, entry.file.modifiedAt);
    await store('queue', key, { prepared, deleted: true, queueId: crypto.randomUUID() });
    files.set(entry.id, { ...entry, deleted: true, pending: true });
    // The cloud brings back the content from just before the deletion: byte for byte the old note, as a new version.
    undo = async () => {
      const current = await settled(entry.id);
      if (!current?.deleted || current.conflict || current.purged || current.revision !== trashed) return false;
      await restoreEntry(current, current.revision, false);
      return true;
    };
  }
  try { keepLabels(leaving); } catch {}
  render();
  void sync();
  return undo;
}

// Delete forever, from the trash: the cloud keeps no version, piece or history of the note, only a deleted version
// without content so other devices remove it too. There is no undo, so it asks first.
async function purgeEntry(entry, ask = true) {
  if (activeSpace) throw new Error('Delete forever is only for your own notes, not for a group.');
  const name = isMarkdown(entry.file.path) ? noteParts(noteText(entry.file), entry.file.path).title || entry.file.path.split('/').pop() : entry.file.path.split('/').pop();
  if (ask && !confirm(`Delete "${name}" forever? It is removed from your cloud and its history. This cannot be undone.`)) return;
  const activeClient = client, activeGeneration = generation;
  if (syncing) await syncing;
  // A note moved to the trash a moment ago goes up first.
  if (files.get(entry.id)?.pending) await syncAgain();
  const current = files.get(entry.id);
  if (generation !== activeGeneration || !current || current.purged) return;
  if (current.pending || current.conflict) throw new Error('Sync and resolve this note before deleting it forever.');
  if (!current.deleted && !current.file.path.startsWith('notes/Trash/')) throw new Error('Only files in the trash can be deleted forever.');
  const result = await activeClient.purge(current.file.path, current.revision);
  if (generation !== activeGeneration) return;
  const gone = { id: current.id, revision: result.revision, deleted: true, purged: true, file: { path: current.file.path, content: '', modifiedAt: current.file.modifiedAt } };
  files.set(current.id, gone);
  selectedIds.delete(current.id);
  await cacheEntry(gone);
  // Its steps leave the time machine too: the next sync reads the change feed from the start.
  cursor = 0;
  moments.clear();
  // Several at once: the selection bar renders and syncs once at the end.
  if (!ask) return;
  render();
  void sync();
}

// Where a move between the notes, the archive and the trash folder takes this note. Everything that can refuse without
// the cloud refuses here, before the card moves (design A15, rule 2).
function moveTarget(entry) {
  if (entry !== files.get(entry.id) || entry.pending || entry.conflict || entry.deleted) throw new Error('Sync and resolve this note before moving it.');
  const path = /^notes\/(Archive|Trash)\//.test(entry.file.path) ? entry.file.path.replace(/^notes\/(Archive|Trash)\//, 'notes/') : entry.file.path.replace(/^notes\//, 'notes/Archive/');
  if (path === entry.file.path) throw new Error('Only notes in the notes folder can be archived.');
  if (onHold) throw new Error(HOLD_READ_ONLY);
  if (activeSpace?.frozen) throw new Error('This group is read-only.');
  // Paused, the copy would wait on this browser and the note would later be in both places (K4).
  if (syncPaused) throw new Error('Sync is paused. Select Resume sync, then try again.');
  const destination = [...files.values()].find((item) => item.file.path === path);
  if (destination && (!destination.deleted || destination.pending || destination.conflict)) throw new Error('The destination already exists or needs sync. Both notes are kept; choose a different filename.');
  return path;
}

async function moveArchive(entry, ask = true) {
  try {
    const path = moveTarget(entry);
    if (ask && !confirm(`Move this note to ${path}? The original stays until the new cloud copy is confirmed.`)) return;
    // The card goes to its new place now, on the board only; the cloud work below decides whether it stays there (A15).
    moving.set(entry.id, path);
    render();
    if (syncing) await syncing;
    // A sync that was running may have brought a newer version, or the user paused it meanwhile.
    moveTarget(entry);
    // Copy first, verify the cloud acknowledgement, then trash the original. Never delete on a failed upload.
    const text = noteText(entry.file).replace(/(!?\[[^\]]*\]\()([^)]*)(\))/g, (all, start, target, end) => {
      const attachment = attachmentPath(target, entry.file.path, [...files.values()].filter((item) => !item.deleted).map((item) => item.file.path));
      return attachment?.startsWith('attachments/') ? `${start}${'../'.repeat(path.split('/').length - 1)}${attachment}${end}` : all;
    });
    const destination = [...files.values()].find((item) => item.file.path === path);
    // The board shows the note once, where it goes, until the original is gone; only the board, the order stays the same.
    let copy, restore;
    movingAway.add(path);
    try {
      await queueFile(path, encoder.encode(text), destination?.revision);
      await sync();
      copy = [...files.values()].find((item) => item.file.path === path);
      if (!copy || copy.pending || copy.conflict) throw new Error('The new copy is still waiting to sync. The original is kept; resolve both copies before retrying.');
      if (entry !== files.get(entry.id)) throw new Error('The original changed during the move. Both copies are kept for review.');
      restore = await deleteEntry(entry, false);
    } finally {
      movingAway.delete(path);
    }
    return undoMove(entry, copy, restore);
  } finally {
    moving.delete(entry.id);
    render();
  }
}

function undoMove(entry, copy, restore) {
  const moved = copy.revision;
  // Undo: the original comes back byte for byte (its links as they were), then the copy goes. Not a move back,
  // which would rewrite the attachment links. When the copy changed since, nothing happens.
  return restore && (async () => {
    const current = await settled(copy.id);
    if (!current || current.deleted || current.conflict || current.revision !== moved) return false;
    // Here too the card stays where it is until the copy is gone.
    movingAway.add(entry.file.path);
    try {
      if (!await restore()) return false;
      await deleteEntry(files.get(copy.id) ?? current, false);
    } finally {
      movingAway.delete(entry.file.path);
      render();
    }
    return true;
  });
}

async function showPlan(activeClient, activeGeneration) {
  const status = await activeClient.status();
  if (activeGeneration !== generation) return;
  // The sidebar keeps showing your own storage and plan; a group has the plan of its owner.
  if (activeSpace) {
    if (status.pieces?.maxFileBytes) maxFileBytes = status.pieces.maxFileBytes;
    spacePlan = status.plan;
    return status;
  }
  $('storage-usage').classList.remove('checking');
  $('storage-usage').textContent = `${(status.usedBytes / 1048576).toFixed(1)} / ${(status.quotaBytes / 1048576).toFixed(0)} MiB encrypted storage`;
  // Files the cloud already holds count as attachments; what is left of the used space is notes and their history.
  let attached = 0;
  for (const entry of files.values()) if (!entry.deleted && !entry.pending && !isMarkdown(entry.file.path)) attached += contentBytes(entry.file.content);
  attached = Math.min(attached, status.usedBytes);
  storageFilesShare = status.usedBytes ? attached / status.usedBytes : 0;
  $('storage-split').textContent = `Notes ${((status.usedBytes - attached) / 1048576).toFixed(1)} MiB · Attachments ${(attached / 1048576).toFixed(1)} MiB`;
  if (status.pieces?.maxFileBytes) maxFileBytes = status.pieces.maxFileBytes;
  const plan = status.plan;
  const trialDays = trialDaysLeft(plan);
  $('plan-status').textContent = trialDays ? `JotDrop Plus trial: ${trialDays === 1 ? '1 day' : `${trialDays} days`} left, until ${new Date(plan.trialEnds).toLocaleDateString()}` : plan.name === 'plus' ? `JotDrop Plus${plan.family === 'member' ? ' through your family' : ''} until ${new Date(plan.plusUntil).toLocaleDateString()}` : `Free plan: ${deviceCount(plan.deviceLimit)}, ${plan.historyDays} days of history`;
  currentPlan = plan;
  storageShare = plan.name === 'plus' ? 0 : status.usedBytes / status.quotaBytes;
  showPlusNudge();
  $('plus-offer').hidden = !plan.checkout || plan.subscribed || (plan.family === 'member' && plan.name === 'plus');
  $('buy-month').textContent = `${money(3.99)} per month`;
  $('buy-year').textContent = plan.founderPrice ? FOUNDER_PRICES['plus-year'] : `${money(39)} per year`;
  $('family-offer').hidden = !plan.familyCheckout;
  $('buy-family-month').textContent = `${money(6.99)} per month`;
  $('buy-family-year').textContent = plan.founderPrice ? FOUNDER_PRICES['family-year'] : `${money(59)} per year`;
  $('open-family').hidden = !plan.family;
  $('supporter-badge').hidden = !plan.supporter;
  $('plus-manage').hidden = !plan.subscribed;
  $('plan-status').textContent += syncLine(plan.sync);
  renderFreeDevices(plan);
  renderRestart(status.restart);
  await showSync(plan.sync, activeClient, activeGeneration);
  await renderMail(status.mail);
  void learnApps();
  return status;
}

// The card about the Android app (Eric, 25 Dec 2026): on the plain board of whoever never connected that app, until it is
// closed. The cloud's own list of devices says who has it, signed-out devices too; not known yet is not shown.
let knownApps, appsAsked = false, onPlainBoard = false, phoneCardLater = false;
const PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.diexar.keepcapture';
const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const phoneCardKey = () => `jotdrop-phone-card:${ownClient?.credentials.vaultId}`;
function phoneCardClosed() {
  try { return localStorage.getItem(phoneCardKey()) === 'closed'; } catch { return false; }
}
const appsOf = (devices) => new Set(devices.map((device) => device.app).filter(Boolean));
async function learnApps() {
  if (appsAsked || appleTouch || !ownClient || phoneCardClosed()) return;
  appsAsked = true;
  const own = ownClient;
  try {
    const { devices } = await own.devices();
    if (own !== ownClient) return;
    knownApps = appsOf(devices);
    renderPhoneCard();
  } catch { /* Not known: no card on this visit. */ }
}
function renderPhoneCard() {
  $('phone-card').hidden = !(!appleTouch && onPlainBoard && knownApps && !knownApps.has('android') && !phoneCardLater && !phoneCardClosed());
}
$('phone-card-get').addEventListener('click', () => window.open(PLAY_STORE, '_blank', 'noopener'));
// How many devices Free syncs for this account, in the texts that say so. With one device on Free another one needs Plus,
// so the texts that invite you to add one say that, with the way to get it (Hand-off/ontwerp-free-een-apparaat.md, deel 7).
function renderFreeDevices(plan) {
  const one = plan.name !== 'plus' && plan.freeDevices === 1, buy = one && plan.checkout && !plan.subscribed;
  $('plan-end-devices').textContent = deviceCount(plan.freeDevices);
  $('phone-card-free').textContent = one ? 'With JotDrop Plus your notes are on your phone too.' : `Sign in with the same account. Free syncs ${deviceCount(plan.freeDevices)}.`;
  $('phone-card-get').hidden = buy;
  $('phone-card-plus').hidden = !buy;
  for (const line of document.querySelectorAll('.other-apps .free-devices')) line.textContent = one ? 'Free syncs 1 device. With JotDrop Plus your notes are on all your devices.' : `Free syncs ${deviceCount(plan.freeDevices)}, JotDrop Plus syncs them all.`;
  for (const choice of document.querySelectorAll('.other-apps .get-plus')) choice.hidden = !buy;
}
$('phone-card-plus').addEventListener('click', showPlusOffer);
$('phone-card-close').addEventListener('click', () => {
  try { localStorage.setItem(phoneCardKey(), 'closed'); } catch { /* Hidden for this page only. */ }
  phoneCardLater = true;
  renderPhoneCard();
});

// Sync on hold (Hand-off/ontwerp-sync-pauzeren-boven-free.md, deel 8): the account has more devices than its plan syncs,
// and this browser is not one of the chosen ones. It then stops trying: it asks /status when it opens, on "Check again"
// and at most every 30 minutes. It is read-only meanwhile, because what is typed here would only live in this browser.
const HOLD_RECHECK_MS = 30 * 60 * 1000;
const HOLD_READ_ONLY = 'Sync is on hold on this browser, so notes are read-only here.';
const HOLD_STATUS = 'Sync is on hold on this browser. Your notes here are read-only.';
// `syncPlan` is plan.sync of your own cloud; `holdDevices` the device list for the notice before the pause starts.
let syncPlan, onHold = false, holdCheckedAt = 0, holdDevices = [], holdKey = '', chooseHere = false;
const readOnlyHere = () => Boolean(activeSpace?.frozen) || onHold;
const APP_NAMES = { android: 'Android app', web: 'web app', obsidian: 'Obsidian', joplin: 'Joplin', clipper: 'Web Clipper', mcp: 'AI agent' };
const deviceLabel = (device) => `${device.name}${APP_NAMES[device.app] ? ` (${APP_NAMES[device.app]})` : ''}`;
const shortDate = (iso) => new Date(iso).toLocaleDateString();
const shortTime = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
// Words and a sign, never colour alone (Eric is colour blind).
function syncLine(sync) {
  if (sync?.state === 'limited') return sync.thisDevice === 'paused' ? '. Sync is on hold on this browser.' : '. ✓ This browser syncs.';
  if (sync?.state === 'ending') return sync.thisDevice === 'paused' ? `. Sync goes on hold on this browser on ${shortDate(sync.pauseAt)}.` : '. ✓ This browser keeps syncing.';
  return '';
}
async function showSync(sync, activeClient, activeGeneration) {
  const key = JSON.stringify(sync ?? null);
  // Which devices go on hold, for the notice before the pause starts: read again only when the plan's answer changes.
  const devices = sync?.state === 'ending' && key !== holdKey ? (await activeClient.devices()).devices : holdDevices;
  if (activeGeneration !== generation) return;
  const before = onHold;
  syncPlan = sync;
  holdKey = key;
  holdDevices = devices;
  onHold = sync?.state === 'limited' && sync.thisDevice === 'paused';
  if (onHold) holdCheckedAt = Date.now();
  renderHold();
  // Cards and their actions follow: read-only on hold, editable again once it syncs.
  if (before !== onHold) render();
}
function resetHold() {
  syncPlan = undefined;
  onHold = false;
  holdCheckedAt = 0;
  holdDevices = [];
  holdKey = '';
  chooseHere = false;
  holdNoticeSkipped = '';
  renderHold();
  // The notice of a start-over that waits belongs to the same account: gone with it, and asked again after signing in.
  restartSeen = '';
  renderRestart();
}
// The cloud refused a request because this browser is on hold (in a group too, where /status is refused as well):
// your own plan, which a device on hold may still read, says the rest.
function heldByCloud() {
  onHold = true;
  holdCheckedAt = Date.now();
  $('sync-status').textContent = HOLD_STATUS;
  renderHold();
  render();
  const own = ownClient, opened = generation;
  if (own) void own.status().then((status) => { if (opened === generation && own === ownClient) return showSync(status.plan.sync, own, opened); }).catch(() => {});
}
const holdNoticeKey = () => `jotdrop-hold-notice:${ownClient?.credentials.vaultId}`;
let holdNoticeSkipped = '';
// "Not now" hides the notice before the pause; it comes back in the last 3 days.
function holdNoticeHidden(sync) {
  if (Date.parse(sync.pauseAt) - Date.now() <= 3 * 86400000) return false;
  if (holdNoticeSkipped === sync.pauseAt) return true;
  try { return localStorage.getItem(holdNoticeKey()) === sync.pauseAt; } catch { return false; }
}
function openDevices(here = false) {
  chooseHere = here;
  if (view === 'devices') void renderDevices().catch((error) => message(errorText(error)));
  else document.querySelector('[data-view="devices"]').click();
}
// One line on the board that stays while it lasts, built again only when what it says changes: no repeated messages.
function renderHold() {
  const box = $('sync-hold'), hold = syncPlan, plus = Boolean(currentPlan?.checkout && !currentPlan.subscribed);
  let text = '', wait = '', actions = () => [];
  if (onHold) {
    wait = hold?.changeAt && Date.parse(hold.changeAt) > Date.now() ? hold.changeAt : '';
    const limit = hold?.limit === 1 ? 'Your plan syncs 1 device, and that is another one. ' : hold?.limit ? `Your plan syncs ${hold.limit} devices, and this browser is not one of them. ` : '';
    text = `Sync is on hold on this browser. ${limit}Your notes here are read-only. Changes that were already waiting stay on this browser and go up once it syncs again.${wait ? ` You can change your devices again from ${shortTime(wait)}.` : ''}`;
    actions = () => [...(wait ? [] : [button('Sync here instead', () => openDevices(true), 'primary')]), button('Devices', () => openDevices()), ...(plus ? [button('Get JotDrop Plus', showPlusOffer)] : []), button('Check again', () => sync(true))];
  } else if (hold?.state === 'ending' && !holdNoticeHidden(hold)) {
    const own = ownClient?.credentials.deviceId;
    const names = holdDevices.filter((device) => !device.revoked && !device.syncing).map((device) => (device.id === own ? 'this browser' : deviceLabel(device)));
    text = `Your plan syncs ${deviceCount(hold.limit)}. From ${shortDate(hold.pauseAt)} sync goes on hold on: ${names.join(', ') || 'some of your devices'}. Your notes stay on them.`;
    actions = () => [button(hold.limit === 1 ? 'Choose device' : 'Choose devices', () => openDevices(), 'primary'), ...(plus ? [button('Get JotDrop Plus', showPlusOffer)] : []), button('Not now', () => {
      holdNoticeSkipped = hold.pauseAt;
      try { localStorage.setItem(holdNoticeKey(), hold.pauseAt); } catch { /* Hidden for this page only. */ }
      renderHold();
    })];
  }
  const key = text && `${text}|${plus}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...(text ? [paragraph(text), ...actions()] : []));
  box.hidden = !text;
}
// Someone chose "Forgot password" and "start an empty cloud" with a code from the mail, and starting over waits 7 days
// because this cloud is in use or has an authenticator. Every signed-in device says so until the request is cancelled,
// finished or over. "It was me" hides it in this browser, for this request.
let restartSeen = '';
const restartSeenKey = () => `jotdrop-restart-notice:${ownClient?.credentials.vaultId}`;
function renderRestart(ask) {
  const box = $('restart-notice');
  let seen = restartSeen;
  try { seen ||= localStorage.getItem(restartSeenKey()) ?? ''; } catch { /* Hidden for this page only. */ }
  const key = ask && seen !== ask.requestedAt ? `${ask.requestedAt}|${ask.readyAt}` : '';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...(key ? [
    paragraph(`Someone asked to start your JotDrop cloud over. From ${shortTime(ask.readyAt)} they can delete everything in your cloud and sign out all devices. Was this not you? Then someone can read your email: change your email password and choose "Cancel the request".`),
    button('Cancel the request', async () => {
      await cancelRestart(ownClient);
      renderRestart();
      message('The request to start over is cancelled. Nothing was deleted.');
    }, 'primary'),
    button('It was me', () => {
      restartSeen = ask.requestedAt;
      try { localStorage.setItem(restartSeenKey(), ask.requestedAt); } catch { /* Hidden for this page only. */ }
      renderRestart(ask);
    }),
  ] : []));
  box.hidden = !key;
}
// Devices & recovery: which devices sync, chosen here. "Sync here instead" ticks this browser first, so you only untick the
// device that makes room.
function renderSyncChoice(devices) {
  const box = $('sync-choice'), hold = syncPlan, here = chooseHere;
  chooseHere = false;
  if (!hold || hold.state === 'all' || !hold.limit || activeSpace) { box.hidden = true; box.replaceChildren(); return; }
  const own = ownClient.credentials.deviceId, active = devices.filter((device) => !device.revoked);
  // A plan of one device: choosing another one is a swap, so there is nothing to untick first.
  const single = hold.limit === 1;
  const picked = new Set(active.filter((device) => device.syncing).map((device) => device.id));
  if (here && single) picked.clear();
  if (here) picked.add(own);
  const wait = hold.changeAt && Date.parse(hold.changeAt) > Date.now() ? hold.changeAt : '';
  const count = paragraph('');
  const save = button('Save choice', async () => {
    await ownClient.setSyncDevices([...picked]);
    holdKey = '';
    message(single ? 'Saved. The device you chose syncs from now on.' : 'Saved. The devices you chose sync from now on.');
    if (syncing) await syncing;
    await sync(true);
    await renderDevices();
  }, 'primary');
  const update = () => {
    save.disabled = Boolean(wait) || picked.size !== hold.limit;
    count.textContent = picked.size === hold.limit ? '' : picked.size > hold.limit ? `${picked.size} chosen: untick ${picked.size - hold.limit === 1 ? 'the device' : `${picked.size - hold.limit} devices`} that ${picked.size - hold.limit === 1 ? 'makes' : 'make'} room.` : `${picked.size} of ${hold.limit} chosen.`;
  };
  const rows = active.map((device) => {
    const label = document.createElement('label'), input = document.createElement('input');
    label.className = 'check-label';
    input.type = single ? 'radio' : 'checkbox';
    if (single) input.name = 'sync-device';
    input.checked = picked.has(device.id);
    input.disabled = Boolean(wait);
    input.addEventListener('change', () => { if (single) picked.clear(); if (input.checked) picked.add(device.id); else picked.delete(device.id); update(); });
    label.append(input, `${deviceLabel(device)}${device.id === own ? ', this browser' : ''}, last used ${shortDate(device.lastSeenAt)}`);
    return label;
  });
  const heading = document.createElement('h3');
  heading.id = 'sync-choice-heading';
  heading.textContent = single ? 'Device that syncs' : 'Devices that sync';
  const about = hold.state === 'ending' ? `From ${shortDate(hold.pauseAt)} the others go on hold.` : 'The others are on hold. After a change you can change again a day later.';
  box.replaceChildren(heading, paragraph(`Your plan syncs ${deviceCount(hold.limit)}. Choose which ${single ? 'one' : 'ones'}. ${about} Notes stay on every device.${wait ? ` You can change your devices again from ${shortTime(wait)}.` : ''}`), ...rows, count, save);
  update();
  box.hidden = false;
}

/** Another device or person saved first. Changes that do not overlap become one note, which goes up with the next sync. */
async function mergeWithCloud(activeClient, key, uploadKey, uploading, remote) {
  const latest = await store('get', key);
  if (!latest || latest.deleted) return false;
  const { id } = uploading.prepared, vault = activeClient.credentials.vaultKey, objectAad = `jotdrop:object:v1:${activeClient.credentials.vaultId}:${id}`;
  const mine = await decryptEnvelope(vault, JSON.parse(latest.local ?? latest.prepared.envelope), objectAad);
  if (remote.deleted || remote.file.path !== mine.path || !isMarkdown(mine.path)) return false;
  // A version that cannot be read any more (locked or cleared) means no merge: both versions stay, as before.
  const base = uploading.prepared.baseRevision ? await activeClient.read(id, uploading.prepared.baseRevision).then((old) => (old.deleted ? null : old.file.bytes), (error) => { if (error.status >= 400 && error.status < 500) return null; throw error; }) : null;
  const note = mergeNote(base, base64ToBytes(mine.content), remote.file.bytes);
  if (!note) return false;
  const modifiedAt = new Date().toISOString();
  const prepared = await activeClient.prepareWrite(mine.path, note, remote.revision, modifiedAt);
  const local = JSON.stringify(await encryptEnvelope(vault, { path: mine.path, content: bytesToBase64(note), modifiedAt }, objectAad));
  // A newer draft came in while this ran: that one goes next and merges in its turn.
  if (!await store('replace', key, { queueId: latest.queueId, record: { prepared, local, deleted: false, queueId: crypto.randomUUID() } })) return true;
  await activeClient.discardWrite(uploading.prepared).catch(() => {});
  await store('delete', uploadKey);
  files.set(id, { id, revision: remote.revision, deleted: false, pending: true, queuedAt: Date.now(), file: { path: mine.path, content: bytesToBase64(note), modifiedAt } });
  return true;
}

// The label round (5.5) never writes a note, and nothing in it stops the sync of notes: the module never throws, and
// whatever it could not do waits for the next sync. True when what the menus show may have changed.
async function pullLabelList(activeClient, status, activeGeneration) {
  if (!labelState) return false;
  const { copy, outcome } = await pullLabels(activeClient, labelState.copy, status);
  if (activeGeneration !== generation || !labelState || outcome !== 'updated') return false;
  labelState = { ...labelState, copy };
  void saveLabelState();
  return true;
}
async function pushLabelList(activeClient, activeGeneration) {
  if (!labelState) return false;
  const { copy, done } = await pushLabels(activeClient, { copy: labelState.copy, queue: labelState.queue, notes: noteLabels(true), now: new Date().toISOString() });
  if (activeGeneration !== generation || !labelState) return false;
  // Only what was in this write leaves the queue; a change made meanwhile stays for the next round (5.9). A list read
  // again after a 409 is newer than the copy and replaces it, as in step 1.
  const sent = new Set(done), newer = (copy?.revision ?? 0) > (labelState.copy?.revision ?? 0);
  if (!sent.size && !newer) return false;
  labelState = { copy: newer ? copy : labelState.copy, queue: labelState.queue.filter((change) => !sent.has(change.id)) };
  void saveLabelState();
  return true;
}

async function performSync(signal) {
  if (!client) return;
  const { credentials, fetcher } = client;
  const activeClient = new CloudClient({ ...credentials, fetcher: (url, options) => fetcher(url, { ...options, signal: AbortSignal.any([signal, options.signal]) }) });
  const activeGeneration = generation;
  let changed = false, mergedAgain = false, unreadable = 0;
  $('sync-status').textContent = 'Syncing encrypted changes...';
  $('sync-status').classList.add('checking');
  // Storage and Plus first, so one slow or failing note does not hide them.
  const status = await showPlan(activeClient, activeGeneration), legacy = status?.pieces?.legacy;
  if (activeGeneration !== generation) return;
  // On hold nothing goes up and nothing comes in; changes that were waiting stay here until it syncs again.
  if (onHold) { $('sync-status').textContent = HOLD_STATUS; return; }
  // Labels that stay, step 1 (5.5): the list first, so the notes rewritten with it come in below. Your own cloud only;
  // an older server names no labels, and the list then stays in this browser.
  const labelsKnown = !activeSpace && Number.isSafeInteger(status?.labels);
  if (labelsKnown && await pullLabelList(activeClient, status, activeGeneration)) changed = true;
  if (activeGeneration !== generation) return;
  const keyPrefix = pendingPrefix();
  // A read-only group takes nothing more; what was not sent is copied to your own notes.
  for (const [key, pending] of activeSpace?.frozen ? [] : await store('entries', keyPrefix)) {
    if (activeGeneration !== generation) return;
    signal.throwIfAborted();
    if (files.get(pending.prepared.id)?.conflict) continue;
    const uploadKey = key.replace('pending:', 'upload:');
    // Freeze the active snapshot independently of edits to the latest queued draft.
    const uploading = await store('get', uploadKey) || pending;
    await store('put', uploadKey, uploading);
    let result;
    // The bar shows only for an upload that takes a while, not for a quick tick.
    const showBar = setTimeout(() => { if (activeGeneration === generation && !signal.aborted && !uploading.deleted) $('upload-progress').hidden = false; }, 1000);
    // The pieces the cloud does not have yet come from this browser's encrypted copy of the file.
    const source = !uploading.deleted && uploading.local ? base64ToBytes((await decryptEnvelope(activeClient.credentials.vaultKey, JSON.parse(uploading.local), aad(uploading.prepared.id))).content) : undefined;
    // Thrown away here: the deleted version says so itself, so other devices remove the file without asking.
    try { result = uploading.deleted ? await activeClient.removeByHand(uploading.prepared.id, uploading.prepared.baseRevision, { signal }) : await activeClient.commitWrite(uploading.prepared, {
      resumable: true, signal, source,
      onProgress: ({ phase, transferredBytes, totalBytes }) => {
        if (activeGeneration !== generation || signal.aborted) return;
        const progress = $('upload-progress');
        progress.max = totalBytes;
        progress.value = transferredBytes;
        $('sync-status').textContent = phase === 'committed' ? 'Cloud version confirmed.' : phase === 'committing' ? 'Encrypted bytes confirmed. Finalizing cloud version...' : `${Math.floor(transferredBytes / 1024)} / ${Math.ceil(totalBytes / 1024)} KiB encrypted bytes confirmed.`;
      },
    }); }
    catch (error) {
      signal.throwIfAborted();
      if (error.status !== 409) throw error;
      let remote;
      try { remote = await activeClient.read(uploading.prepared.id); }
      catch (readError) {
        if (readError.status !== 404) throw readError;
        // The cloud cleared this file after 30 days in the trash: a deletion is done, an edit uploads as a new file next time.
        await store('delete', uploadKey);
        const latest = await store('get', key);
        if (latest?.deleted) { await store('delete', key); files.delete(pending.prepared.id); }
        else if (latest) { latest.prepared.baseRevision = 0; await store('put', key, latest); const entry = files.get(pending.prepared.id); if (entry) entry.revision = 0; }
        changed = true;
        continue;
      }
      const expected = await decryptEnvelope(activeClient.credentials.vaultKey, JSON.parse(uploading.local ?? uploading.prepared.envelope), `jotdrop:object:v1:${activeClient.credentials.vaultId}:${uploading.prepared.id}`);
      if (remote.deleted === uploading.deleted && remote.file.path === expected.path && remote.file.content === expected.content) result = { revision: remote.revision };
      else if (!uploading.deleted && await mergeWithCloud(activeClient, key, uploadKey, uploading, remote)) {
        changed = mergedAgain = true;
        continue;
      } else {
        const entry = files.get(pending.prepared.id);
        if (entry) { entry.conflict = true; changed = true; }
        continue;
      }
    }
    finally { clearTimeout(showBar); }
    if (activeGeneration !== generation) return;
    const latest = await store('get', key);
    if (latest?.queueId === uploading.queueId) {
      const entry = files.get(pending.prepared.id);
      if (entry) {
        entry.revision = result.revision;
        entry.pending = false;
        changed = true;
        await cacheEntry(entry);
      }
    }
    await store('ack', key, { queueId: uploading.queueId, revision: result.revision });
  }
  let more = true, loaded = 0, toLoad = 0, shownAt = Date.now();
  while (more) {
    signal.throwIfAborted();
    const result = await activeClient.listChanges(cursor);
    const latest = new Map();
    for (const change of result.changes) {
      // The time machine steps per minute with a change.
      const minute = change.updatedAt.slice(0, 16);
      if (!(moments.get(minute) > change.updatedAt)) moments.set(minute, change.updatedAt);
      latest.set(change.id, change);
    }
    // Skip what this browser already has; a trash clear-out (deleted, size 0) keeps the revision, so always read it.
    const reads = [...latest.values()].filter((change) => files.get(change.id)?.revision !== change.revision || (change.deleted && !change.size));
    // Small notes first, so cards appear before large attachments finish.
    reads.sort((a, b) => a.size - b.size);
    toLoad += reads.length;
    for (const change of reads) {
      if (activeGeneration !== generation) return;
      $('sync-status').textContent = `Loading your notes... ${loaded++} / ${toLoad}`;
      if (changed && Date.now() - shownAt >= 1000) { render(); shownAt = Date.now(); }
      if (await store('get', `${keyPrefix}${change.id}`)) continue;
      let entry;
      try { entry = await activeClient.read(change.id); }
      catch (error) {
        // In a group someone else writes the files: one that does not open is left out, and nobody's sync stops.
        if (activeSpace && unreadableFile(error)) { unreadable++; continue; }
        if (error.status !== 404) throw error;
        // A full free cloud clears notes that sat in the trash for 30 days.
        if (activeGeneration !== generation) return;
        if (files.delete(change.id)) changed = true;
        await store('delete', `${cachePrefix()}${change.id}`);
        continue;
      }
      if (activeGeneration !== generation) return;
      files.set(change.id, entry);
      changed = true;
      await cacheEntry(entry);
    }
    cursor = result.cursor;
    more = result.hasMore;
  }
  updateTimeline();
  // Files saved before encrypted pieces move into pieces once, so storage counts their real size.
  if (legacy) {
    const shrinking = ({ done, total }) => { if (activeGeneration === generation) $('sync-status').textContent = `Making your cloud storage smaller... ${done} / ${total}`; };
    shrinking({ done: 0, total: legacy });
    await activeClient.convertLegacy({ signal, onProgress: shrinking });
  }
  const refreshed = await showPlan(activeClient, activeGeneration);
  if (activeGeneration !== generation) return;
  if (!activeSpace && refreshed?.mail?.enabled && refreshed.mail.pending) {
    try { await convertMail(activeClient, refreshed.mail, activeGeneration, signal); }
    catch (error) { signal.throwIfAborted(); message(errorText(error)); }
  }
  if (activeGeneration !== generation) return;
  const pending = await store('entries', keyPrefix);
  const conflicts = [...files.values()].filter((entry) => entry.conflict).length;
  if (unreadable) message(`${unreadable} file(s) in this group could not be opened and are left out.`);
  // The merged note goes up right after this sync.
  if (mergedAgain) setTimeout(() => { if (activeGeneration === generation) void sync(); }, 0);
  // Step 3 (5.5, 5.9), only after a complete and clean sync: nothing waiting, no conflict, nothing merged again, nothing
  // unreadable, not on hold and not at an earlier moment.
  if (labelsKnown && !activeSpace && !onHold && !moment && !signal.aborted && !pending.length && !conflicts && !mergedAgain && !unreadable
    && await pushLabelList(activeClient, activeGeneration)) changed = true;
  if (activeGeneration !== generation) return;
  $('sync-status').textContent = activeSpace?.frozen ? 'This group is read-only.' : conflicts ? `${conflicts === 1 ? '1 note was' : `${conflicts} notes were`} changed in two places. Both versions are kept: select Resolve now.` : pending.length ? `${pending.length} encrypted change(s) waiting to upload.` : `Cloud copy up to date at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
  if (changed) render();
}

/** `force`: also on hold, as "Check again" does; otherwise a browser on hold asks the cloud at most every 30 minutes. */
async function sync(force = false) {
  if (!client || syncing || syncPaused || leavingAway) return syncing;
  if (onHold && !force && Date.now() - holdCheckedAt < HOLD_RECHECK_MS) return;
  const activeGeneration = generation;
  const controller = new AbortController();
  syncController = controller;
  $('sync').disabled = true;
  // Only a sync that takes a while can be paused: a quick check every 30 seconds that showed the button
  // and hid it again added a toolbar row on some widths and moved the whole page (Eric, 27 Oct).
  const showPause = setTimeout(() => { if (syncController === controller) $('pause-sync').hidden = false; }, 1000);
  syncing = performSync(controller.signal).then(() => (onHold ? undefined : checkListLinks(activeGeneration))).then(() => { if (!onHold) void checkSharedKeyDaily().catch(() => {}); }).catch((error) => {
    if (activeGeneration !== generation) return;
    if (error?.code === 'device-paused') { heldByCloud(); return; }
    // A page session refused: over, unless it happened in a group, where it may only mean removed from that group.
    if (pageSession && error?.status === 401) {
      if (!activeSpace || error.code === 'session-ended') { lock(SESSION_ENDED); return; }
      void ownClient.call('/devices/session').catch(sessionLost);
    } else if (error?.status === 401 && !activeSpace) signedOut = true;
    // Removed from a group or the group went read-only: that goes for this group only.
    if (activeSpace && (error.status === 401 || error.code === 'space-frozen' || error.code === 'space-unfinished')) void refreshSpaces();
    $('sync-status').textContent = syncPaused ? 'Sync paused. Encrypted drafts stay on this browser. Select Resume sync to continue.' : signedOut ? 'This browser is signed out. Encrypted drafts stay on this browser.' : 'Cloud unavailable. Encrypted drafts stay on this browser.';
    if (!syncPaused) message(errorText(error));
    render();
  }).finally(() => {
    clearTimeout(showPause);
    if (syncController !== controller) return;
    syncing = undefined;
    syncController = undefined;
    $('sync').disabled = false;
    $('sync').textContent = syncPaused ? 'Resume sync' : 'Sync now';
    $('pause-sync').hidden = true;
    $('upload-progress').hidden = true;
    $('sync-status').classList.remove('checking');
    if (syncPaused && !$('workspace').hidden) $('sync').focus();
  });
  return syncing;
}

function openEditor(entry) {
  // A note on its way opens once it is there (A15, rule 3), also from the photo viewer or Ask JotDrop.
  if (entry && moving.has(entry.id)) return message('This note is still moving.');
  // Undo never works under an open note: the editor would show the old text and save it back (rule 10).
  hideToast();
  hideListNotice();
  discardVoice();
  resetPhoto();
  $('editor').classList.toggle('in-space', Boolean(activeSpace));
  editing = entry;
  editingRevision = entry?.revision;
  // A note without an expiry date gets the usual warning, a week before, as soon as a date is filled in.
  $('note-warn').value = entry && validExpires(noteParts(noteText(entry.file), entry.file.path).expires) ? '' : DEFAULT_WARN;
  $('note-path').value = entry?.file.path || `notes/${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.md`;
  $('note-path').readOnly = Boolean(entry);
  pathTyped = false;
  $('note-content').value = entry ? noteText(entry.file) : '';
  renderNoteMedia(entry);
  syncSimple();
  refreshProperties();
  $('editor-message').textContent = onHold ? 'Sync is on hold on this browser: you can read this note, but changes cannot be saved here.' : 'Changes are saved only when you select Save note.';
  $('history').hidden = true;
  $('history-list').replaceChildren();
  for (const id of ['note-history', 'note-download', 'note-delete']) $(id).hidden = !entry;
  $('note-archived').hidden = !entry || entry.deleted || !entry.file.path.startsWith('notes/Archive/');
  const index = entry ? navOrder.indexOf(entry.id) : -1;
  $('note-prev').hidden = $('note-next').hidden = index < 0 || navOrder.length < 2;
  $('note-prev').disabled = index <= 0;
  $('note-next').disabled = index >= navOrder.length - 1;
  if (!$('editor').open) $('editor').showModal();
  void loadFormattedEditor();
  (markdownMode ? $('note-content') : entry ? bodyEditor : $('note-title')).focus();
  showFormatState();
}

$('editor').addEventListener('close', () => { renderNoteMedia(); closeEmojiPanel(); });

// How a keyboard leaves the note's text: Tab on a list line changes the item's level (design kaarten-en-lijsten).
// Escape closes the whole editor here, so the way out is Ctrl+M, CodeMirror's own switch for Tab.
const LIST_KEYS_HINT = 'In a list, Tab and Shift+Tab change the level of an item, and Alt+Up and Alt+Down move it. To leave the note with Tab, press Ctrl+M first.';

// The note's text box as the formatting buttons see it (design opmaak-editor): the formatted editor when it has
// loaded, else a plain text box. Both answer the same few calls, so the buttons work the same in either.
function plainArea(area) {
  const selection = () => ({ from: area.selectionStart ?? area.value.length, to: area.selectionEnd ?? area.value.length });
  const replace = (edit) => {
    if (!edit) return false;
    area.focus();
    area.setSelectionRange(edit.from, edit.to);
    // insertText keeps the browser's own undo; setting the text is the fallback.
    if (!document.execCommand('insertText', false, edit.insert)) {
      area.setRangeText(edit.insert, edit.from, edit.to, 'end');
      area.dispatchEvent(new Event('input'));
    }
    const at = edit.selFrom ?? edit.from + edit.insert.length;
    area.setSelectionRange(at, edit.selTo ?? at);
    showFormatState();
    return true;
  };
  return {
    element: area,
    getValue: () => area.value,
    setValue: (text) => { area.value = text; },
    focus: () => area.focus(),
    getSelection: selection,
    setSelection: (from, to = from) => area.setSelectionRange(from, to),
    replace,
    insertText(text) { const { from, to } = selection(); return replace({ from, to, insert: text, selFrom: from + text.length }); },
    apply(command) {
      const { from, to } = selection();
      const edit = command === 'indent' || command === 'outdent' ? indentEdit(area.value, from, to, command === 'indent' ? 'in' : 'out')
        : command === 'checklist' ? checklistEdit(area.value, from, to, moveChecked) : applyFormat(area.value, from, to, command);
      if (!edit) { area.focus(); return false; }
      return replace(edit);
    },
    activeFormats() { const { from, to } = selection(); return activeFormats(area.value, from, to); },
    context: () => 'text',
    // A text box keeps its own history and does not say what is in it: the two buttons are always on here.
    undo() { area.focus(); return document.execCommand('undo'); },
    redo() { area.focus(); return document.execCommand('redo'); },
    canUndo: () => true,
    canRedo: () => true,
    flush() {},
  };
}
const rawArea = plainArea($('note-content'));
let bodyEditor = plainArea($('note-body'));
/** The text box the buttons work on now: the whole file in the Markdown view, else the note's text. */
const editArea = () => (markdownMode ? rawArea : bodyEditor);

// The formatted editor (CodeMirror 6, cloud/web/editor.mjs) loads when the browser has a moment, or when a note opens.
// Until then, and whenever it cannot load, the plain text box works as before: never an empty editor.
let formattedEditor;
function loadFormattedEditor() {
  formattedEditor ??= import('/editor.mjs').then(mountFormattedEditor).catch((error) => {
    console.warn('The formatted editor did not load; the plain text box stays.', error);
  });
  return formattedEditor;
}
function mountFormattedEditor({ createBodyEditor }) {
  const area = $('note-body'), focused = document.activeElement === area;
  const { selectionStart, selectionEnd } = area;
  const editor = createBodyEditor({
    parent: $('note-editor'),
    value: area.value,
    labels: {
      note: 'Note', placeholder: 'Take a note…', done: 'Done', keys: LIST_KEYS_HINT, drag: 'Drag to move', deleteItem: 'Delete item',
      addItem: 'List item', checkedItems: (count) => `${count} checked item${count === 1 ? '' : 's'}`, showChecked: 'Show checked items', hideChecked: 'Hide checked items',
    },
    moveChecked: () => moveChecked,
    checkedFolded,
    onCheckedFold: keepCheckedFold,
    onChange: () => { hideListNotice(); syncRaw(); },
    onState: showFormatState,
    // One item gone shows; sub-items that went along with it are told (design checklists-77-v2, 24.4).
    onItemDeleted: (count) => { if (count) listNotice(deletedWithSubs(count)); },
    // A table button or the emoji panel keeps the table bar, as long as no other place gets the focus.
    isTableTool: (element) => $('table-bar').contains(element) || $('emoji-panel').contains(element),
  });
  $('note-editor').hidden = false;
  area.hidden = true;
  bodyEditor = editor;
  if (focused) { editor.focus(); editor.setSelection(selectionStart, selectionEnd); }
}
(window.requestIdleCallback || ((run) => setTimeout(run, 1500)))(() => void loadFormattedEditor(), { timeout: 5000 });
// The label still names the note's text box; a click on it goes to the formatted editor once that is there.
$('note-body-label').addEventListener('click', (event) => { if (bodyEditor.element !== $('note-body')) { event.preventDefault(); bodyEditor.focus(); } });

// The Markdown file in #note-content is the single source; title, text and the controls edit it.
let markdownMode = false;
let pathTyped = false;
$('note-path').addEventListener('input', () => { pathTyped = true; });
try { markdownMode = localStorage.getItem('jotdrop-editor-mode') === 'markdown'; } catch { /* The simple editor is the default. */ }
function setMarkdownMode(on) {
  // A table cell that is still open goes into the text first.
  if (on) bodyEditor.flush();
  markdownMode = on;
  $('markdown-mode').setAttribute('aria-pressed', String(on));
  // The state is in words too, not only in a color: "Markdown" or "✓ Markdown".
  $('markdown-mode').textContent = on ? '✓ Markdown' : 'Markdown';
  $('markdown-editor').hidden = !on;
  $('simple-editor').hidden = on;
  if (!on) syncSimple();
  try { localStorage.setItem('jotdrop-editor-mode', on ? 'markdown' : 'simple'); } catch { /* Keep the choice for this page. */ }
  showFormatState();
}
setMarkdownMode(markdownMode);
$('markdown-mode').addEventListener('click', () => setMarkdownMode(!markdownMode));

function syncSimple() {
  const { title, body } = splitNote($('note-content').value);
  $('note-title').value = title;
  bodyEditor.setValue(body);
  // The same words as the note before (then the editor keeps its text): this note's own checked items may be folded
  // or not, and "Move checked items to the bottom" may have changed meanwhile.
  bodyEditor.refreshChecked?.();
}
function syncRaw() {
  $('note-content').value = joinNote({ front: splitNote($('note-content').value).front, title: $('note-title').value, body: bodyEditor.getValue() });
  refreshProperties();
}
$('note-title').addEventListener('input', syncRaw);
$('note-body').addEventListener('input', syncRaw);
$('note-title').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); bodyEditor.focus(); } });

// The formatting bar (design opmaak-editor, part 5.3, and kaarten-en-lijsten, part 7): Bold · Italic · Heading · Bulleted ·
// Numbered · Checklist · Indent · Outdent ·
// Highlight · Table · Emoji · More. While a table cell has the focus, the table bar takes its place.
const FORMAT_MORE = [['strike', 'Strikethrough'], ['quote', 'Quote'], ['code', 'Code'], ['rule', 'Dividing line']];

// What a checklist action took along that you did not see (design checklists-77-v2, 4.5 and 24.4): a strip under the
// note's text, for a few seconds, without a button. The next change to the note sends it off, and so does its cross.
const LIST_NOTICE_MS = 4000;
let listNoticeTimer;
function listNotice(text) {
  clearTimeout(listNoticeTimer);
  $('list-notice-text').textContent = text;
  $('list-notice').hidden = false;
  listNoticeTimer = setTimeout(hideListNotice, LIST_NOTICE_MS);
}
function hideListNotice() {
  clearTimeout(listNoticeTimer);
  $('list-notice').hidden = true;
}
$('list-notice-dismiss').addEventListener('click', hideListNotice);
$('editor-form').addEventListener('input', hideListNotice);
const deletedWithSubs = (count) => `Item and ${count} sub-item${count === 1 ? '' : 's'} deleted`;

/**
 * The checklist actions under More (design checklists-77, 6.4): for the item with the caret "Move up", "Move down" and
 * "Delete item", for the whole note "Uncheck all items" and "Delete checked items". Each is one replacement from the
 * shared core, and is only offered when it would change something. The way to move an item without dragging it.
 */
function listActions() {
  const area = editArea(), text = area.getValue(), { from, to } = area.getSelection();
  const line = text.slice(0, from).split('\n').length - 1, items = [];
  const offer = (label, edit, notice = '') => {
    if (edit) items.push({ label, action: () => { area.replace(edit); if (notice) listNotice(notice); showFormatState(); } });
  };
  // The formatted editor knows where a header stands in the way: nothing moves past one.
  const move = (direction) => (area.itemMove ? area.itemMove(direction) : moveItemEdit(text, line, direction, from, to));
  offer('Move up', move('up'));
  offer('Move down', move('down'));
  const gone = deleteItemEdit(text, line, from, to);
  offer('Delete item', gone, gone?.count ? deletedWithSubs(gone.count) : '');
  offer('Uncheck all items', uncheckAllEdit(text, from, to), 'All items unchecked');
  const checked = deleteCheckedEdit(text, from, to);
  offer('Delete checked items', checked, checked && `${checked.count} checked item${checked.count === 1 ? '' : 's'} deleted`);
  return items;
}

function showFormatState(state) {
  const area = editArea();
  const context = state?.context ?? area.context();
  const active = state?.active ?? area.activeFormats();
  const table = context === 'table' && !markdownMode;
  $('format-bar').hidden = table;
  $('table-bar').hidden = !table;
  // Undo and Redo: switched off when there is nothing to take back or to do again. `state` is the formatted editor's.
  const canUndo = (markdownMode ? undefined : state?.canUndo) ?? area.canUndo(), canRedo = (markdownMode ? undefined : state?.canRedo) ?? area.canRedo();
  for (const button of document.querySelectorAll('#format-bar [data-history], #table-bar [data-history]')) button.disabled = !(button.dataset.history === 'undo' ? canUndo : canRedo);
  for (const button of document.querySelectorAll('#format-bar [aria-pressed], #table-bar [aria-pressed]')) {
    const name = button.dataset.format || button.dataset.table;
    button.setAttribute('aria-pressed', String(active.includes(name)));
  }
}
for (const bar of ['format-bar', 'table-bar']) {
  // Pressing a button keeps the caret, the selection and an open table cell where they are.
  $(bar).addEventListener('mousedown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
  $(bar).addEventListener('click', (event) => {
    const step = event.target.closest('button[data-history]')?.dataset.history;
    if (!step) return;
    if (step === 'undo') editArea().undo(); else editArea().redo();
    showFormatState();
  });
}
$('format-bar').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-format]');
  if (!button) return;
  const command = button.dataset.format;
  if (command === 'emoji') toggleEmojiPanel();
  else if (command === 'more') showMenu(button, [...FORMAT_MORE.map(([name, label]) => ({ label, action: () => { editArea().apply(name); showFormatState(); } })), ...listActions()]);
  else { editArea().apply(command); showFormatState(); }
});
$('table-bar').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-table]');
  if (!button) return;
  const command = button.dataset.table;
  if (command === 'deleteTable' && !confirm('Delete this table? Undo with Ctrl+Z.')) return;
  bodyEditor.apply(command);
  showFormatState();
});
// The plain text boxes get the shortcuts too; the formatted editor has its own. Tab and Shift+Tab as there: on a list
// line they change the item's level, elsewhere (or after Ctrl+M) they leave the box.
let tabLeaves = false;
for (const area of [$('note-body'), $('note-content')]) {
  area.addEventListener('keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'm') { event.preventDefault(); tabLeaves = !tabLeaves; return; }
    // Alt+arrows move the list item with the caret among its siblings, as in the formatted editor; off a list the
    // keys do what they did.
    if (event.altKey && !mod && !event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const { selectionStart: from, selectionEnd: to, value } = area;
      const line = value.slice(0, from).split('\n').length - 1;
      if (!itemSpan(value, line)) return;
      event.preventDefault();
      editArea().replace(moveItemEdit(value, line, event.key === 'ArrowUp' ? 'up' : 'down', from, to));
      return;
    }
    if ((event.key === 'Tab' && !mod && !event.altKey && !tabLeaves) || (mod && !event.altKey && !event.shiftKey && (event.key === ']' || event.key === '['))) {
      const tab = event.key === 'Tab', out = tab ? event.shiftKey : event.key === '[';
      const { selectionStart: from, selectionEnd: to, value } = area;
      const first = value.slice(0, from).split('\n').length - 1, last = value.slice(0, to).split('\n').length - 1;
      const onList = listLevels(value).slice(first, last + 1).some((level) => level >= 0);
      if (tab && !onList && !indentEdit(value, from, to, 'in') && !indentEdit(value, from, to, 'out')) return;
      event.preventDefault();
      editArea().apply(out ? 'outdent' : 'indent');
      return;
    }
    if (!mod || event.altKey || event.shiftKey || !['b', 'i'].includes(event.key.toLowerCase())) return;
    event.preventDefault();
    editArea().apply(event.key.toLowerCase() === 'b' ? 'bold' : 'italic');
  });
  for (const type of ['keyup', 'mouseup', 'input', 'focus']) area.addEventListener(type, () => showFormatState());
  // Several lines pasted in a list item: every line an item of its own, as in the formatted editor.
  area.addEventListener('paste', (event) => {
    const pasted = event.clipboardData?.getData('text/plain');
    const edit = pasted ? pasteLinesEdit(area.value, area.selectionStart, area.selectionEnd, pasted) : null;
    if (!edit) return;
    event.preventDefault();
    editArea().replace(edit);
  });
}

// Emoji (design part 10b, Eric's choice "a button with a panel"): about 60 common ones and the last used ones. The full
// set is the system's own: Windows key + . on Windows, Ctrl + Cmd + Space on a Mac, the keyboard on a phone.
const EMOJI = [
  ['Smileys', [['😀', 'grinning face'], ['😂', 'tears of joy'], ['😊', 'smiling face'], ['😍', 'heart eyes'], ['🤔', 'thinking face'], ['😎', 'sunglasses'], ['😢', 'crying face'], ['😮', 'surprised face'], ['😴', 'sleeping face'], ['🥳', 'party face']]],
  ['Hands', [['👍', 'thumbs up'], ['👎', 'thumbs down'], ['👏', 'clapping hands'], ['🙏', 'folded hands'], ['👋', 'waving hand'], ['💪', 'flexed biceps'], ['🤝', 'handshake'], ['✌️', 'victory hand']]],
  ['Hearts', [['❤️', 'red heart'], ['🧡', 'orange heart'], ['💛', 'yellow heart'], ['💚', 'green heart'], ['💙', 'blue heart'], ['💜', 'purple heart'], ['🖤', 'black heart'], ['💔', 'broken heart']]],
  ['Ticks and stars', [['✅', 'check mark button'], ['✔️', 'check mark'], ['☑️', 'ticked box'], ['❌', 'cross mark'], ['⭐', 'star'], ['🌟', 'glowing star'], ['✨', 'sparkles'], ['⚡', 'lightning'], ['🔥', 'fire'], ['💯', 'hundred points']]],
  ['Food', [['☕', 'coffee'], ['🍕', 'pizza'], ['🍎', 'apple'], ['🥗', 'salad'], ['🍰', 'cake'], ['🍷', 'wine'], ['🥖', 'bread'], ['🧀', 'cheese']]],
  ['Travel', [['✈️', 'airplane'], ['🚗', 'car'], ['🚲', 'bicycle'], ['🏠', 'house'], ['🏖️', 'beach'], ['🗺️', 'map'], ['🧳', 'luggage'], ['⛰️', 'mountain']]],
  ['Symbols', [['📌', 'pin'], ['📅', 'calendar'], ['⏰', 'alarm clock'], ['💡', 'light bulb'], ['📝', 'memo'], ['🎁', 'gift'], ['🎉', 'party popper'], ['⚠️', 'warning'], ['❓', 'question mark'], ['💬', 'speech balloon']]],
];
const emojiNames = new Map(EMOJI.flatMap(([, list]) => list));
function recentEmoji() {
  try { return (JSON.parse(localStorage.getItem('jotdrop-emoji-recent') || '[]')).filter((emoji) => emojiNames.has(emoji)).slice(0, 8); } catch { return []; }
}
function renderEmojiPanel() {
  const panel = $('emoji-panel');
  const group = (title, list) => {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const row = document.createElement('div');
    row.className = 'emoji-row';
    for (const [emoji, name] of list) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = emoji;
      button.title = name;
      button.setAttribute('aria-label', name);
      button.dataset.emoji = emoji;
      row.append(button);
    }
    section.append(heading, row);
    return section;
  };
  const hint = document.createElement('p');
  hint.className = 'emoji-hint';
  hint.textContent = 'More emoji: Windows key + . on Windows, Ctrl + Cmd + Space on a Mac, or the keyboard of your phone.';
  const recent = recentEmoji();
  panel.replaceChildren(...(recent.length ? [group('Recently used', recent.map((emoji) => [emoji, emojiNames.get(emoji)]))] : []), ...EMOJI.map(([title, list]) => group(title, list)), hint);
}
function toggleEmojiPanel() {
  const panel = $('emoji-panel'), open = panel.hidden;
  if (!open) { closeEmojiPanel(); return; }
  renderEmojiPanel();
  panel.hidden = false;
  $('format-bar').querySelector('[data-format="emoji"]').setAttribute('aria-expanded', 'true');
}
function closeEmojiPanel() {
  $('emoji-panel').hidden = true;
  $('format-bar').querySelector('[data-format="emoji"]').setAttribute('aria-expanded', 'false');
}
$('emoji-panel').addEventListener('mousedown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
$('emoji-panel').addEventListener('click', (event) => {
  const emoji = event.target.closest('button[data-emoji]')?.dataset.emoji;
  if (!emoji) return;
  // An emoji is plain text in the note: one insertion at the caret, as any other button.
  editArea().insertText(emoji);
  try { localStorage.setItem('jotdrop-emoji-recent', JSON.stringify([emoji, ...recentEmoji().filter((own) => own !== emoji)].slice(0, 8))); } catch { /* Recent emoji are a convenience. */ }
  closeEmojiPanel();
});
$('editor').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('emoji-panel').hidden) { event.preventDefault(); event.stopPropagation(); closeEmojiPanel(); editArea().focus(); }
}, true);
$('note-content').addEventListener('input', refreshProperties);
// Voice memos and recognized text are added to the end of the note in either view.
function appendToNote(text) {
  $('note-content').value += text;
  syncSimple();
  refreshProperties();
}

function changeProperties(changes) {
  try {
    if (changes.reminder === null) for (const field of ['reminder_repeat', 'reminder_until', 'reminder_limit', 'reminder_done']) changes[field] = null;
    if ('reminder' in changes || 'reminder_repeat' in changes) changes.reminder_done = null;
    $('note-content').value = updateMetadata($('note-content').value, changes);
    $('editor-message').textContent = 'Changes are saved only when you select Save note.';
  } catch (error) { $('editor-message').textContent = errorText(error); }
  refreshProperties();
}

for (const [value, label] of colorNames) {
  const swatch = document.createElement('button');
  swatch.type = 'button';
  swatch.className = `swatch note-${value}`;
  swatch.setAttribute('role', 'radio');
  swatch.setAttribute('aria-label', label);
  swatch.title = label;
  swatch.dataset.color = value;
  swatch.addEventListener('click', () => changeProperties({ color: value === 'default' ? null : value }));
  $('note-colors').append(swatch);
}

function chips(container, values, prefix, onRemove) {
  container.replaceChildren(...values.map((value) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.append(`${prefix}${value}`);
    const remove = button('×', () => onRemove(value));
    remove.setAttribute('aria-label', `Remove ${prefix}${value}`);
    chip.append(remove);
    return chip;
  }));
}

let repeatShown;
function refreshProperties() {
  const parts = noteParts($('note-content').value, $('note-path').value);
  $('note-pinned').setAttribute('aria-pressed', String(parts.pinned));
  for (const swatch of $('note-colors').children) swatch.setAttribute('aria-checked', String(swatch.dataset.color === parts.color));
  // The chosen color is also named in text, so it never depends on seeing color.
  $('color-name').textContent = colorNames.find(([value]) => value === parts.color)[1];
  chips($('label-chips'), parts.labels, '', (label) => changeProperties({ jotdrop_labels: parts.labels.filter((own) => own !== label).length ? parts.labels.filter((own) => own !== label) : null }));
  chips($('tag-chips'), parts.tags, '#', (tag) => changeProperties({ tags: parts.tags.filter((own) => own !== tag).length ? parts.tags.filter((own) => own !== tag) : null }));
  $('label-options').replaceChildren(...allLabels().map((label) => new Option(label)));
  $('tag-options').replaceChildren(...allTags().map((tag) => new Option(tag)));
  $('note-order').value = parts.order ?? '';
  $('note-reminder').value = parts.reminder;
  $('note-expires').value = validExpires(parts.expires);
  // Re-render the repeat picker only when its value changed, so typing in it keeps focus.
  const key = JSON.stringify([parts.reminder ? 1 : 0, parts.repeat, parts.until, parts.limit]);
  if (key !== repeatShown) { repeatShown = key; renderRepeat(parts); }
}

function allTags() {
  const tags = new Map();
  for (const entry of files.values()) if (!entry.deleted && isMarkdown(entry.file.path)) for (const tag of noteParts(noteText(entry.file), entry.file.path).tags) tags.set(tag.toLowerCase(), tag);
  return [...tags.values()].sort((a, b) => a.localeCompare(b));
}

for (const [id, field] of [['label-input', 'labels'], ['tag-input', 'tags']]) {
  const add = () => {
    let value = $(id).value.trim();
    // Tags are single words, as in Obsidian.
    if (field === 'tags') value = value.replace(/^#/, '').replace(/\s+/g, '-');
    $(id).value = '';
    if (!value) return;
    const parts = noteParts($('note-content').value, $('note-path').value);
    const current = field === 'tags' ? parts.tags : parts.labels;
    if (current.some((own) => own.toLowerCase() === value.toLowerCase())) return;
    changeProperties({ [field === 'tags' ? 'tags' : 'jotdrop_labels']: [...current, value] });
  };
  $(id).addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); add(); } });
  $(id).addEventListener('change', add);
}

$('note-pinned').addEventListener('click', () => changeProperties({ pinned: $('note-pinned').getAttribute('aria-pressed') === 'true' ? null : true }));
$('note-reminder').addEventListener('change', () => changeProperties({ reminder: $('note-reminder').value || null }));
$('clear-reminder').addEventListener('click', () => changeProperties({ reminder: null }));
// An expiry date puts the note in the Paper drawer; "Warn me" sets the reminder that early, replacing any other reminder.
$('note-warn').append(new Option('No warning', ''), ...WARN_OPTIONS.map(({ key, label }) => new Option(label, key)));
function changeExpires() {
  const expires = validExpires($('note-expires').value);
  if (!expires) { changeProperties({ expires: null }); return; }
  const parts = noteParts($('note-content').value, $('note-path').value);
  const changes = { expires, jotdrop_labels: withPaperDrawer(parts.labels) };
  const reminder = warnReminder(expires, $('note-warn').value);
  if (reminder) Object.assign(changes, { reminder, reminder_repeat: null, reminder_until: null, reminder_limit: null });
  changeProperties(changes);
}
$('note-expires').addEventListener('change', changeExpires);
$('note-warn').addEventListener('change', changeExpires);
$('clear-expires').addEventListener('click', () => { $('note-warn').value = DEFAULT_WARN; changeProperties({ expires: null }); });
$('note-order').addEventListener('change', () => {
  const value = $('note-order').value.trim();
  if (value !== '' && !Number.isFinite(Number(value))) { $('editor-message').textContent = 'Manual position must be a finite number.'; refreshProperties(); return; }
  changeProperties({ order: value === '' ? null : Number(value) });
});

// The plugin's repeat picker: type, its details, and when it ends. Writes reminder_repeat/until/limit.
function renderRepeat(parts) {
  const root = $('repeat-editor');
  root.replaceChildren();
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const select = (label, options, value, onChange) => {
    const element = make('select');
    element.setAttribute('aria-label', label);
    element.append(...options.map(([optionValue, text]) => new Option(text, optionValue)));
    element.value = value;
    element.addEventListener('change', () => onChange(element.value));
    return element;
  };
  const repeat = parts.repeat;
  const type = !repeat ? 'none' : repeat.split(':')[0];
  const row = make('div', { className: 'repeat-row' });
  const typeLabel = make('label', { textContent: 'Repeat', htmlFor: 'repeat-type' });
  const typeSelect = select('Repeat', [['none', 'None'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly'], ['every', 'Every'], ['ordinal', 'On the']], type, (value) => {
    changeProperties(value === 'none' ? { reminder_repeat: null, reminder_until: null, reminder_limit: null } : { reminder_repeat: { daily: 'daily', weekly: 'weekly:1', monthly: 'monthly', yearly: 'yearly', every: 'every:1:days', ordinal: 'ordinal:1:1' }[value] });
  });
  typeSelect.id = 'repeat-type';
  typeSelect.disabled = !parts.reminder;
  row.append(typeLabel, typeSelect);
  root.append(row);
  if (!parts.reminder) { root.append(paragraph('Set a reminder first to repeat it.', 'editor-hint')); return; }
  const weekdays = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
  if (type === 'weekly') {
    const chosen = new Set(repeat.slice(7).split(',').map(Number));
    const days = make('div', { className: 'repeat-row' });
    for (const [day, label] of weekdays) {
      const toggle = button(label, () => {
        const next = new Set(chosen);
        if (next.has(day)) next.delete(day); else next.add(day);
        if (next.size) changeProperties({ reminder_repeat: `weekly:${[...next].sort((a, b) => a - b).join(',')}` });
      }, 'weekday');
      toggle.setAttribute('aria-pressed', String(chosen.has(day)));
      days.append(toggle);
    }
    root.append(days);
  } else if (type === 'every') {
    const [, n = '1', unit = 'days'] = repeat.split(':');
    const count = make('input', { type: 'number', min: '1', max: '999', step: '1', value: n });
    count.setAttribute('aria-label', 'Every how many');
    const units = select('Unit', [['days', 'days'], ['weeks', 'weeks'], ['months', 'months']], unit, (value) => changeProperties({ reminder_repeat: `every:${count.value}:${value}` }));
    count.addEventListener('change', () => { const value = Math.trunc(Number(count.value)); if (value >= 1 && value <= 999) changeProperties({ reminder_repeat: `every:${value}:${units.value}` }); else refreshProperties(); });
    const row = make('div', { className: 'repeat-row' });
    row.append(count, units);
    root.append(row);
  } else if (type === 'ordinal') {
    const [, k = '1', day = '1'] = repeat.split(':');
    const which = select('Which week', [['1', '1st'], ['2', '2nd'], ['3', '3rd'], ['4', '4th'], ['5', 'Last']], k, (value) => changeProperties({ reminder_repeat: `ordinal:${value}:${weekday.value}` }));
    const weekday = select('Weekday', weekdays.map(([value, label]) => [String(value), label]), day, (value) => changeProperties({ reminder_repeat: `ordinal:${which.value}:${value}` }));
    const row = make('div', { className: 'repeat-row' });
    row.append(which, weekday);
    root.append(row);
  }
  if (type === 'none') return;
  const ends = make('div', { className: 'repeat-row' });
  const endType = parts.limit ? 'after' : parts.until ? 'until' : 'never';
  ends.append(make('span', { textContent: 'Ends' }), select('Ends', [['never', 'Never'], ['after', 'After a number of times'], ['until', 'On date']], endType, (value) => {
    changeProperties(value === 'never' ? { reminder_until: null, reminder_limit: null } : value === 'after' ? { reminder_until: null, reminder_limit: 10 } : { reminder_limit: null, reminder_until: (parts.reminder || new Date().toISOString()).slice(0, 10) });
  }));
  if (endType === 'after') {
    const times = make('input', { type: 'number', min: '1', max: '9999', step: '1', value: parts.limit });
    times.setAttribute('aria-label', 'Number of times');
    times.addEventListener('change', () => { const value = Math.trunc(Number(times.value)); if (value >= 1) changeProperties({ reminder_limit: value }); else refreshProperties(); });
    ends.append(times);
  } else if (endType === 'until') {
    const date = make('input', { type: 'date', value: parts.until });
    date.setAttribute('aria-label', 'End date');
    date.addEventListener('change', () => { if (date.value) changeProperties({ reminder_until: date.value }); });
    ends.append(date);
  }
  root.append(ends);
}

// Markdown help: the codes most people forget, next to the text they type in.
$('markdown-help-toggle').addEventListener('click', () => {
  const open = $('markdown-help').hidden;
  $('markdown-help').hidden = !open;
  $('markdown-help-toggle').setAttribute('aria-expanded', String(open));
});

// Checklist button, as in the plugin and Android: start a task, give a bullet a box, or tick a task (moving it with
// "Move checked items to the bottom"). The formatting bar's Checklist button does the same, through the shared core.
$('insert-checklist').addEventListener('click', () => { editArea().apply('checklist'); showFormatState(); });

// Insert link: type a web address (a [text](address) link), or search your notes for a [[wikilink]], which uses the
// note's name when that is unique (Obsidian's convention). The old menu listed every note and covered the screen.
const NOTE_RESULTS = 8;
let urlDialog;
// A typed address becomes a Markdown link: a bare "example.com" gets https://, and the characters that would end the
// link early are written as %-codes. Returns '' when there is nothing usable.
function linkTarget(raw) {
  const text = raw.trim();
  if (!text) return '';
  const full = /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('#') || text.startsWith('/') ? text : `https://${text}`;
  return full.replace(/[\s()<>]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}
function closeUrlDialog() { $('url-dialog').close(); }
function putLink(link) {
  const { area, start, end } = urlDialog;
  closeUrlDialog();
  area.replace({ from: start, to: end, insert: link, selFrom: start + link.length });
}
function showUrlNotes() {
  const query = $('url-note').value.trim().toLowerCase(), list = $('url-notes');
  list.replaceChildren();
  list.hidden = !query;
  if (!query) return;
  const name = (path) => path.split('/').pop().replace(/\.md$/i, '');
  const notes = [...files.values()].filter((entry) => !entry.deleted && isMarkdown(entry.file.path) && entry.file.path !== $('note-path').value);
  const found = notes.map((entry) => ({ entry, title: noteParts(noteText(entry.file), entry.file.path).title }))
    .filter((item) => item.title.toLowerCase().includes(query) || item.entry.file.path.toLowerCase().includes(query))
    .sort((a, b) => a.title.localeCompare(b.title));
  for (const { entry, title } of found.slice(0, NOTE_RESULTS)) {
    const item = document.createElement('li'), button = Object.assign(document.createElement('button'), { type: 'button', textContent: title || name(entry.file.path) });
    button.addEventListener('click', () => {
      const unique = notes.filter((other) => name(other.file.path) === name(entry.file.path)).length === 1;
      putLink(`[[${unique ? name(entry.file.path) : entry.file.path.replace(/\.md$/i, '')}]]`);
    });
    item.append(button);
    list.append(item);
  }
  const hint = (textContent) => list.append(Object.assign(document.createElement('li'), { className: 'editor-hint', textContent }));
  if (!found.length) hint('No note found.');
  else if (found.length > NOTE_RESULTS) hint(`${found.length - NOTE_RESULTS} more: type more letters to narrow it down.`);
}
$('insert-link').addEventListener('click', () => {
  const area = editArea();
  const { from: start, to: end } = area.getSelection();
  const selected = area.getValue().slice(start, end);
  $('url-address').value = '';
  $('url-text').value = /\n/.test(selected) ? '' : selected;
  $('url-note').value = '';
  $('url-message').textContent = '';
  urlDialog = { area, start, end };
  showUrlNotes();
  $('url-dialog').showModal();
  $('url-address').focus();
});
$('url-note').addEventListener('input', showUrlNotes);
$('url-cancel').addEventListener('click', closeUrlDialog);
$('url-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const target = linkTarget($('url-address').value);
  if (!target) { $('url-message').textContent = 'Type a web address first.'; $('url-address').focus(); return; }
  const text = ($('url-text').value.trim() || $('url-address').value.trim()).replace(/([\\\[\]])/g, '\\$1');
  putLink(`[${text}](${target})`);
});

// Previous/next follow the card order, like the plugin; unsaved edits are saved first.
async function navigateEditor(delta) {
  const target = files.get(navOrder[navOrder.indexOf(editing?.id) + delta]);
  if (!target) return;
  bodyEditor.flush();
  if ($('note-content').value !== noteText(editing.file) && !await saveEditor()) return;
  openEditor(files.get(target.id) || target);
}
$('note-prev').addEventListener('click', () => void navigateEditor(-1));
$('note-next').addEventListener('click', () => void navigateEditor(1));
$('editor').addEventListener('keydown', (event) => {
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !$('note-prev').hidden) { event.preventDefault(); void navigateEditor(event.key === 'ArrowLeft' ? -1 : 1); }
});

function discardVoice() {
  if (voiceJob) {
    clearTimeout(voiceJob.timer);
    if (voiceJob.recorder?.state === 'recording') voiceJob.recorder.stop();
    voiceJob.stream?.getTracks().forEach((track) => track.stop());
  }
  voiceJob = undefined;
  $('start-voice').disabled = false;
  for (const id of ['stop-voice', 'retry-voice', 'download-voice']) $(id).hidden = true;
  $('editor-form').querySelector('button[type="submit"]').disabled = Boolean(photoJob);
}

async function keepVoice() {
  const job = voiceJob;
  if (!job?.blob || job.saving) return;
  job.saving = true;
  try {
    if (job.blob.size > maxFileBytes) throw fileTooLarge(`This recording is larger than ${maxFileText()}, your plan's maximum per file. Download it before closing this note.`);
    await queueFile(job.path, new Uint8Array(await job.blob.arrayBuffer()));
    if (voiceJob !== job || job.generation !== generation || !$('editor').open) return;
    appendToNote(`\n\n[Voice memo](${'../'.repeat($('note-path').value.split('/').length - 1)}${job.path})\n`);
    discardVoice();
    $('voice-message').textContent = 'Recording kept as an encrypted attachment. Select Save note to keep its link.';
  } catch (error) {
    if (voiceJob === job) { job.saving = false; $('voice-message').textContent = errorText(error); $('retry-voice').hidden = false; $('download-voice').hidden = false; }
  }
}

$('start-voice').addEventListener('click', async () => {
  if (voiceJob) return;
  const job = { generation, path: `attachments/voice-${crypto.randomUUID()}`, chunks: [], size: 0 };
  voiceJob = job;
  $('start-voice').disabled = true;
  $('editor-form').querySelector('button[type="submit"]').disabled = true;
  try {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Voice recording is unavailable. Use HTTPS or localhost, or upload an existing recording.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    if (voiceJob !== job || job.generation !== generation || !$('editor').open) { stream.getTracks().forEach((track) => track.stop()); return; }
    job.stream = stream;
    const preferred = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
    if (!preferred) throw new Error('This browser uses an unsupported recording format. Upload an existing recording instead.');
    job.recorder = new MediaRecorder(stream, { mimeType: preferred });
    const mime = job.recorder.mimeType;
    if (!/^(audio|video)\/(webm|ogg|mp4)(;|$)/.test(mime)) throw new Error('This browser uses an unsupported recording format. Upload an existing recording instead.');
    job.path += mime.includes('mp4') ? '.m4a' : mime.includes('ogg') ? '.ogg' : '.webm';
    job.recorder.ondataavailable = ({ data }) => { if (data.size) { job.chunks.push(data); job.size += data.size; if (job.size >= 3 * 1024 * 1024 && job.recorder.state === 'recording') job.recorder.stop(); } };
    job.recorder.onstop = () => {
      clearTimeout(job.timer);
      stream.getTracks().forEach((track) => track.stop());
      if (voiceJob !== job || job.generation !== generation) return;
      $('stop-voice').hidden = true;
      job.blob = new Blob(job.chunks, { type: mime });
      if (!job.blob.size) { discardVoice(); $('voice-message').textContent = 'No audio was captured. Try again or upload a recording.'; return; }
      void keepVoice();
    };
    job.recorder.onerror = () => { $('voice-message').textContent = 'Recording stopped unexpectedly. Keeping captured audio.'; if (job.recorder.state === 'recording') job.recorder.stop(); };
    job.recorder.start(1000);
    job.timer = setTimeout(() => { if (job.recorder.state === 'recording') job.recorder.stop(); }, 120000);
    $('stop-voice').hidden = false;
    $('voice-message').textContent = 'Recording on this device. Stops after two minutes or 3 MiB. Stop & keep before closing.';
  } catch (error) { if (voiceJob === job) { discardVoice(); $('voice-message').textContent = error.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow it in browser settings or upload a recording.' : errorText(error); } }
});
$('stop-voice').addEventListener('click', () => { if (voiceJob?.recorder?.state === 'recording') voiceJob.recorder.stop(); });
$('retry-voice').addEventListener('click', () => { void keepVoice(); });
$('download-voice').addEventListener('click', async () => { if (voiceJob?.blob) download(new Uint8Array(await voiceJob.blob.arrayBuffer()), voiceJob.path, voiceJob.blob.type); });

function closeEditor() {
  // An open table cell goes into the text first, so the comparison sees it.
  bodyEditor.flush();
  const original = editing ? noteText(editing.file) : '';
  if (($('note-content').value !== original || voiceJob) && !confirm('Close without saving these edits or recording?')) return;
  discardVoice();
  resetPhoto();
  $('editor').close();
  $('note-content').value = '';
  editing = undefined;
}

// Gives the Undo step for a note restored from the trash: back to the trash, when nobody changed it since.
async function restoreEntry(entry, revision = entry.revision, ask = true) {
    if (entry.pending) throw new Error('Sync this file before restoring an earlier cloud version.');
  if (ask && !confirm('Restore this version as a new cloud version?')) return;
  const restored = await client.restore(entry.id, revision, entry.revision);
  cursor = 0;
  // A sync that was already running read the changes before this one.
  await syncAgain();
  return async () => {
    const current = await settled(entry.id);
    if (!current || current.deleted || current.conflict || current.revision !== restored.revision) return false;
    return Boolean(await deleteEntry(current, false));
  };
}

// The slider steps through the minutes with a change; its last step is now.
function updateTimeline() {
  const range = $('timeline-range'), atNow = Number(range.value) >= Number(range.max);
  range.max = String(Math.max(moments.size - 1, 0));
  if (atNow) range.value = range.max;
}

const momentSteps = () => [...moments.values()].sort();

async function showMoment() {
  const steps = momentSteps(), index = Number($('timeline-range').value), request = ++momentRequest, activeClient = client;
  if (index >= steps.length - 1) {
    moment = undefined;
    $('timeline-moment').textContent = 'Now';
    $('timeline-restore').hidden = true;
    render();
    return;
  }
  const at = steps[index];
  $('timeline-moment').textContent = `Opening ${new Date(at).toLocaleString()}...`;
  const { objects } = await activeClient.snapshot(at);
  const shown = new Map(), unread = [];
  let locked = 0, cleared = 0;
  for (const object of objects) {
    const current = files.get(object.id);
    if (current && !current.pending && current.revision === object.revision) shown.set(object.id, current);
    else if (object.cleared) cleared++;
    else if (object.locked) locked++;
    else unread.push(object);
  }
  // A few at a time: the server serves a limited number of requests at once.
  for (let start = 0; start < unread.length; start += 8) {
    if (request !== momentRequest) return;
    for (const entry of await Promise.all(unread.slice(start, start + 8).map((object) => activeClient.read(object.id, object.revision)))) shown.set(entry.id, entry);
  }
  if (request !== momentRequest || activeClient !== client) return;
  // A moment comes back whole or not at all.
  moment = { at, objects, files: shown, locked: locked + cleared };
  $('timeline-moment').textContent = `${new Date(at).toLocaleString()}. Read-only.${locked ? ` ${locked} file(s) from then changed more than 30 days ago. JotDrop Plus shows and restores them.` : ''}${cleared ? ` ${cleared} file(s) from then were cleared to make room in the free storage, so this moment cannot be restored.` : ''}`;
  $('timeline-restore').hidden = false;
  $('timeline-restore').disabled = locked + cleared > 0;
  if (locked) offerPlus('JotDrop Plus keeps every version.');
  render();
}

function closeMoment() {
  momentRequest++;
  moment = undefined;
  $('timeline').hidden = true;
  $('time-machine').setAttribute('aria-expanded', 'false');
  render();
}

// Every change is a new version: files come back, files made later move to the trash, and nothing is erased.
async function restoreMoment() {
  const target = moment;
  if (!target || target.locked) return;
  const when = new Date(target.at).toLocaleString();
  if (!confirm(`Restore your notes and files to ${when}? Files made after that move to the trash. Every change is a new version, so the time machine can undo this.`)) return;
  // Compare against the newest cloud versions.
  await sync();
  if ([...files.values()].some((entry) => entry.pending || entry.conflict)) throw new Error('Sync and resolve your changes before restoring a moment.');
  const then = new Map(target.objects.map((object) => [object.id, object]));
  let changed = 0;
  try {
    for (const entry of [...files.values()]) {
      const object = then.get(entry.id);
      if (object?.revision === entry.revision) continue;
      if (!object || object.deleted) {
        if (!entry.deleted) { await client.removeByHand(entry.id, entry.revision); changed++; }
      } else { await client.restore(entry.id, object.revision, entry.revision); changed++; }
    }
  } finally {
    // Also after an error: show what did change.
    closeMoment();
    cursor = 0;
    await sync();
  }
  message(`Restored ${changed} file(s) to ${when}.`);
}

async function reviewConflict(entry) {
  const remote = await client.read(entry.id);
  download(base64ToBytes(entry.file.content), `local-draft-${entry.file.path.split('/').pop()}`);
  if (!confirm(`Your local draft has been downloaded. Keep the cloud version of "${remote.file.path}" in this workspace? Select Cancel to keep both unresolved.`)) return;
  const uploadKey = `${pendingPrefix()}${entry.id}`.replace('pending:', 'upload:');
  const uploading = await store('get', uploadKey);
  if (uploading && !uploading.deleted) await client.discardWrite(uploading.prepared);
  await cacheEntry(remote);
  await store('delete', [`${pendingPrefix()}${entry.id}`, uploadKey]);
  files.set(entry.id, remote);
  render();
  await sync();
}

// JotDrop on your other devices (Eric, 25 Dec 2026): where else JotDrop runs, in Devices & recovery and once after signing
// up. Open while this is the only device, and from then on as the person leaves it. In Devices & recovery without the apps the
// account already has, and gone when it has them all.
for (const place of document.querySelectorAll('.other-apps')) place.append($('other-apps').content.cloneNode(true));
for (const choice of document.querySelectorAll('.other-apps .get-plus')) choice.addEventListener('click', () => { $('other-devices-dialog').close(); showPlusOffer(); });
let otherDevicesSet = false;

async function renderDevices() {
  renderOldCopies();
  const result = await client.devices();
  if (!otherDevicesSet) {
    otherDevicesSet = true;
    $('other-devices').open = result.devices.filter((device) => !device.revoked).length === 1;
  }
  knownApps = appsOf(result.devices);
  const places = [...$('other-devices').querySelectorAll('[data-app]')];
  for (const place of places) place.hidden = knownApps.has(place.dataset.app);
  $('other-devices').hidden = places.every((place) => place.hidden);
  $('device-list').replaceChildren();
  // While the plan syncs fewer devices than there are, each row says whether it syncs: a word and a sign, not a colour.
  const hold = syncPlan?.state === 'ending' || syncPlan?.state === 'limited' ? syncPlan : null;
  for (const device of result.devices) {
    const row = document.createElement('div');
    row.className = 'device-row';
    const current = device.id === client.credentials.deviceId;
    const state = device.revoked || !hold ? '' : device.syncing ? ' · ✓ Syncing' : hold.state === 'ending' ? ` · On hold from ${shortDate(hold.pauseAt)}` : ' · On hold';
    const about = `${APP_NAMES[device.app] ? ` · ${APP_NAMES[device.app]}` : ''}${device.session ? ' · signs out when closed' : ''}${device.lastSeenAt ? ` · last used ${shortDate(device.lastSeenAt)}` : ''}`;
    row.append(paragraph(`${device.name}${current ? ' (this device)' : ''}${device.revoked ? ' - access revoked' : `${about}${state}`}`));
    if (!device.revoked && !current) row.append(button('Revoke access', async () => {
      if (!confirm(`Revoke future cloud access for "${device.name}"?`)) return;
      await client.revokeDevice(device.id);
      holdKey = '';
      // A place that comes free goes to this browser when it is on hold (sync pause rule 7): ask again at once.
      if (onHold) { if (syncing) await syncing; await sync(true); }
      await renderDevices();
    }, 'danger'));
    $('device-list').append(row);
  }
  renderSyncChoice(result.devices);
}

// A remembered browser stays signed in across reloads, like Keep: the connection is sealed with a key
// this browser keeps but cannot export. Lock workspace forgets it, so the password is needed again.
async function keepSignedIn(credentials) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  await store('put', 'session', { key, iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(credentials))) });
}
async function signedInCredentials() {
  const saved = await store('get', 'session');
  return saved && JSON.parse(decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.key, saved.data)));
}

async function openWorkspace(connected) {
  syncController?.abort();
  if (syncing) await syncing;
  const remembered = await store('get', 'connection');
  // A page session leaves the browser's storage alone: another tab may be a remembered browser.
  if (!pageSession) {
    if (remembered) await keepSignedIn(connected.credentials);
    else await store('delete', 'session');
  }
  // Signed in with Google or GitHub and no password: nothing could unlock a locked browser, so only Log out.
  $('lock').hidden = !pageSession && Boolean(remembered?.provider);
  client = connected;
  ownClient = connected;
  activeSpace = undefined;
  spacePlan = undefined;
  spaces.clear();
  goneSpaces.clear();
  syncPaused = false;
  signedOut = false;
  resetHold();
  $('sync').textContent = 'Sync now';
  generation++;
  cursor = 0;
  files.clear();
  moving.clear();
  moments.clear();
  closeMoment();
  $('opening').hidden = true;
  $('access').hidden = true;
  $('workspace').hidden = false;
  $('account-actions').hidden = false;
  // The checklist option only does something in the notes, so it is not in the top bar while signed out (#101).
  $('move-checked').hidden = false;
  $('straight-cards').hidden = false;
  $('card-images').hidden = false;
  const opened = generation;
  accountInfo(connected).then((account) => { if (generation === opened) showAccountEmail(account); }, () => { if (generation === opened) showAccountEmail(null); });
  $('access-code').value = '';
  $('new-password').value = '';
  $('confirm-password').value = '';
  $('unlock-password').value = '';
  await loadLocal();
  await loadLabelState();
  await loadAiSettings();
  render();
  // Back from the Stripe payment page.
  if (justPaid()) {
    forgetPayment();
    message('Thank you. JotDrop Plus turns on as soon as Stripe confirms your payment.');
  }
  // Signed in in place of a device while the cloud has more devices than its plan syncs (sync pause rule 11).
  if (connected.onHold) message(`Sync now runs on this browser, and ${connected.onHold.name} is on hold. You can change that in Devices & recovery.`);
  void refreshSpaces().then(offerInvitation);
  await sync();
}

// "Sign me out when I close this page" (Hand-off/ontwerp-afmelden-bij-sluiten-80.md): the page keeps its credentials in
// its own tab, sealed with a key that only the server keeps. A reload gets the key back; a closed page does not, because
// the server ends the session two minutes after the page's goodbye. The browser's own storage (connection, session) is
// left alone in this mode, so a remembered browser in another tab stays as it is.
const PAGE_SESSION = 'jotdrop-page-session', PAGE_SESSION_AAD = 'jotdrop:page-session:v1';
const SESSION_ENDED = 'You were signed out: this page was closed, or another device signed it out.';
let pageSession = false, leavingAway = false;
function dropPageSession() {
  pageSession = false;
  try { sessionStorage.removeItem(PAGE_SESSION); } catch { /* Nothing was kept. */ }
}
async function startPageSession(connected) {
  dropPageSession();
  try {
    const resumeToken = randomToken(), key = randomToken();
    await connected.call('/devices/session', 'PUT', { resumeTokenHash: await hashToken(resumeToken), key });
    const envelope = await encryptEnvelope(key, connected.credentials, PAGE_SESSION_AAD);
    sessionStorage.setItem(PAGE_SESSION, JSON.stringify({ deviceId: connected.credentials.deviceId, resumeToken, envelope }));
    pageSession = true;
  } catch { dropPageSession(); }
}
/** The credentials of the session in this tab, or undefined: there is none, the page was closed (it says so), or the
 * cloud cannot be reached (it says so and keeps the packet, so reloading tries again). */
async function resumePageSession() {
  let saved, key;
  try { saved = JSON.parse(sessionStorage.getItem(PAGE_SESSION) ?? 'null'); } catch { return undefined; }
  if (!saved) return undefined;
  try { ({ key } = await request(location.origin, '/sessions/resume', { method: 'POST', body: { deviceId: saved.deviceId, resumeToken: saved.resumeToken } })); } catch (error) {
    if (error?.status === 401 || error?.status === 400) { dropPageSession(); $('access-message').textContent = SESSION_ENDED; } else $('access-message').textContent = errorText(error);
    return undefined;
  }
  try {
    const credentials = await decryptEnvelope(key, saved.envelope, PAGE_SESSION_AAD);
    pageSession = true;
    return credentials;
  } catch { dropPageSession(); return undefined; }
}
// The goodbye on every departure, also when the browser keeps the page for the back button. Safari sends none when the
// page goes to another site (proef S0), so before the payment page the page says it first and waits (leaveForPayment).
function sayGoodbye() {
  const c = ownClient?.credentials;
  if (!c) return;
  void fetch(`${c.url}/api/v1/devices/session/leave`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.token}`, 'X-JotDrop-Vault': c.vaultId, 'X-JotDrop-Device': c.deviceId }, body: JSON.stringify(leavingAway ? { away: true } : {}) }).catch(() => {});
}
// The goodbye for the payment page must be the page's last request: any request after it takes the goodbye back.
async function leaveForPayment(url) {
  if (pageSession) {
    leavingAway = true;
    syncController?.abort();
    if (syncing) await syncing;
    await ownClient.call('/devices/session/leave', 'POST', { away: true }).catch(() => {});
  }
  location.assign(url);
}
// A refusal of this page's own device in session mode means the session is over: the sweep ends it without a code.
function sessionLost(error) {
  if (!pageSession || error?.status !== 401) return;
  lock(SESSION_ENDED);
}
// A browser that is not remembered and could not keep a page session signs in as a new device next time, so it gives
// its device slot back when it closes. A page session gives it back too when it locks or logs out.
let forgetOnClose = false;
function releaseDevice() {
  if (!ownClient || !forgetOnClose && !pageSession) return;
  forgetOnClose = false;
  dropPageSession();
  const c = ownClient.credentials;
  void fetch(`${c.url}/api/v1/devices/${c.deviceId}`, { method: 'DELETE', keepalive: true, headers: { Authorization: `Bearer ${c.token}`, 'X-JotDrop-Vault': c.vaultId, 'X-JotDrop-Device': c.deviceId } }).catch(() => {});
}
// A page kept for the back button can come back, so it keeps its device; a page session says goodbye either way.
window.addEventListener('pagehide', (event) => { if (pageSession) sayGoodbye(); else if (!event.persisted) releaseDevice(); });
// Back from the back/forward cache: the session may have ended meanwhile.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted || !pageSession) return;
  leavingAway = false;
  void ownClient?.call('/devices/session').catch(sessionLost);
});

function lock(notice = '') {
  if (voiceJob && !confirm('Discard the current recording and lock?')) return;
  // A drag ends here: its copy of the card shows the note too, and nothing may be drawn after the lock.
  cardDragging.cancel();
  if (!pageSession) void store('delete', 'session');
  releaseDevice();
  discardVoice();
  resetPhoto();
  syncController?.abort();
  generation++;
  client = undefined;
  ownClient = undefined;
  activeSpace = undefined;
  spacePlan = undefined;
  spaces.clear();
  goneSpaces.clear();
  for (const id of ['share-dialog', 'invite-dialog', 'join-dialog', 'gone-dialog', 'family-dialog', 'family-join-dialog', 'plan-dialog', 'roadmap-dialog']) $(id).close();
  $('family-link').value = '';
  $('invite-link').value = '';
  files.clear();
  moving.clear();
  moments.clear();
  closeMoment();
  labelState = null;
  labelFilter = '';
  $('labels-dialog').close();
  // The AI key leaves memory with the workspace key; sealed in this browser it waits for the next unlock.
  closeAi();
  aiConfig = aiSettings();
  aiRemote = undefined;
  renderAiSettings();
  editing = undefined;
  releaseMedia(true);
  $('items').replaceChildren();
  $('device-list').replaceChildren();
  $('note-content').value = '';
  $('pair-code').value = '';
  $('recovery-code').value = '';
  $('editor').close();
  message();
  currentPlan = undefined;
  storageShare = 0;
  plusReason = '';
  plusQuiet = false;
  showPlusNudge();
  resetHold();
  attaching = undefined;
  $('totp-enable').hidden = true;
  $('totp-secret').value = '';
  $('totp-qr').replaceChildren();
  newAccount = false;
  otherDevicesSet = false;
  knownApps = undefined;
  appsAsked = phoneCardLater = false;
  renderPhoneCard();
  $('other-devices-dialog').close();
  $('secure-dialog').close();
  $('workspace').hidden = true;
  $('account-actions').hidden = true;
  $('move-checked').hidden = true;
  $('straight-cards').hidden = true;
  $('card-images').hidden = true;
  showAccountEmail(null);
  $('access').hidden = false;
  void store('get', 'connection').then((saved) => (unlockable(saved) ? showUnlock() : showAccess('login-form')), () => showAccess('login-form'))
    .then(() => { if (notice) $('access-message').textContent = notice; });
}

const DEVICE_NAME = 'Web browser';
let codeStep;
let reset;
// Sign-in with Google or GitHub that this server offers, and the one in progress.
let providerList = [];
let providerSignIn;
const PROVIDER_NAMES = { google: 'Google', github: 'GitHub' };
let attaching;
let totpOn = false;
// The password of a brand-new account, kept only while the authenticator offer after signing up is open.
let secureOffer;
// A brand-new account, until it has seen where else JotDrop runs.
let newAccount = false;
let approvalRun = 0;
const accessError = (error) => error?.message || 'Something went wrong. Try again.';
// Account forms report the server's own reason (wrong password, wrong code), except a revoked device.
const accountError = (error) => (error?.message && error.message !== 'Device access denied' ? error.message : errorText(error));

// Cloudflare Turnstile, only when the server asks for it and only on the form for a new account:
// a person, not a script, makes a new account (Eric, 27 Oct). Nothing loads from Cloudflare anywhere else.
let humanCheck;
function loadHumanCheck() {
  humanCheck ??= personCheckKey(location.origin).then((siteKey) => siteKey && new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = () => {
      $('signup-human').hidden = false;
      resolve(turnstile.render('#signup-human', { sitekey: siteKey, theme: 'auto' }));
    };
    script.onerror = () => { humanCheck = undefined; reject(new Error('The person check could not load. Check your connection and try again.')); };
    document.head.append(script);
  }));
  return humanCheck;
}

function showAccess(id) {
  approvalRun++;
  hideDeviceWall();
  if (id === 'signup-form') loadHumanCheck().catch((error) => { $('access-message').textContent = error.message; });
  for (const element of document.querySelectorAll('[data-access]')) element.hidden = element.id !== id;
  $('provider-buttons').hidden = !providerList.length || !['login-form', 'signup-form'].includes(id);
  $('unlock-form').hidden = true;
  $('access-message').textContent = '';
  $(id).querySelector('input:not([type="checkbox"]):not([type="radio"]), select, textarea')?.focus();
}

// A remembered connection sealed with a password; one from Google or GitHub only marks "stay signed in".
const unlockable = (saved) => Boolean(saved) && !saved.provider;

function showUnlock() {
  for (const element of document.querySelectorAll('[data-access]')) element.hidden = true;
  $('provider-buttons').hidden = true;
  $('unlock-form').hidden = false;
  $('unlock-password').focus();
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-show]');
  if (target) showAccess(target.dataset.show);
});

// A remembered browser keeps the connection sealed with the account password, like a device unlock passphrase.
// Without a password (Google or GitHub) it only stays signed in.
async function finishAccess(connected, { password, remember, recoveryCode }) {
  // "Get JotDrop Plus" on the wall: nobody is signed in yet, the payment page comes first. The plan is chosen now.
  if (connected.checkoutUrl) { dropPlanChoice(); return connected.checkoutUrl; }
  if (remember) await store('put', 'connection', password === undefined ? { provider: true } : await sealLocal(connected.credentials, password));
  else await store('delete', 'connection');
  // Without "Stay signed in" the page keeps a sealed packet in its tab; when that fails it gives its device back as it goes.
  if (remember) dropPageSession(); else await startPageSession(connected);
  forgetOnClose = !remember && !pageSession;
  codeStep = undefined;
  // The next person on this page chooses again.
  for (const radio of $('access').querySelectorAll('.stay-choice input')) radio.checked = false;
  for (const input of $('access').querySelectorAll('input[type="password"], input[inputmode="numeric"], textarea')) input.value = '';
  $('access-message').textContent = '';
  await openWorkspace(connected);
  if (recoveryCode) showRecoveryCode(recoveryCode);
}

function showRecoveryCode(code, finishLabel = 'Open workspace') {
  $('recovery-code').value = code;
  $('recovery-saved').checked = false;
  $('finish-recovery').disabled = true;
  $('finish-recovery').textContent = finishLabel;
  $('recovery-dialog').showModal();
}

function accessForm(id, action) {
  $(id).addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    $('access-message').textContent = 'Working securely on this device...';
    try { await action(); }
    catch (error) {
      $('access-message').textContent = accessError(error);
      // On a phone the form can push it out of view; the person must see why nothing happened (#110).
      $('access-message').scrollIntoView({ block: 'nearest' });
    }
    finally { submit.disabled = false; }
  });
}

// The wall (Hand-off/ontwerp-free-een-apparaat.md, deel 5): the account has all the devices its plan allows, so this browser
// takes the place of one of them, or JotDrop Plus lifts the limit. Paying needs no device place.
// `signIn({ replaceDeviceId } or { checkout })` repeats the sign-in; the server kept the code or ticket, so it still works.
// `first` is a choice made before; `expired(choice)` asks for a new code when the old one ran out on the wall, and `isOld()`
// says that it probably did: such a code is not sent, because the server counts it as a wrong guess.
async function withDeviceChoice(signIn, { first = {}, expired, isOld = () => false } = {}) {
  const wall = { expired, isOld };
  // `back` is what this page shows when somebody returns from the payment page without paying.
  wall.connect = async (choice, back = () => showAccess('login-form')) => {
    const sells = !justPaid() && !familyInvitation, tab = choice.checkout && openPayTab();
    let url;
    try { url = await signIn(choice); } catch (error) { tab?.close(); throw error; }
    if (url && tab) { waitForPayment(url, tab, wall, back); return; }
    tab?.close();
    if (url) { location.assign(url); return; }
    if (choice.replaceDeviceId && sells) offerPlus(ALL_DEVICES);
  };
  try { await wall.connect(first); }
  catch (error) {
    if (error.code !== 'device-limit') throw error;
    showDeviceWall(error, wall);
  }
}
function hideDeviceWall() {
  clearTimeout(payment?.timer);
  payment = undefined;
  $('device-limit').hidden = true;
  $('device-limit').replaceChildren();
}

// Buying on the wall opens the payment page in a tab of its own, so this page keeps the sign-in and nobody logs in again
// after paying (Eric, 27 Dec 2026). Nothing is stored for that: the tabs only tell each other how the payment page was left.
// A browser that opens no second tab gets the payment page in this one, and logs in again afterwards.
const PAY_TAB_KEY = 'jotdrop-pay-tab';
const payChannel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('jotdrop-payment');
// Seconds between the tries after paying. Only a few, because the server counts every refusal.
const CONFIRM_AFTER = [1, 3, 5, 10, 20, 40];
let payment;
function openPayTab(id = crypto.randomUUID()) {
  const tab = payChannel && window.open('', '_blank');
  if (!tab) return undefined;
  // The id stays in that tab over the trip to Stripe. The payment page gets no hold on this page.
  try { tab.sessionStorage.setItem(PAY_TAB_KEY, id); tab.opener = null; } catch { tab.close(); return undefined; }
  return { id, go: (url) => tab.location.replace(url), close: () => tab.close() };
}
function waitForPayment(url, tab, wall, back) {
  const again = () => { const next = openPayTab(tab.id); if (next) next.go(url); else location.assign(url); };
  const buttons = [];
  const resume = () => tryFromWall(wall, {}, buttons, (failure) => {
    if (justPaid()) showDeviceWall(failure, wall);
    else $('access-message').textContent = NOT_CONFIRMED;
  });
  buttons.push(button('I have paid', resume, 'primary'), button('Open the payment page again', again), button('Cancel', () => showAccess('login-form')));
  payment = { id: tab.id, tries: 0, left: (paid) => {
    if (justPaid()) return;
    if (!paid) { payment = undefined; back(); return; }
    notePayment();
    void resume();
  } };
  tab.go(url);
  showWallScreen('Finish paying in the other tab', 'JotDrop Plus turns on as soon as Stripe confirms your payment. Then your notes open here, so keep this tab open.', buttons);
}
payChannel?.addEventListener('message', ({ data }) => {
  if (!payment || data?.id !== payment.id || !['paid', 'back'].includes(data.state)) return;
  payChannel.postMessage({ id: data.id, state: 'here' });
  payment.left(data.state === 'paid');
});
// In the tab of the payment page, once Stripe sends it back: true when the page with the sign-in takes over from here.
async function leavePayTab() {
  let id;
  try { id = sessionStorage.getItem(PAY_TAB_KEY); sessionStorage.removeItem(PAY_TAB_KEY); } catch { /* Not a tab of the payment page. */ }
  if (!id || !payChannel) return false;
  const paid = justPaid();
  const taken = await new Promise((resolve) => {
    const answer = ({ data }) => { if (data?.id === id && data.state === 'here') done(true); };
    const done = (value) => { clearTimeout(timer); payChannel.removeEventListener('message', answer); resolve(value); };
    const timer = setTimeout(done, 1500, false);
    payChannel.addEventListener('message', answer);
    payChannel.postMessage({ id, state: paid ? 'paid' : 'back' });
  });
  if (!taken) return false;
  forgetPayment();
  showWallScreen(paid ? 'Thank you' : 'JotDrop waits in the other tab', `${paid ? 'Your notes open in the tab where you started.' : 'Go on in the tab where you started.'} You can close this one.`, []);
  window.close();
  return true;
}
// One try to sign in from the wall, or from the screen that waits for the payment. `buttons` cannot be used meanwhile.
const NOT_CONFIRMED = 'Not confirmed yet. Wait a moment and try again.';
let trying = false;
async function tryFromWall({ connect, expired, isOld }, choice, buttons, refused, { back, quiet = false } = {}) {
  // Two tries at once would use the same code twice. After a refusal the page that knows of the payment tries again by itself.
  if (trying) return;
  clearTimeout(payment?.timer);
  if (isOld()) { expired(choice); return; }
  trying = true;
  for (const each of buttons) each.disabled = true;
  if (!quiet) $('access-message').textContent = 'Working securely on this device...';
  try {
    await connect(choice, back);
    if (choice.checkout && $('workspace').hidden) { $('access-message').textContent = payment ? '' : 'Opening the payment page...'; return; }
    hideDeviceWall();
  } catch (failure) {
    if (failure.code === 'device-limit') refused(failure);
    else if (failure.status === 401 && expired) expired(choice);
    else if (failure.status === 401) { showAccess('login-form'); $('access-message').textContent = justPaid() ? PAID_LOG_IN : 'The sign-in has expired. Start again.'; }
    else $('access-message').textContent = accessError(failure);
  } finally { trying = false; for (const each of buttons) each.disabled = false; }
}
// The wall is the whole screen: the form above it would push it out of view on a phone.
function showWallScreen(title, text, buttons) {
  const box = $('device-limit'), heading = document.createElement('h2');
  heading.id = 'device-limit-title';
  heading.tabIndex = -1;
  heading.textContent = title;
  box.replaceChildren(heading, paragraph(text), ...buttons);
  for (const element of document.querySelectorAll('[data-access]')) element.hidden = true;
  $('provider-buttons').hidden = true;
  box.hidden = false;
  $('access-message').textContent = '';
  heading.focus();
}
// Android, Obsidian and Joplin keep the notes as files of their own; a browser, the clipper or an AI agent only shows the cloud's.
const keepsNotes = (device) => ['android', 'obsidian', 'joplin'].includes(device.app);
function showDeviceWall(full, wall) {
  const { devices, deviceLimit } = full, paid = justPaid();
  // Whoever was invited into a family gets Plus there, so nothing is sold here.
  const sells = Boolean(full.checkout) && !paid && !familyInvitation, choices = [];
  const act = (choice, quiet) => tryFromWall(wall, choice, choices, (failure) => {
    if (quiet) { confirmSoon(); return; }
    showDeviceWall(failure, wall);
    if (paid && !choice.replaceDeviceId) $('access-message').textContent = NOT_CONFIRMED;
  }, { back: () => showDeviceWall(full, wall), quiet });
  // Paid in the other tab: Stripe usually confirms within seconds, so this page looks by itself a few times.
  const confirmSoon = () => {
    if (paid && payment && CONFIRM_AFTER[payment.tries]) payment.timer = setTimeout(act, CONFIRM_AFTER[payment.tries++] * 1000, {}, true);
  };
  const add = (text, action, kind) => { const choice = button(text, action, kind); choices.push(choice); return choice; };
  const inUse = devices.length === 1 ? `JotDrop Cloud is in use on ${deviceLabel(devices[0])}, last used ${shortDate(devices[0].lastSeenAt)}.` : `${devices.length} devices are signed in.`;
  const about = paid ? 'JotDrop Plus turns on as soon as Stripe confirms it, usually within a minute. Then you can log in here as well.'
    : familyInvitation ? `${inUse} You were invited to a family plan, and that has no device limit. Use JotDrop Cloud here first and join the family. After that you can log in on your other devices again.`
      : full.subscribed ? `${inUse} We have not received the last payment for your JotDrop Plus subscription. Check it at link.com. Once it is paid, you can log in here as well.`
      : `${inUse}${sells ? ` With JotDrop Plus your notes sync on every device.${salesTax()}` : ''}`;
  const buttons = [];
  if (paid) buttons.push(add('Try again', () => act({}), 'primary'));
  if (sells) {
    // The plan chosen on jotdrop.net, or both ways to pay for Plus.
    const chosen = planChoices[planChoice] && (full.familyCheckout || !planChoice.startsWith('family')) ? [planChoice] : ['plus-month', 'plus-year'];
    for (const key of chosen) {
      const [plan, interval] = key.split('-'), price = full.founderPrice && FOUNDER_PRICES[key] || planChoices[key].price();
      buttons.push(add(`Get ${planChoices[key].title}, ${price}`, () => act({ checkout: { interval, plan, currency: payCurrency() } }), 'primary'));
    }
  }
  for (const device of devices) buttons.push(add(devices.length === 1 ? 'Use JotDrop Cloud here instead' : `Sign out ${deviceLabel(device)}, last used ${shortDate(device.lastSeenAt)}`, () => {
    if (confirm(`${device.name} will be signed out of JotDrop Cloud. ${keepsNotes(device) ? 'The notes on it stay there.' : 'Your notes stay in the cloud.'}`)) return act({ replaceDeviceId: device.id });
  }));
  buttons.push(add('Cancel', () => showAccess('login-form')));
  showWallScreen(paid ? 'Thank you. Your payment is being confirmed.' : `Your plan syncs ${deviceCount(deviceLimit)}`, about, buttons);
  confirmSoon();
}

// The codes of an authenticator app run out in about a minute: a new one goes on with the choice made on the wall.
// Half a minute after it was typed the app shows another one, and until then the server still takes it.
const CODE_FRESH = 30 * 1000;
function askNewCode(step, choice) {
  Object.assign(step, { choice, refused: 0 });
  showAccess('code-form');
  $('code-input').value = '';
  $('access-message').textContent = 'That code has expired. Enter the new code from your authenticator app to go on.';
}
function askCode(kind, pending, password, remember) {
  codeStep = { kind, pending, password, remember };
  $('code-label').textContent = pending.secondFactor === 'totp' ? 'Enter the 6-digit code from your authenticator app' : 'Enter the 6-digit code we emailed to you';
  showAccess('code-form');
}

accessForm('login-form', async () => {
  const password = $('login-password').value;
  askCode('login', await logIn({ url: location.origin, email: $('login-email').value.trim(), password, deviceName: DEVICE_NAME }), password, $('login-remember').checked);
});
accessForm('signup-form', async () => {
  const password = $('signup-password').value;
  if (password !== $('signup-confirm').value) throw new Error('The passwords do not match.');
  const widget = await loadHumanCheck();
  const human = widget === null ? undefined : turnstile.getResponse(widget);
  if (widget !== null && !human) throw new Error('Confirm that you are a person first.');
  // A token works once: the next try gets a fresh check.
  try { askCode('signup', await signUp({ url: location.origin, email: $('signup-email').value.trim(), password, deviceName: DEVICE_NAME, newsletter: $('signup-newsletter').checked, human }), password, $('signup-remember').checked); }
  finally { if (widget !== null) turnstile.reset(widget); }
});
accessForm('code-form', async () => {
  const step = codeStep, code = $('code-input').value.trim();
  if (!step) throw new Error('Start again from the log in screen.');
  if (step.kind === 'login') {
    const typedAt = Date.now(), renew = step.pending.secondFactor === 'totp' ? { expired: (choice) => askNewCode(step, choice), isOld: () => Date.now() - typedAt > CODE_FRESH } : {};
    try { await withDeviceChoice(async (choice) => finishAccess(await confirmLogin(step.pending, code, choice), step), { first: step.choice, ...renew }); }
    catch (error) {
      // The server does not say whether the code is wrong or the sign-in is over. After the wall one refusal can be a typing
      // error; after two new codes in vain it is over.
      if (error.status !== 401 || !step.choice || ++step.refused < 2) throw error;
      codeStep = undefined;
      showAccess('login-form');
      throw new Error('The sign-in has expired. Start again.');
    }
  } else {
    const { client: connected, recoveryCode } = await confirmSignup(step.pending, code);
    await finishAccess(connected, { ...step, recoveryCode });
    secureOffer = step.password;
    newAccount = true;
  }
});
accessForm('forgot-form', async () => {
  reset = await startReset({ url: location.origin, email: $('forgot-email').value.trim() });
  $('reset-totp').hidden = true;
  $('reset-totp-code').value = '';
  $('reset-totp-lost').checked = false;
  showAccess('reset-form');
  $('access-message').textContent = 'If this address has an account, we emailed it a code.';
});

const resetRoute = () => document.querySelector('input[name="reset-route"]:checked').value;
for (const radio of document.querySelectorAll('input[name="reset-route"]')) radio.addEventListener('change', () => {
  $('reset-recovery').hidden = resetRoute() !== 'recover';
  $('reset-restart').hidden = resetRoute() !== 'restart';
});
accessForm('reset-form', async () => {
  const newPassword = $('reset-password').value, remember = $('reset-remember').checked, code = $('reset-code').value.trim(), options = { newPassword, deviceName: DEVICE_NAME };
  if (newPassword !== $('reset-confirm').value) throw new Error('The passwords do not match.');
  if (resetRoute() === 'recover') {
    const recoveryCode = $('reset-recovery-code').value.trim();
    await withDeviceChoice(async (choice) => finishAccess(await resetWithRecoveryCode(reset, { ...options, code, recoveryCode, ...choice }), { password: newPassword, remember }));
  } else if (resetRoute() === 'restart') {
    if (!$('reset-restart-confirm').checked) throw new Error('Tick the box to confirm deleting the old cloud data.');
    const asked = !$('reset-totp').hidden, withoutAuthenticator = asked && $('reset-totp-lost').checked;
    const totp = asked && !withoutAuthenticator ? $('reset-totp-code').value.trim() : undefined;
    let started;
    try { started = await startOver(reset, { ...options, code, totp, withoutAuthenticator }); } catch (error) {
      // With an authenticator the server asks for its code first; the email code stays valid, so the same form goes again.
      if (error?.code === 'authenticator-required') {
        if (!asked) { $('reset-totp').hidden = false; $('reset-totp-code').focus(); }
        throw new Error('This account is protected by an authenticator app. Enter its code below, or tick "I lost my authenticator app too".');
      }
      // Starting over waits 7 days: nothing is deleted yet, and this email code is used up.
      if (error?.code === 'restart-waiting' && typeof error.readyAt === 'string') {
        showAccess('restart-wait');
        $('restart-wait-text').textContent = `For your safety this takes 7 days, and nothing is deleted until then. We emailed you about it, so you can stop this if it was not you. From ${shortTime(error.readyAt)}, come back here and choose "Forgot password" and "I lost both: start an empty cloud" again.`;
        return;
      }
      throw error;
    }
    await finishAccess(started.client, { password: newPassword, remember, recoveryCode: started.recoveryCode });
  } else {
    const pending = await requestApproval(reset, code);
    waitForApproval(pending, (approved, choice) => completeApproval(approved, { ...options, ...choice }), { password: newPassword, remember }, 'Approved. Setting your new password...');
  }
});
$('cancel-approval').addEventListener('click', () => showAccess('login-form'));

// Shows the four words and waits until a signed-in device approves; `complete` connects this browser.
function waitForApproval(pending, complete, access, approvedText) {
  showAccess('approval-wait');
  const run = approvalRun;
  $('approval-words').textContent = pending.words.join('  ');
  $('approval-status').textContent = 'Waiting for approval...';
  const poll = async () => {
    if (run !== approvalRun) return;
    try {
      const approved = await checkApproval(pending);
      if (run !== approvalRun) return;
      if (!approved) { setTimeout(poll, 3000); return; }
      $('approval-status').textContent = approvedText;
      await withDeviceChoice(async (choice) => finishAccess(await complete(approved, choice), access));
    } catch (error) { $('approval-status').textContent = error?.status === 401 ? 'The request was rejected or has expired. Go back and start again.' : accessError(error); }
  };
  setTimeout(poll, 3000);
}

// Sign in with Google or GitHub: the provider says who you are; the key to your notes comes from your own devices.
const providerReady = availableProviders(location.origin).then((list) => {
  providerList = list;
  for (const choice of document.querySelectorAll('[data-provider]')) choice.hidden = !list.includes(choice.dataset.provider);
  $('provider-buttons').hidden = !list.length || ($('login-form').hidden && $('signup-form').hidden);
}, () => {});
for (const choice of document.querySelectorAll('[data-provider]')) choice.addEventListener('click', async () => {
  try {
    const { verifier, href } = await startProviderSignIn({ url: location.origin, provider: choice.dataset.provider, client: 'web' });
    // Only this tab can use the ticket that comes back.
    sessionStorage.setItem('jotdrop-provider-verifier', verifier);
    location.assign(href);
  } catch (error) { $('access-message').textContent = accessError(error); }
});

// Back from Google or GitHub: the ticket is in the address; it works only with this tab's verifier.
async function providerReturn() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('oauth') && !params.has('oauth-error')) return false;
  history.replaceState(null, '', '/');
  let verifier = null;
  try { verifier = sessionStorage.getItem('jotdrop-provider-verifier'); sessionStorage.removeItem('jotdrop-provider-verifier'); } catch { verifier = null; }
  await providerReady;
  showAccess('login-form');
  if (params.has('oauth-error')) { $('access-message').textContent = params.get('oauth-error'); return true; }
  if (!verifier) { $('access-message').textContent = 'This sign-in was started in another tab or browser. Start again here.'; return true; }
  providerSignIn = await providerTicket({ url: location.origin, ticket: params.get('oauth'), verifier });
  showAccess('provider-step');
  $('provider-title').textContent = providerSignIn.account ? 'Open your notes on this browser' : 'Create your JotDrop cloud';
  $('provider-text').textContent = `Signed in with ${PROVIDER_NAMES[providerSignIn.provider]} as ${providerSignIn.email}.`;
  $('provider-new').hidden = providerSignIn.account;
  $('provider-existing').hidden = !providerSignIn.account;
  return true;
}

function providerAction(id, action) {
  $(id).addEventListener('click', async () => {
    $(id).disabled = true;
    $('access-message').textContent = 'Working securely on this device...';
    try {
      if (!providerSignIn) throw new Error('Start again with the Google or GitHub button.');
      await action();
    } catch (error) { $('access-message').textContent = accessError(error); }
    finally { $(id).disabled = false; }
  });
}
// Storing the sign-in needs consent, so nothing is chosen beforehand. These buttons are no form, so they check it themselves.
function providerAccess() {
  if (!$('provider-remember').checked && !$('provider-forget').checked) throw new Error('Choose whether to stay signed in on this browser.');
  return { remember: $('provider-remember').checked };
}
providerAction('provider-create', async () => {
  const access = providerAccess();
  const { client: connected, recoveryCode } = await providerSignUp(providerSignIn, { deviceName: DEVICE_NAME, newsletter: $('provider-newsletter').checked });
  providerSignIn = undefined;
  await finishAccess(connected, { ...access, recoveryCode });
  newAccount = true;
});
providerAction('provider-recover', async () => {
  const access = providerAccess(), recoveryCode = $('provider-recovery').value.trim();
  await withDeviceChoice(async (choice) => finishAccess(await providerRecover(providerSignIn, { recoveryCode, deviceName: DEVICE_NAME, ...choice }), access));
});
providerAction('provider-approve', async () => {
  const access = providerAccess();
  const pending = await providerApproval(providerSignIn);
  providerSignIn = undefined;
  waitForApproval(pending, (approved, choice) => completeApproval(approved, { deviceName: DEVICE_NAME, ...choice }), access, 'Approved. Opening your notes...');
});

async function renderApprovals() {
  let approvals = [];
  try { approvals = await listApprovals(client); } catch (error) { if (error.status !== 404) throw error; }
  $('approval-requests').replaceChildren(...approvals.map((approval) => {
    const row = document.createElement('div');
    row.className = 'device-row';
    const words = approval.words.join(' ');
    row.append(paragraph(`A new device asks for access to your notes. Approve only if it shows exactly these words: ${words}`));
    row.append(button('Approve', async () => {
      if (!confirm(`Does the new device show exactly these words?\n\n${words}`)) return;
      await approveDevice(client, approval);
      message('Approved. The new device can now open your notes.');
      await renderApprovals();
    }, 'primary'));
    row.append(button('Reject', async () => { await rejectDevice(client, approval.id); await renderApprovals(); }, 'danger'));
    return row;
  }));
  return approvals.length;
}

// Which account this browser is in, next to Log out: a cloud without an account (pairing only) shows nothing.
function showAccountEmail(account) {
  const label = $('account-email');
  label.textContent = account?.email ?? '';
  label.title = account?.email ? `Logged in as ${account.email}` : '';
  label.hidden = !account?.email;
  // Voting needs an account; a cloud joined with a pairing code alone has none.
  $('open-roadmap').hidden = !account?.email;
}

async function renderAccount() {
  let account;
  try { account = await accountInfo(client); } catch (error) { if (error.status !== 404) throw error; }
  showAccountEmail(account);
  const linked = (account?.providers ?? []).map((name) => PROVIDER_NAMES[name] ?? name);
  $('account-status').textContent = account ? `Logged in as ${account.email}.${linked.length ? ` You can also sign in with ${linked.join(' and ')}.` : ''}` : 'This cloud has no account yet. New devices connect with a pairing code or your recovery code.';
  // An account made with Google or GitHub gets a password through "Forgot password".
  const noPassword = Boolean(account && !account.password);
  $('no-password-note').hidden = !noPassword;
  $('new-recovery-form').hidden = noPassword;
  $('attach-form').hidden = Boolean(account || attaching);
  $('attach-code-form').hidden = Boolean(account || !attaching);
  $('password-form').hidden = !account || noPassword;
  $('totp-form').hidden = !account || noPassword;
  $('new-recovery-password-row').hidden = !account;
  $('new-recovery-password').required = Boolean(account);
  $('delete-password-row').hidden = !account || noPassword;
  $('delete-password').required = Boolean(account) && !noPassword;
  if (account) {
    totpOn = account.totp;
    $('totp-status').textContent = account.totp ? 'On: a new device asks for a code from your app.' : 'Off: a new device asks for a code by email.';
    $('totp-setup').hidden = account.totp;
    $('totp-submit').hidden = !account.totp && $('totp-enable').hidden;
    $('totp-submit').textContent = account.totp ? 'Turn off' : 'Turn on';
  }
  await renderApprovals();
}

function workspaceForm(id, action) {
  $(id).addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    try { await action(); }
    catch (error) { message(accountError(error)); }
    finally { submit.disabled = false; }
  });
}

workspaceForm('attach-form', async () => {
  const password = $('attach-password').value;
  if (password !== $('attach-confirm').value) throw new Error('The passwords do not match.');
  attaching = await attachAccount(client, { email: $('attach-email').value.trim(), password, newsletter: $('attach-newsletter').checked });
  $('attach-password').value = $('attach-confirm').value = '';
  message('We emailed you a code to confirm the address.');
  await renderAccount();
});
workspaceForm('attach-code-form', async () => {
  await confirmSignup(attaching, $('attach-code').value.trim());
  attaching = undefined;
  $('attach-code').value = '';
  message('Account created. You can now log in with your email and password in any browser.');
  await renderAccount();
});
workspaceForm('password-form', async () => {
  const newPassword = $('password-new').value;
  if (newPassword !== $('password-confirm').value) throw new Error('The new passwords do not match.');
  await changePassword(client, { currentPassword: $('password-current').value, newPassword, signOutOtherDevices: $('password-sign-out').checked });
  // A remembered browser would otherwise keep unlocking with the old password.
  if (await store('get', 'connection')) await store('put', 'connection', await sealLocal(client.credentials, newPassword));
  for (const id of ['password-current', 'password-new', 'password-confirm']) $(id).value = '';
  message('Password changed. Your notes did not need to be encrypted again.');
  await renderDevices();
});
workspaceForm('new-recovery-form', async () => {
  const field = $('new-recovery-password');
  const code = await newRecoveryCode(client, field.required ? { password: field.value } : {});
  field.value = '';
  message('New recovery code made. The old code no longer works.');
  showRecoveryCode(code, 'Done');
});
workspaceForm('delete-account-form', async () => {
  if ($('delete-confirm').value.trim() !== 'DELETE') throw new Error('Type DELETE to confirm.');
  if (!confirm('Delete your account and everything in your JotDrop Cloud? This cannot be undone.')) return;
  const field = $('delete-password');
  await deleteAccount(client, field.required ? { password: field.value } : {});
  for (const [key] of await store('entries', recordPrefix())) await forgetSpace(key.slice(recordPrefix().length));
  // The cloud is gone: forget this browser's connection and its encrypted copies of it.
  for (const prefix of [cachePrefix(), pendingPrefix()]) for (const [key] of await store('entries', prefix)) await store('delete', key);
  // Also the sealed Ask JotDrop key, the label list kept here (and the labels made on this device before it) and the
  // duplicate pairs kept: nothing of the deleted cloud stays here.
  await store('delete', [aiStoreKey(), `labels:${ownClient.credentials.vaultId}`, labelListKey(ownClient), `dups:${ownClient.credentials.vaultId}`]);
  await store('delete', 'connection');
  field.value = $('delete-confirm').value = '';
  lock('Your account and cloud were deleted. The notes on your own devices were not touched.');
});
$('totp-setup').addEventListener('click', () => setupTotp(client).then(({ secret, qr }) => {
  $('totp-secret').value = secret;
  $('totp-qr').replaceChildren(qrCode(qr));
  $('totp-enable').hidden = false;
  $('totp-setup').hidden = true;
  $('totp-submit').hidden = false;
  $('totp-code').focus();
}, (error) => message(accountError(error))));
workspaceForm('totp-form', async () => {
  const password = $('totp-password').value;
  if (totpOn) await disableTotp(client, { password });
  else await enableTotp(client, { password, code: $('totp-code').value.trim() });
  message(totpOn ? 'Authenticator app turned off. New devices get a code by email.' : 'Authenticator app turned on.');
  for (const id of ['totp-password', 'totp-code', 'totp-secret']) $(id).value = '';
  $('totp-qr').replaceChildren();
  $('totp-enable').hidden = true;
  await renderAccount();
});

$('connect-method').addEventListener('change', () => {
  $('access-code-label').textContent = ({ create: 'Local enrollment token from the server terminal', pair: 'One-time pairing code from another device', recover: 'Workspace recovery code' })[$('connect-method').value];
  $('access-code').value = '';
});
$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  $('access-message').textContent = 'Connecting securely...';
  try {
    const password = $('new-password').value;
    if (password !== $('confirm-password').value) throw new Error('The unlock passphrases do not match.');
    const method = $('connect-method').value;
    const options = { url: location.origin, deviceName: $('device-name').value.trim() };
    const code = $('access-code').value.trim();
    const keepDrafts = async (vaultId) => !(await store('entries', `pending:${vaultId}:`)).length || confirm('This workspace has encrypted drafts on this browser. Continue and sync them using the new device connection?');
    const open = async (connected, recoveryCode, asked = false) => {
      const sealed = await sealLocal(connected.credentials, password);
      if (!asked && !await keepDrafts(connected.credentials.vaultId)) return;
      await store('put', 'connection', sealed);
      $('access-message').textContent = '';
      await openWorkspace(connected);
      if (recoveryCode) showRecoveryCode(recoveryCode);
    };
    if (method === 'create') { const created = await CloudClient.create({ ...options, enrollmentToken: code }); await open(created.client, created.recoveryCode); }
    else if (method === 'pair') await open(await CloudClient.claim({ pairingCode: code }));
    // Ask about drafts first: recovering can sign out another device, which a cancel here must not waste.
    else if (await keepDrafts(decodeRecovery(code).vaultId)) await withDeviceChoice(async ({ replaceDeviceId }) => open(await CloudClient.recover({ ...options, recoveryCode: code, replaceDeviceId }), undefined, true));
  } catch (error) { $('access-message').textContent = errorText(error); }
  finally { submit.disabled = false; }
});
$('unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const credentials = await unsealLocal(await store('get', 'connection'), $('unlock-password').value);
    await openWorkspace(new CloudClient(credentials));
    $('access-message').textContent = '';
  } catch { $('access-message').textContent = 'Could not unlock this device. Check your passphrase, or reconnect using your recovery code.'; }
  finally { event.submitter.disabled = false; }
});
$('use-another').addEventListener('click', () => {
  showAccess('login-form');
  $('access-message').textContent = 'Existing encrypted drafts are kept. Connect the original device again to sync them.';
});
$('lock').addEventListener('click', () => lock());
// Log out forgets this browser: its connection, staying signed in and its device slot. The notes stay in the cloud.
$('log-out').addEventListener('click', async () => {
  try {
    const waiting = (await store('entries', pendingPrefix())).length;
    // On hold or signed out they cannot go up, so logging out must still be possible: it says first what stays behind.
    if (waiting && !onHold && !signedOut) throw new Error('Some changes are still waiting to upload. Sync them first, then log out.');
    const left = waiting === 1 ? '1 change made on this browser has not reached the cloud. It stays encrypted on this browser and goes' : `${waiting} changes made on this browser have not reached the cloud. They stay encrypted on this browser and go`;
    if (!confirm(waiting ? `Log out of this browser? ${signedOut ? 'This browser was signed out' : 'Sync is on hold here'}, so ${left} up only if you log in here again. Your other notes stay in the cloud.` : 'Log out of this browser? Your notes stay in the cloud. To come back, log in again.')) return;
    // A page session forgets only itself: another tab may be a remembered browser.
    if (!pageSession) {
      await store('delete', 'connection');
      await store('delete', 'session');
    }
    // Logging out also forgets the AI key in this browser: it is a password for another service.
    await store('delete', aiStoreKey());
    forgetOnClose = true;
    lock();
  } catch (error) { message(errorText(error)); }
});
async function startTrial() {
  try {
    await ownClient.call('/account/trial', 'POST', {});
    plusReason = '';
    message('JotDrop Plus is on for 14 days. No payment details needed.');
    await sync();
  } catch (error) { message(errorText(error)); }
}
// The buy buttons stay in the menu; this brings them into view.
function showPlusOffer() {
  if ($('editor').open) closeEditor();
  if ($('editor').open) return;
  showSidebar(true);
  $('buy-month').focus();
}
$('start-trial').addEventListener('click', startTrial);
$('get-plus').addEventListener('click', showPlusOffer);
$('plus-not-now').addEventListener('click', () => { plusReason = ''; plusQuiet = true; showPlusNudge(); });
// Stripe shows the payment page and is the seller; Plus turns on when Stripe confirms the payment to the server.
for (const [id, interval, plan] of [['buy-month', 'month', 'plus'], ['buy-year', 'year', 'plus'], ['buy-family-month', 'month', 'family'], ['buy-family-year', 'year', 'family']]) $(id).addEventListener('click', async () => {
  try { await leaveForPayment((await ownClient.call('/account/checkout', 'POST', { interval, plan, currency: currentPlan?.founderPrice ? undefined : payCurrency() })).url); }
  catch (error) { message(error.code === 'account-required' ? 'The family plan needs an account. Add one in Devices & recovery first.' : errorText(error)); }
});
$('sync').addEventListener('click', () => { syncPaused = false; $('sync').textContent = 'Sync now'; message(); void sync(true); });
$('pause-sync').addEventListener('click', () => { syncPaused = true; syncController?.abort(); });
$('search').addEventListener('input', render);
$('sort').addEventListener('change', render);
$('new-note').addEventListener('click', () => openEditor());
// Like the Android main screen: start the camera or the recording in a new note right away.
$('new-photo-text').addEventListener('click', () => { openEditor(); $('photo-tools').open = true; $('start-camera').click(); });
$('new-voice').addEventListener('click', () => { openEditor(); $('start-voice').click(); });
$('new-drawing').addEventListener('click', () => { openEditor(); openDrawing(); });
function stopCamera() {
  cameraRequest++;
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = undefined;
  $('camera-preview').srcObject = null;
  $('camera-preview').hidden = true;
  $('camera-actions').hidden = true;
  $('capture-photo').disabled = true;
}

function cancelRecognition() {
  photoJob?.worker?.terminate();
  clearTimeout(photoJob?.timer);
  photoJob = undefined;
  $('cancel-ocr').hidden = true;
  $('start-camera').disabled = false;
  $('photo-upload').disabled = false;
  $('editor-form').querySelector('button[type="submit"]').disabled = Boolean(voiceJob);
}

function resetPhoto() {
  stopCamera();
  cancelRecognition();
  $('photo-upload').value = '';
  $('photo-tools').open = false;
  $('photo-message').textContent = 'Camera access needs HTTPS or localhost and your permission. Choosing a photo also works without a camera.';
}

async function recognizePhoto(photo) {
  if (photoJob || !$('editor').open || !client) return;
  const job = { generation };
  photoJob = job;
  $('start-camera').disabled = true;
  $('photo-upload').disabled = true;
  $('editor-form').querySelector('button[type="submit"]').disabled = true;
  const current = () => photoJob === job && job.generation === generation && $('editor').open;
  try {
    if (photo.size > maxFileBytes) throw fileTooLarge(`This photo is larger than ${maxFileText()}, your plan's maximum per file. Choose a smaller photo; the original has not been uploaded.`);
    const bytes = new Uint8Array(await photo.arrayBuffer());
    const extension = bytes[0] === 0x89 && decoder.decode(bytes.slice(1, 4)) === 'PNG' ? 'png' : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'jpg' : decoder.decode(bytes.slice(0, 4)) === 'RIFF' && decoder.decode(bytes.slice(8, 12)) === 'WEBP' ? 'webp' : undefined;
    if (!extension) throw new Error('Choose a valid PNG, JPEG or WebP photo.');
    let bitmap;
    try { bitmap = await createImageBitmap(photo); }
    catch { throw new Error('Choose a valid PNG, JPEG or WebP photo.'); }
    const pixels = bitmap.width * bitmap.height;
    bitmap.close();
    if (pixels > 24_000_000) throw new Error('This photo exceeds 24 megapixels. Choose a smaller photo; the original has not been uploaded.');
    if (!current()) return;
    $('photo-message').textContent = 'Keeping the source photo as an encrypted attachment...';
    const path = `attachments/photo-${crypto.randomUUID()}.${extension}`;
    await queueFile(path, bytes);
    if (!current()) return;
    appendToNote(`\n\n![Source photo](../${path})\n`);
    $('photo-message').textContent = 'Loading local text recognition. Your source photo is kept in Files.';
    $('cancel-ocr').hidden = false;
    job.worker = new Worker('/ocr-worker.js', { type: 'module' });
    const finish = (text) => {
      if (!current()) return;
      $('photo-message').textContent = text;
      cancelRecognition();
    };
    const failed = () => finish('Text recognition failed. Your source photo is kept in Files and linked here. Retry by choosing the photo again, or enter text manually.');
    job.worker.onerror = failed;
    job.worker.onmessage = ({ data }) => {
      if (!current()) return;
      if (data.error) { failed(); return; }
      if (typeof data.text === 'string') {
        const text = data.text.trim();
        if (text) appendToNote(`\n${text}\n`);
        finish(text ? 'Review the recognized text, correct any mistakes, then select Save note. The source photo is kept.' : 'No text was recognized. The source photo is kept in Files and linked here. Try a clearer photo, or enter text manually.');
      } else if (data.status) $('photo-message').textContent = `Local OCR: ${data.status} ${Math.round((data.progress || 0) * 100)}%. Source photo kept.`;
    };
    job.timer = setTimeout(failed, 120000);
    job.worker.postMessage(photo);
  } catch (error) {
    if (current()) { $('photo-message').textContent = errorText(error); cancelRecognition(); }
  }
}

$('start-camera').addEventListener('click', async () => {
  stopCamera();
  const request = cameraRequest;
  try {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable. Use HTTPS or localhost and a browser with camera support, or choose a photo instead.');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (request !== cameraRequest || !$('editor').open) { stream.getTracks().forEach((track) => track.stop()); return; }
    cameraStream = stream;
    $('camera-preview').srcObject = stream;
    $('camera-preview').hidden = false;
    $('camera-actions').hidden = false;
    await $('camera-preview').play();
    if (request === cameraRequest) { $('capture-photo').disabled = false; $('photo-message').textContent = 'Frame the text, then take a photo. The camera stops after capture.'; }
  } catch (error) {
    if (request !== cameraRequest) return;
    stopCamera();
    $('photo-message').textContent = error.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in browser settings or choose a photo instead.' : error.name === 'NotFoundError' ? 'No camera was found. Connect a camera or choose a photo instead.' : errorText(error);
  }
});
$('capture-photo').addEventListener('click', async () => {
  const video = $('camera-preview');
  if (!video.videoWidth || photoJob) return;
  const request = cameraRequest;
  $('capture-photo').disabled = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const photo = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (request !== cameraRequest || !$('editor').open) return;
    stopCamera();
    if (!photo) throw new Error('The camera could not create a photo. Choose a photo instead.');
    await recognizePhoto(photo);
  } catch (error) { stopCamera(); $('photo-message').textContent = errorText(error); }
});
$('stop-camera').addEventListener('click', stopCamera);
$('photo-tools').addEventListener('toggle', () => { if (!$('photo-tools').open) stopCamera(); });
$('cancel-ocr').addEventListener('click', () => { cancelRecognition(); $('photo-message').textContent = 'Recognition cancelled. The source photo is kept in Files and linked here. You can still save this note.'; });
$('photo-upload').addEventListener('change', async () => {
  const photo = $('photo-upload').files[0];
  stopCamera();
  if (photo) await recognizePhoto(photo);
  $('photo-upload').value = '';
});
$('close-editor').addEventListener('click', closeEditor);
$('editor').addEventListener('cancel', (event) => { event.preventDefault(); closeEditor(); });
async function saveEditor() {
  bodyEditor.flush();
  try {
    if (photoJob || voiceJob) throw new Error('Finish text recognition or keep your recording before saving the note.');
    // A new note is named like in the plugin and Android, unless a filename was typed.
    if (!editing && !pathTyped) {
      const name = noteFilename($('note-content').value);
      let path = `notes/${name}`;
      for (let copy = 2; [...files.values()].some((entry) => entry.file.path === path); copy++) path = `notes/${name.slice(0, -3)} ${copy}.md`;
      $('note-path').value = path;
    }
    if (!isMarkdown($('note-path').value)) throw new Error('Notes must use a .md filename.');
    if (editingRevision === undefined) freshNotes.set($('note-path').value, Date.now());
    await queueFile($('note-path').value, encoder.encode($('note-content').value), editingRevision);
    return true;
  } catch (error) { freshNotes.delete($('note-path').value); $('editor-message').textContent = errorText(error); return false; }
}
$('editor-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    if (!await saveEditor()) return;
    resetPhoto();
    $('editor').close();
    $('note-content').value = '';
    editing = undefined;
  } finally { event.submitter.disabled = false; }
});
$('note-download').addEventListener('click', () => { bodyEditor.flush(); download(encoder.encode($('note-content').value), $('note-path').value, 'text/markdown'); });
// No question first: the note closes and the board offers Undo.
$('note-delete').addEventListener('click', async () => {
  try {
    const undo = await deleteEntry(editing, true, false);
    resetPhoto();
    $('editor').close();
    if (undo) toast('Note moved to trash', [undo]);
  } catch (error) { $('editor-message').textContent = errorText(error); }
});
async function toggleVersionDiff(row, version) {
  const open = row.querySelector('.history-diff');
  if (open) { open.remove(); return; }
  const old = await client.read(editing.id, version.revision);
  const lines = diffLines(noteText(old.file), noteText(editing.file));
  const box = document.createElement('div');
  box.className = 'history-diff';
  if (!lines) box.append(paragraph('This note is too long to compare here.'));
  else if (lines.every((line) => line.type === 'same')) box.append(paragraph('This version is the same as the current note.'));
  else {
    box.append(paragraph('From this version to the current note: + was added, - was removed.'));
    for (const line of foldUnchanged(lines)) {
      const shown = document.createElement('div');
      shown.className = `diff-line ${line.type}`;
      shown.textContent = line.type === 'gap' ? `${line.count} unchanged ${line.count === 1 ? 'line' : 'lines'}` : `${{ same: '  ', added: '+ ', removed: '- ' }[line.type]}${line.text}`;
      box.append(shown);
    }
  }
  row.append(box);
}
$('note-history').addEventListener('click', async () => {
  try {
    const result = await client.history(editing.id);
    $('history-list').replaceChildren();
    for (const version of result.versions) {
      const row = document.createElement('div');
      row.className = 'history-row';
      row.append(paragraph(`Version ${version.revision}${version.deleted ? ' (moved to trash)' : ''} - ${new Date(version.updatedAt).toLocaleString()}`));
      if (version.locked) {
        row.classList.add('locked');
        row.append(paragraph('Replaced more than 30 days ago. JotDrop Plus restores it.'));
        $('history-list').append(row);
        continue;
      }
      row.append(button('Download version', async () => {
        const old = await client.read(editing.id, version.revision);
        download(base64ToBytes(old.file.content), old.file.path);
      }));
      if (version.revision !== editing.revision && !version.deleted && !editing.deleted && isMarkdown(editing.file.path)) row.append(button('Compare with current', () => toggleVersionDiff(row, version).catch((error) => { $('editor-message').textContent = errorText(error); })));
      if (version.revision !== editing.revision) row.append(button('Restore version', async () => {
        await restoreEntry(editing, version.revision);
        $('editor').close();
      }));
      $('history-list').append(row);
    }
    const choice = plusChoice();
    if (choice && result.versions.some((version) => version.locked)) {
      const offer = document.createElement('div');
      offer.className = 'history-plus';
      offer.append(paragraph('JotDrop Plus keeps every version.'), choice === 'trial' ? button('Try JotDrop Plus free for 14 days', startTrial, 'primary') : button('Get JotDrop Plus', showPlusOffer, 'primary'));
      $('history-list').append(offer);
    }
    $('history').hidden = false;
  } catch (error) { $('editor-message').textContent = errorText(error); }
});
$('time-machine').addEventListener('click', () => {
  if (!$('timeline').hidden) { closeMoment(); return; }
  updateTimeline();
  $('timeline-range').value = $('timeline-range').max;
  $('timeline-moment').textContent = moments.size > 1 ? 'Now' : 'Now. Earlier moments appear here after your next changes.';
  $('timeline-restore').hidden = true;
  $('timeline').hidden = false;
  $('time-machine').setAttribute('aria-expanded', 'true');
  $('timeline-range').focus();
});
$('timeline-range').addEventListener('input', () => {
  const steps = momentSteps(), index = Number($('timeline-range').value);
  $('timeline-moment').textContent = index >= steps.length - 1 ? 'Now' : new Date(steps[index]).toLocaleString();
});
$('timeline-range').addEventListener('change', () => showMoment().catch((error) => message(errorText(error))));
$('timeline-close').addEventListener('click', closeMoment);
$('timeline-restore').addEventListener('click', () => restoreMoment().catch((error) => message(errorText(error))));
$('resolve-now').addEventListener('click', () => {
  const entry = [...files.values()].find((item) => item.conflict);
  if (entry) reviewConflict(entry).catch((error) => message(errorText(error)));
});

$('upload').addEventListener('change', async () => {
  try {
    for (const file of $('upload').files) {
      if (file.size > maxFileBytes) throw fileTooLarge(`"${file.name}" is larger than ${maxFileText()}, your plan's maximum per file.`);
      const path = `${isMarkdown(file.name) ? 'notes' : 'attachments'}/${file.name}`;
      if ([...files.values()].some((entry) => entry.file.path === path)) throw new Error(`"${path}" already exists. Rename the upload to avoid overwriting it.`);
      await queueFile(path, new Uint8Array(await file.arrayBuffer()));
    }
  } catch (error) { message(errorText(error)); }
  finally { $('upload').value = ''; }
});
$('import-notes').addEventListener('change', async () => {
  const picked = [...$('import-notes').files];
  $('import-notes').value = '';
  if (!picked.length) return;
  try {
    const { readImport } = await import('/import.mjs');
    const result = await readImport(picked);
    if (!result.items.length) { message(result.error ? `Import failed: ${result.error}` : 'No notes found. Choose a Google Takeout zip, Evernote .enex files, or Markdown files from Apple Notes or another app.'); return; }
    const source = { keep: 'Google Keep', evernote: 'Evernote', markdown: 'Markdown files' }[result.kind];
    const attachments = new Set(result.items.flatMap((item) => item.attachments)).size;
    if (!confirm(`Import ${result.items.length} notes with ${attachments} attachments from ${source}? Existing notes are never overwritten.`
      + (result.skipped ? ` ${result.skipped} notes in the Keep trash are left out.` : '') + (result.missing ? ` ${result.missing} attachments are not in the export.` : ''))) return;
    await writeImport(result);
  } catch (error) { message(errorText(error)); }
});

/** Like the plugin: a note whose name exists in Notes or Archive counts as imported before; nothing is overwritten. */
async function writeImport({ items, files: sources, failed: unreadable }) {
  const find = (path) => [...files.values()].find((entry) => entry.file.path === path);
  const live = (path) => { const entry = find(path); return entry && !entry.deleted ? entry : undefined; };
  // A deleted file at that path gets a new version on top of the deleted one.
  const save = (path, bytes, modifiedAt) => queueFile(path, bytes, find(path)?.deleted ? find(path).revision : undefined, modifiedAt);
  const names = new Map(), broken = new Set(), written = new Set();
  let imported = 0, existing = 0, failed = unreadable, tooLarge = 0;
  for (const [index, item] of items.entries()) {
    if (index % 25 === 0) message(`Importing notes: ${index} of ${items.length}`);
    try {
      const exists = (name) => live(`notes/${name}`) || live(`notes/Archive/${name}`);
      let name = item.name;
      if (written.has(name)) {
        // Two notes with the same stamp and title in one export: the next gets a number.
        const stem = name.replace(/\.md$/, '');
        for (let n = 2; written.has(name) || exists(name); n++) name = `${stem} ${n}.md`;
      } else if (exists(name)) { existing += 1; continue; }
      for (const source of item.attachments) {
        if (names.has(source) || broken.has(source)) continue;
        try {
          const bytes = await sources.get(source)();
          if (bytes.length > maxFileBytes) { tooLarge += 1; broken.add(source); continue; }
          // `[ ] | # ^` would break the ![[…]] embed; same name and bytes reuse the file, otherwise the next number.
          const base = source.slice(source.lastIndexOf('/') + 1).replace(/[[\]|#^]/g, '_');
          const dot = base.lastIndexOf('.') > 0 ? base.lastIndexOf('.') : base.length;
          for (let n = 1; ; n++) {
            const file = n === 1 ? base : `${base.slice(0, dot)} ${n}${base.slice(dot)}`;
            const current = live(`attachments/${file}`);
            if (current && current.file.content !== bytesToBase64(bytes)) continue;
            if (!current) await save(`attachments/${file}`, bytes, new Date(item.editedMs).toISOString());
            names.set(source, file);
            break;
          }
        } catch (error) { console.error('Could not import attachment', source, error); broken.add(source); }
      }
      await save(`notes/${item.archived ? 'Archive/' : ''}${name}`, encoder.encode(item.render(names)), new Date(item.editedMs).toISOString());
      written.add(item.name).add(name);
      imported += 1;
    } catch (error) { console.error('Could not import', item.name, error); failed += 1; }
  }
  message(`Import: ${imported} imported, ${existing} already there, ${failed} could not be imported.`
    + (broken.size ? ` ${broken.size} attachments could not be added${tooLarge ? ` (${tooLarge} over ${maxFileText()})` : ''}.` : ''));
  if (tooLarge) offerPlus(filePlus);
  await sync();
  void sync();
}
for (const navigation of document.querySelectorAll('[data-view]')) navigation.addEventListener('click', async () => {
  await goHome();
  view = navigation.dataset.view;
  labelFilter = '';
  selectedIds.clear();
  message();
  render();
  if (view === 'devices') void Promise.all([renderDevices(), renderAccount()]).catch((error) => message(errorText(error)));
  if (view === 'devices') void checkSharedKey();
});
$('edit-labels').addEventListener('click', () => {
  $('labels-message').textContent = '';
  renderLabelRows();
  $('labels-dialog').showModal();
});
$('close-labels').addEventListener('click', () => $('labels-dialog').close());
// A new small drawer in the Paper drawer is a label on this device until a note has it, like any new label.
function showDrawerForm(open) {
  $('new-drawer-form').hidden = !open;
  $('add-drawer').hidden = open;
  if (open) $('new-drawer').focus();
  else $('new-drawer').value = '';
}
$('add-drawer').addEventListener('click', () => showDrawerForm(true));
$('cancel-drawer').addEventListener('click', () => showDrawerForm(false));
$('new-drawer-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const name = $('new-drawer').value.trim();
    if (!name || /[\x00-\x1f/]/.test(name)) throw new Error('Type a drawer name, without a slash.');
    const label = drawerLabel(name);
    if (allLabels().some((own) => own.toLowerCase() === label.toLowerCase())) throw new Error('That drawer already exists.');
    await queueLabelChange({ op: 'add', name: label, hard: true });
    void syncAgain();
    showDrawerForm(false);
    await goHome();
    showLabel(label.toLowerCase());
  } catch (error) { message(errorText(error)); }
});
$('new-label-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('labels-message').textContent = '';
  try {
    const name = $('new-label').value.trim();
    if (!name || /[\x00-\x1f]/.test(name)) throw new Error('Type a label name.');
    if (allLabels().some((label) => label.toLowerCase() === name.toLowerCase())) throw new Error('That label already exists.');
    await queueLabelChange({ op: 'add', name, hard: true });
    $('new-label').value = '';
    render();
    renderLabelRows();
    void syncAgain();
  } catch (error) { $('labels-message').textContent = errorText(error); }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && selectedIds.size && !openMenu && !document.querySelector('dialog[open]')) { selectedIds.clear(); render(); }
});
// The sidebar folds away like Keep's menu; this browser remembers the choice.
// Shared groups. The screen shows one cloud at a time: your own, or a group with its own key. Cards, the editor, versions
// and the trash work the same in both, because each cloud keeps its files under its own id in this browser.
const recordPrefix = () => `space-key:${ownClient.credentials.vaultId}:`;
const seenKey = (id) => `space-seen:${ownClient.credentials.vaultId}:${id}`;
const localAad = (id) => `jotdrop:space-local:v1:${id}`;
const spaceName = (space) => space.name || 'Shared group';
const personName = (member) => member.name || 'Someone';
const isMe = (space, member) => member.accountId === space.me.accountId;
function sharedWith(space) {
  const names = space.members.filter((member) => !isMe(space, member)).map(personName);
  return names.length ? `Shared with ${names.join(', ')}` : 'Only you so far';
}
// What the others already know you as, for the next group.
const myName = () => [...spaces.values()].flatMap((space) => space.members.filter((member) => isMe(space, member) && member.name))[0]?.name ?? '';

// One at a time and in order: an answer from before a group was deleted must not bring it back.
function refreshSpaces() {
  const run = (refreshingSpaces ?? Promise.resolve()).then(refreshSpacesNow, refreshSpacesNow);
  refreshingSpaces = run.catch(() => {});
  return run;
}
async function refreshSpacesNow() {
  const own = ownClient;
  if (!own) return;
  let list;
  // No account on this cloud, or no connection: what is known stays as it is. A revoked device shows on the own cloud.
  try { list = await listSpaces(own); } catch (error) { if (error?.status === 401) await goHome(); return; }
  if (own !== ownClient) return;
  const listed = new Set(list.map((item) => item.id));
  let changed = false;
  for (const item of list) {
    const known = spaces.get(item.id);
    if (known && known.frozen === item.frozen && known.replacedBy === item.replacedBy && item.id !== activeSpace?.id) { known.sequence = item.sequence; continue; }
    const details = await spaceDetails(own, item.id).catch(() => undefined);
    if (own !== ownClient) return;
    // Still without its key: the invitation has not been finished, so there is nothing to open yet.
    if (!details?.key) continue;
    // An owner's replaced group goes by itself: nothing to decide about when it is gone.
    if (!known && !(details.role === 'owner' && details.replacedBy)) {
      await store('put', `${recordPrefix()}${item.id}`, JSON.stringify(await encryptEnvelope(own.credentials.vaultKey, { key: details.key, name: details.name }, localAad(item.id))));
    }
    const before = known?.frozen;
    spaces.set(item.id, { ...details, sequence: item.sequence, seen: known?.seen ?? await store('get', seenKey(item.id)) ?? 0 });
    if (before !== item.frozen) changed = true;
  }
  for (const id of [...spaces.keys()]) if (!listed.has(id)) spaces.delete(id);
  goneSpaces.clear();
  for (const [key, sealed] of await store('entries', recordPrefix())) {
    const id = key.slice(recordPrefix().length);
    if (listed.has(id)) continue;
    const record = await decryptEnvelope(own.credentials.vaultKey, JSON.parse(sealed), localAad(id)).catch(() => undefined);
    if (record) goneSpaces.set(id, { id, ...record });
  }
  if (activeSpace) {
    const current = spaces.get(activeSpace.id);
    if (!current) {
      const gone = goneSpaces.get(activeSpace.id);
      await goHome();
      if (gone) showGone(gone);
      return;
    }
    activeSpace = current;
    current.seen = current.sequence;
    await store('put', seenKey(current.id), current.sequence);
    if (current.frozen) await rescueUnsent(current);
  }
  if (changed) render();
  else { renderSpaceList(); renderSpacePanel(); }
}

function renderSpaceList() {
  const rows = [];
  for (const space of spaces.values()) {
    // An owner's replaced group goes by itself; an unfinished new one is not there yet.
    if (space.unfinished || (space.role === 'owner' && space.replacedBy)) continue;
    const row = button('', () => enterSpace(space.id), 'label-nav');
    row.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons.people}</svg>`;
    const name = document.createElement('span');
    name.className = 'label-name';
    name.textContent = spaceName(space);
    row.title = spaceName(space);
    row.append(name);
    const mark = space.frozen ? 'read-only' : space.prefs.finishRemoval ? 'to finish' : space.id !== activeSpace?.id && space.sequence > space.seen ? 'new' : '';
    if (mark) { const note = document.createElement('span'); note.className = 'space-mark'; note.textContent = mark; row.append(note); }
    if (space.id === activeSpace?.id) row.setAttribute('aria-current', 'page');
    rows.push(row);
  }
  for (const gone of goneSpaces.values()) {
    const row = button('', () => showGone(gone), 'label-nav');
    row.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons.people}</svg>`;
    const name = document.createElement('span');
    name.className = 'label-name';
    name.textContent = gone.name || 'Shared group';
    const note = document.createElement('span');
    note.className = 'space-mark';
    note.textContent = 'no access';
    row.append(name, note);
    rows.push(row);
  }
  $('space-list').replaceChildren(...rows);
  $('sidebar-spaces').hidden = !rows.length;
}

function renderSpacePanel() {
  const panel = $('space-panel'), space = activeSpace;
  panel.hidden = !space;
  if (!space) { panel.replaceChildren(); return; }
  const owner = space.role === 'owner';
  const tabs = document.createElement('div');
  tabs.className = 'space-tabs';
  for (const [name, label] of [['notes', 'Notes'], ['files', 'Files'], ['trash', 'Trash']]) {
    const tab = button(label, () => { view = name; message(); render(); });
    if (view === name) tab.setAttribute('aria-current', 'page');
    tabs.append(tab);
  }
  const shown = [tabs];
  const notice = space.replacedBy ? 'The owner made a new group for this. Ask them for a new link. This one is read-only and goes away after 30 days.'
    : space.ownerGoneAt ? 'The owner left, so this group is read-only. It goes away after 30 days unless someone takes it over.'
      : space.frozen ? 'This group is read-only.' : '';
  if (notice) shown.push(paragraph(notice, 'space-notice'));
  if (space.canTakeOver) shown.push(button('Take over this group', async () => {
    await takeOverSpace(ownClient, space.id);
    await refreshSpaces();
    message('This group is yours now. Its storage counts for your plan.');
  }));
  if (space.prefs.finishRemoval) shown.push(button('Finish removing the person', () => finishRemoval(space), 'primary'));
  const people = document.createElement('details');
  people.open = spacePeopleOpen;
  people.addEventListener('toggle', () => { spacePeopleOpen = people.open; });
  const summary = document.createElement('summary');
  summary.textContent = `People (${space.members.length})`;
  people.append(summary);
  for (const member of space.members) {
    const row = document.createElement('div');
    row.className = 'space-person';
    const who = [personName(member), isMe(space, member) ? '(you)' : '', member.role === 'owner' ? '(owner)' : '', member.email ? `- ${member.email}` : ''].filter(Boolean).join(' ');
    row.append(paragraph(who));
    if (!isMe(space, member)) {
      const buttons = document.createElement('div');
      buttons.className = 'space-actions';
      buttons.append(button('Report', () => showReport(space, member)));
      if (!space.frozen && !space.replacedBy) buttons.append(button('Block', () => blockPerson(space, member), 'danger'));
      if (owner && !space.frozen) buttons.append(button('Remove', () => removePerson(space, member), 'danger'));
      row.append(buttons);
    }
    people.append(row);
  }
  for (const invite of (space.invites ?? []).filter((item) => !item.claimed)) {
    const row = document.createElement('div');
    row.className = 'space-person';
    row.append(paragraph(`Link not used yet, until ${new Date(invite.expiresAt).toLocaleDateString()}`));
    row.append(button('Withdraw', async () => { await withdrawInvite(ownClient, space.id, invite.id); await refreshSpaces(); }));
    people.append(row);
  }
  people.append(paragraph(`${(space.usedBytes / 1048576).toFixed(1)} MiB in this group, counted for the owner.`, 'dialog-note'));
  const actions = document.createElement('div');
  actions.className = 'space-actions';
  if (owner && !space.frozen) actions.append(button('Invite someone', () => showInvite(space), 'primary'));
  if (!space.replacedBy) actions.append(button('Leave group', () => leaveGroup(space)));
  if (space.members.length > 1) actions.append(button('Report this group', () => showReport(space)));
  if (owner) actions.append(button('Delete group', () => deleteGroup(space), 'danger'));
  people.append(actions);
  shown.push(people);
  panel.replaceChildren(...shown);
}

let switching;
function switchCloud(nextClient, space) {
  const run = (switching ?? Promise.resolve()).then(async () => {
    // What was not sent yet goes first; a download can simply stop and carry on next time.
    if ((await store('entries', pendingPrefix())).length) await (syncing ?? sync());
    generation++;
    syncController?.abort();
    if (syncing) await syncing;
    client = nextClient;
    activeSpace = space;
    generation++;
    cursor = 0;
    view = 'notes';
    labelFilter = '';
    spacePlan = undefined;
    files.clear();
    moving.clear();
    moments.clear();
    selectedIds.clear();
    selectedTags.clear();
    releaseMedia(true);
    closeMoment();
    await loadLocal();
    await loadLabelState();
    render();
    void sync();
  });
  switching = run.catch(() => {});
  return run;
}
async function enterSpace(id) {
  const space = spaces.get(id);
  if (!space?.key) return;
  message();
  await switchCloud(spaceClient(ownClient, id, space.key), space);
  space.seen = space.sequence;
  await store('put', seenKey(id), space.sequence);
  renderSpaceList();
  if (space.frozen) await rescueUnsent(space);
}
async function goHome() {
  await switching;
  if (activeSpace) await switchCloud(ownClient);
}

/** In a group that went read-only nothing more goes up: unsent notes get a copy in your own notes, once per version. */
async function rescueUnsent(space) {
  const prefix = `pending:${space.id}:`;
  for (const [key, record] of await store('entries', prefix)) {
    if (record.deleted || !record.local) continue;
    const mark = `rescued:${space.id}:${record.queueId}`;
    if (await store('get', mark)) continue;
    const id = key.slice(prefix.length);
    const file = await decryptEnvelope(space.key, JSON.parse(record.local), `jotdrop:object:v1:${space.id}:${id}`);
    const name = file.path.split('/').pop();
    await writeUnderFreeName(ownClient, isMarkdown(file.path) ? `notes/Not sent - ${name}` : file.path, base64ToBytes(file.content));
    await store('put', mark, true);
    message('Changes that could not be sent to this group are now in your own notes, named "Not sent".');
  }
}

/** The note with its attachments, attachments first, so the note never points at what is not there yet. */
async function copyNote(target, entry, text) {
  const available = [...files.values()].filter((item) => !item.deleted && !isMarkdown(item.file.path));
  const attachments = noteAttachments(entry, noteParts(noteText(entry.file), entry.file.path), available);
  for (const attachment of attachments) {
    const written = await writeUnderFreeName(target, attachment.file.path, base64ToBytes(attachment.file.content));
    if (!written) continue;
    const before = attachment.file.path.split('/').pop(), after = written.split('/').pop();
    if (before !== after) for (const [from, to] of [[encodeURI(before), encodeURI(after)], [before, after]]) {
      text = text.replace(new RegExp(`(^|[/(\\[])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[)\\]|#\\s]|$)`, 'gm'), (_all, start) => `${start}${to}`);
    }
  }
  await writeUnderFreeName(target, entry.file.path, encoder.encode(text));
  return attachments;
}
/** Out of this cloud, once the other one has it. An attachment another note still shows stays. */
async function removeMoved(entry, attachments) {
  const otherNotes = [...files.values()].filter((item) => item !== entry && !item.deleted && isMarkdown(item.file.path));
  for (const attachment of attachments) {
    if (!otherNotes.some((other) => noteAttachments(other, noteParts(noteText(other.file), other.file.path), [attachment]).length)) await deleteEntry(attachment, false);
  }
  await deleteEntry(entry, false);
}
async function countNotes(target) {
  const latest = new Map();
  for (let page = { cursor: 0, hasMore: true }; page.hasMore;) {
    page = await target.listChanges(page.cursor);
    for (const change of page.changes) latest.set(change.id, change);
  }
  let notes = 0;
  for (const change of latest.values()) {
    if (change.deleted) continue;
    try { if (isMarkdown((await target.readManifest(change.id)).manifest.path)) notes++; }
    catch (error) { if (!unreadableFile(error)) throw error; }
  }
  return notes;
}

let shareEntry;
function showShare(entry) {
  shareEntry = entry;
  const groups = [...spaces.values()].filter((space) => !space.frozen && !space.unfinished && !space.replacedBy);
  const options = groups.map((space) => { const option = document.createElement('option'); option.value = space.id; option.textContent = `${spaceName(space)} (${sharedWith(space)})`; return option; });
  const fresh = document.createElement('option');
  fresh.value = '';
  fresh.textContent = 'New group';
  $('share-group').replaceChildren(fresh, ...options);
  $('share-group').value = '';
  $('share-new').hidden = false;
  const parts = noteParts(noteText(entry.file), entry.file.path);
  $('share-name').value = plainPreviewText(parts.title || '').slice(0, 80);
  $('share-me').value = myName();
  $('share-reminder').hidden = !parts.reminder;
  $('share-message').textContent = '';
  $('share-plus').hidden = true;
  $('share-dialog').showModal();
}
$('share-group').addEventListener('change', () => { $('share-new').hidden = Boolean($('share-group').value); });
$('share-cancel').addEventListener('click', () => $('share-dialog').close());
$('share-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  $('share-message').textContent = 'Encrypting and sending...';
  try {
    if (syncing) await syncing;
    const entry = shareEntry;
    if (files.get(entry.id) !== entry || entry.pending || entry.conflict || entry.deleted) throw new Error('Sync and resolve this note before sharing it.');
    // Metadata that is per person, and a reminder that would go off for everyone, stay behind. Checked before anything is made.
    const text = updateMetadata(noteText(entry.file), { pinned: null, jotdrop_labels: null, order: null, reminder: null, reminder_repeat: null, reminder_until: null, reminder_limit: null, reminder_done: null });
    const me = $('share-me').value.trim();
    let space = spaces.get($('share-group').value);
    if (!space) {
      if (!$('share-name').value.trim()) throw new Error('Give the group a name.');
      const made = await createSpace(ownClient, $('share-name').value, { memberName: me });
      await refreshSpaces();
      space = spaces.get(made.id);
    } else if (!space.members.find((member) => isMe(space, member))?.name) await setMemberName(ownClient, space, me);
    const target = spaceClient(ownClient, space.id, space.key);
    if ((await target.status()).plan?.name !== 'plus' && await countNotes(target) >= 1) {
      // The plan of the group's owner counts: a member cannot change it.
      throw Object.assign(new Error('The free plan shares one note.'), { code: space.role === 'owner' ? 'plus-required' : undefined });
    }
    const attachments = await copyNote(target, entry, text);
    await removeMoved(entry, attachments);
    $('share-dialog').close();
    await enterSpace(space.id);
    await refreshSpaces();
    if (activeSpace?.role === 'owner' && activeSpace.members.length < 2) await showInvite(activeSpace);
  } catch (error) {
    if (error.code === 'plus-required') { offerSharePlus(); $('share-message').textContent = error.message; }
    else $('share-message').textContent = errorText(error);
  } finally { submit.disabled = false; }
});
// Wanting to share a second note is when Plus is worth something; the trial then finishes what you were doing.
function offerSharePlus() {
  const choice = plusChoice();
  $('share-plus').hidden = !choice;
  $('share-trial').hidden = choice !== 'trial';
  $('share-buy').hidden = choice !== 'buy';
}
$('share-trial').addEventListener('click', async () => {
  await startTrial();
  if (currentPlan?.name !== 'plus') return;
  $('share-plus').hidden = true;
  $('share-form').requestSubmit($('share-form').querySelector('button[type="submit"]'));
});
$('share-buy').addEventListener('click', () => { $('share-dialog').close(); showPlusOffer(); });

// A copy anyone with the link can read. Frontmatter and attachments stay behind: a link is for the words.
// Or a live list: the same address, but guests tick and add items, and this app carries that into the note.
let linkEntry;
let liveLists = [];
const LIST_LINK_TEXT_BYTES = 48 * 1024;
const linkKind = () => $('link-form').querySelector('input[name="link-kind"]:checked').value;
function showLinkKind() {
  const list = linkKind() === 'list';
  $('link-about-copy').hidden = list;
  $('link-about-list').hidden = !list;
}
$('link-form').querySelectorAll('input[name="link-kind"]').forEach((input) => input.addEventListener('change', showLinkKind));
// The text a list link holds: the body under the heading, so the note's labels and reminder stay out of it.
const listText = (entry) => splitNote(noteText(entry.file)).body.replace(/\r\n?/g, '\n');
async function showLink(entry, kind = 'copy') {
  linkEntry = entry;
  const checklist = hasChecklist(noteText(entry.file));
  $('link-form').querySelector('input[name="link-kind"][value="list"]').disabled = !checklist;
  $('link-no-checklist').hidden = checklist;
  $('link-form').querySelector(`input[name="link-kind"][value="${checklist ? kind : 'copy'}"]`).checked = true;
  showLinkKind();
  $('link-days').value = '7';
  $('link-message').textContent = '';
  $('link-plus').hidden = true;
  $('link-made').hidden = true;
  $('link-copy').hidden = true;
  $('link-create').hidden = false;
  $('link-dialog').showModal();
  await refreshLinks();
}
const linkEnds = (link) => (link.expiresAt ? `ends ${new Date(link.expiresAt).toLocaleDateString()}` : 'until you remove it');
async function refreshLinks() {
  try {
    const [links, lists] = await Promise.all([listLinks(ownClient, location.origin), listListLinks(ownClient, location.origin)]);
    liveLists = lists;
    $('link-list-box').hidden = !links.length && !lists.length;
    const rows = links.map((link) => {
      const row = document.createElement('div');
      row.className = 'history-row';
      row.append(paragraph(`${link.title || 'Untitled note'} - ${linkEnds(link)}`));
      if (link.address) row.append(button('Copy', async () => { await navigator.clipboard.writeText(link.address); $('link-message').textContent = 'Link copied.'; }));
      row.append(button('Remove', async () => { await removeLink(ownClient, link.id); $('link-message').textContent = 'The link no longer works.'; await refreshLinks(); }));
      return row;
    });
    // A live list: who ticked or added what, from the sealed list itself, newest first.
    for (const link of lists) {
      const row = document.createElement('div');
      row.className = 'history-row';
      // A list made in Joplin belongs to a Joplin note, which is not in the cloud: Joplin keeps it in step, not this page.
      const note = link.path?.startsWith('joplin:') ? ' - in Joplin' : link.path && [...files.values()].some((entry) => !entry.deleted && entry.file.path === link.path) ? '' : ' - note not found';
      row.append(paragraph(`${link.title || 'Untitled note'} - live list, ${linkEnds(link)}, updated ${changedAgo(link.updatedAt) || 'just now'}${note}`));
      if (link.address) row.append(button('Copy', async () => { await navigator.clipboard.writeText(link.address); $('link-message').textContent = 'Link copied.'; }));
      row.append(button('End link', async () => { await removeListLink(ownClient, link.id); $('link-message').textContent = 'The link no longer works.'; await refreshLinks(); render(); }));
      if (link.key) {
        openList(ownClient.credentials.url, link.id, link.key).then((opened) => {
          const marks = opened.lines.filter((line) => line.task && line.mark && (line.ticked || line.mark.added)).sort((a, b) => b.mark.at - a.mark.at).slice(0, 5);
          row.append(...marks.map((line) => paragraph(`${line.mark.added && !line.ticked ? `${line.mark.by} added` : `✓ ${line.mark.by} ticked`} "${line.text}" ${changedAgo(new Date(line.mark.at).toISOString())}`, 'link-mark')));
        }).catch(() => {});
      }
      rows.push(row);
    }
    $('link-list').replaceChildren(...rows);
  } catch (error) { $('link-message').textContent = errorMessage(error); }
}

// Every 30 seconds, right after a sync that left nothing to upload: what guests ticked goes into the note, and the
// note's own changes go to the link. A note still on its way up waits for the next round.
async function checkListLinks(activeGeneration) {
  if (!ownClient || activeSpace || activeGeneration !== generation) return;
  const marked = (links) => links.map((link) => link.path).sort().join('\n');
  const before = marked(liveLists);
  let changed = false;
  try {
    liveLists = await listListLinks(ownClient, location.origin);
    for (const link of liveLists) {
      if (!link.key || activeGeneration !== generation) continue;
      const entry = [...files.values()].find((other) => !other.deleted && other.file.path === link.path);
      if (!entry || entry.pending || entry.conflict) continue;
      const { front, title, body } = splitNote(noteText(entry.file));
      const result = await syncList(ownClient, link, { note: body, noteRevision: entry.revision, title, ownerName: myName() || 'Owner' });
      if (activeGeneration !== generation) return;
      if (result.noteChanged && files.get(entry.id) === entry) {
        await queueFile(entry.file.path, encoder.encode(joinNote({ front, title, body: result.text })), entry.revision);
        changed = true;
      }
    }
  } catch (error) { console.warn('List link check failed:', error); }
  if (changed) setTimeout(() => { if (activeGeneration === generation) void sync(); }, 0);
  // The "Live list link" mark on the cards follows the links; the cards are not redrawn for nothing.
  else if (activeGeneration === generation && marked(liveLists) !== before) render();
}
function offerLinkPlus(reason) {
  const choice = plusChoice();
  $('link-plus-reason').textContent = reason;
  $('link-plus').hidden = !choice;
  $('link-trial').hidden = choice !== 'trial';
  $('link-buy').hidden = choice !== 'buy';
}
$('link-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('link-create').disabled = true;
  $('link-message').textContent = 'Encrypting and sending...';
  try {
    let link;
    if (linkKind() === 'list') {
      const entry = files.get(linkEntry.id);
      if (!entry || entry.pending) throw new Error('This note is still on its way to the cloud. Sync, then make the link.');
      const text = listText(entry);
      if (encoder.encode(text).length > LIST_LINK_TEXT_BYTES) throw new Error('This list is too large for a link. A link holds about 48 KB of text.');
      link = await createListLink(ownClient, { title: splitNote(noteText(entry.file)).title, text }, { origin: location.origin, days: Number($('link-days').value), path: entry.file.path, noteRevision: entry.revision });
    } else {
      const { title, body } = splitNote(noteText(linkEntry.file));
      const text = body.split(/\r?\n/).filter((line) => !/^\s*!\[/.test(line)).join('\n');
      link = await createLink(ownClient, { title, text }, { origin: location.origin, days: Number($('link-days').value) });
    }
    $('link-plus').hidden = true;
    $('link-address').value = link.address;
    $('link-made').hidden = false;
    $('link-copy').hidden = false;
    $('link-create').hidden = true;
    $('link-message').textContent = 'Send this link yourself. It holds the key, so we never see it.';
    await refreshLinks();
    render();
  } catch (error) {
    if (error.code === 'plus-required') offerLinkPlus('JotDrop Plus keeps more links, for as long as you choose.');
    $('link-message').textContent = error.code === 'plus-required' ? error.message : errorMessage(error);
  } finally { $('link-create').disabled = false; }
});
$('link-close').addEventListener('click', () => $('link-dialog').close());
$('link-copy').addEventListener('click', async () => { await navigator.clipboard.writeText($('link-address').value); $('link-message').textContent = 'Link copied.'; });
$('link-trial').addEventListener('click', async () => {
  await startTrial();
  if (currentPlan?.name !== 'plus') return;
  $('link-plus').hidden = true;
  $('link-form').requestSubmit($('link-create'));
});
$('link-buy').addEventListener('click', () => { $('link-dialog').close(); showPlusOffer(); });

async function moveToOwn(entry) {
  if (syncing) await syncing;
  if (files.get(entry.id) !== entry || entry.pending || entry.conflict || entry.deleted) throw new Error('Sync and resolve this note before moving it.');
  const attachments = await copyNote(ownClient, entry, noteText(entry.file));
  if (!activeSpace?.frozen) await removeMoved(entry, attachments);
  message(activeSpace?.frozen ? 'A copy is in your own notes.' : 'Moved to your own notes.');
}

async function showInvite(space) {
  const invite = await makeInvite(ownClient, space, myName() || 'Someone', location.origin);
  $('invite-link').value = invite.link;
  $('invite-message').textContent = '';
  // In the app or address of your own choice: the link never goes through a website of someone else.
  const subject = `Join my list on JotDrop`, body = `I would like to share notes with you on JotDrop. This link works once:\n\n${invite.link}`;
  $('invite-mail').href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  $('invite-send').hidden = !navigator.share;
  $('invite-dialog').showModal();
  await refreshSpaces();
}
$('invite-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('invite-link').value); $('invite-message').textContent = 'Link copied.'; }
  catch { $('invite-message').textContent = 'Clipboard unavailable. Select and copy the link yourself.'; }
});
$('invite-send').addEventListener('click', () => navigator.share({ title: 'JotDrop', url: $('invite-link').value }).catch(() => {}));
$('invite-close').addEventListener('click', () => { $('invite-link').value = ''; $('invite-dialog').close(); });

let reporting;
function showReport(space, member) {
  reporting = { space, member };
  $('report-title').textContent = member ? `Report ${personName(member)}` : 'Report this group';
  $('report-form').reset();
  $('report-message').textContent = '';
  $('report-dialog').showModal();
}
$('report-cancel').addEventListener('click', () => $('report-dialog').close());
$('report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await reportSpace(ownClient, reporting.space.id, { reason: $('report-reason').value, about: reporting.member?.accountId, details: $('report-details').value.trim() });
    $('report-dialog').close();
    message('Thanks. Your report was sent to JotDrop.');
  } catch (error) { $('report-message').textContent = errorText(error); }
});
async function blockPerson(space, member) {
  const owner = space.role === 'owner';
  if (!confirm(`Block ${personName(member)}? ${owner ? 'They are removed from this group' : 'You leave this group'} and the two of you cannot join a new group together. Other groups you share stay as they are. To undo this, write to hello@jotdrop.net.`)) return;
  await blockMember(ownClient, space.id, member.accountId);
  if (owner) { await removePerson(space, member, true); return; }
  await leaveSpace(ownClient, space.id);
  await refreshSpaces();
}
async function removePerson(space, member, confirmed = false) {
  const titles = [...files.values()].filter((entry) => !entry.deleted && isMarkdown(entry.file.path)).map((entry) => noteParts(noteText(entry.file), entry.file.path).title);
  const rest = space.members.length - 2;
  if (!confirmed && !confirm(`Remove ${personName(member)} from "${spaceName(space)}"? They lose access right away to all ${titles.length} note(s) here: ${titles.slice(0, 5).join(', ')}${titles.length > 5 ? ', ...' : ''}. What they already downloaded stays with them.${rest ? ' The group gets a new key: the others need a new link from you, and old versions stay behind.' : ' You are then the only one left, so the notes move to your own notes.'}`)) return;
  // Remembered under your own key before anything happens: on any device, a crash shows "Finish removing".
  await saveSpacePrefs(ownClient, space.id, { ...space.prefs, finishRemoval: true });
  await removeMember(ownClient, space.id, member.accountId);
  space.prefs = { ...space.prefs, finishRemoval: true };
  await finishRemoval(space);
}
async function finishRemoval(space) {
  message('Working securely on this device...');
  // What this browser did not send yet goes first; what cannot go gets a copy in your own notes.
  if (syncing) await syncing;
  await sync();
  await rescueUnsent(space);
  const details = await spaceDetails(ownClient, space.id);
  if (details.members.length <= 1) {
    const from = spaceClient(ownClient, space.id, details.key);
    const latest = new Map();
    for (let page = { cursor: 0, hasMore: true }; page.hasMore;) {
      page = await from.listChanges(page.cursor);
      for (const change of page.changes) latest.set(change.id, change);
    }
    for (const change of latest.values()) {
      if (change.deleted) continue;
      let file;
      try { ({ file } = await from.read(change.id)); }
      catch (error) { if (unreadableFile(error)) continue; throw error; }
      await writeUnderFreeName(ownClient, file.path, file.bytes);
    }
    await deleteSpace(ownClient, space.id);
    await forgetSpace(space.id);
    await goHome();
    await refreshSpaces();
    message('The person is removed. The notes are back in your own notes.');
    return;
  }
  const next = await replaceSpace(ownClient, details, { memberName: myName() || 'Someone' });
  await forgetSpace(space.id);
  await refreshSpaces();
  await enterSpace(next.id);
  await refreshSpaces();
  message(`The person is removed. Send the others a new link: ${details.members.filter((member) => !isMe(details, member)).map(personName).join(', ')}.`);
}
async function leaveGroup(space) {
  const alone = space.members.length < 2;
  if (!confirm(alone ? `Leave "${spaceName(space)}"? You are the only one in it, so it is deleted from the cloud. You can keep a copy of the notes next.` : `Leave "${spaceName(space)}"? You lose access, and can keep a copy of the notes next.`)) return;
  await leaveSpace(ownClient, space.id);
  await refreshSpaces();
}
async function deleteGroup(space) {
  if (!confirm(`Delete "${spaceName(space)}" and all of its notes for everyone? This cannot be undone. Move notes you want to keep to your own notes first.`)) return;
  await rescueUnsent(space);
  await deleteSpace(ownClient, space.id);
  await forgetSpace(space.id);
  await goHome();
  await refreshSpaces();
  message('The group is deleted.');
}
async function forgetSpace(id) {
  for (const prefix of [`cache:${id}:`, `pending:${id}:`, `upload:${id}:`, `rescued:${id}:`]) for (const [key] of await store('entries', prefix)) await store('delete', key);
  await store('delete', `${recordPrefix()}${id}`);
  await store('delete', seenKey(id));
  await store('delete', `labels:${id}`);
  spaces.delete(id);
  goneSpaces.delete(id);
}

let goneShown;
function showGone(gone) {
  goneShown = gone;
  $('gone-title').textContent = `No longer in "${gone.name || 'Shared group'}"`;
  $('gone-message').textContent = '';
  if (!$('gone-dialog').open) $('gone-dialog').showModal();
}
$('gone-later').addEventListener('click', () => $('gone-dialog').close());
$('gone-remove').addEventListener('click', async () => {
  if (!confirm('Remove the copy of these notes from this browser?')) return;
  await forgetSpace(goneShown.id);
  $('gone-dialog').close();
  renderSpaceList();
});
$('gone-keep').addEventListener('click', async () => {
  const { id, key } = goneShown, kept = new Map();
  $('gone-message').textContent = 'Encrypting and saving...';
  try {
    const open = (record, envelope, objectKey) => decryptEnvelope(key, JSON.parse(envelope), `jotdrop:object:v1:${id}:${objectKey}`);
    for (const [itemKey, record] of await store('entries', `cache:${id}:`)) { const objectKey = itemKey.slice(`cache:${id}:`.length); if (!record.deleted) kept.set(objectKey, await open(record, record.prepared.envelope, objectKey)); }
    // Your own unsent changes are the newest you have.
    for (const [itemKey, record] of await store('entries', `pending:${id}:`)) { const objectKey = itemKey.slice(`pending:${id}:`.length); if (!record.deleted && record.local) kept.set(objectKey, await open(record, record.local, objectKey)); }
    for (const file of kept.values()) await writeUnderFreeName(ownClient, file.path, base64ToBytes(file.content));
    await forgetSpace(id);
    $('gone-dialog').close();
    renderSpaceList();
    message(`${kept.size} file(s) kept in your own notes.`);
    if (!activeSpace) { cursor = 0; void sync(); }
  } catch (error) { $('gone-message').textContent = errorText(error); }
});

// An invitation link opens here. It leaves the address bar at once; this tab keeps it through signing in or signing up.
let invitation, familyInvitation;
function takeInvitation() {
  try {
    if (location.pathname === '/join') {
      invitation = location.hash.slice(1);
      history.replaceState(null, '', '/');
      sessionStorage.setItem('jotdrop-invitation', invitation);
    } else invitation = sessionStorage.getItem('jotdrop-invitation') ?? undefined;
    if (location.pathname === '/family') {
      familyInvitation = location.hash.slice(1);
      history.replaceState(null, '', '/');
      sessionStorage.setItem('jotdrop-family-invitation', familyInvitation);
    } else familyInvitation = sessionStorage.getItem('jotdrop-family-invitation') ?? undefined;
  } catch { /* It still works in this page. */ }
}
// Prices are the same numbers in euros and in dollars. Visitors from the US pay in dollars: jotdrop.net passes
// ?currency=usd (Cloudflare knows the country), and without it a US time zone counts. Everyone else sees euros.
function payCurrency() {
  try {
    const chosen = localStorage.getItem('jotdrop-currency');
    if (chosen === 'usd' || chosen === 'eur') return chosen;
  } catch { /* Fall back to the time zone. */ }
  try { return /^(America\/(New_York|Detroit|Kentucky\/.+|Indiana\/.+|Chicago|Menominee|North_Dakota\/.+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak)|Pacific\/Honolulu|US\/.+)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '') ? 'usd' : 'eur'; } catch { return 'eur'; }
}
function money(amount) { return `${payCurrency() === 'usd' ? '$' : '€'}${amount}`; }
function salesTax() { return payCurrency() === 'usd' ? ' Sales tax is added at checkout where it applies.' : ''; }
// A plan chosen on jotdrop.net (?plan=family&billing=year) is shown before signing in and offered right after.
const planChoices = {
  'plus-month': { title: 'JotDrop Plus', price: () => `${money(3.99)} per month`, text: () => 'Room for your photos and files, all your devices and your whole history.' },
  'plus-year': { title: 'JotDrop Plus', price: () => `${money(39)} per year`, text: () => `That is ${money(3.25)} a month. Room for your photos and files, all your devices and your whole history.` },
  'family-month': { title: 'JotDrop Family', price: () => `${money(6.99)} per month`, text: () => "JotDrop Plus for you and up to 5 others. After paying you invite them with a link. Everyone keeps their own notes, and nobody can read anyone else's." },
  'family-year': { title: 'JotDrop Family', price: () => `${money(59)} per year`, text: () => `That is ${money(4.92)} a month for up to 6 people. JotDrop Plus for you and up to 5 others. After paying you invite them with a link. Everyone keeps their own notes, and nobody can read anyone else's.` },
};
// The founder price is in euros only.
const FOUNDER_PRICES = { 'plus-year': '€29 per year (founder price)', 'family-year': '€45 per year (founder price)' };
// Back from the payment page this tab remembers it, until the notes open: Stripe can confirm a little later, and until then
// the wall must not sell a second subscription. It also has to outlive the trip to Google and back.
const PAID_KEY = 'jotdrop-paid', PAID_FOR = 30 * 60 * 1000;
let paidAt = 0;
function takePayment() {
  try { paidAt = Number(sessionStorage.getItem(PAID_KEY)) || 0; } catch { /* Only this page knows. */ }
  if (new URLSearchParams(location.search).get('plus') !== 'welcome') return;
  history.replaceState(null, '', '/');
  notePayment();
}
function notePayment() {
  paidAt = Date.now();
  try { sessionStorage.setItem(PAID_KEY, String(paidAt)); } catch { /* Only this page knows. */ }
}
const justPaid = () => paidAt > Date.now() - PAID_FOR;
const PAID_LOG_IN = 'Thank you. JotDrop Plus turns on as soon as Stripe confirms your payment. Log in to open your notes here.';
function forgetPayment() {
  paidAt = 0;
  try { sessionStorage.removeItem(PAID_KEY); } catch { /* Nothing was kept. */ }
}
let planChoice;
function takePlanChoice() {
  try {
    const params = new URLSearchParams(location.search);
    const currency = params.get('currency');
    if (currency === 'usd' || currency === 'eur') localStorage.setItem('jotdrop-currency', currency);
    if (params.has('plan')) {
      const key = `${params.get('plan')}-${params.get('billing') === 'year' ? 'year' : 'month'}`;
      history.replaceState(null, '', '/');
      if (planChoices[key]) sessionStorage.setItem('jotdrop-plan-choice', key);
    }
    planChoice = sessionStorage.getItem('jotdrop-plan-choice') ?? undefined;
  } catch { /* It still works in this page. */ }
  if (!planChoices[planChoice]) planChoice = undefined;
  const choice = planChoices[planChoice];
  $('access-choice').hidden = !choice;
  if (choice) $('access-choice').textContent = `You chose ${choice.title}, ${choice.price()}. Sign in or create your free account first, then you can pay.`;
}
function dropPlanChoice() {
  planChoice = undefined;
  $('access-choice').hidden = true;
  try { sessionStorage.removeItem('jotdrop-plan-choice'); } catch { /* Nothing was kept. */ }
}
async function offerChoice() {
  if (!planChoice || !ownClient || $('plan-dialog').open) return;
  const plan = (await ownClient.status().catch(() => undefined))?.plan;
  if (!plan || !planChoice) return;
  const family = planChoice.startsWith('family');
  if (plan.subscribed || plan.family) {
    dropPlanChoice();
    message(plan.family ? 'You are already in a family plan. Open Family plan in the menu to see it.' : 'You already pay for JotDrop Plus. Your subscription is under Subscription in the menu.');
    return;
  }
  if (!plan.checkout || (family && !plan.familyCheckout)) { dropPlanChoice(); return; }
  const choice = planChoices[planChoice];
  $('plan-title').textContent = choice.title;
  $('plan-price').textContent = choice.price();
  $('plan-text').textContent = choice.text() + salesTax();
  $('plan-message').textContent = '';
  $('plan-pay').disabled = false;
  $('plan-dialog').showModal();
}
$('plan-later').addEventListener('click', () => { dropPlanChoice(); $('plan-dialog').close(); });
$('plan-pay').addEventListener('click', async () => {
  const [plan, interval] = planChoice.split('-');
  $('plan-pay').disabled = true;
  try {
    const { url } = await ownClient.call('/account/checkout', 'POST', { interval, plan, currency: payCurrency() });
    dropPlanChoice();
    await leaveForPayment(url);
  } catch (error) {
    $('plan-message').textContent = error.code === 'account-required' ? 'The family plan needs an account. Add one in Devices & recovery first, then choose the family plan in the menu.' : errorText(error);
    $('plan-pay').disabled = false;
  }
});
function dropFamilyInvitation() {
  familyInvitation = undefined;
  try { sessionStorage.removeItem('jotdrop-family-invitation'); } catch { /* Nothing was kept. */ }
}
function dropInvitation() {
  invitation = undefined;
  try { sessionStorage.removeItem('jotdrop-invitation'); } catch { /* Nothing was kept. */ }
}
function offerInvitation() {
  if (!ownClient || $('join-dialog').open || $('family-join-dialog').open || $('recovery-dialog').open || $('secure-dialog').open) return;
  if (!invitation) {
    if (!familyInvitation) { void offerChoice(); return; }
    $('family-join-message').textContent = '';
    $('family-join-accept').disabled = false;
    $('family-join-dialog').showModal();
    return;
  }
  $('join-name').value = myName();
  $('join-message').textContent = '';
  $('join-accept').disabled = false;
  $('join-dialog').showModal();
}
$('join-later').addEventListener('click', () => { dropInvitation(); $('join-dialog').close(); });
$('join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('join-accept').disabled = true;
  $('join-message').textContent = 'Working securely on this device...';
  try {
    const joined = await acceptInvite(ownClient, readInvite(invitation), $('join-name').value);
    dropInvitation();
    $('join-dialog').close();
    await refreshSpaces();
    await enterSpace(joined.id);
    await refreshSpaces();
    message(joined.inviterName ? `You joined. ${joined.inviterName} can see you in this group.` : 'You joined this group.');
  } catch (error) {
    // Used, expired or withdrawn: this link will not work later either.
    if (error.status && error.status !== 429) dropInvitation();
    $('join-message').textContent = error.code === 'account-required' ? 'Sharing needs an account. Add one in Devices & recovery, then open the link again.' : error.message || 'Could not join. Try again.';
    if (!error.status || error.status === 429) $('join-accept').disabled = false;
  }
});

$('family-join-later').addEventListener('click', () => { dropFamilyInvitation(); $('family-join-dialog').close(); });
$('family-join-accept').addEventListener('click', async () => {
  $('family-join-accept').disabled = true;
  try {
    const { owner } = await ownClient.call('/family/join', 'POST', { token: familyInvitation });
    dropFamilyInvitation();
    $('family-join-dialog').close();
    message(`You joined the family plan of ${owner}. JotDrop Plus is on.`);
    await sync();
  } catch (error) {
    if (error.status && error.status !== 429) dropFamilyInvitation();
    $('family-join-message').textContent = error.code === 'account-required' ? 'The family plan needs an account. Add one in Devices & recovery, then open the link again.' : error.message || 'Could not join. Try again.';
    if (!error.status || error.status === 429) $('family-join-accept').disabled = false;
  }
});

// The person who pays sees and manages the family; a member sees who pays and can leave.
async function renderFamily() {
  const family = await ownClient.call('/family', 'GET');
  const owner = family.role === 'owner';
  $('family-about').textContent = owner
    ? `JotDrop Plus for you and up to ${family.seats - 1} others, until ${new Date(family.until).toLocaleDateString()}. You see their email addresses. Nobody can read anyone else's notes.`
    : family.role === 'member' ? `You have JotDrop Plus through the family plan of ${family.owner}. They see your email address, not your notes.` : 'You are not in a family plan.';
  $('family-members').replaceChildren(...(family.members ?? []).map((member) => {
    const row = document.createElement('p');
    row.append(member.email, ' ', button('Remove', async () => {
      if (!confirm(`Remove ${member.email} from your family plan? Their JotDrop Plus ends right away. Their notes stay theirs.`)) return;
      try { await ownClient.call(`/family/members/${member.accountId}`, 'DELETE'); await renderFamily(); } catch (error) { $('family-message').textContent = errorText(error); }
    }));
    return row;
  }));
  const room = owner && family.members.length + family.openInvites < family.seats - 1;
  $('family-add').hidden = !room;
  $('family-leave').hidden = family.role !== 'member';
  $('family-message').textContent = owner && family.openInvites ? `${family.openInvites} invitation(s) not used yet. Each one keeps a place free for 7 days.` : '';
  return family;
}
// "Plus gets it first" (Eric, 2 Nov 2026): Plus votes on what comes next and gets new features about 4 weeks early.
// Everyone sees the list and the counts; a vote button shows its state in words and a check mark, never only in colour.
async function renderRoadmap(list) {
  list ??= await ownClient.call('/account/roadmap');
  $('roadmap-about').textContent = list.canVote
    ? `You have ${list.votesLeft} of ${list.maxVotes} votes left. Vote for what you want most; you can take a vote back at any time. New features reach JotDrop Plus about 4 weeks before everyone else.`
    : 'Voting is part of JotDrop Plus. You can see what others asked for. New features reach JotDrop Plus about 4 weeks before everyone else.';
  $('roadmap-items').replaceChildren(...list.items.map((item) => {
    const li = document.createElement('li'), title = document.createElement('strong'), text = document.createElement('p');
    const count = document.createElement('span'), button = document.createElement('button');
    title.textContent = item.title;
    title.id = `roadmap-${item.id}`;
    text.textContent = item.text;
    count.className = 'roadmap-count';
    count.textContent = `${item.votes} ${item.votes === 1 ? 'vote' : 'votes'}`;
    button.type = 'button';
    button.dataset.item = item.id;
    button.textContent = item.mine ? '✓ Voted' : 'Vote';
    // The visible words are the name; the idea's title describes which vote it is.
    button.classList.toggle('is-voted', item.mine);
    button.setAttribute('aria-describedby', title.id);
    button.disabled = !item.mine && (!list.canVote || list.votesLeft === 0);
    button.addEventListener('click', () => castVote(item.id, !item.mine));
    li.append(title, text, count, button);
    return li;
  }));
  const choice = plusChoice();
  $('roadmap-plus').hidden = list.canVote || !choice;
  $('roadmap-plus').textContent = choice === 'trial' ? 'Try JotDrop Plus free for 14 days' : 'Get JotDrop Plus';
}
async function castVote(itemId, vote) {
  $('roadmap-message').textContent = '';
  try {
    await renderRoadmap(await ownClient.call('/account/roadmap', 'POST', { itemId, vote }));
    $('roadmap-message').textContent = vote ? 'Thanks, your vote counts.' : 'Your vote is taken back.';
  } catch (error) { $('roadmap-message').textContent = errorMessage(error); }
  $('roadmap-items').querySelector(`[data-item="${itemId}"]`)?.focus();
}
$('open-roadmap').addEventListener('click', async () => {
  $('roadmap-message').textContent = '';
  try { await renderRoadmap(); $('roadmap-dialog').showModal(); } catch (error) { message(errorText(error)); }
});
$('roadmap-plus').addEventListener('click', async () => {
  $('roadmap-dialog').close();
  if (plusChoice() === 'trial') await startTrial(); else showPlusOffer();
});
$('roadmap-close').addEventListener('click', () => $('roadmap-dialog').close());
$('open-family').addEventListener('click', async () => {
  $('family-message').textContent = '';
  $('family-invite').hidden = $('family-copy').hidden = true;
  try { await renderFamily(); $('family-dialog').showModal(); } catch (error) { message(errorText(error)); }
});
$('family-add').addEventListener('click', async () => {
  try {
    const { token } = await ownClient.call('/family/invites', 'POST', {});
    $('family-link').value = `${location.origin}/family#${token}`;
    $('family-invite').hidden = $('family-copy').hidden = false;
    await renderFamily();
  } catch (error) { $('family-message').textContent = errorText(error); }
});
$('family-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('family-link').value); $('family-message').textContent = 'Link copied.'; }
  catch { $('family-message').textContent = 'Clipboard unavailable. Select and copy the link yourself.'; }
});
$('family-leave').addEventListener('click', async () => {
  if (!confirm('Leave the family plan? Your JotDrop Plus ends right away. Your notes stay yours.')) return;
  try {
    const { accountId } = await ownClient.call('/family', 'GET');
    await ownClient.call(`/family/members/${accountId}`, 'DELETE');
    $('family-dialog').close();
    message('You left the family plan.');
    await sync();
  } catch (error) { $('family-message').textContent = errorText(error); }
});
$('family-close').addEventListener('click', () => { $('family-link').value = ''; $('family-dialog').close(); });

// --- Mail to JotDrop: a secret address whose mail turns into notes; the server can never read it. ---
let mailPair = null, mailPairKey = null, mailPlain = null, currentMail = null, mailWarned = false;
async function ownMailPair() {
  const vaultKey = ownClient.credentials.vaultKey;
  if (mailPairKey !== vaultKey) { mailPair = await mailKeyPair(vaultKey); mailPairKey = vaultKey; }
  return mailPair;
}
async function renderMail(mail) {
  currentMail = mail;
  if (!mail || (!mail.domain && !mail.enabled) || activeSpace) { $('mail-section').hidden = true; return; }
  $('mail-section').hidden = false;
  $('mail-off').hidden = mail.enabled;
  $('mail-on').hidden = !mail.enabled;
  if (!mail.enabled) return;
  mailPlain = null;
  try {
    mailPlain = await decryptEnvelope(ownClient.credentials.vaultKey, JSON.parse(mail.address), 'jotdrop:mail-address:v1');
    $('mail-address').value = mailPlain.address;
  } catch { $('mail-address').value = 'The address could not be read on this device.'; }
  $('mail-strict').checked = mail.mode === 'senders';
  $('mail-senders-row').hidden = mail.mode !== 'senders';
  $('mail-senders').value = (mailPlain?.senders ?? []).join('\n');
  $('mail-pending').textContent = mail.pending ? `${mail.pending === 1 ? '1 mail is' : `${mail.pending} mails are`} waiting to become notes. They are picked up by the next sync.` : '';
}
/** Enable, rotate or update: the server gets the public key, the address only hashed and sealed. */
async function registerMail({ rotate = false, senders = mailPlain?.senders ?? [] } = {}) {
  const pair = await ownMailPair();
  const address = rotate || !mailPlain?.address ? mailAddress(currentMail.domain) : mailPlain.address;
  const envelope = JSON.stringify(await encryptEnvelope(ownClient.credentials.vaultKey, { address, senders }, 'jotdrop:mail-address:v1'));
  const result = await ownClient.call('/mail', 'POST', { action: 'enable', publicKey: pair.publicKey, addressHash: await addressHash(address), addressEnvelope: envelope, mode: $('mail-strict').checked ? 'senders' : 'open' });
  await renderMail(result.mail);
}
$('mail-enable').addEventListener('click', async () => {
  $('mail-message').textContent = '';
  try { $('mail-strict').checked = false; await registerMail(); $('mail-message').textContent = 'Mail to JotDrop is on. Mail to your secret address becomes a note.'; }
  catch (error) { $('mail-message').textContent = error.code === 'plus-required' ? 'Mail to JotDrop is part of JotDrop Plus. Get Plus in the sidebar to turn it on.' : errorText(error); }
});
$('mail-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('mail-address').value); $('mail-message').textContent = 'Address copied.'; }
  catch { $('mail-message').textContent = 'Clipboard unavailable. Select and copy the address yourself.'; }
});
$('mail-rotate').addEventListener('click', async () => {
  if (!confirm('Make a new secret address? The old one stops working at once.')) return;
  $('mail-message').textContent = '';
  try { await registerMail({ rotate: true }); $('mail-message').textContent = 'This is your new address. The old one is gone.'; }
  catch (error) { $('mail-message').textContent = errorText(error); }
});
$('mail-strict').addEventListener('change', async () => {
  $('mail-message').textContent = '';
  try {
    const result = await ownClient.call('/mail', 'POST', { action: 'mode', mode: $('mail-strict').checked ? 'senders' : 'open' });
    await renderMail(result.mail);
    if (result.mail.mode === 'senders') $('mail-message').textContent = 'Only mail from your sender list is accepted now. Save the list below.';
  } catch (error) { $('mail-strict').checked = !$('mail-strict').checked; $('mail-message').textContent = errorText(error); }
});
$('mail-senders-save').addEventListener('click', async () => {
  $('mail-message').textContent = '';
  const senders = [...new Set($('mail-senders').value.split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean))];
  if (senders.some((sender) => !sender.includes('@') || sender.length > 320) || senders.length > 200) { $('mail-message').textContent = 'Use one full email address per line, at most 200.'; return; }
  try {
    await ownClient.call('/mail/senders', 'POST', { senders: await Promise.all(senders.map(senderHash)) });
    await registerMail({ senders });
    $('mail-message').textContent = senders.length ? `Sender list saved: ${senders.length} address${senders.length === 1 ? '' : 'es'}.` : 'Sender list is empty: no mail is accepted while the filter is on.';
  } catch (error) { $('mail-message').textContent = errorText(error); }
});
$('mail-disable').addEventListener('click', async () => {
  if (!confirm('Turn off Mail to JotDrop? The address stops working. Mails that already arrived stay and still become notes.')) return;
  $('mail-message').textContent = '';
  try { const result = await ownClient.call('/mail', 'DELETE', {}); await renderMail(result.mail); $('mail-message').textContent = 'Mail to JotDrop is off.'; }
  catch (error) { $('mail-message').textContent = errorText(error); }
});
/** Runs inside sync: opens waiting mail on this device, writes notes and attachments, and only deletes an item once every file of it is confirmed in the cloud. */
async function convertMail(activeClient, mail, activeGeneration, signal) {
  const vaultId = activeClient.credentials.vaultId;
  let pair;
  try { pair = await ownMailPair(); }
  catch {
    if (!mailWarned) { mailWarned = true; message('This browser cannot open mail for notes yet. Use a recent browser version.'); }
    return;
  }
  if (pair.publicKey !== mail.publicKey) {
    if (!mailWarned) { mailWarned = true; message('The mail key on the server does not match this workspace. Turn Mail to JotDrop off and on again under Devices.'); }
    return;
  }
  const byPath = () => new Map([...files.values()].filter((entry) => !entry.deleted).map((entry) => [entry.file.path, entry]));
  const { items } = await activeClient.call('/mail', 'GET');
  let saved = 0, queued = false;
  let failed = 0;
  for (const item of items.slice(0, 25)) {
    signal.throwIfAborted();
    if (activeGeneration !== generation) return;
    try {
      const detail = await activeClient.call(`/mail/${item.id}`, 'GET');
      const key = await openMailKey(pair.privateKey, pair.publicKey, detail.ephemeralKey, item.id);
      const payload = await openMailBody(key, vaultId, item.id, detail.body);
      const note = mailToNote(payload, item.id, item.receivedAt);
      const existing = byPath();
      const wanted = [note.path];
      for (const attachment of note.attachments) {
        const path = `attachments/${attachment.name}`;
        wanted.push(path);
        if (existing.has(path)) continue;
        const part = await activeClient.call(`/mail/${item.id}/parts/${attachment.part}`, 'GET');
        await queueFile(path, await openMailPart(key, vaultId, item.id, attachment.part, part.sealed));
        queued = true;
      }
      if (!existing.has(note.path)) {
        await queueFile(note.path, encoder.encode(note.content));
        queued = true;
        saved++;
      }
      // Another device may have converted it already; delete only what is fully confirmed in the cloud.
      const confirmed = byPath();
      if (wanted.every((path) => confirmed.get(path) && !confirmed.get(path).pending)) await activeClient.call(`/mail/${item.id}`, 'DELETE', {});
    } catch (error) {
      // One unreadable or clashing mail never blocks the rest; it stays on the server for a later try.
      signal.throwIfAborted();
      failed++;
    }
  }
  if (saved) message(saved === 1 ? '1 email was saved as a note.' : `${saved} emails were saved as notes.`);
  else if (failed && !mailWarned) { mailWarned = true; message('A waiting mail could not be turned into a note on this device. It stays safe in the cloud.'); }
  // The freshly queued files go up with the next pass; after that the items above are deleted.
  if (queued) setTimeout(() => { if (activeGeneration === generation) void sync(); }, 0);
}

/** Old versions of the apps can have put a group's folder in your own cloud. Nothing shows it, but it takes up storage. */
function renderOldCopies() {
  const copies = [...files.values()].filter((entry) => !entry.deleted && isSpacePath(entry.file.path));
  $('old-shared-copies').hidden = !copies.length;
  $('old-shared-copies').replaceChildren(...(copies.length ? [
    paragraph(`${copies.length} old cop${copies.length === 1 ? 'y' : 'ies'} of shared notes, made by an older app, take up storage in your own cloud.`),
    button('Remove old copies', async () => {
      if (!confirm('Move these old copies to the trash? The shared notes themselves are not touched.')) return;
      for (const entry of copies) await deleteEntry(entry, false);
      renderOldCopies();
    }),
  ] : []));
}

function showSidebar(open) {
  $('sidebar').hidden = !open;
  $('workspace').classList.toggle('sidebar-hidden', !open);
  $('toggle-sidebar').setAttribute('aria-expanded', String(open));
  // Words and an arrow into or out of the panel, not only a symbol (Eric found the bare menu icon unclear).
  $('toggle-sidebar').querySelector('svg').innerHTML = `<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="${open ? 'm16 15-3-3 3-3' : 'm14 9 3 3-3 3'}"/>`;
  $('toggle-sidebar').querySelector('span').textContent = open ? 'Hide menu' : 'Show menu';
}
let sidebarShown = true;
try { sidebarShown = localStorage.getItem('jotdrop-sidebar') !== 'hidden'; } catch { /* Shown by default. */ }
showSidebar(sidebarShown);
$('toggle-sidebar').addEventListener('click', () => {
  const open = $('sidebar').hidden;
  showSidebar(open);
  try { localStorage.setItem('jotdrop-sidebar', open ? 'shown' : 'hidden'); } catch { /* Keep the choice for this page. */ }
});
$('pair-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const result = await client.makePairing($('pair-name').value.trim());
    $('pair-code').value = result.pairingCode;
    message('Pairing code created. Share it privately with your new device.');
  } catch (error) { message(errorText(error)); }
  finally { event.submitter.disabled = false; }
});
$('copy-pair').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('pair-code').value); message('Pairing code copied.'); }
  catch { message('Clipboard unavailable. Select and copy the pairing code manually.'); }
});
$('export-all').addEventListener('click', () => {
  try {
    const active = [...files.values()].filter((entry) => !entry.deleted);
    const archive = exportZip(active.map((entry) => ({ path: entry.file.path, bytes: base64ToBytes(entry.file.content) })));
    download(archive, 'jotdrop-files.zip', 'application/zip');
    message('ZIP downloaded with your original files. The export is not encrypted. Keep it safe.');
  } catch (error) { message(errorText(error)); }
});
$('download-recovery').addEventListener('click', () => download(encoder.encode($('recovery-code').value), 'jotdrop-recovery.txt', 'text/plain'));
$('recovery-dialog').addEventListener('cancel', (event) => event.preventDefault());
$('recovery-saved').addEventListener('change', () => { $('finish-recovery').disabled = !$('recovery-saved').checked; });
// Whoever came with an invitation or to buy a plan goes on with that; the list stays in Devices & recovery.
function offerOtherDevices() {
  if (newAccount && ownClient && !invitation && !familyInvitation && !planChoice) {
    // This visit already heard it: the card on the board can wait for the next one.
    phoneCardLater = true;
    renderPhoneCard();
    $('other-devices-dialog').showModal();
  }
  else offerInvitation();
  newAccount = false;
}
$('other-devices-done').addEventListener('click', () => $('other-devices-dialog').close());
$('finish-recovery').addEventListener('click', () => {
  $('recovery-dialog').close();
  $('recovery-code').value = '';
  if (secureOffer === undefined) { offerOtherDevices(); return; }
  $('secure-choice').hidden = false;
  $('secure-form').hidden = true;
  $('secure-dialog').showModal();
});
$('secure-later').addEventListener('click', () => $('secure-dialog').close());
$('secure-skip').addEventListener('click', () => $('secure-dialog').close());
$('secure-dialog').addEventListener('close', () => {
  secureOffer = undefined;
  $('secure-secret').value = $('secure-code').value = $('secure-message').textContent = '';
  $('secure-qr').replaceChildren();
  offerOtherDevices();
});
$('secure-start').addEventListener('click', async () => {
  $('secure-start').disabled = true;
  try {
    const { secret, qr } = await setupTotp(client);
    $('secure-qr').replaceChildren(qrCode(qr));
    $('secure-secret').value = secret;
    $('secure-choice').hidden = true;
    $('secure-form').hidden = false;
    $('secure-code').focus();
  } catch (error) { message(accountError(error)); $('secure-dialog').close(); }
  finally { $('secure-start').disabled = false; }
});
$('secure-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  $('secure-message').textContent = 'Checking the code...';
  try {
    await enableTotp(client, { password: secureOffer, code: $('secure-code').value.trim() });
    $('secure-dialog').close();
    message('Authenticator app turned on. A new device now asks for a code from the app.');
  } catch (error) { $('secure-message').textContent = accountError(error); }
  finally { submit.disabled = false; }
});
// Ask JotDrop: AI with the user's own key (Hand-off/ontwerp-ai-eigen-sleutel.md, phase 2). The page talks straight
// to the AI service the user chose; the CSP allows only those addresses, never our server in between. Settings and
// key are sealed in this browser with the account's own workspace key (not a group's), never synced and never
// written to a log, a message or the page. New notes are made at once; a change to a note waits for the user.
let aiConfig = aiSettings();
let aiScope = { pinned: [] };
let aiExcluded = new Set();
// Version 2: the files of the note in this conversation, and the ones the user pointed at. Only those go.
let aiFilesOn = new Set();
let aiReceipt;
let aiRun;
let aiConfirming;
let aiLast;
let aiOpen;
let aiOpened;
let dictation;
for (const [id, spec] of Object.entries(WEB_PROVIDERS)) $('ai-provider').append(new Option(spec.name, id));

const aiStoreKey = () => `ai:${ownClient.credentials.vaultId}`;
const ownAad = (id) => `jotdrop:object:v1:${ownClient.credentials.vaultId}:${id}`;
async function loadAiSettings() {
  try {
    const prepared = await store('get', aiStoreKey());
    const file = prepared && await decryptEnvelope(ownClient.credentials.vaultKey, JSON.parse(prepared.envelope), ownAad(prepared.id));
    aiConfig = aiSettings(file ? JSON.parse(decoder.decode(base64ToBytes(file.content))) : undefined);
  } catch { aiConfig = aiSettings(); }
  renderAiSettings();
}
async function saveAiSettings(next) {
  const { vaultKey } = ownClient.credentials;
  const id = await objectId(vaultKey, AI_STORE_PATH);
  const envelope = JSON.stringify(await encryptEnvelope(vaultKey, { path: AI_STORE_PATH, content: bytesToBase64(encoder.encode(JSON.stringify(next))), modifiedAt: new Date().toISOString() }, ownAad(id)));
  await store('put', aiStoreKey(), { id, envelope });
  aiConfig = next;
}

// The service's own words come along, with every key in them hidden by the shared core.
// Ollama from a web page needs two things the page cannot do itself (measured 9 Nov 2026, Chrome 156 and Edge 157):
// the browser's permission to reach this computer, and OLLAMA_ORIGINS with this page's address.
const ollamaHelp = () => `Is Ollama running, started with OLLAMA_ORIGINS=${location.origin}? Your browser also has to allow this site to use apps and services on this device: look for the question next to the address bar, or in the site settings.`;
// A file that cannot go is mostly JotDrop's own check, in JotDrop's words; then "The service said" would be wrong.
const aiErrorText = (error, provider = aiConfig.provider) => (error instanceof AiError || (error?.code && typeof error?.message === 'string' && 'detail' in error)
  ? ['too_large', 'unsupported_input'].includes(error.code) ? `${error.message}${error.detail ? ` ${error.detail}` : ''}`
    : `${error.message}${error.detail ? ` The service said: ${error.detail}` : ''}${provider === 'ollama' && error.code === 'network' ? ` ${ollamaHelp()}` : ''}` : errorText(error));

function aiProviderNote(provider) {
  return {
    ollama: `Your request and notes stay on this computer. Start Ollama with OLLAMA_ORIGINS=${location.origin} so this page may talk to it, and choose a model that can use tools. When your browser asks whether this site may use apps and services on this device, allow it.`,
    anthropic: 'Make an API key in your Anthropic account (Claude Console). The default model is Claude Haiku 5.5.',
    openai: 'Make an API key in your OpenAI account (platform.openai.com).',
    gemini: 'Make an API key in Google AI Studio. On the free tier, Google may use what you send to improve its products; on the paid tier it does not.',
    openrouter: 'One key for many models. OpenRouter passes your request on to the company behind the model you choose. Load the models and pick one that can use tools.',
  }[provider] ?? '';
}
function showAiProvider() {
  const provider = $('ai-provider').value, spec = WEB_PROVIDERS[provider];
  $('ai-key-row').hidden = !spec?.needsKey;
  $('ai-key').placeholder = spec && provider === aiConfig.provider && aiConfig.key ? 'Saved. Type a new key to replace it.' : 'Paste your key here';
  $('ai-model').placeholder = spec?.defaultModel ? `${spec.defaultModel} (default)` : spec ? 'Load the models and choose one' : '';
  for (const id of ['ai-model', 'ai-test', 'ai-shared']) $(id).disabled = !spec;
  $('ai-provider-note').textContent = spec ? aiProviderNote(provider) : 'Ask JotDrop is off. Choose an AI service to turn it on.';
}
function renderAiSettings() {
  $('ai-provider').value = aiConfig.provider;
  $('ai-model').value = aiConfig.model;
  $('ai-shared').checked = aiConfig.includeShared;
  $('ai-key').value = '';
  $('ai-remove-choice').hidden = true;
  showAiProvider();
  renderAiSync();
}
// The service's models as a plain list in groups. A suggestion list (datalist) showed only the models matching what
// was already in the field, so after the default was filled in it showed one family only (Eric, 9 Nov 2026).
let aiModelsLoaded = { models: [], preferred: undefined };
function showAiModels(models, preferred) {
  aiModelsLoaded = { models, preferred };
  $('ai-model-filter').value = '';
  renderAiModelList();
  $('ai-model-pick').hidden = !models.length;
}
// The search words must all occur in the name or the id; the groups stay, with only the matching models in them.
function renderAiModelList() {
  const { models: all, preferred } = aiModelsLoaded;
  const words = $('ai-model-filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  const models = all.filter((model) => words.every((word) => `${model.name} ${model.id}`.toLowerCase().includes(word)));
  const label = (model) => model.name === model.id ? model.id : `${model.name} (${model.id})`;
  const groups = modelGroups($('ai-provider').value, models, preferred).map((group) => {
    const element = document.createElement('optgroup');
    element.label = group.label === 'Suggested' ? 'Suggested' : group.label === 'Cannot use tools' ? 'Cannot use tools: answers only, no changes' : group.label;
    element.append(...group.models.map((model) => new Option(label(model), model.id)));
    return element;
  });
  $('ai-model-list').replaceChildren(new Option(words.length ? `${models.length} of ${all.length} models match` : `Choose one of ${all.length} models`, ''), ...groups);
  $('ai-model-list').value = models.some((model) => model.id === $('ai-model').value) ? $('ai-model').value : '';
}
$('ai-model-filter').addEventListener('input', renderAiModelList);
function aiSay(text, problem = false) {
  $('ai-message').textContent = problem && text ? `Problem: ${text}` : text;
  $('ai-message').classList.toggle('message', problem);
  $('ai-message').classList.toggle('ai-said', !problem);
}
$('ai-model-list').addEventListener('change', () => { if ($('ai-model-list').value) $('ai-model').value = $('ai-model-list').value; });
$('ai-model').addEventListener('input', () => { $('ai-model-list').value = [...$('ai-model-list').options].some((option) => option.value === $('ai-model').value) ? $('ai-model').value : ''; });
$('ai-provider').addEventListener('change', () => {
  showAiModels([]);
  if ($('ai-provider').value !== aiConfig.provider) $('ai-model').value = '';
  showAiProvider();
});
// What the form says now; an empty key field keeps the saved key of the same service.
function aiFormSettings() {
  const provider = $('ai-provider').value, typed = $('ai-key').value.trim();
  return aiSettings({ provider, key: typed || (provider === aiConfig.provider ? aiConfig.key : ''), model: $('ai-model').value, includeShared: $('ai-shared').checked, synced: aiConfig.synced });
}
$('ai-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  aiSay('');
  try {
    const next = aiFormSettings();
    if (next.provider && WEB_PROVIDERS[next.provider].needsKey && !next.key) throw new Error('Paste your API key first.');
    // A browser that follows the shared key passes its new settings on, or lets go when there is nothing to share.
    const followed = aiConfig.synced;
    await saveAiSettings(next);
    renderAiSettings();
    const saved = next.provider ? 'Saved. Ask JotDrop is on in this browser.' : 'Saved. Ask JotDrop is off.';
    aiSay(followed ? `${saved} ${await shareSavedKey()}` : saved);
  } catch (error) { aiSay(aiErrorText(error), true); }
});
// Asking for the model list checks key and connection; no note goes along.
$('ai-test').addEventListener('click', async () => {
  aiSay('Asking the AI service for its models...');
  $('ai-test').disabled = true;
  try {
    const config = aiFormSettings();
    const models = await createProvider({ ...config, model: config.model || 'any' }).listModels({ signal: AbortSignal.timeout(20000) });
    const picked = !$('ai-model').value, preferred = pickDefaultModel(config.provider, models);
    if (picked) $('ai-model').value = preferred ?? '';
    showAiModels(models, preferred);
    const chosen = $('ai-model').value, found = models.find((model) => model.id === chosen);
    const about = !chosen ? 'Choose a model.' : !found ? `"${chosen}" is not in the list of this service.` : found.tools === false ? `"${chosen}" cannot use tools: it can answer, but not make or change notes.` : picked && config.provider === 'openrouter' ? `Model: ${chosen}, the cheapest one here that can use tools. Choose another one from the list if you like.` : `Model: ${chosen}.`;
    aiSay(`Connected: ${models.length} ${models.length === 1 ? 'model' : 'models'}. ${about} Select Save to keep this.`);
  } catch (error) { aiSay(aiErrorText(error, $('ai-provider').value), true); }
  finally { $('ai-test').disabled = !WEB_PROVIDERS[$('ai-provider').value]; }
});
async function removeAiHere(said) {
  await store('delete', aiStoreKey());
  aiConfig = aiSettings();
  renderAiSettings();
  showAiModels([]);
  aiSay(said);
}
$('ai-remove').addEventListener('click', async () => {
  // A key the other devices use too: the user says where it goes.
  if (aiConfig.synced) { $('ai-remove-choice').hidden = false; $('ai-remove-all').focus(); return; }
  try { await removeAiHere('Ask JotDrop is off, and the key is removed from this browser.'); } catch (error) { aiSay(aiErrorText(error), true); }
});

// "Use this key on all my devices" (JotDrop Plus; Hand-off/ontwerp-ask-jotdrop-v2.md 4.8). The key goes to the
// server sealed with the account's own workspace key, in a place of its own (never a file of the workspace), and
// the server cannot open it. Another device shows "Use it here?" and keeps its own copy after one tap. What the
// server has is looked at when these settings or Ask JotDrop open, and once a day by a browser that follows a
// shared key. The key itself is never shown, logged or put in a message.
let aiRemote;
const DAY_MS = 24 * 60 * 60 * 1000;
const aiCheckedKey = () => `ai-key-checked:${ownClient.credentials.vaultId}`;
const aiLocal = () => ({ hasKey: Boolean(aiConfig.provider), synced: aiConfig.synced });
const aiKeyAction = () => (aiRemote ? decideKeySync(aiLocal(), aiRemote) : 'none');
// What the server has right after this browser saved its own key there: the screen then offers and names the key that
// is really there, not the one it saw before (found in Android's two-device test, 13 Nov 2026).
const ownRemote = () => ({ status: 'found', updatedAt: aiConfig.synced, config: sharedKey(aiConfig) });
const webCanUse = (config) => Object.hasOwn(WEB_PROVIDERS, config?.provider);
const keyPlusText = 'Using one key on all your devices is part of JotDrop Plus.';
// A newer shared key for another service than the one here: it changes where questions and notes go, so it is asked.
const aiKeySwitched = () => aiKeyAction() === 'update' && !sameService(aiRemote.config, aiConfig);
// A key that is ready for this browser, in words; '' when there is none.
function aiOfferText() {
  const switched = aiKeySwitched();
  if (!switched && aiKeyAction() !== 'offer') return '';
  const label = keyLabel(aiRemote.config), usable = webCanUse(aiRemote.config);
  if (switched) return usable ? `Your other devices now use a key for ${label}. Use it here too? Until then this browser keeps the key it has.` : `Your other devices now use a key for ${label}, which the web app cannot use. This browser keeps the key it has.`;
  return usable ? `A key from another device is ready: ${label}. Use it here?` : `A key from another device is ready, for ${label}. The web app cannot use an own address, so that key stays on your other devices.`;
}
function renderAiSync() {
  const action = aiKeyAction(), spec = WEB_PROVIDERS[aiConfig.provider];
  $('ai-sync').checked = Boolean(aiConfig.synced);
  // Only a saved key of an AI service can go to other devices; a local model has none.
  $('ai-sync').disabled = !ownClient || (!aiConfig.synced && !(spec?.needsKey && aiConfig.key));
  $('ai-sync-status').textContent = aiConfig.synced
    ? action === 'waiting' || (currentPlan && currentPlan.name !== 'plus') ? 'This waits for JotDrop Plus. This browser keeps its key, and nothing is removed.' : 'On: your other devices can use this key.'
    : action === 'available' ? `Your other devices share a key for ${keyLabel(aiRemote.config)}. Switch this on to use that key here too.` : '';
  const offer = aiOfferText();
  $('ai-offer').hidden = !offer;
  $('ai-offer-text').textContent = offer;
  $('ai-offer-use').hidden = !offer || !webCanUse(aiRemote.config);
}
// Ask JotDrop, when it is open and off: the same offer there.
function renderAiOff() {
  if (!$('ai-dialog').open || $('ai-off').hidden || aiConfig.provider) return;
  const offer = aiOfferText();
  $('ai-off-text').textContent = offer ? `Ask JotDrop is off in this browser. ${offer}` : aiOffReason();
  $('ai-off-use').hidden = !offer || !webCanUse(aiRemote.config);
  // One main button: with a key ready that is "Use it here".
  $('ai-setup').classList.toggle('primary', $('ai-off-use').hidden);
  if (!$('ai-off-use').hidden) $('ai-off-use').focus();
}
/** Looks at what the server has and follows it: a newer shared key replaces the copy, a removed one takes it away. */
async function checkSharedKey() {
  if (!ownClient || aiRun) return;
  const own = ownClient, opened = generation;
  // On the free plan the server answers "Plus" without saying more; nothing to ask.
  const remote = currentPlan && currentPlan.name !== 'plus' ? { status: 'plus' } : await readSharedKey(own);
  if (opened !== generation || own !== ownClient) return;
  aiRemote = remote;
  if (remote.status !== 'unavailable') await store('put', aiCheckedKey(), Date.now()).catch(() => {});
  const action = aiKeyAction();
  try {
    if (action === 'update' && !aiKeySwitched()) {
      // The same service with a new key: taken without a question. Another service waits for "Use it here".
      await saveAiSettings(aiSettings({ ...remote.config, includeShared: aiConfig.includeShared, synced: remote.updatedAt }));
      renderAiSettings();
      aiSay('The key was replaced on another device. This browser now uses the new one.');
    } else if (action === 'remove') {
      const said = 'The key was removed on another device, so Ask JotDrop is off in this browser. Add a key to turn it on again.';
      await removeAiHere(said);
      message(said);
    } else renderAiSync();
  } catch (error) { aiSay(aiErrorText(error), true); }
  renderAiOff();
}
// Once a day, after an ordinary sync, and only by a browser that follows a shared key.
async function checkSharedKeyDaily() {
  if (!ownClient || !aiConfig.synced) return;
  const last = await store('get', aiCheckedKey()).catch(() => 0);
  if (!(Date.now() - last < DAY_MS)) await checkSharedKey();
}
/** One tap on another device: this browser keeps its own sealed copy of the shared key and follows it from now on. */
async function useSharedKey() {
  const own = ownClient, opened = generation;
  // A fresh look, so it is the key of this moment.
  const remote = await readSharedKey(own);
  if (opened !== generation || own !== ownClient) return false;
  aiRemote = remote;
  if (remote.status !== 'found' || !remote.config || !webCanUse(remote.config)) {
    renderAiSync();
    aiSay(remote.status === 'plus' ? keyPlusText : remote.status === 'unavailable' ? 'Could not reach JotDrop for the key. Try again in a moment.' : 'That key is no longer there.', true);
    return false;
  }
  await saveAiSettings(aiSettings({ ...remote.config, includeShared: aiConfig.includeShared, synced: remote.updatedAt }));
  renderAiSettings();
  showAiModels([]);
  aiSay(`Ask JotDrop is on in this browser, with the key for ${keyLabel(remote.config)}.`);
  return true;
}
/** After Save in a browser that follows the shared key: the other devices get the new settings. Returns what to say. */
async function shareSavedKey() {
  try { sharedKey(aiConfig); } catch (error) {
    // A local model or "Off" has nothing to share: this browser lets go, the other devices keep their key.
    await saveAiSettings({ ...aiConfig, synced: 0 });
    renderAiSync();
    return aiConfig.provider ? `${error.message} This browser no longer follows the key of your other devices; they keep it.` : 'This browser no longer follows the key of your other devices; they keep it.';
  }
  try {
    await saveAiSettings({ ...aiConfig, synced: await saveSharedKey(ownClient, aiConfig) });
    aiRemote = ownRemote();
    renderAiSync();
    return 'Your other devices get the same key.';
  } catch (error) {
    // The server did not take the new key: it still has the earlier one, or says Plus.
    if (error.code === 'plus-required') aiRemote = { status: 'plus' };
    if (error.code === 'plus-required') offerPlus('JotDrop Plus puts your AI key on all your devices.');
    return `Your other devices keep the earlier key: ${error.code === 'plus-required' ? keyPlusText : errorMessage(error)}`;
  }
}
$('ai-sync').addEventListener('change', async () => {
  const on = $('ai-sync').checked;
  $('ai-sync').disabled = true;
  aiSay('');
  try {
    if (on) {
      const remote = await readSharedKey(ownClient);
      aiRemote = remote;
      if (remote.status === 'plus') throw Object.assign(new Error(keyPlusText), { code: 'plus-required' });
      if (remote.status === 'unavailable') throw new Error('Could not reach JotDrop for this. Try again in a moment.');
      // A blob this version cannot open may come from a newer app: never write over it.
      if (remote.status === 'found' && !remote.config) throw new Error('Your other devices share a key that this page cannot open. Reload the page, or update JotDrop on your other devices, and try again.');
      if (remote.status === 'found' && (remote.config.provider !== aiConfig.provider || remote.config.key !== aiConfig.key)) {
        // The other devices already share another key: take theirs, never replace it without a word.
        if (!webCanUse(remote.config)) throw new Error(`Your other devices share a key for ${keyLabel(remote.config)}, which the web app cannot use. This browser keeps its own key.`);
        if (confirm(`Your other devices already share a key for ${keyLabel(remote.config)}.\n\nOK: use that key in this browser too. It replaces the key that is here now.\nCancel: this browser keeps its own key and nothing changes.`)) await useSharedKey();
        return;
      }
      await saveAiSettings({ ...aiConfig, synced: await saveSharedKey(ownClient, aiConfig) });
      aiRemote = ownRemote();
      aiSay('On. Open Ask JotDrop on your other devices and select "Use it here".');
    } else {
      if (!confirm('Stop using this key on all your devices?\n\nJotDrop removes its sealed copy. Your other devices that got the key this way lose it, and Ask JotDrop turns off there. This browser keeps the key.')) return;
      await removeSharedKey(ownClient);
      await saveAiSettings({ ...aiConfig, synced: 0 });
      aiRemote = { status: 'none' };
      aiSay('Off. The sealed copy is removed. This browser keeps its key.');
    }
  } catch (error) {
    if (error.code === 'plus-required') { offerPlus('JotDrop Plus puts your AI key on all your devices.'); aiSay(keyPlusText, true); }
    else aiSay(aiErrorText(error), true);
  } finally { renderAiSync(); }
});
$('ai-offer-use').addEventListener('click', async () => { try { await useSharedKey(); } catch (error) { aiSay(aiErrorText(error), true); } });
$('ai-off-use').addEventListener('click', async () => {
  $('ai-off-use').disabled = true;
  try {
    // Ask JotDrop opens again as it was asked, now with the key.
    if (await useSharedKey()) openAi(aiOpened);
    else renderAiOff();
  } catch (error) { $('ai-off-text').textContent = aiErrorText(error); }
  finally { $('ai-off-use').disabled = false; }
});
$('ai-remove-cancel').addEventListener('click', () => { $('ai-remove-choice').hidden = true; $('ai-remove').focus(); });
$('ai-remove-here').addEventListener('click', async () => {
  try { await removeAiHere('Ask JotDrop is off, and the key is removed from this browser. Your other devices keep it.'); } catch (error) { aiSay(aiErrorText(error), true); }
});
$('ai-remove-all').addEventListener('click', async () => {
  try {
    // First the sealed copy on the server: if that fails, nothing is removed and the user can try again.
    await removeSharedKey(ownClient);
    aiRemote = { status: 'none' };
    await removeAiHere('Ask JotDrop is off. The key is removed from this browser and from JotDrop. Your other devices drop it the next time they look, within a day.');
  } catch (error) { aiSay(aiErrorText(error), true); }
});

// The notes on screen in the form the assistant reads. In a group every note is shared; at home, a note with a live list link is.
function aiNotesNow() {
  const entries = [...files.values()].filter((entry) => isMarkdown(entry.file.path)).map((entry) => ({ id: entry.id, path: entry.file.path, text: noteText(entry.file), modifiedAt: entry.file.modifiedAt, deleted: entry.deleted }));
  return aiNotes(entries, { sharedPaths: activeSpace ? [] : liveLists.map((link) => link.path), inSpace: Boolean(activeSpace) });
}

// Version 2: the photos, PDFs and recordings a note links to, as { id, name, kind, mime, bytes, attachment }.
// Both link forms count: ![[name]] and [Voice memo](../attachments/…).
const FILE_KINDS = new Set(['transcribe', 'photo', 'receipt']);
const FILE_WORDS = { image: 'Photo', pdf: 'PDF', audio: 'Recording' };
const FILE_ICONS = { image: '🖼', pdf: '📄', audio: '🎙' };
function aiFilesOf(entry) {
  const available = [...files.values()].filter((item) => !item.deleted && !isMarkdown(item.file.path));
  return noteAttachments(entry, noteParts(noteText(entry.file), entry.file.path), available).flatMap((attachment) => {
    const found = aiFileKind(attachment.file.path);
    return found ? [{ id: attachment.id, name: attachment.file.path.split('/').pop(), ...found, bytes: contentBytes(attachment.file.content), attachment }] : [];
  });
}
function aiFileActions(entry, frozen) {
  const kinds = new Set(aiFilesOf(entry).map((file) => file.kind));
  return [
    ...(kinds.has('audio') ? [['Transcribe with AI', 'transcribe']] : []),
    ...(kinds.has('image') ? [['Read photo with AI', 'photo']] : []),
    ...(!frozen && (kinds.has('image') || kinds.has('pdf')) ? [['Receipt to Paper drawer…', 'receipt']] : []),
  ];
}
const FILE_ACTION_KINDS = { transcribe: ['audio'], photo: ['image'], receipt: ['image', 'pdf'] };
// Why a file cannot go with this service, in words, or ''. The limits before reading; a photo is made small first.
function aiFileProblem(file) {
  const use = aiScope.kind === 'transcribe' ? 'transcribe' : 'ask';
  const caps = capabilities(aiConfig.provider, { id: aiConfig.model || WEB_PROVIDERS[aiConfig.provider]?.defaultModel });
  if (caps[file.kind === 'audio' && use === 'transcribe' ? 'transcribe' : file.kind] === false) return explain(aiConfig.provider, file.kind, use);
  if (file.kind !== 'image' && file.bytes > LIMITS[file.kind]) return `Larger than ${Math.round(LIMITS[file.kind] / 1048576)} MiB, too large to send.`;
  return '';
}

// A photo goes as a JPEG of at most 2048 pixels on its long side: small, one type, and the same on every service.
async function photoData(bytes, mime) {
  let bitmap;
  try { bitmap = await createImageBitmap(new Blob([bytes], { type: mime })); } catch { throw new Error('This browser cannot read this photo.'); }
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  // JPEG has no transparency: a see-through PNG gets a white background, not a black one.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= LIMITS.image) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error('This photo stays too large, even made smaller.');
}
// A file as a part for the shared core: read from the encrypted copy on this device, never from our server.
async function aiPart(file) {
  if (file.kind !== 'image') return { kind: file.kind, mime: file.mime, name: file.name, data: plainBase64(file.attachment.file.content) };
  const photo = await photoData(base64ToBytes(file.attachment.file.content), file.mime);
  return { kind: 'image', mime: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '.jpg'), data: plainBase64(bytesToBase64(photo)) };
}

// Fixed requests with their own notes: "This week" (the digest) and "Merge with AI" (two notes). Their request cannot be edited.
const FIXED_KINDS = new Set(['digest', 'merge']);
const AI_GOES_NOTE = $('ai-goes-note').textContent;
const aiZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// What "This week" would send now: the notes the digest picks on this device, minus the ones the user cleared.
const aiDigest = () => weekDigest(aiNotesNow().filter((note) => !aiExcluded.has(note.id)), { now: new Date(), timeZone: aiZone(), includeShared: aiConfig.includeShared });
const aiCandidates = () => (aiScope.editor ? [aiScope.editor] : aiScope.only ?? aiNotesNow());
const aiPick = (notes, request) => selectNotes(notes, request, { includeShared: aiConfig.includeShared, pinned: aiScope.pinned });
function aiOffReason() {
  if (moment) return 'Go back to now first: Ask JotDrop works on your notes as they are.';
  if (!aiConfig.provider) return 'Ask JotDrop is off. Choose an AI service, and add your own key, in Devices & recovery.';
  if (activeSpace && !aiConfig.includeShared && !aiScope.editor) return 'This is a shared group. Ask JotDrop keeps shared notes out, unless you switch on "Also use notes from shared groups" in its settings.';
  if (FILE_KINDS.has(aiScope.kind) && aiScope.shared && !aiConfig.includeShared) return 'This note has a live list link. Ask JotDrop keeps shared notes and their files out, unless you switch on "Also use notes from shared groups and notes with a live list link" in its settings.';
  return '';
}
// OpenAI writes out a recording with its own model, which the line names.
const aiModelNow = () => (aiScope.kind === 'transcribe' && aiConfig.provider === 'openai' ? TRANSCRIBE_MODEL : aiConfig.model || WEB_PROVIDERS[aiConfig.provider]?.defaultModel);
function renderAiVia() {
  const spec = WEB_PROVIDERS[aiConfig.provider];
  const model = aiModelNow() || 'no model chosen';
  const what = aiScope.files?.length ? 'Your request, notes and files' : 'Your request and notes';
  $('ai-via').textContent = !spec ? '' : aiConfig.provider === 'ollama' ? `Goes to Ollama on this computer, model ${model}. ${what} stay on this computer.` : `Goes straight to ${spec.name}, model ${model}. Nothing goes to JotDrop.`;
}
// The list is what really goes: the same choice the assistant makes, minus the notes the user cleared.
function renderGoes() {
  const digest = aiScope.kind === 'digest';
  const picked = digest ? aiDigest().notes : aiPick(aiCandidates().filter((note) => !aiExcluded.has(note.id)), $('ai-request').value).notes;
  // A note that moved up after another was cleared stays in the list once shown, so it can be cleared and ticked again.
  if (digest) for (const note of picked) if (!aiScope.digestAll.some((shown) => shown.id === note.id)) aiScope.digestAll.push(note);
  const notes = digest ? aiScope.digestAll : aiCandidates();
  $('ai-goes-note').textContent = digest ? 'JotDrop picked these notes on this device: changed in the last 7 days, a reminder in the next 7 days, or an expiry date within 30 days. Only the title, the first line, the open tasks, the time of the last change, the reminder and the expiry date of each go along, not the whole note. Clear a box to keep a note out.' : AI_GOES_NOTE;
  const kept = notes.filter((note) => aiExcluded.has(note.id));
  const row = (note, on) => {
    const item = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'check-label';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = on;
    box.addEventListener('change', () => { if (box.checked) aiExcluded.delete(note.id); else aiExcluded.add(note.id); renderGoes(); });
    label.append(box, `${note.title || 'Untitled'}${on && note.truncated ? ' (shortened)' : ''}${on ? '' : ' (kept out)'}`);
    item.append(label);
    return item;
  };
  // A file row: a mark, the name, the kind in words and the size; one that cannot go says why and cannot be ticked.
  // A file action sends one file, so there the rows are a choice of one.
  const one = FILE_KINDS.has(aiScope.kind);
  const fileRow = (file) => {
    const item = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'check-label';
    const box = document.createElement('input');
    box.type = one ? 'radio' : 'checkbox';
    box.name = 'ai-file';
    const problem = aiFileProblem(file);
    box.disabled = Boolean(problem);
    box.checked = !problem && aiFilesOn.has(file.id);
    box.addEventListener('change', () => {
      if (one) aiFilesOn = new Set([file.id]);
      else if (box.checked) aiFilesOn.add(file.id);
      else aiFilesOn.delete(file.id);
      renderGoes();
    });
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = FILE_ICONS[file.kind];
    label.append(box, icon, ` ${file.name} · ${FILE_WORDS[file.kind]} · ${sizeText(file.bytes)}${problem ? ` (cannot go: ${problem})` : box.checked ? '' : ' (stays home)'}`);
    item.append(label);
    return item;
  };
  const shownFiles = aiScope.files ?? [];
  const sending = shownFiles.filter((file) => aiFilesOn.has(file.id) && !aiFileProblem(file));
  $('ai-goes-list').replaceChildren(...picked.map((note) => row(note, true)), ...kept.map((note) => row(note, false)), ...shownFiles.map(fileRow));
  $('ai-goes-files').hidden = !sending.length;
  const noteWords = picked.length ? `${picked.length} ${picked.length === 1 ? 'note' : 'notes'}` : '';
  const fileWords = sending.length ? `${sending.length} ${sending.length === 1 ? 'file' : 'files'}` : '';
  $('ai-goes-summary').textContent = noteWords || fileWords ? `What goes along: ${[noteWords, fileWords].filter(Boolean).join(' and ')}` : one ? 'What goes along: no file yet' : 'What goes along: your question, no notes yet';
}
let goesTimer;
$('ai-request').addEventListener('input', () => { clearTimeout(goesTimer); goesTimer = setTimeout(renderGoes, 200); });
$('ai-request').addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); $('ai-ask').requestSubmit(); } });

function resetAiResult() {
  aiLast = undefined;
  aiOpen = undefined;
  $('ai-result').hidden = true;
  $('ai-report-box').hidden = true;
  $('ai-confirm').hidden = true;
  $('ai-receipt').hidden = true;
  aiReceipt = undefined;
  $('ai-status').textContent = '';
  for (const id of ['ai-answer', 'ai-sources', 'ai-actions']) $(id).replaceChildren();
  for (const id of ['ai-also', 'ai-usage', 'ai-badge']) $(id).textContent = '';
}

/**
 * Open Ask JotDrop: for all notes, about one card (entry), to summarize a card, or for the draft in the editor.
 * Version 2, with an entry: kind 'transcribe', 'photo' or 'receipt' sends one of the card's files and no notes;
 * asking about a card lists its files unticked.
 */
function openAi({ entry, editor, request = '', send = false, summarize = false, kind = 'ask', merge } = {}) {
  if (!client || aiRun) return;
  aiOpened = { entry, editor, request, send, summarize, kind, merge };
  if (merge) kind = 'merge';
  aiScope = { pinned: entry ? [entry.id] : editor ? [editor.id] : merge ? [merge.older.id, merge.newer.id] : [], target: entry, editor, kind: summarize ? 'summarize' : kind, merge };
  if (kind === 'digest') {
    aiScope.only = [];
    aiScope.digestAll = weekDigest(aiNotesNow(), { now: new Date(), timeZone: aiZone(), includeShared: aiConfig.includeShared }).notes;
    request = 'Overview of my week';
  }
  if (merge) {
    aiScope.only = aiNotesNow().filter((note) => aiScope.pinned.includes(note.id));
    request = mergeRequest(merge);
  }
  if (summarize && entry) {
    aiScope.only = aiNotesNow().filter((note) => note.id === entry.id);
    request = editorRequest('summarize', aiScope.only[0]?.title);
    send = true;
  }
  aiFilesOn = new Set();
  if (entry && !summarize) {
    aiScope.shared = Boolean(aiNotesNow().find((note) => note.id === entry.id)?.shared);
    const own = aiScope.shared && !aiConfig.includeShared ? [] : aiFilesOf(entry);
    if (FILE_KINDS.has(kind)) {
      aiScope.only = [];
      aiScope.files = own.filter((file) => FILE_ACTION_KINDS[kind].includes(file.kind));
      const first = aiScope.files.find((file) => !aiFileProblem(file));
      if (first) aiFilesOn.add(first.id);
      request = kind === 'receipt' ? receiptRequest(navigator.language).text : fileRequest(kind);
    } else aiScope.files = own;
  }
  aiExcluded = new Set();
  resetAiResult();
  $('ai-request').value = request;
  $('ai-request').readOnly = Boolean(editor) || summarize || FILE_KINDS.has(kind) || FIXED_KINDS.has(kind);
  const off = aiOffReason();
  $('ai-off').hidden = !off;
  $('ai-ask').hidden = Boolean(off);
  $('ai-off-text').textContent = off;
  $('ai-setup').hidden = !off || Boolean(moment) || Boolean(aiConfig.provider && activeSpace);
  $('ai-off-use').hidden = true;
  $('ai-setup').classList.add('primary');
  $('ai-goes').hidden = Boolean(editor);
  // A file action shows the file at once: the user sends it, or chooses another one first. Its request is fixed.
  $('ai-goes').open = FILE_KINDS.has(kind) || FIXED_KINDS.has(kind);
  $('ai-dictate').hidden = !Recognition || FILE_KINDS.has(kind) || FIXED_KINDS.has(kind);
  $('ai-week').hidden = Boolean(entry || editor || merge) || kind === 'digest';
  if (!$('ai-dialog').open) $('ai-dialog').showModal();
  renderAiVia();
  renderGoes();
  if (off) ($('ai-setup').hidden ? $('ai-close') : $('ai-setup')).focus();
  else if (send) void sendAi();
  // No key in this browser: maybe another device shares one.
  if (off && !aiConfig.provider && !activeSpace && !moment) { renderAiOff(); void checkSharedKey(); }
  else $('ai-request').focus();
}
$('ask-jotdrop').addEventListener('click', () => openAi());
$('ai-week').addEventListener('click', () => openAi({ kind: 'digest' }));
$('ai-setup').addEventListener('click', () => {
  $('ai-dialog').close();
  if ($('editor').open) closeEditor();
  document.querySelector('[data-view="devices"]').click();
  setTimeout(() => { $('ai-section').scrollIntoView({ block: 'start' }); $('ai-provider').focus(); }, 100);
});

function aiConfirm(change) {
  const shown = describeChange(change);
  $('ai-confirm-title').textContent = shown.heading;
  const body = [];
  if (shown.lines) {
    body.push(paragraph('+ is added, - is removed.'));
    for (const line of foldUnchanged(shown.lines)) {
      const row = document.createElement('div');
      row.className = `diff-line ${line.type}`;
      row.textContent = line.type === 'gap' ? `${line.count} unchanged ${line.count === 1 ? 'line' : 'lines'}` : `${line.sign} ${line.text}`;
      body.push(row);
    }
  } else {
    const list = document.createElement('dl');
    list.className = 'ai-facts';
    for (const [name, value] of shown.facts) {
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = name;
      detail.textContent = value;
      list.append(term, detail);
    }
    body.push(list);
  }
  $('ai-confirm-body').replaceChildren(...body);
  $('ai-confirm').hidden = false;
  $('ai-status').textContent = 'Waiting for you: the AI asks to change a note.';
  $('ai-apply').focus();
  return new Promise((resolve) => {
    aiConfirming = (yes) => {
      aiConfirming = undefined;
      $('ai-confirm').hidden = true;
      $('ai-status').textContent = yes ? 'Changing the note, then asking on...' : 'Not changed. Asking on...';
      resolve(yes);
    };
  });
}
$('ai-apply').addEventListener('click', () => aiConfirming?.(true));
$('ai-decline').addEventListener('click', () => aiConfirming?.(false));

// The tools that change notes, through the same queue as the editor: encrypted on this device, then synced.
// `before` holds each note's text as the AI saw it; a note changed meanwhile elsewhere is left alone.
function aiExecutor(before) {
  const current = (id) => {
    const entry = files.get(id);
    if (!entry || entry.deleted) throw new Error('This note is gone.');
    if (before.has(id) && before.get(id) !== noteText(entry.file)) throw new Error('This note changed while Ask JotDrop worked, so it was left as it is.');
    return entry;
  };
  const save = async (id, make) => {
    const entry = current(id);
    const text = make(noteText(entry.file));
    await queueFile(entry.file.path, encoder.encode(text), entry.revision);
    before.set(id, text);
    return 'Done.';
  };
  return {
    async create_note(input) {
      const text = newNoteText(input);
      const name = noteFilename(text);
      let path = `notes/${name}`;
      for (let copy = 2; [...files.values()].some((entry) => entry.file.path === path); copy++) path = `notes/${name.slice(0, -3)} ${copy}.md`;
      freshNotes.set(path, Date.now());
      await queueFile(path, encoder.encode(text), undefined);
      const id = await objectId(client.credentials.vaultKey, path);
      before.set(id, text);
      return { id, title: input.title };
    },
    append_to_note: (input) => save(input.id, (text) => appendedText(text, input)),
    replace_note_text: (input) => save(input.id, (text) => replacedText(text, input.text)),
    set_labels: (input) => save(input.id, (text) => updateMetadata(text, labelChanges(input.labels))),
    set_reminder: (input) => save(input.id, (text) => updateMetadata(text, reminderChanges(input.at))),
    set_expiry: (input) => save(input.id, (text) => updateMetadata(text, expiryChanges(text, input.date, input.drawer))),
    async open_note(input) {
      aiOpen = current(input.id);
      return 'The note opens for the user after this answer.';
    },
  };
}

function aiToday() {
  const now = new Date();
  return `${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}
function setAiBusy(busy) {
  $('ai-send').disabled = busy;
  $('ai-stop').hidden = !busy;
  $('ai-request').readOnly = busy || Boolean(aiScope.editor) || aiScope.kind === 'summarize' || FILE_KINDS.has(aiScope.kind);
}

// Writing out a recording and reading a receipt are one request each, without tools, with the longer AI time of
// files. Their result takes the form of the assistant's report, so the answer, the report and the "sent" line work
// the same.
async function aiOnce(request, parts, run, signal) {
  const report = { request, sent: [], files: parts.map((part) => ({ name: part.name, kind: part.kind, bytes: decodedLength(part.data) })), actions: [], answer: '', sources: [], usage: { input: 0, output: 0 }, rounds: 1, stop: 'done' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('The AI service took too long.', 'TimeoutError')), FILE_TIMEOUT_MS);
  const passOn = () => controller.abort(signal.reason);
  signal.addEventListener('abort', passOn, { once: true });
  try {
    const answer = await run(createProvider({ provider: aiConfig.provider, key: aiConfig.key, model: aiConfig.model }), controller.signal);
    report.answer = answer.text ?? '';
    report.usage = { input: answer.usage?.input ?? 0, output: answer.usage?.output ?? 0, ...(answer.usage?.seconds ? { seconds: answer.usage.seconds } : {}) };
    if (answer.stop === 'refusal') report.stop = 'refusal';
  } catch (error) {
    const known = error instanceof AiError ? error : new AiError('bad_response', String(error?.message ?? ''));
    // JotDrop's own check stops a file before anything goes out.
    if (!known.status && ['unsupported_input', 'too_large', 'bad_request'].includes(known.code)) report.rounds = 0;
    report.stop = known.code === 'timeout' || known.code === 'cancelled' ? known.code : known.code === 'refusal' ? 'refusal' : ['no_key', 'no_model', 'no_provider'].includes(known.code) ? 'off' : 'error';
    if (report.stop !== 'refusal') report.error = { code: known.code, message: known.message, detail: known.detail };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', passOn);
  }
  return report;
}
async function sendAi() {
  const request = $('ai-request').value.trim();
  if (!request || aiRun || aiOffReason()) return;
  const spec = WEB_PROVIDERS[aiConfig.provider];
  const digest = aiScope.kind === 'digest' ? aiDigest() : undefined;
  if (digest && !digest.notes.length) { $('ai-status').textContent = 'Nothing to write about: no notes changed in the last 7 days, and no reminder or expiry date is coming up.'; return; }
  const notes = aiCandidates().filter((note) => !aiExcluded.has(note.id));
  const picks = digest ? digest.notes : aiPick(notes, request).notes;
  // A merge replaces the newer note's text: the AI must see all of both notes, or the merged text loses the rest.
  if (aiScope.kind === 'merge' && picks.length < 2) { $('ai-status').textContent = 'Both notes must go along to merge them. Tick both, or search for duplicates again.'; return; }
  if (aiScope.kind === 'merge' && picks.some((note) => note.truncated)) { $('ai-status').textContent = 'These notes are too long to merge with AI: the AI would not see all of their text. Compare them and merge them yourself.'; return; }
  // Rewrite and checklist end in "Replace text": the AI must see the whole draft, or the rest of the note is lost.
  if (aiScope.editor && aiScope.kind !== 'summarize' && picks.some((note) => note.truncated)) { $('ai-status').textContent = 'This note is too long for this AI button: the AI would see only its first part, so replacing the text would lose the rest. Split it into shorter notes first.'; return; }
  const first = new Set(picks.map((note) => note.id));
  const before = new Map(notes.filter((note) => files.has(note.id)).map((note) => [note.id, noteText(files.get(note.id).file)]));
  const chosen = (aiScope.files ?? []).filter((file) => aiFilesOn.has(file.id) && !aiFileProblem(file));
  if (FILE_KINDS.has(aiScope.kind) && !chosen.length) { $('ai-status').textContent = 'Choose a file first.'; return; }
  const target = aiScope.target && files.get(aiScope.target.id);
  if (target) before.set(target.id, noteText(target.file));
  const controller = new AbortController();
  aiRun = { controller };
  resetAiResult();
  setAiBusy(true);
  try {
    let parts = [];
    if (chosen.length) {
      $('ai-status').textContent = chosen.some((file) => file.kind === 'image') ? 'Making the photo smaller on this device...' : 'Getting the file ready...';
      parts = await Promise.all(chosen.map(aiPart));
    }
    $('ai-status').textContent = `Asking ${spec.name}...`;
    let report;
    if (aiScope.kind === 'transcribe') {
      report = await aiOnce(request, parts, (ai, signal) => ai.transcribe({ audio: parts[0], language: navigator.language, signal }), controller.signal);
    } else if (aiScope.kind === 'receipt') {
      const { system, text } = receiptRequest(navigator.language);
      report = await aiOnce(request, parts, (ai, signal) => ai.complete({ system, messages: [{ role: 'user', text, parts }], tools: [], signal }), controller.signal);
    } else if (digest) {
      // The overview has no tools: what the notes say can never make or change a note.
      const { system, text } = digestRequest({ language: navigator.language, date: aiToday(), timeZone: aiZone(), text: digest.text });
      report = await aiOnce(request, parts, (ai, signal) => ai.complete({ system, messages: [{ role: 'user', text }], tools: [], signal }), controller.signal);
      report.sent = digest.notes.map(({ id, title }) => ({ id, title }));
      const said = report.answer.toLowerCase();
      report.sources = report.sent.filter((note) => note.title.length >= 3 && said.includes(note.title.toLowerCase()));
    } else if (aiScope.kind === 'photo') {
      // A fixed action has no tools: text on a photo can never make or change a note.
      report = await aiOnce(request, parts, (ai, signal) => ai.complete({ system: PHOTO_SYSTEM, messages: [{ role: 'user', text: request, parts }], tools: [], signal }), controller.signal);
    } else {
      report = await runAssistant({
        request, notes, labels: allLabels(), pinned: aiScope.pinned, includeShared: aiConfig.includeShared,
        settings: { language: navigator.language || 'English', date: aiToday(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        config: { provider: aiConfig.provider, key: aiConfig.key, model: aiConfig.model },
        executor: aiScope.editor ? {} : aiExecutor(before),
        confirm: aiScope.editor ? async () => false : aiConfirm,
        signal: controller.signal, parts,
      });
    }
    showAiReport(report, request, first);
    if (aiScope.kind === 'receipt' && report.stop === 'done') showReceipt(parseReceipt(report.answer), before.get(target?.id));
  } catch (error) {
    $('ai-status').textContent = aiErrorText(error);
  } finally {
    aiRun = undefined;
    aiConfirming?.(false);
    setAiBusy(false);
  }
  if (aiOpen && $('ai-dialog').open && !aiScope.editor) {
    const entry = aiOpen;
    aiOpen = undefined;
    $('ai-dialog').close();
    openEditor(entry);
  }
}
$('ai-ask').addEventListener('submit', (event) => { event.preventDefault(); void sendAi(); });
$('ai-stop').addEventListener('click', () => { aiConfirming?.(false); aiRun?.controller.abort(new DOMException('Stopped.', 'AbortError')); });

const AI_STOPS = {
  refusal: 'The AI service declined to answer this.',
  max_rounds: 'Ask JotDrop stopped after 6 rounds, so the AI cannot run up your bill. Try a shorter request.',
};
function aiActionLine(action) {
  const title = action.tool === 'create_note' ? action.input?.title : (files.get(action.input?.id) && noteParts(noteText(files.get(action.input.id).file), files.get(action.input.id).file.path).title) || 'a note';
  const words = {
    create_note: `Made the note "${title}"`, append_to_note: `Added to "${title}"`, replace_note_text: `Replaced the text of "${title}"`,
    set_labels: `Set the labels of "${title}"`, set_reminder: `Set a reminder on "${title}"`, set_expiry: `Set an expiry date on "${title}"`, open_note: `Opened "${title}"`,
  }[action.tool] ?? `Asked for "${action.tool}"`;
  if (action.status === 'done') return `Done: ${words}.`;
  if (action.status === 'declined') return `Not changed: you said no (${words.charAt(0).toLowerCase()}${words.slice(1)}).`;
  if (action.reason === 'unknown_tool') return `Refused: the AI asked for "${action.tool}", which Ask JotDrop cannot do. Deleting, archiving and sharing stay yours to do.`;
  if (action.reason === 'not_allowed') return 'Left alone: that note is shared, and shared notes are kept out.';
  return `Did not work: ${words.charAt(0).toLowerCase()}${words.slice(1)}.`;
}
// The answer as simple formatting (bold, italic, code, headings, bullets), built with textContent only: no HTML is
// ever parsed and links stay as typed. "Save as a new note" and the report mail keep the raw text.
function aiSpans(parent, spans) {
  for (const span of spans) {
    let node = document.createTextNode(span.text);
    if (span.code) { const code = document.createElement('code'); code.append(node); node = code; }
    if (span.italic) { const em = document.createElement('em'); em.append(node); node = em; }
    if (span.bold) { const strong = document.createElement('strong'); strong.append(node); node = strong; }
    parent.append(node);
  }
}
function showAiAnswer(target, text) {
  const nodes = [];
  let list = null;
  let pre = null;
  for (const block of parseMarkdown(text)) {
    if (block.kind !== 'bullet') list = null;
    if (block.kind !== 'code') pre = null;
    if (block.kind === 'space') continue;
    if (block.kind === 'bullet') {
      if (!list) { list = document.createElement('ul'); list.className = 'ai-list'; nodes.push(list); }
      const item = document.createElement('li');
      item.style.marginLeft = `${block.level * 1.2}rem`;
      aiSpans(item, block.spans);
      list.append(item);
    } else if (block.kind === 'code') {
      if (!pre) { pre = document.createElement('pre'); pre.className = 'ai-code'; nodes.push(pre); } else pre.append('\n');
      pre.append(block.spans[0].text);
    } else {
      const line = document.createElement('p');
      if (block.kind === 'heading') line.className = `ai-h ai-h${block.level}`;
      aiSpans(line, block.spans);
      nodes.push(line);
    }
  }
  target.replaceChildren(...nodes);
}
function showAiReport(report, request, first) {
  const spec = WEB_PROVIDERS[aiConfig.provider];
  const model = aiModelNow();
  aiLast = { report, request, model, provider: spec.name };
  const problem = report.error ? aiErrorText(report.error) : AI_STOPS[report.stop] ?? '';
  $('ai-status').textContent = problem;
  $('ai-result').hidden = !report.answer && !report.actions.length && !report.sent.length;
  $('ai-badge').textContent = `AI answer from ${spec.name}, model ${model}. Check it before you rely on it.`;
  showAiAnswer($('ai-answer'), report.answer || (problem ? '' : 'The AI gave no answer in words.'));
  if (!aiScope.editor) {
    $('ai-sources').replaceChildren(...report.sources.filter((note) => files.has(note.id)).map((note) => button(`Open "${note.title}"`, () => { const entry = files.get(note.id); $('ai-dialog').close(); if (entry) openEditor(entry); })));
    $('ai-actions').replaceChildren(...report.actions.filter((action) => !['search_notes', 'read_note'].includes(action.tool)).map((action) => {
      const item = document.createElement('li');
      item.textContent = aiActionLine(action);
      const made = action.tool === 'create_note' && action.status === 'done' && action.result?.id;
      if (made) item.append(' ', button('Open', () => { const entry = files.get(made); $('ai-dialog').close(); if (entry) openEditor(entry); }));
      return item;
    }));
    mergeTrashRow(report);
  }
  const also = report.sent.filter((note) => !first.has(note.id));
  // In words what went: the question (a recording goes on its own), the notes, and each file by name.
  // "This week" sends a digest (title, first line, open tasks, dates), not the notes themselves: the line says so.
  const noteWords = `${first.size} ${first.size === 1 ? 'note' : 'notes'}`;
  const went = [...(aiScope.kind === 'transcribe' ? [] : ['your question']), ...(first.size ? [aiScope.kind === 'digest' ? `a digest of ${noteWords}` : noteWords] : []),
    ...(report.files ?? []).map((file) => `the ${FILE_WORDS[file.kind]?.toLowerCase() ?? 'file'} "${file.name}"`)];
  const wentText = went.length > 1 ? `${went.slice(0, -1).join(', ')} and ${went.at(-1)}` : went[0];
  $('ai-also').textContent = report.stop === 'off' || (report.error && !report.rounds) ? 'Nothing was sent.' : `${report.error ? 'Tried to send' : 'Sent'} to ${spec.name}: ${wentText}${also.length ? `. While answering it also read: ${also.map((note) => `"${note.title}"`).join(', ')}` : ''}.`;
  const seconds = report.usage.seconds ? `Recording: ${Math.round(report.usage.seconds)} seconds` : `Tokens: ${report.usage.input} in, ${report.usage.output} out`;
  $('ai-usage').textContent = aiConfig.provider === 'ollama'
    ? `${seconds}, on this computer.`
    : `${seconds}. ${spec.name} bills these to your account.`;
  const answered = Boolean(report.answer.trim());
  $('ai-use-replace').hidden = !answered || !aiScope.editor || aiScope.kind === 'summarize';
  $('ai-use-below').hidden = !answered || !(aiScope.editor || aiScope.kind === 'summarize' || FILE_KINDS.has(aiScope.kind));
  $('ai-save-answer').hidden = !answered || mergeApplied(report);
  $('ai-report').hidden = !answered;
}

// "Receipt to Paper drawer": the AI's fields in one screen to check and change. Nothing is saved before Apply, and
// the AI's answer is only data here: the app checked every field (parseReceipt) and works out the date itself.
// Nothing usable in the answer: it stays as plain text with the usual buttons.
function showReceipt(receipt, before) {
  if (!receipt || !aiScope.target) return;
  aiReceipt = { receipt, before, id: aiScope.target.id };
  $('ai-answer').replaceChildren();
  for (const id of ['ai-use-below', 'ai-save-answer']) $(id).hidden = true;
  const note = noteParts(before, aiScope.target.file.path);
  $('ai-receipt-name').value = receipt.title ?? '';
  $('ai-receipt-name').placeholder = note.title || 'Title';
  const drawers = allLabels().map(drawerName).filter(Boolean);
  const current = note.labels.map(drawerName).find(Boolean) ?? '';
  $('ai-receipt-drawer').replaceChildren(new Option(PAPER_DRAWER, ''), ...[...new Set([...drawers, ...SUGGESTED_DRAWERS])].map((name) => new Option(`${PAPER_DRAWER} / ${name}`, name)));
  $('ai-receipt-drawer').value = current;
  $('ai-receipt-bought').value = receipt.bought ?? '';
  $('ai-receipt-until').value = receipt.warrantyUntil ?? keepUntil(receipt.bought, 2);
  $('ai-receipt-lines').value = receiptLines(receipt);
  renderReceiptYears();
  $('ai-receipt').hidden = false;
  $('ai-status').textContent = 'Check what the AI read. Nothing is saved until you select Apply.';
  $('ai-receipt-name').focus();
}
// The keep buttons count from the day of purchase; the pressed one carries a ✓, not only a colour.
function renderReceiptYears() {
  const bought = $('ai-receipt-bought').value, until = $('ai-receipt-until').value, printed = aiReceipt?.receipt.warrantyUntil;
  const choice = (text, date) => {
    const pressed = Boolean(date) && date === until;
    const item = button(`${pressed ? '✓ ' : ''}${text}`, () => { $('ai-receipt-until').value = date; renderReceiptYears(); });
    item.disabled = !date;
    item.setAttribute('aria-pressed', String(pressed));
    return item;
  };
  $('ai-receipt-years').replaceChildren(...KEEP_YEARS.map((years) => choice(`${years} ${years === 1 ? 'year' : 'years'}`, keepUntil(bought, years))), ...(printed ? [choice('Date on the receipt', printed)] : []));
  $('ai-receipt-years-note').hidden = Boolean(bought);
}
for (const id of ['ai-receipt-bought', 'ai-receipt-until']) $(id).addEventListener('input', renderReceiptYears);
$('ai-receipt-apply').addEventListener('click', async () => {
  try {
    const entry = files.get(aiReceipt?.id);
    if (!entry || entry.deleted) throw new Error('This note is gone.');
    if (noteText(entry.file) !== aiReceipt.before) throw new Error('This note changed while Ask JotDrop worked, so it was left as it is.');
    if (!validExpires($('ai-receipt-until').value)) throw new Error('Choose how long to keep it, or fill in a date.');
    const text = receiptApplied(aiReceipt.before, { title: $('ai-receipt-name').value, lines: $('ai-receipt-lines').value, expires: $('ai-receipt-until').value, drawer: $('ai-receipt-drawer').value });
    await queueFile(entry.file.path, encoder.encode(text), entry.revision);
    const drawer = $('ai-receipt-drawer').value;
    $('ai-receipt').hidden = true;
    aiReceipt = undefined;
    $('ai-status').textContent = `Done: in the ${drawer ? `${PAPER_DRAWER} / ${drawer}` : PAPER_DRAWER}, kept until ${$('ai-receipt-until').value}.`;
  } catch (error) { $('ai-status').textContent = errorText(error); }
});
$('ai-receipt-skip').addEventListener('click', () => {
  $('ai-receipt').hidden = true;
  aiReceipt = undefined;
  $('ai-status').textContent = 'Not changed: the note stays as it was.';
});

// The answer for the editor's draft: it replaces the text or follows it; Save note keeps it, as with any edit.
function useForDraft(replace) {
  bodyEditor.flush();
  const answer = aiLast?.report.answer ?? '';
  $('note-content').value = replace ? replacedText($('note-content').value, answer) : appendedText($('note-content').value, { text: answer });
  syncSimple();
  refreshProperties();
  $('editor-message').textContent = 'Changes are saved only when you select Save note.';
  $('ai-dialog').close();
}
$('ai-use-replace').addEventListener('click', () => useForDraft(true));
$('ai-use-below').addEventListener('click', async () => {
  if (aiScope.editor) { useForDraft(false); return; }
  try {
    const entry = files.get(aiScope.target?.id);
    if (!entry || entry.deleted) throw new Error('This note is gone.');
    await queueFile(entry.file.path, encoder.encode(appendedText(noteText(entry.file), { text: aiLast.report.answer })), entry.revision);
    $('ai-status').textContent = 'Added below the note.';
    $('ai-use-below').hidden = true;
  } catch (error) { $('ai-status').textContent = errorText(error); }
});
$('ai-save-answer').addEventListener('click', async () => {
  try {
    const target = aiScope.editor?.title || aiScope.target && noteParts(noteText(aiScope.target.file), aiScope.target.file.path).title;
    const titles = { summarize: 'Summary of', transcribe: 'Recording in', photo: 'Text from the photo in', receipt: 'Receipt in' };
    const title = aiScope.kind === 'merge' ? `Merged text of ${aiScope.merge.newer.title}` : titles[aiScope.kind] && target ? `${titles[aiScope.kind]} ${target}` : aiLast.request.split('\n')[0].slice(0, 80);
    const text = newNoteText({ title, text: aiLast.report.answer });
    const name = noteFilename(text);
    let path = `notes/${name}`;
    for (let copy = 2; [...files.values()].some((entry) => entry.file.path === path); copy++) path = `notes/${name.slice(0, -3)} ${copy}.md`;
    freshNotes.set(path, Date.now());
    await queueFile(path, encoder.encode(text), undefined);
    $('ai-status').textContent = `Saved as the note "${title}".`;
    $('ai-save-answer').hidden = true;
  } catch (error) { $('ai-status').textContent = errorText(error); }
});
// A report holds the question and the answer, never the notes or the key.
function aiReportText() {
  return `Ask JotDrop report\nAI service: ${aiLast.provider}\nModel: ${aiLast.model}\nDate: ${new Date().toISOString()}\n\nQuestion:\n${aiLast.request}\n\nAnswer:\n${aiLast.report.answer}\n\nWhat is wrong with it:\n`;
}
$('ai-report').addEventListener('click', () => {
  $('ai-report-box').hidden = !$('ai-report-box').hidden;
  $('ai-report-mail').href = `mailto:hello@jotdrop.net?subject=${encodeURIComponent('Ask JotDrop report')}&body=${encodeURIComponent(aiReportText())}`;
});
$('ai-report-download').addEventListener('click', () => download(encoder.encode(aiReportText()), 'ask-jotdrop-report.txt', 'text/plain'));

function closeAi() {
  dictation?.abort();
  aiConfirming?.(false);
  aiRun?.controller.abort(new DOMException('Stopped.', 'AbortError'));
  if ($('ai-dialog').open) $('ai-dialog').close();
}
$('ai-close').addEventListener('click', closeAi);
$('ai-dialog').addEventListener('close', () => { dictation?.abort(); aiConfirming?.(false); aiRun?.controller.abort(new DOMException('Stopped.', 'AbortError')); });

// "Merge with AI" (from Find duplicates): both notes go along and the AI writes one text, which the usual
// confirmation (+ and -) puts in the newer note. Notes are named by id only: a title is data, never part of the request.
function mergeRequest({ older, newer }) {
  return `Two notes may be duplicates. The older one has id ${older.id}, the newer one has id ${newer.id}. Write one text that keeps everything from both notes and does not repeat itself, in the language of the notes. Replace the text of the newer note (id ${newer.id}) with that text. Do not change the older note.`;
}
// A merge whose new text was applied to the newer note: the merged text is in that note, so the AI's answer has nothing left to save.
const mergeApplied = (report) => Boolean(aiScope.merge) && report.actions.some((action) => action.tool === 'replace_note_text' && action.status === 'done' && action.input?.id === aiScope.merge.newer.id);
// After a merge that was applied, the older note is still there: moving it to the trash is the user's own step.
function mergeTrashRow(report) {
  const merge = aiScope.merge;
  if (!merge || !mergeApplied(report)) return;
  const older = files.get(merge.older.id);
  if (!older || older.deleted) return;
  const item = document.createElement('li');
  item.append(`The older note "${merge.older.title}" is still there. `);
  item.append(button('Move it to the trash', async () => {
    try { await deleteEntry(older); } catch (error) { $('ai-status').textContent = errorText(error); return; }
    if (files.get(older.id)?.deleted) item.textContent = `Moved "${merge.older.title}" to the trash.`;
  }));
  $('ai-actions').append(item);
}

// Find duplicates (Ask JotDrop v2, part E): compared on this device, without AI and without sending anything.
// "Keep both" is remembered on this device, sealed like the cache, and is never synced.
const dupKey = () => `dups:${client.credentials.vaultId}`;
let dupKept = new Set();
async function loadDupKept() {
  const prepared = await store('get', dupKey());
  const file = prepared && await decryptEnvelope(client.credentials.vaultKey, JSON.parse(prepared.envelope), aad(prepared.id));
  dupKept = new Set(file ? JSON.parse(decoder.decode(base64ToBytes(file.content))) : []);
}
async function saveDupKept() {
  await store('put', dupKey(), await sealFile('local/dups.json', encoder.encode(JSON.stringify([...dupKept])), 0));
}
const dupSay = (text) => { $('dup-status').textContent = text; };
const dupWhen = (note) => (note.updatedAt ? `edited ${new Date(note.updatedAt).toLocaleDateString()}` : 'no edit date');

async function showDuplicateCompare(box, pair, byId) {
  const lines = diffLines(noteText(files.get(pair.a).file), noteText(files.get(pair.b).file));
  box.replaceChildren();
  if (!lines) box.append(paragraph('These notes are too long to compare here.'));
  else {
    box.append(paragraph(`From the older note "${byId.get(pair.a).title}" to the newer note "${byId.get(pair.b).title}": + was added, - was removed.`));
    for (const line of foldUnchanged(lines)) {
      const shown = document.createElement('div');
      shown.className = `diff-line ${line.type}`;
      shown.textContent = line.type === 'gap' ? `${line.count} unchanged ${line.count === 1 ? 'line' : 'lines'}` : `${{ same: '  ', added: '+ ', removed: '- ' }[line.type]}${line.text}`;
      box.append(shown);
    }
  }
}

function renderDuplicates() {
  const notes = aiNotesNow();
  const byId = new Map(notes.map((note) => [note.id, note]));
  const { pairs, complete } = findDuplicates(notes, { dismissed: [...dupKept] });
  const more = complete ? '' : ' The search stopped early, so this list may not be complete. Deal with these, then search again.';
  dupSay(pairs.length ? `${pairs.length} ${pairs.length === 1 ? 'pair' : 'pairs'} found.${more}` : complete ? 'No duplicate notes found.' : `Nothing found yet, and the search stopped early. Try again.`);
  $('dup-list').replaceChildren(...pairs.map((pair) => {
    const older = byId.get(pair.a), newer = byId.get(pair.b);
    const item = document.createElement('li');
    const heading = document.createElement('h3');
    // Words, not color: the kind is written out.
    heading.textContent = pair.kind === 'same' ? 'Same text' : pair.kind === 'near' ? `Almost the same (${Math.round(pair.score * 100)}%)` : `One note is inside the other (${Math.round(pair.score * 100)}% of "${byId.get(pair.drop).title}")`;
    const box = document.createElement('div');
    box.className = 'history-diff';
    box.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'ai-form-actions';
    actions.append(
      button('Compare', async () => { box.hidden = !box.hidden; if (!box.hidden) await showDuplicateCompare(box, pair, byId); }),
      // The button names the note: the older one, or for "inside" the shorter one, never the note that holds more.
      button(`Move "${byId.get(pair.drop).title}" to the trash`, async () => { try { await deleteEntry(files.get(pair.drop)); } catch (error) { dupSay(errorText(error)); return; } renderDuplicates(); }),
      button('Keep both', async () => { dupKept.add(pairKey(pair.a, pair.b)); try { await saveDupKept(); } catch (error) { dupSay(errorText(error)); return; } renderDuplicates(); }),
    );
    if (aiConfig.provider && !activeSpace) actions.append(button('Merge with AI…', () => { $('dup-dialog').close(); openAi({ merge: { older, newer } }); }));
    item.append(heading, paragraph(`Older: "${older.title}", ${dupWhen(older)}`), paragraph(`Newer: "${newer.title}", ${dupWhen(newer)}`), actions, box);
    return item;
  }));
}
$('find-duplicates').addEventListener('click', async () => {
  if (!client) return;
  $('dup-list').replaceChildren();
  if (moment) dupSay('Go back to now first: duplicates are looked for in your notes as they are.');
  else if (activeSpace) dupSay('This is a shared group. Notes in shared groups are left out. Open your own notes to look for duplicates.');
  else dupSay('Looking for duplicates on this device...');
  if (!$('dup-dialog').open) $('dup-dialog').showModal();
  $('dup-close').focus();
  if (moment || activeSpace) return;
  try { await loadDupKept(); } catch { dupKept = new Set(); }
  // Let the window show first: many notes can take a few seconds.
  await new Promise((resolve) => setTimeout(resolve, 50));
  renderDuplicates();
});
$('dup-close').addEventListener('click', () => $('dup-dialog').close());

// Dictation with the browser's own speech recognition, where it has one. That service is the browser's, not ours.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
$('ai-dictate').hidden = !Recognition;
$('ai-dictate').addEventListener('click', () => {
  if (dictation) { dictation.stop(); return; }
  dictation = new Recognition();
  dictation.lang = navigator.language || 'en-US';
  dictation.interimResults = false;
  dictation.onresult = (event) => {
    const said = [...event.results].map((result) => result[0].transcript).join(' ').trim();
    if (said) { $('ai-request').value = `${$('ai-request').value.trim()} ${said}`.trim(); renderGoes(); }
  };
  dictation.onerror = (event) => { $('ai-status').textContent = event.error === 'not-allowed' ? 'The browser did not allow the microphone.' : 'Dictation stopped.'; };
  dictation.onend = () => { dictation = undefined; $('ai-dictate').setAttribute('aria-pressed', 'false'); $('ai-dictate').textContent = 'Dictate'; };
  dictation.start();
  $('ai-dictate').setAttribute('aria-pressed', 'true');
  $('ai-dictate').textContent = 'Stop dictating';
  $('ai-status').textContent = "Listening. Your browser's own speech service turns this into text; in most browsers that service is online.";
});

// The editor's buttons work on the draft only: nothing else goes along, and the answer waits for Replace or Add below.
for (const [id, kind] of [['ai-rewrite', 'rewrite'], ['ai-checklist', 'checklist'], ['ai-summarize', 'summarize']]) $(id).addEventListener('click', () => {
  bodyEditor.flush();
  const { title, body } = splitNote($('note-content').value);
  if (!body.trim()) { $('editor-message').textContent = 'Write something first.'; return; }
  openAi({ editor: { id: 'draft', title: title || 'Untitled', text: body, labels: [], shared: false }, request: editorRequest(kind, title || 'Untitled'), send: true, kind });
});

window.addEventListener('online', () => { if (client) void sync(); });
window.addEventListener('pagehide', () => { syncController?.abort(); resetPhoto(); discardVoice(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopCamera(); if (voiceJob?.recorder?.state === 'recording') voiceJob.recorder.stop(); } });
window.addEventListener('beforeunload', (event) => {
  bodyEditor.flush();
  const unsaved = $('editor').open && (voiceJob || $('note-content').value !== (editing ? noteText(editing.file) : ''));
  // A card already shows in its new place while the cloud still works on it: leaving now can keep the note in both (K3).
  if (unsaved || moving.size) { event.preventDefault(); event.returnValue = ''; }
});
setInterval(() => {
  if (!client || leavingAway) return;
  // A hidden page session still says it is alive, on every tick: browsers slow a hidden tab to one tick a minute (proef S0).
  if (document.hidden) { if (pageSession) void ownClient.call('/devices/session').catch(sessionLost); return; }
  void sync();
  // Someone who forgot their password waits for this device to approve. Groups wait while sync is on hold.
  if (!onHold) void refreshSpaces();
  void listApprovals(ownClient).then((approvals) => {
    if (!approvals.length) return;
    if (view === 'devices') void renderApprovals();
    else message('A new device asks for access to your notes. Open Devices & recovery to approve or reject it.');
  }, () => {});
}, 30000);
takeInvitation();
takePayment();
takePlanChoice();
let payTabDone = false;
try {
  payTabDone = await leavePayTab();
  const provider = payTabDone || await providerReturn().catch((error) => { $('access-message').textContent = accessError(error); return true; });
  // A page session in this tab goes before a remembered browser of another tab, so the tab stays the same device.
  const resumed = provider ? undefined : await resumePageSession();
  const credentials = provider || resumed ? undefined : await signedInCredentials().catch(() => undefined);
  if (resumed) await openWorkspace(new CloudClient(resumed)).catch((error) => (error?.status === 401 ? lock(SESSION_ENDED) : lock(errorText(error))));
  // A connection that no longer opens is forgotten and says why; the password still unlocks this browser.
  else if (credentials) await openWorkspace(new CloudClient(credentials)).catch((error) => lock(`This browser could not open your notes by itself: ${errorText(error)} Unlock with your password.`));
  else if (!payTabDone && $('provider-step').hidden && unlockable(await store('get', 'connection'))) showUnlock();
} catch (error) { $('access-message').textContent = errorText(error); $('connect-form').querySelector('button[type="submit"]').disabled = true; }
// Not signed in after all: now the login shows, never before (a refresh would otherwise flash it).
finally {
  $('opening').hidden = true;
  if ($('workspace').hidden) {
    $('access').hidden = false;
    if (payTabDone) $('access-message').textContent = '';
    else if (invitation && !$('access-message').textContent) $('access-message').textContent = 'Log in or create a free account to join the shared group.';
    else if (familyInvitation && !$('access-message').textContent) $('access-message').textContent = 'Log in or create a free account to join the family plan.';
    else if (justPaid() && !$('access-message').textContent) $('access-message').textContent = PAID_LOG_IN;
  }
}
