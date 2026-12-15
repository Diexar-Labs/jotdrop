import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { CloudClient, identifyClient } from './shared/client.mjs';
import { encryptEnvelope, generateVaultKey, hashToken, randomToken } from './shared/crypto.mjs';
import { openLabels, pullLabels, pushLabels, sealLabels } from './shared/labels.mjs';

// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md, deel 5.2 and 5.5): one sealed label list per cloud,
// next to the notes and never in them. Older apps must not notice it, so nothing of it reaches /changes.
const DAY = 24 * 60 * 60 * 1000, MINUTE = 60 * 1000;
const NOW = '2026-12-20T10:00:00.000Z';
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

async function fixture(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-labels-test-'));
  const enrollmentToken = randomToken(), mails = [];
  let now = Date.parse('2026-12-15T08:00:00Z');
  const app = await createCloudServer({ dataDir, enrollmentToken, enrollmentLimit: 10, freeDeviceLimit: 100, signupTrial: 0, signupsPerAddress: 1000, sweepEvery: 60 * 60 * 1000, mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, ...options });
  t.after(async () => { identifyClient(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const sql = (statement, ...args) => {
    const db = new DatabaseSync(app.dbPath, { timeout: 5000 });
    try { const prepared = db.prepare(statement); return /^\s*(SELECT|PRAGMA)/i.test(statement) ? prepared.all(...args) : prepared.run(...args); } finally { db.close(); }
  };
  const api = async (path, body, headers = {}, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`${url}/api/v1${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { app, url, mails, api, sql, advance: (ms) => { now += ms; }, time: () => now, sweep: () => new Promise((done) => setTimeout(done, 60)),
    create: async (deviceName = 'Phone') => (await CloudClient.create({ url, enrollmentToken, deviceName })).client };
}
const pair = async (client, name = 'Laptop') => CloudClient.claim({ pairingCode: (await client.makePairing(name)).pairingCode });
const rows = (cloud, client) => cloud.sql('SELECT revision,sealed,updatedAt FROM label_lists WHERE vaultId=?', client.credentials.vaultId);
const refused = (status, code) => (error) => error.status === status && error.code === code;
const sealed = (client, labels, revision) => sealLabels(client.credentials.vaultKey, client.credentials.vaultId, { v: 1, revision, labels, removed: {} });
/** The same device with a fetcher that counts its calls to /labels, and can stand in for a server that does not know them. */
function watched(client, { older = false } = {}) {
  const calls = [];
  const fetcher = async (address, init = {}) => {
    if (/\/api\/v1\/labels$/.test(address)) {
      calls.push(init.method ?? 'GET');
      if (older) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    return fetch(address, init);
  };
  return { client: new CloudClient({ ...client.credentials, fetcher }), calls };
}
const add = (id, name, hard = true) => ({ id, op: 'add', name, hard });

// Accounts, as a real client signs up; needed for shared spaces and for starting over.
async function signUp(cloud, name = 'sam') {
  cloud.advance(MINUTE + 1);
  const email = `${name}@example.test`, vaultKey = generateVaultKey(), deviceToken = randomToken();
  const started = await cloud.api('/accounts', { email, authKey: randomToken(), kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey }, 'jotdrop:wrap:v1')), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(deviceToken) });
  assert.equal(started.status, 202);
  const verified = await cloud.api('/accounts/verify', { signupId: started.body.signupId, code: cloud.mails.filter((mail) => mail.kind === 'verify' && mail.to === email).at(-1).code });
  assert.equal(verified.status, 201);
  return { email, client: new CloudClient({ url: cloud.url, vaultId: verified.body.vaultId, deviceId: verified.body.deviceId, token: deviceToken, vaultKey }) };
}

test('without a list the server says so in its own words; an address it does not know has no code', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create();
  await assert.rejects(phone.labels(), refused(404, 'no-labels'));
  // What an older server answers: a plain 404. A device must not take that for "no list".
  await assert.rejects(phone.call('/labels/extra'), (error) => error.status === 404 && error.code === undefined);
  for (const method of ['POST', 'DELETE']) await assert.rejects(phone.call('/labels', method, method === 'POST' ? {} : undefined), (error) => error.status === 405, method);
  assert.equal((await phone.status()).labels, 0);
});

test('the first list is written from 0 and each next one from its number; an old number gets 409 with the current one', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone);
  // No Plus: labels are for everyone with JotDrop Cloud (keuze b = A).
  assert.equal((await phone.status()).plan.name, 'free');
  assert.deepEqual(await phone.saveLabels(0, await sealed(phone, ['Garden'], 1)), { revision: 1 });
  const first = await laptop.labels();
  assert.equal(first.revision, 1);
  assert.deepEqual(await openLabels(laptop.credentials.vaultKey, laptop.credentials.vaultId, first.sealed, 1), { v: 1, revision: 1, labels: ['Garden'], removed: {} });
  await assert.rejects(laptop.saveLabels(0, await sealed(laptop, ['Books'], 1)), (error) => error.status === 409 && error.code === 'labels-changed' && error.currentRevision === 1);
  assert.deepEqual(await laptop.saveLabels(1, await sealed(laptop, ['Garden', 'Books'], 2)), { revision: 2 });
  await assert.rejects(phone.saveLabels(5, await sealed(phone, ['Trips'], 6)), (error) => error.status === 409 && error.code === 'labels-changed' && error.currentRevision === 2);
  const [row] = rows(cloud, phone);
  assert.equal(row.revision, 2);
  assert.equal(row.updatedAt, cloud.time());
  assert.equal((await phone.status()).labels, 2);
  // One list per cloud, without history.
  assert.equal(cloud.sql('SELECT COUNT(*) AS count FROM label_lists')[0].count, 1);
});

test('the server keeps only a sealed blob of at most 256 KiB, and a number it can trust', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create();
  const { vaultKey, vaultId } = phone.credentials;
  const blob = (text) => encryptEnvelope(vaultKey, { pad: text }, `jotdrop:labels:v1:${vaultId}`).then(JSON.stringify);
  // Over 256 KiB, yet within what the server reads of a request: refused for its size, not for the request's.
  const middle = await blob('x'.repeat(150 * 1024)), over = await blob('x'.repeat(197300));
  assert.ok(middle.length > 200 * 1024 && middle.length < 256 * 1024 && over.length > 256 * 1024 && over.length < 256 * 1024 + 2048);
  for (const value of [undefined, 42, '', 'Garden', '{"v":1}', JSON.stringify({ v: 1, iv: 'AAAA', ciphertext: 'AAAA' }), JSON.stringify({ v: 2, iv: 'A'.repeat(16), ciphertext: 'A'.repeat(32) }), over]) {
    await assert.rejects(phone.call('/labels', 'PUT', { baseRevision: 0, sealed: value }), (error) => error.status === 400, String(value).slice(0, 20));
  }
  for (const baseRevision of [undefined, -1, 0.5, '0', null, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(phone.call('/labels', 'PUT', { baseRevision, sealed: middle }), (error) => error.status === 400, String(baseRevision));
  }
  await assert.rejects(phone.call('/labels', 'PUT', { baseRevision: 0, sealed: 'x'.repeat(300 * 1024) }), (error) => error.status === 413);
  assert.deepEqual(rows(cloud, phone), []);
  assert.deepEqual(await phone.saveLabels(0, middle), { revision: 1 });
  // The names never reach the server in the open.
  await phone.saveLabels(1, await sealed(phone, ['Garden Plans', 'Weekend trips'], 2));
  const raw = Buffer.concat(await Promise.all(['', '-wal'].map((suffix) => readFile(cloud.app.dbPath + suffix).catch(() => Buffer.alloc(0)))));
  for (const secret of ['Garden Plans', 'Weekend trips', vaultKey]) assert.ok(!raw.includes(Buffer.from(secret)), secret);
});

test('writing the list leaves /changes, the history and the storage count alone', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone);
  await phone.write('notes/Groceries.md', new TextEncoder().encode('---\njotdrop_labels: ["Garden"]\n---\n# Groceries\n'), 0);
  const look = async () => {
    const status = await laptop.status();
    const counts = cloud.sql('SELECT (SELECT COUNT(*) FROM changes) AS changes,(SELECT COUNT(*) FROM envelopes) AS envelopes,(SELECT COUNT(*) FROM chunks) AS chunks,(SELECT COUNT(*) FROM revisions) AS revisions')[0];
    return { changes: await laptop.listChanges(), usedBytes: status.usedBytes, sequence: status.sequence, history: status.history, counts: { ...counts } };
  };
  const before = await look();
  const { copy } = await pushLabels(phone, { copy: null, queue: [add('a', 'Garden'), add('b', 'Books')], notes: [], now: NOW });
  assert.equal(copy.revision, 1);
  const after = await look();
  assert.deepEqual(after, before);
  assert.equal((await laptop.status()).labels, 1);
  // A device that reads only /changes, as every app before this one does, sees one note and nothing else.
  assert.equal(after.changes.changes.length, 1);
});

test('another cloud, a revoked device and no token get nothing; a blob of another cloud does not open', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone), stranger = await cloud.create('Stranger');
  await phone.saveLabels(0, await sealed(phone, ['Garden'], 1));
  await assert.rejects(stranger.labels(), refused(404, 'no-labels'));
  assert.equal((await stranger.status()).labels, 0);
  await stranger.saveLabels(0, await sealed(stranger, ['Books'], 1));
  // A device of one cloud that names the other cloud.
  const forged = new CloudClient({ ...stranger.credentials, vaultId: phone.credentials.vaultId });
  await assert.rejects(forged.labels(), (error) => error.status === 401);
  await assert.rejects(forged.saveLabels(1, await sealed(phone, ['Taken over'], 2)), (error) => error.status === 401);
  // The stranger's blob, put in place by someone with database access, does not open: the cloud is in the AAD.
  assert.equal(await openLabels(phone.credentials.vaultKey, phone.credentials.vaultId, rows(cloud, stranger)[0].sealed, 1), null);
  await phone.revokeDevice(laptop.credentials.deviceId);
  await assert.rejects(laptop.labels(), (error) => error.status === 401);
  await assert.rejects(laptop.saveLabels(1, await sealed(laptop, ['Revoked'], 2)), (error) => error.status === 401);
  assert.equal((await cloud.api('/labels')).status, 401);
  assert.equal(rows(cloud, phone)[0].revision, 1);
});

test('a shared space has no label list: its devices are refused and its status names none', async (t) => {
  const cloud = await fixture(t);
  const owner = await signUp(cloud);
  cloud.sql('INSERT INTO plans(vaultId,plusUntil) VALUES(?,?) ON CONFLICT(vaultId) DO UPDATE SET plusUntil=excluded.plusUntil', owner.client.credentials.vaultId, cloud.time() + 30 * DAY);
  const space = { id: randomUUID(), key: generateVaultKey() };
  const { vaultKey, vaultId } = owner.client.credentials;
  await owner.client.call('/spaces', 'POST', { id: space.id, nameEnvelope: JSON.stringify(await encryptEnvelope(space.key, { name: 'Family lists' }, `jotdrop:space-name:v1:${space.id}`)), wrapped: JSON.stringify(await encryptEnvelope(vaultKey, { spaceKey: space.key }, `jotdrop:space-key:v1:${vaultId}:${space.id}`)) });
  const inSpace = new CloudClient({ ...owner.client.credentials, vaultId: space.id, vaultKey: space.key });
  assert.ok(!Object.hasOwn(await inSpace.status(), 'labels'));
  await assert.rejects(inSpace.labels(), (error) => error.status === 403);
  await assert.rejects(inSpace.saveLabels(0, await sealLabels(space.key, space.id, { v: 1, revision: 1, labels: ['Shared'], removed: {} })), (error) => error.status === 403);
  assert.deepEqual(cloud.sql('SELECT vaultId FROM label_lists'), []);
  assert.equal((await owner.client.status()).labels, 0);
});

test('the server limits how often a cloud writes its list', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create();
  let saved = 0;
  await assert.rejects((async () => { for (let index = 0; index < 60; index++) { await phone.saveLabels(index, await sealed(phone, [`L${index}`], index + 1)); saved++; } })(), (error) => error.status === 429);
  assert.ok(saved >= 10 && saved <= 40, `saved ${saved} times in one minute`);
  // Reading is no write.
  await phone.labels();
  cloud.advance(MINUTE + 1);
  await phone.saveLabels(saved, await sealed(phone, ['Again'], saved + 1));
});

test('deleting the cloud removes its list at once and leaves the list of another cloud', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), other = await cloud.create('Other');
  await phone.saveLabels(0, await sealed(phone, ['Garden'], 1));
  await other.saveLabels(0, await sealed(other, ['Books'], 1));
  assert.equal((await phone.call('/account/delete', 'POST', { confirm: 'DELETE MY CLOUD' })).deleted, true);
  assert.deepEqual(rows(cloud, phone), []);
  assert.deepEqual(cloud.sql('SELECT vaultId FROM label_lists').map((row) => row.vaultId), [other.credentials.vaultId]);
});

test('the sweep removes a list that an older server left behind when it deleted a cloud', async (t) => {
  const cloud = await fixture(t, { sweepEvery: 10 });
  const other = await cloud.create('Other');
  await other.saveLabels(0, await sealed(other, ['Books'], 1));
  // An older server deletes a cloud without knowing the table: no foreign key may stop that.
  assert.deepEqual(cloud.sql('PRAGMA foreign_key_list(label_lists)'), []);
  cloud.sql('INSERT INTO label_lists(vaultId,revision,sealed,updatedAt) VALUES(?,?,?,?)', '0b0f6f0e-3c56-4d0a-9d55-7a1c3a5e9f10', 3, rows(cloud, other)[0].sealed, 1);
  await cloud.sweep();
  assert.deepEqual(cloud.sql('SELECT vaultId FROM label_lists').map((row) => row.vaultId), [other.credentials.vaultId]);
});

test('starting over with a new workspace key leaves no list of the old one behind', async (t) => {
  const cloud = await fixture(t);
  const { email, client: phone } = await signUp(cloud, 'starter');
  await phone.saveLabels(0, await sealed(phone, ['Garden'], 1));
  // Nobody used this cloud for a month, so starting over does not wait 7 days.
  cloud.advance(31 * DAY);
  const kdf = () => ({ salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 });
  const wrapped = async (key) => JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey: key }, 'jotdrop:wrap:v1'));
  const { resetId } = (await cloud.api('/auth/reset/start', { email })).body;
  const restarted = await cloud.api('/auth/reset/restart', { resetId, code: cloud.mails.filter((mail) => mail.kind === 'reset').at(-1).code, confirm: 'DELETE CLOUD DATA', recoveryTokenHash: await hashToken(randomToken()), deviceName: 'New', deviceTokenHash: await hashToken(randomToken()), authKey: randomToken(), kdf: kdf(), wrappedVaultKey: await wrapped(generateVaultKey()) });
  assert.equal(restarted.status, 201);
  assert.deepEqual(cloud.sql('SELECT vaultId FROM label_lists'), []);
});

test('the web app is served the labels module, and never its vectors or tests', async (t) => {
  const cloud = await fixture(t);
  const module = await fetch(`${cloud.url}/shared/labels.mjs`);
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /^text\/javascript/);
  for (const path of ['/shared/label-vectors.json', '/shared/labels.test.mjs']) assert.equal((await fetch(`${cloud.url}${path}`)).status, 404, path);
});

// The label round of 5.5, against the real server.

test('the round: a label made on one device shows on the other, which reads the list only when its number changed', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = watched(await pair(phone));
  assert.deepEqual(await pullLabels(phone, null, await phone.status()), { copy: null, outcome: 'unchanged' });
  const pushed = await pushLabels(phone, { copy: null, queue: [add('q1', 'Garden'), add('q2', 'Paper drawer/Work')], notes: [], now: NOW });
  assert.deepEqual(pushed, { copy: { v: 1, revision: 1, labels: ['Garden', 'Paper drawer/Work'], removed: {} }, done: ['q1', 'q2'], outcome: 'saved' });
  const read = await pullLabels(laptop.client, null, await laptop.client.status());
  assert.deepEqual(read, { copy: pushed.copy, outcome: 'updated' });
  assert.deepEqual(laptop.calls, ['GET']);
  // The same number: nothing is fetched.
  assert.deepEqual(await pullLabels(laptop.client, read.copy, await laptop.client.status()), { copy: read.copy, outcome: 'unchanged' });
  assert.deepEqual(laptop.calls, ['GET']);
});

test('the round: removing on one device removes it on the other, and the old list of the other does not bring it back', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = watched(await pair(phone));
  const first = await pushLabels(phone, { copy: null, queue: [add('a', 'Garden'), add('b', 'Books')], notes: [], now: NOW });
  const known = (await pullLabels(laptop.client, null, await laptop.client.status())).copy;
  const removed = await pushLabels(phone, { copy: first.copy, queue: [{ id: 'c', op: 'remove', name: 'Garden' }], notes: [], now: NOW });
  assert.deepEqual(removed.copy, { v: 1, revision: 2, labels: ['Books'], removed: { garden: NOW } });
  // The laptop's copy is replaced; its own old list goes in as a soft add (the switch-over, 5.7) and is held back.
  const read = await pullLabels(laptop.client, known, await laptop.client.status());
  assert.deepEqual(read.copy, removed.copy);
  laptop.calls.length = 0;
  const round = await pushLabels(laptop.client, { copy: read.copy, queue: [add('old1', 'Garden', false), add('old2', 'Books', false)], notes: ['Books'], now: NOW });
  assert.deepEqual(round, { copy: removed.copy, done: ['old1', 'old2'], outcome: 'unchanged' });
  // Nothing changed, so nothing was sent.
  assert.deepEqual(laptop.calls, []);
  assert.equal(rows(cloud, phone)[0].revision, 2);
});

test('the round: a write that lost the race reads the list again and applies its queue again', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = watched(await pair(phone));
  await pushLabels(phone, { copy: null, queue: [add('a', 'Garden')], notes: [], now: NOW });
  // The laptop never read that list: its write from 0 gets a 409, then it reads, applies its queue and writes again.
  // The label on its notes (R6) waits for the next round: the list it read is newer than its notes (5.5).
  const round = await pushLabels(laptop.client, { copy: null, queue: [add('b', 'Books'), add('c', 'GARDEN')], notes: ['Trips'], now: NOW });
  assert.deepEqual(round, { copy: { v: 1, revision: 2, labels: ['Garden', 'Books'], removed: {} }, done: ['b', 'c'], outcome: 'saved' });
  assert.deepEqual(laptop.calls, ['PUT', 'GET', 'PUT']);
  assert.deepEqual((await pullLabels(phone, null, await phone.status())).copy, round.copy);
  const next = await pushLabels(laptop.client, { copy: round.copy, queue: [], notes: ['Trips'], now: NOW });
  assert.deepEqual(next, { copy: { v: 1, revision: 3, labels: ['Garden', 'Books', 'Trips'], removed: {} }, done: [], outcome: 'saved' });
});

test('the round: a label removed on another device does not come back from older notes after a 409', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone);
  const first = await pushLabels(phone, { copy: null, queue: [add('a', 'Garden'), add('b', 'Books')], notes: [], now: NOW });
  // The laptop has that list and notes that still carry Garden; then the phone removes Garden.
  const known = (await pullLabels(laptop, null, await laptop.status())).copy;
  await pushLabels(phone, { copy: first.copy, queue: [{ id: 'c', op: 'remove', name: 'Garden' }], notes: [], now: NOW });
  const round = await pushLabels(laptop, { copy: known, queue: [add('d', 'Trips')], notes: ['Garden'], now: NOW });
  assert.deepEqual(round, { copy: { v: 1, revision: 3, labels: ['Books', 'Trips'], removed: { garden: NOW } }, done: ['d'], outcome: 'saved' });
  assert.deepEqual((await pullLabels(phone, first.copy, await phone.status())).copy, round.copy);
});

test('the round: a label on a note joins the list (R6), and its result goes to every device', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone);
  const round = await pushLabels(phone, { copy: null, queue: [], notes: ['Weekend trips', 'Paper drawer'], now: NOW });
  assert.deepEqual(round, { copy: { v: 1, revision: 1, labels: ['Weekend trips'], removed: {} }, done: [], outcome: 'saved' });
  assert.deepEqual((await pullLabels(laptop, null, await laptop.status())).copy.labels, ['Weekend trips']);
});

test('the round with a server that does not know labels: the copy and the queue stay as they are', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create();
  const copy = { v: 1, revision: 4, labels: ['Books'], removed: {} };
  // An older server's status has no number for labels.
  assert.deepEqual(await pullLabels(phone, copy, { usedBytes: 0 }), { copy, outcome: 'unavailable' });
  const older = watched(phone, { older: true });
  assert.deepEqual(await pullLabels(older.client, copy, { labels: 5 }), { copy, outcome: 'unavailable' });
  assert.deepEqual(await pushLabels(older.client, { copy, queue: [add('a', 'Garden')], notes: [], now: NOW }), { copy, done: [], outcome: 'failed' });
  // A server that cannot be reached at all: no error reaches the caller.
  const offline = new CloudClient({ ...phone.credentials, fetcher: async () => { throw new TypeError('Failed to fetch'); } });
  assert.deepEqual(await pullLabels(offline, copy, { labels: 5 }), { copy, outcome: 'unavailable' });
  assert.deepEqual(await pushLabels(offline, { copy, queue: [add('a', 'Garden')], notes: [], now: NOW }), { copy, done: [], outcome: 'failed' });
});

test('the round refuses a list with a lower number than it saw, or with another number inside', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = await pair(phone);
  const first = await pushLabels(phone, { copy: null, queue: [add('a', 'Garden')], notes: [], now: NOW });
  const oldBlob = rows(cloud, phone)[0].sealed;
  await pushLabels(phone, { copy: first.copy, queue: [add('b', 'Books')], notes: [], now: NOW });
  const known = (await pullLabels(laptop, null, await laptop.status())).copy;
  assert.equal(known.revision, 2);
  // A server put back to an older list.
  cloud.sql('UPDATE label_lists SET revision=1,sealed=? WHERE vaultId=?', oldBlob, phone.credentials.vaultId);
  assert.deepEqual(await pullLabels(laptop, known, await laptop.status()), { copy: known, outcome: 'refused' });
  // A server that passes an old list off under a new number.
  cloud.sql('UPDATE label_lists SET revision=3,sealed=? WHERE vaultId=?', oldBlob, phone.credentials.vaultId);
  assert.deepEqual(await pullLabels(laptop, known, await laptop.status()), { copy: known, outcome: 'refused' });
  // A server that lost the list altogether.
  cloud.sql('DELETE FROM label_lists WHERE vaultId=?', phone.credentials.vaultId);
  assert.deepEqual(await pullLabels(laptop, known, await laptop.status()), { copy: known, outcome: 'refused' });
});

test('the round shows a list of a later version and never writes it', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create(), laptop = watched(await pair(phone));
  const { vaultKey, vaultId } = phone.credentials;
  const later = { v: 2, revision: 1, labels: ['Books'], removed: {}, colors: { books: 'blue' } };
  await phone.saveLabels(0, JSON.stringify(await encryptEnvelope(vaultKey, later, `jotdrop:labels:v1:${vaultId}`)));
  const read = await pullLabels(laptop.client, null, await laptop.client.status());
  assert.deepEqual(read, { copy: later, outcome: 'updated' });
  laptop.calls.length = 0;
  assert.deepEqual(await pushLabels(laptop.client, { copy: read.copy, queue: [add('a', 'Garden')], notes: ['Trips'], now: NOW }), { copy: later, done: [], outcome: 'later-version' });
  assert.deepEqual(laptop.calls, []);
});

// Found while building: 2000 names of 200 characters seal to more than the 256 KiB the server takes (deel 5.9 against
// 5.2). Such a list is far from any real one; the round must then fail quietly and keep everything for later.
test('a list too large for the server fails quietly: the copy and the queue stay', async (t) => {
  const cloud = await fixture(t);
  const phone = await cloud.create();
  const queue = Array.from({ length: 2000 }, (_, index) => add(`q${index}`, `${String(index).padStart(4, '0')}${'x'.repeat(196)}`));
  assert.deepEqual(await pushLabels(phone, { copy: null, queue, notes: [], now: NOW }), { copy: null, done: [], outcome: 'failed' });
  assert.deepEqual(rows(cloud, phone), []);
});
