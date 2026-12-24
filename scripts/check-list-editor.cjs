const assert = require("node:assert/strict");
const fs = require("node:fs");

(async () => {
  // A new note is written in the same window (src/capture.ts), so it has the same editor, bar and buttons.
  const capture = fs.readFileSync("src/capture.ts", "utf8");
  assert.match(capture, /export class QuickCaptureModal extends EditNoteModal \{/, "a new note must have the window of an existing note");
  assert.doesNotMatch(capture, /createEl\("textarea"|createBodyEditor|createFormatBar/, "a new note must not have an editor of its own");
  // That window has the note editor of the web app (cloud/web/editor-src/md-editor.mjs): Enter, Tab and the Checklist
  // button are the editor's (checked in the browser by scripts/check-format-bar-browser.py).
  const edit = fs.readFileSync("src/edit.ts", "utf8");
  assert.match(edit, /import \{ createBodyEditor \} from "\.\.\/cloud\/web\/editor-src\/md-editor\.mjs"/, "src/edit.ts must use the web app's note editor");
  const made = edit.indexOf("createBodyEditor({");
  assert.ok(made > 0, "src/edit.ts must build its text with createBodyEditor");
  const options = edit.slice(made, edit.indexOf("});", made));
  assert.match(options, /moveChecked: \(\) => this\.plugin\.settings\.moveChecked,/, "the note editor must follow \"Move checked items to the bottom\"");
  assert.match(options, /onChange: \(text\) => \{ this\.state\.body = text; \}/, "the window's draft must follow the note editor");
  assert.match(edit, /addEventListener\("click", \(\) => this\.editor\?\.apply\("checklist"\)\)/, "the window's Checklist button must go through the note editor");
  assert.equal(edit.match(/this\.editor\?\.destroy\(\);\s*this\.editor = null;/g)?.length, 2, "src/edit.ts must clean up its note editor for another note and on close");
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
