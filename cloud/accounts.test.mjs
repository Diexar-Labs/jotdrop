import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { argon2Sync, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { CloudClient } from './shared/client.mjs';
import { decryptEnvelope, encryptEnvelope, generateVaultKey, hashToken, randomToken } from './shared/crypto.mjs';

const KDF = { memory: 65536, passes: 3, parallelism: 1 };
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = 'correct horse battery staple';
const text = (value) => new TextEncoder().encode(value);
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

async function fixture(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-accounts-test-'));
  const mails = [];
  let now = Date.parse('2026-10-22T08:00:00Z');
  // Most tests sign in on several devices; plans.test.mjs covers the free device limit.
  const app = await createCloudServer({ dataDir, signupTrial: 0, mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, freeDeviceLimit: 100, ...options });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const api = async (path, body, headers = {}) => {
    const response = await fetch(`${url}/api/v1${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const lastCode = (to, kind) => mails.filter((mail) => mail.to === to && mail.kind === kind).at(-1)?.code;
  return { ...app, dataDir, url, api, mails, lastCode, time: () => now, advance: (ms) => { now += ms; } };
}

/** RFC 6238 as an authenticator app computes it. */
function totp(secret, time) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bytes = [];
  let bits = 0, value = 0;
  for (const character of secret) {
    value = ((value << 5) | alphabet.indexOf(character)) & 0xfff; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30000)));
  const mac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest(), offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

/** What a real client does on the device: the password and unlock key never leave it. */
function derive(password, kdf) {
  const master = argon2Sync('argon2id', { message: password, nonce: Buffer.from(kdf.salt, 'base64url'), parallelism: kdf.parallelism, tagLength: 32, memory: kdf.memory, passes: kdf.passes });
  return { authKey: b64(hkdfSync('sha256', master, Buffer.alloc(0), 'jotdrop:auth:v1', 32)), unlockKey: b64(hkdfSync('sha256', master, Buffer.alloc(0), 'jotdrop:unlock:v1', 32)) };
}

async function credentials(password, vaultKey) {
  const kdf = { salt: b64(randomBytes(16)), ...KDF };
  const { authKey, unlockKey } = derive(password, kdf);
  return { kdf, authKey, wrappedVaultKey: JSON.stringify(await encryptEnvelope(unlockKey, { vaultKey }, 'jotdrop:wrap:v1')) };
}

async function signUp(app, email, password = PASSWORD) {
  const vaultKey = generateVaultKey(), deviceToken = randomToken(), recoveryToken = randomToken();
  const started = await app.api('/accounts', { email, ...await credentials(password, vaultKey), recoveryTokenHash: await hashToken(recoveryToken), deviceName: 'Phone', deviceTokenHash: await hashToken(deviceToken) });
  assert.equal(started.status, 202);
  const verified = await app.api('/accounts/verify', { signupId: started.body.signupId, code: app.lastCode(email.toLowerCase(), 'verify') });
  assert.equal(verified.status, 201);
  return Object.assign(new CloudClient({ url: app.url, vaultId: verified.body.vaultId, deviceId: verified.body.deviceId, token: deviceToken, vaultKey }), { recoveryToken });
}

/** Asks for a reset code and returns what a new device sends along with the new password. */
async function startReset(app, email, password, vaultKey) {
  const { resetId } = (await app.api('/auth/reset/start', { email })).body;
  const deviceToken = randomToken();
  return { resetId, code: app.lastCode(email, 'reset'), deviceToken, deviceName: 'New laptop', deviceTokenHash: await hashToken(deviceToken), ...await credentials(password, vaultKey) };
}

async function logIn(app, email, password = PASSWORD, deviceName = 'Laptop') {
  const { kdf } = (await app.api('/auth/prelogin', { email })).body;
  const { authKey, unlockKey } = derive(password, kdf);
  const deviceToken = randomToken();
  const started = await app.api('/auth/login', { email, authKey, deviceName, deviceTokenHash: await hashToken(deviceToken) });
  if (started.status !== 202) return started;
  assert.equal(started.body.secondFactor, 'email');
  const done = await app.api('/auth/login/verify', { challengeId: started.body.challengeId, code: app.lastCode(email.toLowerCase(), 'login') });
  if (done.status !== 201) return done;
  const { vaultKey } = await decryptEnvelope(unlockKey, JSON.parse(done.body.wrappedVaultKey), 'jotdrop:wrap:v1');
  return new CloudClient({ url: app.url, vaultId: done.body.vaultId, deviceId: done.body.deviceId, token: deviceToken, vaultKey });
}

const deviceHeaders = (client) => ({ Authorization: `Bearer ${client.credentials.token}`, 'X-JotDrop-Vault': client.credentials.vaultId, 'X-JotDrop-Device': client.credentials.deviceId });

/** Turns on an authenticator app for the account of `client` and returns its secret. */
async function enableTotp(app, client, email, password = PASSWORD) {
  const { kdf } = (await app.api('/auth/prelogin', { email })).body;
  const setup = await app.api('/account/totp', {}, deviceHeaders(client));
  assert.equal((await app.api('/account/totp/enable', { code: totp(setup.body.secret, app.time()), currentAuthKey: derive(password, kdf).authKey }, deviceHeaders(client))).status, 200);
  // The next code must come from a later step: a step is never accepted twice.
  app.advance(30000);
  return setup.body.secret;
}

/** "Forgot password" and "start an empty cloud" with a new password; `extra` adds fields such as the authenticator code. */
async function restartCloud(app, email, password, extra = {}) {
  const vaultKey = generateVaultKey(), reset = await startReset(app, email, password, vaultKey);
  const restart = { ...reset, confirm: 'DELETE CLOUD DATA', recoveryTokenHash: await hashToken(randomToken()) };
  const send = async (more = {}) => {
    const response = await app.api('/auth/reset/restart', { ...restart, ...extra, ...more });
    return { ...response, client: response.status === 201 ? new CloudClient({ url: app.url, vaultId: response.body.vaultId, deviceId: response.body.deviceId, token: reset.deviceToken, vaultKey }) : undefined };
  };
  return { ...(await send()), again: send };
}

test('sign up, confirm by email, log in on a new device and read the same encrypted notes', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'Eric@Example.com');
  const saved = await phone.write('notes/secret.md', text('Account secret body'), 0);
  const laptop = await logIn(app, 'eric@example.com');
  assert.ok(laptop instanceof CloudClient);
  assert.equal(laptop.credentials.vaultId, phone.credentials.vaultId);
  assert.equal(laptop.credentials.vaultKey, phone.credentials.vaultKey);
  assert.equal((await laptop.read(saved.id)).file.path, 'notes/secret.md');
  assert.equal((await laptop.devices()).devices.length, 2);
  assert.deepEqual((await app.api('/account', undefined, deviceHeaders(laptop))).body, { email: 'eric@example.com', totp: false, password: true, providers: [] });
  const raw = await readFile(app.dbPath);
  for (const secret of [PASSWORD, phone.credentials.vaultKey, 'Account secret body']) assert.ok(!raw.includes(Buffer.from(secret)));
});

test('codes expire, allow five attempts and are single use', async (t) => {
  const app = await fixture(t);
  await signUp(app, 'a@example.com');
  const { kdf } = (await app.api('/auth/prelogin', { email: 'a@example.com' })).body;
  const { authKey } = derive(PASSWORD, kdf);
  const login = async () => (await app.api('/auth/login', { email: 'a@example.com', authKey, deviceName: 'X', deviceTokenHash: await hashToken(randomToken()) })).body.challengeId;
  let challengeId = await login();
  const code = app.lastCode('a@example.com', 'login'), wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await app.api('/auth/login/verify', { challengeId, code: wrong })).status, 401);
  assert.equal((await app.api('/auth/login/verify', { challengeId, code })).status, 401);
  challengeId = await login();
  app.advance(15 * 60 * 1000 + 1);
  assert.equal((await app.api('/auth/login/verify', { challengeId, code: app.lastCode('a@example.com', 'login') })).status, 401);
  challengeId = await login();
  assert.equal((await app.api('/auth/login/verify', { challengeId, code: app.lastCode('a@example.com', 'login') })).status, 201);
  assert.equal((await app.api('/auth/login/verify', { challengeId, code: app.lastCode('a@example.com', 'login') })).status, 401);
});

test('responses never reveal whether an email address has an account', async (t) => {
  const app = await fixture(t);
  const owner = await signUp(app, 'owner@example.com');
  const known = await app.api('/auth/prelogin', { email: 'owner@example.com' });
  const unknown = await app.api('/auth/prelogin', { email: 'nobody@example.com' });
  assert.deepEqual(Object.keys(unknown.body.kdf).sort(), Object.keys(known.body.kdf).sort());
  assert.deepEqual((await app.api('/auth/prelogin', { email: 'nobody@example.com' })).body, unknown.body);
  const wrongPassword = await logIn(app, 'owner@example.com', 'not the right password');
  const noAccount = await logIn(app, 'nobody@example.com');
  assert.deepEqual([wrongPassword.status, wrongPassword.body], [401, { error: 'Invalid email or password' }]);
  assert.deepEqual([noAccount.status, noAccount.body], [wrongPassword.status, wrongPassword.body]);
  // Signing up again with a taken address looks the same, warns the owner and changes nothing.
  const again = await app.api('/accounts', { email: 'owner@example.com', ...await credentials('attacker password', generateVaultKey()), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Attacker', deviceTokenHash: await hashToken(randomToken()) });
  assert.equal(again.status, 202);
  assert.equal(app.mails.at(-1).kind, 'signup-exists');
  assert.equal(app.mails.at(-1).code, undefined);
  assert.equal((await logIn(app, 'owner@example.com', 'attacker password')).status, 401);
  assert.ok((await logIn(app, 'owner@example.com')) instanceof CloudClient);
  assert.equal((await owner.devices()).devices.length, 2);
});

test('ten wrong passwords lock the account for fifteen minutes', async (t) => {
  const app = await fixture(t);
  await signUp(app, 'lock@example.com');
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await logIn(app, 'lock@example.com', `wrong password ${attempt}`)).status, 401);
    app.advance(61 * 1000);
  }
  assert.equal((await logIn(app, 'lock@example.com')).status, 429);
  app.advance(15 * 60 * 1000);
  assert.ok((await logIn(app, 'lock@example.com')) instanceof CloudClient);
});

test('wrong passwords behind a device token count toward the same lock', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'token@example.com');
  const next = await credentials('a brand new passphrase', phone.credentials.vaultKey);
  for (let attempt = 0; attempt < 10; attempt++) assert.equal((await app.api('/account/password', { currentAuthKey: randomToken(), ...next }, deviceHeaders(phone))).status, 401);
  // Past the per-minute limit: what answers now is the account lock, also for the right password and for signing in.
  app.advance(61 * 1000);
  const { kdf } = (await app.api('/auth/prelogin', { email: 'token@example.com' })).body;
  const right = { currentAuthKey: derive(PASSWORD, kdf).authKey, ...next };
  assert.equal((await app.api('/account/password', right, deviceHeaders(phone))).status, 429);
  assert.equal((await logIn(app, 'token@example.com')).status, 429);
  app.advance(15 * 60 * 1000);
  assert.equal((await app.api('/account/password', right, deviceHeaders(phone))).status, 200);
});

test('changing the password keeps the vault key and can sign out other devices', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'change@example.com');
  const laptop = await logIn(app, 'change@example.com');
  const { kdf } = (await app.api('/auth/prelogin', { email: 'change@example.com' })).body;
  const next = await credentials('a brand new passphrase', phone.credentials.vaultKey);
  assert.equal((await app.api('/account/password', { currentAuthKey: derive('wrong old password', kdf).authKey, ...next, signOutOtherDevices: true }, deviceHeaders(phone))).status, 401);
  assert.equal((await app.api('/account/password', { currentAuthKey: derive(PASSWORD, kdf).authKey, ...next, signOutOtherDevices: true }, deviceHeaders(phone))).status, 200);
  await assert.rejects(laptop.status(), (error) => error.status === 401);
  assert.equal((await logIn(app, 'change@example.com')).status, 401);
  const tablet = await logIn(app, 'change@example.com', 'a brand new passphrase', 'Tablet');
  assert.equal(tablet.credentials.vaultKey, phone.credentials.vaultKey);
});

test('an existing paired vault gets an account without uploading again', async (t) => {
  const enrollmentToken = randomToken();
  const app = await fixture(t, { enrollmentToken });
  const { client: phone } = await CloudClient.create({ url: app.url, enrollmentToken, deviceName: 'Phone' });
  const saved = await phone.write('notes/old.md', text('Existing note'), 0);
  assert.equal((await app.api('/account', undefined, deviceHeaders(phone))).status, 404);
  const attach = await app.api('/account', { email: 'old@example.com', ...await credentials(PASSWORD, phone.credentials.vaultKey) }, deviceHeaders(phone));
  assert.equal(attach.status, 202);
  const verified = await app.api('/accounts/verify', { signupId: attach.body.signupId, code: app.lastCode('old@example.com', 'verify') });
  assert.deepEqual(verified, { status: 201, body: { vaultId: phone.credentials.vaultId } });
  assert.equal((await app.api('/account', { email: 'second@example.com', ...await credentials(PASSWORD, phone.credentials.vaultKey) }, deviceHeaders(phone))).status, 409);
  const laptop = await logIn(app, 'old@example.com');
  assert.equal((await laptop.read(saved.id)).file.path, 'notes/old.md');
});

test('open registration validates input, and enrollment is off without a configured token', async (t) => {
  const app = await fixture(t);
  const valid = { email: 'v@example.com', ...await credentials(PASSWORD, generateVaultKey()), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(randomToken()) };
  for (const invalid of [{ email: 'not an email' }, { kdf: { ...valid.kdf, memory: 1024 } }, { kdf: { ...valid.kdf, salt: 'short' } }, { authKey: 'short' }, { wrappedVaultKey: '{}' }]) {
    assert.equal((await app.api('/accounts', { ...valid, ...invalid })).status, 400);
  }
  assert.equal(app.mails.length, 0);
  const enroll = await fetch(`${app.url}/api/v1/vaults`, { method: 'POST', headers: { Authorization: 'Bearer undefined', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(enroll.status, 401);
});

test('account routes fail closed when no mailer is configured', async (t) => {
  const app = await fixture(t, { mailer: undefined });
  const result = await app.api('/accounts', { email: 'm@example.com', ...await credentials(PASSWORD, generateVaultKey()), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(randomToken()) });
  assert.equal(result.status, 503);
});

test('an authenticator app replaces the email code at login and cannot be replayed', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'totp@example.com');
  const { kdf } = (await app.api('/auth/prelogin', { email: 'totp@example.com' })).body;
  const currentAuthKey = derive(PASSWORD, kdf).authKey;
  const setup = await app.api('/account/totp', {}, deviceHeaders(phone));
  assert.equal(setup.status, 200);
  assert.match(setup.body.uri, /^otpauth:\/\/totp\/JotDrop%3Atotp%40example\.com\?secret=[A-Z2-7]+&issuer=JotDrop$/);
  const { qr } = setup.body, finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  assert.ok(qr.length >= 21 && qr.every((row) => row.length === qr.length && /^[01]+$/.test(row)));
  for (const [top, left] of [[0, 0], [0, qr.length - 7], [qr.length - 7, 0]]) assert.deepEqual(qr.slice(top, top + 7).map((row) => row.slice(left, left + 7)), finder);
  const wrong = String((Number(totp(setup.body.secret, app.time())) + 1) % 1000000).padStart(6, '0');
  assert.equal((await app.api('/account/totp/enable', { code: wrong, currentAuthKey }, deviceHeaders(phone))).status, 401);
  // A stolen device token alone cannot swap in an attacker's authenticator.
  assert.equal((await app.api('/account/totp/enable', { code: totp(setup.body.secret, app.time()), currentAuthKey: derive('wrong old password', kdf).authKey }, deviceHeaders(phone))).status, 401);
  assert.equal((await app.api('/account/totp/enable', { code: totp(setup.body.secret, app.time()), currentAuthKey }, deviceHeaders(phone))).status, 200);
  assert.equal((await app.api('/account', undefined, deviceHeaders(phone))).body.totp, true);
  const raw = await readFile(app.dbPath);
  assert.ok(!raw.includes(Buffer.from(setup.body.secret)));
  const start = async () => (await app.api('/auth/login', { email: 'totp@example.com', authKey: derive(PASSWORD, kdf).authKey, deviceName: 'Laptop', deviceTokenHash: await hashToken(randomToken()) })).body;
  const mailsBefore = app.mails.length;
  app.advance(30000);
  let login = await start();
  assert.equal(login.secondFactor, 'totp');
  assert.equal(app.mails.length, mailsBefore);
  const code = totp(setup.body.secret, app.time());
  assert.equal((await app.api('/auth/login/verify', { challengeId: login.challengeId, code })).status, 201);
  login = await start();
  assert.equal((await app.api('/auth/login/verify', { challengeId: login.challengeId, code })).status, 401);
  app.advance(30000);
  assert.equal((await app.api('/auth/login/verify', { challengeId: login.challengeId, code: totp(setup.body.secret, app.time()) })).status, 201);
  assert.equal((await app.api('/account/totp/disable', { currentAuthKey: derive('wrong old password', kdf).authKey }, deviceHeaders(phone))).status, 401);
  assert.equal((await app.api('/account/totp/disable', { currentAuthKey: derive(PASSWORD, kdf).authKey }, deviceHeaders(phone))).status, 200);
  assert.ok((await logIn(app, 'totp@example.com')) instanceof CloudClient);
});

test('forgot password with the recovery code keeps the notes and the vault key', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'rc@example.com');
  const saved = await phone.write('notes/kept.md', text('Kept'), 0);
  const reset = await startReset(app, 'rc@example.com', 'my new long password', phone.credentials.vaultKey);
  assert.equal((await app.api('/auth/reset/recover', { ...reset, recoveryToken: randomToken() })).status, 401);
  const done = await app.api('/auth/reset/recover', { ...reset, recoveryToken: phone.recoveryToken });
  assert.equal(done.status, 201);
  const laptop = new CloudClient({ url: app.url, vaultId: done.body.vaultId, deviceId: done.body.deviceId, token: reset.deviceToken, vaultKey: phone.credentials.vaultKey });
  assert.equal((await laptop.read(saved.id)).file.path, 'notes/kept.md');
  assert.equal((await app.api('/auth/reset/recover', { ...reset, recoveryToken: phone.recoveryToken })).status, 401);
  assert.equal((await logIn(app, 'rc@example.com')).status, 401);
  assert.ok((await logIn(app, 'rc@example.com', 'my new long password')) instanceof CloudClient);
  assert.ok((await phone.status()).quotaBytes > 0);
});

test('forgot password approved on the phone hands the sealed vault key to the new device', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'ok@example.com');
  const reset = await startReset(app, 'ok@example.com', 'approved new password', phone.credentials.vaultKey);
  const claimToken = randomToken(), publicKey = b64(randomBytes(65));
  const request = await app.api('/auth/reset/approval', { resetId: reset.resetId, code: reset.code, publicKey, claimTokenHash: await hashToken(claimToken) });
  assert.equal(request.status, 201);
  const { approvalId } = request.body;
  assert.deepEqual((await app.api(`/auth/reset/approval/${approvalId}`, { claimToken })).body, { envelope: null });
  assert.equal((await app.api(`/auth/reset/approval/${approvalId}/complete`, { ...reset, claimToken })).status, 409);
  assert.equal((await app.api(`/auth/reset/approval/${approvalId}`, { claimToken: randomToken() })).status, 401);
  const pending = (await app.api('/account/approvals', undefined, deviceHeaders(phone))).body.approvals;
  assert.deepEqual(pending.map((entry) => [entry.id, entry.publicKey]), [[approvalId, publicKey]]);
  const envelope = JSON.stringify({ v: 1, publicKey: b64(randomBytes(65)), iv: b64(randomBytes(12)), ciphertext: b64(randomBytes(64)) });
  assert.equal((await app.api(`/account/approvals/${approvalId}`, { envelope }, deviceHeaders(phone))).status, 200);
  assert.equal((await app.api(`/account/approvals/${approvalId}`, { envelope }, deviceHeaders(phone))).status, 404);
  assert.deepEqual((await app.api(`/auth/reset/approval/${approvalId}`, { claimToken })).body, { envelope });
  const done = await app.api(`/auth/reset/approval/${approvalId}/complete`, { ...reset, claimToken });
  assert.equal(done.status, 201);
  assert.equal(done.body.vaultId, phone.credentials.vaultId);
  assert.equal((await app.api(`/auth/reset/approval/${approvalId}/complete`, { ...reset, claimToken })).status, 401);
  assert.ok((await logIn(app, 'ok@example.com', 'approved new password')) instanceof CloudClient);
});

test('an approval request expires after ten minutes and another account cannot approve it', async (t) => {
  const app = await fixture(t);
  await signUp(app, 'one@example.com');
  const other = await signUp(app, 'two@example.com');
  const reset = await startReset(app, 'one@example.com', 'whatever new password', generateVaultKey());
  const claimToken = randomToken();
  const { approvalId } = (await app.api('/auth/reset/approval', { resetId: reset.resetId, code: reset.code, publicKey: b64(randomBytes(65)), claimTokenHash: await hashToken(claimToken) })).body;
  assert.deepEqual((await app.api('/account/approvals', undefined, deviceHeaders(other))).body, { approvals: [] });
  assert.equal((await app.api(`/account/approvals/${approvalId}`, { envelope: '{}' }, deviceHeaders(other))).status, 404);
  app.advance(10 * 60 * 1000 + 1);
  assert.equal((await app.api(`/auth/reset/approval/${approvalId}`, { claimToken })).status, 401);
});

test('starting over deletes the unreadable old cloud and signs out every old device', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'over@example.com');
  await phone.write('notes/lost.md', text('Encrypted with a lost key'), 0);
  await phone.call('/account/trial', 'POST', {});
  const vaultKey = generateVaultKey(), reset = await startReset(app, 'over@example.com', 'fresh start password', vaultKey);
  const restart = { ...reset, recoveryTokenHash: await hashToken(randomToken()) };
  assert.equal((await app.api('/auth/reset/restart', restart)).status, 400);
  // The phone used the cloud a moment ago, so the request waits its 7 days first; nothing is gone until then.
  assert.equal((await app.api('/auth/reset/restart', { ...restart, confirm: 'DELETE CLOUD DATA' })).body.code, 'restart-waiting');
  assert.equal((await phone.listChanges()).changes.length, 1);
  app.advance(7 * DAY);
  const again = await startReset(app, 'over@example.com', 'fresh start password', vaultKey);
  const done = await app.api('/auth/reset/restart', { ...again, recoveryTokenHash: restart.recoveryTokenHash, confirm: 'DELETE CLOUD DATA' });
  assert.equal(done.status, 201);
  assert.notEqual(done.body.vaultId, phone.credentials.vaultId);
  await assert.rejects(phone.status(), (error) => error.status === 401);
  const laptop = new CloudClient({ url: app.url, vaultId: done.body.vaultId, deviceId: done.body.deviceId, token: again.deviceToken, vaultKey });
  assert.deepEqual((await laptop.listChanges()).changes, []);
  assert.equal((await laptop.status()).plan.name, 'plus');
  const relogged = await logIn(app, 'over@example.com', 'fresh start password');
  assert.equal(relogged.credentials.vaultKey, vaultKey);
  const db = new DatabaseSync(app.dbPath, { readOnly: true });
  try {
    for (const table of ['devices', 'envelopes', 'revisions', 'changes', 'plans', 'vaults']) assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${table === 'vaults' ? 'id' : 'vaultId'}=?`).get(phone.credentials.vaultId).count, 0);
  } finally { db.close(); }
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('with an authenticator, starting over also needs its code, and the email code stays valid until then', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'guard@example.com');
  const secret = await enableTotp(app, phone, 'guard@example.com');
  const first = await restartCloud(app, 'guard@example.com', 'taken over password');
  assert.equal(first.status, 409);
  assert.equal(first.body.code, 'authenticator-required');
  assert.match(first.body.error, /authenticator app/);
  assert.ok((await phone.status()).quotaBytes > 0);
  const wrong = String((Number(totp(secret, app.time())) + 1) % 1000000).padStart(6, '0');
  assert.equal((await first.again({ totp: wrong })).status, 401);
  await settle();
  assert.equal(app.mails.filter((mail) => mail.kind === 'cloud-restarted').length, 0);
  const done = await first.again({ totp: totp(secret, app.time()) });
  assert.equal(done.status, 201);
  await assert.rejects(phone.status(), (error) => error.status === 401);
  // Started over with its code, the authenticator stays on.
  assert.equal((await app.api('/account', undefined, deviceHeaders(done.client))).body.totp, true);
  await settle();
  assert.deepEqual(app.mails.filter((mail) => mail.kind === 'cloud-restarted').map((mail) => mail.to), ['guard@example.com']);
});

