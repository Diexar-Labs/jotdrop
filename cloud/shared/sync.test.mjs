import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCloudServer } from '../server.mjs';
import { CloudClient } from './client.mjs';
import { isSpacePath, objectId, randomToken } from './crypto.mjs';
import { asksFirst, cloudTimeline, conflictOriginal, copyName, hash, isPreserved, remoteFiles, restorePlan, syncFolder, syncPath, unavailable } from './sync.mjs';

const text = (value) => new TextEncoder().encode(value);
const decode = (value) => new TextDecoder().decode(value);

// One device: a folder in memory, its baselines and its view of the changes feed.
function device(client) {
  const files = new Map(), tracked = {}, index = { cursor: 0, objects: {} }, seen = {};
  // Each new content is a new array, so its identity stands in for a modification time.
  const times = new WeakMap();
  let clock = 0;
  const modified = (bytes) => { if (!times.has(bytes)) times.set(bytes, ++clock); return times.get(bytes); };
  const local = {
    editing: new Set(),
    reads: 0,
    // Like the vault adapters: conflict copies stay local.
    async list() { return new Map([...files].filter(([path]) => !isPreserved(path)).map(([path, bytes]) => [path, { size: bytes.length, modified: modified(bytes) }])); },
    async read(path) {
      this.reads++;
      if (!files.has(path)) throw new Error('Expected a local file');
      return files.get(path);
    },
    async compareAndSet(path, expected, replacement) {
      const actual = files.get(path);
      if ((actual === undefined) !== (expected === null) || (actual && decode(actual) !== decode(expected)) || this.editing.has(path)) return false;
      if (replacement === null) files.delete(path); else files.set(path, replacement);
      return true;
    },
    async conflict(path, revision, bytes) { files.set(copyName(path, `.cloud-conflict-r${revision}`), bytes); },
  };
  const remote = {
    list: () => remoteFiles(client, index),
    async write(path, bytes, baseRevision) { const saved = await client.write(path, bytes, baseRevision); return { path, revision: saved.revision, deleted: false, hash: await hash(bytes) }; },
    async delete(path, baseRevision) { const saved = await client.remove(await objectId(client.credentials.vaultKey, path), baseRevision); return { path, revision: saved.revision, deleted: true, hash: '' }; },
    async base(path, revision) {
      try { return (await client.read(await objectId(client.credentials.vaultKey, path), revision)).file.bytes; }
      catch (error) { if (error.status >= 400 && error.status < 500) return null; throw error; }
    },
  };
  return { files, tracked, index, local, sync: () => syncFolder(remote, local, tracked, async () => {}, { seen }) };
}

test('two devices sync edits, moves and deletions, and keep both versions on conflict', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-test-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Laptop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Desktop')).pairingCode });
  const a = device(owner), b = device(other);

  a.files.set('notes/Shopping.md', text('Milk'));
  a.files.set('attachments/photo.jpg', new Uint8Array([1, 2, 3]));
  assert.deepEqual(await a.sync(), { uploaded: 2, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.deepEqual(await b.sync(), { uploaded: 0, downloaded: 2, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal(decode(b.files.get('notes/Shopping.md')), 'Milk');

  // An edit on one device arrives on the other; a quiet sync reads nothing new.
  b.files.set('notes/Shopping.md', text('Milk, eggs'));
  assert.equal((await b.sync()).uploaded, 1);
  assert.equal((await a.sync()).downloaded, 1);
  assert.equal(decode(a.files.get('notes/Shopping.md')), 'Milk, eggs');
  const reads = t.mock.method(owner, 'read');
  assert.deepEqual(await a.sync(), { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal(reads.mock.callCount(), 0, 'Unchanged files are not downloaded again');
  reads.mock.restore();
  a.local.reads = 0;
  await a.sync();
  assert.equal(a.local.reads, 0, 'Unchanged local files are not read again');

  // Archive = a move: the new place uploads before the old one is removed.
  a.files.set('notes/Archive/Shopping.md', a.files.get('notes/Shopping.md'));
  a.files.delete('notes/Shopping.md');
  assert.deepEqual(await a.sync(), { uploaded: 1, downloaded: 0, deleted: 1, conflicts: 0, skipped: [], missing: [] });
  assert.deepEqual(await b.sync(), { uploaded: 0, downloaded: 1, deleted: 1, conflicts: 0, skipped: [], missing: [] });
  assert.ok(!b.files.has('notes/Shopping.md') && b.files.has('notes/Archive/Shopping.md'));

  // Both change the same note: the local text stays, the cloud text comes next to it.
  a.files.set('notes/Archive/Shopping.md', text('From the laptop'));
  b.files.set('notes/Archive/Shopping.md', text('From the desktop'));
  await a.sync();
  assert.equal((await b.sync()).conflicts, 1);
  assert.equal(decode(b.files.get('notes/Archive/Shopping.md')), 'From the desktop');
  assert.equal(decode(b.files.get('notes/Archive/Shopping.cloud-conflict-r2.md')), 'From the laptop');
  assert.equal((await b.sync()).uploaded, 0, 'Conflict copies never upload');

  // A note open in an editor is never replaced underneath; it becomes a conflict copy instead.
  b.files.delete('notes/Archive/Shopping.cloud-conflict-r2.md');
  b.files.set('notes/Archive/Shopping.md', text('From the laptop'));
  await b.sync();
  a.files.set('notes/Archive/Shopping.md', text('Laptop again'));
  await a.sync();
  b.local.editing.add('notes/Archive/Shopping.md');
  assert.equal((await b.sync()).conflicts, 1);
  assert.equal(decode(b.files.get('notes/Archive/Shopping.md')), 'From the laptop');
  b.local.editing.clear();
  b.files.delete('notes/Archive/Shopping.cloud-conflict-r3.md');

  // A deletion of an unchanged note reaches the other device; a changed note is kept.
  await b.sync();
  a.files.delete('attachments/photo.jpg');
  assert.equal((await a.sync()).deleted, 1);
  assert.equal((await b.sync()).deleted, 1);
  assert.ok(!b.files.has('attachments/photo.jpg'));
  b.files.delete('notes/Archive/Shopping.md');
  a.files.set('notes/Archive/Shopping.md', text('Edited while deleted elsewhere'));
  await a.sync();
  assert.equal((await b.sync()).conflicts, 1, 'An edit wins over a deletion elsewhere');
  assert.equal(decode(b.files.get('notes/Archive/Shopping.cloud-conflict-r4.md')), 'Edited while deleted elsewhere');
  assert.equal(decode(a.files.get('notes/Archive/Shopping.md')), 'Edited while deleted elsewhere');
});

test('undo of an archive puts the note back on its old path: one note, its history goes on, no copy', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-undo-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Phone' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Desktop')).pairingCode });
  const a = device(owner), b = device(other);
  const note = 'notes/Plan.md', archived = 'notes/Archive/Plan.md';
  const move = (from, to) => { a.files.set(to, a.files.get(from)); a.files.delete(from); };
  const quiet = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] };
  a.files.set(note, text('Plan'));
  await a.sync();
  await b.sync();

  // Archive, sync, Undo, sync: the old path gets a new version on top of its deleted one, the archive copy goes.
  move(note, archived);
  await a.sync();
  assert.deepEqual(await b.sync(), { ...quiet, downloaded: 1, deleted: 1 });
  move(archived, note);
  assert.deepEqual(await a.sync(), { ...quiet, uploaded: 1, deleted: 1 });
  assert.deepEqual(await b.sync(), { ...quiet, downloaded: 1, deleted: 1 });
  for (const side of [a, b]) {
    assert.deepEqual([...side.files.keys()], [note], 'One note on the old path, no conflict copy');
    assert.equal(decode(side.files.get(note)), 'Plan');
  }
  const { versions } = await owner.history(await objectId(owner.credentials.vaultKey, note));
  assert.deepEqual(versions.map((version) => [version.revision, version.deleted]), [[3, false], [2, true], [1, false]], 'The history of the note goes on');
  assert.deepEqual([await a.sync(), await b.sync()], [quiet, quiet]);

  // Archive and Undo before a sync: the cloud sees nothing.
  move(note, archived);
  move(archived, note);
  assert.deepEqual(await a.sync(), quiet);
  assert.deepEqual(await b.sync(), quiet);
  assert.deepEqual([...b.files.keys()], [note]);
});

