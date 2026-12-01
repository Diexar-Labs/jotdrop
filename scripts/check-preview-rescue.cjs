const assert = require("node:assert/strict");
const esbuild = require("esbuild");

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ["src/previewRescue.ts"],
    bundle: true, platform: "node", format: "cjs", external: ["obsidian"], write: false,
  });
  const requests = [];
  class TAbstractFile {}
  class TFile extends TAbstractFile {
    constructor(path) { super(); this.path = path; this.extension = "md"; this.stat = { mtime: 0 }; }
  }
  const obsidian = {
    Notice: class {}, TAbstractFile, TFile,
    getLanguage: () => "en",
    normalizePath: (p) => p,
    requestUrl: async ({ url }) => { requests.push(url); return { status: 200, text: "<html><head><title>A page</title></head></html>" }; },
  };
  const loaded = { exports: {} };
  const stub = (name) => (name === "obsidian" ? obsidian : require(name));
  new Function("module", "exports", "require", bundle.outputFiles[0].text)(loaded, loaded.exports, stub);
  const { keepTextAfterPending, PreviewRescue } = loaded.exports;
  const pending = "<!-- jotdrop-preview: pending -->";
  // 7 Nov: tasks typed on a card while its link preview waited vanished in the rewrite.
  assert.equal(keepTextAfterPending(`# u\n\n${pending}\n\n- [x] a\n- [ ] b\n`, "# T\n\n[T](u)"), "# T\n\n[T](u)\n\n- [x] a\n- [ ] b");
  assert.equal(keepTextAfterPending(`# u\n\n${pending}`, "# T"), "# T");
  assert.equal(keepTextAfterPending("# u", "# T"), "# T");
  assert.equal(keepTextAfterPending("<!-- obsidrop-preview: pending -->\nx", "# T"), "# T\n\nx");
  assert.equal(keepTextAfterPending(`# u\r\n\r\n${pending}\r\n- [ ] a`, "# T"), "# T\n\n- [ ] a");

  // Notes from someone else (Mail to JotDrop, a shared group) and a marker inside a task never make this device
  // ask for a link; a pending note of your own is still rescued.
  const files = new Map([
    ["Mini Notes/Mail/2026-12-01 Hi abc123.md", `# https://example.com/mail\n\n${pending}\n`],
    ["Mini Notes/Shared/0f3c/link.md", `# https://example.com/shared\n\n${pending}\n`],
    ["Mini Notes/task.md", `# List\n\n- [ ] https://example.com/task ${pending}\n`],
    ["Mini Notes/own.md", `# https://example.com/own\n\n${pending}\n`],
  ]);
  const plugin = {
    settings: { notesFolder: "Mini Notes", downloadImages: false },
    resolveAssetsFolder: () => "Mini Notes/.attachments",
    app: { vault: {
      getMarkdownFiles: () => [...files.keys()].map((path) => new TFile(path)),
      read: async (file) => files.get(file.path),
      modify: async (file, content) => { files.set(file.path, content); },
    } },
  };
  const scheduled = [];
  globalThis.window = { setTimeout: (fn) => { scheduled.push(fn); return scheduled.length; }, clearTimeout: () => {} };
  const rescue = new PreviewRescue(plugin);
  for (const path of files.keys()) await rescue.maybeSchedule(new TFile(path));
  assert.equal(scheduled.length, 1, "only the own pending note waits for a rescue");
  assert.equal(await rescue.rescueAllNow(), 1);
  assert.ok(requests.length > 0 && requests.every((url) => url === "https://example.com/own"), requests.join(", "));
  assert.doesNotMatch(files.get("Mini Notes/own.md"), /preview: pending/);
  assert.match(files.get("Mini Notes/own.md"), /A page/);
  for (const path of ["Mini Notes/Mail/2026-12-01 Hi abc123.md", "Mini Notes/Shared/0f3c/link.md", "Mini Notes/task.md"]) {
    assert.match(files.get(path), /preview: pending/, path);
  }
  console.log("Preview rescue checks passed");
})().catch((error) => { console.error(error); process.exit(1); });