test('for 30 days after starting over, the email code alone is enough to start over again', async (t) => {
  const app = await fixture(t);
  await signUp(app, 'back@example.com');
  // Someone who reads the mail starts over a cloud nobody looked at for a month, and turns on an authenticator of their own:
  // the owner can still take the account back, also while their device is signed in.
  app.advance(31 * DAY);
  const theirs = await restartCloud(app, 'back@example.com', 'their own long password');
  assert.equal(theirs.status, 201);
  await enableTotp(app, theirs.client, 'back@example.com', 'their own long password');
  app.advance(29 * DAY);
  const mine = await restartCloud(app, 'back@example.com', 'my own long password');
  assert.equal(mine.status, 201);
  await assert.rejects(theirs.client.status(), (error) => error.status === 401);
  // Started over without its code, their authenticator goes too: signing in asks for the email code again.
  assert.equal((await app.api('/account', undefined, deviceHeaders(mine.client))).body.totp, false);
  assert.ok((await logIn(app, 'back@example.com', 'my own long password')) instanceof CloudClient);
  // After those 30 days the authenticator guards starting over again.
  await enableTotp(app, mine.client, 'back@example.com', 'my own long password');
  app.advance(31 * DAY);
  const later = await restartCloud(app, 'back@example.com', 'a third long password');
  assert.equal(later.status, 409);
  assert.equal(later.body.code, 'authenticator-required');
});

