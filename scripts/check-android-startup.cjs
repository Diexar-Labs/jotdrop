const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'kotlin', 'com', 'diexar', 'keepcapture');
const activity = fs.readFileSync(path.join(root, 'NotesListActivity.kt'), 'utf8');
const storage = fs.readFileSync(path.join(root, 'Storage.kt'), 'utf8');
const reload = activity.slice(activity.indexOf('private fun reload('), activity.indexOf('private fun setSortMode('));
const publish = reload.indexOf('notesState.value = result.fold');
assert(publish >= 0 && publish < reload.indexOf('Storage.refreshLabels('), 'Show cards before label discovery');
assert(publish < reload.indexOf('ReminderScheduler.rescheduleAll('), 'Reminders must not delay first cards');
assert(activity.includes('ReportDrawnWhen'), 'Use native fully-drawn reporting, not shell overhead');
assert(reload.includes('loadJob?.cancel()'), 'Do not stack outdated reload jobs');
const traversal = storage.slice(storage.indexOf('private fun traverseSubfolder('), storage.indexOf('private fun uniqueFilename('));
assert(!traversal.includes('.findFile('), 'Folder traversal must not query every child name individually');
assert(traversal.includes('contentResolver.query(') && traversal.includes('COLUMN_DISPLAY_NAME'), 'Use a bulk directory cursor');
// The label scan reads every note in Notes, Archive and Trash (10+ s on a real phone, 19 nov 2026).
// Under noteWriteMutex it held up trash, archive and the next card list for that long.
const refresh = storage.slice(storage.indexOf('suspend fun refreshLabels('), storage.indexOf('fun setExpires('));
const scanAt = refresh.indexOf('listLabels(');
assert(scanAt >= 0 && scanAt < refresh.indexOf('noteWriteMutex.withLock'), 'Scan labels before taking noteWriteMutex, only the save is locked');
const scan = storage.slice(storage.indexOf('private suspend fun listLabels('), storage.indexOf('private fun saveLabels('));
assert(scan.includes('ensureActive()'), 'A cancelled reload must stop its label scan, or scans pile up');
// Opening every note again after each load took 2 minutes with 3,300 notes (30 Dec 2026).
assert(scan.includes('NotePreviewCache.get(') && scan.indexOf('NotePreviewCache.get(') < scan.indexOf('readNote('), 'An unchanged note must not be opened again for its labels');
assert(scan.indexOf('NotePreviewCache.put(') > scan.indexOf('readNote(') && !/cachedPreview\(|readPreview\(/.test(scan), 'Remember a note only after a read that worked: a preview hides an error');
assert(/\}\.also \{ NotePreviewCache\.save\(context\) \}/.test(scan), 'Keep what a stopped scan has read');
const rename = storage.slice(storage.indexOf('suspend fun renameLabel('), storage.indexOf('// ── Einde labels'));
assert(rename.includes('labelRemovals++'), 'Rename/delete must invalidate scans that started before it');
assert(refresh.includes('labelRemovals'), 'An older scan must not bring back a renamed or deleted label');
// Renaming or deleting a label opened every note too, all under noteWriteMutex: a minute and a half with 3,500 notes (31 Dec 2026).
const known = rename.indexOf('NotePreviewCache.get('), opened = rename.indexOf('readNote(');
assert(known > 0 && known < opened, 'A note that surely lacks the label must not be opened to rename or delete it');
const whole = rename.indexOf('recoverInterruptedNoteWrite(context)');
assert(whole > 0 && whole < rename.indexOf('queryChildren('), 'With a save cut off halfway, what is remembered can be half a note without its label');
assert(rename.includes('!known.isNullOrEmpty() && !hasLabel(known)'), 'Not remembered, or remembered as empty, is not a note without the label');
assert(rename.includes('val current = note.getOrThrow()') && rename.includes('FrontmatterWriter.applyLabels(current, labels)'), 'Write only what was just read, never what is remembered');
assert(!rename.includes('ensureActive()') && !rename.includes('.cloud-conflict-'), 'A rename goes on to the end and covers conflict copies');
console.log('Android startup guards passed');
