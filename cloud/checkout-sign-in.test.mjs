import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCloudServer } from './server.mjs';
import { setPlusUntil } from './set-plus.mjs';
import { approveDevice, checkApproval, completeApproval, confirmLogin, confirmSignup, listApprovals, logIn as startLogIn, providerApproval, providerRecover, providerTicket, signUp as startSignUp, startProviderSignIn } from './shared/account.mjs';
import { CloudClient } from './shared/client.mjs';
import { encryptEnvelope, generateVaultKey, hashToken, randomToken } from './shared/crypto.mjs';

// Buying Plus from the wall of a full account, without a device place (Hand-off/ontwerp-free-een-apparaat.md, deel 5).
const DAY = 24 * 60 * 60 * 1000, MINUTE = 60 * 1000;
const FROM = Date.parse('2027-01-18T00:00:00Z');
const STRIPE = { secretKey: 'sk_test_x', webhookSecret: 'whsec_test_secret', monthPrice: 'price_month', yearPrice: 'price_year', founderYearPrice: 'price_founder', founderLimit: 1 };
const FAMILY = { familyMonthPrice: 'price_family_month', familyYearPrice: 'price_family_year' };
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const MONTH = { interval: 'month' };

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

async function fixture(t, { stripe = { ...STRIPE, ...FAMILY }, ...options } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jotdrop-checkout-sign-in-test-'));
  const mails = [], sessions = [], subscriptions = new Map();
  let now = FROM + DAY, stripeDown = false;
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  // Stripe and Google as the server sees them; the code Google hands the browser is the email address here.
  const fetcher = async (url, init = {}) => {
    if (url.startsWith('https://api.stripe.com/')) {
      if (stripeDown) throw new TypeError('fetch failed');
      const subscription = /\/v1\/subscriptions\/(sub_\w+)$/.exec(url);
      if (subscription) return json(subscriptions.get(subscription[1]), subscriptions.has(subscription[1]) ? 200 : 404);
      assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
      sessions.push(new URLSearchParams(init.body));
      return json({ url: `https://checkout.stripe.com/c/pay/cs_${sessions.length}` });
    }
    if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: new URLSearchParams(init.body).get('code') });
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') { const email = init.headers.Authorization.slice(7); return json({ sub: `g-${email}`, email, email_verified: true }); }
    throw new Error(`Unexpected request ${url}`);
  };
  const app = await createCloudServer({ dataDir, mailer: async (mail) => { mails.push(mail); }, serverKey: randomToken(), clock: () => now, signupsPerAddress: 1000, signupTrial: 0, oneDeviceFrom: FROM, fetcher,
    stripe: stripe ?? undefined, oauth: { google: { clientId: 'google-id', clientSecret: 'google-secret' } }, ...options });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const api = async (path, body, headers = {}) => {
    const response = await fetch(`${url}/api/v1${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const dbPath = join(dataDir, 'cloud.db');
  const sql = (statement, ...args) => {
    const db = new DatabaseSync(dbPath, { timeout: 5000 });
    try { return db.prepare(statement).all(...args); } finally { db.close(); }
  };
  const stripeHas = async (id, owner, { status = 'active', periodEnd }) => {
    subscriptions.set(id, { id, status, ended_at: null, metadata: { vaultId: owner.vaultId }, items: { data: [{ current_period_end: periodEnd }] } });
    const at = Math.floor(now / 1000), payload = JSON.stringify({ id: `evt_${randomUUID()}`, type: 'customer.subscription.updated', created: at, data: { object: { id } } });
    assert.equal((await api('/stripe/webhook', payload, { 'Stripe-Signature': `t=${at},v1=${createHmac('sha256', STRIPE.webhookSecret).update(`${at}.${payload}`).digest('hex')}` })).status, 200);
  };
  const google = async (email) => {
    const { verifier, href } = await startProviderSignIn({ url, provider: 'google', client: 'web' });
    const authorize = new URL((await fetch(href, { redirect: 'manual' })).headers.get('location')), callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.search = new URLSearchParams({ state: authorize.searchParams.get('state'), code: email }).toString();
    const back = (await fetch(callback, { redirect: 'manual' })).headers.get('location');
    return providerTicket({ url, verifier, ticket: new URLSearchParams(new URL(back).hash.slice(1)).get('oauth') });
  };
  const lastCode = (to, kind) => mails.filter((mail) => mail.to === to && mail.kind === kind).at(-1).code;
  return { url, api, sql, dbPath, mails, sessions, stripeHas, google, lastCode, now: () => now, advance: (ms) => { now += ms; }, stripeDown: (down) => { stripeDown = down; } };
}

async function signUp(cloud, name) {
  const email = `${name}@example.test`, vaultKey = generateVaultKey(), token = randomToken(), authKey = randomToken(), recoveryToken = randomToken();
  const started = await cloud.api('/accounts', { email, authKey, kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey }, 'jotdrop:wrap:v1')), recoveryTokenHash: await hashToken(recoveryToken), deviceName: 'Phone', deviceTokenHash: await hashToken(token) });
  const verified = await cloud.api('/accounts/verify', { signupId: started.body.signupId, code: cloud.lastCode(email, 'verify') });
  assert.equal(verified.status, 201);
  return { email, authKey, recoveryToken, vaultId: verified.body.vaultId, client: new CloudClient({ url: cloud.url, ...verified.body, token, vaultKey }) };
}

/** Signing in on another device up to the code; `verify` sends it, with whatever goes along. */
async function logIn(cloud, owner) {
  const started = await cloud.api('/auth/login', { email: owner.email, authKey: owner.authKey, deviceName: 'Web browser', deviceTokenHash: await hashToken(randomToken()) });
  assert.equal(started.status, 202);
  const sent = started.body.secondFactor === 'email' ? cloud.lastCode(owner.email, 'login') : undefined;
  return (extra = {}, code = sent) => cloud.api('/auth/login/verify', { challengeId: started.body.challengeId, code, ...extra });
}

const activeNames = (cloud, owner) => cloud.sql('SELECT name FROM devices WHERE vaultId=? AND revoked=0 ORDER BY name', owner.vaultId).map((device) => device.name);
const wrongCode = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

test('the wall of a full account can sell Plus: a payment page, no device, and the code still works', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), verify = await logIn(cloud, ann);
  const refused = await verify();
  assert.equal(refused.status, 403);
  assert.deepEqual([refused.body.code, refused.body.checkout, refused.body.founderPrice, refused.body.familyCheckout], ['device-limit', true, true, true]);
  // The amounts come along, for the apps that are installed: they never carry a price of their own.
  assert.deepEqual(refused.body.prices, { month: 1.99, year: 29 });

  const paying = await verify({ checkout: MONTH });
  assert.deepEqual([paying.status, paying.body], [200, { url: 'https://checkout.stripe.com/c/pay/cs_1' }]);
  const [form] = cloud.sessions;
  assert.deepEqual([form.get('line_items[0][price]'), form.get('client_reference_id'), form.get('subscription_data[metadata][vaultId]'), form.get('customer_email')], ['price_month', ann.vaultId, ann.vaultId, ann.email]);
  assert.equal(form.get('subscription_data[metadata][accountId]'), cloud.sql('SELECT id FROM accounts')[0].id);
  assert.deepEqual([form.get('success_url'), form.get('cancel_url')], [`${cloud.url}/?plus=welcome`, `${cloud.url}/`]);
  assert.deepEqual(activeNames(cloud, ann), ['Phone']);
  assert.equal(cloud.sql('SELECT COUNT(*) AS count FROM devices')[0].count, 1);

  // The subscription says that it was bought here; that label is the only difference from the button in the menu.
  assert.equal(form.get('subscription_data[metadata][source]'), 'wall');
  assert.equal((await ann.client.call('/account/checkout', 'POST', MONTH)).url, 'https://checkout.stripe.com/c/pay/cs_2');
  const [menu] = cloud.sessions.splice(1);
  assert.deepEqual([...menu], [...form].filter(([name]) => name !== 'subscription_data[metadata][source]'));

  // Every plan the buttons can name, with the same prices as the menu.
  await verify({ checkout: { interval: 'year', currency: 'usd' } });
  await verify({ checkout: { interval: 'month', currency: 'usd' } });
  await verify({ checkout: { interval: 'year', plan: 'family' } });
  assert.deepEqual(cloud.sessions.slice(1).map((entry) => [entry.get('line_items[0][price]'), entry.get('currency')]), [['price_founder', null], ['price_month', 'usd'], ['price_family_year', null]]);

  // Back from Stripe without paying: "Use JotDrop Cloud here instead" takes the same code.
  const moved = await verify({ replaceDeviceId: refused.body.devices[0].id });
  assert.equal(moved.status, 201);
  assert.deepEqual(activeNames(cloud, ann), ['Web browser']);
  // Now the code is used up, for paying too.
  assert.equal((await verify({ checkout: MONTH })).status, 401);
  assert.equal(cloud.sessions.length, 4);
});

test('after paying, both devices are signed in', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), verify = await logIn(cloud, ann);
  assert.equal((await verify({ checkout: MONTH })).status, 200);
  await cloud.stripeHas('sub_1', ann, { periodEnd: Math.floor(cloud.now() / 1000) + 30 * 24 * 60 * 60 });
  assert.equal((await (await logIn(cloud, ann))()).status, 201);
  assert.deepEqual(activeNames(cloud, ann), ['Phone', 'Web browser']);
});

test('a wrong code with a purchase counts and locks exactly like a wrong code without one', async (t) => {
  const answers = [];
  for (const extra of [{}, { checkout: MONTH }]) {
    const cloud = await fixture(t), ann = await signUp(cloud, 'ann'), seen = [];
    const verify = await logIn(cloud, ann), right = cloud.lastCode(ann.email, 'login');
    for (let attempt = 0; attempt < 5; attempt++) seen.push(await verify(extra, wrongCode(right)));
    // Five wrong ones spend this code, also for the right one.
    seen.push(await verify(extra, right));
    cloud.advance(2 * MINUTE);
    const second = await logIn(cloud, ann), next = cloud.lastCode(ann.email, 'login');
    for (let attempt = 0; attempt < 5; attempt++) seen.push(await second(extra, wrongCode(next)));
    cloud.advance(2 * MINUTE);
    // Ten in a row lock the account, whatever code comes next.
    seen.push(await (await logIn(cloud, ann))(extra));
    assert.equal(cloud.sessions.length, 0);
    assert.deepEqual(activeNames(cloud, ann), ['Phone']);
    answers.push(seen);
  }
  assert.deepEqual(answers[1], answers[0]);
  assert.ok(answers[0].every((answer) => answer.status === 401 && answer.body.error === 'Invalid or expired code'));
});

test('with room again or Plus already on, the same click signs in and nothing is sold', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), withPlus = await logIn(cloud, ann);
  assert.equal((await withPlus()).status, 403);
  setPlusUntil(cloud.dbPath, ann.vaultId, cloud.now() + DAY);
  const signedIn = await withPlus({ checkout: MONTH });
  assert.equal(signedIn.status, 201);
  assert.ok(signedIn.body.deviceId && signedIn.body.wrappedVaultKey);

  const bob = await signUp(cloud, 'bob'), withRoom = await logIn(cloud, bob);
  assert.equal((await withRoom()).status, 403);
  await bob.client.call(`/devices/${bob.client.credentials.deviceId}`, 'DELETE');
  assert.equal((await withRoom({ checkout: MONTH })).status, 201);
  assert.equal(cloud.sessions.length, 0);
});

test('a payment page that cannot open leaves the code as it was, and a click to pay never signs a device out', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), verify = await logIn(cloud, ann), [phone] = (await verify()).body.devices;
  cloud.stripeDown(true);
  const failed = await verify({ checkout: MONTH });
  assert.deepEqual([failed.status, failed.body.error], [502, 'Could not start the payment. Try again later.']);
  cloud.stripeDown(false);
  assert.equal((await verify({ checkout: MONTH, replaceDeviceId: phone.id })).status, 400);
  for (const checkout of [null, 'month', {}, { interval: 'week' }, { interval: 'month', plan: 'gift' }, { interval: 'month', currency: 'gbp' }]) assert.equal((await verify({ checkout })).status, 400, JSON.stringify(checkout));
  assert.deepEqual(activeNames(cloud, ann), ['Phone']);
  assert.equal(cloud.sessions.length, 0);
  assert.equal((await verify({ checkout: MONTH })).status, 200);

  // A subscription whose last payment failed is no reason to sell a second one.
  const seconds = Math.floor(cloud.now() / 1000);
  await cloud.stripeHas('sub_1', ann, { status: 'past_due', periodEnd: seconds + 30 * 24 * 60 * 60 });
  const running = await verify({ checkout: MONTH });
  assert.deepEqual([running.status, running.body.error], [409, 'This cloud already has a JotDrop Plus subscription. Manage it at link.com.']);
  assert.equal(cloud.sessions.length, 1);
});

test('with a subscription whose payment failed the refusal says so instead of selling a second one', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), verify = await logIn(cloud, ann), periodEnd = Math.floor((cloud.now() - DAY) / 1000);
  await cloud.stripeHas('sub_1', ann, { status: 'past_due', periodEnd });
  const refused = await verify();
  assert.deepEqual([refused.status, refused.body.code, refused.body.subscribed], [403, 'device-limit', true]);
  assert.deepEqual(['checkout', 'founderPrice', 'familyCheckout'].filter((key) => key in refused.body), []);
  assert.equal((await verify({ checkout: MONTH })).status, 409);
  assert.equal(cloud.sessions.length, 0);
  // Once that subscription has ended, Plus is for sale again.
  await cloud.stripeHas('sub_1', ann, { status: 'canceled', periodEnd });
  const ended = await verify();
  assert.deepEqual([ended.body.checkout, ended.body.subscribed], [true, undefined]);
});

test('an authenticator code pays and then still signs in, once', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann');
  const { secret } = await ann.client.call('/account/totp', 'POST', {});
  await ann.client.call('/account/totp/enable', 'POST', { code: totp(secret, cloud.now()), currentAuthKey: ann.authKey });
  cloud.advance(2 * MINUTE);
  const verify = await logIn(cloud, ann), code = totp(secret, cloud.now());
  const refused = await verify({}, code);
  assert.equal(refused.body.code, 'device-limit');
  assert.equal((await verify({ checkout: MONTH }, code)).status, 200);
  // Read the wall for too long and the code is over; a new one goes on in the same attempt.
  cloud.advance(2 * MINUTE);
  assert.equal((await verify({ checkout: MONTH }, code)).status, 401);
  const fresh = totp(secret, cloud.now());
  assert.equal((await verify({ checkout: MONTH }, fresh)).status, 200);
  assert.equal((await verify({ replaceDeviceId: refused.body.devices[0].id }, fresh)).status, 201);
  assert.equal((await (await logIn(cloud, ann))({ checkout: MONTH }, fresh)).status, 401);
});

test('with Google the recovery code or the approval opens the payment page, and both still sign in after it', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann');
  const device = async () => ({ deviceName: 'Web browser', deviceTokenHash: await hashToken(randomToken()) });

  const { ticket, verifier } = await cloud.google(ann.email);
  const recover = async (extra = {}, recoveryToken = ann.recoveryToken) => cloud.api('/auth/oauth/recover', { ticket, verifier, recoveryToken, ...await device(), ...extra });
  // Google alone is no proof here: without the recovery code nothing opens.
  assert.equal((await recover({ checkout: MONTH }, randomToken())).status, 401);
  assert.equal(cloud.sessions.length, 0);
  const refused = await recover();
  assert.deepEqual([refused.status, refused.body.code, refused.body.checkout], [403, 'device-limit', true]);
  assert.deepEqual((await recover({ checkout: MONTH })).body, { url: 'https://checkout.stripe.com/c/pay/cs_1' });
  assert.equal(cloud.sql('SELECT COUNT(*) AS count FROM identities')[0].count, 0);

  const pending = await providerApproval(await cloud.google(ann.email));
  const complete = async (extra = {}) => cloud.api(`/auth/reset/approval/${pending.approvalId}/complete`, { claimToken: pending.claimToken, ...await device(), ...extra });
  // Not approved yet is not proved yet.
  assert.equal((await complete({ checkout: MONTH })).status, 409);
  await approveDevice(ann.client, (await listApprovals(ann.client))[0]);
  assert.ok((await checkApproval(pending)).vaultKey);
  const full = await complete();
  assert.deepEqual([full.status, full.body.code, full.body.checkout], [403, 'device-limit', true]);
  assert.equal((await complete({ checkout: MONTH })).status, 200);
  assert.equal(cloud.sessions.length, 2);
  assert.deepEqual(activeNames(cloud, ann), ['Phone']);
  assert.equal((await complete({ replaceDeviceId: full.body.devices[0].id })).status, 201);
  assert.deepEqual(activeNames(cloud, ann), ['Web browser']);
});

test('the shared client: the refusal says what is sold, a purchase gives the payment page, and with Plus on it gives a client', async (t) => {
  const cloud = await fixture(t), email = 'ann@example.test', password = 'correct horse battery staple', deviceName = 'Web browser';
  const { client: phone, recoveryCode } = await confirmSignup(await startSignUp({ url: cloud.url, email, password, deviceName: 'Phone' }), cloud.lastCode(email, 'verify'));
  const page = /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_\d$/, checkout = { interval: 'year', plan: 'plus', currency: 'eur' };
  const full = (error) => error.code === 'device-limit' && error.deviceLimit === 1 && error.devices.length === 1 && error.checkout === true && error.founderPrice === true && error.familyCheckout === true && error.prices.year === 29;

  const pending = await startLogIn({ url: cloud.url, email, password, deviceName }), code = cloud.lastCode(email, 'login');
  await assert.rejects(confirmLogin(pending, code), full);
  const paying = await confirmLogin(pending, code, { checkout });
  assert.deepEqual(Object.keys(paying), ['checkoutUrl']);
  assert.match(paying.checkoutUrl, page);

  const signIn = await cloud.google(email);
  await assert.rejects(providerRecover(signIn, { recoveryCode, deviceName }), full);
  assert.match((await providerRecover(signIn, { recoveryCode, deviceName, checkout })).checkoutUrl, page);

  const asked = await providerApproval(await cloud.google(email));
  await approveDevice(phone, (await listApprovals(phone))[0]);
  const approved = await checkApproval(asked);
  await assert.rejects(completeApproval(approved, { deviceName }), full);
  assert.match((await completeApproval(approved, { deviceName, checkout })).checkoutUrl, page);
  // A new password never goes along with a purchase.
  await assert.rejects(completeApproval(approved, { deviceName, checkout, newPassword: password }), (error) => error.status === 400);

  setPlusUntil(cloud.dbPath, phone.credentials.vaultId, cloud.now() + DAY);
  for (const client of [await confirmLogin(pending, code, { checkout }), await providerRecover(signIn, { recoveryCode, deviceName, checkout }), await completeApproval(approved, { deviceName, checkout })]) assert.equal((await client.status()).plan.name, 'plus');
  assert.equal(cloud.sessions.length, 3);
});

test('nothing is sold where the sign-in could not go on after paying: with a new password, or with only a recovery code', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann');
  const reset = async () => { const { resetId } = (await cloud.api('/auth/reset/start', { email: ann.email })).body; await new Promise((done) => setTimeout(done, 20)); return { resetId, code: cloud.lastCode(ann.email, 'reset') }; };
  const next = async () => ({ authKey: randomToken(), kdf: { salt: b64(randomBytes(16)), memory: 65536, passes: 3, parallelism: 1 }, wrappedVaultKey: JSON.stringify(await encryptEnvelope(randomToken(), { vaultKey: ann.client.credentials.vaultKey }, 'jotdrop:wrap:v1')), deviceName: 'Web browser', deviceTokenHash: await hashToken(randomToken()) });

  const refusals = [await cloud.api('/recover', { vaultId: ann.vaultId, recoveryToken: ann.recoveryToken, deviceName: 'Web browser', deviceTokenHash: await hashToken(randomToken()) }),
    await cloud.api('/auth/reset/recover', { ...await reset(), recoveryToken: ann.recoveryToken, ...await next() })];
  const claimToken = randomToken(), asked = await cloud.api('/auth/reset/approval', { ...await reset(), claimTokenHash: await hashToken(claimToken), publicKey: 'BA' });
  cloud.sql("UPDATE device_approvals SET envelope='{}'");
  const complete = async (extra) => cloud.api(`/auth/reset/approval/${asked.body.approvalId}/complete`, { claimToken, ...await next(), ...extra });
  refusals.push(await complete({}));
  for (const refused of refusals) assert.deepEqual([refused.status, refused.body.code, refused.body.checkout], [403, 'device-limit', undefined]);
  assert.equal((await complete({ checkout: MONTH })).status, 400);
  assert.equal(cloud.sessions.length, 0);
});

test('the amounts on the wall are those of the web app, and the founder price ends with its places', async (t) => {
  const web = await readFile(new URL('./web/app.js', import.meta.url), 'utf8');
  const amount = (key) => Number(new RegExp(`'${key}': \\{ title: 'JotDrop Plus', price: \\(\\) => \`\\$\\{money\\(([\\d.]+)\\)\\}`).exec(web)[1]);
  const founder = Number(/FOUNDER_PRICES = \{ 'plus-year': '€(\d+) per year/.exec(web)[1]);
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), bob = await signUp(cloud, 'bob'), refused = async (owner) => (await (await logIn(cloud, owner))()).body;
  assert.deepEqual((await refused(ann)).prices, { month: amount('plus-month'), year: founder });
  // The only founder place goes to Bob; the next one sees the normal price.
  await cloud.stripeHas('sub_bob', bob, { periodEnd: Math.floor((cloud.now() + 30 * DAY) / 1000) });
  const next = await refused(ann);
  assert.deepEqual([next.founderPrice, next.prices], [false, { month: amount('plus-month'), year: amount('plus-year') }]);
});

test('a server without payments offers none, and the family plan only where it is sold', async (t) => {
  const none = await fixture(t, { stripe: null });
  const ann = await signUp(none, 'ann'), verify = await logIn(none, ann), refused = await verify();
  assert.deepEqual(Object.keys(refused.body).sort(), ['code', 'deviceLimit', 'devices', 'error']);
  assert.equal((await verify({ checkout: MONTH })).status, 503);

  const plus = await fixture(t, { stripe: STRIPE });
  const bob = await signUp(plus, 'bob'), sell = await logIn(plus, bob);
  assert.equal((await sell()).body.familyCheckout, false);
  assert.equal((await sell({ checkout: { interval: 'month', plan: 'family' } })).status, 503);
  assert.equal(plus.sessions.length, 0);
});

test('the dashboard counts the refusal, not the click to pay after it', async (t) => {
  const cloud = await fixture(t);
  const ann = await signUp(cloud, 'ann'), verify = await logIn(cloud, ann);
  await verify();
  await verify({ checkout: MONTH });
  await verify({ checkout: MONTH });
  assert.deepEqual(cloud.sql("SELECT times,accounts FROM limit_hits WHERE kind='devices'").map((row) => ({ ...row })), [{ times: 1, accounts: 1 }]);
});
