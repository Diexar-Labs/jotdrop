const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const fs = require("node:fs");

(async () => {
  const css = fs.readFileSync("styles.css", "utf8");
  assert.match(css, /\.is-mobile \.jotdrop-keyboard-modal textarea\s*\{[^}]*flex-shrink:\s*0;/,
    "Native mobile flex layout must not collapse the editor to one line");
  // The note editor of the edit window (the web app's editor in a shadow root) takes the place of the text box there.
  assert.match(css, /\.is-mobile \.jotdrop-keyboard-modal \.jotdrop-edit-editor\s*\{[^}]*flex-shrink:\s*0;[^}]*--jd-editor-height:\s*min\(260px,/,
    "On a phone the note editor keeps the height of the text box it replaces and scrolls inside itself");
  // On a phone the note comes first, and Save and Cancel stand under what scrolls.
  assert.match(css, /\.is-mobile \.jotdrop-keyboard-modal > \.jotdrop-edit-footer\s*\{[^}]*flex-shrink:\s*0;/,
    "Save and Cancel must keep their height under the part that scrolls");
  const edit = fs.readFileSync("src/edit.ts", "utf8");
  assert.match(edit, /if \(Platform\.isMobile\) root\.append\(controls\);\s*const footer = \(Platform\.isMobile \? this\.modalEl : root\)\.createDiv\(\{ cls: "jotdrop-edit-footer" \}\);/,
    "On a phone the settings come after the text, and Save and Cancel stand outside the part that scrolls");
  assert.match(edit, /this\.footerEl\?\.remove\(\);/, "A rebuild of the window must not leave a second Save and Cancel");
  // A phone's window has no padding of its own: without room at the sides Save stands against the edge of the screen.
  assert.match(css, /\.is-phone \.jotdrop-keyboard-modal > \.jotdrop-edit-footer\s*\{[^}]*padding:\s*0 var\(--size-4-4\) var\(--size-4-2\);/,
    "On a phone Save and Cancel must keep the room at the sides that the content has");
  // The editor in a box of its own: Obsidian Mobile brings the parent of a caret it cannot read (one inside a shadow
  // root) above the keyboard, and with the scrolling content as that parent the caret went out of view. The box is as
  // high as the editor: it keeps its height on a phone, and passes the room on in the full window.
  assert.match(css, /\.is-mobile \.jotdrop-keyboard-modal \.jotdrop-edit-editor-box\s*\{\s*flex-shrink:\s*0;\s*\}/,
    "On a phone the editor's box must keep the editor's height");
  assert.match(css, /\.modal\.jotdrop-edit-fullscreen \.jotdrop-edit-editor-box\s*\{\s*display:\s*flex;\s*flex:\s*1 1 auto;\s*flex-direction:\s*column;\s*min-height:\s*220px;\s*\}/,
    "In the full window the editor's box must pass the room that is left on to the editor");
  // The full window starts under the title bar Obsidian draws itself: the window's own buttons lay on top of ours there.
  assert.match(css, /\.is-hidden-frameless:not\(\.is-fullscreen\) \.modal\.jotdrop-edit-fullscreen\s*\{[^}]*height:\s*calc\(100vh - var\(--header-height, 40px\)\);[^}]*margin-top:\s*var\(--header-height, 40px\);/,
    "In the full window our buttons must stay clear of the window's own buttons");
  // Obsidian's scan counts display: contents as a warning; the box does without.
  assert.doesNotMatch(css, /display:\s*contents/, "No display: contents in the plugin's sheet");
  assert.match(edit, /const box = this\.editor\?\.element\.parentElement \?\? root\.createDiv\(\{ cls: "jotdrop-edit-editor-box" \}\);\s*root\.append\(box\);\s*const editor = this\.editor \?\? this\.createEditor\(box\);/,
    "The editor must stand in its own box, and a rebuild of the window must move that box");
  assert.match(edit, /this\.editor\?\.element\.parentElement\?\.detach\(\);\s*root\.empty\(\);/, "A rebuild must take the editor's box out before it empties the window");
  assert.match(edit, /keepModalAboveKeyboard\(this, \(\) => \{ if \(this\.editor\?\.hasFocus\(\)\) this\.editor\.revealCaret\(\); \}\)/,
    "After the keyboard moved, the line with the caret must come back into view");
  assert.match(css, /--jotdrop-top-gap:\s*max\(16px, var\(--safe-area-inset-top, 0px\)\)/);
  assert.match(css, /max-height:\s*calc\(var\(--jotdrop-viewport-height, 100dvh\) - var\(--jotdrop-top-gap\)\)/);
  const bundle = await esbuild.build({
    entryPoints: ["src/mobileKeyboard.ts"],
    bundle: true, platform: "node", format: "cjs", write: false,
  });
  const loaded = { exports: {} };
  new Function("module", "exports", bundle.outputFiles[0].text)(loaded, loaded.exports);
  const { keepModalAboveKeyboard } = loaded.exports;
  // Obsidian's own test for an element of any window; the stand-ins below answer it themselves.
  globalThis.HTMLElement = class {};
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
  const frames = new Map();
  const observers = [];
  let keyboard = 0;
  // The strip of the system at the bottom (Android's navigation buttons), as Obsidian gives it.
  let inset = "";
  let nextFrame = 0;
  const win = Object.assign(new EventTarget(), {
    visualViewport: viewport, innerHeight: 800,
    requestAnimationFrame: (fn) => { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame: (id) => frames.delete(id),
    getComputedStyle: () => ({ getPropertyValue: (name) => name === "--safe-area-inset-bottom" ? inset : `${keyboard}px` }),
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
  });
  const flush = () => {
    for (const [id, fn] of frames) { frames.delete(id); fn(); }
  };
  let mobile = true;
  let scrolls = 0;
  let updates = 0;
  let blurs = 0;
  const lists = (selector, name) => selector.split(",").map((part) => part.trim()).includes(name);
  const scrollIntoView = (options) => {
    assert.deepEqual(options, { block: "nearest", inline: "nearest" });
    scrolls++;
  };
  // A plain field, and the note editor: its focus is inside its shadow root.
  const field = { matches: (selector) => lists(selector, "textarea"), scrollIntoView };
  const editorHost = {
    matches: (selector) => lists(selector, ".jd-editor-host"), scrollIntoView,
    shadowRoot: { activeElement: { instanceOf: (type) => type === globalThis.HTMLElement, blur: () => { blurs++; } } },
  };
  const doc = {
    defaultView: win, activeElement: field,
    body: { classList: { contains: () => mobile } },
    documentElement: {},
  };
  const styles = new Map();
  const classes = new Set();
  const modalEl = Object.assign(new EventTarget(), {
    ownerDocument: doc,
    contains: (el) => el === field || el === editorHost,
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
    style: { setProperty: (key, value) => styles.set(key, value), removeProperty: (key) => styles.delete(key) },
  });
  const cleanup = keepModalAboveKeyboard({ modalEl }, () => { updates++; });
  flush();
  assert.equal(updates, 1, "The window hears every time the room above the keyboard was measured");
  assert.ok(classes.has("jotdrop-keyboard-modal"));
  assert.equal(styles.get("--jotdrop-viewport-height"), "800px");

  // Android can shrink only the visual viewport, leaving innerHeight unchanged.
  viewport.height = 360;
  viewport.offsetTop = 24;
  const before = scrolls;
  viewport.dispatchEvent(new Event("resize"));
  viewport.dispatchEvent(new Event("scroll"));
  assert.equal(frames.size, 1);
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "360px");
  assert.equal(styles.get("--jotdrop-viewport-top"), "24px");
  assert.equal(scrolls, before + 1);
  modalEl.dispatchEvent(new Event("focusin"));
  modalEl.dispatchEvent(new Event("input"));
  flush();
  assert.equal(scrolls, before + 2);

  doc.activeElement = { matches: () => true };
  viewport.height = 800;
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event("resize"));
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "800px");
  assert.equal(scrolls, before + 2, "Never scroll another modal's input");

  // Obsidian's real Android WebView keeps both viewport heights unchanged.
  keyboard = 310;
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "490px");
  viewport.height = 490;
  viewport.dispatchEvent(new Event("resize"));
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "490px", "Never subtract the IME twice");
  keyboard = 0;
  viewport.height = 800;
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "800px");

  // With no keyboard the dialog ends above the strip of the system, so Save and Cancel are not under Android's buttons.
  inset = "47.08px";
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "752.92px", "The dialog must end above Android's navigation buttons");
  // Obsidian Android gives the keyboard's height as that strip while the keyboard is up: it counts once.
  keyboard = 310;
  inset = "310px";
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "490px", "Never subtract the keyboard and the strip both");
  // A strip that stays what it was under a keyboard (not seen on Android): the larger of the two counts.
  inset = "34px";
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "490px");
  keyboard = 0;
  inset = "env(safe-area-inset-bottom)";
  observers[0].callback();
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "800px", "A strip that is no length counts as none");
  inset = "";

  // The note editor with the focus: it scrolls into view like a field while the keyboard is up. When the keyboard goes
  // away (the back key on Android) the editor lets go of the focus, once: with the focus kept, the next tick of a box
  // would move its caret and Android would bring the keyboard back.
  doc.activeElement = editorHost;
  keyboard = 310;
  observers[0].callback();
  flush();
  assert.equal(scrolls, before + 3, "The note editor is brought above the keyboard like a field");
  assert.equal(blurs, 0, "A keyboard that comes up takes no focus away");
  modalEl.dispatchEvent(new Event("input"));
  flush();
  assert.equal(blurs, 0, "Typing with the keyboard up takes no focus away");
  const seen = updates;
  keyboard = 0;
  observers[0].callback();
  flush();
  assert.equal(blurs, 1, "A keyboard that went away takes the note editor's focus along");
  assert.equal(updates, seen + 1);
  modalEl.dispatchEvent(new Event("focusin"));
  flush();
  assert.equal(blurs, 1, "Only the moment the keyboard goes away counts");
  // A plain field keeps its focus: nothing there moves a caret by itself.
  doc.activeElement = field;
  keyboard = 310;
  observers[0].callback();
  flush();
  keyboard = 0;
  observers[0].callback();
  flush();
  assert.equal(blurs, 1, "A plain field keeps the focus when the keyboard goes away");
  // A bar of suggestions is no keyboard: nothing is "up", so nothing goes away either.
  doc.activeElement = editorHost;
  keyboard = 60;
  observers[0].callback();
  flush();
  keyboard = 0;
  observers[0].callback();
  flush();
  assert.equal(blurs, 1, "Less than a keyboard's height is not a keyboard that closes");
  // As on the Redmi: the keyboard goes away and the strip of the navigation buttons is what stays.
  keyboard = 311.38;
  inset = "311.38px";
  observers[0].callback();
  flush();
  keyboard = 0;
  inset = "47.08px";
  observers[0].callback();
  flush();
  assert.equal(blurs, 2, "The strip of the navigation buttons is no keyboard: the keyboard did go away");
  assert.equal(styles.get("--jotdrop-viewport-height"), "752.92px");
  inset = "";
  observers[0].callback();
  flush();

  modalEl.dispatchEvent(new Event("input"));
  cleanup();
  assert.equal(frames.size, 0);
  assert.equal(styles.size, 0);
  assert.equal(classes.size, 0);
  assert.ok(observers[0].disconnected, "Close must disconnect native inset observer");
  viewport.dispatchEvent(new Event("resize"));
  win.dispatchEvent(new Event("resize"));
  modalEl.dispatchEvent(new Event("focusin"));
  modalEl.dispatchEvent(new Event("input"));
  assert.equal(frames.size, 0, "Close must remove every listener");

  mobile = false;
  keepModalAboveKeyboard({ modalEl })();
  assert.equal(classes.size, 0, "Desktop must retain its original layout");
  assert.equal(frames.size, 0);

  mobile = true;
  win.visualViewport = null;
  const fallbackCleanup = keepModalAboveKeyboard({ modalEl });
  flush();
  win.innerHeight = 320;
  win.dispatchEvent(new Event("resize"));
  flush();
  assert.equal(styles.get("--jotdrop-viewport-height"), "320px");
  fallbackCleanup();
  console.log("Mobile keyboard checks passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