test('a note changed in different places on two devices merges without a copy', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-merge-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Desktop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Phone')).pairingCode });
  const desktop = device(owner), phone = device(other);
  const note = 'notes/Daily.md', body = '# Daily\n\nStretch.\n';
  desktop.files.set(note, text(`---\ntags:\n  - health\nreminder: 2026-10-27T14:00\nreminder_repeat: daily\nreminder_done: 9\n---\n${body}`));
  await desktop.sync();
  await phone.sync();

  // 14:00: the reminder goes off on both, each writes the next one its own way; the desktop also sets the card order.
  desktop.files.set(note, text(`---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\n---\n${body}`));
  phone.files.set(note, text(`---\ntags: [health]\nreminder: "2026-10-28T14:00"\nreminder_repeat: daily\nreminder_done: 10\n---\n${body}`));
  assert.equal((await desktop.sync()).uploaded, 1);
  assert.deepEqual(await phone.sync(), { uploaded: 0, downloaded: 1, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)), 'The phone takes the cloud version: nothing of its own was lost');

  // The phone pins the card while the desktop edits the text: one merged note, both ways.
  const pinned = `---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\npinned: true\n---\n`;
  phone.files.set(note, text(`${pinned}${body}`));
  desktop.files.set(note, text(`---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\n---\n# Daily\n\nStretch and walk.\n`));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  const merged = `${pinned}# Daily\n\nStretch and walk.\n`;
  assert.equal(decode(phone.files.get(note)), merged);
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), merged);
  assert.ok(![...phone.files.keys(), ...desktop.files.keys()].some(isPreserved), 'No copies on either device');

  // Both change the text: still both versions, as before.
  phone.files.set(note, text(merged.replace('walk', 'run')));
  desktop.files.set(note, text(merged.replace('walk', 'swim')));
  await desktop.sync();
  assert.equal((await phone.sync()).conflicts, 1);
  assert.equal(decode(phone.files.get(note)), merged.replace('walk', 'run'));
  assert.equal(decode(phone.files.get('notes/Daily.cloud-conflict-r5.md')), merged.replace('walk', 'swim'));
});