// Older Android apps show a server text only up to 200 characters, plain ASCII on one line; the longest date must fit too.
const fitsOldAndroid = (text) => {
  const longest = text.replace(/\d{1,2} [A-Z][a-z]+ \d{4}/, '30 September 2026');
  return longest.length < 200 && /^[\x20-\x7e]+$/.test(longest);
};

test('for 7 days after starting over, no new device can be approved', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'seven@example.com');
  app.advance(31 * DAY);
  const theirs = await restartCloud(app, 'seven@example.com', 'their own long password');
  assert.equal(theirs.status, 201);
  // The owner asks to approve a new device: the request would reach the other person's device, which could hand it their key.
  const ask = async () => {
    const reset = await startReset(app, 'seven@example.com', 'my own long password', phone.credentials.vaultKey);
    return app.api('/auth/reset/approval', { resetId: reset.resetId, code: reset.code, publicKey: b64(randomBytes(65)), claimTokenHash: await hashToken(randomToken()) });
  };
  const refused = await ask();
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'cloud-restarted');
  assert.match(refused.body.error, /started over on 22 November 2026/);
  assert.ok(fitsOldAndroid(refused.body.error), refused.body.error);
  assert.deepEqual((await app.api('/account/approvals', undefined, deviceHeaders(theirs.client))).body, { approvals: [] });
  app.advance(7 * DAY);
  assert.equal((await ask()).status, 201);
});

