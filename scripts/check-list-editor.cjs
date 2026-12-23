const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const fs = require("node:fs");

(async () => {
  const bundle = await esbuild.build({
    entryPoints: ["src/listEditor.ts"],
    bundle: true, platform: "node", format: "cjs", write: false,
  });
  const loaded = { exports: {} };
  new Function("module", "exports", bundle.outputFiles[0].text)(loaded, loaded.exports);
  const { listEnterEdit } = loaded.exports;
  const enter = (text, expected, start = text.length, end = start) => {
    const edit = listEnterEdit(text, start, end);
    assert.ok(edit, `Expected a list edit for ${JSON.stringify(text)}`);
    assert.equal(text.slice(0, edit.from) + edit.insert + text.slice(edit.to), expected);
    return edit.selFrom;
  };
  enter("- alpha", "- alpha\n- ");
  enter("* alpha", "* alpha\n- ");
  enter("+ alpha", "+ alpha\n- ");
  enter("  - alpha", "  - alpha\n  - ");
  enter("\t* alpha", "\t* alpha\n\t- ");
  enter("- [ ] alpha", "- [ ] alpha\n- [ ] ");
  enter("  - [x] alpha", "  - [x] alpha\n  - [ ] ");
  enter("- [X] alpha", "- [X] alpha\n- [ ] ");
  enter("- ", "");
  enter("  - [ ] ", "");
  enter("- [x]", "");
  // An empty item in a level goes one level back first (design kaarten-en-lijsten, part 7); the caret goes along.
  assert.equal(enter("- alpha\n  * \nnext", "- alpha\n* \nnext", 12), 10);
  enter("- alpha\n\t- [ ] ", "- alpha\n- [ ] ");
  // Numbered lists, from the shared core.
  enter("1. one", "1. one\n2. ");
  enter("1. one\n2. ", "1. one\n");
  assert.equal(enter("- alpha beta", "- alpha\n-  beta", 7), 10);
  enter("- [x] alpha beta", "- [x] alpha\n- [ ]  beta", 11);
  // In front of the words of a ticked task the tick stays with the words; the new empty task above them is open.
  assert.equal(enter("- [x] alpha", "- [ ] \n- [x] alpha", 6), 13);
  enter("- alpha beta", "- al\n- beta", 4, 8);
  enter("- alpha\n- beta", "- alpha\n- \n- beta", 7);
  enter("```\n- code\n```\n- note", "```\n- code\n```\n- note\n- ");
  for (const [text, caret, end = caret] of [
    ["plain", 5], ["-no list", 8], ["---", 3], ["*em*", 4],
    ["- alpha", 0], ["- alpha", 1], ["- [ ] alpha", 4],
    ["- alpha\n- beta", 4, 12], ["```\n- code", 10],
    ["~~~text\n- code", 14], ["````\n```\n- code", 15],
  ]) assert.equal(listEnterEdit(text, caret, end), null, `Unexpected list edit for ${JSON.stringify(text)}`);
  // A formatted line that is no list keeps an ordinary Enter in the raw text box (no signs carried on).
  assert.equal(listEnterEdit("**bold**", 6), null);
  // The quick-capture box is a text box with the list editor.
  const capture = fs.readFileSync("src/capture.ts", "utf8");
  assert.match(capture, /this\.cleanupListEditor = enhanceListEditing\(/, "src/capture.ts must enable list editing");
  assert.match(capture, /this\.cleanupListEditor\?\.\(\)/, "src/capture.ts must clean up its list editor");
  // The Checklist button goes through the shared core, with the setting "Move checked items to the bottom".
  assert.match(capture, /toggleChecklistOnTextArea\(this\.\w+, this\.plugin\.settings\.moveChecked\)/, "src/capture.ts must use the shared Checklist button");
  // The edit window has the note editor of the web app instead (cloud/web/editor-src/md-editor.mjs): Enter, Tab and the
  // Checklist button are the editor's (checked in the browser by scripts/check-format-bar-browser.py).
  const edit = fs.readFileSync("src/edit.ts", "utf8");
  assert.doesNotMatch(edit, /enhanceListEditing|toggleChecklistOnTextArea/, "src/edit.ts must not put the text box's list editor on top of the note editor");
  assert.match(edit, /import \{ createBodyEditor \} from "\.\.\/cloud\/web\/editor-src\/md-editor\.mjs"/, "src/edit.ts must use the web app's note editor");
  const made = edit.indexOf("createBodyEditor({");
  assert.ok(made > 0, "src/edit.ts must build its text with createBodyEditor");
  const options = edit.slice(made, edit.indexOf("});", made));
  assert.match(options, /moveChecked: \(\) => this\.plugin\.settings\.moveChecked,/, "the note editor must follow \"Move checked items to the bottom\"");
  assert.match(options, /onChange: \(text\) => \{ this\.state\.body = text; \}/, "the window's draft must follow the note editor");
  assert.match(edit, /addEventListener\("click", \(\) => this\.editor\?\.apply\("checklist"\)\)/, "the window's Checklist button must go through the note editor");
  assert.equal(edit.match(/this\.editor\?\.destroy\(\);\s*this\.editor = null;/g)?.length, 2, "src/edit.ts must clean up its note editor for another note and on close");
  // Tab and Shift+Tab, and the Checklist button, in a real text box (jsdom-free: a small stand-in with the same calls).
  const { toggleChecklistOnTextArea, enhanceListEditing } = loaded.exports;
  const fakeArea = (value, start, end = start) => {
    const listeners = {};
    const area = {
      value, selectionStart: start, selectionEnd: end, clientWidth: 100, clientHeight: 100, scrollTop: 0, scrollLeft: 0,
      ownerDocument: {
        execCommand: (command, _ui, text) => {
          area.value = area.value.slice(0, area.selectionStart) + text + area.value.slice(area.selectionEnd);
          area.selectionStart = area.selectionEnd = area.selectionStart + text.length;
          return true;
        },
        createElement: () => ({ className: "", style: {}, setAttribute() {}, append() {}, replaceChildren() {}, after() {}, before() {}, replaceWith() {} }),
        createTextNode: () => ({}),
        // Obsidian's DOM helpers of the textarea's window.
        win: {
          createDiv: () => area.ownerDocument.createElement("div"),
          createSpan: () => area.ownerDocument.createElement("span"),
        },
      },
      setSelectionRange(from, to) { area.selectionStart = from; area.selectionEnd = to; },
      focus() {},
      before() {},
      addEventListener(type, listener) { listeners[type] = listener; },
      removeEventListener() {},
      dispatchEvent() {},
      key(key, shift = false) {
        const event = { key, shiftKey: shift, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, prevented: false, preventDefault() { this.prevented = true; } };
        listeners.keydown(event);
        return event.prevented;
      },
    };
    return area;
  };
  global.ResizeObserver = class { observe() {} disconnect() {} };
  const area = fakeArea("- a\n- b", 7);
  enhanceListEditing(area);
  assert.equal(area.key("Tab"), true);
  assert.equal(area.value, "- a\n\t- b");
  assert.equal(area.selectionStart, 8);
  assert.equal(area.key("Tab", true), true);
  assert.equal(area.value, "- a\n- b");
  // The first item cannot go in, but Tab stays in the text on a list line; off a list it leaves the box.
  area.selectionStart = area.selectionEnd = 0;
  assert.equal(area.key("Tab"), true);
  assert.equal(area.value, "- a\n- b");
  area.value = "plain";
  area.selectionStart = area.selectionEnd = 5;
  assert.equal(area.key("Tab"), false);
  const box = fakeArea("- a\n\t- b", 8);
  toggleChecklistOnTextArea(box, false);
  assert.equal(box.value, "- a\n\t- [ ] b");
  const move = fakeArea("- [ ] a\n- [ ] b", 3);
  toggleChecklistOnTextArea(move, true);
  assert.equal(move.value, "- [ ] b\n- [x] a");
  delete global.ResizeObserver;
  const android = fs.readFileSync("android/app/src/main/kotlin/com/diexar/keepcapture/EditorActivity.kt", "utf8");
  assert.match(android, /next\.composition == null && next\.selection\.collapsed/);
  assert.match(android, /next\.text == current\.text\.replaceRange\(start, end, "\\n"\)/);
  assert.match(android, /listEnterEdit\(current\.text, start, end\)/);
  // The body is drawn by FormatTransformation (formatting editor, phase 3): list signs as bullets, and every source
  // offset kept, so the list Enter above works on the same positions.
  assert.match(android, /FormatTransformation\(formatted,/);
  // Typing on at the bottom keeps the caret above the keyboard and the formatting bar (Eric, 16 Nov).
  assert.match(android, /caretView\.bringIntoView\(/);
  assert.match(android, /Modifier\.bringIntoViewRequester\(caretView\)/);
  assert.match(android, /onTextLayout = \{ bodyLayout = it; bands\.layout = it \}/);
  const transformation = fs.readFileSync("android/app/src/main/kotlin/com/diexar/keepcapture/FormatTransformation.kt", "utf8");
  assert.match(transformation, /renderListBullets\(source\)/);
  assert.match(transformation, /OffsetMapping\.Identity/);
  console.log("List editor checks passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