test('a list ticked on two devices merges per line; without the shared version both versions stay', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-lines-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Desktop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Phone')).pairingCode });
  const desktop = device(owner), phone = device(other);
  const note = 'notes/Shopping.md';
  desktop.files.set(note, text('- [ ] milk\n- [ ] eggs\n- [ ] milk\n'));
  await desktop.sync();
  await phone.sync();

  desktop.files.set(note, text('- [x] milk\n- [ ] eggs\n- [ ] milk\n'));
  phone.files.set(note, text('- [ ] milk\n- [x] eggs\n- [ ] milk\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [x] milk\n- [x] eggs\n- [ ] milk\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));
  assert.ok(![...phone.files.keys(), ...desktop.files.keys()].some(isPreserved), 'No copies on either device');

  // The free plan locks old versions after 30 days: then the shared version cannot be read and nothing merges.
  const locked = t.mock.method(other, 'read', async () => { throw Object.assign(new Error('Locked'), { status: 403 }); });
  desktop.files.set(note, text('- [x] milk\n- [x] eggs\n- [x] milk\n'));
  phone.files.set(note, text('- [ ] milk\n- [x] eggs\n- [x] milk\n'));
  await desktop.sync();
  assert.equal((await phone.sync()).conflicts, 1);
  locked.mock.restore();
  assert.equal(decode(phone.files.get(note)), '- [ ] milk\n- [x] eggs\n- [x] milk\n');
  assert.equal(decode(phone.files.get('notes/Shopping.cloud-conflict-r4.md')), '- [x] milk\n- [x] eggs\n- [x] milk\n');
});

test('a task dragged on one device and ticked or dragged on the other, or ticked on both, syncs to one note, every task once', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-moves-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Desktop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Phone')).pairingCode });
  const desktop = device(owner), phone = device(other);
  const note = 'notes/Shopping.md';
  desktop.files.set(note, text('- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n'));
  await desktop.sync();
  await phone.sync();

  // At home the list is dragged into the order of the shop while the phone ticks that task: the tick goes along.
  desktop.files.set(note, text('- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [ ] milk\n'));
  phone.files.set(note, text('- [x] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [x] milk\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));

  // Both drag the same task, each to its own place: it is there once, where the cloud has it (the desktop was first).
  desktop.files.set(note, text('- [ ] bread\n- [ ] cheese\n- [x] milk\n- [ ] eggs\n'));
  phone.files.set(note, text('- [ ] bread\n- [ ] cheese\n- [ ] eggs\n- [x] milk\n- [ ] tea\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [ ] bread\n- [ ] cheese\n- [x] milk\n- [ ] eggs\n- [ ] tea\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));

  // Both tick the same task. One device has "Move checked items to the bottom" on, so there the task moves as well:
  // it is there once, ticked, where that device has it. First the desktop moves it (the phone ticks one more task),
  // then the phone.
  desktop.files.set(note, text('- [ ] bread\n- [x] milk\n- [ ] eggs\n- [ ] tea\n- [x] cheese\n'));
  phone.files.set(note, text('- [ ] bread\n- [x] cheese\n- [x] milk\n- [x] eggs\n- [ ] tea\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [ ] bread\n- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] cheese\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));
  desktop.files.set(note, text('- [x] bread\n- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] cheese\n'));
  phone.files.set(note, text('- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] bread\n- [x] cheese\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] bread\n- [x] cheese\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));

  // Both devices have "Move checked items to the bottom" on and tick the same task; the phone ticks another task too.
  // A task is the same task whatever its tick: it is there once, with the ticks of both (design checklists-77-v2, part 8).
  desktop.files.set(note, text('- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n'));
  await desktop.sync();
  await phone.sync();
  desktop.files.set(note, text('- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [x] milk\n'));
  phone.files.set(note, text('- [ ] bread\n- [ ] cheese\n- [x] eggs\n- [x] milk\n'));
  await desktop.sync();
  assert.deepEqual(await phone.sync(), { uploaded: 1, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal((await desktop.sync()).downloaded, 1);
  assert.equal(decode(desktop.files.get(note)), '- [ ] bread\n- [ ] cheese\n- [x] milk\n- [x] eggs\n');
  assert.equal(decode(phone.files.get(note)), decode(desktop.files.get(note)));
  assert.ok(![...phone.files.keys(), ...desktop.files.keys()].some(isPreserved), 'No copies on either device');
});

test('a shared space stays out of the vault in both directions; an ordinary folder called Shared does not', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-space-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Desktop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Phone')).pairingCode });
  const a = device(owner), b = device(other);
  const space = 'notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md', ordinary = 'notes/Shared/Holiday.md';

  a.files.set(space, text('From the space\n'));
  a.files.set(ordinary, text('My own note\n'));
  assert.equal((await a.sync()).uploaded, 1);
  assert.equal((await b.sync()).downloaded, 1);
  assert.ok(b.files.has(ordinary) && !b.files.has(space));

  // An old app put a space's note in the vault, and may have kept its baseline: it stays there, untouched.
  const old = 'notes/Shared/3F2A1C9E-8B7D-4E6F-A5C4-1D2E3F4A5B6C/Old.md';
  const saved = await owner.write(old, text('Old copy\n'), 0);
  b.tracked[old] = { revision: saved.revision, hash: await hash(text('Old copy\n')), deleted: false };
  assert.deepEqual(await b.sync(), { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.ok(!b.files.has(old) && !(old in b.tracked));
  const id = await objectId(owner.credentials.vaultKey, old);
  assert.equal((await owner.read(id)).deleted, false, 'Not removed from the cloud');
  a.files.delete(space);
  assert.equal((await a.sync()).deleted, 0, 'Removing the folder here removes nothing from the vault');

  for (const path of ['notes/Shared/not-an-id/List.md', 'notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md', 'notes/Other/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md']) assert.equal(isSpacePath(path), false, path);
});

test('more than 500 files sync through the real server, and a quiet sync reads nothing', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-many-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Laptop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Desktop')).pairingCode });
  const a = device(owner), b = device(other);
  for (let n = 0; n < 600; n++) a.files.set(`notes/Note ${n}.md`, text(`Note ${n}`));
  assert.equal((await a.sync()).uploaded, 600);
  assert.equal((await b.sync()).downloaded, 600);
  assert.equal(decode(b.files.get('notes/Note 599.md')), 'Note 599');
  await b.sync();
  b.local.reads = 0;
  const reads = t.mock.method(other, 'read');
  assert.deepEqual(await b.sync(), { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  assert.equal(b.local.reads + reads.mock.callCount(), 0);
});

test('a file over 4 MiB stays on its device and the rest syncs; it is never deleted elsewhere', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-big-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Laptop' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Desktop')).pairingCode });
  const a = device(owner), b = device(other);
  a.files.set('notes/Trip.md', text('![[photo.jpg]]'));
  a.files.set('attachments/photo.jpg', new Uint8Array(1000));
  a.files.set('attachments/big.jpg', new Uint8Array(5 * 1024 * 1024));
  assert.deepEqual(await a.sync(), { uploaded: 2, downloaded: 0, deleted: 0, conflicts: 0, skipped: ['attachments/big.jpg'], missing: [] });
  assert.deepEqual(await b.sync(), { uploaded: 0, downloaded: 2, deleted: 0, conflicts: 0, skipped: [], missing: [] });
  // A synced photo that is replaced by a bigger one: the cloud keeps the old one, nothing is removed anywhere.
  a.files.set('attachments/photo.jpg', new Uint8Array(5 * 1024 * 1024));
  assert.deepEqual(await a.sync(), { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: ['attachments/big.jpg', 'attachments/photo.jpg'], missing: [] });
  assert.equal((await b.sync()).deleted, 0);
  assert.equal(b.files.get('attachments/photo.jpg').length, 1000);
});

test('5,000 files and 300 MB sync in bounded memory, and a cut-off sync goes on where it was', () => {
  const output = execFileSync(process.execPath, ['--expose-gc', fileURLToPath(new URL('./sync-scale.check.mjs', import.meta.url))], { encoding: 'utf8' });
  const result = JSON.parse(output.trim().split('\n').pop());
  assert.equal(result.files, 5000);
  assert.ok(result.mib >= 290);
});

test('paths follow the Android rules', () => {
  assert.equal(syncPath('notes/Trash/a.md'), 'notes/Trash/a.md');
  assert.throws(() => syncPath('notes/a.txt'), /Markdown/);
  assert.throws(() => syncPath('notes/.hidden/a.md'), /hidden/);
  assert.throws(() => syncPath('notes/a.cloud-conflict-r2.md'), /preserved/);
  assert.throws(() => syncPath('other/a.md'), /outside/);
  assert.equal(copyName('notes/a.md', '.cloud-conflict-r2'), 'notes/a.cloud-conflict-r2.md');
});

test('a conflict copy names its original', () => {
  for (const path of ['notes/a.md', 'notes/Archive/x.y.md', 'attachments/photo.jpg', 'attachments/plain']) {
    assert.equal(conflictOriginal(copyName(path, '.cloud-conflict-r3')), path);
    assert.equal(conflictOriginal(copyName(path, `.cloud-conflict-r12-${crypto.randomUUID()}`)), path);
  }
  assert.equal(conflictOriginal('notes/a.md'), null);
  assert.equal(conflictOriginal(copyName('notes/a.md', '.cloud-recovery-abc')), null);
});

test('the time machine steps per minute and restores a moment as new versions', async () => {
  const feed = [
    { id: 'a', revision: 1, deleted: false, updatedAt: '2026-10-24T10:00:05.000Z' },
    { id: 'b', revision: 1, deleted: false, updatedAt: '2026-10-24T10:00:40.000Z' },
    { id: 'a', revision: 2, deleted: false, updatedAt: '2026-10-24T10:03:00.000Z' },
    { id: 'b', revision: 2, deleted: true, updatedAt: '2026-10-24T10:04:00.000Z' },
    { id: 'c', revision: 1, deleted: false, updatedAt: '2026-10-24T10:05:00.000Z' },
  ];
  // Two pages, like a long feed.
  const client = { listChanges: async (after) => after === 0 ? { changes: feed.slice(0, 3), cursor: 3, hasMore: true } : { changes: feed.slice(3), cursor: 5, hasMore: false } };
  const { steps, current } = await cloudTimeline(client);
  assert.deepEqual(steps, ['2026-10-24T10:00:40.000Z', '2026-10-24T10:03:00.000Z', '2026-10-24T10:04:00.000Z', '2026-10-24T10:05:00.000Z']);
  assert.deepEqual(current, [{ id: 'a', revision: 2, deleted: false }, { id: 'b', revision: 2, deleted: true }, { id: 'c', revision: 1, deleted: false }]);
  // Back to 10:00: a goes back, b comes out of the trash, c (made later) moves to the trash.
  const then = [{ id: 'a', revision: 1, deleted: false, locked: false, cleared: false }, { id: 'b', revision: 1, deleted: false, locked: false, cleared: false }];
  assert.deepEqual(restorePlan(current, then), [
    { id: 'a', revision: 1, baseRevision: 2 },
    { id: 'b', revision: 1, baseRevision: 2 },
    { id: 'c', delete: true, baseRevision: 1 },
  ]);
  // Unchanged since then: nothing to do. A deleted file stays deleted.
  assert.deepEqual(restorePlan(current, [{ id: 'a', revision: 2, deleted: false, locked: true, cleared: false }, { id: 'b', revision: 2, deleted: true, locked: false, cleared: false }, { id: 'c', revision: 1, deleted: false, locked: false, cleared: false }]), []);
  // A locked older version (free plan, older than 30 days) or a cleared one: the whole moment needs Plus.
  const locked = [{ id: 'a', revision: 1, deleted: false, locked: true, cleared: false }];
  assert.deepEqual(unavailable(current, locked), locked);
  assert.throws(() => restorePlan(current, locked), /Plus/);
  assert.equal(unavailable(current, [{ id: 'a', revision: null, deleted: false, locked: true, cleared: true }]).length, 1);
});

test('in a shared space a bad newest version stops nobody: the note stays, and a change on top of it repairs it', async () => {
  const files = new Map([['notes/List.md', text('mine')], ['notes/Other.md', text('other')]]);
  const local = {
    list: async () => new Map([...files].map(([name, bytes]) => [name, { size: bytes.length, modified: -1 }])),
    read: async (name) => files.get(name),
    compareAndSet: async (name, expected, replacement) => { if (replacement) files.set(name, replacement); else files.delete(name); return true; },
    conflict: async () => { throw new Error('No conflict here'); },
  };
  const [listHash, otherHash] = [await hash(text('mine')), await hash(text('other'))];
  const tracked = { 'notes/List.md': { revision: 1, hash: listHash, deleted: false }, 'notes/Other.md': { revision: 1, hash: otherHash, deleted: false } };
  // The index as it is after someone overwrote List.md with something that does not open: the revision moved on, the rest is the last good one.
  const entry = (path, revision, fingerprint, bad) => ({ path, revision, deleted: false, hash: fingerprint, bad, bytes: async () => { throw new Error('Must not be read'); } });
  let cloud = [entry('notes/List.md', 2, listHash, true), entry('notes/Other.md', 1, otherHash, false)];
  const writes = [];
  const remote = {
    list: async () => cloud,
    write: async (path, bytes, baseRevision) => { writes.push([path, baseRevision]); return { path, revision: baseRevision + 1, deleted: false, hash: await hash(bytes) }; },
    delete: async () => { throw new Error('Nothing is deleted'); },
  };
  const persist = async () => {};
  assert.equal((await syncFolder(remote, local, tracked, persist)).uploaded, 0);
  assert.deepEqual(writes, []);
  assert.equal(decode(files.get('notes/List.md')), 'mine');
  assert.equal(tracked['notes/List.md'].revision, 2);
  files.set('notes/List.md', text('changed here'));
  cloud = [entry('notes/List.md', 2, listHash, true), entry('notes/Other.md', 1, otherHash, false)];
  await syncFolder(remote, local, tracked, persist);
  assert.deepEqual(writes, [['notes/List.md', 2]]);
  // Changed here at the moment the bad version arrives: the same, without trying to read or merge what does not open.
  files.set('notes/Other.md', text('other, changed'));
  cloud = [entry('notes/List.md', 3, await hash(text('changed here')), false), entry('notes/Other.md', 2, otherHash, true)];
  await syncFolder(remote, local, tracked, persist);
  assert.deepEqual(writes.at(-1), ['notes/Other.md', 2]);
});

test('reading the changes feed in a shared space keeps a known file whose newest version does not open', async () => {
  const index = { cursor: 0, objects: { good: { path: 'notes/List.md', revision: 1, deleted: false, hash: 'h1' } }, pending: {} };
  const client = {
    listChanges: async () => ({ changes: [{ id: 'good', revision: 2 }, { id: 'new', revision: 1 }], cursor: 2, hasMore: false }),
    readManifest: async () => { throw new Error('Does not open'); },
  };
  const entries = await remoteFiles(client, index, { skipBad: () => false });
  assert.deepEqual(entries.map(({ path, revision, bad }) => [path, revision, bad]), [['notes/List.md', 2, true]]);
  assert.deepEqual(index.pending, {});
  assert.ok(!index.objects.new);
});

test('a note deleted forever reaches devices that were away as a deletion, and an old copy does not come back', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'jotdrop-sync-test-'));
  const enrollmentToken = randomToken(), app = await createCloudServer({ dataDir: directory, enrollmentToken });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = (await CloudClient.create({ url: `http://127.0.0.1:${app.port}`, enrollmentToken, deviceName: 'Browser' })).client;
  const other = await CloudClient.claim({ pairingCode: (await owner.makePairing('Desktop')).pairingCode });
  const a = device(owner), b = device(other);
  a.files.set('notes/Trash/Old.md', text('Old'));
  a.files.set('notes/Edited.md', text('Edited'));
  await a.sync();
  await b.sync();
  assert.ok(b.files.has('notes/Trash/Old.md') && b.files.has('notes/Edited.md'));

  // The web app deletes both forever: one straight from notes/Trash/, one already deleted. The desktop edits one meanwhile.
  const edited = await objectId(owner.credentials.vaultKey, 'notes/Edited.md');
  await owner.purge('notes/Trash/Old.md', 1);
  await owner.remove(edited, 1);
  await owner.purge('notes/Edited.md', 2);
  b.files.set('notes/Edited.md', text('Edited offline'));
  // No "tracked cloud object disappeared": the unchanged note goes, the edited one stays here next to an empty copy.
  const result = await b.sync();
  assert.deepEqual([result.deleted, result.conflicts, result.uploaded], [1, 1, 0]);
  assert.ok(!b.files.has('notes/Trash/Old.md'));
  assert.equal(decode(b.files.get('notes/Edited.md')), 'Edited offline');
  assert.equal(decode(b.files.get('notes/Edited.cloud-conflict-r3.md')), '');
  assert.equal((await a.sync()).deleted, 2);
  assert.equal(a.files.size, 0);
  // A device that lost its baselines and still has an old copy keeps it locally, and does not upload it.
  const c = device(other);
  c.files.set('notes/Trash/Old.md', text('Old'));
  assert.deepEqual([(await c.sync()).uploaded, c.files.has('notes/Trash/Old.md')], [0, true]);
  for (const path of ['notes/Trash/Old.md', 'notes/Edited.md']) {
    const read = await owner.read(await objectId(owner.credentials.vaultKey, path));
    assert.deepEqual([read.deleted, read.purged], [true, true]);
  }
});

// The brake on many deletions (design A10). A cloud in memory where every version stays, like the server's history,
// and devices with a folder in memory.
function brakeCloud() {
  const objects = new Map();
  const cloud = {
    objects,
    // Deletions and downloads the cloud still takes; after that the connection is gone.
    deletions: Infinity,
    downloads: Infinity,
    // The paths the cloud has as a file now.
    paths: () => [...objects].filter(([, object]) => !object.deleted).map(([path]) => path).sort(),
    device() {
      const files = new Map(), tracked = {}, seen = {};
      const local = {
        async list() { return new Map([...files].filter(([path]) => !isPreserved(path)).map(([path, bytes]) => [path, { size: bytes.length, modified: -1 }])); },
        async read(path) {
          if (!files.has(path)) throw new Error('Expected a local file');
          return files.get(path);
        },
        async compareAndSet(path, expected, replacement) {
          const actual = files.get(path);
          if ((actual === undefined) !== (expected === null) || (actual && decode(actual) !== decode(expected))) return false;
          if (replacement === null) files.delete(path); else files.set(path, replacement);
          return true;
        },
        async conflict(path, revision, bytes) { files.set(copyName(path, `.cloud-conflict-r${revision}`), bytes); },
      };
      const remote = {
        list: () => Promise.all([...objects].map(async ([path, object]) => ({ path, revision: object.revision, deleted: object.deleted, hash: await hash(object.bytes), bytes: async () => {
          if (--cloud.downloads < 0) throw new Error('Offline');
          return object.bytes;
        } }))),
        async write(path, bytes, baseRevision) {
          if ((objects.get(path)?.revision ?? 0) !== baseRevision) throw new Error('409');
          objects.set(path, { revision: baseRevision + 1, deleted: false, bytes });
          return { path, revision: baseRevision + 1, deleted: false, hash: await hash(bytes) };
        },
        async delete(path, baseRevision) {
          const old = objects.get(path);
          if (old.revision !== baseRevision) throw new Error('409');
          if (--cloud.deletions < 0) throw new Error('Offline');
          objects.set(path, { ...old, revision: baseRevision + 1, deleted: true });
          return { path, revision: baseRevision + 1, deleted: true, hash: await hash(old.bytes) };
        },
      };
      return { files, tracked, sync: (options = {}) => syncFolder(remote, local, tracked, async () => {}, { seen, ...options }) };
    },
  };
  return cloud;
}
const numbered = (count, folder = 'notes') => Array.from({ length: count }, (_, n) => `${folder}/Note ${String(n).padStart(3, '0')}.md`);
const photos = (count) => Array.from({ length: count }, (_, n) => `attachments/photo-${String(n).padStart(3, '0')}.jpg`);
// A phone that has these files and has synced them, with its cloud.
async function synced(paths) {
  const cloud = brakeCloud(), phone = cloud.device();
  for (const path of paths) phone.files.set(path, text(`Text of ${path}`));
  assert.equal((await phone.sync()).uploaded, paths.length);
  return { cloud, phone };
}
const still = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, skipped: [], missing: [] };
// What a sync reports as missing, and the person's answer to that.
const asked = (paths, revision = 1) => paths.map((path) => ({ path, revision }));
const answer = (missing, restore) => Object.fromEntries(missing.map(({ path, revision }) => [path, { revision, restore }]));

test('the brake on many deletions asks from 10 notes, from half of them or for all of them (the table of design A10)', () => {
  // [notes this device had, notes that would go, asks first]
  for (const [known, lost, asks] of [[20, 15, true], [300, 9, false], [300, 10, true], [8, 4, false], [8, 5, true], [3, 3, true], [3, 2, false], [1, 1, false],
    [2, 2, true], [2, 1, false], [9, 4, false], [10, 5, true], [11, 5, false], [300, 0, false], [0, 0, false]]) {
    assert.equal(asksFirst(lost, known, 0, 0), asks, `${lost} of ${known} notes`);
  }
  // The notes folder itself is gone: one lost note is enough. Nothing lost is nothing to ask.
  assert.equal(asksFirst(1, 300, 0, 0, true), true);
  assert.equal(asksFirst(0, 300, 0, 0, true), false);
  assert.equal(asksFirst(0, 300, 9, 9, true), false);
  // Attachments: 10 or more and at least half of them, so a note deleted forever with its photos does not ask.
  for (const [known, lost, asks] of [[20, 10, true], [21, 10, false], [9, 9, false], [300, 40, false], [10, 10, true], [12, 11, true]]) {
    assert.equal(asksFirst(0, 50, lost, known), asks, `${lost} of ${known} attachments`);
  }
});

test('a sync that would delete many notes in the cloud deletes none of them and names them', async () => {
  for (const [known, lost, asks] of [[20, 15, true], [300, 9, false], [300, 10, true], [8, 4, false], [8, 5, true], [3, 3, true], [3, 2, false], [1, 1, false]]) {
    const paths = numbered(known), { cloud, phone } = await synced(paths);
    for (const path of paths.slice(0, lost)) phone.files.delete(path);
    const result = await phone.sync();
    if (asks) {
      assert.deepEqual(result, { ...still, missing: asked(paths.slice(0, lost)) }, `${lost} of ${known}`);
      assert.deepEqual(cloud.paths(), paths, `${lost} of ${known}: nothing is deleted in the cloud`);
    } else {
      assert.deepEqual(result, { ...still, deleted: lost }, `${lost} of ${known}`);
      assert.deepEqual(cloud.paths(), paths.slice(lost), `${lost} of ${known}`);
    }
  }
  // What was deleted before is no note of this device any more: 4 of 8 go, and then the 4 that are left are all of them.
  const eight = numbered(8), { cloud, phone } = await synced(eight);
  for (const path of eight.slice(0, 4)) phone.files.delete(path);
  assert.deepEqual(await phone.sync(), { ...still, deleted: 4 });
  for (const path of eight.slice(4)) phone.files.delete(path);
  assert.deepEqual(await phone.sync(), { ...still, missing: asked(eight.slice(4)) });
  assert.deepEqual(cloud.paths(), eight.slice(4));
  // The trash is not counted either: 3 notes next to a trash with 5, and all 3 are gone.
  const trash = await synced([...numbered(3), ...numbered(5, 'notes/Trash')]);
  for (const path of numbered(3)) trash.phone.files.delete(path);
  assert.deepEqual(await trash.phone.sync(), { ...still, missing: asked(numbered(3)) });
});

test('a phone that looks in a new, empty notes folder deletes nothing in the cloud', async () => {
  const paths = [...photos(3), 'notes/Archive/Old.md', ...numbered(20), 'notes/Trash/Gone.md'];
  const { cloud, phone } = await synced(paths), desktop = cloud.device();
  assert.equal((await desktop.sync()).downloaded, paths.length);
  // The row of the table: 15 of the 20 notes are not in the folder the phone looks in now.
  const gone = numbered(20).slice(0, 15);
  for (const path of gone) phone.files.delete(path);
  assert.deepEqual(await phone.sync(), { ...still, missing: asked(gone) });
  // The folder is empty altogether: everything waits, also the photos and what was in the trash.
  phone.files.clear();
  assert.deepEqual(await phone.sync(), { ...still, missing: asked(paths) });
  assert.deepEqual(cloud.paths(), paths);
  // Waiting costs nothing: a later sync says the same, nothing was saved about it, and the other device keeps everything.
  assert.deepEqual(await phone.sync(), { ...still, missing: asked(paths) });
  assert.ok(Object.values(phone.tracked).every((base) => base.revision === 1 && !base.deleted));
  assert.deepEqual(await desktop.sync(), still);
  assert.equal(desktop.files.size, paths.length);
});

test('with the notes folder itself gone one missing note is enough to ask', async () => {
  const one = await synced(numbered(1));
  one.phone.files.clear();
  assert.deepEqual(await one.phone.sync({ folderMissing: true }), { ...still, missing: asked(numbered(1)) });
  assert.deepEqual(one.cloud.paths(), numbered(1));
  // Without that it is one note deleted here, as before.
  assert.deepEqual(await one.phone.sync(), { ...still, deleted: 1 });
  // One of 300, with the folder gone: also asked.
  const many = await synced(numbered(300));
  many.phone.files.delete(numbered(300)[7]);
  assert.deepEqual(await many.phone.sync({ folderMissing: true }), { ...still, missing: asked([numbered(300)[7]]) });
});

test('"put them back" downloads the missing notes again; "delete them in the cloud too" deletes exactly those', async () => {
  const paths = numbered(20), gone = paths.slice(0, 15);
  {
    const { cloud, phone } = await synced(paths);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    assert.deepEqual(await phone.sync({ answers: answer(missing, true) }), { ...still, downloaded: 15 });
    assert.deepEqual([...phone.files.keys()].sort(), paths);
    assert.equal(decode(phone.files.get(gone[3])), `Text of ${gone[3]}`);
    assert.ok([...cloud.objects.values()].every((object) => object.revision === 1 && !object.deleted), 'Nothing changed in the cloud');
    assert.deepEqual(await phone.sync(), still);
  }
  {
    const { cloud, phone } = await synced(paths), desktop = cloud.device();
    await desktop.sync();
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    assert.deepEqual(missing, asked(gone));
    assert.deepEqual(await phone.sync({ answers: answer(missing, false) }), { ...still, deleted: 15 });
    assert.deepEqual(cloud.paths(), paths.slice(15));
    assert.deepEqual(await phone.sync(), still);
    // What the cloud deleted goes from the other devices as before (the question the other way is a later phase).
    assert.deepEqual(await desktop.sync(), { ...still, deleted: 15 });
    assert.deepEqual([...desktop.files.keys()].sort(), paths.slice(15));
  }
});

test('an answer counts for the cloud version it was about, while the note is still gone, and once', async () => {
  const paths = numbered(20), gone = paths.slice(0, 15);
  for (const restore of [false, true]) {
    const { cloud, phone } = await synced(paths), desktop = cloud.device();
    await desktop.sync();
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    // Meanwhile the desktop changes one of them, and one is back on the phone with a change.
    desktop.files.set(gone[0], text('Changed on the desktop'));
    await desktop.sync();
    phone.files.set(gone[1], text('Back, and changed'));
    const result = await phone.sync({ answers: answer(missing, restore) });
    // The other 13 follow the answer. The changed one is deleted here and changed there, a conflict as before; the one that is back goes up.
    assert.deepEqual(result, { ...still, uploaded: 1, conflicts: 1, ...(restore ? { downloaded: 13 } : { deleted: 13 }) });
    assert.equal(decode(cloud.objects.get(gone[0]).bytes), 'Changed on the desktop');
    assert.equal(cloud.objects.get(gone[0]).deleted, false);
    assert.equal(decode(cloud.objects.get(gone[1]).bytes), 'Back, and changed');
    assert.ok(!phone.files.has(gone[0]) && decode(phone.files.get(copyName(gone[0], '.cloud-conflict-r2'))) === 'Changed on the desktop');
    assert.deepEqual(cloud.paths(), restore ? paths : [gone[0], gone[1], ...paths.slice(15)]);
  }
  // An answer with another version, for a note that is here, or without a yes or a no, changes nothing; no answer is kept.
  const { cloud, phone } = await synced(paths);
  for (const path of gone) phone.files.delete(path);
  const stale = Object.fromEntries(gone.map((path) => [path, { revision: 2, restore: false }]));
  assert.deepEqual(await phone.sync({ answers: { ...stale, [paths[19]]: { revision: 1, restore: false } } }), { ...still, missing: asked(gone) });
  assert.deepEqual(await phone.sync({ answers: Object.fromEntries(gone.map((path) => [path, { revision: 1 }])) }), { ...still, missing: asked(gone) });
  assert.deepEqual(cloud.paths(), paths);
  assert.ok(phone.files.has(paths[19]));
  // An answer to delete a note this device never had deletes nothing: the note comes down like any new note.
  {
    const fresh = await synced(paths), desktop = fresh.cloud.device();
    desktop.files.set('notes/From the desktop.md', text('New on the desktop'));
    await desktop.sync();
    assert.deepEqual(await fresh.phone.sync({ answers: { 'notes/From the desktop.md': { revision: 1, restore: false } } }), { ...still, downloaded: 1 });
    assert.equal(fresh.cloud.objects.get('notes/From the desktop.md').deleted, false);
  }
  // A note that is gone here and changed elsewhere was never asked about: an answer that names the new version leaves it a conflict.
  {
    const changed = await synced(paths), desktop = changed.cloud.device();
    await desktop.sync();
    desktop.files.set(paths[0], text('Changed on the desktop'));
    await desktop.sync();
    changed.phone.files.delete(paths[0]);
    for (const restore of [true, false]) assert.deepEqual(await changed.phone.sync({ answers: { [paths[0]]: { revision: 2, restore } } }), { ...still, conflicts: 1 });
    assert.ok(!changed.phone.files.has(paths[0]) && !changed.cloud.objects.get(paths[0]).deleted);
  }
  // The connection drops after 3 of the 15 deletions: the next sync asks again for the 12 that are left.
  const { missing } = await phone.sync();
  cloud.deletions = 3;
  await assert.rejects(phone.sync({ answers: answer(missing, false) }), /Offline/);
  cloud.deletions = Infinity;
  assert.deepEqual(await phone.sync(), { ...still, missing: asked(gone.slice(3)) });
  assert.deepEqual(cloud.paths(), paths.slice(3));
});

test('what a sync has already deleted is no note of this device any more: the notes that are left are all there are', async () => {
  const paths = numbered(20), gone = paths.slice(0, 15), rest = paths.slice(15);
  // The answer "delete 15" comes when the other 5 are gone as well: the 15 go, and the 5 are all that is left, so they wait.
  {
    const { cloud, phone } = await synced(paths);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    for (const path of rest) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ answers: answer(missing, false) }), { ...still, deleted: 15, missing: asked(rest) });
    assert.deepEqual(cloud.paths(), rest);
  }
  // With "put them back" the phone has 20 notes again, and 5 of 20 gone is an ordinary deletion.
  {
    const { cloud, phone } = await synced(paths);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    for (const path of rest) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ answers: answer(missing, true) }), { ...still, downloaded: 15, deleted: 5 });
    assert.deepEqual(cloud.paths(), gone);
  }
  // Another device deleted 15, and here the 5 that are left are gone: the 15 go from this phone, the 5 wait.
  {
    const { cloud, phone } = await synced(paths), desktop = cloud.device();
    await desktop.sync();
    for (const path of gone) desktop.files.delete(path);
    await desktop.sync({ answers: answer((await desktop.sync()).missing, false) });
    assert.deepEqual(cloud.paths(), rest);
    for (const path of rest) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, deleted: 15, missing: asked(rest) });
    assert.deepEqual(cloud.paths(), rest);
    assert.equal(phone.files.size, 0);
  }
});