const restartOf = async (app, client) => (await app.api('/account', undefined, deviceHeaders(client))).body.restart;

test('while a device was used in the last 30 days, starting over waits 7 days and the devices hear of it', async (t) => {
  const app = await fixture(t);
  const email = 'wait@example.com', phone = await signUp(app, email), requested = app.time();
  const first = await restartCloud(app, email, 'a new long password');
  assert.equal(first.status, 409);
  assert.equal(first.body.code, 'restart-waiting');
  assert.equal(first.body.readyAt, new Date(requested + 7 * DAY).toISOString());
  assert.match(first.body.error, /29 October 2026/);
  assert.ok(fitsOldAndroid(first.body.error), first.body.error);
  // The request used up the email code. Nothing is deleted, and the signed-in device is told.
  assert.equal((await first.again()).status, 401);
  const pending = { requestedAt: new Date(requested).toISOString(), readyAt: first.body.readyAt };
  assert.deepEqual(await restartOf(app, phone), pending);
  assert.deepEqual((await phone.status()).restart, pending);
  await settle();
  assert.deepEqual(app.mails.filter((mail) => mail.kind === 'restart-requested').map((mail) => [mail.to, mail.readyAt]), [[email, first.body.readyAt]]);
  // Asking again keeps the same day and sends no second mail.
  app.advance(2 * DAY);
  const second = await restartCloud(app, email, 'a new long password');
  assert.equal(second.body.code, 'restart-waiting');
  assert.equal(second.body.readyAt, first.body.readyAt);
  await settle();
  assert.equal(app.mails.filter((mail) => mail.kind === 'restart-requested').length, 1);
  // From that day on the same choice starts over, and the request is gone.
  app.advance(5 * DAY);
  const done = await restartCloud(app, email, 'a new long password');
  assert.equal(done.status, 201);
  await assert.rejects(phone.status(), (error) => error.status === 401);
  const account = (await app.api('/account', undefined, deviceHeaders(done.client))).body;
  assert.equal(account.restart, undefined);
  assert.equal(account.restartedAt, new Date(app.time()).toISOString());
  await settle();
  assert.equal(app.mails.filter((mail) => mail.kind === 'cloud-restarted').length, 1);
});

