import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import Module from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { setPlusUntil } from './set-plus.mjs';
import { CloudClient } from './shared/client.mjs';
import { accountInfo, cancelRestart, confirmLogin, confirmSignup, logIn, providerSignUp, signUp, startOver, startReset } from './shared/account.mjs';
import { bytesToBase64, encryptEnvelope, objectId, randomToken } from './shared/crypto.mjs';
import { acceptInvite, createSpace, makeInvite, readInvite, removeMember, replaceSpace, spaceClient, spaceDetails } from './shared/spaces.mjs';
import { remoteFiles } from './shared/sync.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Obsidian's requestUrl answers every status without throwing, like `throw: false`. A test can hold an answer with `afterRequest`.
const obsidian = `
export class Modal { open() { globalThis.opened?.push(this); } }; export class Notice { constructor(message) { this.message = message; globalThis.notices?.push(message); } hide() { globalThis.hiddenNotices?.push(this.message); } }; export class Setting {}; export class ButtonComponent {}; export class FileSystemAdapter {};
export class TFile { static [Symbol.hasInstance](value) { return value?.isTestFile === true; } };
export const Platform = { isWin: true };
export const normalizePath = (p) => p.replace(/\\\\/g, '/').replace(/\\/+/g, '/');
export const getLanguage = () => 'en';
export const getFrontMatterInfo = (content) => { const match = /^---\\n([\\s\\S]*?)\\n---\\n/.exec(content); return { exists: !!match, frontmatter: match ? match[1] : '' }; };
export const parseYaml = (text) => globalThis.readFields(text);
export async function requestUrl({ url, method, headers, body }) {
  const response = await fetch(url, { method, headers, body });
  const arrayBuffer = await response.arrayBuffer();
  await globalThis.afterRequest?.(url);
  return { status: response.status, headers: Object.fromEntries(response.headers), arrayBuffer };
}`;
const bundle = await build({ stdin: { contents: 'export * from "./src/cloud.ts"; export { Labels } from "./src/labelList.ts"; export { deleteLabel, removeLabel, renameLabel } from "./src/labelManager.ts";', resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, plugins: [{ name: 'mock-obsidian', setup(builder) {
  builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'test' }));
  builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: obsidian }));
} }] });
const loaded = new Module(join(root, 'cloud/plugin-test-bundle.cjs'));
loaded.filename = join(root, 'cloud/plugin-test-bundle.cjs');
loaded._compile(bundle.outputFiles[0].text, loaded.filename);
const { CloudController, HOLD_STATUS, spareCopies, Labels, deleteLabel, removeLabel, renameLabel } = loaded.exports;
globalThis.window ??= globalThis;

const text = (value) => new TextEncoder().encode(value);
const decode = (value) => new TextDecoder().decode(value);
// Frontmatter in these tests: one "key: value" per line, a value that is JSON (a list of labels) read as such.
const readValue = (value) => { try { return JSON.parse(value); } catch { return value; } };
globalThis.readFields = (block) => Object.fromEntries(block.split('\n').filter((line) => line.includes(':')).map((line) => [line.slice(0, line.indexOf(':')), readValue(line.slice(line.indexOf(':') + 2))]));
const frontmatterOf = (content) => { const match = /^---\n([\s\S]*?)\n---\n/.exec(content); return match ? globalThis.readFields(match[1]) : {}; };

// A vault in memory with the parts of Obsidian's API the cloud uses.
function vault() {
  const files = new Map(), folders = new Set(['']), trashed = [];
  const parentOf = (path) => path.split('/').slice(0, -1).join('/');
  const addParents = (path) => { for (let parent = parentOf(path); parent; parent = parentOf(parent)) folders.add(parent); };
  // Like Obsidian's stat: each new content is a new array, so its identity stands in for a modification time.
  const times = new WeakMap();
  let clock = 0;
  const stat = (path) => {
    const bytes = files.get(path);
    if (!times.has(bytes)) times.set(bytes, ++clock);
    return { type: 'file', size: bytes.length, mtime: times.get(bytes) };
  };
  const file = (path) => (files.has(path) ? { path, name: path.split('/').pop(), basename: path.split('/').pop().replace(/\.[^.]*$/, ''), extension: path.split('.').pop(), isTestFile: true, stat: stat(path) } : null);
  // Obsidian's metadata cache, which can lag behind a file: a test puts the frontmatter it still shows in `stale`.
  const stale = new Map();
  const plugin = {
    settings: { notesFolder: 'Mini Notes', archiveFolder: 'Mini Notes/Archive', cloudServer: '', localLabels: [] },
    async saveSettings() {},
    // The label list of the vault (src/labelList.ts); a test that is about labels puts in the real one.
    labels: { async keep() {} },
    resolveAssetsFolder: () => 'Mini Notes/.attachments',
    // The once-a-day check of the shared AI key (Ask JotDrop): nothing to say in these tests.
    aiKeys: { async daily() { return null; } },
    refreshViews() {},
    addCommand() {}, registerEvent() {}, registerInterval() {}, registerDomEvent() {},
    app: {
      // The Sync core plugin is on by default without a remote vault, as in a fresh vault.
      internalPlugins: { plugins: { sync: { enabled: true, instance: { vaultId: null } } } },
      workspace: { onLayoutReady() {} },
      fileManager: {
        async trashFile(entry) { trashed.push([entry.path, files.get(entry.path)]); files.delete(entry.path); },
        // Enough of Obsidian's frontmatter handling for the fields a shared note leaves behind.
        async processFrontMatter(entry, change) {
          const content = decode(files.get(entry.path)), match = /^---\n([\s\S]*?)\n---\n/.exec(content);
          const fields = match ? globalThis.readFields(match[1]) : {};
          change(fields);
          const lines = Object.entries(fields).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
          files.set(entry.path, text(`${lines.length ? `---\n${lines.join('\n')}\n---\n` : ''}${match ? content.slice(match[0].length) : content}`));
        },
      },
      metadataCache: { getFileCache(entry) { return files.has(entry.path) ? { frontmatter: stale.get(entry.path) ?? frontmatterOf(decode(files.get(entry.path))) } : null; }, getFirstLinkpathDest(link) { const path = [...files.keys()].find((entry) => entry.split('/').pop() === link); return path ? { path, name: link, extension: link.split('.').pop(), isTestFile: true } : null; } },
      vault: {
        getName: () => 'Test',
        on() {},
        getAbstractFileByPath: file,
        getMarkdownFiles: () => [...files.keys()].filter((path) => path.endsWith('.md')).map(file),
        async process(entry, change) { files.set(entry.path, text(change(decode(files.get(entry.path))))); },
        async modifyBinary(entry, data) { files.set(entry.path, new Uint8Array(data)); },
        async createBinary(path, data) { if (files.has(path)) throw new Error('exists'); addParents(path); files.set(path, new Uint8Array(data)); },
        async create(path, content) { if (files.has(path)) throw new Error('exists'); addParents(path); files.set(path, text(content)); return file(path); },
        async read(entry) { return decode(files.get(entry.path)); },
        async cachedRead(entry) { return decode(files.get(entry.path)); },
        async readBinary(entry) { return files.get(entry.path).slice().buffer; },
        adapter: {
          async exists(path) { return files.has(path) || folders.has(path); },
          async list(path) {
            const direct = (entry) => parentOf(entry) === path;
            return { files: [...files.keys()].filter(direct), folders: [...folders].filter((entry) => entry && direct(entry)) };
          },
          async stat(path) { return files.has(path) ? stat(path) : folders.has(path) ? { type: 'folder' } : null; },
          async readBinary(path) { return files.get(path).slice().buffer; },
          async writeBinary(path, data) { addParents(path); files.set(path, new Uint8Array(data)); },
          async mkdir(path) { addParents(`${path}/x`); },
          async rmdir(path) { for (const entry of [...files.keys()]) if (entry.startsWith(`${path}/`)) files.delete(entry); for (const entry of [...folders]) if (entry === path || entry.startsWith(`${path}/`)) folders.delete(entry); },
          async trashLocal(path) {
            trashed.push([path, files.get(path)]);
            for (const entry of [...files.keys()]) if (entry === path || entry.startsWith(`${path}/`)) files.delete(entry);
            for (const entry of [...folders]) if (entry === path || entry.startsWith(`${path}/`)) folders.delete(entry);
          },
        },
      },
    },
  };
  const memory = new Map();
  const store = { get: async (key) => structuredClone(memory.get(key)), put: async (key, value) => { memory.set(key, structuredClone(value)); }, delete: async (key) => { memory.delete(key); } };
  return { plugin, files, folders, trashed, store, stale, put: (path, value) => { addParents(path); files.set(path, typeof value === 'string' ? text(value) : value); } };
}

test('the plugin signs in with an account, syncs the real JotDrop folders both ways and refuses a second sync system', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100, maxFileBytes: 6 * 1024 * 1024 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;

  const v = vault();
  v.put('Mini Notes/Shopping.md', 'Milk');
  v.put('Mini Notes/Archive/Old.md', 'Archived');
  v.put('Mini Notes/.attachments/photo.jpg', new Uint8Array([1, 2, 3]));
  v.put('Other/Private.md', 'Never leaves this vault');
  const cloud = new CloudController(v.plugin, v.store);
  await assert.rejects(cloud.syncNow(), /Log in/);

  // Create an account the way the sign-in window does: password, then the mailed code.
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  // The settings tab redraws on every change and registers itself again; that must not loop.
  let redraws = 0;
  let off = cloud.onChange(function redraw() { redraws++; off(); off = cloud.onChange(redraw); });
  await cloud.finishSignIn(client, 'eric@example.com');
  off();
  assert.equal(redraws, 1);
  assert.equal(cloud.signedIn, true);
  assert.ok(![...v.files.keys()].some((path) => path.includes('data.json')), 'Keys stay out of the vault');
  await assert.rejects(cloud.syncNow(), /Turn on cloud sync/);

  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 3 up, 0 down/);
  const phone = await CloudClient.claim({ pairingCode: (await client.makePairing('Phone')).pairingCode });
  const pathsInCloud = async () => {
    const ids = [...new Set((await phone.listChanges()).changes.map((change) => change.id))];
    return Object.fromEntries(await Promise.all(ids.map(async (id) => { const entry = await phone.read(id); return [entry.file.path, entry.deleted ? null : decode(Buffer.from(entry.file.content, 'base64url'))]; })));
  };
  assert.deepEqual(await pathsInCloud(), { 'attachments/photo.jpg': '\x01\x02\x03', 'notes/Archive/Old.md': 'Archived', 'notes/Shopping.md': 'Milk' });

  // A photo over 4 MiB goes up in encrypted pieces; a file over the plan's maximum stays in this vault and is named.
  v.put('Mini Notes/.attachments/Big photo.jpg', new Uint8Array(5 * 1024 * 1024).fill(7));
  v.put('Mini Notes/.attachments/Huge video.mp4', new Uint8Array(7 * 1024 * 1024));
  v.put('Mini Notes/Later.md', 'Still syncs');
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 2 up, 0 down, 0 removed\. 1 file is larger than 6 MB, your plan's maximum per file, and stays only on this device: Huge video\.mp4\./);
  const inCloud = await pathsInCloud();
  assert.ok('attachments/Big photo.jpg' in inCloud && !('attachments/Huge video.mp4' in inCloud));
  v.files.delete('Mini Notes/.attachments/Big photo.jpg');
  v.files.delete('Mini Notes/.attachments/Huge video.mp4');

  // A note made on the phone arrives; an edit here goes up.
  await phone.write('notes/From phone.md', text('Hello from Android'), 0);
  await cloud.syncNow();
  assert.equal(decode(v.files.get('Mini Notes/From phone.md')), 'Hello from Android');
  v.put('Mini Notes/Shopping.md', 'Milk, eggs');
  await cloud.syncNow();
  assert.equal((await pathsInCloud())['notes/Shopping.md'], 'Milk, eggs');

  // A large file saved before encrypted pieces arrives, then moves into pieces in the cloud; the vault keeps it as it is.
  const { vaultKey, vaultId } = phone.credentials, oldPath = 'attachments/Old scan.png', oldId = await objectId(vaultKey, oldPath);
  const old = new Uint8Array(2 * 1024 * 1024).fill(9);
  await phone.commitWrite({ id: oldId, baseRevision: 0, envelope: JSON.stringify(await encryptEnvelope(vaultKey, { path: oldPath, content: bytesToBase64(old), modifiedAt: new Date().toISOString() }, `jotdrop:object:v1:${vaultId}:${oldId}`)) });
  assert.equal((await phone.status()).pieces.legacy, 1);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 0 up, 1 down/);
  assert.deepEqual(v.files.get('Mini Notes/.attachments/Old scan.png'), old);
  assert.equal((await phone.status()).pieces.legacy, 0);
  assert.equal((await phone.readManifest(oldId)).manifest.pieces.length, 2);
  assert.deepEqual((await phone.read(oldId)).file.bytes, old);

  // A deletion on the phone moves the note to Obsidian's trash, never deletes it outright.
  const id = await objectId(client.credentials.vaultKey, 'notes/From phone.md');
  await phone.remove(id, 1);
  await cloud.syncNow();
  assert.ok(!v.files.has('Mini Notes/From phone.md'));
  assert.deepEqual(v.trashed.map(([path]) => path), ['Mini Notes/From phone.md']);

  // A note open in the editor is not replaced; the phone's version comes next to it.
  await phone.write('notes/Shopping.md', text('Phone list'), 2);
  cloud.beginEdit('Mini Notes/Shopping.md');
  await cloud.syncNow();
  assert.equal(decode(v.files.get('Mini Notes/Shopping.md')), 'Milk, eggs');
  assert.equal(decode(v.files.get('Mini Notes/Shopping.cloud-conflict-r3.md')), 'Phone list');
  assert.match(cloud.status, /changed in two places.*"Resolve now"/);
  cloud.endEdit('Mini Notes/Shopping.md');

  // Two sync systems: Syncthing markers or Obsidian Sync stop the cloud before it touches anything.
  v.put('.stfolder', new Uint8Array());
  await assert.rejects(cloud.syncNow(), /Syncthing/);
  v.files.delete('.stfolder');
  const obsidianSync = v.plugin.app.internalPlugins.plugins.sync.instance;
  obsidianSync.vaultId = 'remote-vault';
  await assert.rejects(cloud.syncNow(), /Obsidian Sync is on for this vault\. To use JotDrop Cloud next to it, exclude "Mini Notes" in Settings > Sync > Excluded folders/);
  // Obsidian Sync may stay on once it leaves the JotDrop folders alone on this device; a name that only starts the same does not count.
  obsidianSync.filter = { ignoreFolders: ['Mini', 'Other'] };
  await assert.rejects(cloud.syncNow(), /exclude "Mini Notes"/);
  obsidianSync.filter.ignoreFolders = ['Other', 'Mini Notes'];
  await cloud.syncNow();
  assert.match(cloud.status, /^Synced\./);
  obsidianSync.vaultId = null;
  delete obsidianSync.filter;

  // Another notes folder would make every note look deleted: sync stops until it is turned on again.
  v.plugin.settings.notesFolder = 'Elsewhere';
  v.plugin.settings.archiveFolder = 'Elsewhere/Archive';
  await assert.rejects(cloud.syncNow(), /folder changed/);
  assert.ok(await pathsInCloud().then((files) => files['notes/Shopping.md']), 'Nothing was removed from the cloud');
  v.plugin.settings.notesFolder = 'Mini Notes';
  v.plugin.settings.archiveFolder = 'Mini Notes/Archive';

  // Restarting Obsidian keeps the session; logging out forgets it.
  const restarted = new CloudController(v.plugin, v.store);
  await restarted.syncNow();
  assert.equal(restarted.email, 'eric@example.com');
  await restarted.logOut();
  assert.equal(restarted.signedIn, false);
  await assert.rejects(new CloudController(v.plugin, v.store).syncNow(), /Log in/, 'A restart after logging out stays logged out');
  assert.ok(v.files.has('Mini Notes/Shopping.md'), 'Logging out keeps the notes');
  assert.ok(v.files.has('Other/Private.md') && !(await pathsInCloud())['notes/Private.md'], 'Only the JotDrop folders sync');
});