test('moving notes to the trash, the archive or another folder, and emptying the trash, never asks', async () => {
  const move = (phone, from, to) => { phone.files.set(to, phone.files.get(from)); phone.files.delete(from); };
  // 12 notes to the trash and 12 to the archive in one sync.
  {
    const paths = numbered(30), { cloud, phone } = await synced(paths);
    for (const [n, path] of paths.slice(0, 12).entries()) move(phone, path, `notes/Trash/Thrown ${n}.md`);
    for (const [n, path] of paths.slice(12, 24).entries()) move(phone, path, `notes/Archive/Kept ${n}.md`);
    assert.deepEqual(await phone.sync(), { ...still, uploaded: 24, deleted: 24 });
    assert.equal(cloud.paths().length, 30);
    assert.deepEqual(await phone.sync(), still);
  }
  // What moved does not count towards the limit: 12 notes to the trash and 4 others gone is 4 lost, not 16.
  {
    const paths = numbered(30), { cloud, phone } = await synced(paths);
    for (const [n, path] of paths.slice(0, 12).entries()) move(phone, path, `notes/Trash/Thrown ${n}.md`);
    for (const path of paths.slice(12, 16)) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, uploaded: 12, deleted: 16 });
    assert.equal(cloud.paths().length, 26);
  }
  // 30 notes to another folder inside the notes folder.
  {
    const paths = numbered(40), { cloud, phone } = await synced(paths);
    for (const path of paths.slice(0, 30)) move(phone, path, path.replace('notes/', 'notes/Projects/'));
    assert.deepEqual(await phone.sync(), { ...still, uploaded: 30, deleted: 30 });
    assert.deepEqual(cloud.paths(), [...paths.slice(30), ...numbered(30, 'notes/Projects')].sort());
  }
  // A trash with 30 notes emptied, next to 4 notes: what was in the trash was thrown away before.
  {
    const paths = [...numbered(4), ...numbered(30, 'notes/Trash')], { cloud, phone } = await synced(paths);
    for (const path of numbered(30, 'notes/Trash')) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, deleted: 30 });
    assert.deepEqual(cloud.paths(), numbered(4));
  }
  // The move was cut off after the new places went up: the next sync still sees a move, not a loss.
  {
    const paths = numbered(20), { cloud, phone } = await synced(paths);
    for (const path of paths.slice(0, 12)) move(phone, path, path.replace('notes/', 'notes/Trash/'));
    cloud.deletions = 0;
    await assert.rejects(phone.sync(), /Offline/);
    cloud.deletions = Infinity;
    assert.deepEqual(await phone.sync(), { ...still, deleted: 12 });
  }
});