test('a signed-in device stops a waiting start-over, and so do a new password and a newly turned-on authenticator', async (t) => {
  const app = await fixture(t);
  const email = 'stop@example.com', phone = await signUp(app, email);
  const cancel = async (client) => (await fetch(`${app.url}/api/v1/account/restart`, { method: 'DELETE', headers: deviceHeaders(client) })).status;
  assert.equal((await restartCloud(app, email, 'their own long password')).body.code, 'restart-waiting');
  assert.ok(await restartOf(app, phone));
  assert.equal(await cancel(phone), 200);
  assert.equal(await restartOf(app, phone), undefined);
  // Seven days later there is nothing to finish: asking again starts a new wait.
  app.advance(7 * DAY);
  const again = await restartCloud(app, email, 'their own long password');
  assert.equal(again.body.code, 'restart-waiting');
  assert.equal(again.body.readyAt, new Date(app.time() + 7 * DAY).toISOString());
  // The owner getting in another way ends the request too: "Change password" ...
  const authKey = derive(PASSWORD, (await app.api('/auth/prelogin', { email })).body.kdf).authKey;
  assert.equal((await app.api('/account/password', { currentAuthKey: authKey, ...await credentials('second long password', phone.credentials.vaultKey) }, deviceHeaders(phone))).status, 200);
  assert.equal(await restartOf(app, phone), undefined);
  // ... and "Forgot password" with the recovery code.
  app.advance(61 * 1000);
  assert.equal((await restartCloud(app, email, 'their own long password')).body.code, 'restart-waiting');
  const recover = await startReset(app, email, 'third long password', phone.credentials.vaultKey);
  assert.equal((await app.api('/auth/reset/recover', { ...recover, recoveryToken: phone.recoveryToken })).status, 201);
  assert.equal(await restartOf(app, phone), undefined);
  // A device of another account stops nothing here.
  const other = await signUp(app, 'other@example.com');
  app.advance(61 * 1000);
  assert.equal((await restartCloud(app, email, 'their own long password')).body.code, 'restart-waiting');
  assert.equal(await cancel(other), 200);
  assert.ok(await restartOf(app, phone));
  // Turning on an authenticator app takes the password on a signed-in device: the request ends there too,
  // so it cannot turn that authenticator off again when its day comes.
  await enableTotp(app, phone, email, 'third long password');
  assert.equal(await restartOf(app, phone), undefined);
});

test('a waiting start-over that nobody finishes ends a week after its day', async (t) => {
  const app = await fixture(t);
  const email = 'late@example.com', phone = await signUp(app, email);
  const first = await restartCloud(app, email, 'a new long password');
  assert.equal(first.body.code, 'restart-waiting');
  app.advance(14 * DAY - 1000);
  assert.ok(await restartOf(app, phone));
  app.advance(1000);
  assert.equal(await restartOf(app, phone), undefined);
  const next = await restartCloud(app, email, 'a new long password');
  assert.equal(next.body.code, 'restart-waiting');
  assert.equal(next.body.readyAt, new Date(app.time() + 7 * DAY).toISOString());
});

test('without an authenticator and without a device used in the last 30 days, the email code starts over at once', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'idle@example.com');
  app.advance(30 * DAY + 1000);
  assert.equal((await restartCloud(app, 'idle@example.com', 'a new long password')).status, 201);
  await assert.rejects(phone.status(), (error) => error.status === 401);
});

