import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { CloudClient } from './shared/client.mjs';
import { decryptEnvelope, encryptEnvelope, generateVaultKey, hashToken, randomToken } from './shared/crypto.mjs';
import { MAILS_PER_HOUR, addressHash, mailAddress, mailKeyPair, mailToNote, openMailBody, openMailKey, openMailPart, sealMail, senderHash } from './shared/mail.mjs';

const DAY = 24 * 60 * 60 * 1000, HOUR = 60 * 60 * 1000, MINUTE = 60 * 1000;
const DOMAIN = 'in.test.jotdrop.net';
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

async function fixture(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-mail-test-'));
  const mails = [];
  let now = Date.parse('2026-11-03T08:00:00Z');
  const mailinToken = randomToken();
  const app = await createCloudServer({ dataDir, mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), enrollmentToken: randomToken(),
    clock: () => now, signupsPerAddress: 1000, mailDomain: DOMAIN, mailinToken, ...options });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const api = async (path, body, headers = {}) => {
    const response = await fetch(`${url}/api/v1${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: JSON.parse(await response.text() || 'null') };
  };
  const mailin = (path, body, token = mailinToken) => api(path, body, { Authorization: `Bearer ${token}` });
  return { mails, url, api, mailin, mailinToken, dbPath: app.dbPath, advance: (ms) => { now += ms; }, now: () => now };
}

async function signUp(cloud, name) {
  const email = `${name}@example.test`, vaultKey = generateVaultKey(), token = randomToken(), authKey = randomToken();
  const started = await cloud.api('/accounts', { email, authKey, kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey }, 'jotdrop:wrap:v1')), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(token) });
  assert.equal(started.status, 202);
  const code = cloud.mails.filter((mail) => mail.to === email && mail.kind === 'verify').at(-1).code;
  const verified = await cloud.api('/accounts/verify', { signupId: started.body.signupId, code });
  assert.equal(verified.status, 201);
  return { email, vaultKey, authKey, client: new CloudClient({ url: cloud.url, vaultId: verified.body.vaultId, deviceId: verified.body.deviceId, token, vaultKey }) };
}

/** What a client does to turn the feature on: derive the pair, invent the address, register only hash + sealed copy. */
async function enableMail(client, vaultKey, mode) {
  const pair = await mailKeyPair(vaultKey);
  const address = mailAddress(DOMAIN);
  const envelope = JSON.stringify(await encryptEnvelope(vaultKey, { address }, 'jotdrop:mail-address:v1'));
  await client.call('/mail', 'POST', { action: 'enable', publicKey: pair.publicKey, addressHash: await addressHash(address), addressEnvelope: envelope, ...mode ? { mode } : {} });
  return { pair, address };
}

/** What mailin does after parsing: seal in memory, deliver only sealed blobs. */
async function deliver(cloud, address, payload, parts = [], { sender = 'sender@example.test', id = crypto.randomUUID() } = {}) {
  const hashes = { addressHash: await addressHash(address), senderHash: await senderHash(sender) };
  const rcpt = await cloud.mailin('/mailin/rcpt', hashes);
  assert.equal(rcpt.status, 200);
  if (!rcpt.body.accept) return { rcpt: rcpt.body };
  const sealed = await sealMail(rcpt.body.publicKey, rcpt.body.vaultId, id, payload, parts);
  const outcome = await cloud.mailin('/mailin/deliver', { ...hashes, id, ephemeralKey: sealed.ephemeralKey, body: sealed.body, parts: sealed.parts });
  assert.equal(outcome.status, 200);
  return { rcpt: rcpt.body, outcome: outcome.body, id };
}

test('a mail travels sealed from delivery to a finished note', async (t) => {
  const cloud = await fixture(t);
  const { client, vaultKey } = await signUp(cloud, 'ana');
  const before = (await client.status()).mail;
  assert.deepEqual(before, { domain: DOMAIN, enabled: false, publicKey: null, address: null, mode: null, pending: 0, pendingBytes: 0 });
  const { pair, address } = await enableMail(client, vaultKey);
  const status = (await client.status()).mail;
  assert.equal(status.enabled, true);
  assert.equal(status.publicKey, pair.publicKey);
  assert.deepEqual(await decryptEnvelope(vaultKey, JSON.parse(status.address), 'jotdrop:mail-address:v1'), { address });
  const payload = { v: 1, from: 'Anna <anna@example.test>', to: address, subject: 'Receipt', date: 'Tue, 3 Nov 2026 09:00:00 +0100', text: 'See attachment.', attachments: [{ name: 'bon.pdf', type: 'application/pdf', size: 3 }] };
  const { outcome, id } = await deliver(cloud, address, payload, [Uint8Array.of(1, 2, 3)]);
  assert.deepEqual(outcome, { accept: true });
  const after = (await client.status()).mail;
  assert.equal(after.pending, 1);
  assert.ok(after.pendingBytes > 0);
  // The other side: list, fetch, open on the device, convert, delete.
  const list = await client.call('/mail', 'GET');
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, id);
  const item = await client.call(`/mail/${id}`, 'GET');
  const key = await openMailKey(pair.privateKey, pair.publicKey, item.ephemeralKey, id);
  const vaultId = client.credentials.vaultId;
  assert.deepEqual(await openMailBody(key, vaultId, id, item.body), payload);
  assert.deepEqual(item.parts, [{ n: 0, size: 3 + 28 }]);
  const part = await client.call(`/mail/${id}/parts/0`, 'GET');
  assert.deepEqual(await openMailPart(key, vaultId, id, 0, part.sealed), Uint8Array.of(1, 2, 3));
  const note = mailToNote(await openMailBody(key, vaultId, id, item.body), id, item.receivedAt);
  assert.ok(note.path.startsWith('notes/Mail/2026-11-03 Receipt '));
  assert.ok(note.content.includes('See attachment.'));
  await client.call(`/mail/${id}`, 'DELETE', {});
  assert.equal((await client.status()).mail.pending, 0);
  await assert.rejects(client.call(`/mail/${id}`, 'GET'), (error) => error.status === 404);
  // Delivering the same mail twice stores it once.
  const again = await deliver(cloud, address, payload, [], {});
  const copy = await cloud.mailin('/mailin/deliver', { addressHash: await addressHash(address), id: again.id, ephemeralKey: randomToken(), body: b64(randomBytes(40)), parts: [] });
  assert.deepEqual(copy.body, { accept: true });
  assert.equal((await client.status()).mail.pending, 1);
});

test('RCPT refuses unknown addresses, rotated-away addresses and clouds without Plus', async (t) => {
  const cloud = await fixture(t);
  const { client, vaultKey } = await signUp(cloud, 'ben');
  const first = await enableMail(client, vaultKey);
  const unknown = await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(mailAddress(DOMAIN)) });
  assert.deepEqual(unknown.body, { accept: false, code: 'unknown' });
  // Rotating turns the old address off at once and keeps the same key pair.
  const second = await enableMail(client, vaultKey);
  assert.equal(second.pair.publicKey, first.pair.publicKey);
  assert.notEqual(second.address, first.address);
  assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(first.address) })).body, { accept: false, code: 'unknown' });
  assert.equal((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(second.address) })).body.accept, true);
  // After Plus ends the address answers 550 and nothing is stored, but what lies there stays fetchable.
  await deliver(cloud, second.address, { v: 1, subject: 'kept' });
  cloud.advance(15 * DAY);
  assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(second.address) })).body, { accept: false, code: 'no-plus' });
  assert.equal((await client.call('/mail', 'GET')).items.length, 1);
  // Turning the feature off keeps the sealed items too.
  await client.call('/mail', 'DELETE', {});
  assert.equal((await client.status()).mail.enabled, false);
  assert.equal((await client.status()).mail.pending, 1);
  assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(second.address) })).body, { accept: false, code: 'unknown' });
});

test('the senders mode is a filter at RCPT; enabling needs Plus and a mail server', async (t) => {
  const cloud = await fixture(t);
  const { client, vaultKey } = await signUp(cloud, 'cas');
  const { address } = await enableMail(client, vaultKey, 'senders');
  await client.call('/mail/senders', 'POST', { senders: [await senderHash('mother@example.test')] });
  const refused = await deliver(cloud, address, { v: 1 }, [], { sender: 'stranger@example.test' });
  assert.deepEqual(refused.rcpt, { accept: false, code: 'sender' });
  const accepted = await deliver(cloud, address, { v: 1, subject: 'hi' }, [], { sender: 'Mother@Example.test' });
  assert.equal(accepted.outcome.accept, true);
  await client.call('/mail', 'POST', { action: 'mode', mode: 'open' });
  assert.equal((await deliver(cloud, address, { v: 1 }, [], { sender: 'stranger@example.test' })).outcome.accept, true);
  await assert.rejects(client.call('/mail/senders', 'POST', { senders: ['nohash'] }), (error) => error.status === 400);
  // Without Plus the feature cannot be turned on.
  const free = await signUp(cloud, 'dirk');
  cloud.advance(15 * DAY);
  await assert.rejects(enableMail(free.client, free.vaultKey), (error) => error.status === 402 && error.code === 'plus-required');
});

test('the hourly limit holds, deleting the cloud wipes every mail trace, and mailin needs its token', async (t) => {
  const cloud = await fixture(t);
  const { client, vaultKey, authKey } = await signUp(cloud, 'eva');
  const { address } = await enableMail(client, vaultKey);
  for (let index = 0; index < MAILS_PER_HOUR; index++) assert.equal((await deliver(cloud, address, { v: 1 })).outcome.accept, true, `mail ${index}`);
  assert.deepEqual((await deliver(cloud, address, { v: 1 })).rcpt, { accept: false, code: 'rate' });
  cloud.advance(HOUR + MINUTE);
  assert.equal((await deliver(cloud, address, { v: 1 })).outcome.accept, true);
  // Wrong or missing token: nothing answers.
  assert.equal((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(address) }, randomToken())).status, 401);
  assert.equal((await cloud.api('/mailin/rcpt', { addressHash: await addressHash(address) })).status, 401);
  // Deleting the cloud deletes the address, the items and the log with it.
  await client.call('/account/delete', 'POST', { confirm: 'DELETE MY CLOUD', currentAuthKey: authKey });
  assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(address) })).body, { accept: false, code: 'unknown' });
});

test('starting over with a new vault key works while Mail to JotDrop is on, and leaves no mail of the old key behind', async (t) => {
  const cloud = await fixture(t);
  const { client, vaultKey, email } = await signUp(cloud, 'fay');
  const { address } = await enableMail(client, vaultKey, 'senders');
  await client.call('/mail/senders', 'POST', { senders: [await senderHash('mother@example.test')] });
  assert.equal((await deliver(cloud, address, { v: 1, subject: 'hi' }, [Uint8Array.of(1, 2, 3)], { sender: 'mother@example.test' })).outcome.accept, true);
  // Nobody used this cloud for a month, so starting over does not wait 7 days.
  cloud.advance(31 * DAY);
  const { resetId } = (await cloud.api('/auth/reset/start', { email })).body;
  const code = cloud.mails.filter((mail) => mail.kind === 'reset').at(-1).code, newKey = generateVaultKey();
  const restarted = await cloud.api('/auth/reset/restart', { resetId, code, confirm: 'DELETE CLOUD DATA', recoveryTokenHash: await hashToken(randomToken()), deviceName: 'New phone', deviceTokenHash: await hashToken(randomToken()), authKey: randomToken(), kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey: newKey }, 'jotdrop:wrap:v1')) });
  assert.equal(restarted.status, 201, JSON.stringify(restarted.body));
  // The address, its filter and the sealed mail belong to the old key, which nobody can open any more: all gone.
  assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(address) })).body, { accept: false, code: 'unknown' });
  const db = new DatabaseSync(cloud.dbPath);
  for (const table of ['mail_accounts', 'mail_senders', 'mail_items', 'mail_parts', 'mail_log']) assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0, table);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

/** Registers an address someone already knows, as a modified client could. */
async function claimAddress(client, vaultKey, address) {
  const pair = await mailKeyPair(vaultKey);
  const envelope = JSON.stringify(await encryptEnvelope(vaultKey, { address }, 'jotdrop:mail-address:v1'));
  return client.call('/mail', 'POST', { action: 'enable', publicKey: pair.publicKey, addressHash: await addressHash(address), addressEnvelope: envelope });
}

test('an address that was given up never goes to another account', async (t) => {
  const cloud = await fixture(t);
  const ana = await signUp(cloud, 'ana'), ben = await signUp(cloud, 'ben'), cy = await signUp(cloud, 'cy');
  const staysAway = async (address) => {
    await assert.rejects(claimAddress(ben.client, ben.vaultKey, address), (error) => error.status === 409);
    assert.deepEqual((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(address) })).body, { accept: false, code: 'unknown' });
  };
  // "New address": the old one is gone for good, not free for the next account.
  const first = await enableMail(ana.client, ana.vaultKey);
  const second = await enableMail(ana.client, ana.vaultKey);
  await staysAway(first.address);
  // Turned off: still nobody else's, and the owner can turn the same address on again.
  await ana.client.call('/mail', 'DELETE', {});
  await staysAway(second.address);
  await claimAddress(ana.client, ana.vaultKey, second.address);
  assert.equal((await cloud.mailin('/mailin/rcpt', { addressHash: await addressHash(second.address) })).body.accept, true);
  // The account deleted.
  await ana.client.call('/account/delete', 'POST', { confirm: 'DELETE MY CLOUD', currentAuthKey: ana.authKey });
  await staysAway(second.address);
  // Starting over with a new vault key.
  const { address } = await enableMail(cy.client, cy.vaultKey);
  // Cy's phone used the cloud this week, so starting over is asked first and happens 7 days later (Ben's Plus still runs then).
  const restart = async () => {
    cloud.advance(MINUTE + 1);
    const { resetId } = (await cloud.api('/auth/reset/start', { email: cy.email })).body;
    const code = cloud.mails.filter((mail) => mail.kind === 'reset').at(-1).code;
    return cloud.api('/auth/reset/restart', { resetId, code, confirm: 'DELETE CLOUD DATA', recoveryTokenHash: await hashToken(randomToken()), deviceName: 'New phone', deviceTokenHash: await hashToken(randomToken()), authKey: randomToken(), kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey: generateVaultKey() }, 'jotdrop:wrap:v1')) });
  };
  assert.equal((await restart()).body.code, 'restart-waiting');
  cloud.advance(7 * DAY);
  const restarted = await restart();
  assert.equal(restarted.status, 201, JSON.stringify(restarted.body));
  await staysAway(address);
  // A fresh address still works for anyone.
  assert.equal((await enableMail(ben.client, ben.vaultKey)).address.endsWith(DOMAIN), true);
  // Once a cloud is gone, none of the addresses it gave up still points at it: only the hash and the date stay.
  const db = new DatabaseSync(cloud.dbPath);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM mail_retired').get().count, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM mail_retired WHERE vaultId IS NOT NULL AND vaultId NOT IN (SELECT id FROM vaults)').get().count, 0);
  db.close();
});

test('a server without mail settings says so and serves no mailin routes', async (t) => {
  const cloud = await fixture(t, { mailDomain: undefined, mailinToken: undefined });
  const { client, vaultKey } = await signUp(cloud, 'fem');
  assert.equal((await client.status()).mail.domain, null);
  await assert.rejects(enableMail(client, vaultKey), (error) => error.status === 503);
  assert.equal((await cloud.api('/mailin/rcpt', { addressHash: await addressHash(mailAddress(DOMAIN)) })).status, 401);
});
