// Labels that stay, on Android: the label round sits where 5.5 puts it in the sync (V3 of the Fable reading of PR #224).
// Reads the Kotlin sources, as check-android-navigation.cjs does; the rules themselves are in check-labels-android.mjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const folder = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'kotlin', 'com', 'diexar', 'keepcapture');
const source = name => fs.readFileSync(path.join(folder, name + '.kt'), 'utf8');
const count = (text, part) => text.split(part).length - 1;
const manager = source('CloudSyncManager');
const labels = source('LabelList');

const sync = manager.slice(manager.indexOf('private suspend fun syncWith('), manager.indexOf('class CloudSyncWorker'));
for (const step of ['LabelList.asked(', 'LabelList.pull(', 'LabelList.push(']) {
  assert.equal(count(manager, step), 1, `${step} is called once, in syncWith`);
  assert(sync.includes(step), `${step} is called in syncWith`);
}

// Step 0: the snapshot, before the status and under the write lock (a rename busy with its notes goes up with them).
const asked = sync.indexOf('LabelList.asked(');
assert(asked < sync.indexOf('client.call("/status")'), 'The snapshot of the queue is taken before the status');
assert.match(sync, /val labelsAsked = Storage\.noteWriteMutex\.withLock \{ LabelList\.asked\(context, client\) \}/, 'The snapshot is taken under noteWriteMutex');

// Step 1: the list, after the status, on hold and the plan, before any note goes up.
const pull = sync.indexOf('LabelList.pull(');
assert(pull > sync.indexOf('hold(store, settings, plan!!)') && pull > sync.indexOf('keepPlan(settings, plan)'), 'The list is read after hold and the plan');
assert(pull < sync.indexOf('finishUpload('), 'The list is read before the notes');

// Step 3: the list goes up after the report of a complete and clean sync, before the groups, and only then.
const push = sync.indexOf('LabelList.push(context, client, labelsAsked)');
assert(push > sync.indexOf('.put("lastSynced"'), 'The list goes up after the report');
assert(push < sync.indexOf('syncSpaces('), 'The list goes up before the groups');
const gate = sync.slice(sync.lastIndexOf('if (', push) + 4, push);
assert(!gate.includes('||'), 'Every condition of step 3 must hold');
assert.deepEqual(gate.split('&&').map(part => part.trim()).filter(Boolean).sort(), [
  '!anyEditorOpen()', '!folderGone', 'labelsAt != null', 'report.conflicts == 0', 'report.missing.isEmpty()',
  'report.removed.isEmpty()', 'report.skipped.none { it.endsWith(".md", true) }', 'report.waiting.isEmpty()',
].sort(), 'Step 3 has exactly its eight conditions');

// Only LabelList sets the register from the list.
for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.kt'))) {
  const text = fs.readFileSync(path.join(folder, file), 'utf8');
  const calls = count(text, 'mirrorLabels(') - count(text, 'fun mirrorLabels(');
  if (file !== 'LabelList.kt') assert.equal(calls, 0, `${file} must not call mirrorLabels`);
}

// A change on this phone asks a sync, outside the lock (V1 of PR #224).
const change = labels.slice(labels.indexOf('fun change('), labels.indexOf('fun adopt('));
assert.match(change, /\r?\n {8}if \(changes\.isNotEmpty\(\)\) CloudSyncManager\.request\(context\)/, 'A label change asks a sync, after the lock');

// Turning sync on takes the folders' register in before anything mirrors over it (V2 of PR #224).
const enable = manager.slice(manager.indexOf('suspend fun setEnabled('), manager.indexOf('fun notifyNotesChanged('));
const adopt = enable.indexOf('LabelList.adopt(context, client.credentials)');
assert(adopt > enable.indexOf('store.saveNotesCloud('), 'The register is adopted once the folders belong to this cloud');
assert(adopt < enable.indexOf('request(context)'), 'The register is adopted before a sync starts');

console.log('Labels: the label round sits where 5.5 puts it in the Android sync.');