test('whoever lost the authenticator app too waits 7 days, and starting over then turns it off', async (t) => {
  const app = await fixture(t);
  const email = 'lost@example.com', phone = await signUp(app, email);
  const secret = await enableTotp(app, phone, email);
  // Also when no device looked at the cloud for a month: the authenticator alone asks for the wait.
  app.advance(31 * DAY);
  const first = await restartCloud(app, email, 'a new long password');
  assert.equal(first.body.code, 'authenticator-required');
  const waiting = await first.again({ withoutAuthenticator: true });
  assert.equal(waiting.status, 409);
  assert.equal(waiting.body.code, 'restart-waiting');
  await settle();
  assert.equal(app.mails.filter((mail) => mail.kind === 'restart-requested').length, 1);
  // A wrong authenticator code never becomes a request.
  app.advance(61 * 1000);
  const wrong = String((Number(totp(secret, app.time())) + 1) % 1000000).padStart(6, '0');
  assert.equal((await restartCloud(app, email, 'a new long password', { totp: wrong, withoutAuthenticator: true })).status, 401);
  app.advance(7 * DAY);
  const back = await restartCloud(app, email, 'a new long password');
  assert.equal(back.body.code, 'authenticator-required');
  const done = await back.again({ withoutAuthenticator: true });
  assert.equal(done.status, 201);
  assert.equal((await app.api('/account', undefined, deviceHeaders(done.client))).body.totp, false);
});

test('the authenticator code starts over at once while a request waits, and ends the request', async (t) => {
  const app = await fixture(t);
  const email = 'both@example.com', phone = await signUp(app, email);
  const secret = await enableTotp(app, phone, email);
  assert.equal((await restartCloud(app, email, 'their own long password', { withoutAuthenticator: true })).body.code, 'restart-waiting');
  const done = await restartCloud(app, email, 'my own long password', { totp: totp(secret, app.time()) });
  assert.equal(done.status, 201);
  assert.equal(await restartOf(app, done.client), undefined);
  const db = new DatabaseSync(app.dbPath, { readOnly: true });
  try { assert.equal(db.prepare('SELECT COUNT(*) AS count FROM restarts').get().count, 0); } finally { db.close(); }
});

test('a changed password, a new start and a switched-off authenticator each send the owner a mail', async (t) => {
  const app = await fixture(t);
  const email = 'notice@example.com', notices = ['password-changed', 'cloud-restarted', 'authenticator-off', 'restart-requested'];
  const sent = async () => { await settle(); return app.mails.filter((mail) => notices.includes(mail.kind)).map((mail) => [mail.to, mail.kind]); };
  const phone = await signUp(app, email);
  const authKey = async (password) => derive(password, (await app.api('/auth/prelogin', { email })).body.kdf).authKey;
  // "Change password" on a signed-in device.
  assert.equal((await app.api('/account/password', { currentAuthKey: await authKey(PASSWORD), ...await credentials('second long password', phone.credentials.vaultKey) }, deviceHeaders(phone))).status, 200);
  // "Forgot password" with the recovery code.
  const recover = await startReset(app, email, 'third long password', phone.credentials.vaultKey);
  assert.equal((await app.api('/auth/reset/recover', { ...recover, recoveryToken: phone.recoveryToken })).status, 201);
  // "Forgot password", approved on the phone.
  const approve = await startReset(app, email, 'fourth long password', phone.credentials.vaultKey), claimToken = randomToken();
  const { approvalId } = (await app.api('/auth/reset/approval', { resetId: approve.resetId, code: approve.code, publicKey: b64(randomBytes(65)), claimTokenHash: await hashToken(claimToken) })).body;
  const envelope = JSON.stringify({ v: 1, publicKey: b64(randomBytes(65)), iv: b64(randomBytes(12)), ciphertext: b64(randomBytes(64)) });
  assert.equal((await app.api(`/account/approvals/${approvalId}`, { envelope }, deviceHeaders(phone))).status, 200);
  assert.equal((await app.api(`/auth/reset/approval/${approvalId}/complete`, { ...approve, claimToken })).status, 201);
  assert.deepEqual(await sent(), [[email, 'password-changed'], [email, 'password-changed'], [email, 'password-changed']]);
  // The authenticator turned on sends nothing; turned off it does.
  await enableTotp(app, phone, email, 'fourth long password');
  assert.equal((await app.api('/account/totp/disable', { currentAuthKey: await authKey('fourth long password') }, deviceHeaders(phone))).status, 200);
  // The phone is in use, so starting over is asked first and happens a week later: a mail each time.
  app.advance(61 * 1000);
  assert.equal((await restartCloud(app, email, 'fifth long password')).body.code, 'restart-waiting');
  app.advance(7 * DAY);
  assert.equal((await restartCloud(app, email, 'fifth long password')).status, 201);
  assert.deepEqual((await sent()).slice(3), [[email, 'authenticator-off'], [email, 'restart-requested'], [email, 'cloud-restarted']]);
});

test('a free account at its device limit signs in by replacing a lost device, with the same code', async (t) => {
  const app = await fixture(t, { freeDeviceLimit: 2 });
  const phone = await signUp(app, 'full@example.com');
  assert.ok((await logIn(app, 'full@example.com')) instanceof CloudClient);
  const { kdf } = (await app.api('/auth/prelogin', { email: 'full@example.com' })).body;
  const started = await app.api('/auth/login', { email: 'full@example.com', authKey: derive(PASSWORD, kdf).authKey, deviceName: 'New phone', deviceTokenHash: await hashToken(randomToken()) });
  const login = { challengeId: started.body.challengeId, code: app.lastCode('full@example.com', 'login') };
  const blocked = await app.api('/auth/login/verify', login);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'device-limit');
  assert.deepEqual(blocked.body.devices.map((device) => device.name).sort(), ['Laptop', 'Phone']);
  assert.equal((await app.api('/auth/login/verify', { ...login, replaceDeviceId: phone.credentials.deviceId })).status, 201);
  await assert.rejects(phone.status(), (error) => error.status === 401);
});

test('a reset for an unknown address looks the same and sends nothing', async (t) => {
  const app = await fixture(t);
  const started = await app.api('/auth/reset/start', { email: 'ghost@example.com' });
  assert.equal(started.status, 202);
  assert.match(started.body.resetId, /^[0-9a-f-]{36}$/);
  assert.equal(app.mails.length, 0);
  const reset = { ...await startReset(app, 'ghost@example.com', 'some new password', generateVaultKey()), code: '123456' };
  assert.equal((await app.api('/auth/reset/recover', { ...reset, recoveryToken: randomToken() })).status, 401);
});

test('ten wrong reset codes lock resets for a day, even spread over many reset requests', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'brute@example.com');
  const wrongFor = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');
  const guess = async (reset, times) => { for (let i = 0; i < times; i++) assert.equal((await app.api('/auth/reset/recover', { ...reset, code: wrongFor(reset.code), recoveryToken: phone.recoveryToken })).status, 401); };
  const first = await startReset(app, 'brute@example.com', 'new password one', phone.credentials.vaultKey);
  await guess(first, 4);
  app.advance(61 * 1000);
  const second = await startReset(app, 'brute@example.com', 'new password one', phone.credentials.vaultKey);
  // A new reset replaces the old one.
  assert.equal((await app.api('/auth/reset/recover', { ...first, recoveryToken: phone.recoveryToken })).status, 401);
  await guess(second, 4);
  app.advance(61 * 1000);
  const third = await startReset(app, 'brute@example.com', 'new password one', phone.credentials.vaultKey);
  await guess(third, 2);
  assert.equal((await app.api('/auth/reset/recover', { ...third, recoveryToken: phone.recoveryToken })).status, 401);
  app.advance(61 * 1000);
  const before = app.mails.length;
  assert.equal((await app.api('/auth/reset/start', { email: 'brute@example.com' })).status, 202);
  assert.equal(app.mails.length, before);
  app.advance(24 * 60 * 60 * 1000);
  const later = await startReset(app, 'brute@example.com', 'new password one', phone.credentials.vaultKey);
  assert.equal((await app.api('/auth/reset/recover', { ...later, recoveryToken: phone.recoveryToken })).status, 201);
});

