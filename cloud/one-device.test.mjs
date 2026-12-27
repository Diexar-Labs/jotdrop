import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { setPlusUntil } from './set-plus.mjs';
import { setDevicePromise } from './set-device-promise.mjs';
import { mailText } from './mailer.mjs';
import { CloudClient } from './shared/client.mjs';
import { encryptEnvelope, generateVaultKey, hashToken, randomToken } from './shared/crypto.mjs';

// Free is one device for accounts made from a date on (Hand-off/ontwerp-free-een-apparaat.md); older accounts keep two.
const DAY = 24 * 60 * 60 * 1000, HOUR = 60 * 60 * 1000;
const FROM = Date.parse('2027-01-18T00:00:00Z'), BEFORE = FROM - 7 * DAY, AFTER = FROM + DAY;
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const iso = (time) => new Date(time).toISOString();

async function fixture(t, { start = AFTER, ...options } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-one-device-test-'));
  const mails = [], enrollmentToken = randomToken();
  let now = start;
  const app = await createCloudServer({ dataDir, mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), enrollmentToken, clock: () => now, signupsPerAddress: 1000, sweepEvery: 10, signupTrial: 0, syncPauseFrom: BEFORE - DAY, oneDeviceFrom: FROM, ...options });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const api = async (path, body) => {
    const response = await fetch(`${url}/api/v1${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const dbPath = join(dataDir, 'cloud.db');
  const sql = (statement, ...args) => {
    const db = new DatabaseSync(dbPath, { timeout: 5000 });
    try { const prepared = db.prepare(statement); return /^\s*SELECT/i.test(statement) ? prepared.all(...args) : prepared.run(...args); } finally { db.close(); }
  };
  const lastCode = (to, kind) => mails.filter((mail) => mail.to === to && mail.kind === kind).at(-1).code;
  return { url, api, sql, mails, dbPath, enrollmentToken, lastCode, now: () => now, advance: (ms) => { now += ms; }, sweep: () => new Promise((done) => setTimeout(done, 80)) };
}

async function signUp(cloud, name, { deviceName = 'Phone', code } = {}) {
  const email = `${name}@example.test`, vaultKey = generateVaultKey(), token = randomToken(), authKey = randomToken(), recoveryToken = randomToken();
  const started = await cloud.api('/accounts', { email, authKey, kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey }, 'jotdrop:wrap:v1')), recoveryTokenHash: await hashToken(recoveryToken), deviceName, deviceTokenHash: await hashToken(token) });
  const verified = await cloud.api('/accounts/verify', { signupId: started.body.signupId, code: code ?? cloud.lastCode(email, 'verify') });
  assert.equal(verified.status, 201);
  const { vaultId, deviceId } = verified.body;
  return { email, authKey, recoveryToken, vaultKey, vaultId, client: new CloudClient({ url: cloud.url, vaultId, deviceId, token, vaultKey }) };
}

/** The first step of signing in on another device: `verify` sends the code, with whatever goes along. */
async function logIn(cloud, owner, { deviceName = 'Web browser', code } = {}) {
  const token = randomToken();
  const started = await cloud.api('/auth/login', { email: owner.email, authKey: owner.authKey, deviceName, deviceTokenHash: await hashToken(token) });
  assert.equal(started.status, 202);
  const { challengeId } = started.body, sent = code ?? (started.body.secondFactor === 'email' ? cloud.lastCode(owner.email, 'login') : undefined);
  return { code: sent, verify: (extra = {}, other = sent) => cloud.api('/auth/login/verify', { challengeId, code: other, ...extra }),
    client: (answer) => new CloudClient({ url: cloud.url, vaultId: answer.vaultId, deviceId: answer.deviceId, token, vaultKey: owner.vaultKey }) };
}

const pair = async (client, name) => CloudClient.claim({ pairingCode: (await client.makePairing(name)).pairingCode });
const activeNames = (cloud, owner) => cloud.sql('SELECT name FROM devices WHERE vaultId=? AND revoked=0 ORDER BY name', owner.vaultId).map((device) => device.name);
const runs = (cloud, client, app) => cloud.sql('UPDATE devices SET app=? WHERE id=?', app, client.credentials.deviceId);

test('an account made from that day on syncs one device: a second sign-in and a pairing code are refused in plain words', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann');
  runs(cloud, ann.client, 'android');
  const plan = (await ann.client.status()).plan;
  assert.deepEqual([plan.deviceLimit, plan.freeDevices, plan.sync.limit], [1, 1, 1]);

  const second = await logIn(cloud, ann), refused = await second.verify();
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'device-limit');
  assert.equal(refused.body.deviceLimit, 1);
  assert.equal(refused.body.error, 'The free plan includes 1 device, and another one is signed in. Sign that one out, or try JotDrop Plus.');
  assert.deepEqual(refused.body.devices.map(({ name, app }) => [name, app]), [['Phone', 'android']]);
  assert.deepEqual(activeNames(cloud, ann), ['Phone']);

  // The code is made on the only device, so "sign out one of them" would be no advice.
  await assert.rejects(ann.client.makePairing('Joplin'), (error) => error.code === 'device-limit' && error.message === 'The free plan includes 1 device. With JotDrop Plus you can connect more. To switch to another phone or browser instead, log in there.');

  // Moving to another device always works, with the same code.
  const moved = await second.verify({ replaceDeviceId: refused.body.devices[0].id });
  assert.equal(moved.status, 201);
  assert.deepEqual(activeNames(cloud, ann), ['Web browser']);
  await second.client(moved.body).listChanges();
  await assert.rejects(ann.client.status(), (error) => error.status === 401);
});

test('an account from before that day keeps two devices, and is told about its own plan from then on', async (t) => {
  const cloud = await fixture(t, { start: BEFORE });
  const bob = await signUp(cloud, 'bob');
  await pair(bob.client, 'Laptop');
  const text = async () => (await (await logIn(cloud, bob)).verify()).body.error;
  assert.equal(await text(), 'The free plan includes 2 devices. Sign out one of them, or try JotDrop Plus.');
  await assert.rejects(bob.client.makePairing('Third'), (error) => error.message === 'The free plan includes 2 devices. Sign out one of them, or try JotDrop Plus.');
  cloud.advance(AFTER - BEFORE);
  assert.equal(await text(), 'Your plan includes 2 devices. Sign out one of them, or try JotDrop Plus.');
  const plan = (await bob.client.status()).plan;
  assert.deepEqual([plan.deviceLimit, plan.freeDevices, plan.sync.limit], [2, 2, 2]);
  await cloud.sweep();
  assert.equal(cloud.sql('SELECT COUNT(*) AS count FROM sync_pauses')[0].count, 0);
});

test('a promise goes above the one device, and without the setting everyone keeps two', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann');
  setDevicePromise(cloud.dbPath, ann.email, 4);
  for (const name of ['B', 'C', 'D']) await pair(ann.client, name);
  const plan = (await ann.client.status()).plan;
  assert.deepEqual([plan.deviceLimit, plan.freeDevices, plan.sync.limit], [1, 4, 4]);
  assert.equal((await (await logIn(cloud, ann)).verify()).body.error, 'Your plan includes 4 devices. Sign out one of them, or try JotDrop Plus.');

  const off = await fixture(t, { oneDeviceFrom: undefined });
  const bob = await signUp(off, 'bob');
  await pair(bob.client, 'Laptop');
  const free = (await bob.client.status()).plan;
  assert.deepEqual([free.deviceLimit, free.freeDevices, free.sync.limit], [2, 2, 2]);
  assert.equal((await (await logIn(off, bob)).verify()).body.error, 'The free plan includes 2 devices. Sign out one of them, or try JotDrop Plus.');
});

test('a cloud from before accounts that gets its account later is no new sign-up and keeps two', async (t) => {
  const cloud = await fixture(t);
  const { client } = await CloudClient.create({ url: cloud.url, enrollmentToken: cloud.enrollmentToken, deviceName: 'Phone' });
  assert.equal((await client.status()).plan.deviceLimit, 2);
  const { signupId } = await client.call('/account', 'POST', { email: 'old@example.test', authKey: randomToken(), kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey: client.credentials.vaultKey }, 'jotdrop:wrap:v1')) });
  assert.equal((await cloud.api('/accounts/verify', { signupId, code: cloud.lastCode('old@example.test', 'verify') })).status, 201);
  assert.equal((await client.status()).plan.deviceLimit, 2);
  await pair(client, 'Laptop');
});

test('a trial that ends with three devices: seven days later one goes on, and the choice is one device', async (t) => {
  const cloud = await fixture(t, { signupTrial: 14 * DAY });
  const cas = await signUp(cloud, 'cas');
  // During the trial the web app needs the number that comes after it.
  assert.deepEqual([(await cas.client.status()).plan.deviceLimit, (await cas.client.status()).plan.freeDevices], [null, 1]);
  const laptop = await pair(cas.client, 'Laptop'), tablet = await pair(cas.client, 'Tablet');
  const seen = [[cas.client, 'android', 1], [laptop, 'web', 2], [tablet, 'android', 30]];
  cloud.advance(14 * DAY + HOUR);
  for (const [client, app, hours] of seen) cloud.sql('UPDATE devices SET app=?,lastSeenAt=? WHERE id=?', app, iso(cloud.now() - hours * HOUR), client.credentials.deviceId);
  await cloud.sweep();
  const ended = cloud.mails.find((mail) => mail.kind === 'trial-ended').trial;
  assert.deepEqual([ended.devices, ended.deviceLimit, ended.promised], [3, 1, undefined]);
  assert.deepEqual([ended.sync.limit, ended.sync.syncing, ended.sync.onHold.map((device) => device.name)], [1, [{ name: 'Phone', app: 'android' }], ['Laptop', 'Tablet']]);
  for (const [client] of seen) await client.listChanges();

  // The wall during the seven days: three are signed in, and one of them can make room.
  const refused = await (await logIn(cloud, cas)).verify();
  assert.equal(refused.body.error, 'The free plan includes 1 device, and 3 are signed in. Sign out one of them, or try JotDrop Plus.');

  cloud.advance(7 * DAY + HOUR);
  await cas.client.listChanges();
  await assert.rejects(laptop.listChanges(), (error) => error.code === 'device-paused' && error.message === 'Sync is on hold on this device. The free plan syncs 1 device, and that is another one. Your notes on this device stay here. Choose your device in JotDrop under Devices.');
  const choose = (...clients) => laptop.call('/devices/syncing', 'PUT', { deviceIds: clients.map((client) => client.credentials.deviceId) });
  await assert.rejects(choose(laptop, tablet), (error) => error.status === 400 && error.message === 'Choose 1 of your signed-in devices.');
  await choose(laptop);
  await laptop.listChanges();
  await assert.rejects(cas.client.listChanges(), (error) => error.code === 'device-paused');
  // Once a day, as before.
  await assert.rejects(choose(tablet), (error) => error.code === 'choice-wait');
  cloud.advance(DAY);
  await choose(tablet);
});

test('two devices on an account of one device go into the seven days, also outside a trial', async (t) => {
  const cloud = await fixture(t);
  const dan = await signUp(cloud, 'dan');
  setPlusUntil(cloud.dbPath, dan.vaultId, cloud.now() + DAY);
  await pair(dan.client, 'Laptop');
  cloud.advance(DAY + HOUR);
  await cloud.sweep();
  assert.equal((await dan.client.status()).plan.sync.state, 'ending');
  assert.equal(cloud.mails.at(-1).kind, 'sync-pausing');
});

test('the mails name the number of devices of the account, one or two', () => {
  const device = (name) => ({ name, app: 'web' }), pauseAt = '2027-02-14T09:00:00.000Z';
  const mails = (limit) => {
    const sync = { limit, devices: limit + 1, pauseAt, onHold: [device('Tablet')], syncing: Array.from({ length: limit }, (_, index) => device(`Phone ${index + 1}`)) };
    const fits = { usedMb: 0, quotaMb: 250, devices: 0, deviceLimit: limit, groups: 0, links: 0, endsAt: pauseAt };
    return [{ kind: 'sync-pausing', sync }, { kind: 'sync-pause-reminder', sync }, { kind: 'trial-ending', trial: fits }, { kind: 'trial-ended', trial: { ...fits, devices: limit + 1, sync } }].map((mail) => mailText(mail).body);
  };
  const one = mails(1), two = mails(2);
  assert.match(one[0], /^Your JotDrop plan syncs 1 device, and 2 are signed in\./);
  assert.match(one[0], /Phone 1 \(web app\) keeps syncing\. To pick another device, open JotDrop and go to Devices\./);
  assert.match(one[1], /Your JotDrop plan syncs 1 device, and 2 are signed in\./);
  assert.match(one[2], /also fits in Free: 250 MB, 1 device, one shared note, one note link and 30 days of history\./);
  assert.match(one[3], /- 2 devices are signed in, and Free includes 1\. From 14 February 2027/);
  assert.ok(one.every((body) => !/\b1 devices/.test(body)));
  assert.match(two[0], /^Your JotDrop plan syncs 2 devices, and 3 are signed in\./);
  assert.match(two[0], /To pick other devices, open JotDrop and go to Devices\./);
  assert.match(two[2], /also fits in Free: 250 MB, 2 devices, one shared note, one note link and 30 days of history\./);
});

test('the Play reviewers sign in on every device they have, whatever the setting', async (t) => {
  for (const oneDeviceFrom of [FROM, undefined]) {
    const cloud = await fixture(t, { oneDeviceFrom, reviewLogin: { email: 'review@example.test', code: '123456' } });
    const review = await signUp(cloud, 'review', { code: '123456' });
    for (const deviceName of ['Pixel', 'Tablet', 'Galaxy']) assert.equal((await (await logIn(cloud, review, { deviceName, code: '123456' })).verify()).status, 201);
    assert.deepEqual(activeNames(cloud, review), ['Galaxy', 'Phone', 'Pixel', 'Tablet']);
  }
});

test('the setting is a date, and a wrong one stops the start', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-one-device-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  for (const value of ['1', '2027-1-18', 'soon']) {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], { env: { ...process.env, JOTDROP_CLOUD_DATA_DIR: dataDir, JOTDROP_CLOUD_PORT: '0', JOTDROP_CLOUD_ONE_DEVICE_FROM: value }, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Set JOTDROP_CLOUD_ONE_DEVICE_FROM to a date like 2027-01-15/);
  }
  await assert.rejects(createCloudServer({ dataDir, oneDeviceFrom: -1 }), /one device on Free/);
});
