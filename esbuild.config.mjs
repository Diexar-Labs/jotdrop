import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const prod = process.argv[2] === "production";

// The note editor of the web app (cloud/web/editor-src) asks for the shared core as the cloud server serves it
// (/shared/...); in the plugin those are the same files in cloud/shared.
const root = fileURLToPath(new URL("./", import.meta.url));
const sharedCore = {
  name: "shared-core",
  setup(build) {
    build.onResolve({ filter: /^\/shared\// }, (args) => ({ path: join(root, "cloud", args.path) }));
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  plugins: [sharedCore],
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules,
    ...builtinModules.map((m) => `node:${m}`),
  ],
  // Tesseract's worker and core run from blob URLs inside the plugin (no code downloads).
  // The editor's own style sheet goes in as text: it is handed to the editor's shadow root.
  loader: { ".min.js": "text", ".wasm.js": "text", ".css": "text" },
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
});

if (prod) {
  await context.rebuild();
  await context.dispose();
  process.exit(0);
} else {
  await context.watch();
}