test('while many notes wait, the rest of the sync goes on: new and changed notes, moves, and what the cloud brings', async () => {
  const paths = numbered(20), { cloud, phone } = await synced(paths), desktop = cloud.device();
  await desktop.sync();
  desktop.files.set('notes/From the desktop.md', text('New on the desktop'));
  desktop.files.set(paths[19], text('Changed on the desktop'));
  desktop.files.delete(paths[17]);
  await desktop.sync();
  for (const path of paths.slice(0, 12)) phone.files.delete(path);
  phone.files.set('notes/Archive/Moved.md', phone.files.get(paths[12]));
  phone.files.delete(paths[12]);
  phone.files.set('notes/New on the phone.md', text('New on the phone'));
  phone.files.set(paths[18], text('Changed on the phone'));
  // Up: the moved note's new place, the new note and the changed one. Down: the desktop's new and changed note.
  // Deleted: the moved note's old place in the cloud, and here the note the desktop deleted.
  assert.deepEqual(await phone.sync(), { uploaded: 3, downloaded: 2, deleted: 2, conflicts: 0, skipped: [], missing: asked(paths.slice(0, 12)) });
  assert.equal(decode(phone.files.get(paths[19])), 'Changed on the desktop');
  assert.ok(!phone.files.has(paths[17]));
  assert.equal(decode(cloud.objects.get(paths[18]).bytes), 'Changed on the phone');
  assert.ok(cloud.objects.get(paths[12]).deleted && !cloud.objects.get('notes/Archive/Moved.md').deleted);
  for (const path of paths.slice(0, 12)) assert.equal(cloud.objects.get(path).deleted, false, path);
  // The files are back, like a memory card put in again: the question is gone by itself.
  for (const path of paths.slice(0, 12)) phone.files.set(path, text(`Text of ${path}`));
  assert.deepEqual(await phone.sync(), still);
});