test('Obsidian Sync may stay on when it excludes the JotDrop folders on this device, an attachments folder of its own too', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const v = vault();
  v.plugin.resolveAssetsFolder = () => 'JotDrop files';
  const obsidianSync = { vaultId: 'remote-vault', filter: { ignoreFolders: [] } };
  v.plugin.app.internalPlugins.plugins.sync.instance = obsidianSync;
  v.put('Mini Notes/Shopping.md', 'Milk');
  v.put('JotDrop files/photo.jpg', new Uint8Array([1, 2, 3]));
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');

  // The switch says which folders Obsidian Sync still takes along, and stays off.
  await assert.rejects(cloud.setEnabled(true), /exclude "Mini Notes" and "JotDrop files" in Settings > Sync > Excluded folders on this device/);
  obsidianSync.filter.ignoreFolders = ['Mini Notes'];
  await assert.rejects(cloud.setEnabled(true), /exclude "JotDrop files" in/);
  assert.equal(cloud.enabled, false);
  assert.equal((await client.listChanges()).changes.length, 0, 'Nothing went up');

  obsidianSync.filter.ignoreFolders = ['Mini Notes', 'JotDrop files'];
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 2 up, 0 down/);
});

test('a device signed out from elsewhere asks to log in again, and logging in again keeps the sync baselines', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const v = vault();
  v.put('Mini Notes/Shopping.md', 'Milk');
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.equal(cloud.accessLost, false);

  // The website signs this device out.
  const web = await CloudClient.claim({ pairingCode: (await client.makePairing('Website')).pairingCode });
  await web.revokeDevice(client.credentials.deviceId);
  await assert.rejects(cloud.syncNow(), (error) => error.status === 401);
  assert.equal(cloud.enabled, false);
  assert.equal(cloud.accessLost, true);
  assert.match(cloud.status, /no longer has access/);

  // Logging in again, without logging out first, clears it and keeps what was synced.
  const again = await logIn({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  await cloud.finishSignIn(await confirmLogin(again, mails.filter((mail) => mail.kind === 'login').at(-1).code), 'eric@example.com');
  assert.equal(cloud.accessLost, false);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 0 up, 0 down/);
});

test('sync now during a sync waits for it and syncs again, so it sees what changed meanwhile', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { globalThis.afterRequest = undefined; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;

  const v = vault();
  const cloud = new CloudController(v.plugin, v.store);
  // Only the syncs this test asks for.
  cloud.request = () => {};
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const phone = await CloudClient.claim({ pairingCode: (await client.makePairing('Phone')).pairingCode });

  // A sync is under way and already asked the cloud what it holds; then the phone saves a file from before pieces.
  let reached, release;
  const asked = new Promise((resolve) => { reached = resolve; }), held = new Promise((resolve) => { release = resolve; });
  globalThis.afterRequest = async (requested) => { if (requested.endsWith('/status')) { globalThis.afterRequest = undefined; reached(); await held; } };
  const first = cloud.syncNow();
  await asked;
  const { vaultKey, vaultId } = phone.credentials, path = 'attachments/Old scan.png', id = await objectId(vaultKey, path);
  await phone.commitWrite({ id, baseRevision: 0, envelope: JSON.stringify(await encryptEnvelope(vaultKey, { path, content: bytesToBase64(new Uint8Array(2 * 1024 * 1024).fill(9)), modifiedAt: new Date().toISOString() }, `jotdrop:object:v1:${vaultId}:${id}`)) });
  const second = cloud.syncNow();
  release();
  await Promise.all([first, second]);
  assert.equal((await phone.status()).pieces.legacy, 0);
});

test('a sync that only sends changes up leaves the cards alone; one that brings something in redraws them', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;

  const v = vault();
  let redraws = 0;
  v.plugin.refreshViews = () => { redraws++; };
  v.put('Mini Notes/List.md', '- [ ] Milk');
  const cloud = new CloudController(v.plugin, v.store);
  cloud.request = () => {};
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const phone = await CloudClient.claim({ pairingCode: (await client.makePairing('Phone')).pairingCode });

  // A ticked box or a closed card: the change goes up, Obsidian already shows it, so the view keeps its place.
  redraws = 0;
  v.put('Mini Notes/List.md', '- [x] Milk');
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 1 up, 0 down/);
  assert.equal(redraws, 0);

  // A note from the phone, a deletion and a conflict each redraw the cards.
  await phone.write('notes/From phone.md', text('Hello'), 0);
  await cloud.syncNow();
  assert.equal(redraws, 1);
  await phone.remove(await objectId(client.credentials.vaultKey, 'notes/From phone.md'), 1);
  await cloud.syncNow();
  assert.equal(redraws, 2);
  await phone.write('notes/List.md', text('- [ ] Bread'), 2);
  cloud.beginEdit('Mini Notes/List.md');
  await cloud.syncNow();
  cloud.endEdit('Mini Notes/List.md');
  assert.match(cloud.status, /changed in two places/);
  assert.equal(redraws, 3);
});

test('shared groups: a group syncs in its own folder, a bad file or being removed stops nothing, and notes can be kept', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-spaces-'));
  const mails = [];
  let now = Date.parse('2026-11-02T08:00:00Z');
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, freeDeviceLimit: 100, signupsPerAddress: 1000 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const account = async (email) => {
    now += 61000;
    const pending = await signUp({ url, email, password: 'correct horse battery', deviceName: 'Test' });
    return (await confirmSignup(pending, mails.filter((mail) => mail.to === email && mail.kind === 'verify').at(-1).code)).client;
  };
  const v = vault();
  v.put('Mini Notes/Mine.md', 'My own note');
  const cloud = new CloudController(v.plugin, v.store);
  await cloud.finishSignIn(await account('plugin@example.com'), 'plugin@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const own = cloud.connection;

  // Someone else makes a group; a link brings it in here. The key is wrapped for this account, so other devices get it too.
  const eric = await account('eric@example.com');
  const space = await createSpace(eric, 'Family', { memberName: 'Eric' });
  const files = spaceClient(eric, space.id, space.key);
  await files.write('notes/Groceries.md', text('- [ ] milk\n- [ ] bread\n'), 0);
  await files.write('attachments/x.png', new Uint8Array([9, 9]), 0);
  now += 61000;
  await cloud.join((await makeInvite(eric, space, 'Eric')).link, 'Ana');
  const local = `Mini Notes/Shared/${space.id}/Groceries.md`;
  assert.equal(decode(v.files.get(local)), '- [ ] milk\n- [ ] bread\n');
  assert.deepEqual([...v.files.get(`Mini Notes/Shared/${space.id}/attachments/x.png`)], [9, 9]);
  assert.equal(cloud.spaceOf(local).name, 'Family');
  assert.deepEqual(cloud.spaceOf(local).others, ['Eric']);
  assert.equal(cloud.spaceOf('Mini Notes/Mine.md'), undefined);
  // Nothing of the group goes into the own vault.
  await cloud.syncNow();
  const { changes } = await own.listChanges(0);
  assert.equal(changes.filter((change) => !change.deleted).length, 1, 'Only Mine.md');

  // Both ways, and both ticks in one note.
  v.put(local, '- [x] milk\n- [ ] bread\n');
  const id = await objectId(space.key, 'notes/Groceries.md');
  const before = await files.read(id);
  await files.write('notes/Groceries.md', text('- [ ] milk\n- [x] bread\n'), before.revision);
  await cloud.syncNow();
  const merged = '- [x] milk\n- [x] bread\n';
  assert.equal(decode(v.files.get(local)), merged);
  assert.equal(decode((await files.read(id)).file.bytes), merged);

  // A file that does not open, and a note where the attachments are: left out, and the rest still syncs.
  const evil = await files.prepareWrite('notes/Other.md', text('bad'), 0);
  await files.commitWrite({ ...evil, id: await objectId(space.key, 'notes/Evil.md') }, { source: text('bad') });
  await files.write('notes/attachments/trick.md', text('in the wrong place'), 0);
  await files.write('notes/Second.md', text('Second'), 0);
  await files.write('notes/Spare.md', text('Spare'), 0);
  await cloud.syncNow();
  assert.equal(decode(v.files.get(`Mini Notes/Shared/${space.id}/Second.md`)), 'Second');
  assert.ok(![...v.files.keys()].some((path) => /Evil|Other|trick/.test(path)));

  // Someone overwrites a note this device tracks with what does not open: the rest keeps syncing, the note stays.
  const spare = `Mini Notes/Shared/${space.id}/Spare.md`, spareId = await objectId(space.key, 'notes/Spare.md');
  const broken = await spaceClient(eric, space.id, randomToken()).prepareWrite('notes/Spare.md', text('bad'), (await files.read(spareId)).revision);
  await files.commitWrite({ ...broken, id: spareId }, { source: text('bad') });
  await files.write('notes/Third.md', text('Third'), 0);
  await cloud.syncNow();
  assert.equal(decode(v.files.get(spare)), 'Spare');
  assert.equal(decode(v.files.get(`Mini Notes/Shared/${space.id}/Third.md`)), 'Third', 'Everything else still syncs');
  // A change on top of it repairs the note for everyone.
  v.put(spare, 'Spare, repaired');
  await cloud.syncNow();
  assert.equal(decode((await files.read(spareId)).file.bytes), 'Spare, repaired');

  // The folder disappears, by hand or otherwise: that is not "deleted for everyone", the notes simply come back.
  await v.plugin.app.vault.adapter.rmdir(`Mini Notes/Shared/${space.id}`, true);
  await cloud.syncNow();
  assert.equal(decode(v.files.get(local)), merged);
  assert.equal(decode((await files.read(id)).file.bytes), merged, 'Nothing was deleted in the cloud');

  // Removed from the group: nothing is deleted without asking, and the own vault keeps syncing.
  const me = (await spaceDetails(eric, space.id)).members.find((member) => member.name === 'Ana');
  await removeMember(eric, space.id, me.accountId);
  v.put('Mini Notes/After.md', 'Written after being removed');
  await cloud.syncNow();
  assert.ok(cloud.enabled);
  assert.equal(cloud.spaceOf(local).gone, true);
  assert.ok(v.files.has(local));
  assert.equal((await own.listChanges(0)).changes.filter((change) => !change.deleted).length, 2);
  await cloud.release(cloud.spaceOf(local), true);
  assert.equal(decode(v.files.get('Mini Notes/Groceries.md')), merged);
  assert.deepEqual([...v.files.get('Mini Notes/.attachments/x.png')], [9, 9]);
  assert.ok(!v.files.has(local));
  assert.equal(cloud.spaces.length, 0);

  // Invited again after keeping a copy, with something already in the folder: the notes come back, and nobody loses them.
  v.put(`Mini Notes/Shared/${space.id}/Back.md`, 'Back');
  now += 61000;
  await cloud.join((await makeInvite(eric, space, 'Eric')).link, 'Ana');
  assert.equal(decode(v.files.get(local)), merged);
  assert.equal(decode((await files.read(id)).file.bytes), merged, 'Nothing was deleted in the cloud');
  await cloud.leave(cloud.spaceOf(local));
  await cloud.release(cloud.spaceOf(local), false);

  // Sharing: to a new group with its photo; pin, labels and a reminder stay behind, the colour goes along.
  v.put('Mini Notes/Trip.md', '---\npinned: true\ncolor: blue\nreminder: 2027-01-01T10:00\n---\nPacking\n\n![[x.png]]\n');
  await cloud.syncNow();
  await cloud.share(v.plugin.app.vault.getAbstractFileByPath('Mini Notes/Trip.md'), null, 'Holiday', 'Ana');
  await cloud.syncNow();
  const holiday = cloud.spaces[0];
  assert.equal(decode(v.files.get(`Mini Notes/Shared/${holiday.id}/Trip.md`)), '---\ncolor: blue\n---\nPacking\n\n![[x.png]]\n');
  assert.ok(v.files.has(`Mini Notes/Shared/${holiday.id}/attachments/x.png`));
  assert.ok(!v.files.has('Mini Notes/Trip.md'));
  const peer = await account('peer@example.com');
  now += 61000;
  const link = await cloud.invite(holiday.id, 'Ana');
  const joined = await acceptInvite(peer, readInvite(link), 'Peer');
  const seen = spaceClient(peer, joined.id, joined.key);
  assert.match(decode((await seen.read(await objectId(joined.key, 'notes/Trip.md'))).file.bytes), /Packing/);
  // The free plan shares one note.
  v.put('Mini Notes/Two.md', 'Two');
  await cloud.syncNow();
  await assert.rejects(cloud.share(v.plugin.app.vault.getAbstractFileByPath('Mini Notes/Two.md'), holiday.id, '', 'Ana'), /free plan/);
  assert.ok(v.files.has('Mini Notes/Two.md'));

  // An unsent change in a group that goes read-only comes back as an own note, and the group's copy stays as it was.
  await cloud.syncNow();
  const three = await account('three@example.com');
  now += 61000;
  await acceptInvite(three, readInvite(await cloud.invite(holiday.id, 'Ana')), 'Three');
  v.put(`Mini Notes/Shared/${holiday.id}/Trip.md`, '---\ncolor: blue\n---\nPacking unsent\n\n![[x.png]]\n');
  const message = await removeThroughOwner(cloud, holiday, 'Three');
  assert.match(message, /new link: Peer/);
  const next = cloud.spaces.find((item) => item.id !== holiday.id);
  assert.ok(next && next.key !== holiday.key, 'A new group with a new key');
  assert.ok(!v.files.has(`Mini Notes/Shared/${holiday.id}/Trip.md`), 'The old folder is gone');
  assert.match(decode(v.files.get(`Mini Notes/Shared/${next.id}/Trip.md`)), /Packing unsent/, 'It was sent before the copy was made');
  await assert.rejects(spaceClient(three, next.id, next.key).listChanges(0), (error) => error.status === 401);

  // The same owner replaces the group from another device: this device shows the old one as read-only, keeps what it did not send, and gets the new one.
  v.put(`Mini Notes/Shared/${next.id}/Trip.md`, '---\ncolor: blue\n---\nPacking from this device\n\n![[x.png]]\n');
  const again = await replaceSpace(cloud.connection, await spaceDetails(cloud.connection, next.id), { memberName: 'Ana' });
  await cloud.syncNow();
  assert.equal(cloud.spaces.find((item) => item.id === next.id).frozen, true);
  assert.match(decode(v.files.get('Mini Notes/Not sent - Trip.md')), /Packing from this device/);
  assert.match(decode(v.files.get(`Mini Notes/Shared/${again.id}/Trip.md`)), /Packing unsent/);

  // As a member: what could not be sent before the owner replaced the group comes back as an own note, once.
  now += 61000;
  await cloud.join((await makeInvite(eric, space, 'Eric')).link, 'Ana');
  const family = `Mini Notes/Shared/${space.id}/Second.md`;
  assert.equal(decode(v.files.get(family)), 'Second');
  v.put(family, 'Second, changed here');
  const fourth = await account('fourth@example.com');
  now += 61000;
  await acceptInvite(fourth, readInvite((await makeInvite(eric, space, 'Eric')).link), 'Fourth');
  await replaceSpace(eric, await spaceDetails(eric, space.id), { memberName: 'Eric' });
  await cloud.syncNow();
  await cloud.syncNow();
  assert.equal(decode(v.files.get('Mini Notes/Not sent - Second.md')), 'Second, changed here');
  assert.equal(decode(v.files.get(family)), 'Second, changed here', 'Copied, never moved');
  assert.equal(cloud.spaceOf(family).frozen, true);
  // Put aside, it stays away while the server still lists it.
  await cloud.release(cloud.spaceOf(family), false);
  await cloud.syncNow();
  assert.equal(cloud.spaceOf(family), undefined);
  assert.ok(!v.files.has(family));
  assert.equal((await spaceClient(eric, space.id, space.key).read(await objectId(space.key, 'notes/Second.md'))).revision, 1, 'Nothing went up to the frozen group');
  assert.ok(![...v.files.keys()].some((path) => path.includes('Not sent - Second 2')), 'Once per version');
});

const removeThroughOwner = async (cloud, space, name) => {
  const details = await cloud.details(space.id);
  return cloud.removePerson(space, details.members.find((member) => member.name === name).accountId);
};

