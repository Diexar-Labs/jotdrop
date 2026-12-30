// Android: a label shows its archived notes too, under "Archive" (Hand-off/ontwerp-archief-blijft-in-label.md). The rules run
// on the JVM (android/checks/ArchiveInLabelCheck.kt); what only the source can tell is read here. No APK or device access.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), main = path.join(root, 'android/app/src/main');
const source = (name) => readFileSync(path.join(main, 'kotlin/com/diexar/keepcapture', `${name}.kt`), 'utf8').replaceAll('\r\n', '\n');
const list = source('NotesListActivity'), storage = source('Storage'), editor = source('EditorActivity');
const between = (text, from, to) => { const start = text.indexOf(from), end = text.indexOf(to, start + from.length); assert(start >= 0 && end > start, `not found: ${from}`); return text.slice(start, end); };

// Archived notes are a list of their own: what goes over all notes on the board (reminders, the manual order) never sees them.
const load = between(list, 'private fun loadLabelArchive(', '\n    }\n');
assert(!load.includes('noteWriteMutex'), 'Reading a large archive must not hold up a tick, a pin or a save');
assert(load.includes('labelArchive.value =') && !load.includes('notesState.value ='), 'The archived notes stay out of the list of the board');
// Read ahead: after every load of the board, before a label is open, and never before the cards of the board are there.
const board = between(list, 'private fun reload(', '\n    }\n'), cardsReady = board.indexOf('cards_ready_ms');
const ahead = board.search(/if \(folder == NoteFolder\.NOTES\) \{\s+loadLabelArchive\(\)\s+labelArchiveJob\?\.join\(\)/);
assert(cardsReady > 0 && ahead > cardsReady && ahead < board.indexOf('val maintenanceStarted'), 'The archive is read right after the board, and the maintenance waits for it');
assert(/if \(requestEpoch != stateEpoch\) \{\s+if \(folder == NoteFolder\.NOTES\) loadLabelArchive\(\)/.test(board.slice(0, cardsReady)), 'A tick or a pin while the board is read must not skip the archive');
assert.equal(list.split('loadLabelArchive()').length - 1, 4, 'Only a load of the board, or a change during the reading, reads the archive: a running folder query cannot be stopped, a second one waits behind it');
const reading = between(storage, 'suspend fun listLabelArchive(', '\n    }\n');
assert(reading.includes('ensureActive()'), 'Reading an archive must stop when a newer list is asked for');
assert(reading.indexOf('mayHaveLabel') > 0 && reading.indexOf('mayHaveLabel') < reading.indexOf('buildNoteSummaries('), 'Only notes with a label get a card made');

// Notes that are gone make way in what the app remembers only after a whole load: halfway, the archive was not asked for yet.
const remembered = source('NotePreviewCache');
assert(/isNotEmpty\(\)\s+\}\.also \{ NotePreviewCache\.allNotesRead\(\) \}\s+\} finally/.test(reading) && storage.split('allNotesRead()').length === 2, 'Only an archive read to the end makes notes that are gone make way');
assert(/childrenUri, projection, null, null, null\) \?: error\(/.test(storage) && /if \(strict\) throw e[^}]*NotePreviewCache\.listingFailed\(\)/.test(storage), 'A folder that cannot be read does not count as empty');
assert(!/JSONObject|readFully/.test(remembered), 'What the app remembers is read and written note by note, never as one text');

// The archive takes seconds to read again: a card thrown away, moved out, coloured or taken out of the label must not wait for that.
assert(/if \(result\.isSuccess\) \{\s+deleted \+= uri\s+onArchivedChanged\(uri\) \{ null \}/.test(list), 'A deleted card leaves the end of its label at once');
assert.equal(list.split('onArchivedChanged(uri)').length - 1, 4, 'Deleting, moving to a folder, colouring and taking off a label show at once');

// Dragging: a drop can number a whole section again, and in Obsidian that once wrote 2,607 archived notes.
assert(/manualMode = sortMode == NoteSortMode\.MANUAL && folder == NoteFolder\.NOTES,/.test(list), 'Cards in the Archive view do not drag');
const gesture = between(list, 'private fun Modifier.noteGridDragGestures(', '\n}\n');
assert(gesture.indexOf('if (!canDrag(note))') > 0 && gesture.indexOf('if (!canDrag(note))') < gesture.indexOf('onDragStart(note, localOffset)'), 'An archived card in a label is chosen by a long press, never lifted');

// A conflict copy under "Archive" asks its question like any other: throwing it away is choosing a version.
for (const name of ['readWaitingCopies', 'readExtraCopies']) assert(between(list, `val ${name}: `, '\n    }\n').includes('boardNotes.filter'), `${name} must also know the archived notes on screen`);

// "Note in Archive" in every language of the app.
for (const folder of readdirSync(path.join(main, 'res')).filter((name) => /^values(-(nl|de|es|fr|it))?$/.test(name)))
  assert(readFileSync(path.join(main, 'res', folder, 'strings.xml'), 'utf8').includes('name="note_in_archive"'), `note_in_archive is missing in ${folder}`);
assert(editor.includes('R.string.note_in_archive') && editor.includes('Storage.isArchived('), 'An open archived note says so');

const windows = process.platform === 'win32', task = ['checkArchiveInLabel', '--no-daemon', '--console=plain'];
execFileSync(windows ? process.env.ComSpec || 'cmd.exe' : './gradlew', windows ? ['/d', '/c', `gradlew.bat ${task.join(' ')}`] : task, { cwd: path.join(root, 'android'), stdio: 'inherit' });
console.log('check-archive-android: ok');