test('attachments wait along with many missing notes, and on their own only from 10 that are at least half of them', async () => {
  // A note deleted forever takes its 9 photos along, most of the photos there are: no question.
  {
    const { cloud, phone } = await synced([...photos(12), ...numbered(3), 'notes/Trash/Trip.md']);
    for (const path of [...photos(9), 'notes/Trash/Trip.md']) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, deleted: 10 });
    assert.deepEqual(cloud.paths(), [...photos(12).slice(9), ...numbered(3)]);
  }
  // 10 of 21 photos is under half: no question. 10 of 20 is asked.
  {
    const { phone } = await synced([...photos(21), ...numbered(3)]);
    for (const path of photos(10)) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, deleted: 10 });
  }
  {
    const paths = [...photos(20), ...numbered(3)], { cloud, phone } = await synced(paths);
    for (const path of photos(10)) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, missing: asked(photos(10)) });
    assert.deepEqual(cloud.paths(), paths);
  }
  // 20 photos renamed: their content is still here, so that is no loss.
  {
    const { phone } = await synced([...photos(20), ...numbered(3)]);
    for (const path of photos(20)) { phone.files.set(path.replace('photo-', 'picture-'), phone.files.get(path)); phone.files.delete(path); }
    assert.deepEqual(await phone.sync(), { ...still, uploaded: 20, deleted: 20 });
  }
  // 2 of 8 photos and a note from the trash would go without a question, but 10 notes are missing too: they wait along.
  {
    const paths = [...photos(8), ...numbered(20), 'notes/Trash/Old.md'], { cloud, phone } = await synced(paths);
    const gone = [...photos(2), ...numbered(20).slice(0, 10), 'notes/Trash/Old.md'];
    for (const path of gone) phone.files.delete(path);
    assert.deepEqual(await phone.sync(), { ...still, missing: asked(gone) });
    assert.deepEqual(cloud.paths(), paths);
    // With 9 notes missing nothing waits.
    phone.files.set(numbered(20)[9], text(`Text of ${numbered(20)[9]}`));
    assert.deepEqual(await phone.sync(), { ...still, deleted: 12 });
  }
});