// One account in Obsidian, invited to a group of Eric's with two notes and a photo.
async function groupSetup(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-groups-'));
  const mails = [];
  let now = Date.parse('2026-11-02T08:00:00Z');
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, freeDeviceLimit: 100, signupsPerAddress: 1000 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const account = async (email) => {
    now += 61000;
    const pending = await signUp({ url, email, password: 'correct horse battery', deviceName: 'Test' });
    return (await confirmSignup(pending, mails.filter((mail) => mail.to === email && mail.kind === 'verify').at(-1).code)).client;
  };
  const v = vault();
  v.put('Mini Notes/Mine.md', 'My own note');
  const cloud = new CloudController(v.plugin, v.store);
  await cloud.finishSignIn(await account('plugin@example.com'), 'plugin@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const eric = await account('eric@example.com');
  const space = await createSpace(eric, 'Family', { memberName: 'Eric' });
  const files = spaceClient(eric, space.id, space.key);
  await files.write('notes/Groceries.md', text('- [ ] milk\n![[photo.png]]\n'), 0);
  await files.write('notes/Second.md', text('Second'), 0);
  await files.write('attachments/photo.png', text('photo bytes'), 0);
  const invite = async () => { now += 61000; return (await makeInvite(eric, space, 'Eric')).link; };
  await cloud.join(await invite(), 'Ana');
  const deleted = async (path) => (await files.read(await objectId(space.key, path))).deleted === true;
  return { v, cloud, eric, space, invite, deleted, mails, local: `Mini Notes/Shared/${space.id}` };
}

test('shared groups: the conflict review of the own vault leaves a group alone', async (t) => {
  const { v, cloud, local, deleted } = await groupSetup(t);
  v.put(`${local}/Groceries.cloud-conflict-r1.md`, 'the other version');
  assert.deepEqual(await cloud.conflicts(), []);
  await cloud.syncNow();
  assert.equal(await deleted('notes/Groceries.md'), false);
});

test('shared groups: invited again after a removal, what was thrown away here comes back and stays for the others', async (t) => {
  const { v, cloud, eric, space, invite, deleted, local } = await groupSetup(t);
  const me = (await spaceDetails(eric, space.id)).members.find((member) => member.name === 'Ana');
  await removeMember(eric, space.id, me.accountId);
  await cloud.syncNow();
  assert.equal(cloud.spaceOf(`${local}/Groceries.md`).gone, true);
  v.files.delete(`${local}/Groceries.md`);
  await cloud.join(await invite(), 'Ana');
  assert.equal(await deleted('notes/Groceries.md'), false);
  assert.ok(v.files.has(`${local}/Groceries.md`));
  assert.equal(cloud.spaceOf(`${local}/Groceries.md`).gone, false);
});

test('shared groups: a report leaves the group alone, and blocking leaves it and stays', async (t) => {
  const { cloud, eric, space, invite, local, mails } = await groupSetup(t);
  const known = cloud.spaceOf(`${local}/Groceries.md`);
  const owner = (await spaceDetails(eric, space.id)).members.find((member) => member.name !== 'Ana');
  await cloud.report(space.id, { reason: 'spam', about: owner.accountId, details: 'Selling things' });
  assert.equal(mails.at(-1).kind, 'space-report');
  assert.equal(mails.at(-1).report.details, 'Selling things');
  assert.equal(known.gone, false);
  await cloud.block(known, owner.accountId, false);
  assert.equal(known.gone, true);
  assert.ok((await spaceDetails(eric, space.id)).members.every((member) => member.name !== 'Ana'), 'She left');
  await assert.rejects(cloud.join(await invite(), 'Ana'), (error) => error.status === 403);
});

test('shared groups: with cloud sync off nothing moves into a group and a link is not used up', async (t) => {
  const { v, cloud, eric, space, invite } = await groupSetup(t);
  const link = await invite();
  await cloud.setEnabled(false);
  v.put('Mini Notes/Trip.md', 'Packing');
  await assert.rejects(cloud.share(v.plugin.app.vault.getAbstractFileByPath('Mini Notes/Trip.md'), null, 'Holiday', 'Ana'), /Turn on cloud sync/);
  assert.ok(v.files.has('Mini Notes/Trip.md'));
  assert.equal(cloud.spaces.some((item) => item.name === 'Holiday'), false);
  await assert.rejects(cloud.join(link, 'Ana'), /Turn on cloud sync/);
  assert.equal((await spaceDetails(eric, space.id)).invites.filter((item) => !item.claimed).length, 1);
});

test('shared groups: removing a group from this device goes through the trash', async (t) => {
  const { v, cloud, local } = await groupSetup(t);
  await cloud.release(cloud.spaces[0], false);
  assert.ok(!v.files.has(`${local}/Groceries.md`));
  assert.ok(v.trashed.some(([path]) => path === local));
});

test('shared groups: a note moved to the own notes takes its attachments along', async (t) => {
  const { v, cloud, local } = await groupSetup(t);
  await cloud.moveToMine(v.plugin.app.vault.getAbstractFileByPath(`${local}/Groceries.md`));
  assert.ok(v.files.has('Mini Notes/Groceries.md'));
  assert.equal(decode(v.files.get('Mini Notes/.attachments/photo.png')), 'photo bytes');
});

test('shared groups: a missing attachments folder removes nothing for the others', async (t) => {
  const { v, cloud, local, deleted } = await groupSetup(t);
  const adapter = v.plugin.app.vault.adapter;
  await adapter.rmdir(`${local}/attachments`, true);
  await cloud.syncNow();
  assert.equal(await deleted('attachments/photo.png'), false);
  assert.equal(decode(v.files.get(`${local}/attachments/photo.png`)), 'photo bytes');
});

test('shared groups: a group that does not sync says so in the status, and stops saying it once it works', async (t) => {
  const { cloud, space } = await groupSetup(t);
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, options) => (String(url).endsWith('/status') && JSON.stringify(options?.headers ?? {}).includes(space.id)
    ? new Response(JSON.stringify({ error: 'The owner has no storage left.' }), { status: 402, headers: { 'Content-Type': 'application/json' } })
    : real(url, options));
  await cloud.syncNow();
  assert.match(cloud.status, /"Family" did not sync/);
  globalThis.fetch = real;
  await cloud.syncNow();
  assert.doesNotMatch(cloud.status, /did not sync/);
});

test('the archive must sit inside the notes folder, like on the website and Android', async () => {
  const v = vault();
  v.plugin.settings.archiveFolder = 'Archive';
  const cloud = new CloudController(v.plugin, v.store);
  await assert.rejects(cloud.checkFolders(), /archive folder/);
});

test('the plugin signs in with Google through obsidian://jotdrop-cloud, and the ticket works only once on this device', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  // Google as the server sees it: the code the browser brings back names the person.
  const people = { ann: { sub: 'g-ann', email: 'ann@example.com', email_verified: true } };
  const fetcher = async (address, init = {}) => {
    const json = (value) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (address === 'https://oauth2.googleapis.com/token') return json({ access_token: `token-${new URLSearchParams(init.body).get('code')}` });
    if (address === 'https://openidconnect.googleapis.com/v1/userinfo') return json(people[/token-(\w+)/.exec(init.headers.Authorization)[1]]);
    throw new Error(`Unexpected request ${address}`);
  };
  const app = await createCloudServer({ dataDir, signupTrial: 0, mailer: async () => {}, serverKey: randomToken(), freeDeviceLimit: 100, fetcher, oauth: { google: { clientId: 'google-id', clientSecret: 'google-secret' } } });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;

  const v = vault(), handlers = {};
  v.plugin.registerObsidianProtocolHandler = (action, handler) => { handlers[action] = handler; };
  // Obsidian clears these on unload; here the test does, so the process can end.
  v.plugin.registerInterval = (id) => { t.after(() => clearInterval(id)); };
  const cloud = new CloudController(v.plugin, v.store);
  cloud.register();
  assert.equal(typeof handlers['jotdrop-cloud'], 'function');

  // The browser: the provider's page, then back to Obsidian; Obsidian hands the handler the decoded query.
  const browse = async (href, code) => {
    const authorize = new URL((await fetch(href, { redirect: 'manual' })).headers.get('location'));
    const callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.search = new URLSearchParams({ state: authorize.searchParams.get('state'), ...(code ? { code } : { error: 'access_denied' }) }).toString();
    const location = (await fetch(callback, { redirect: 'manual' })).headers.get('location');
    assert.match(location, /^obsidian:\/\/jotdrop-cloud\?/);
    return { action: 'jotdrop-cloud', ...Object.fromEntries(new URL(location).searchParams) };
  };

  await assert.rejects(cloud.providerReturn(await browse(await cloud.startProvider(url, 'google'))), /cancelled/);
  const params = await browse(await cloud.startProvider(url, 'google'), 'ann');
  const signIn = await cloud.providerReturn(params);
  assert.deepEqual([signIn.provider, signIn.email, signIn.account], ['google', 'ann@example.com', false]);
  await assert.rejects(cloud.providerReturn(params), /started in another vault/, 'The verifier is gone after the first use');
  await assert.rejects(new CloudController(vault().plugin, vault().store).providerReturn(params), /started in another vault/, 'Another vault has no verifier');

  const { client, recoveryCode } = await providerSignUp(signIn, { deviceName: 'Obsidian' });
  assert.ok(recoveryCode);
  await cloud.finishSignIn(client, signIn.email);
  assert.equal(cloud.signedIn, true);
  assert.equal((await accountInfo(cloud.connection)).password, false, 'A Google account starts without a password');
});

test('the plugin settles a conflict either way and goes back to a moment with the time machine', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  let now = Date.parse('2026-10-24T10:00:00Z');
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100, clock: () => now });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const minute = () => { now += 60_000; };

  const v = vault();
  v.put('Mini Notes/A.md', 'A1');
  v.put('Mini Notes/B.md', 'B1');
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const phone = await CloudClient.claim({ pairingCode: (await client.makePairing('Phone')).pairingCode });
  const inCloud = async (path) => decode(Buffer.from((await phone.read(await objectId(client.credentials.vaultKey, path))).file.content, 'base64url'));
  minute();

  // Changed on the phone and here: keep this vault's version. It goes up; the cloud copy goes to the trash.
  await phone.write('notes/A.md', text('A phone'), 1);
  v.put('Mini Notes/A.md', 'A vault');
  await cloud.syncNow();
  assert.deepEqual(await cloud.conflicts(), [{ path: 'notes/A.md', local: 'Mini Notes/A.md', copies: ['Mini Notes/A.cloud-conflict-r2.md'] }]);
  const versions = await cloud.compare('notes/A.md');
  assert.deepEqual([decode(versions.local), decode(versions.cloud)], ['A vault', 'A phone']);
  await cloud.resolve('notes/A.md', true);
  assert.equal(await inCloud('notes/A.md'), 'A vault');
  assert.deepEqual(await cloud.conflicts(), []);
  assert.ok(v.trashed.some(([path]) => path === 'Mini Notes/A.cloud-conflict-r2.md'));
  await cloud.syncNow();
  assert.match(cloud.status, /Synced/);
  minute();

  // Use the cloud version: this vault's version goes to the trash, so it can come back.
  await phone.write('notes/B.md', text('B phone'), 1);
  v.put('Mini Notes/B.md', 'B vault');
  await cloud.syncNow();
  // A note open in the editor is never replaced.
  cloud.beginEdit('Mini Notes/B.md');
  await assert.rejects(cloud.resolve('notes/B.md', false), /open in the editor/);
  cloud.endEdit('Mini Notes/B.md');
  await cloud.resolve('notes/B.md', false);
  assert.equal(decode(v.files.get('Mini Notes/B.md')), 'B phone');
  assert.ok(v.trashed.some(([path, bytes]) => path === 'Mini Notes/B.md' && decode(bytes) === 'B vault'));
  assert.deepEqual(await cloud.conflicts(), []);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 0 up, 0 down/);
  minute();

  // The time machine: back to the first minute. Files from then come back, a later file moves to the trash.
  v.put('Mini Notes/C.md', 'C1');
  await cloud.syncNow();
  const steps = await cloud.timeline();
  assert.equal(steps.length, 4);
  const moment = await cloud.moment(steps[0]);
  assert.deepEqual(moment.files.map((file) => [file.path, decode(file.bytes)]), [['notes/A.md', 'A1'], ['notes/B.md', 'B1']]);
  assert.equal(moment.locked + moment.cleared, 0);
  minute();
  assert.equal(await cloud.restoreMoment(moment), 3);
  await cloud.syncNow();
  assert.deepEqual([decode(v.files.get('Mini Notes/A.md')), decode(v.files.get('Mini Notes/B.md')), v.files.has('Mini Notes/C.md')], ['A1', 'B1', false]);
  assert.ok(v.trashed.some(([path]) => path === 'Mini Notes/C.md'));
  // The time machine can undo that: the moment before the restore still has C.
  const back = await cloud.moment((await cloud.timeline()).at(-2));
  assert.ok(back.files.some((file) => file.path === 'notes/C.md'));

  // History of one note: B was B1, B phone, then B1 again. Version 2 comes back as the newest version.
  const history = await cloud.history('Mini Notes/B.md');
  assert.equal(history.path, 'notes/B.md');
  assert.deepEqual(history.versions.map((version) => version.revision), [3, 2, 1]);
  assert.equal(decode(await cloud.readVersion(history.id, 2)), 'B phone');
  await cloud.restoreVersion(history.path, 2);
  assert.equal(decode(v.files.get('Mini Notes/B.md')), 'B phone');
  assert.equal((await cloud.history('Mini Notes/B.md')).versions[0].revision, 4);
  await assert.rejects(cloud.history('Other/Private.md'), /JotDrop folders/);
  await assert.rejects(cloud.history('Mini Notes/B.cloud-conflict-r2.md'), /JotDrop folders/);
});

// The same cases as Android's check of CloudSyncEngine.spareCopies.
test('which copies of one cloud version go: next to a changed copy the unchanged ones, without a changed one all but the first', () => {
  for (const alone of [[true], [false], [false, false]]) assert.deepEqual(spareCopies(alone), []);
  assert.deepEqual(spareCopies([false, true, true, true]), [1, 2, 3]);
  assert.deepEqual(spareCopies([true, false, true, false]), [0, 2]);
  assert.deepEqual(spareCopies([true, true, true]), [1, 2]);
  assert.deepEqual(spareCopies([]), []);
});

test('a conflict keeps one copy for each cloud version: a copy that changed gets no new one, and copies made that way go to the trash', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;

  const v = vault();
  v.put('Mini Notes/A.md', 'A1');
  v.put('Mini Notes/B.md', 'B1');
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  const phone = await CloudClient.claim({ pairingCode: (await client.makePairing('Phone')).pairingCode });
  const copies = (name) => [...v.files.keys()].filter((path) => path.startsWith(`Mini Notes/${name}.cloud-conflict-`)).sort();
  const trashedCopies = (name) => v.trashed.map(([path]) => path).filter((path) => path.startsWith(`Mini Notes/${name}.cloud-conflict-`)).sort();
  // The name an earlier version gave a copy it wrote next to one that had changed.
  const again = (name, number) => `Mini Notes/${name}.cloud-conflict-r2-00000000-0000-4000-8000-00000000000${number}.md`;

  // Changed on the phone and here: the cloud's version comes next to the note, and every sync finds the conflict again.
  await phone.write('notes/A.md', text('A phone'), 1);
  v.put('Mini Notes/A.md', 'A vault');
  await cloud.syncNow();
  await cloud.syncNow();
  assert.deepEqual(copies('A'), ['Mini Notes/A.cloud-conflict-r2.md']);

  // A copy changes without anyone editing it: the board writes a place into every card, the copies too. No sync adds a copy.
  const moved = '---\norder: 2\n---\nA phone';
  v.put('Mini Notes/A.cloud-conflict-r2.md', moved);
  for (let sync = 0; sync < 3; sync++) await cloud.syncNow();
  assert.deepEqual(copies('A'), ['Mini Notes/A.cloud-conflict-r2.md']);
  assert.equal(decode(v.files.get('Mini Notes/A.cloud-conflict-r2.md')), moved);
  assert.match(cloud.status, /changed in two places/);

  // Copies an earlier version wrote at every sync next to the changed one still hold the cloud's version: they go to
  // the trash. The changed copy stays, and so do a copy of another cloud version and a copy of another note.
  for (const number of [1, 2, 3]) v.put(again('A', number), 'A phone');
  v.put('Mini Notes/A.cloud-conflict-r1.md', 'A phone');
  v.put('Mini Notes/AA.cloud-conflict-r2.md', 'A phone');
  await cloud.syncNow();
  assert.deepEqual(copies('A'), ['Mini Notes/A.cloud-conflict-r1.md', 'Mini Notes/A.cloud-conflict-r2.md']);
  assert.equal(decode(v.files.get('Mini Notes/A.cloud-conflict-r2.md')), moved);
  assert.deepEqual(trashedCopies('A'), [1, 2, 3].map((number) => again('A', number)));
  assert.deepEqual(copies('AA'), ['Mini Notes/AA.cloud-conflict-r2.md']);
  assert.equal(decode(v.files.get('Mini Notes/A.md')), 'A vault');

  // Without a changed copy the first one stays, the one with the plain name. A copy open in the editor is left alone.
  await phone.write('notes/B.md', text('B phone'), 1);
  v.put('Mini Notes/B.md', 'B vault');
  await cloud.syncNow();
  for (const number of [1, 2]) v.put(again('B', number), 'B phone');
  cloud.beginEdit(again('B', 2));
  await cloud.syncNow();
  assert.deepEqual(copies('B'), [again('B', 2), 'Mini Notes/B.cloud-conflict-r2.md']);
  cloud.endEdit(again('B', 2));
  await cloud.syncNow();
  assert.deepEqual(copies('B'), ['Mini Notes/B.cloud-conflict-r2.md']);
  assert.deepEqual(trashedCopies('B'), [again('B', 1), again('B', 2)]);

  // Only changed copies, two of them: both stay, and a sync adds none.
  v.put('Mini Notes/B.cloud-conflict-r2.md', '---\norder: 1\n---\nB phone');
  v.put(again('B', 3), '---\norder: 4\n---\nB phone');
  await cloud.syncNow();
  assert.deepEqual(copies('B'), [again('B', 3), 'Mini Notes/B.cloud-conflict-r2.md']);

  // Choosing a version still clears every copy of that note.
  await cloud.resolve('notes/B.md', true);
  assert.deepEqual(copies('B'), []);
  await cloud.resolve('notes/A.md', false);
  assert.deepEqual(copies('A'), []);
  assert.equal(decode(v.files.get('Mini Notes/A.md')), 'A phone');
});

