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

  console.log("Attachment checks passed");
})().catch((error) => { console.error(error); process.exit(1); });
