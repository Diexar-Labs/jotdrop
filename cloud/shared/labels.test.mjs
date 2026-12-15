import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { encryptEnvelope, generateVaultKey } from './crypto.mjs';
import { applyChanges, emptyLabels, fromNotes, labelKey, openLabels, pushLabels, sealLabels, validLabel, visibleLabels } from './labels.mjs';

// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md, deel 5.9). The vectors are the truth for every app,
// Android included, like merge-vectors.json. Test names here never use real labels of real people.
const vectors = JSON.parse(readFileSync(new URL('./label-vectors.json', import.meta.url), 'utf8'));
const withoutNumbers = ({ v: _v, revision: _revision, ...rest }) => rest;
const asList = (value) => ({ v: 1, revision: 1, ...value });

test('the key of a name: without the spaces around it, in small letters, the same on every platform', () => {
  for (const { name, key } of vectors.keys) assert.equal(labelKey(name), key, JSON.stringify(name));
});

test('a name is valid when it is not empty, has no control characters and at most 200 characters', () => {
  for (const { name, valid } of vectors.valid) assert.equal(validLabel(name), valid, JSON.stringify(name).slice(0, 40));
});

for (const entry of vectors.cases) {
  test(`vector: ${entry.name}`, () => {
    const list = asList(entry.list), before = structuredClone(list), queue = structuredClone(entry.queue);
    const result = applyChanges(list, [...entry.queue, ...fromNotes(list, entry.queue, entry.notes)], vectors.now);
    assert.deepEqual(withoutNumbers(result), entry.expect);
    // Pure: the list and the queue it was given stay as they were.
    assert.deepEqual(list, before);
    assert.deepEqual(entry.queue, queue);
    // A key is never in the list and in removed at the same time.
    for (const name of result.labels) assert.ok(!Object.hasOwn(result.removed, labelKey(name)), name);
    assert.equal(new Set(result.labels.map(labelKey)).size, result.labels.length);
    if (entry.visible) assert.deepEqual(visibleLabels(list, entry.queue, entry.notes), entry.visible);
  });
}

test('the vectors cover every rule of 5.9 and every row of 5.6', () => {
  const names = vectors.cases.map((entry) => entry.name);
  for (const start of ['add, hard', 'add, soft', 'add: the Paper drawer', 'add: a list of 2000', 'remove:', 'rename to another', 'rename to a label that exists', 'rename within the same key', 'removed keeps the 500', 'fields this version does not know', 'R6:']) {
    assert.ok(names.some((name) => name.startsWith(start)), start);
  }
  assert.equal(names.filter((name) => name.startsWith('5.6:')).length, 11);
});

test('the queue is applied as given: an apply with no changes is the same list', () => {
  const list = asList({ labels: ['Books'], removed: { trips: '2026-12-01T09:00:00.000Z' }, colors: { books: 'blue' } });
  assert.deepEqual(applyChanges(list, [], vectors.now), list);
  assert.deepEqual(emptyLabels(), { v: 1, revision: 0, labels: [], removed: {} });
});

const VAULT = randomUUID();

test('a sealed list opens with the key of its cloud and the number the server names, and nowhere else', async () => {
  const vaultKey = generateVaultKey(), list = { v: 1, revision: 3, labels: ['Books', 'Garden'], removed: { trips: '2026-12-01T09:00:00.000Z' }, order: ['garden'] };
  const sealed = await sealLabels(vaultKey, VAULT, list);
  assert.ok(!sealed.includes('Books') && !sealed.includes('trips'));
  assert.deepEqual(await openLabels(vaultKey, VAULT, sealed, 3), list);
  // Another number than the server names: an old list passed off as new, or a new one under an old number.
  assert.equal(await openLabels(vaultKey, VAULT, sealed, 4), null);
  assert.equal(await openLabels(vaultKey, VAULT, sealed, 2), null);
  // Another cloud, another key, or a blob changed on the way.
  assert.equal(await openLabels(vaultKey, randomUUID(), sealed, 3), null);
  assert.equal(await openLabels(generateVaultKey(), VAULT, sealed, 3), null);
  const changed = JSON.parse(sealed);
  changed.ciphertext = `${changed.ciphertext.slice(0, -2)}${changed.ciphertext.endsWith('AA') ? 'BA' : 'AA'}`;
  assert.equal(await openLabels(vaultKey, VAULT, JSON.stringify(changed), 3), null);
  // Another purpose under the same key does not open as a label list.
  const other = JSON.stringify(await encryptEnvelope(vaultKey, list, `jotdrop:ai-key:v1:${VAULT}`));
  assert.equal(await openLabels(vaultKey, VAULT, other, 3), null);
  for (const bad of [undefined, 42, '', '{}', 'x'.repeat(300 * 1024)]) assert.equal(await openLabels(vaultKey, VAULT, bad, 3), null);
  await assert.rejects(sealLabels(vaultKey, 'not-a-cloud', list));
  await assert.rejects(sealLabels(vaultKey, VAULT.toUpperCase(), list));
});