test('a group counts on its own: 12 of its 15 notes thrown away at once is asked, and "delete" removes them for everyone', async () => {
  // A group's folder syncs with the group's own cloud, and its trash is outside that folder: a note thrown away is gone from it.
  const paths = numbered(15), { cloud, phone } = await synced(paths), member = cloud.device();
  await member.sync();
  for (const path of paths.slice(0, 12)) phone.files.delete(path);
  const { missing, deleted } = await phone.sync();
  assert.deepEqual([missing, deleted], [asked(paths.slice(0, 12)), 0]);
  assert.deepEqual(await member.sync(), still);
  assert.deepEqual(await phone.sync({ answers: answer(missing, false) }), { ...still, deleted: 12 });
  assert.deepEqual(await member.sync(), { ...still, deleted: 12 });
  assert.deepEqual([...member.files.keys()].sort(), paths.slice(12));
});

test('what an open question asked about waits for its answer, whatever is left of it', async () => {
  // 40 photos are gone at once, next to 3 notes. "Put them back" is cut off after 25: the 15 that are left are under the
  // limit for attachments by themselves. Without the open question they are deleted in the cloud after all.
  for (const open of [true, false]) {
    const paths = [...photos(40), ...numbered(3)], { cloud, phone } = await synced(paths);
    for (const path of photos(40)) phone.files.delete(path);
    const { missing } = await phone.sync();
    assert.deepEqual(missing, asked(photos(40)));
    cloud.downloads = 25;
    await assert.rejects(phone.sync({ answers: answer(missing, true), asked: missing }), /Offline/);
    cloud.downloads = Infinity;
    assert.deepEqual([phone.files.size, cloud.paths()], [28, paths], '25 are back, nothing is deleted');
    const left = photos(40).slice(25);
    if (open) {
      assert.deepEqual(await phone.sync({ asked: missing }), { ...still, missing: asked(left) });
      assert.deepEqual(cloud.paths(), paths);
      // The answer once more finishes it, and then nothing is open.
      assert.deepEqual(await phone.sync({ answers: answer(asked(left), true), asked: asked(left) }), { ...still, downloaded: 15 });
      assert.deepEqual(await phone.sync(), still);
    } else {
      assert.deepEqual(await phone.sync(), { ...still, deleted: 15 });
      assert.deepEqual(cloud.paths(), [...photos(40).slice(0, 25), ...numbered(3)]);
    }
  }
  // The same with what was in the trash: everything is gone, the 20 notes come back and the 6 from the trash are left.
  for (const open of [true, false]) {
    const trash = numbered(6, 'notes/Trash'), paths = [...numbered(20), ...trash], { cloud, phone } = await synced(paths);
    phone.files.clear();
    const { missing } = await phone.sync();
    assert.deepEqual(missing, asked(paths));
    cloud.downloads = 20;
    await assert.rejects(phone.sync({ answers: answer(missing, true), asked: missing }), /Offline/);
    cloud.downloads = Infinity;
    assert.deepEqual([...phone.files.keys()].sort(), numbered(20));
    if (open) assert.deepEqual([await phone.sync({ asked: missing }), cloud.paths()], [{ ...still, missing: asked(trash) }, paths]);
    else assert.deepEqual([await phone.sync(), cloud.paths()], [{ ...still, deleted: 6 }, numbered(20)]);
  }
  // 5 of 8 notes waited and 3 came back by themselves: the 2 that are left still wait, also after many syncs.
  {
    const paths = numbered(8), { cloud, phone } = await synced(paths);
    for (const path of paths.slice(0, 5)) phone.files.delete(path);
    const { missing } = await phone.sync();
    for (const path of paths.slice(0, 3)) phone.files.set(path, text(`Text of ${path}`));
    const second = await phone.sync({ asked: missing });
    assert.deepEqual(second, { ...still, missing: asked(paths.slice(3, 5)) });
    assert.deepEqual(await phone.sync({ asked: second.missing }), second);
    assert.deepEqual(cloud.paths(), paths);
    // All of them back: the question is gone by itself, and one note deleted after that is an ordinary deletion again.
    for (const path of paths.slice(3, 5)) phone.files.set(path, text(`Text of ${path}`));
    assert.deepEqual(await phone.sync({ asked: second.missing }), still);
    phone.files.delete(paths[7]);
    assert.deepEqual(await phone.sync(), { ...still, deleted: 1 });
  }
  // The question is about a cloud version. A file that waits under another version than the question named is a new loss.
  {
    const trash = numbered(3, 'notes/Trash'), paths = [...numbered(20), ...trash], { cloud, phone } = await synced(paths);
    for (const path of trash) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ asked: asked(trash) }), { ...still, missing: asked(trash) });
    assert.deepEqual(await phone.sync({ asked: asked(trash, 2) }), { ...still, deleted: 3 });
    assert.deepEqual(cloud.paths(), numbered(20));
    // And a note like that is counted as the new loss it is: with a question open, one is enough.
    phone.files.delete(numbered(20)[0]);
    assert.deepEqual(await phone.sync({ asked: asked([numbered(20)[0]], 2) }), { ...still, missing: asked([numbered(20)[0]]) });
    assert.deepEqual(cloud.paths(), numbered(20));
  }
  // A file the question is about whose content is here again under another name was moved: its old place goes as always.
  {
    const paths = numbered(20), gone = paths.slice(0, 15), { cloud, phone } = await synced(paths);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    phone.files.set('notes/Archive/Back.md', text(`Text of ${gone[0]}`));
    assert.deepEqual(await phone.sync({ asked: missing }), { ...still, uploaded: 1, deleted: 1, missing: asked(gone.slice(1)) });
    assert.ok(cloud.objects.get(gone[0]).deleted && !cloud.objects.get('notes/Archive/Back.md').deleted);
  }
});

