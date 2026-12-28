// Run: node scripts/check-view-refresh.cjs. The JotDrop view redraws only for changes it can show: a tool that writes
// files elsewhere in the vault (a session log every few seconds) must not make the whole view flicker. Properties count
// once Obsidian has read them, not when the file is written: a new note's color, pin and alarm (28 Dec 2026).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const esbuild = require("esbuild");

/** The real scheduler with an index that runs behind the files: every alarm goes off once, and never at a date it no longer has. */
async function checkAlarms() {
  const built = await esbuild.build({
    entryPoints: ["src/reminderScheduler.ts"], bundle: true, platform: "node", format: "cjs", write: false,
    plugins: [{ name: "alarm-mocks", setup(build) {
      build.onResolve({ filter: /^obsidian$|^\.\/(lightbox|edit)$/ }, ({ path }) => ({ path, namespace: "alarm-test" }));
      build.onLoad({ filter: /.*/, namespace: "alarm-test" }, ({ path }) => ({ contents: path === "obsidian"
        ? `export class TFile {}; export const setIcon = () => {}; export const getLanguage = () => "en"; export const normalizePath = (p) => p;
           export class Notice { constructor(text) { if (globalThis.jdNotices.push(text) > 5) throw new Error('the alarm keeps going off'); this.messageEl = { addClass() {}, addEventListener() {} }; } }`
        : "export class LightboxModal {} export class EditNoteModal {}" }));
    } }],
  });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(loaded, loaded.exports, require);
  global.window = { setTimeout: (run, delay) => { const id = setTimeout(run, delay); id.unref(); return id; }, clearTimeout };
  global.jdNotices = [];
  const file = { path: "Mini Notes/Pills.md", basename: "Pills" };
  let onDisk = {}, read = {};
  const plugin = {
    settings: { notesFolder: "Mini Notes", archiveFolder: "Mini Notes/Archive" }, refreshViews() {},
    app: {
      metadataCache: { getFileCache: () => ({ frontmatter: read }) },
      fileManager: { processFrontMatter: async (_file, change) => { const next = { ...onDisk }; change(next); onDisk = next; } },
    },
  };
  const scheduler = new loaded.exports.ReminderScheduler(plugin);
  const settled = () => new Promise((done) => setTimeout(done, 20));
  const past = new Date(Date.now() - 3 * 86400000);
  const pad = (n) => String(n).padStart(2, "0");
  onDisk = read = { reminder: `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}T${pad(past.getHours())}:${pad(past.getMinutes())}`, reminder_repeat: "daily" };
  scheduler.scheduleFile(file);
  await settled();
  assert.equal(jdNotices.length, 1, "an overdue repeating alarm goes off once, also while Obsidian still has the old date");
  assert.ok(Date.parse(onDisk.reminder) > Date.now(), "and gets its next date");
  read = onDisk;
  scheduler.scheduleFile(file);
  assert.equal(scheduler.timers.size, 1, "the next date is planned once it has been read");
  scheduler.cancelAll();
}

(async () => {
  const result = await esbuild.build({
    stdin: { contents: 'export { affectsView } from "./src/fileKinds.ts";', resolveDir: process.cwd() },
    bundle: true, platform: "node", format: "cjs", write: false,
    plugins: [{ name: "refresh-obsidian-mock", setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "refresh-test" }));
      build.onLoad({ filter: /.*/, namespace: "refresh-test" }, () => ({ contents: "export class TFile {}; export const setIcon = () => {}; export const getLanguage = () => 'en';" }));
    } }],
  });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(loaded, loaded.exports, require);
  const { affectsView } = loaded.exports;
  const folders = ["Mini Notes", "Mini Notes/Archive", "Mini Notes/.attachments"];

  for (const path of ["Mini Notes/2026-11-14 Groceries.md", "Mini Notes/Archive/Old.md", "Mini Notes/Trash/Gone.md", "Mini Notes/.attachments/photo.jpg", "Mini Notes"])
    assert.equal(affectsView(path, folders), true, `${path} is shown`);
  for (const path of ["_Assets/photo.jpg", "Pictures/memo.m4a", "Scans/bill.pdf", "Excalidraw/Drawing 1.excalidraw.md", "Drawing.excalidraw"])
    assert.equal(affectsView(path, folders), true, `${path} can be embedded in a card`);
  for (const path of ["Conversations/Claude/2026-11-14 1214 - summary.md", "Conversations/Claude/_pending/abc.jsonl", ".obsidian/workspace.json", "Daily/2026-11-14.md", "Mini Notes Old/x.md", "data.csv"])
    assert.equal(affectsView(path, folders), false, `${path} does not change the view`);

  const main = fs.readFileSync("src/main.ts", "utf8");
  for (const event of ["create", "delete", "modify"])
    assert.match(main, new RegExp(`vault\\.on\\("${event}"[\\s\\S]{0,400}?if \\(this\\.affectsView\\((f|file)\\.path\\)\\) this\\.refreshViews\\(\\);`), `${event} redraws only for its own files`);
  assert.match(main, /vault\.on\("rename"[\s\S]{0,400}?if \(this\.affectsView\(f\.path\) \|\| this\.affectsView\(oldPath\)\) this\.refreshViews\(\);/, "a rename into or out of the notes redraws");
  assert.doesNotMatch(main.slice(main.indexOf('vault.on("create"'), main.indexOf("onLayoutReady")), /^\s*this\.refreshViews\(\);$/m, "no event redraws for every file");
  for (const event of ["create", "modify"])
    assert.doesNotMatch(main, new RegExp(`vault\\.on\\("${event}"(?:(?!registerEvent)[\\s\\S])*?scheduleFile`), `${event} comes before Obsidian has read the reminder`);
  assert.match(main, /metadataCache\.on\("changed", \(file\) => \{\s+if \(!this\.affectsView\(file\.path\)\) return;\s+this\.reminderScheduler\.scheduleFile\(file\);\s+if \(this\.boards\(\)\.some\(\(view\) => view\.showsOldProperties\(file\)\)\) this\.refreshViews\(\);/,
    "the alarm is planned and an outdated card drawn again once the properties are read, and a tick alone redraws nothing");
  await checkAlarms();
  console.log("check-view-refresh: ok");
})().catch((error) => { console.error(error); process.exit(1); });
