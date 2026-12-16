// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md): Android must apply every case of
// cloud/shared/label-vectors.json as cloud/shared/labels.mjs does, open what JavaScript seals, refuse what it refuses,
// and seal what JavaScript opens. The JVM check (android/checks/LabelsCheck.kt) also plays the label round against a
// server of its own. Synthetic data only; no APK or device access.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { base64ToBytes, bytesToBase64, encryptEnvelope, generateVaultKey } from '../cloud/shared/crypto.mjs';
import { openLabels, sealLabels } from '../cloud/shared/labels.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(path.join(tmpdir(), 'jotdrop-android-labels-'));
// The TSV between this script and the JVM check carries text as plain base64 (java.util.Base64).
const text = (value) => Buffer.from(value, 'utf8').toString('base64');
const untext = (value) => Buffer.from(value, 'base64').toString('utf8');
try {
  const key = generateVaultKey(), vaultId = '00000000-0000-4000-8000-0000000000aa', other = '00000000-0000-4000-8000-0000000000bb';
  const list = { v: 1, revision: 3, labels: ['Garden', 'İzmir', 'Paper drawer/Work'], removed: { trips: '2026-12-01T09:00:00.000Z' } };
  const later = { v: 2, revision: 5, labels: ['Garden', 'Books'], order: ['books', 'garden'] };
  const sealed = (value, id = vaultId, sealKey = key) => sealLabels(sealKey, id, value);
  const tampered = async () => {
    const envelope = JSON.parse(await sealed(list));
    const bytes = base64ToBytes(envelope.ciphertext);
    bytes[0] ^= 1;
    return JSON.stringify({ ...envelope, ciphertext: bytesToBase64(bytes) });
  };
  // [why, workspace, revision the server names, sealed, what Android must open (null: refused)]
  const cases = [
    ['a list as JavaScript seals it', vaultId, 3, await sealed(list), list],
    ['fields this version does not know stay', vaultId, 4, await sealed({ ...list, revision: 4, colors: { garden: 'green', n: 2.5, on: true, none: null, deep: [1, { x: 'y' }] } }), { ...list, revision: 4, colors: { garden: 'green', n: 2.5, on: true, none: null, deep: [1, { x: 'y' }] } }],
    ['an empty list', vaultId, 1, await sealed({ v: 1, revision: 1, labels: [], removed: {} }), { v: 1, revision: 1, labels: [], removed: {} }],
    ['a later version is only shown', vaultId, 5, await sealed(later), later],
    ['a later version with a label that is not text', vaultId, 5, await sealed({ ...later, labels: ['Garden', 7] }), null],
    ['another workspace', other, 3, await sealed(list), null],
    ['made for another workspace', vaultId, 3, await sealed(list, other), null],
    ['another key', vaultId, 3, await sealed(list, vaultId, generateVaultKey()), null],
    ['another number than the server names', vaultId, 4, await sealed(list), null],
    ['a lower number than the server names', vaultId, 2, await sealed(list), null],
    ['changed on the way', vaultId, 3, await tampered(), null],
    ['another purpose', vaultId, 3, JSON.stringify(await encryptEnvelope(key, list, `jotdrop:ai-key:v1:${vaultId}`)), null],
    ['a workspace written in capitals', vaultId.toUpperCase(), 3, await sealed(list), null],
    ['an envelope of another version', vaultId, 3, JSON.stringify({ ...JSON.parse(await sealed(list)), v: 2 }), null],
    ['not JSON', vaultId, 3, 'not json', null],
    ['too big for the server', vaultId, 3, JSON.stringify({ ...JSON.parse(await sealed(list)), pad: 'x'.repeat(256 * 1024) }), null],
    ['two labels with one key', vaultId, 3, await sealed({ ...list, labels: ['Garden', 'garden '] }), null],
    ['a name with spaces around it', vaultId, 3, await sealed({ ...list, labels: [' Garden'] }), null],
    ['the Paper drawer itself', vaultId, 3, await sealed({ ...list, labels: ['Paper drawer'] }), null],
    ['a key in labels and in removed', vaultId, 3, await sealed({ ...list, removed: { garden: '2026-12-01T09:00:00.000Z' } }), null],
    ['a removed time that is not text', vaultId, 3, await sealed({ ...list, removed: { trips: 5 } }), null],
    ['removed as a list', vaultId, 3, await sealed({ ...list, removed: [] }), null],
    ['no removed', vaultId, 3, await sealed({ v: 1, revision: 3, labels: [] }), null],
    ['a revision that is not whole', vaultId, 3, await sealed({ ...list, revision: 3.5 }), null],
    ['version 0', vaultId, 3, await sealed({ ...list, v: 0 }), null],
    ['501 removed', vaultId, 3, await sealed({ ...list, removed: Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`old ${index}`, '2026-12-01T09:00:00.000Z'])) }), null],
  ];
  for (const [why, workspace, revision, blob, expected] of cases) {
    assert.deepEqual(await openLabels(key, workspace, blob, revision), expected, `JavaScript itself: ${why}`);
  }
  const input = path.join(temporary, 'input.tsv'), output = path.join(temporary, 'output.tsv');
  writeFileSync(input, cases.map(([why, workspace, revision, blob, expected]) =>
    [text(why), key, workspace, String(revision), text(blob), expected === null ? '-' : text(JSON.stringify(expected))].join('\t')).join('\n'));
  const windows = process.platform === 'win32';
  execFileSync(windows ? process.env.ComSpec || 'cmd.exe' : './gradlew', windows ? ['/d', '/c', 'gradlew.bat checkLabels --no-daemon --console=plain'] : ['checkLabels', '--no-daemon', '--console=plain'], {
    cwd: path.join(root, 'android'), stdio: 'inherit',
    env: { ...process.env, JOTDROP_LABELS_VECTORS: path.join(root, 'cloud/shared/label-vectors.json'), JOTDROP_LABELS_INPUT: input, JOTDROP_LABELS_OUTPUT: output },
  });
  // What Android sealed: JavaScript opens each to exactly the list Android meant.
  const sealedByAndroid = readFileSync(output, 'utf8').split('\n').filter(Boolean);
  assert.ok(sealedByAndroid.length >= 3, 'Android sealed its lists');
  for (const line of sealedByAndroid) {
    const [why, vaultKey, workspace, revision, blob, expected] = line.split('\t');
    assert.deepEqual(await openLabels(vaultKey, workspace, untext(blob), Number(revision)), JSON.parse(untext(expected)), `Android sealed: ${untext(why)}`);
    assert.equal(await openLabels(vaultKey, other, untext(blob), Number(revision)), null, `Android sealed for one workspace only: ${untext(why)}`);
  }
  console.log(`Labels: Android applies the ${JSON.parse(readFileSync(path.join(root, 'cloud/shared/label-vectors.json'), 'utf8')).cases.length} cases as JavaScript does, opens and refuses ${cases.length} sealed lists the same, and JavaScript opens the ${sealedByAndroid.length} lists Android sealed.`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