test('a reset request does not wait for or reveal a failing mail delivery', async (t) => {
  const app = await fixture(t, { mailer: async (mail) => { if (mail.kind === 'reset') throw new Error('provider down'); app.mails.push(mail); } });
  await signUp(app, 'slow@example.com');
  const errors = [], original = console.error;
  console.error = (message) => errors.push(message);
  try {
    assert.equal((await app.api('/auth/reset/start', { email: 'slow@example.com' })).status, 202);
    assert.equal((await app.api('/auth/reset/start', { email: 'none@example.com' })).status, 202);
    await new Promise((done) => setTimeout(done, 20));
  } finally { console.error = original; }
  assert.deepEqual(errors, ['Mail delivery failed: provider down']);
});

test('a second signup for the same address cannot take over the first one', async (t) => {
  const app = await fixture(t);
  const signup = async (password) => (await app.api('/accounts', { email: 'race@example.com', ...await credentials(password, generateVaultKey()), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(randomToken()) })).body;
  const victim = await signup(PASSWORD);
  const victimCode = app.lastCode('race@example.com', 'verify');
  const attacker = await signup('attacker password');
  const attackerCode = app.lastCode('race@example.com', 'verify');
  assert.equal((await app.api('/accounts/verify', { signupId: victim.signupId, code: attackerCode })).status, 401);
  assert.equal((await app.api('/accounts/verify', { signupId: victim.signupId, code: victimCode })).status, 201);
  assert.equal((await app.api('/accounts/verify', { signupId: attacker.signupId, code: attackerCode })).status, 401);
  assert.ok((await logIn(app, 'race@example.com')) instanceof CloudClient);
  assert.equal((await logIn(app, 'race@example.com', 'attacker password')).status, 401);
});

test('codes in a copied database are keyed hashes that need the server key', async (t) => {
  const app = await fixture(t);
  await signUp(app, 'copy@example.com');
  const { resetId } = (await app.api('/auth/reset/start', { email: 'copy@example.com' })).body;
  const code = app.lastCode('copy@example.com', 'reset');
  const db = new DatabaseSync(app.dbPath, { readOnly: true });
  try {
    const stored = db.prepare('SELECT codeHash FROM resets WHERE id=?').get(resetId).codeHash;
    assert.match(stored, /^[0-9a-f]{64}$/);
    for (const guess of [`jotdrop:code:v1:reset:${resetId}:${code}`, `reset:${resetId}:${code}`, code]) assert.notEqual(createHash('sha256').update(guess).digest('hex'), stored);
  } finally { db.close(); }
});

test('deleting the account removes the cloud, the account and every trace of it, and needs the password', async (t) => {
  const removed = [];
  const newsletter = async () => {};
  newsletter.remove = async (email) => { removed.push(email); };
  const app = await fixture(t, { newsletter });
  const phone = await signUp(app, 'gone@example.com');
  await phone.write('notes/secret.md', text('Soon deleted'), 0);
  const laptop = await logIn(app, 'gone@example.com');
  const remove = (client, body) => app.api('/account/delete', body, deviceHeaders(client));
  const { kdf } = (await app.api('/auth/prelogin', { email: 'gone@example.com' })).body;
  const currentAuthKey = derive(PASSWORD, kdf).authKey;
  assert.equal((await remove(phone, { currentAuthKey })).status, 400, 'The confirmation is required');
  assert.equal((await remove(phone, { confirm: 'DELETE MY CLOUD', currentAuthKey: derive('wrong password here', kdf).authKey })).status, 401);
  assert.equal((await remove(phone, { confirm: 'DELETE MY CLOUD', currentAuthKey })).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(app.mails.filter((mail) => mail.kind === 'account-deleted').map((mail) => mail.to), ['gone@example.com']);
  assert.deepEqual(removed, ['gone@example.com']);
  await assert.rejects(laptop.status(), (error) => error.status === 401, 'Every device is signed out');
  assert.equal((await logIn(app, 'gone@example.com')).status, 401, 'The password no longer opens anything');
  const db = new DatabaseSync(app.dbPath, { readOnly: true });
  try {
    for (const table of ['vaults', 'accounts', 'devices', 'envelopes', 'revisions', 'changes', 'identities', 'newsletter', 'login_challenges', 'device_approvals']) assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0, table);
  } finally { db.close(); }
  // The address is free again for a new account.
  await signUp(app, 'gone@example.com');
});

test('a cloud without a password or without an account is deleted with the confirmation alone', async (t) => {
  const app = await fixture(t);
  const phone = await signUp(app, 'nopass@example.com');
  const db = new DatabaseSync(app.dbPath);
  try { db.prepare("UPDATE accounts SET kdf='',authHash='',wrappedVaultKey=''").run(); } finally { db.close(); }
  assert.equal((await app.api('/account/delete', { confirm: 'DELETE MY CLOUD' }, deviceHeaders(phone))).status, 200);
  await assert.rejects(phone.status(), (error) => error.status === 401);
});

test('behind the proxy each visitor gets its own sign-in limit; the client IP header counts only from the proxy', async (t) => {
  const prelogin = (app, host, clientIp) => new Promise((done, reject) => {
    const sent = request(`${app.url}/api/v1/auth/prelogin`, { method: 'POST', headers: { Host: host, 'Content-Type': 'application/json', ...(clientIp ? { 'X-JotDrop-Client-IP': clientIp } : {}) } },
      (response) => { response.resume(); done(response.statusCode); });
    sent.on('error', reject);
    sent.end(JSON.stringify({ email: 'someone@example.com' }));
  });
  const proxied = await fixture(t, { publicOrigin: 'https://app.example.test' });
  for (let attempt = 0; attempt < 30; attempt++) assert.equal(await prelogin(proxied, 'app.example.test', '203.0.113.5'), 200);
  assert.equal(await prelogin(proxied, 'app.example.test', '203.0.113.5'), 429);
  assert.equal(await prelogin(proxied, 'app.example.test', '203.0.113.6'), 200);
  assert.equal(await prelogin(proxied, 'app.example.test', '2001:db8::7'), 200);
  // A value that is not an address falls back to the connection, which has its own budget.
  assert.equal(await prelogin(proxied, 'app.example.test', 'not-an-address'), 200);

  // Without a public origin there is no proxy to trust: the header is ignored.
  const direct = await fixture(t);
  const host = `127.0.0.1:${direct.port}`;
  for (let attempt = 0; attempt < 30; attempt++) assert.equal(await prelogin(direct, host, `198.51.100.${attempt}`), 200);
  assert.equal(await prelogin(direct, host, '198.51.100.200'), 429);
});