test('while a question is open one more lost note is enough, an attachment always joins it, and the trash goes on', async () => {
  const paths = [...photos(8), ...numbered(20), ...numbered(5, 'notes/Trash')], gone = numbered(20).slice(0, 15);
  const waiting = async () => {
    const { cloud, phone } = await synced(paths);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    assert.deepEqual(missing, asked(gone));
    return { cloud, phone, missing };
  };
  // The trash is emptied, and a note deleted forever takes its 2 photos along. The notes from the trash were thrown
  // away before, so they go on. The photos join the question: the app drops a photo that no note on this device uses,
  // and a note that is missing may be the one that does.
  {
    const { cloud, phone, missing } = await waiting();
    for (const path of [...numbered(5, 'notes/Trash'), ...photos(2)]) phone.files.delete(path);
    const second = await phone.sync({ asked: missing });
    assert.deepEqual(second, { ...still, deleted: 5, missing: asked([...photos(2), ...gone]) });
    assert.deepEqual(cloud.paths(), [...photos(8), ...numbered(20)]);
    // They wait on, and "put them back" brings the photos back with the notes.
    assert.deepEqual(await phone.sync({ asked: second.missing }), { ...still, missing: second.missing });
    assert.deepEqual(await phone.sync({ answers: answer(second.missing, true), asked: second.missing }), { ...still, downloaded: 17 });
    assert.deepEqual([...phone.files.keys()].sort(), [...photos(8), ...numbered(20)]);
  }
  // One more note is gone: it joins the question, and what would go with it in that sync waits along.
  {
    const { cloud, phone, missing } = await waiting();
    for (const path of [photos(1)[0], numbered(20)[19], 'notes/Trash/Note 000.md']) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ asked: missing }), { ...still, missing: asked([photos(1)[0], ...gone, numbered(20)[19], 'notes/Trash/Note 000.md']) });
    assert.deepEqual(cloud.paths(), paths);
  }
  // An attachment gone meanwhile always joins the question, also a single one.
  {
    const { cloud, phone, missing } = await waiting();
    phone.files.delete(photos(1)[0]);
    assert.deepEqual(await phone.sync({ asked: missing }), { ...still, missing: asked([photos(1)[0], ...gone]) });
    assert.deepEqual(cloud.paths(), paths);
  }
  // 30 of 40 photos are gone, and then the last 10: counted by themselves those are under the limit for attachments.
  {
    const all = [...photos(40), ...numbered(3)], { cloud, phone } = await synced(all);
    for (const path of photos(30)) phone.files.delete(path);
    const { missing } = await phone.sync();
    assert.deepEqual(missing, asked(photos(30)));
    for (const path of photos(40).slice(30)) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ asked: missing }), { ...still, missing: asked(photos(40)) });
    assert.deepEqual(cloud.paths(), all);
  }
  // At the limit for attachments the brake asks by itself, as it does without a question, and then an emptied trash
  // waits too: with 10 of 20 photos the trash waits, with 9 of 20 it goes on.
  for (const count of [10, 9]) {
    const trash = numbered(5, 'notes/Trash'), many = [...photos(20), ...numbered(20), ...trash], { cloud, phone } = await synced(many);
    for (const path of gone) phone.files.delete(path);
    const { missing } = await phone.sync();
    for (const path of [...photos(count), ...trash]) phone.files.delete(path);
    const second = await phone.sync({ asked: missing });
    if (count === 10) assert.deepEqual([second, cloud.paths()], [{ ...still, missing: asked([...photos(10), ...gone, ...trash]) }, many]);
    else assert.deepEqual([second, cloud.paths()], [{ ...still, deleted: 5, missing: asked([...photos(9), ...gone]) }, [...photos(20), ...numbered(20)]]);
  }
  // Three more notes went missing after the window opened, and the answer is "delete": those three were never shown.
  // Without the open question they are 3 of the 5 notes that are left, under the limit, and go too.
  for (const open of [true, false]) {
    const { cloud, phone, missing } = await waiting();
    const later = numbered(20).slice(15, 18);
    for (const path of later) phone.files.delete(path);
    const result = await phone.sync({ answers: answer(missing, false), ...(open ? { asked: missing } : {}) });
    const notes = cloud.paths().filter((path) => path.startsWith('notes/Note'));
    if (open) assert.deepEqual([result, notes], [{ ...still, deleted: 15, missing: asked(later) }, numbered(20).slice(15)]);
    else assert.deepEqual([result, notes], [{ ...still, deleted: 18 }, numbered(20).slice(18)]);
  }
  // "Put them back" while 2 photos went missing after the window opened: the notes come back, and the photos, never
  // shown, wait for an answer of their own.
  {
    const { cloud, phone, missing } = await waiting();
    for (const path of photos(2)) phone.files.delete(path);
    assert.deepEqual(await phone.sync({ answers: answer(missing, true), asked: missing }), { ...still, downloaded: 15, missing: asked(photos(2)) });
    assert.deepEqual(cloud.paths(), paths);
    // That answer is "delete": then they go.
    assert.deepEqual(await phone.sync({ answers: answer(asked(photos(2)), false), asked: asked(photos(2)) }), { ...still, deleted: 2 });
    assert.deepEqual(cloud.paths(), paths.filter((path) => !photos(2).includes(path)));
  }
});

test('600 random scenarios follow the rule in the words of the design; the Android check runs the same ones', async () => {
  // The same numbers in both languages: this generator stays exact in a JavaScript number and in a Long.
  let seed = 20261129;
  const next = (below) => { seed = seed * 48271 % 2147483647; return seed % below; };
  const movedName = (path) => `${path.slice(0, path.lastIndexOf('/'))}/moved-${path.slice(path.lastIndexOf('/') + 1)}`;
  // A second generator for what happens while a question is open, so the first one draws what it always drew.
  let later = 20261130;
  const again = (below) => { later = later * 48271 % 2147483647; return later % below; };
  let askedRounds = 0, vanishedTotal = 0, openRounds = 0, joinedRounds = 0, waitingTotal = 0;
  for (let round = 0; round < 600; round++) {
    const notes = 1 + next(24), trash = next(6), pictures = next(26);
    const all = [...Array.from({ length: pictures }, (_, n) => `attachments/P${n}.jpg`), ...Array.from({ length: notes }, (_, n) => `notes/${n % 3 === 0 ? 'Archive/' : ''}N${n}.md`),
      ...Array.from({ length: trash }, (_, n) => `notes/Trash/T${n}.md`)].sort();
    const { cloud, phone } = await synced(all);
    // Each file stays, vanishes, or moves: then its content is still on the phone under another name.
    const vanished = [], moved = [];
    for (const path of all) {
      const what = next(10);
      if (what < round % 5) { phone.files.delete(path); vanished.push(path); }
      else if (what === 5) { phone.files.set(movedName(path), phone.files.get(path)); phone.files.delete(path); moved.push(path); }
    }
    const folderMissing = next(8) === 0;
    // The rule: what vanished is lost, what moved is not, and the trash is counted nowhere.
    const isNote = (path) => path.startsWith('notes/') && !path.startsWith('notes/Trash/');
    const lostNotes = vanished.filter(isNote).length, lostPictures = vanished.filter((path) => path.startsWith('attachments/')).length;
    const asks = lostNotes >= 10 || (lostNotes >= 5 && lostNotes * 2 >= notes) || (notes >= 2 && lostNotes === notes) || (folderMissing && lostNotes >= 1) || (lostPictures >= 10 && lostPictures * 2 >= pictures);
    const result = await phone.sync({ folderMissing });
    assert.deepEqual(result, { ...still, uploaded: moved.length, deleted: moved.length + (asks ? 0 : vanished.length), missing: asks ? asked(vanished) : [] }, `round ${round}`);
    assert.deepEqual(cloud.paths(), [...all.filter((path) => !moved.includes(path) && (asks || !vanished.includes(path))), ...moved.map(movedName)].sort(), `round ${round}`);
    if (asks && round % 2 === 0) {
      const restore = round % 4 === 0;
      assert.deepEqual(await phone.sync({ answers: answer(result.missing, restore) }), { ...still, ...(restore ? { downloaded: vanished.length } : { deleted: vanished.length }) }, `round ${round}`);
      assert.ok(vanished.every((path) => phone.files.has(path) === restore && cloud.objects.get(path).deleted === !restore), `round ${round}`);
    }
    if (asks && round % 2 === 1) {
      // The question stays open: of what waits some comes back by itself, and of the rest some vanishes meanwhile.
      const back = [], more = [];
      for (const path of all) {
        if (moved.includes(path)) continue;
        const what = again(10);
        if (vanished.includes(path)) { if (what < 3) { phone.files.set(path, text(`Text of ${path}`)); back.push(path); } }
        else if (what < round % 3) { phone.files.delete(path); more.push(path); }
      }
      // The rule: what the question asked about waits. Of what is gone since, an attachment always joins it. One note
      // is enough for all of it to wait, and so is the limit for attachments; if not, the notes from the trash go on.
      const morePictures = more.filter((path) => path.startsWith('attachments/')).length;
      const joins = more.some(isNote) || (morePictures >= 10 && morePictures * 2 >= pictures);
      const stays = (path) => joins || path.startsWith('attachments/');
      const waits = all.filter((path) => (vanished.includes(path) && !back.includes(path)) || (more.includes(path) && stays(path)));
      const second = await phone.sync({ asked: result.missing });
      assert.deepEqual(second, { ...still, deleted: more.filter((path) => !stays(path)).length, missing: asked(waits) }, `round ${round}, the question open`);
      assert.deepEqual(cloud.paths(), [...all.filter((path) => !moved.includes(path) && (!more.includes(path) || stays(path))), ...moved.map(movedName)].sort(), `round ${round}, the question open`);
      // The answer for everything that waits now ends it.
      const restore = round % 4 === 1;
      assert.deepEqual(await phone.sync({ answers: answer(second.missing, restore), asked: second.missing }), { ...still, ...(restore ? { downloaded: waits.length } : { deleted: waits.length }) }, `round ${round}, the answer`);
      assert.deepEqual(await phone.sync(), still, `round ${round}, after the answer`);
      openRounds++;
      if (joins) joinedRounds++;
      waitingTotal += waits.length;
    }
    if (asks) askedRounds++;
    vanishedTotal += vanished.length;
  }
  // The Android check counts the same numbers: both engines saw the same scenarios and decided the same.
  assert.deepEqual([askedRounds, vanishedTotal], [85, 3247]);
  assert.deepEqual([openRounds, joinedRounds, waitingTotal], [44, 22, 358]);
});