test('a list another device could never have written does not open', async () => {
  const vaultKey = generateVaultKey(), good = { v: 1, revision: 2, labels: ['Books'], removed: {} };
  const seal = (value) => encryptEnvelope(vaultKey, value, `jotdrop:labels:v1:${VAULT}`).then(JSON.stringify);
  for (const [why, value] of [
    ['not an object', ['Books']],
    ['no labels', { ...good, labels: undefined }],
    ['a label that is no text', { ...good, labels: ['Books', 7] }],
    ['the same key twice', { ...good, labels: ['Books', ' books'] }],
    ['an invalid name', { ...good, labels: ['Bad\tname'] }],
    ['the Paper drawer itself', { ...good, labels: ['Paper drawer'] }],
    ['a key in the list and in removed', { ...good, removed: { books: '2026-12-01T09:00:00.000Z' } }],
    ['removed that is no object', { ...good, removed: ['books'] }],
    ['a removed time that is no text', { ...good, removed: { trips: 5 } }],
    ['more than 2000 labels', { ...good, labels: Array.from({ length: 2001 }, (_, index) => `L${index}`) }],
    ['more than 500 removed', { ...good, removed: Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`old-${index}`, '2026-12-01T09:00:00.000Z'])) }],
    ['no version', { ...good, v: undefined }],
    ['version 0', { ...good, v: 0 }],
    ['number 0', { ...good, revision: 0 }],
    ['a number that is no whole number', { ...good, revision: 2.5 }],
  ]) {
    assert.equal(await openLabels(vaultKey, VAULT, await seal(value), 2), null, why);
  }
  assert.deepEqual(await openLabels(vaultKey, VAULT, await seal(good), 2), good);
});

test('a list of a later version opens for showing its labels, as it is', async () => {
  const vaultKey = generateVaultKey(), later = { v: 2, revision: 5, labels: ['Books', 'Garden'], removed: 'kept another way', nested: { a: 1 } };
  const sealed = JSON.stringify(await encryptEnvelope(vaultKey, later, `jotdrop:labels:v1:${VAULT}`));
  assert.deepEqual(await openLabels(vaultKey, VAULT, sealed, 5), later);
  assert.deepEqual(visibleLabels(later, [{ id: 'a', op: 'add', name: 'Trips', hard: true }], ['Notes label']), ['Books', 'Garden', 'Trips', 'Notes label']);
  // Without labels to show it is no list.
  const empty = JSON.stringify(await encryptEnvelope(vaultKey, { v: 2, revision: 5 }, `jotdrop:labels:v1:${VAULT}`));
  assert.equal(await openLabels(vaultKey, VAULT, empty, 5), null);
});

/** A server in memory with the list at `list.revision`, as /labels answers; `calls` counts what the device asked. */
async function serverWith(list) {
  const vaultKey = generateVaultKey(), server = { revision: list.revision, sealed: await sealLabels(vaultKey, VAULT, list) }, calls = [];
  const client = {
    credentials: { vaultKey, vaultId: VAULT },
    async labels() { calls.push('GET'); return { revision: server.revision, sealed: server.sealed }; },
    async saveLabels(base, sealed) {
      calls.push('PUT');
      if (base !== server.revision) throw Object.assign(new Error('changed'), { status: 409, code: 'labels-changed', currentRevision: server.revision });
      server.revision += 1;
      server.sealed = sealed;
      return { revision: server.revision };
    },
  };
  return { client, calls, stored: () => openLabels(vaultKey, VAULT, server.sealed, server.revision) };
}

// Design part 5.5: after a 409 only the queue is applied again. The list read then is newer than the
// device's notes, so R6 waits for the next full sync.
test('after a 409 only the queue is applied again: a label deleted elsewhere does not come back from older notes', async () => {
  // Another device deleted Garden (number 2) after this one downloaded its notes, which still carry Garden.
  const removed = { garden: '2026-12-15T16:00:00.000Z' };
  const { client, calls, stored } = await serverWith({ v: 1, revision: 2, labels: ['Books'], removed });
  const copy = { v: 1, revision: 1, labels: ['Books', 'Garden'], removed: {} };
  const round = await pushLabels(client, { copy, queue: [{ id: 'q1', op: 'add', name: 'Trips', hard: true }], notes: ['Garden'], now: vectors.now });
  const expected = { v: 1, revision: 3, labels: ['Books', 'Trips'], removed };
  assert.deepEqual(round, { copy: expected, done: ['q1'], outcome: 'saved' });
  assert.deepEqual(await stored(), expected);
  assert.deepEqual(calls, ['PUT', 'GET', 'PUT']);
});

test('a label only on notes waits for the next sync when the write loses the race', async () => {
  const newer = { v: 1, revision: 2, labels: ['Books'], removed: {} };
  const { client, calls, stored } = await serverWith(newer);
  const round = await pushLabels(client, { copy: { v: 1, revision: 1, labels: [], removed: {} }, queue: [], notes: ['Trips'], now: vectors.now });
  // The newer list replaces the copy; nothing is written after the 409.
  assert.deepEqual(round, { copy: newer, done: [], outcome: 'unchanged' });
  assert.deepEqual(calls, ['PUT', 'GET']);
  assert.deepEqual(await stored(), newer);
  // The next round starts from that list, and R6 adds the label then.
  const next = await pushLabels(client, { copy: round.copy, queue: [], notes: ['Trips'], now: vectors.now });
  assert.deepEqual(next, { copy: { v: 1, revision: 3, labels: ['Books', 'Trips'], removed: {} }, done: [], outcome: 'saved' });
});
