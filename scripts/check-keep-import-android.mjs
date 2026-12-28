// Android must bring the same notes over from Google Keep as the plugin and the web app: android/checks/KeepImportCheck.kt
// reads the zips made here with KeepImport.kt, and this compares names, Markdown and attachments with src/keepImport.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const { makeZip, loadSource } = createRequire(import.meta.url)('./zip-fixture.cjs');
const { readZip, parseKeepExport, keepNoteFileName, keepNoteMarkdown } = await loadSource('src/keepImport.ts');

const usec = (iso) => String(Date.parse(iso) * 1000);
const json = (fields) => JSON.stringify({ color: 'DEFAULT', isTrashed: false, isPinned: false, isArchived: false, title: '',
  createdTimestampUsec: usec('2023-05-01T08:00:00Z'), userEditedTimestampUsec: usec('2023-05-02T09:30:00Z'), ...fields });
const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), sound = Buffer.alloc(200_000, 7);
const c = String.fromCharCode;
const notes = {
  'Groceries': { title: 'Groceries', color: 'YELLOW', isPinned: true, labels: [{ name: 'Home' }, { name: ' Food ' }, { name: 'home' }, { name: `bad${c(7)}` }, {}],
    listContent: [{ text: 'Milk', isChecked: false }, { text: ' Coffee\nbeans ', isChecked: true }, { text: '', isChecked: false }, { isChecked: true }] },
  'Recipe idea': { title: 'Recipe: soup / stew?', textContent: 'Chickpeas and #spinach\r\nSee https://example.com/seen#part', isArchived: true, color: 'CERULEAN',
    attachments: [{ filePath: '1a2b3c.jpeg' }, { filePath: 'gone.png' }, {}, { filePath: 'voice.3gp' }],
    annotations: [{ url: 'https://example.com/soup(1) a', title: 'Soup [best]' }, { url: 'https://example.com/seen' }, { url: 'ftp://x' }, { url: 'HTTPS://example.com/none' }] },
  'Trash': { title: 'Deleted', isTrashed: true },
  'Untitled': { textContent: '\n  First line becomes the name\nsecond line' },
  'Rule': { textContent: '---\nTodo\n---\nmore', createdTimestampUsec: '0' },
  'Emoji': { title: `Tab\there${c(1)} ` + '😀'.repeat(80), textContent: '#😀 #été #16 `#code` [[#link]] ```\n#fence\n``` a#b #a/b-c' },
  'Cut': { title: 'word '.repeat(11) + 'abcd. rest of a long title' }, 'Empty': {}, 'Dots': { title: ' ...  ' }, 'Slashes': { title: '<a>|b*c "d" ^e [f] #g \\h' },
  'Spaces': { title: `a${c(160)}b${c(0x3000)}${c(0x2003)}c${c(0x2028)}d`, textContent: `${c(160)}\t x ${c(0xFEFF)}` },
  'Arabic': { title: 'قائمة التسوق', textContent: 'حليب #وسم', labels: [{ name: 'بيت "x" \\ y' }] },
  'Numbers': { title: 'Number stamp', createdTimestampUsec: 1700000000123456, userEditedTimestampUsec: 1700000000999999 },
  'NoTime': { title: 'No time', createdTimestampUsec: 'x', userEditedTimestampUsec: null }, 'Color': { title: 'Odd color', color: 'NEW' },
  'Next colors': { title: 'Teal', color: 'TEAL', textContent: 'x'.repeat(5000) },
};
const entries = [
  ...Object.entries(notes).map(([name, fields], index) => [`Takeout/Keep/${name}.json`, json(fields), index % 2 === 0]),
  ['Takeout/Keep/Groceries.html', '<html></html>', true], ['Takeout/Keep/1a2b3c.jpg', photo, false], ['Takeout/Keep/sub/voice.3gp', sound, true],
  ['Takeout/Keep/Broken.json', '{ not json', false], ['Takeout/Keep/List.json', '[1, 2]', false], ['Takeout/Keep/Bom.json', c(0xFEFF) + json({ title: 'With a mark' }), true],
  ['Takeout/Location History/Records.json', json({ title: 'not a note of Keep' }), false], ['Takeout/Keep/Labels.txt', 'Home', false], ['Takeout/Keep/', '', false],
];
const bytes = async (blob) => Buffer.from(await blob.arrayBuffer());
const whole = await bytes(makeZip(entries));
const zips = {
  'a-plain.zip': whole, 'b-zip64.zip': await bytes(makeZip(entries, { zip64: true })),
  'c-windows.zip': await bytes(makeZip(entries.map(([name, ...rest]) => [name.replace(/\//g, '\\'), ...rest]))),
  'd-loose.zip': await bytes(makeZip(entries.map(([name, ...rest]) => [name.split('/').pop() || 'x/', ...rest]))),
  'e-cut-off.zip': whole.subarray(0, whole.length - 400), 'f-no-zip.zip': Buffer.from('not a zip at all, but long enough to look for one'), 'g-empty.zip': Buffer.alloc(0),
};
const expected = {};
for (const [name, data] of Object.entries(zips)) {
  try {
    const files = await readZip(new Blob([data])), { notes: found, trashed, failed } = await parseKeepExport(files);
    expected[name] = { files: [...files.keys()], trashed, failed, notes: await Promise.all(found.map(async (note) => ({
      source: note.source, name: keepNoteFileName(note), archived: note.archived, missing: note.missingAttachments,
      attachments: await Promise.all(note.attachments.map(async (source) => ({ path: source, bytes: Buffer.from(await files.get(source)()).toString('hex') }))),
      markdown: keepNoteMarkdown(note, (source) => `img-${source.split('/').pop()}`),
    }))) };
  } catch { expected[name] = { error: true }; }
}
assert.ok(expected['a-plain.zip'].notes.length > 12 && expected['e-cut-off.zip'].error && expected['f-no-zip.zip'].error);

const temporary = mkdtempSync(path.join(tmpdir(), 'jotdrop-android-keep-'));
try {
  for (const [name, data] of Object.entries(zips)) writeFileSync(path.join(temporary, name), data);
  const output = path.join(temporary, 'output.json'), windows = process.platform === 'win32';
  execFileSync(windows ? process.env.ComSpec || 'cmd.exe' : './gradlew', windows ? ['/d', '/c', 'gradlew.bat checkKeepImport --no-daemon --console=plain'] : ['checkKeepImport', '--no-daemon', '--console=plain'], {
    cwd: path.join(root, 'android'), stdio: 'inherit', env: { ...process.env, JOTDROP_KEEP_INPUT: temporary, JOTDROP_KEEP_OUTPUT: output },
  });
  const actual = JSON.parse(readFileSync(output, 'utf8'));
  for (const name of Object.keys(zips)) assert.deepEqual(actual[name], expected[name], `${name} differs on Android`);
  console.log(`Android brings the same notes over from Keep: ${Object.keys(zips).length} zips, ${expected['a-plain.zip'].notes.length} notes`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