// Sync on hold above the plan's devices (Hand-off/ontwerp-sync-pauzeren-boven-free.md, deel 8), against a real server with
// the switch on: every request of the plugin is counted.
test('sync on hold: the plugin stops at /status, asks nothing between checks, keeps edits here and syncs them after "Sync here instead"', async (t) => {
  const DAY = 86_400_000, HOUR = 3_600_000;
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-hold-test-'));
  const mails = [];
  let now = Date.parse('2027-01-04T08:00:00Z');
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, syncPauseFrom: now - DAY, sweepEvery: 10, signupsPerAddress: 100 });
  const requests = [];
  const count = (requested) => { requests.push(new URL(requested).pathname.replace(/^\/api\/v1/, '')); };
  globalThis.afterRequest = count;
  globalThis.notices = [];
  globalThis.opened = [];
  t.after(async () => { globalThis.afterRequest = undefined; globalThis.notices = undefined; globalThis.opened = undefined; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`, dbPath = join(dataDir, 'cloud.db');
  const sql = (statement, ...args) => { const db = new DatabaseSync(dbPath, { timeout: 5000 }); try { return db.prepare(statement).run(...args); } finally { db.close(); } };
  const sweep = () => new Promise((done) => setTimeout(done, 80));
  const seen = (device, appName, hours) => sql('UPDATE devices SET app=?,lastSeenAt=? WHERE id=?', appName, new Date(now - hours * HOUR).toISOString(), device.credentials.deviceId);
  const refused = (error) => error.status === 403 && error.code === 'device-paused';
  const cloudFiles = async (reader) => {
    const out = {};
    for (const id of new Set((await reader.listChanges()).changes.map((change) => change.id))) { const read = await reader.read(id); if (!read.deleted) out[read.file.path] = decode(read.file.bytes); }
    return out;
  };

  // A free account with three devices, made while it had Plus: this vault, a desk (web app) and a tablet.
  const v = vault();
  v.put('Mini Notes/Shopping.md', 'Milk');
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'free@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  setPlusUntil(dbPath, client.credentials.vaultId, now + 30 * DAY);
  await cloud.finishSignIn(client, 'free@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 1 up/);
  const desk = await CloudClient.claim({ pairingCode: (await client.makePairing('Desk')).pairingCode });
  const tablet = await CloudClient.claim({ pairingCode: (await client.makePairing('Tablet')).pairingCode });
  const own = client.credentials.deviceId;
  seen(desk, 'web', 1); seen(tablet, 'android', 2); seen(client, 'obsidian', 3);
  // Plus ends: the server keeps the two used last, so this vault goes on hold in 7 days.
  setPlusUntil(dbPath, client.credentials.vaultId, 0);
  await sweep();

  // The grace: everything still syncs, and the notice can name the devices that go on hold.
  requests.length = 0;
  await cloud.syncNow();
  assert.equal(cloud.syncPlan.state, 'ending');
  assert.equal(cloud.syncPlan.thisDevice, 'paused');
  assert.equal(cloud.syncPlan.limit, 2);
  assert.equal(Date.parse(cloud.syncPlan.pauseAt), now + 7 * DAY);
  assert.equal(cloud.onHold, false);
  assert.match(cloud.status, /Synced/);
  assert.deepEqual(cloud.holdDevices.filter((device) => device.syncing === false).map((device) => device.id), [own]);
  assert.ok(requests.includes('/devices') && requests.includes('/changes'));
  // The same answer does not read the devices again; "Not now" is kept for that date.
  requests.length = 0;
  await cloud.syncNow(false);
  assert.ok(!requests.includes('/devices'));
  await cloud.skipHoldNotice();
  assert.equal(cloud.holdSkipped, cloud.syncPlan.pauseAt);

  // The pause starts. A change made here first: the round stops at /status, before anything goes up.
  now += 8 * DAY;
  v.put('Mini Notes/Shopping.md', 'Milk and bread');
  requests.length = 0;
  await cloud.syncNow(false);
  assert.deepEqual(requests, ['/status']);
  assert.equal(cloud.onHold, true);
  assert.equal(cloud.status, HOLD_STATUS);
  assert.equal(cloud.syncPlan.state, 'limited');
  assert.equal(decode(v.files.get('Mini Notes/Shopping.md')), 'Milk and bread');
  // Between checks nothing goes to the cloud: not the minute timer, not an edit.
  requests.length = 0;
  v.put('Mini Notes/On hold.md', 'Written on hold');
  await cloud.syncNow(false);
  await cloud.syncNow(false);
  assert.deepEqual(requests, []);
  // A restart remembers it, and stays as quiet.
  const restarted = new CloudController(v.plugin, v.store);
  await restarted.syncNow(false);
  assert.equal(restarted.onHold, true);
  assert.deepEqual(requests, []);
  // A check (Obsidian opened, Check again) asks once; 30 minutes after the last time the timer asks once too.
  await cloud.checkAgain();
  assert.deepEqual(requests, ['/status']);
  cloud.state.holdCheckedAt -= 31 * 60_000;
  requests.length = 0;
  await cloud.syncNow(false);
  assert.deepEqual(requests, ['/status']);
  await assert.rejects(client.listChanges(), refused);
  assert.deepEqual(await cloudFiles(desk), { 'notes/Shopping.md': 'Milk' });

  // "Sync here instead": this vault and the desk; the tablet makes room. What was written on hold goes up.
  await cloud.connection.setSyncDevices([own, desk.credentials.deviceId]);
  await cloud.syncNow();
  assert.equal(cloud.onHold, false);
  assert.equal(cloud.syncPlan.thisDevice, 'syncing');
  assert.match(cloud.status, /Synced\. 2 up/);
  assert.deepEqual(await cloudFiles(desk), { 'notes/On hold.md': 'Written on hold', 'notes/Shopping.md': 'Milk and bread' });
  await assert.rejects(tablet.listChanges(), refused);
  // A second change within a day waits; the plan says from when.
  await assert.rejects(cloud.connection.setSyncDevices([own, tablet.credentials.deviceId]), (error) => error.status === 409 && error.code === 'choice-wait');

  // Refused in the middle of a round (the choice changed elsewhere meanwhile): on hold, not an error.
  v.put('Mini Notes/Later.md', 'After the switch');
  let flipped = false;
  globalThis.afterRequest = (requested) => {
    count(requested);
    if (!flipped && requested.endsWith('/status')) { flipped = true; sql('UPDATE devices SET keepSync=CASE WHEN id=? THEN 0 ELSE 1 END WHERE vaultId=?', own, client.credentials.vaultId); }
  };
  requests.length = 0;
  await cloud.syncNow();
  globalThis.afterRequest = count;
  assert.equal(cloud.onHold, true);
  assert.equal(cloud.status, HOLD_STATUS);
  assert.equal(requests.filter((path) => path === '/status').length, 2, 'asks its plan again after the refusal');
  assert.ok(!('notes/Later.md' in await cloudFiles(desk)));

  // Signing in in place of the device on hold: the new one syncs, and the app says which device went on hold (rule 11).
  seen(desk, 'web', 1); seen(tablet, 'android', 5);
  const other = vault();
  const second = new CloudController(other.plugin, other.store);
  const again = await logIn({ url, email: 'free@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Mac' });
  globalThis.opened.length = 0;
  await second.finishSignIn(await confirmLogin(again, mails.filter((mail) => mail.kind === 'login').at(-1).code, { replaceDeviceId: own }), 'free@example.com');
  assert.deepEqual(globalThis.opened.map((modal) => modal.text), ['Sync now runs on this device, and Tablet is on hold. You can change that under Devices in the JotDrop settings.']);
});

// The brake on many deletions in the plugin (design A10, part 6.3): a vault with these files, synced, and a second
// device on the same cloud that says what the cloud still has.
async function missingSetup(t, files) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-missing-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100 });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const v = vault();
  for (const path of files) v.put(path, `Text of ${path}`);
  const cloud = new CloudController(v.plugin, v.store);
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  await cloud.finishSignIn(client, 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, new RegExp(`^Synced\\. ${files.length} up, 0 down, 0 removed\\.$`));
  const web = await CloudClient.claim({ pairingCode: (await client.makePairing('Website')).pairingCode });
  // The cloud paths the cloud has as a file now.
  const inCloud = async () => (await remoteFiles(web, { cursor: 0, objects: {} })).filter((file) => !file.deleted).map((file) => file.path).sort();
  const remove = (paths) => { for (const path of paths) v.files.delete(path); };
  // The notices the plugin showed, and the ones it took away again.
  globalThis.notices = [];
  globalThis.hiddenNotices = [];
  t.after(() => { globalThis.notices = undefined; globalThis.hiddenNotices = undefined; });
  return { v, cloud, url, mails, client, web, inCloud, remove };
}
const noteFiles = (count) => Array.from({ length: count }, (_, n) => `Mini Notes/Note ${String(n).padStart(2, '0')}.md`);
const cloudPaths = (files) => files.map((path) => path.startsWith('Mini Notes/.attachments/') ? `attachments/${path.slice(24)}` : `notes/${path.slice(11)}`).sort();

test('missing notes: a notes folder that is suddenly empty deletes nothing in the cloud, and "put them back" brings everything back', async (t) => {
  const files = [...noteFiles(20), 'Mini Notes/Archive/Old.md', 'Mini Notes/Trash/Thrown.md', ...[1, 2, 3].map((n) => `Mini Notes/.attachments/photo-${n}.jpg`)];
  const { v, cloud, inCloud, remove, url, mails } = await missingSetup(t, files);
  // Another folder with the same name stands where the notes were: every file is gone, the folders are there.
  remove(files);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 21 notes are missing on this device. They are still in your cloud: choose what should happen with "Review".');
  assert.deepEqual(await inCloud(), cloudPaths(files));
  assert.equal(cloud.missing.length, 1);
  assert.equal(cloud.missing[0].files.length, 25);
  const said = cloud.missingWords(cloud.missing[0]);
  assert.equal(said.title, '21 notes are missing on this device');
  assert.equal(said.body, 'They were in "Mini Notes" at the last sync and are not there now. They are still in your cloud.');
  assert.equal(said.also, 'Also missing: 3 attached files and 1 note from the trash. The same choice goes for them.');
  assert.deepEqual([said.restore, said.remove], ['Put them back on this device', 'Delete all 25 files from the cloud too']);
  // The way to answer is said once, not after every sync.
  assert.deepEqual(globalThis.notices, ['21 notes are missing on this device. They are still in your cloud. Choose what should happen.']);
  await cloud.syncNow();
  assert.equal(globalThis.notices.length, 1);
  assert.equal(cloud.missing[0].files.length, 25);
  // Sync off and on again does not answer the question, and neither does logging in again. With sync off nothing is
  // looked at, so the notice goes away, also when sync is turned off in the middle of a sync: the sync that is
  // stopped does not put it back. The first sync after that says the question again.
  let off;
  t.after(() => { globalThis.afterRequest = undefined; });
  globalThis.afterRequest = () => { globalThis.afterRequest = undefined; off = cloud.setEnabled(false); };
  await cloud.syncNow();
  await off;
  assert.deepEqual(cloud.missing, []);
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [1, 1]);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.equal(cloud.missing[0].files.length, 25);
  assert.deepEqual(await inCloud(), cloudPaths(files));
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [2, 1]);
  const again = await logIn({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  await cloud.finishSignIn(await confirmLogin(again, mails.filter((mail) => mail.kind === 'login').at(-1).code), 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.equal(cloud.missing[0].files.length, 25);
  assert.deepEqual(await inCloud(), cloudPaths(files));
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [3, 2]);
  // A new note made meanwhile goes up as always.
  v.put('Mini Notes/New.md', 'Made while the others wait');
  await cloud.syncNow();
  assert.match(cloud.status, /^Synced\. 1 up, 0 down, 0 removed\. 21 notes are missing on this device\./);
  // The answer: everything comes back, nothing changed in the cloud.
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '21 notes and 4 other files are back on this device.');
  assert.deepEqual(cloud.missing, []);
  for (const path of files) assert.equal(decode(v.files.get(path)), `Text of ${path}`, path);
  assert.equal(cloud.status, 'Synced. 0 up, 25 down, 0 removed.');
  assert.deepEqual(await inCloud(), cloudPaths([...files, 'Mini Notes/New.md']));
  // Nothing waits after the answer, so nothing new is said and the notice about the question goes away. An answer for
  // a question that is gone changes nothing.
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [3, 3]);
  assert.ok([...globalThis.notices, ...globalThis.hiddenNotices].every((text) => text === '21 notes are missing on this device. They are still in your cloud. Choose what should happen.'));
  assert.equal(await cloud.answerMissing({ files: [{ path: 'notes/Note 00.md', revision: 1 }] }, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.deepEqual(await inCloud(), cloudPaths([...files, 'Mini Notes/New.md']));
});

test('missing notes: "delete them in the cloud too" deletes what was shown, and notes gone since then wait for their own answer', async (t) => {
  const files = noteFiles(20), gone = files.slice(0, 15), later = files.slice(15, 18);
  const { v, cloud, inCloud, remove } = await missingSetup(t, files);
  remove(gone);
  await cloud.syncNow();
  const shown = cloud.missing[0];
  assert.equal(cloud.missingWords(shown).remove, 'Delete 15 from the cloud too');
  // Three more notes go missing while the window is open: they were never shown.
  remove(later);
  assert.equal(await cloud.answerMissing(shown, false), "Deleted 15 notes in the cloud too. You can bring them back from the cloud's trash for 30 days.");
  assert.deepEqual(await inCloud(), cloudPaths(files.slice(15)));
  assert.deepEqual(cloud.missing.map((list) => list.files.map((file) => file.path)), [cloudPaths(later)]);
  assert.match(cloud.status, /3 notes are missing on this device/);
  // The window closes after an answer. A notice says what is left, and the one about the answered question goes away.
  const first = '15 notes are missing on this device. They are still in your cloud. Choose what should happen.';
  assert.deepEqual([globalThis.notices, globalThis.hiddenNotices], [[first, '3 notes are missing on this device. They are still in your cloud. Choose what should happen.'], [first]]);
  // The same answer once more is for files that do not wait any more: the three stay.
  assert.equal(await cloud.answerMissing(shown, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.deepEqual(await inCloud(), cloudPaths(files.slice(15)));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '3 notes are back on this device.');
  assert.deepEqual(cloud.missing, []);
  assert.ok(later.every((path) => v.files.has(path)));
});

test('missing notes: with the notes folder itself gone one note is enough, and the question stays when the folder is made again', async (t) => {
  const files = noteFiles(3);
  const { v, cloud, inCloud } = await missingSetup(t, files);
  // The rest of the vault is still there; only the notes folder is gone.
  v.put('Other/Elsewhere.md', 'Never part of the cloud');
  await v.plugin.app.vault.adapter.rmdir('Mini Notes');
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. Your notes folder is missing on this device. Your 3 notes are still in your cloud: choose what should happen with "Review".');
  assert.equal(cloud.missingWords(cloud.missing[0]).body, '"Mini Notes" was there at the last sync and is gone now. Your 3 notes are still in your cloud.');
  assert.deepEqual(await inCloud(), cloudPaths(files));
  // A new note makes the folder again before the answer: the three still wait.
  v.put('Mini Notes/New.md', 'A new note');
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 1 up, 0 down, 0 removed. 3 notes are missing on this device. They are still in your cloud: choose what should happen with "Review".');
  assert.deepEqual(await inCloud(), cloudPaths([...files, 'Mini Notes/New.md']));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '3 notes are back on this device.');
  assert.ok(files.every((path) => v.files.has(path)));
  // One note of one is under every limit: only the folder that is gone makes the sync ask. "Put it back" while the
  // folder is still gone makes the folder again.
  const single = noteFiles(1), second = await missingSetup(t, single);
  await second.v.plugin.app.vault.adapter.rmdir('Mini Notes');
  await second.cloud.syncNow();
  assert.equal(second.cloud.status, 'Synced. 0 up, 0 down, 0 removed. Your notes folder is missing on this device. Your note is still in your cloud: choose what should happen with "Review".');
  assert.deepEqual(await second.inCloud(), cloudPaths(single));
  assert.equal(second.cloud.missingWords(second.cloud.missing[0]).restore, 'Put it back on this device');
  assert.equal(await second.cloud.answerMissing(second.cloud.missing[0], true), '1 note is back on this device.');
  assert.deepEqual([...second.v.files.keys()].sort(), single);
  assert.equal(second.cloud.status, 'Synced. 0 up, 1 down, 0 removed.');
  // With the folder still there, that one note is an ordinary deletion.
  const third = await missingSetup(t, single);
  third.remove(single);
  await third.cloud.syncNow();
  assert.equal(third.cloud.status, 'Synced. 0 up, 0 down, 1 removed.');
  assert.deepEqual([third.cloud.missing, await third.inCloud()], [[], []]);
});

test('missing notes: 9 of 30 notes gone with the folder still there is under the limit, an ordinary deletion', async (t) => {
  const files = noteFiles(30);
  const { cloud, inCloud, remove } = await missingSetup(t, files);
  remove(files.slice(0, 9));
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 9 removed.');
  assert.deepEqual(cloud.missing, []);
  assert.deepEqual(await inCloud(), cloudPaths(files.slice(9)));
  assert.deepEqual(globalThis.notices, []);
});

test('missing notes: what an open question asked about waits on after an answer that was cut off, and an emptied trash goes on meanwhile', async (t) => {
  const photos = Array.from({ length: 12 }, (_, n) => `Mini Notes/.attachments/photo-${String(n).padStart(2, '0')}.jpg`);
  const trash = [1, 2, 3].map((n) => `Mini Notes/Trash/Thrown ${n}.md`);
  const files = [...noteFiles(3), ...trash, ...photos];
  const { v, cloud, inCloud, remove } = await missingSetup(t, files);
  remove(photos);
  await cloud.syncNow();
  const said = cloud.missingWords(cloud.missing[0]);
  assert.equal(said.title, '12 attached files are missing on this device');
  assert.equal(said.body, 'They were in "Mini Notes/.attachments" at the last sync and are not there now. They are still in your cloud. Notes that show them lose them if you delete them.');
  // "Put them back" loses its connection after 8 of the 12.
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let reads = 0;
  globalThis.fetch = async (url, options) => {
    if ((options?.method ?? 'GET') === 'GET' && /\/api\/v1\/objects\/[^/?]+$/.test(String(url)) && ++reads > 8) throw new TypeError('fetch failed');
    return real(url, options);
  };
  await assert.rejects(cloud.answerMissing(cloud.missing[0], true), TypeError);
  globalThis.fetch = real;
  assert.equal(photos.filter((path) => v.files.has(path)).length, 8);
  // The 4 that are left are under the limit for attachments by themselves. They still wait: the question is open.
  // The trash is emptied meanwhile: that was thrown away before, so it goes on.
  remove(trash);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 3 removed. 4 attached files are missing on this device. They are still in your cloud: choose what should happen with "Review".');
  assert.deepEqual(await inCloud(), cloudPaths([...noteFiles(3), ...photos]));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '4 files are back on this device.');
  assert.ok(photos.every((path) => v.files.has(path)));
  assert.deepEqual(cloud.missing, []);
});

test('missing notes: a shared group asks for its own notes, and "delete" is for everyone', async (t) => {
  const { v, cloud, deleted, local } = await groupSetup(t);
  globalThis.notices = [];
  t.after(() => { globalThis.notices = undefined; });
  const notes = [`${local}/Groceries.md`, `${local}/Second.md`];
  for (const path of notes) v.files.delete(path);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 2 notes of "Family" are missing on this device. They are still in the group: choose what should happen with "Review".');
  assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [false, false]);
  assert.equal(cloud.missing.length, 1);
  assert.equal(cloud.missing[0].group, 'Family');
  const said = cloud.missingWords(cloud.missing[0]);
  assert.deepEqual([said.title, said.body, said.remove], ['2 notes of "Family" are missing on this device', "They were in this group's folder at the last sync and are not there now. They are still in the group.", 'Delete 2 for everyone']);
  assert.deepEqual(globalThis.notices, ['2 notes of "Family" are missing on this device. They are still in the group. Choose what should happen.']);
  // A new start reads the question back from the group's own state: it is there before a sync has reached the cloud.
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const again = new CloudController(v.plugin, v.store);
  await assert.rejects(again.syncNow(), TypeError);
  globalThis.fetch = real;
  assert.equal(again.missing[0]?.group, 'Family');
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '2 notes are back on this device.');
  assert.ok(notes.every((path) => v.files.has(path)));
  assert.deepEqual(cloud.missing, []);
  // A window that is behind: it shows both notes, one came back by itself and went missing again. The answer is for
  // the one the last sync still asked about, and the person hears that the other still waits.
  for (const path of notes) v.files.delete(path);
  await cloud.syncNow();
  const behind = cloud.missing[0];
  v.put(notes[1], 'Second');
  await cloud.syncNow();
  assert.deepEqual(cloud.missing[0].files.map((file) => file.path), ['notes/Groceries.md']);
  v.files.delete(notes[1]);
  assert.equal(await cloud.answerMissing(behind, true), '1 note is back on this device. 1 file still waits: choose again with "Review".');
  assert.deepEqual(cloud.missing[0].files.map((file) => file.path), ['notes/Second.md']);
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '1 note is back on this device.');
  assert.ok(notes.every((path) => v.files.has(path)));
  assert.deepEqual(cloud.missing, []);
  // Gone again, and now the answer is to delete: gone for everyone.
  for (const path of notes) v.files.delete(path);
  await cloud.syncNow();
  assert.equal(await cloud.answerMissing(cloud.missing[0], false), 'Deleted 2 notes for everyone.');
  assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [true, true]);
  assert.deepEqual(cloud.missing, []);
  assert.doesNotMatch(cloud.status, /missing/);
});

test('missing notes: a file that iCloud took off this device is left alone, not read as deleted', async (t) => {
  const files = [...noteFiles(4), 'Mini Notes/.attachments/photo.jpg'];
  const { v, cloud, inCloud } = await missingSetup(t, files);
  // iCloud leaves ".<name>.icloud" where the file was.
  const away = [files[0], files[4]];
  for (const path of away) {
    v.files.delete(path);
    v.put(path.replace(/[^/]+$/, (name) => `.${name}.icloud`), 'placeholder');
  }
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 2 files are in iCloud and not on this device right now: photo.jpg, Note 00.md. They sync once iCloud has downloaded them.');
  assert.deepEqual(await inCloud(), cloudPaths(files));
  assert.deepEqual(cloud.missing, []);
  // iCloud brings them back: nothing to say any more.
  for (const path of away) {
    v.files.delete(path.replace(/[^/]+$/, (name) => `.${name}.icloud`));
    v.put(path, `Text of ${path}`);
  }
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed.');
  assert.deepEqual(await inCloud(), cloudPaths(files));
});

test('missing notes: an answer for a group never reaches an own note of the same name, and the other way round', async (t) => {
  for (const groupFirst of [true, false]) {
    const { v, cloud, deleted, local } = await groupSetup(t);
    const own = ['Mini Notes/Mine.md', 'Mini Notes/Groceries.md', 'Mini Notes/Second.md'], shared = [`${local}/Groceries.md`, `${local}/Second.md`];
    v.put(own[1], 'My own groceries');
    v.put(own[2], 'My own second note');
    await cloud.syncNow();
    // The own cloud, as this device's connection reads it.
    const ownCloud = async () => (await remoteFiles(cloud.connection, { cursor: 0, objects: {} })).filter((file) => !file.deleted).map((file) => file.path).sort();
    assert.deepEqual(await ownCloud(), ['notes/Groceries.md', 'notes/Mine.md', 'notes/Second.md']);
    // All own notes and both notes of the group are gone from this device: two questions, each about its own files,
    // and each with a notice of its own.
    globalThis.notices = [];
    globalThis.hiddenNotices = [];
    t.after(() => { globalThis.notices = undefined; globalThis.hiddenNotices = undefined; });
    const mine = '3 notes are missing on this device. They are still in your cloud. Choose what should happen.';
    const family = '2 notes of "Family" are missing on this device. They are still in the group. Choose what should happen.';
    for (const path of [...own, ...shared]) v.files.delete(path);
    await cloud.syncNow();
    assert.deepEqual(cloud.missing.map((list) => [list.group, list.files.map((file) => file.path)]), [[undefined, ['notes/Groceries.md', 'notes/Mine.md', 'notes/Second.md']], ['Family', ['notes/Groceries.md', 'notes/Second.md']]]);
    assert.match(cloud.status, /3 notes are missing on this device\. .* 2 notes of "Family" are missing on this device\./);
    assert.deepEqual([globalThis.notices, globalThis.hiddenNotices], [[mine, family], []]);
    if (groupFirst) {
      assert.equal(await cloud.answerMissing(cloud.missing[1], false), 'Deleted 2 notes for everyone.');
      assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [true, true]);
      assert.deepEqual(await ownCloud(), ['notes/Groceries.md', 'notes/Mine.md', 'notes/Second.md'], 'The own notes are still in the own cloud');
      assert.deepEqual(cloud.missing.map((list) => [list.group, list.files.length]), [[undefined, 3]]);
      // The notice of the question that is answered goes; the other one stays on screen.
      assert.deepEqual(globalThis.hiddenNotices, [family]);
      assert.equal(await cloud.answerMissing(cloud.missing[0], true), '3 notes are back on this device.');
      assert.equal(decode(v.files.get(own[1])), 'My own groceries');
      assert.ok(shared.every((path) => !v.files.has(path)));
      assert.deepEqual(globalThis.hiddenNotices, [family, mine]);
    } else {
      assert.equal(await cloud.answerMissing(cloud.missing[0], false), "Deleted 3 notes in the cloud too. You can bring them back from the cloud's trash for 30 days.");
      assert.deepEqual(await ownCloud(), []);
      assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [false, false], "The group's notes are still in the group");
      assert.deepEqual(cloud.missing.map((list) => [list.group, list.files.length]), [['Family', 2]]);
      assert.deepEqual(globalThis.hiddenNotices, [mine]);
      assert.equal(await cloud.answerMissing(cloud.missing[0], true), '2 notes are back on this device.');
      assert.equal(decode(v.files.get(shared[1])), 'Second');
      assert.ok(own.every((path) => !v.files.has(path)));
      assert.deepEqual(globalThis.hiddenNotices, [mine, family]);
    }
    assert.deepEqual(cloud.missing, []);
    assert.equal(globalThis.notices.length, 2);
  }
});

test('missing notes: what is left of a question still waits after sync off and on, logging in again and a restart', async (t) => {
  const files = noteFiles(8);
  const { v, cloud, inCloud, remove, url, mails } = await missingSetup(t, files);
  remove(files.slice(0, 5));
  await cloud.syncNow();
  assert.equal(cloud.missing[0].files.length, 5);
  // Three come back without an answer that ended: the two that are left are under the limit by themselves.
  for (const path of files.slice(0, 3)) v.put(path, `Text of ${path}`);
  await cloud.syncNow();
  const left = cloudPaths(files.slice(3, 5));
  const waiting = (controller) => controller.missing.map((list) => list.files.map((file) => file.path));
  assert.deepEqual(waiting(cloud), [left]);
  assert.match(cloud.status, /^Synced\. 0 up, 0 down, 0 removed\. 2 notes are missing on this device\./);
  // Sync off and on.
  await cloud.setEnabled(false);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.deepEqual([waiting(cloud), await inCloud()], [[left], cloudPaths(files)]);
  // Logging in again on this device.
  const again = await logIn({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  await cloud.finishSignIn(await confirmLogin(again, mails.filter((mail) => mail.kind === 'login').at(-1).code), 'eric@example.com');
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.deepEqual([waiting(cloud), await inCloud()], [[left], cloudPaths(files)]);
  // Obsidian closes while a sync runs and another one waits behind it (as after an edit, or the minute timer): the
  // notice goes, and the part of the plugin that stops says nothing more, also not from the sync that was waiting.
  const said = globalThis.notices.length, taken = globalThis.hiddenNotices.length;
  t.after(() => { globalThis.afterRequest = undefined; });
  globalThis.afterRequest = () => { globalThis.afterRequest = undefined; cloud.lock(); };
  await Promise.all([cloud.syncNow(), cloud.syncNow()]);
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [said, taken + 1]);
  // Opened again: the question is read back before the first sync, that sync keeps it and says it once.
  const restarted = new CloudController(v.plugin, v.store);
  await restarted.syncNow();
  assert.deepEqual([waiting(restarted), await inCloud()], [[left], cloudPaths(files)]);
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [said + 1, taken + 1]);
  assert.equal(await restarted.answerMissing(restarted.missing[0], true), '2 notes are back on this device.');
  assert.deepEqual([...v.files.keys()].sort(), files);
  assert.deepEqual(await inCloud(), cloudPaths(files));
});

test('missing notes: an answer from a window that is behind says what still waits, and an answer that was applied is told when the rest of that sync fails', async (t) => {
  const files = noteFiles(20), gone = files.slice(0, 15);
  const { v, cloud, inCloud, remove } = await missingSetup(t, files);
  remove(gone);
  await cloud.syncNow();
  const behind = cloud.missing[0];
  // Five come back by themselves, a sync sees that, and they go missing again: the window still shows all fifteen.
  for (const path of gone.slice(0, 5)) v.put(path, `Text of ${path}`);
  await cloud.syncNow();
  assert.equal(cloud.missing[0].files.length, 10);
  remove(gone.slice(0, 5));
  assert.equal(await cloud.answerMissing(behind, true), '10 notes are back on this device. 5 files still wait: choose again with "Review".');
  assert.deepEqual(cloud.missing[0].files.map((file) => file.path), cloudPaths(gone.slice(0, 5)));
  assert.deepEqual(await inCloud(), cloudPaths(files));
  // The answer for those five is applied, and then something else in that sync fails: the person hears what the
  // answer did, and the status says what went wrong.
  const assets = v.plugin.resolveAssetsFolder;
  v.plugin.resolveAssetsFolder = () => { if (gone.every((path) => v.files.has(path))) throw new Error('Something else failed.'); return assets(); };
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '5 notes are back on this device.');
  v.plugin.resolveAssetsFolder = assets;
  assert.equal(cloud.status, 'Something else failed.');
  assert.deepEqual(cloud.missing, []);
  // The notice about the question that is answered is gone, although that sync never came to its notices.
  assert.equal(globalThis.hiddenNotices.at(-1), '5 notes are missing on this device. They are still in your cloud. Choose what should happen.');
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed.');
  assert.deepEqual([...v.files.keys()].sort(), files);
  assert.deepEqual(await inCloud(), cloudPaths(files));
});

test('missing notes: a photo that goes missing while a question is open joins it, and the notice follows what the question says', async (t) => {
  const photo = 'Mini Notes/.attachments/photo.jpg', thrown = 'Mini Notes/Trash/Thrown.md';
  const files = [...noteFiles(20), thrown, photo], gone = files.slice(0, 15);
  const { v, cloud, inCloud, remove } = await missingSetup(t, files);
  remove(gone);
  await cloud.syncNow();
  const first = '15 notes are missing on this device. They are still in your cloud. Choose what should happen.';
  assert.deepEqual(globalThis.notices, [first]);
  // "Delete forever" on the note in the trash takes its photo along: the note goes on, the photo waits with the 15.
  remove([thrown, photo]);
  await cloud.syncNow();
  assert.match(cloud.status, /^Synced\. 0 up, 0 down, 1 removed\. 15 notes are missing on this device\./);
  assert.deepEqual(await inCloud(), cloudPaths([...noteFiles(20), photo]));
  assert.deepEqual(cloud.missing[0].files.map((file) => file.path), cloudPaths([...gone, photo]));
  assert.equal(cloud.missingWords(cloud.missing[0]).also, 'Also missing: 1 attached file. The same choice goes for it.');
  // The notice would say the same words, so it stays as it is.
  assert.deepEqual([globalThis.notices, globalThis.hiddenNotices], [[first], []]);
  // One more note is gone: the question says something else, so the old notice goes and a new one comes.
  remove([files[15]]);
  await cloud.syncNow();
  assert.deepEqual([globalThis.notices.slice(1), globalThis.hiddenNotices], [['16 notes are missing on this device. They are still in your cloud. Choose what should happen.'], [first]]);
  // The answer brings the photo back with the notes, and the notice about the question goes away.
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '16 notes and 1 other file are back on this device.');
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [2, 2]);
  assert.ok(v.files.has(photo) && !v.files.has(thrown));
  assert.deepEqual(await inCloud(), cloudPaths([...noteFiles(20), photo]));
});

test('missing notes: each open question has its own notice, which goes away when that question is answered', async (t) => {
  const { v, cloud, local } = await groupSetup(t);
  globalThis.notices = [];
  globalThis.hiddenNotices = [];
  t.after(() => { globalThis.notices = undefined; globalThis.hiddenNotices = undefined; });
  const own = ['Mini Notes/Mine.md', 'Mini Notes/Two.md', 'Mini Notes/Three.md'];
  v.put(own[1], 'Two');
  v.put(own[2], 'Three');
  await cloud.syncNow();
  for (const path of own) v.files.delete(path);
  await cloud.syncNow();
  const first = '3 notes are missing on this device. They are still in your cloud. Choose what should happen.';
  const family = '2 notes of "Family" are missing on this device. They are still in the group. Choose what should happen.';
  assert.deepEqual(globalThis.notices, [first]);
  // The group's notes go missing after that: the group gets a notice of its own, next to the first one, and a sync
  // that changes nothing says neither again.
  for (const path of [`${local}/Groceries.md`, `${local}/Second.md`]) v.files.delete(path);
  await cloud.syncNow();
  assert.deepEqual([globalThis.notices, globalThis.hiddenNotices], [[first, family], []]);
  await cloud.syncNow();
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices.length], [2, 0]);
  assert.deepEqual(cloud.missing.map((list) => [list.group, list.files.length]), [[undefined, 3], ['Family', 2]]);
  // The own notes are put back: their notice goes, the group's stays as it is.
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '3 notes are back on this device.');
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices], [2, [first]]);
  // The same own notes go missing once more: a question that comes back is said again.
  for (const path of own) v.files.delete(path);
  await cloud.syncNow();
  assert.deepEqual([globalThis.notices.slice(2), globalThis.hiddenNotices], [[first], [first]]);
  // The group is answered: its notice goes, and the one about the own notes stays.
  assert.equal(await cloud.answerMissing(cloud.missing[1], true), '2 notes are back on this device.');
  assert.deepEqual([globalThis.notices.length, globalThis.hiddenNotices], [3, [first, family]]);
  assert.deepEqual(cloud.missing.map((list) => [list.group, list.files.length]), [[undefined, 3]]);
});

// The same brake the other way in the plugin (design A10, phase R4): another device deleted many files in the cloud
// and this device still has them. `dropInCloud` is that other device: an app from before the brake, or the web app.
const dropInCloud = async (web, paths, revision = 1) => { for (const path of cloudPaths(paths)) await web.remove(await objectId(web.credentials.vaultKey, path), revision); };
// The web app throws notes away: each deleted version says so itself, inside its encrypted manifest.
const throwAwayInWebApp = async (web, paths, revision = 1) => { for (const path of cloudPaths(paths)) await web.removeByHand(await objectId(web.credentials.vaultKey, path), revision); };

test('missing notes, the other way: many notes deleted in the cloud stay on this device, and "put them back" uploads them again', async (t) => {
  const files = [...noteFiles(20), ...[1, 2, 3].map((n) => `Mini Notes/.attachments/photo-${n}.jpg`)], gone = files.slice(0, 15);
  const { v, cloud, inCloud, web } = await missingSetup(t, files);
  await dropInCloud(web, gone);
  assert.deepEqual(await inCloud(), cloudPaths(files.slice(15)));
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 15 notes were deleted in your cloud. They are still on this device: choose what should happen with "Review".');
  assert.ok(gone.every((path) => v.files.has(path)) && v.trashed.length === 0, 'Nothing is removed here');
  assert.deepEqual(cloud.missing.map((list) => [list.removed, list.files.length]), [[true, 15]]);
  const said = cloud.missingWords(cloud.missing[0]);
  assert.deepEqual([said.title, said.body], ['15 notes were deleted in your cloud', 'They were in your cloud at the last sync and were deleted there since. They are still on this device.']);
  assert.deepEqual([said.restore, said.remove, said.also], ['Put them back in the cloud', 'Remove 15 from this device too', null]);
  // The way to answer is said once, not after every sync.
  const first = '15 notes were deleted in your cloud. They are still on this device. Choose what should happen.';
  assert.deepEqual(globalThis.notices, [first]);
  await cloud.syncNow();
  assert.equal(globalThis.notices.length, 1);
  // Another device puts 13 of them back. The two that are left are under every limit by themselves: they wait because
  // the question is kept with the shared state, also through sync off and on and a new start.
  for (const path of gone.slice(0, 13)) await web.write(cloudPaths([path])[0], text(`Text of ${path}`), 2);
  await cloud.setEnabled(false);
  assert.deepEqual(cloud.missing, []);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.deepEqual(cloud.missing.map((list) => [list.removed, list.files.map((file) => file.path)]), [[true, cloudPaths(gone.slice(13))]]);
  const again = new CloudController(v.plugin, v.store);
  await again.syncNow();
  assert.deepEqual(again.missing.map((list) => [list.removed, list.files.length]), [[true, 2]]);
  assert.ok(gone.every((path) => v.files.has(path)) && v.trashed.length === 0);
  // A new note made meanwhile goes up as always.
  v.put('Mini Notes/New.md', 'Made while the others wait');
  await cloud.syncNow();
  assert.match(cloud.status, /^Synced\. 1 up, 0 down, 0 removed\. 2 notes were deleted in your cloud\./);
  // The answer: the notes are in the cloud again, as this device has them. Nothing changed here.
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '2 notes are back in the cloud.');
  assert.deepEqual(cloud.missing, []);
  assert.equal(cloud.status, 'Synced. 2 up, 0 down, 0 removed.');
  assert.deepEqual(await inCloud(), cloudPaths([...files, 'Mini Notes/New.md']));
  for (const path of files) assert.equal(decode(v.files.get(path)), `Text of ${path}`, path);
  // An answer for a question that is gone changes nothing.
  assert.equal(await cloud.answerMissing({ files: [{ path: 'notes/Note 00.md', revision: 2 }], removed: true }, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.ok(v.files.has('Mini Notes/Note 00.md') && v.trashed.length === 0);
});

test('missing notes, the other way: "remove them here too" removes what was shown, and notes deleted there since then wait for their own answer', async (t) => {
  const files = noteFiles(20), gone = files.slice(0, 15), later = files.slice(15, 18);
  const { v, cloud, inCloud, web } = await missingSetup(t, files);
  await dropInCloud(web, gone);
  await cloud.syncNow();
  const shown = cloud.missing[0];
  assert.equal(cloud.missingWords(shown).remove, 'Remove 15 from this device too');
  // Three more notes are deleted in the cloud while the window is open: they were never shown. And one note of the
  // window came back there and was deleted again: that is another deletion than the window showed.
  await dropInCloud(web, later);
  await web.write(cloudPaths([gone[0]])[0], text(`Text of ${gone[0]}`), 2);
  await dropInCloud(web, [gone[0]], 3);
  assert.equal(await cloud.answerMissing(shown, false), "Removed 14 notes from this device too. The cloud's trash may still have them. 1 file still waits: choose again with \"Review\".");
  // They went the way every deletion from the cloud goes here: to Obsidian's trash.
  assert.ok(gone.slice(1).every((path) => !v.files.has(path)) && [gone[0], ...later].every((path) => v.files.has(path)));
  assert.deepEqual(v.trashed.map(([path]) => path).sort(), gone.slice(1));
  assert.deepEqual(cloud.missing.map((list) => [list.removed, list.files.map((file) => [file.path, file.revision])]), [[true, [[cloudPaths([gone[0]])[0], 4], ...cloudPaths(later).map((path) => [path, 2])]]]);
  assert.match(cloud.status, /4 notes were deleted in your cloud/);
  const first = '15 notes were deleted in your cloud. They are still on this device. Choose what should happen.';
  assert.deepEqual([globalThis.notices, globalThis.hiddenNotices], [[first, '4 notes were deleted in your cloud. They are still on this device. Choose what should happen.'], [first]]);
  // The same answer once more is for deletions that do not wait any more: the four stay.
  assert.equal(await cloud.answerMissing(shown, false), 'Nothing was changed. 1 file still waits: choose again with "Review".');
  assert.ok([gone[0], ...later].every((path) => v.files.has(path)));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '4 notes are back in the cloud.');
  assert.deepEqual(cloud.missing, []);
  assert.deepEqual(await inCloud(), cloudPaths([gone[0], ...files.slice(15)]));
});

test('missing notes, the other way: 9 of 30 notes deleted in the cloud is under the limit, and notes moved there never ask', async (t) => {
  const files = noteFiles(30);
  const { v, cloud, web } = await missingSetup(t, files);
  await dropInCloud(web, files.slice(0, 9));
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 9 removed.');
  assert.deepEqual(cloud.missing, []);
  assert.equal(v.trashed.length, 9);
  // 12 notes moved to the trash on another device: the same content under another name, then the old names deleted.
  const moved = files.slice(9, 21);
  for (const path of moved) await web.write(`notes/Trash/${path.slice(11)}`, text(`Text of ${path}`), 0);
  await dropInCloud(web, moved);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 12 down, 12 removed.');
  assert.deepEqual(cloud.missing, []);
  assert.ok(moved.every((path) => !v.files.has(path) && v.files.has(`Mini Notes/Trash/${path.slice(11)}`)));
});

test('missing notes, the other way: notes thrown away in the web app go from this device as always, and nobody is asked; deleted forever there they wait', async (t) => {
  const files = [...noteFiles(20), 'Mini Notes/.attachments/photo-1.jpg'], gone = files.slice(0, 15);
  const { v, cloud, web } = await missingSetup(t, files);
  await throwAwayInWebApp(web, gone);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 15 removed.');
  assert.deepEqual([cloud.missing, globalThis.notices], [[], []]);
  assert.deepEqual(v.trashed.length, 15);
  assert.ok(gone.every((path) => !v.files.has(path)) && files.slice(15).every((path) => v.files.has(path)));
  // The 5 that are left, all of them, and the photo: thrown away there too, and gone here too.
  await throwAwayInWebApp(web, files.slice(15));
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 6 removed.');
  assert.deepEqual([cloud.missing, v.files.size], [[], 0]);
  // Deleted forever in the web app is never by hand: that also goes on top of a deletion another app made. 12 notes
  // are made again here and deleted forever there before this device syncs: they stay, and the question comes.
  const again = noteFiles(12);
  for (const path of again) v.put(path, `Again ${path}`);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 12 up, 0 down, 0 removed.');
  for (const path of cloudPaths(again)) await web.purge(path, 3);
  await cloud.syncNow();
  assert.deepEqual(cloud.missing.map((list) => [list.removed, list.files.length]), [[true, 12]]);
  assert.ok(again.every((path) => v.files.has(path)) && v.trashed.length === 21, 'Nothing more is removed here');
});

test('missing notes, the other way: both questions can be open at once, and an answer for one never reaches the other',async (t) => {
  const files = noteFiles(12), here = files.slice(0, 6), there = files.slice(6);
  const { v, cloud, inCloud, remove, web } = await missingSetup(t, files);
  // Six notes are gone from this device and the other six were deleted in the cloud: each is all the other leaves.
  remove(here);
  await dropInCloud(web, there);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 6 notes are missing on this device. They are still in your cloud: choose what should happen with "Review". 6 notes were deleted in your cloud. They are still on this device: choose what should happen with "Review".');
  assert.deepEqual(cloud.missing.map((list) => [!!list.removed, list.files.map((file) => file.path)]), [[false, cloudPaths(here)], [true, cloudPaths(there)]]);
  assert.equal(globalThis.notices.length, 2);
  const [gone, dropped] = cloud.missing;
  // The files of one question under the other question's answer are no files anybody was asked about.
  assert.equal(await cloud.answerMissing({ files: gone.files, removed: true }, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.equal(await cloud.answerMissing({ files: dropped.files }, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.deepEqual(await inCloud(), cloudPaths(here));
  assert.ok(there.every((path) => v.files.has(path)) && v.trashed.length === 0);
  assert.deepEqual(cloud.missing.map((list) => [!!list.removed, list.files.length]), [[false, 6], [true, 6]]);
  // "Put them back in the cloud" for the six that are here: the other question still waits.
  assert.equal(await cloud.answerMissing(dropped, true), '6 notes are back in the cloud.');
  assert.deepEqual(cloud.missing.map((list) => [!!list.removed, list.files.length]), [[false, 6]]);
  assert.deepEqual(await inCloud(), cloudPaths(files));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '6 notes are back on this device.');
  assert.deepEqual(cloud.missing, []);
  assert.ok(files.every((path) => v.files.has(path)));
  assert.equal(cloud.status, 'Synced. 0 up, 6 down, 0 removed.');
});

test('missing notes, the other way: a shared group asks for notes deleted in the group, and "put them back" is for everyone', async (t) => {
  const { v, cloud, eric, space, deleted, local } = await groupSetup(t);
  globalThis.notices = [];
  globalThis.hiddenNotices = [];
  t.after(() => { globalThis.notices = undefined; globalThis.hiddenNotices = undefined; });
  const notes = [`${local}/Groceries.md`, `${local}/Second.md`], group = spaceClient(eric, space.id, space.key);
  const drop = async (revision) => { for (const path of ['notes/Groceries.md', 'notes/Second.md']) await group.remove(await objectId(space.key, path), revision); };
  // Another member's device deletes both notes of the group: all the notes it has.
  await drop(1);
  await cloud.syncNow();
  assert.equal(cloud.status, 'Synced. 0 up, 0 down, 0 removed. 2 notes of "Family" were deleted in the group. They are still on this device: choose what should happen with "Review".');
  assert.ok(notes.every((path) => v.files.has(path)));
  assert.deepEqual(cloud.missing.map((list) => [list.group, list.removed, list.files.length]), [['Family', true, 2]]);
  const said = cloud.missingWords(cloud.missing[0]);
  assert.deepEqual([said.title, said.body], ['2 notes of "Family" were deleted in the group', 'They were in the group at the last sync and were deleted there since. They are still on this device.']);
  assert.deepEqual([said.restore, said.remove], ['Put them back for everyone', 'Remove 2 from this device too']);
  assert.deepEqual(globalThis.notices, ['2 notes of "Family" were deleted in the group. They are still on this device. Choose what should happen.']);
  // Another member puts one of the two back. The one that is left is under every limit by itself: it waits because
  // the question is kept in the group's own state, and a new start reads it back from there.
  await group.write('notes/Second.md', text('Second'), 2);
  const again = new CloudController(v.plugin, v.store);
  await again.syncNow();
  assert.deepEqual(again.missing.map((list) => [list.group, list.removed, list.files.map((file) => file.path)]), [['Family', true, ['notes/Groceries.md']]]);
  await cloud.syncNow();
  assert.deepEqual(cloud.missing.map((list) => list.files.map((file) => file.path)), [['notes/Groceries.md']]);
  assert.ok(notes.every((path) => v.files.has(path)));
  // An answer for the group's files never reaches the own notes, and the other way round.
  assert.equal(await cloud.answerMissing({ files: cloud.missing[0].files, removed: true }, false), 'Nothing was changed: the files you saw do not wait for an answer any more.');
  assert.ok(notes.every((path) => v.files.has(path)) && v.files.has('Mini Notes/Mine.md'));
  assert.equal(await cloud.answerMissing(cloud.missing[0], true), '1 note is back in the group.');
  assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [false, false]);
  assert.deepEqual(cloud.missing, []);
  // Deleted there once more, and now the answer is to remove them here: gone from this device, still deleted in the group.
  await drop(3);
  await cloud.syncNow();
  // A window that is behind: it shows both notes, and one of them came back in the group and was deleted there again.
  // The answer is for the deletion the window showed, and the person hears that the other note still waits.
  const behind = cloud.missing[0];
  await group.write('notes/Second.md', text('Second'), 4);
  await group.remove(await objectId(space.key, 'notes/Second.md'), 5);
  assert.equal(await cloud.answerMissing(behind, false), 'Removed 1 note from this device too. 1 file still waits: choose again with "Review".');
  assert.ok(!v.files.has(notes[0]) && v.files.has(notes[1]));
  assert.deepEqual(cloud.missing.map((list) => [list.group, list.removed, list.files]), [['Family', true, [{ path: 'notes/Second.md', revision: 6 }]]]);
  assert.equal(await cloud.answerMissing(cloud.missing[0], false), 'Removed 1 note from this device too.');
  assert.ok(notes.every((path) => !v.files.has(path)));
  assert.deepEqual([await deleted('notes/Groceries.md'), await deleted('notes/Second.md')], [true, true]);
  assert.deepEqual(cloud.missing, []);
  assert.doesNotMatch(cloud.status, /deleted in the group/);
});

test('missing notes: what the sync does by itself to a file the window showed is not told as the answer', async (t) => {
  const files = noteFiles(20), gone = files.slice(0, 15);
  {
    // "Put them back" while one of the notes is back already, with a change: that one goes up, it was not put back.
    const { v, cloud, remove } = await missingSetup(t, files);
    remove(gone);
    await cloud.syncNow();
    const shown = cloud.missing[0];
    v.put(gone[0], 'Back, and changed');
    assert.equal(await cloud.answerMissing(shown, true), '14 notes are back on this device.');
    assert.equal(decode(v.files.get(gone[0])), 'Back, and changed');
  }
  {
    // "Delete them in the cloud too" while one of the notes is back as it was and was deleted in the cloud by another
    // device meanwhile: the sync removes that one here, the answer deleted the other 14.
    const { v, cloud, remove, web } = await missingSetup(t, files);
    remove(gone);
    await cloud.syncNow();
    const shown = cloud.missing[0];
    v.put(gone[0], `Text of ${gone[0]}`);
    await dropInCloud(web, [gone[0]]);
    assert.equal(await cloud.answerMissing(shown, false), "Deleted 14 notes in the cloud too. You can bring them back from the cloud's trash for 30 days.");
    assert.ok(!v.files.has(gone[0]));
    assert.deepEqual(cloud.missing, []);
  }
});

// How the notes folder of this vault and a cloud that replaced its own go together (start over, design A-1 rule 6).
async function replacedSetup(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [], email = 'eric@example.com', DAY = 24 * 60 * 60 * 1000;
  let now = Date.parse('2026-12-02T08:00:00Z');
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100, clock: () => now });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const code = (kind) => mails.filter((mail) => mail.kind === kind).at(-1).code;
  const v = vault();
  v.put('Mini Notes/Shopping.md', 'Milk');
  v.put('Mini Notes/Diary.md', 'For my eyes only');
  const cloud = new CloudController(v.plugin, v.store);
  const { client } = await confirmSignup(await signUp({ url, email, password: 'correct horse battery', deviceName: 'Obsidian on Windows' }), code('verify'));
  await cloud.finishSignIn(client, email);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 2 up, 0 down/);
  // "Forgot password" and "start an empty cloud" with only the code from the mail.
  const ask = async (more = {}) => startOver(await startReset({ url, email }), { code: code('reset'), newPassword: 'their own long password', deviceName: 'Browser', ...more });
  const inCloud = async (device) => (await remoteFiles(device, { cursor: 0, objects: {} })).filter((file) => !file.deleted).map((file) => file.path).sort();
  return { app, url, email, v, cloud, client, ask, inCloud, mails, advance: (ms) => { now += ms; }, time: () => now, DAY };
}

// A device of the new cloud lets this vault in (an approval; a pairing code stands in for it here).
const letIn = async (device) => CloudClient.claim({ pairingCode: (await device.makePairing('Obsidian')).pairingCode });

test('a start-over that waits shows on this device until it is cancelled here, put away with "It was me" or finished', async (t) => {
  const { v, cloud, client, ask, advance, time, DAY } = await replacedSetup(t);
  globalThis.notices = [];
  globalThis.hiddenNotices = [];
  t.after(() => { globalThis.notices = undefined; globalThis.hiddenNotices = undefined; });
  const said = /^Someone asked to start your JotDrop cloud over\. From .+ they can delete everything in your cloud and sign out all devices\. Was this not you\? Then someone can read your email: change your email password and choose "Cancel the request"\.$/;
  assert.equal(cloud.restartWaiting, null);
  await assert.rejects(ask(), (error) => error.code === 'restart-waiting');
  const asked = { requestedAt: new Date(time()).toISOString(), readyAt: new Date(time() + 7 * DAY).toISOString() };
  let changes = 0;
  const off = cloud.onChange(() => { changes++; });
  await cloud.syncNow();
  off();
  assert.ok(changes > 0);
  assert.deepEqual(cloud.restartWaiting, asked);
  assert.equal(globalThis.notices.length, 1);
  assert.match(globalThis.notices[0], said);
  // Said once: the next sync hears the same request.
  await cloud.syncNow();
  assert.equal(globalThis.notices.length, 1);

  // "Cancel the request": gone on the server, and the notice with it.
  await cloud.cancelRestart();
  assert.equal((await accountInfo(client)).restart, undefined);
  assert.equal(cloud.restartWaiting, null);
  assert.deepEqual(globalThis.hiddenNotices, [globalThis.notices[0]]);
  assert.equal(globalThis.notices.at(-1), 'The request to start over is cancelled. Nothing was deleted.');

  // A new request is a new notice. "It was me" puts it away on this device; the request itself stays.
  advance(61 * 1000);
  await assert.rejects(ask(), (error) => error.code === 'restart-waiting');
  await cloud.syncNow();
  assert.equal(globalThis.notices.filter((text) => said.test(text)).length, 2);
  await cloud.keepRestart();
  assert.equal(cloud.restartWaiting, null);
  assert.equal(globalThis.hiddenNotices.length, 2);
  assert.ok((await accountInfo(client)).restart);
  await cloud.syncNow();
  assert.equal(globalThis.notices.filter((text) => said.test(text)).length, 2);
  // Also after Obsidian starts again.
  const restarted = new CloudController(v.plugin, v.store);
  await restarted.syncNow();
  assert.equal(restarted.restartWaiting, null);
  assert.equal(globalThis.notices.filter((text) => said.test(text)).length, 2);

  // A device that never said "It was me" hears it at once when the settings read the cloud's status, also with sync off.
  const other = vault(), second = new CloudController(other.plugin, other.store);
  await second.finishSignIn(await letIn(client), 'eric@example.com');
  assert.equal(second.restartWaiting, null);
  second.learnRestart((await second.connection.status()).restart);
  assert.deepEqual(second.restartWaiting, (await accountInfo(client)).restart);
  assert.equal(globalThis.notices.filter((text) => said.test(text)).length, 3);
  await second.setEnabled(true);
  await second.syncNow();
  assert.equal(globalThis.notices.filter((text) => said.test(text)).length, 3);
  // Unloading the plugin takes its notice along.
  const more = vault(), third = new CloudController(more.plugin, more.store);
  await third.finishSignIn(await letIn(client), 'eric@example.com');
  third.learnRestart((await third.connection.status()).restart);
  assert.equal(globalThis.hiddenNotices.length, 2);
  third.lock();
  assert.equal(globalThis.hiddenNotices.length, 3);

  // Its day comes and it is finished: the devices are signed out, and there is nothing left to stop.
  advance(7 * DAY);
  await ask();
  await assert.rejects(second.syncNow(), (error) => error.status === 401);
  assert.equal(second.accessLost, true);
  assert.equal(second.restartWaiting, null);
  assert.equal(globalThis.hiddenNotices.length, 4);
});

test('signed in again in a cloud that replaced its own, nothing from this vault goes up before "Upload my notes"', async (t) => {
  const { v, cloud, ask, inCloud, advance, time, email, DAY } = await replacedSetup(t);
  assert.equal(await cloud.otherCloud(), null, 'The cloud this vault syncs with asks nothing');
  await assert.rejects(ask(), (error) => error.code === 'restart-waiting');
  advance(7 * DAY);
  const theirs = await ask(), restartedAt = new Date(time()).toISOString();
  await assert.rejects(cloud.syncNow(), (error) => error.status === 401);
  assert.equal(cloud.accessLost, true);
  await cloud.finishSignIn(await letIn(theirs.client), email);

  // The question names the day the server gives. Without an answer sync does not turn on, and nothing is sent.
  assert.deepEqual(await cloud.otherCloud(), { restartedAt });
  await assert.rejects(cloud.setEnabled(true), /belong to another cloud/);
  assert.equal(cloud.enabled, false);
  await assert.rejects(cloud.syncNow(), /Turn on cloud sync/);
  assert.deepEqual(await inCloud(theirs.client), []);
  // Also after Obsidian starts again, signed in to the new cloud.
  const restarted = new CloudController(v.plugin, v.store);
  assert.deepEqual(await restarted.otherCloud(), { restartedAt });
  await assert.rejects(restarted.setEnabled(true), /belong to another cloud/);

  // The settings toggle opens this question, not the usual one. "Stop" logs out; nothing was sent.
  globalThis.opened = [];
  globalThis.notices = [];
  t.after(() => { globalThis.opened = undefined; globalThis.notices = undefined; });
  const until = async (done) => { while (!done()) await new Promise((resolve) => setTimeout(resolve, 10)); };
  cloud.confirmEnable(() => {});
  await until(() => globalThis.opened.length > 0);
  assert.equal(globalThis.opened.length, 1);
  assert.deepEqual(globalThis.opened[0].other, { restartedAt });
  globalThis.opened[0].stop();
  await until(() => globalThis.notices.length > 0);
  assert.deepEqual(globalThis.notices, ['Logged out. Nothing from this vault was uploaded.']);
  assert.equal(cloud.signedIn, false);
  assert.deepEqual(await inCloud(theirs.client), []);
  assert.ok(v.files.has('Mini Notes/Diary.md'));

  // Signed in again the question is still there. "Upload my notes" turns sync on, and the notes go up.
  await cloud.finishSignIn(await letIn(theirs.client), email);
  assert.deepEqual(await cloud.otherCloud(), { restartedAt });
  await cloud.setEnabled(true, true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 2 up, 0 down/);
  assert.deepEqual(await inCloud(theirs.client), ['notes/Diary.md', 'notes/Shopping.md']);
  // From then on this is the vault's cloud: logging out and in again asks nothing.
  assert.equal(await cloud.otherCloud(), null);
  await cloud.logOut();
  await cloud.finishSignIn(await letIn(theirs.client), email);
  assert.equal(await cloud.otherCloud(), null);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.match(cloud.status, /Synced\. 0 up, 0 down/);
});

test('another cloud asks only when this vault has notes of an earlier one: not after starting over here, not for an empty vault', async (t) => {
  const { v, url, cloud, ask, inCloud, advance, email, mails, DAY } = await replacedSetup(t);
  // Starting over in this vault itself: the key was made here, so the notes go up as with a new account.
  await assert.rejects(ask(), (error) => error.code === 'restart-waiting');
  advance(7 * DAY);
  const mine = await ask();
  await cloud.finishSignIn(mine.client, email, true);
  assert.equal(await cloud.otherCloud(), null);
  await cloud.setEnabled(true);
  await cloud.syncNow();
  assert.deepEqual(await inCloud(mine.client), ['notes/Diary.md', 'notes/Shopping.md']);

  // Another account in the same vault: its cloud was never started over, so the question names no day.
  await cloud.logOut();
  const { client: other } = await confirmSignup(await signUp({ url, email: 'other@example.com', password: 'another long password', deviceName: 'Browser' }), mails.filter((mail) => mail.to === 'other@example.com' && mail.kind === 'verify').at(-1).code);
  await cloud.finishSignIn(await letIn(other), 'other@example.com');
  assert.deepEqual(await cloud.otherCloud(), { restartedAt: undefined });
  await assert.rejects(cloud.setEnabled(true), /belong to another cloud/);
  assert.deepEqual(await inCloud(other), []);
  // With nothing in the folders there is nothing to send, and nothing to ask.
  const notes = new Map(v.files);
  v.files.clear();
  assert.equal(await cloud.otherCloud(), null);
  for (const [path, bytes] of notes) v.files.set(path, bytes);
  // Other folders in this vault never synced with a cloud.
  v.plugin.settings.notesFolder = 'Elsewhere';
  v.plugin.settings.archiveFolder = 'Elsewhere/Archive';
  v.plugin.resolveAssetsFolder = () => 'Elsewhere/.attachments';
  v.put('Elsewhere/New.md', 'New');
  assert.equal(await cloud.otherCloud(), null);
});

test('a vault that synced before this version remembers its cloud from the sync state, also when it is already signed in to another', async (t) => {
  const { v, cloud, ask, inCloud, advance, time, email, DAY } = await replacedSetup(t);
  // As an earlier version left it: the sync state, and no record of the cloud these folders belong to.
  await v.store.delete('notes-cloud');
  await assert.rejects(ask(), (error) => error.code === 'restart-waiting');
  advance(7 * DAY);
  const theirs = await ask(), restartedAt = new Date(time()).toISOString();
  await assert.rejects(cloud.syncNow(), (error) => error.status === 401);
  // Signed in to the new cloud with that version, sync not turned on yet; then the update.
  await cloud.finishSignIn(await letIn(theirs.client), email);
  assert.equal(await cloud.otherCloud(), null);
  const updated = new CloudController(v.plugin, v.store);
  assert.deepEqual(await updated.otherCloud(), { restartedAt });
  await assert.rejects(updated.setEnabled(true), /belong to another cloud/);
  assert.deepEqual(await inCloud(theirs.client), []);
});

// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md, deel 5): Obsidian devices on one cloud, with the real
// label list of the plugin (src/labelList.ts) and the menu's own rename and delete (src/labelManager.ts).
const labelNote = (labels, body = 'Text') => `---\njotdrop_labels: ${JSON.stringify(labels)}\n---\n${body}`;
async function labelCloud(t, server = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-plugin-test-'));
  const mails = [];
  const app = await createCloudServer({ dataDir, signupTrial: 0, enrollmentToken: randomToken(), mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), freeDeviceLimit: 100, ...server });
  t.after(async () => { globalThis.afterRequest = undefined; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const pending = await signUp({ url, email: 'eric@example.com', password: 'correct horse battery', deviceName: 'Obsidian on Windows' });
  const { client } = await confirmSignup(pending, mails.find((mail) => mail.kind === 'verify').code);
  // A device: its own vault, signed in to the cloud, sync on. `local`: the labels made on it before (settings.localLabels).
  const device = async (signedIn, local = [], notes = {}) => {
    const v = vault();
    v.plugin.settings.localLabels = local;
    for (const [path, value] of Object.entries(notes)) v.put(path, value);
    const cloud = new CloudController(v.plugin, v.store);
    cloud.request = () => {};
    v.plugin.cloud = cloud;
    v.plugin.labels = new Labels(v.plugin);
    await cloud.finishSignIn(signedIn, 'eric@example.com');
    await cloud.setEnabled(true);
    const fileOf = (path) => v.plugin.app.vault.getAbstractFileByPath(path);
    return {
      v, cloud, labels: v.plugin.labels, sync: () => cloud.syncNow(), fileOf,
      names: () => v.plugin.labels.names().join('|'),
      // "Delete label" and "Rename label" in the label menu (src/view.ts): first the notes, then the list.
      delete: async (name) => { assert.equal((await deleteLabel(v.plugin.app, name, 'Mini Notes', 'Mini Notes/Archive')).success, true); await v.plugin.labels.change([{ op: 'remove', name }]); },
      rename: async (name, to) => { assert.equal((await renameLabel(v.plugin.app, name, to, 'Mini Notes', 'Mini Notes/Archive')).success, true); await v.plugin.labels.change([{ op: 'rename', name, to }]); },
      // Unticking a label on a card (LabelPicker.save).
      untick: async (path, name) => v.plugin.labels.keep(await removeLabel(v.plugin.app, fileOf(path), name)),
    };
  };
  const second = async (local, notes) => device(await CloudClient.claim({ pairingCode: (await client.makePairing('Obsidian on Mac')).pairingCode }), local, notes);
  return { client, device, second };
}
const snapshot = (v) => JSON.stringify([...v.files].map(([path, bytes]) => [path, decode(bytes)]));

test('labels that stay: an empty label reaches the other device, and unticking the last card keeps it everywhere, changing no note', async (t) => {
  const { client, device, second } = await labelCloud(t);
  const a = await device(client, [], { 'Mini Notes/Garden.md': labelNote(['Garden']) });
  await a.labels.change([{ op: 'add', name: 'My Health', hard: true }]);
  await a.sync();
  // R6: the label on a note joins the list after a complete sync.
  assert.equal(a.names(), 'My Health|Garden');
  const b = await second();
  await b.sync();
  assert.equal(b.names(), 'My Health|Garden');
  assert.match(decode(b.v.files.get('Mini Notes/Garden.md')), /Garden/);
  // The last card loses its label on B: the label stays on both devices, with 0 notes.
  await b.untick('Mini Notes/Garden.md', 'Garden');
  await b.sync();
  await a.sync();
  assert.equal(a.names(), 'My Health|Garden');
  assert.equal(b.names(), 'My Health|Garden');
  assert.doesNotMatch(decode(a.v.files.get('Mini Notes/Garden.md')), /Garden/);
  // A label round writes no note: only the list moves.
  const before = [snapshot(a.v), snapshot(b.v)];
  await b.labels.change([{ op: 'add', name: 'Plants', hard: true }]);
  await b.sync();
  await a.sync();
  assert.equal(a.names(), 'My Health|Garden|Plants');
  assert.deepEqual([snapshot(a.v), snapshot(b.v)], before);
  // Cloud sync off keeps the same labels on the device (settings.localLabels follows the list).
  assert.equal(a.v.plugin.settings.localLabels.join('|'), 'My Health|Garden|Plants');
});

test('labels that stay: delete and rename on one device are gone on the other and do not come back, also from its own old list', async (t) => {
  const { client, device, second } = await labelCloud(t);
  const a = await device(client, ['Old'], { 'Mini Notes/One.md': labelNote(['Work', 'Home']), 'Mini Notes/Archive/Two.md': labelNote(['Work']) });
  await a.sync();
  // B made "Old" and "Spare" on its own before it had the cloud; "Old" is then deleted on A before B ever syncs.
  const b = await second(['Old', 'Spare']);
  await a.delete('Old');
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(a.names(), 'Work|Home|Spare');
  assert.equal(b.names(), 'Work|Home|Spare');
  // The first label round puts the old list in once: nothing waits in the queue after it.
  assert.deepEqual(b.cloud.labelState().queue, []);
  // Delete on A: off every note, also in the archive; gone on B, and it stays gone.
  await a.delete('Work');
  await a.rename('Home', 'House');
  await a.sync();
  await b.sync();
  assert.equal(b.names(), 'Spare|House');
  assert.doesNotMatch(decode(b.v.files.get('Mini Notes/Archive/Two.md')), /Work/);
  // B unticks a label it still knew from before, after the delete: the soft add does not bring it back.
  await b.labels.keep(['Work', 'Home']);
  await b.sync();
  await a.sync();
  await b.sync();
  assert.equal(a.names(), 'Spare|House');
  assert.equal(b.names(), 'Spare|House');
  // Made again on purpose, it is back.
  await b.labels.change([{ op: 'add', name: 'Work', hard: true }]);
  await b.sync();
  await a.sync();
  assert.equal(a.names(), 'Spare|House|Work');
});

test('labels that stay: two devices that make a label at the same time both keep theirs', async (t) => {
  const { client, device, second } = await labelCloud(t);
  const a = await device(client);
  const b = await second();
  await a.sync();
  await b.sync();
  await a.labels.change([{ op: 'add', name: 'From A', hard: true }]);
  await b.labels.change([{ op: 'add', name: 'from a', hard: true }, { op: 'add', name: 'From B', hard: true }]);
  // A writes its list after B read the list and before B writes: B's write meets the newer list (409), reads it
  // again and adds its own. The same name in other letters stays one label, as the first wrote it.
  globalThis.afterRequest = async (requested) => { if (requested.includes('/changes')) { globalThis.afterRequest = undefined; await a.sync(); } };
  await b.sync();
  assert.equal(globalThis.afterRequest, undefined);
  // The copy of the list in the plugin's settings cannot be saved: the list still comes in, and the notes sync on.
  a.v.plugin.saveSettings = async () => { throw new Error('data.json is read-only'); };
  await a.sync();
  assert.match(a.cloud.status, /^Synced\./);
  assert.equal(a.names(), 'From A|From B');
  assert.equal(b.names(), 'From A|From B');
});

test('labels that stay: a delete made while a sync runs goes up only with the next sync, after its notes', async (t) => {
  const { client, device, second } = await labelCloud(t);
  const a = await device(client, [], { 'Mini Notes/One.md': labelNote(['Work']) });
  await a.sync();
  const b = await second();
  await b.sync();
  assert.equal(b.names(), 'Work');
  // A's sync has listed its notes when the label is deleted: the note it just changed goes up only next time.
  globalThis.afterRequest = async (requested) => { if (requested.includes('/changes')) { globalThis.afterRequest = undefined; await a.delete('Work'); } };
  await a.sync();
  assert.equal(globalThis.afterRequest, undefined);
  // B in between: if the delete had gone up before the note, B's old note would bring the label back for everyone.
  await b.sync();
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(a.names(), '');
  assert.equal(b.names(), '');
  assert.doesNotMatch(decode(b.v.files.get('Mini Notes/One.md')), /Work/);
});

test('labels that stay: a note the sync could not write, or that the metadata cache still shows as before, brings no deleted label back', async (t) => {
  const { client, device, second } = await labelCloud(t);
  const a = await device(client, [], { 'Mini Notes/One.md': labelNote(['Work']), 'Mini Notes/Two.md': labelNote(['Home']) });
  await a.sync();
  const b = await second();
  await b.sync();
  assert.equal(b.names(), 'Work|Home');
  // The sync writes the note without the label on B, but Obsidian's metadata cache still shows the old label.
  await a.delete('Home');
  await a.sync();
  b.v.stale.set('Mini Notes/Two.md', { jotdrop_labels: ['Home'] });
  await b.sync();
  assert.doesNotMatch(decode(b.v.files.get('Mini Notes/Two.md')), /Home/);
  await a.sync();
  assert.equal(a.names(), 'Work');
  assert.equal(b.names(), 'Work');
  // On B the note is open in the editor, so the sync leaves it as it is (a conflict) and the label round waits.
  await a.delete('Work');
  await a.sync();
  b.cloud.beginEdit('Mini Notes/One.md');
  await b.sync();
  assert.match(b.cloud.status, /changed in two places/);
  assert.match(decode(b.v.files.get('Mini Notes/One.md')), /Work/);
  await a.sync();
  assert.equal(a.names(), '');
  // The editor closes and the note is written: still nothing comes back.
  b.cloud.endEdit('Mini Notes/One.md');
  await b.sync();
  await a.sync();
  assert.equal(a.names(), '');
  assert.equal(b.names(), '');
});

test('labels that stay: an older server, or a list that does not open, never stops the sync of notes', async (t) => {
  const { client, device } = await labelCloud(t);
  const a = await device(client, ['Kept']);
  // A server from before the list: no `labels` in its status. The list stays on this device.
  const status = a.cloud.connection.status.bind(a.cloud.connection);
  a.cloud.connection.status = async () => { const answer = await status(); delete answer.labels; return answer; };
  a.v.put('Mini Notes/One.md', labelNote(['Work']));
  await a.sync();
  assert.match(a.cloud.status, /Synced\. 1 up/);
  assert.equal(a.names(), 'Kept');
  assert.equal((await client.status()).labels, 0);
  // A list that does not open (here: sealed for another workspace): the copy stays, the notes sync on.
  a.cloud.connection.status = status;
  await client.saveLabels(0, JSON.stringify(await encryptEnvelope(client.credentials.vaultKey, { v: 1, revision: 1, labels: ['Other'], removed: {} }, 'jotdrop:labels:v1:00000000-0000-4000-8000-000000000000')));
  a.v.put('Mini Notes/Two.md', 'More');
  await a.sync();
  assert.match(a.cloud.status, /Synced\. 1 up/);
  assert.equal(a.names(), 'Kept');
});

test('labels that stay: a note whose YAML cannot be read stops a delete or rename only when the name is in it', async (t) => {
  const { client, device } = await labelCloud(t);
  const a = await device(client, [], { 'Mini Notes/One.md': labelNote(['Work', 'Home']), 'Mini Notes/Broken.md': '---\ntitle: "open\n---\nText' });
  await a.sync();
  // As Obsidian 1.15.1 does: processFrontMatter reads the YAML first and throws when it cannot.
  const manager = a.v.plugin.app.fileManager, real = manager.processFrontMatter.bind(manager);
  manager.processFrontMatter = async (file, change) => { if (file.path.includes('Broken')) throw new Error('YAMLParseError'); return real(file, change); };
  // The broken note does not have the labels: delete and rename go through, and the labels do not stay with 0.
  await a.delete('Work');
  await a.rename('Home', 'House');
  await a.sync();
  assert.equal(a.names(), 'House');
  assert.doesNotMatch(decode(a.v.files.get('Mini Notes/One.md')), /Work/);
  // A broken note with the name in it may hold the label: then nothing is queued and the label stays (5.5).
  a.v.put('Mini Notes/Broken too.md', '---\njotdrop_labels: ["House"]\ntitle: "open\n---\nText');
  assert.equal((await deleteLabel(a.v.plugin.app, 'house', 'Mini Notes', 'Mini Notes/Archive')).success, false);
  assert.equal((await renameLabel(a.v.plugin.app, 'House', 'Home', 'Mini Notes', 'Mini Notes/Archive')).success, false);
  await a.sync();
  assert.equal(a.names(), 'House');
});

test('labels that stay: a quiet sync reads no note for the Paper drawer or a name the list does not take, and a thrown-away paper queues nothing', async (t) => {
  const { client, device } = await labelCloud(t);
  const notes = { 'Mini Notes/Plain.md': labelNote(['Work']), 'Mini Notes/Long.md': labelNote(['x'.repeat(201)]) };
  for (let i = 0; i < 5; i++) notes[`Mini Notes/Paper ${i}.md`] = labelNote(['Paper drawer']);
  const a = await device(client, [], notes);
  await a.sync();
  assert.equal(a.names(), 'Work');
  // The drawer itself is built in and never in the list; a name over 200 characters stays on its note only.
  const adapter = a.v.plugin.app.vault.adapter, read = adapter.readBinary.bind(adapter), seen = [];
  adapter.readBinary = async (path) => { seen.push(path); return read(path); };
  await a.sync();
  assert.deepEqual(seen, []);
  // A paper thrown away keeps its drawer: nothing waits in the queue for it.
  await a.labels.keep(['Paper drawer']);
  assert.deepEqual(a.cloud.labelState().queue, []);
});

const GROUP = '11111111-1111-4111-8111-111111111111';
test('labels that stay: R6 counts the own notes in Notes and Archive, not the trash, a group or a conflict copy', async (t) => {
  const { client, device } = await labelCloud(t);
  const a = await device(client, [], {
    'Mini Notes/One.md': labelNote(['Own']),
    'Mini Notes/Archive/Old.md': labelNote(['Archived']),
    'Mini Notes/Trash/Gone.md': labelNote(['In trash']),
    [`Mini Notes/Shared/${GROUP}/Theirs.md`]: labelNote(['In group']),
    'Mini Notes/One.cloud-conflict-r3.md': labelNote(['In copy']),
  });
  await a.sync();
  assert.equal(a.names(), 'Own|Archived');
});

test('labels that stay: a name a waiting delete gives up does not count in R6, also on a note that came in from an older app', async (t) => {
  const { client, device, second } = await labelCloud(t);
  // "Work" is only on a note in the trash here: the label menu shows it, the list does not have it.
  const a = await device(client, [], { 'Mini Notes/One.md': labelNote(['Own']), 'Mini Notes/Trash/Gone.md': labelNote(['Work']) });
  await a.sync();
  assert.equal(a.names(), 'Own');
  // B is an app from before the label list (no `labels` in its status): it puts "Work" on a note, only the note goes up.
  const b = await second();
  const status = b.cloud.connection.status.bind(b.cloud.connection);
  b.cloud.connection.status = async () => { const answer = await status(); delete answer.labels; return answer; };
  b.v.put('Mini Notes/Two.md', labelNote(['Work', 'Home']));
  await b.sync();
  // A deletes "Work" while its sync runs: the delete waits for the next sync (5.5), and B's note comes in in this one.
  globalThis.afterRequest = async (requested) => { if (requested.includes('/changes')) { globalThis.afterRequest = undefined; await a.delete('Work'); } };
  await a.sync();
  assert.equal(globalThis.afterRequest, undefined);
  assert.match(decode(a.v.files.get('Mini Notes/Two.md')), /Work/);
  // The list on the server never gets the name the delete gives up; the label next to it does.
  assert.deepEqual(a.cloud.labelState().copy.labels, ['Own', 'Home']);
});

// While the label round is held, a label made here waits in the queue and the list on the server does not move.
async function heldRound(a, client) {
  const revision = (await client.status()).labels;
  await a.labels.change([{ op: 'add', name: 'Waits', hard: true }]);
  await a.sync();
  assert.equal((await client.status()).labels, revision);
  assert.deepEqual(a.cloud.labelState().queue.map((change) => change.name), ['Waits']);
  return revision;
}

test('labels that stay: a note too large for the plan holds the label round until it is gone', async (t) => {
  const { client, device } = await labelCloud(t, { maxFileBytes: 6 * 1024 * 1024 });
  const a = await device(client, [], { 'Mini Notes/One.md': labelNote(['Work']) });
  await a.sync();
  a.v.put('Mini Notes/Big.md', labelNote(['Big'], 'x'.repeat(7 * 1024 * 1024)));
  const revision = await heldRound(a, client);
  assert.match(a.cloud.status, /larger than 6 MB/);
  a.v.files.delete('Mini Notes/Big.md');
  await a.sync();
  assert.deepEqual(a.cloud.labelState().queue, []);
  assert.ok((await client.status()).labels > revision);
  assert.equal(a.names(), 'Work|Waits');
});

test('labels that stay: an open question about notes missing on this device holds the label round', async (t) => {
  const { client, device } = await labelCloud(t);
  const files = noteFiles(20);
  const a = await device(client, [], Object.fromEntries(files.map((path) => [path, labelNote(['Work'], `Text of ${path}`)])));
  await a.sync();
  for (const path of files) a.v.files.delete(path);
  await heldRound(a, client);
  assert.match(a.cloud.status, /20 notes are missing on this device/);
});

test('labels that stay: an open question about notes deleted in the cloud holds the label round', async (t) => {
  const { client, device } = await labelCloud(t);
  const files = noteFiles(20);
  // Each note its own text: a deleted note whose text is still in the cloud counts as moved, and asks nothing.
  const a = await device(client, [], Object.fromEntries(files.map((path) => [path, labelNote(['Work'], `Text of ${path}`)])));
  await a.sync();
  const web = await CloudClient.claim({ pairingCode: (await client.makePairing('Website')).pairingCode });
  await dropInCloud(web, files.slice(0, 15));
  await heldRound(a, client);
  assert.match(a.cloud.status, /15 notes were deleted in your cloud/);
});
