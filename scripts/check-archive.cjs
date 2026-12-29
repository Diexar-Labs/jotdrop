// Run: npm run check:archive. No real vault or plugin artifact is written.
// Moving to and from the archive, and where archived notes show: at the bottom of their label and in the Archive (design
// archief-blijft-in-label, phase O). How it looks is checked in a real Obsidian.
const assert = require("node:assert/strict");
const { join } = require("node:path");
const esbuild = require("esbuild");

(async () => {
  const result = await esbuild.build({
    stdin: { contents: 'export { JotDropView } from "./src/view.ts"; export { discoverLabels } from "./src/labelManager.ts"; export { TFile, Notice, Modal } from "obsidian";', resolveDir: process.cwd() },
    bundle: true, platform: "node", format: "cjs", write: false,
    // As esbuild.config.mjs: the note editor of the web app asks for the shared core as the cloud server serves it.
    loader: { ".min.js": "text", ".wasm.js": "text", ".css": "text" },
    plugins: [{ name: "archive-obsidian-mock", setup(build) {
      build.onResolve({ filter: /^\/shared\// }, ({ path }) => ({ path: join(process.cwd(), "cloud", path) }));
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "archive-test" }));
      build.onLoad({ filter: /.*/, namespace: "archive-test" }, () => ({ contents: `
        export class ItemView {}; export class SuggestModal {}; export class TFile {}; export class TFolder {};
        export class Modal { static opened = []; constructor(app) { this.app = app; } open() { Modal.opened.push(this); } };
        export class Scope {}; export class ButtonComponent {}; export class DropdownComponent {}; export class Component {}; export class FuzzySuggestModal {};
        export class PluginSettingTab {}; export class MarkdownRenderer {}; export class MarkdownView {}; export class Plugin {};
        export const getIcon = () => null; export const addIcon = () => {}; export const loadPdfJs = () => {}; export const parseYaml = () => ({}); export const getFrontMatterInfo = () => ({ exists: false });
        export class Notice { static messages = []; constructor(message) { Notice.messages.push(message); } }
        export class Menu {}; export class Setting {}; export class FileSystemAdapter {};
        export const normalizePath = p => p;
        export const getLanguage = () => "en"; export const setIcon = () => {}; export const Platform = {};
        export const requestUrl = () => { throw new Error("Unexpected network access"); };
      ` }));
    } }],
  });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", "__dirname", "__filename", result.outputFiles[0].text)(loaded, loaded.exports, require, __dirname, __filename);
  const { JotDropView, discoverLabels, TFile, Notice, Modal } = loaded.exports;
  const name = "2026-10-18 120000 Google Play Closed Testing Professional.md";

  function fixture(paths, archiveExists = true) {
    const files = new Map(paths.map(([path, content]) => {
      const name = path.split("/").pop();
      return [path, Object.assign(new TFile(), { path, name, basename: name.slice(0, -3), extension: "md", content })];
    }));
    const folders = new Set(["Mini Notes", ...(archiveExists ? ["Mini Notes/Archive"] : [])]);
    const view = Object.create(JotDropView.prototype);
    let refreshes = 0, renamed = 0, bulk;
    view.app = {
      vault: {
        getAbstractFileByPath: path => files.get(path) || (folders.has(path) ? { path } : null),
        async createFolder(path) { folders.add(path); },
      },
      fileManager: { async renameFile(file, target) {
        assert.ok(!files.has(target), "Never overwrite an existing note");
        assert.ok(folders.has(target.slice(0, target.lastIndexOf("/"))), "Destination must exist");
        files.delete(file.path);
        file.path = target; file.name = target.split("/").pop(); file.basename = file.name.slice(0, -3);
        files.set(target, file); renamed++;
      } },
    };
    view.plugin = { settings: { notesFolder: "Mini Notes", archiveFolder: "Mini Notes/Archive" }, refreshViews() { refreshes++; } };
    view.exitSelection = () => {};
    view.reportBulkResult = (key, ok, fail) => { bulk = { ok, fail }; };
    return { view, files, folders, get refreshes() { return refreshes; }, get renamed() { return renamed; }, get bulk() { return bulk; } };
  }

  const source = `Mini Notes/${name}`, target = `Mini Notes/Archive/${name}`;
  const suffix = number => target.replace(/\.md$/, ` (${number}).md`);
  const content = "---\norder: 123\n---\n# Google Play Closed Testing | Professional App Testing Service\n![[shared.jpg]]\n";
  const collision = fixture([[source, content], [target, "Existing archived note"], [suffix(1), "Another archived note"]]);
  await collision.view.toggleArchive(collision.files.get(source), false);
  assert.equal(collision.files.get(suffix(2))?.content, content, "Archive must preserve both notes on a name collision");
  assert.equal(collision.files.get(target).content, "Existing archived note");
  assert.equal(collision.files.get(suffix(1)).content, "Another archived note");
  assert.equal(collision.files.has(source), false);
  assert.equal(collision.refreshes, 1);

  const normal = fixture([[source, content]], false);
  await normal.view.toggleArchive(normal.files.get(source), false);
  assert.equal(normal.files.get(target)?.content, content, "An unused filename must stay unchanged");
  assert.ok(normal.folders.has("Mini Notes/Archive"));

  const restore = fixture([[source, "An existing active note"], [target, content]]);
  await restore.view.toggleArchive(restore.files.get(target), true);
  assert.equal(restore.files.get(source.replace(/\.md$/, " (1).md"))?.content, content, "Restore must also preserve name collisions");
  assert.equal(restore.files.get(source).content, "An existing active note");

  const bulk = fixture([[`Mini Notes/A/${name}`, "First note"], [`Mini Notes/B/${name}`, "Second note"], [target, "Original archive"]]);
  bulk.view.selectedPaths = new Set([`Mini Notes/A/${name}`, `Mini Notes/B/${name}`]);
  await bulk.view.bulkArchive();
  assert.deepEqual(bulk.bulk, { ok: 2, fail: 0 });
  assert.equal(bulk.files.get(suffix(1))?.content, "First note");
  assert.equal(bulk.files.get(suffix(2))?.content, "Second note");
  assert.equal(bulk.files.get(target).content, "Original archive");
  bulk.view.selectedPaths = new Set([target]);
  await bulk.view.bulkArchive();
  assert.equal(bulk.renamed, 2, "Already archived selections must not be renamed again");

  const failure = fixture([[source, content]]);
  failure.view.app.fileManager.renameFile = async () => { throw new Error("Synthetic permission failure"); };
  await failure.view.toggleArchive(failure.files.get(source), false);
  assert.equal(failure.files.get(source).content, content);
  assert.equal(failure.files.has(target), false);
  assert.match(Notice.messages.at(-1), /Synthetic permission failure/);

  // A board of notes with properties: [path, frontmatter]. Everything read and written is kept.
  global.window ??= { setTimeout, clearTimeout };
  function board(notes, settings = {}) {
    const files = notes.map(([path, fm = {}], i) => {
      const name = path.split("/").pop();
      return Object.assign(new TFile(), { path, name, basename: name.slice(0, -3), extension: "md", fm, stat: { ctime: 1000 - i, mtime: 1000 - i } });
    });
    const read = [], written = [], renders = [];
    const view = Object.create(JotDropView.prototype);
    const app = {
      vault: { getMarkdownFiles: () => files, cachedRead: async (file) => { read.push(file.path); return `# ${file.basename}\n`; }, getAbstractFileByPath: (path) => files.find((file) => file.path === path) ?? null, async createFolder() {} },
      metadataCache: { getFileCache: (file) => ({ frontmatter: file.fm }), on: (_event, run) => { app.changed = run; return run; }, offref() {} },
      fileManager: { processFrontMatter: async (file, change) => { written.push(file.path); change(file.fm); app.changed?.(file); }, renameFile: async (file, target) => { written.push(`${file.path} > ${target}`); } },
    };
    Object.assign(view, {
      app, query: "", selectedTags: new Set(), selectedLabels: new Set(), selectedPaths: new Set(), lastCards: [], lastFiltered: [], render: async () => { renders.push(1); }, exitSelection() {},
      plugin: { app, excalidraw: { isDrawingFile: () => false }, refreshViews() {}, labels: { keep: async () => {} },
        settings: { notesFolder: "Mini Notes", archiveFolder: "Mini Notes/Archive", sortMode: "modified-desc", ...settings } },
    });
    // What the board shows, in its order.
    const shown = async () => {
      const cards = await view.collectCards();
      view.lastCards = cards;
      view.lastFiltered = view.inBoardOrder(cards.filter((card) => view.matchesFilters(card)));
      return view.lastFiltered.map((card) => card.file.path.replace("Mini Notes/", ""));
    };
    return { view, app, files, read, written, shown };
  }
  const garden = { jotdrop_labels: ["Garden"] };
  const notes = [
    ["Mini Notes/Archive/Old pinned.md", { ...garden, pinned: true }],
    ["Mini Notes/Archive/Old.md", garden],
    ["Mini Notes/Archive/Loose.md"],
    ["Mini Notes/Archive/Other.md", { jotdrop_labels: ["Films"] }],
    ["Mini Notes/Archive/Bill.md", { jotdrop_labels: ["Paper drawer/Bills"] }],
    ["Mini Notes/New.md", garden],
    ["Mini Notes/New pinned.md", { ...garden, pinned: true }],
    ["Mini Notes/Plain.md"],
    ["Mini Notes/Trash/Gone.md", { jotdrop_labels: ["Garden", "Thrown away"] }],
    ["Elsewhere/Garden.md", garden],
  ];

  // R1, R2: a label shows its archived notes last; the notes themselves show none, and only a label's own are read.
  const garden1 = board(notes);
  assert.deepEqual(await garden1.shown(), ["New pinned.md", "New.md", "Plain.md"], "no archived note between the notes");
  garden1.view.selectedLabels = new Set(["garden"]);
  garden1.read.length = 0;
  assert.deepEqual(await garden1.shown(), ["New pinned.md", "New.md", "Archive/Old pinned.md", "Archive/Old.md"], "a label shows its archived notes last, a pinned one as well");
  assert.deepEqual(garden1.read.filter((path) => path.includes("/Archive/")).sort(), ["Mini Notes/Archive/Old pinned.md", "Mini Notes/Archive/Old.md"], "only the label's own archived notes are read");
  assert.deepEqual(garden1.view.lastFiltered.map((card) => garden1.view.sectionOf(card)), ["pinned", "rest", "archive", "archive"]);
  // R5: searching covers both parts.
  garden1.view.query = "old";
  assert.deepEqual(await garden1.shown(), ["Archive/Old pinned.md", "Archive/Old.md"], "a search in a label finds its archived notes");
  // R6 and the Paper drawer: a label with only archived notes; the drawer holds its small drawers.
  for (const label of ["Paper drawer", "Paper drawer/Bills"]) {
    const drawer = board(notes);
    drawer.view.selectedLabels = new Set([label]);
    assert.deepEqual(await drawer.shown(), ["Archive/Bill.md"], `${label} shows its archived paper`);
  }
  // An old "Show archive" in someone's settings does nothing any more.
  assert.deepEqual(await board(notes, { showArchived: true }).shown(), ["New pinned.md", "New.md", "Plain.md"], "the old setting is ignored");

  // The Archive: every archived note in one row, also without a label, also when its folder is not in the notes folder.
  const all = board(notes);
  all.view.place = "archive";
  assert.deepEqual(await all.shown(), ["Archive/Old pinned.md", "Archive/Old.md", "Archive/Loose.md", "Archive/Other.md", "Archive/Bill.md"], "the Archive shows every archived note");
  assert.deepEqual([...new Set(all.view.lastFiltered.map((card) => all.view.sectionOf(card)))], ["rest"], "without headings");
  const apart = board([["Notes/New.md", garden], ["Old notes/Old.md", garden]], { notesFolder: "Notes", archiveFolder: "Old notes" });
  assert.deepEqual(await apart.shown(), ["Notes/New.md"]);
  apart.view.selectedLabels = new Set(["Garden"]);
  assert.deepEqual(await apart.shown(), ["Notes/New.md", "Old notes/Old.md"], "an archive folder elsewhere counts as well");
  apart.view.selectedLabels.clear();
  apart.view.place = "archive";
  assert.deepEqual(await apart.shown(), ["Old notes/Old.md"]);
  const trash = board(notes);
  trash.view.place = "trash";
  assert.deepEqual(await trash.shown(), ["Trash/Gone.md"]);

  // R9: the number at a label counts what is on the notes board; a label elsewhere stays in the list with 0.
  const counts = Object.fromEntries((await discoverLabels(garden1.app, "Mini Notes", "Mini Notes/Archive")).map(({ name, count }) => [name, count]));
  assert.deepEqual(counts, { Films: 0, Garden: 2, "Paper drawer/Bills": 0, "Thrown away": 0 }, "archived and thrown away notes do not count");
  // And so do the numbers on the chips, also while the label shows its archived notes; in the Archive they count those.
  const chips = async (board, open) => {
    open(board.view);
    await board.shown();
    const bar = () => ({ empty() {}, toggleClass() {}, createDiv: bar, createEl: bar, addEventListener() {}, setAttribute() {}, children: [] });
    const seen = {};
    Object.assign(board.view, { filterBarEl: bar(), fitFilterBar() {}, allLabels: await discoverLabels(board.app, "Mini Notes", "Mini Notes/Archive"),
      renderPaperChips: (cards) => { seen.papers = cards.length; }, renderLabelChip: ({ name, count }) => { seen[name] = count; } });
    board.view.renderFilterBar(board.view.lastCards);
    return seen;
  };
  assert.equal((await chips(board(notes), (view) => { view.selectedLabels = new Set(["Garden"]); })).Garden, 2, "a chip counts the notes that are not archived");
  assert.deepEqual(await chips(board(notes), (view) => { view.selectedLabels = new Set(["Films"]); }), { papers: 3, Films: 0, Garden: 2 }, "a chosen label with only archived notes keeps its chip");
  assert.deepEqual(await chips(board(notes), (view) => { view.place = "archive"; }), { papers: 5, Films: 1, Garden: 2 }, "the Archive counts its own notes");

  // R7: all chosen notes archived: restore. Otherwise archive, and only those that are not archived yet.
  const mixed = board([...notes, ["Mini Notes/Archive/Deep/Down.md", garden]]);
  const choose = (...paths) => { mixed.view.selectedPaths = new Set(paths.map((path) => `Mini Notes/${path}`)); };
  choose();
  assert.equal(mixed.view.selectionArchived(), false, "nothing chosen is not archived");
  choose("Archive/Old.md", "Archive/Deep/Down.md");
  assert.equal(mixed.view.selectionArchived(), true);
  choose("Archive/Old.md", "Archive/Deep/Down.md", "New.md");
  assert.equal(mixed.view.selectionArchived(), false);
  let told;
  mixed.view.reportBulkResult = (key, ok, fail) => { told = { key, ok, fail }; };
  mixed.view.confirmBulkArchive();
  assert.equal(Modal.opened.at(-1).opts.title, "Archive 1 notes?", "the question counts only the notes that move");
  await mixed.view.bulkArchive();
  assert.deepEqual(mixed.written, ["Mini Notes/New.md > Mini Notes/Archive/New.md"], "archived notes stay where they are, also in a folder of their own");
  assert.deepEqual(told, { key: "notice_bulk_archived", ok: 1, fail: 0 });

  // R8: dragging in a label never writes an order in an archived note, also when all places are dealt out again.
  const order = { ...garden, order: 5 };
  const drag = board([["Mini Notes/A.md", { ...order }], ["Mini Notes/B.md", { ...order }], ["Mini Notes/C.md", { ...order }], ["Mini Notes/Archive/D.md", { ...order }]], { sortMode: "manual" });
  drag.view.selectedLabels = new Set(["Garden"]);
  assert.deepEqual(await drag.shown(), ["A.md", "B.md", "C.md", "Archive/D.md"]);
  await drag.view.performDrop("Mini Notes/C.md", "Mini Notes/B.md");
  assert.ok(drag.written.length > 1, "the places were dealt out again");
  assert.ok(!drag.written.some((path) => path.includes("/Archive/")), "an archived note got an order");
  assert.deepEqual(await drag.shown(), ["A.md", "C.md", "B.md", "Archive/D.md"]);
  assert.match(require("node:fs").readFileSync("src/view.ts", "utf8"), /sortMode === "manual"[^{]*&& !archived\s[^{]*\{\s*cardEl\.dataset\.drag/, "an archived card carries no group to be dragged in");

  console.log("Archive checks passed: collisions, preservation, restore, bulk, no-op, errors, labels, the Archive, counts, selection and dragging");
})().catch(error => { console.error(error); process.exitCode = 1; });
