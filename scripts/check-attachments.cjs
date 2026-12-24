// Attach file in the Obsidian plugin: file kinds from cloud/shared/filekinds.json, safe and unique names,
// and every photo, sound and drawing saved through the one saveAttachment (never overwriting).
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const source = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

(async () => {
  const result = await esbuild.build({
    stdin: { contents: `export { fileKind, isFileEmbed, cleanFileName, uniqueFileName, collectEmbedBasenames, formatFileSize, realExtension, opensDirectly, visibleName } from "./src/fileKinds.ts";`, resolveDir: ROOT },
    bundle: true, platform: "node", format: "cjs", write: false,
    alias: { obsidian: path.join(__dirname, "mock-obsidian.cjs") },
  });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(loaded, loaded.exports, require);
  const { fileKind, isFileEmbed, cleanFileName, uniqueFileName, collectEmbedBasenames, formatFileSize, realExtension, opensDirectly, visibleName } = loaded.exports;

  // A click hands only kinds that show something to the system's own app; never a program, script, shortcut,
  // web page, SVG or Office file with macros, also not when dots, spaces or direction marks hide the real extension.
  for (const name of ["a.pdf", "Photo.JPG", "x/y/report.docx", "C:\\v\\memo.m4a", "film.mp4", "sheet.xlsx", "notes.txt"]) {
    assert.ok(opensDirectly(name), name);
  }
  for (const name of ["setup.exe", "a.exe.", "a.exe ", "a.exe. . ", "a.pdf.exe", "run.js", "x.hta", "x.lnk", "x.url", "x.svg",
    "x.html", "x.htm", "x.xml", "x.docm", "x.xlsm", "x.pptm", "x.bat", "x.cmd", "x.ps1", "x.vbs", "x.msi", "x.scr", "x.jar",
    "x.apk", "x.pdf:evil.exe", "noext", ".pdf", `rapport\u202efdp.exe`, "C:\\v\\a.pdf\\b.exe"]) {
    assert.ok(!opensDirectly(name), name);
  }
  assert.equal(realExtension("a.EXE. "), "exe");
  assert.equal(realExtension("noext"), "");
  assert.equal(visibleName(`rapport\u202efdp.exe`), "rapportfdp.exe");
  assert.equal(visibleName(`a\u200eb\u2066c\u2069.pdf`), "abc.pdf");

  // Opening on a computer: a pdf goes to its app; an .exe is only shown in its folder, with a notice naming it truly.
  const opener = await esbuild.build({
    entryPoints: [path.join(ROOT, "src/openOnComputer.ts")],
    bundle: true, platform: "node", format: "cjs", write: false, external: ["electron", "obsidian"],
  });
  const mock = require("./mock-obsidian.cjs");
  const shellCalls = [];
  const electron = { shell: {
    openPath: async (p) => { shellCalls.push(["open", p]); return ""; },
    showItemInFolder: (p) => { shellCalls.push(["folder", p]); },
  } };
  const openerModule = { exports: {} };
  // Electron comes through Obsidian's `window.require`; the module's own require only loads obsidian.
  const desktopWindow = { require: (id) => (id === "electron" ? electron : require(id)) };
  new Function("module", "exports", "require", "window", opener.outputFiles[0].text)(openerModule, openerModule.exports, (id) => id === "obsidian" ? mock : require(id), desktopWindow);
  mock.notices.length = 0;
  assert.equal(await openerModule.exports.openOnComputer("C:\\vault\\Notes\\a.pdf"), "");
  assert.equal(await openerModule.exports.openOnComputer(`C:\\vault\\Notes\\rapport\u202efdp.exe`), "");
  assert.equal(await openerModule.exports.openOnComputer("C:\\vault\\Notes\\a.exe."), "");
  assert.deepEqual(shellCalls, [["open", "C:\\vault\\Notes\\a.pdf"], ["folder", `C:\\vault\\Notes\\rapport\u202efdp.exe`], ["folder", "C:\\vault\\Notes\\a.exe."]]);
  assert.equal(mock.notices.length, 2);
  assert.match(mock.notices[0], /"rapportfdp\.exe"/);

  // Nothing goes around that one door: no other file opens with the system app, and on a phone the same kinds only.
  for (const file of fs.readdirSync(path.join(ROOT, "src")).filter((name) => name.endsWith(".ts"))) {
    const text = source(`src/${file}`);
    if (file !== "openOnComputer.ts") assert.doesNotMatch(text, /\bopenPath\s*\(|showItemInFolder\s*\(/, `${file} opens files with the system app itself`);
    if (file !== "main.ts") assert.doesNotMatch(text, /openWithDefaultApp/, `${file} hands files to the phone itself`);
  }
  const openAttachment = source("src/main.ts").split("async openAttachment(")[1].split("\n  }\n")[0];
  assert.match(openAttachment, /if \(!opensDirectly\(c\.vaultPath\)\)[^\n]*return; \}[\s\S]*openWithDefaultApp\(c\.vaultPath\)/, "the phone gets only kinds that show something");
  assert.match(openAttachment, /openOnComputer\(/);
  assert.match(source("src/lightbox.ts"), /openOnComputer\(/);

  // Kinds come from the shared list, case-insensitive.
  assert.equal(fileKind("Offerte.PDF"), "pdf");
  assert.equal(fileKind("photo.jpeg"), "image");
  assert.equal(fileKind("scan.svg"), "image");
  assert.equal(fileKind("memo.m4a"), "audio");
  assert.equal(fileKind("call.amr"), "audio");
  assert.equal(fileKind("film.mp4"), "video");
  assert.equal(fileKind("sheet.xlsx"), "file");
  assert.equal(fileKind("README"), "file");

  // A file embed has an extension that is not a note or an Excalidraw drawing.
  assert.equal(isFileEmbed("report.pdf"), true);
  assert.equal(isFileEmbed("drawing-2026-11-11 101010.png"), true);
  assert.equal(isFileEmbed("Other note"), false);
  assert.equal(isFileEmbed("Other note.md"), false);
  assert.equal(isFileEmbed("Sketch.excalidraw"), false);

  // Names keep what the person sees, without what breaks a path or a wiki link, or hides the file from sync.
  assert.equal(cleanFileName("Offerte keuken.pdf"), "Offerte keuken.pdf");
  assert.equal(cleanFileName("C:\\Users\\me\\Offerte [v2] #1.pdf"), "Offerte -v2- -1.pdf");
  assert.equal(cleanFileName("../../etc/passwd"), "passwd");
  assert.equal(cleanFileName(".secret.pdf"), "secret.pdf");
  assert.equal(cleanFileName("a|b:c?.txt"), "a-b-c-.txt");
  assert.equal(cleanFileName("   "), "file");
  assert.equal(cleanFileName("diexar-2026-11-11 101010.m4a"), "diexar-2026-11-11 101010.m4a");
  const long = cleanFileName(`${"x".repeat(300)}.pdf`);
  assert.ok(long.length <= 104 && long.endsWith(".pdf"), long);

  // Never overwrite: report.pdf twice gives report (2).pdf, a third time report (3).pdf.
  const taken = new Set(["report.pdf", "report (2).pdf", "notes"]);
  const isTaken = async (name) => taken.has(name);
  assert.equal(await uniqueFileName("report.pdf", isTaken), "report (3).pdf");
  assert.equal(await uniqueFileName("other.pdf", isTaken), "other.pdf");
  assert.equal(await uniqueFileName("notes", isTaken), "notes (2)");

  // Embeds: both link forms, and a pdf page link is still the pdf.
  assert.deepEqual(collectEmbedBasenames("![[report.pdf#page=3]]\n![](attachments/offer.docx)\n![[Other note]]", isFileEmbed), ["report.pdf", "offer.docx"]);
  assert.equal(formatFileSize(1536), "2 KiB");
  assert.equal(formatFileSize(5 * 1048576), "5.0 MiB");

  // One way to save attachments: photos, voice memos and drawings go through saveAttachment (unique names).
  const view = source("src/view.ts");
  const drawing = source("src/drawing.ts");
  const edit = source("src/edit.ts");
  assert.doesNotMatch(view, /adapter\.writeBinary/, "view.ts writes attachments itself");
  assert.doesNotMatch(drawing, /adapter\.writeBinary/, "drawing.ts writes attachments itself");
  assert.match(drawing, /plugin\.saveAttachment\(/);
  assert.doesNotMatch(view, /IMAGE_EXT_RE|AUDIO_EXT_RE/, "view.ts keeps its own extension list");
  // The editor shows every attachment, not only the first.
  assert.doesNotMatch(edit, /embedLines\[0\]/, "edit.ts only looks at the first attachment");
  assert.match(edit, /renderFileChip\(/);
  assert.match(view, /renderFileChip\(/);
  // Too large: the plan's maximum from the cloud, with the Plus line.
  assert.match(source("src/main.ts"), /this\.cloud\.maxFileBytes/);
  assert.match(source("src/cloud.ts"), /"max-file-bytes"/);

  // A new note takes files from the start, like a note that is opened again (Eric, 24 Dec 2026). They wait in the
  // window until Save: closing it without saving leaves nothing behind in the vault. The window itself is real
  // (src/capture.ts on src/edit.ts); only its drawing on the screen and the link preview are left out.
  const PREVIEW = `export const detectAllUrls = (text) => text.match(/https?:\\S+/g) ?? [];
    export const fetchOg = async () => ({ imageBasename: null });
    export const buildLinkNote = (url, preview, text) => (text.trim() === url ? "# Title of the page\\n\\n" + url : text);`;
  const capture = await esbuild.build({
    stdin: { contents: `export { QuickCaptureModal } from "./src/capture.ts"; export { notices } from "obsidian";`, resolveDir: ROOT },
    bundle: true, platform: "node", format: "cjs", write: false, loader: { ".css": "text" },
    alias: { obsidian: path.join(__dirname, "mock-obsidian.cjs") },
    plugins: [{
      name: "link-preview",
      setup(build) {
        build.onResolve({ filter: /^\.\/ogfetch$/ }, () => ({ path: "ogfetch", namespace: "stub" }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: PREVIEW, loader: "js" }));
        // The note editor asks for the shared core as JotDrop's server serves it.
        build.onResolve({ filter: /^\/shared\// }, (args) => ({ path: path.join(ROOT, "cloud", args.path) }));
      },
    }],
  });
  const captureModule = { exports: {} };
  const timers = { setTimeout: (run, ms) => setTimeout(run, ms).unref() };
  new Function("module", "exports", "require", "window", capture.outputFiles[0].text)(captureModule, captureModule.exports, require, timers);
  const newNote = async (title, body, picked = [], broken = {}, labels = []) => {
    const calls = [];
    const app = {
      vault: {
        getAbstractFileByPath: () => ({}),
        create: async (at, content) => { calls.push(["create", content]); await null; return { path: at, basename: "note" }; },
      },
      fileManager: { processFrontMatter: async (file, change) => { if (broken.properties) throw new Error("properties"); const fm = {}; change(fm); calls.push(["properties", fm]); } },
    };
    const plugin = {
      settings: { notesFolder: "Mini Notes" }, resolveAssetsFolder: () => "att", refreshViews: () => {},
      withinFileLimit: (files) => files.filter((file) => file.size <= 100),
      saveAttachedFiles: async (note, files) => { calls.push(["files", ...files.map((file) => file.name)]); return files.map((file) => file.name); },
      appendEmbeds: async (note, names) => { if (broken.embeds) throw new Error("disk"); calls.push(["embeds", ...names]); },
    };
    const modal = new captureModule.exports.QuickCaptureModal(app, plugin, labels);
    Object.assign(modal, { titleEl: { setText() {} }, buildLayout() {}, renderLabelChips() {}, saveBtn: {} });
    await modal.showNote();
    Object.assign(modal.state, { title, body });
    if (picked.length) await modal.addFiles(picked);
    return { modal, calls };
  };
  const pdf = { name: "Offerte [keuken].pdf", size: 10 }, photo = { name: "photo.jpg", size: 10 }, film = { name: "film.mp4", size: 1000 };

  const both = await newNote("Kitchen", "Ask for a price", [pdf, photo]);
  assert.deepEqual(both.calls, [], "nothing is written before Save");
  await both.modal.save();
  assert.deepEqual(both.calls, [["create", "# Kitchen\n\nAsk for a price"], ["files", pdf.name, photo.name], ["embeds", pdf.name, photo.name]]);
  assert.ok(both.modal.closed);
  // Only a file: the note is called after it, as in the web app.
  const only = await newNote("", "", [pdf]);
  await only.modal.save();
  assert.deepEqual(only.calls[0], ["create", "# Offerte -keuken-"]);
  assert.equal(only.calls.length, 3);
  // A bare link keeps the title of its page.
  const link = await newNote("", "https://example.com/a", [pdf]);
  await link.modal.save();
  assert.deepEqual(link.calls[0], ["create", "# Title of the page\n\nhttps://example.com/a"]);
  // A file over the plan's maximum is refused when it is picked, so it never makes an empty note.
  const large = await newNote("", "", [film]);
  await large.modal.save();
  assert.deepEqual(large.calls, []);
  assert.equal(large.modal.closed, undefined);
  // What was chosen in the window is written with the note, and not before.
  const paper = await newNote("Passport", "", [], {}, ["Family"]);
  Object.assign(paper.modal.state, { color: "yellow", pinned: true, tags: ["travel"], expires: "2030-05-01" });
  await paper.modal.changeMeta({ expires: "2030-05-01", labels: [...paper.modal.noteLabels(), "Paper drawer"] });
  assert.deepEqual(paper.calls, []);
  await paper.modal.save();
  assert.deepEqual(paper.calls, [["create", "# Passport"], ["properties", { color: "yellow", pinned: true, tags: ["travel"], jotdrop_labels: ["Family", "Paper drawer"], expires: "2030-05-01" }]]);
  // A drawing waits like a file.
  const drawn = await newNote("", "", []);
  await drawn.modal.addDrawing(new Uint8Array([1, 2, 3]));
  await drawn.modal.save();
  assert.match(drawn.calls[1][1], /^drawing-.*\.png$/);
  // An empty note is not made, and the window stays open.
  const empty = await newNote("  ", "\n");
  await empty.modal.save();
  assert.deepEqual(empty.calls, []);
  assert.equal(empty.modal.closed, undefined);
  assert.equal(empty.modal.saveBtn.disabled, false);
  // Saving large files takes a while: a second Save does not make a second note.
  const twice = await newNote("Kitchen", "", [pdf]);
  await Promise.all([twice.modal.save(), twice.modal.save()]);
  assert.equal(twice.calls.filter(([what]) => what === "create").length, 1);
  // The note is there but a file did not make it: told, and the window closes, or Save would make a second note.
  const told = captureModule.exports.notices;
  told.length = 0;
  const broken = await newNote("Kitchen", "", [pdf], { embeds: true });
  await broken.modal.save();
  assert.ok(broken.modal.closed);
  assert.ok(told.some((text) => text.includes("disk")), "the person is told");
  // The same for its colour and labels; the file still goes in.
  told.length = 0;
  const plain = await newNote("Kitchen", "", [pdf], { properties: true }, ["Family"]);
  await plain.modal.save();
  assert.ok(plain.modal.closed, "a second Save would make a second note");
  assert.deepEqual(plain.calls, [["create", "# Kitchen"], ["files", pdf.name], ["embeds", pdf.name]]);
  assert.ok(told.some((text) => text.includes("properties")), "the person is told");

  console.log("Attachment checks passed");
})().catch((error) => { console.error(error); process.exit(1); });