// Against misuse of the free storage (Eric, 27 Oct): no throwaway mailboxes, a few new accounts per network a day,
// and with Turnstile configured a person check before an email account is made.
async function startSignup(app, email, extra = {}) {
  const vaultKey = generateVaultKey();
  return app.api('/accounts', { email, ...await credentials(PASSWORD, vaultKey), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(randomToken()), ...extra });
}

test('a throwaway mailbox cannot open an account, while ordinary and look-alike addresses can', async (t) => {
  const app = await fixture(t);
  for (const email of ['someone@mailinator.com', 'someone@eu.guerrillamail.com']) {
    const refused = await startSignup(app, email);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'disposable-email');
    assert.equal(app.mails.length, 0, 'no code goes to a refused address');
  }
  assert.equal((await startSignup(app, 'someone@mailinator.com.example.org')).status, 202);
  await signUp(app, 'Real.Person@Proton.me');
});

test('one network opens at most five accounts a day; the next day it can again', async (t) => {
  const app = await fixture(t);
  for (let index = 0; index < 5; index++) await signUp(app, `person${index}@example.com`);
  const refused = await startSignup(app, 'person5@example.com');
  assert.equal(refused.status, 429);
  assert.equal(refused.body.code, 'signup-limit');
  // Starting without finishing counts nothing; only accounts made count.
  const stored = new DatabaseSync(join(app.dataDir, 'cloud.db'), { readOnly: true });
  const rows = stored.prepare('SELECT addressHash FROM signup_addresses').all();
  stored.close();
  assert.equal(rows.length, 5);
  assert.ok(!rows.some((row) => row.addressHash.includes('127.0.0.1')), 'only a hash of the address is kept');
  app.advance(24 * 60 * 60 * 1000 + 1);
  await signUp(app, 'person5@example.com');
});

test('the network hash and an unconfirmed sign-up are removed on time, also when nobody signs up', async (t) => {
  const app = await fixture(t, { sweepEvery: 20 });
  await signUp(app, 'person@example.com');
  assert.equal((await startSignup(app, 'waiting@example.com')).status, 202);
  const count = (table) => {
    const stored = new DatabaseSync(join(app.dataDir, 'cloud.db'), { readOnly: true });
    try { return stored.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count; } finally { stored.close(); }
  };
  assert.equal(count('signup_addresses'), 1);
  assert.equal(count('signups'), 1);
  app.advance(24 * 60 * 60 * 1000 + 1);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(count('signup_addresses'), 0);
  assert.equal(count('signups'), 0);
});

test('with Turnstile on, an email account needs a passed person check, and the site key is public', async (t) => {
  const checks = [];
  const fetcher = async (url, init) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const sent = JSON.parse(init.body);
    checks.push(sent);
    return new Response(JSON.stringify({ success: sent.response === 'passed-token' }));
  };
  const app = await fixture(t, { turnstile: { siteKey: 'site-key', secret: 'secret-key' }, fetcher });
  assert.equal((await app.api('/auth/providers')).body.turnstileSiteKey, 'site-key');
  const missing = await startSignup(app, 'person@example.com');
  assert.equal(missing.status, 400);
  const failed = await startSignup(app, 'person@example.com', { human: 'failed-token' });
  assert.equal(failed.status, 400);
  assert.equal(failed.body.code, 'human-check');
  assert.equal(app.mails.length, 0);
  const passed = await startSignup(app, 'person@example.com', { human: 'passed-token' });
  assert.equal(passed.status, 202);
  assert.deepEqual(checks.map((check) => [check.secret, check.response]), [['secret-key', 'failed-token'], ['secret-key', 'passed-token']]);
  // Without Turnstile there is no check and no key to show.
  const plain = await fixture(t);
  assert.equal((await plain.api('/auth/providers')).body.turnstileSiteKey, null);
});

test('the Google Play review address alone uses its fixed code, and nothing is emailed to it', async (t) => {
  const review = { email: 'play-review@example.com', code: '482913' };
  const app = await fixture(t, { reviewLogin: review });
  const started = await app.api('/accounts', { email: review.email, ...await credentials(PASSWORD, generateVaultKey()), recoveryTokenHash: await hashToken(randomToken()), deviceName: 'Phone', deviceTokenHash: await hashToken(randomToken()) });
  assert.equal(started.status, 202);
  assert.equal((await app.api('/accounts/verify', { signupId: started.body.signupId, code: review.code })).status, 201);

  const { kdf } = (await app.api('/auth/prelogin', { email: review.email })).body;
  const { authKey } = derive(PASSWORD, kdf);
  const login = async (email = review.email, key = authKey) => app.api('/auth/login', { email, authKey: key, deviceName: 'Review', deviceTokenHash: await hashToken(randomToken()) });
  const first = await login();
  assert.equal(first.status, 202);
  assert.equal((await app.api('/auth/login/verify', { challengeId: first.body.challengeId, code: '000000' })).status, 401);
  assert.equal((await app.api('/auth/login/verify', { challengeId: first.body.challengeId, code: review.code })).status, 201);
  // The code is reusable for a new sign-in, but the password stays required.
  assert.equal((await login(review.email, derive('wrong password here', kdf).authKey)).status, 401);
  const again = await login();
  assert.equal((await app.api('/auth/login/verify', { challengeId: again.body.challengeId, code: review.code })).status, 201);
  assert.equal(app.mails.filter((mail) => mail.to === review.email).length, 0);

  // Everyone else still gets a random code by email, and the review code does not work for them.
  await signUp(app, 'other@example.com');
  const other = (await app.api('/auth/prelogin', { email: 'other@example.com' })).body;
  const theirs = await login('other@example.com', derive(PASSWORD, other.kdf).authKey);
  const sent = app.lastCode('other@example.com', 'login');
  assert.ok(sent);
  if (sent !== review.code) assert.equal((await app.api('/auth/login/verify', { challengeId: theirs.body.challengeId, code: review.code })).status, 401);
  assert.equal((await app.api('/auth/login/verify', { challengeId: theirs.body.challengeId, code: sent })).status, 201);
});

test('the review login needs both a valid address and a six-digit code', async (t) => {
  for (const reviewLogin of [{ email: 'play-review@example.com' }, { code: '482913' }, { email: 'play-review@example.com', code: '123' }, { email: 'Not An Address', code: '482913' }]) {
    await assert.rejects(fixture(t, { reviewLogin }), /review/i);
  }
});
