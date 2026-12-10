"""Synthetic checks of the formatting bar of the Obsidian edit window (src/formatBar.ts) on the note editor of the web
app (cloud/web/editor-src/md-editor.mjs), mounted as src/edit.ts mounts them. In memory only: no vault, no network, no
real Obsidian (scripts/obsidian-dom-stub.mjs stands in for its API)."""
from pathlib import Path
import json
import re
import subprocess
import sys

from playwright.sync_api import sync_playwright


root = Path(__file__).resolve().parent.parent
read = lambda path: (root / path).read_text(encoding="utf-8")

# The edit window puts the bar on the note editor, and cleans the bar up when it builds again and when it closes.
edit = read("src/edit.ts")
assert "createFormatBar(this.app, editor, { parentScope: () => this.escapeScope })" in edit, "The edit window must have the formatting bar"
assert edit.count("this.formatBar?.destroy();") == 2, "The edit window must clean up its formatting bar twice"
# The editor tells the bar what to show, and a table tool of the bar keeps the table bar (wired the same way below).
assert "onState: (state) => this.formatBar?.show(state)," in edit, "The bar must follow the editor"
assert "isTableTool: (element) => this.formatBar?.owns(element) ?? false," in edit, "The bar's table tools must keep the table bar"
# Obsidian hears Escape before the editor: while the editor has work for it (an item on its way, an open table cell),
# the window's Escape leaves the key to the editor instead of saving and closing.
escape = re.search(r'scope\.register\(\[\], "Escape", \(\) => \{(.*?)\}\);', edit, re.S)
assert escape and re.search(r"if \(this\.editor\?\.usesEscape\(\)\) return true;\s*void this\.saveAndClose\(\);\s*return false;", escape.group(1)), \
    "The window's Escape must ask the editor (usesEscape) before it saves and closes"

# Same buttons in the same order as the web app (design opmaak-editor, part 5.3 and 10b): Undo and Redo first in both
# bars, then the text bar's buttons, or the table bar's; and the same emoji.
bar_source = read("src/formatBar.ts")
web = read("cloud/web/index.html")
web_bar = re.search(r'<div id="format-bar".*?</div>', web, re.S).group(0)
web_table = re.search(r'<div id="table-bar".*?</div>', web, re.S).group(0)
steps = re.findall(r'\{ step: "(\w+)"', re.search(r"const HISTORY: .*?= \[(.*?)\];", bar_source, re.S).group(1))
assert steps == ["undo", "redo"] and steps == re.findall(r'data-history="(\w+)"', web_bar) == re.findall(r'data-history="(\w+)"', web_table), "Undo and Redo differ from the web app"
assert re.findall(r'\{ command: "(\w+)"', bar_source) == re.findall(r'data-format="(\w+)"', web_bar), "Button order differs from the web app"
own_table = re.search(r"const TABLE_BUTTONS: .*?= \[(.*?)\];", bar_source, re.S).group(1)
assert re.findall(r'\["(\w+)",', own_table) == re.findall(r'data-table="(\w+)"', web_table), "Table bar order differs from the web app"
pairs = lambda text: [(emoji, name) for _, emoji, _, name in re.findall(r"""\[(["'])([^"'\]]+)\1, (["'])([a-z ]+)\3\]""", text)]
web_emoji = re.search(r"const EMOJI = \[(.*?)\];\r?\nconst emojiNames", read("cloud/web/app.js"), re.S).group(1)
own_emoji = re.search(r"const EMOJI: .*?= \[(.*?)\];\r?\nconst EMOJI_NAMES", bar_source, re.S).group(1)
assert pairs(own_emoji) == pairs(web_emoji) and len(pairs(web_emoji)) > 50, "The emoji set differs from the web app"

# Built as esbuild.config.mjs builds the plugin (the shared core asked for as /shared/..., the editor's own sheet as
# text), but with CodeMirror inside (Obsidian brings its own) and Obsidian's API from the stand-in. Into memory only:
# never main.js.
ENTRY = """export { createFormatBar } from './src/formatBar.ts';
export { createBodyEditor } from './cloud/web/editor-src/md-editor.mjs';
export { default as editorCss } from './cloud/web/editor.css';
"""
BUILD = r"""import { build } from 'esbuild';
import { join } from 'node:path';
const root = process.cwd();
const result = await build({
  stdin: { contents: ENTRY, resolveDir: root, sourcefile: 'entry.ts', loader: 'ts' },
  bundle: true, format: 'iife', globalName: 'FB', write: false, logLevel: 'error',
  alias: { obsidian: './scripts/obsidian-dom-stub.mjs' },
  loader: { '.css': 'text' },
  plugins: [{ name: 'shared-core', setup(b) { b.onResolve({ filter: /^\/shared\// }, (args) => ({ path: join(root, 'cloud', args.path) })); } }],
});
process.stdout.write(result.outputFiles[0].text);
""".replace("ENTRY", json.dumps(ENTRY))
bundle = subprocess.run(["node", "--input-type=module", "-"], input=BUILD, cwd=root, text=True, encoding="utf-8", capture_output=True, check=True).stdout
assert "createBodyEditor" in bundle and "EditorView" in bundle, "The bundle must hold the note editor and CodeMirror"
css = read("styles.css")

SETUP = """() => {
  window.store = new Map();
  window.notices = [];
  window.app = {
    keymap: { scopes: [], pushScope(scope) { this.scopes.push(scope); }, popScope(scope) { this.scopes = this.scopes.filter((own) => own !== scope); } },
    loadLocalStorage: (key) => (window.store.has(key) ? JSON.parse(window.store.get(key)) : null),
    saveLocalStorage: (key, value) => window.store.set(key, JSON.stringify(value)),
  };
  // The edit window's own key scope (Esc saves and closes there).
  window.windowScope = { keys: [] };
  // As src/edit.ts does (createEditor): the editor's own sheet as a constructed style sheet, the bar wired to the editor.
  const parent = document.querySelector('.modal-content');
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(FB.editorCss);
  window.body = '';
  window.editor = FB.createBodyEditor({
    parent, value: '', stylesheet: sheet,
    moveChecked: () => window.moveChecked === true,
    onChange: (text) => { window.body = text; },
    onState: (state) => window.bar?.show(state),
    isTableTool: (element) => window.bar?.owns(element) ?? false,
  });
  editor.element.classList.add('jotdrop-edit-editor');
  window.bar = FB.createFormatBar(app, editor, { parentScope: () => window.windowScope });
  editor.element.before(bar.element);
}"""
SHADOW_FOCUS = "(() => { const active = document.querySelector('.jotdrop-edit-editor').shadowRoot.activeElement; return active ? (active.className || active.tagName) : null; })()"
TEXT_BAR = ".jotdrop-format > .jotdrop-format-bar:not(.jotdrop-table-bar)"
TABLE_BAR = ".jotdrop-format > .jotdrop-table-bar"
LIST = "- [ ] milk\n- [ ] bread\n\t- [ ] rye\n- [ ] cheese\n- [x] tea\n- [x] jam"
FORMATS = ["Strikethrough", "Quote", "Code", "Dividing line"]
TABLE = "|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=sys.argv[1] if len(sys.argv) > 1 else "msedge")
    try:
        for width in (1024, 390):
            page = browser.new_page(viewport={"width": width, "height": 800})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/*", lambda route: route.abort())
            page.set_content("""<style>
                :root { --background-primary: white; --background-secondary: #f4f4f4; --text-normal: #222; --text-muted: #666;
                    --background-modifier-border: #888; --background-modifier-hover: #eee; --interactive-accent: #7b6cd9;
                    --text-selection: #aad5ff; --text-highlight-bg: #ffe37a; --text-accent: #7b6cd9; }
                * { box-sizing: border-box; } body { font: 16px Arial; margin: 20px; }
                </style><style>""" + css + """</style>
                <div class="modal-content"></div>""")
            page.add_script_tag(content=bundle)
            page.evaluate(SETUP)
            assert errors == [], errors
            # Obsidian's colours reach the editor in its shadow root through the custom properties in styles.css.
            assert page.locator(".jotdrop-edit-editor .cm-editor").evaluate("el => getComputedStyle(el).borderTopColor") == "rgb(136, 136, 136)"
            value = lambda: page.evaluate("editor.getValue()")

            def put(text, start, end=None):
                """A note with this text and selection; setValue starts a fresh history (it skips a text it already has)."""
                page.evaluate("""([text, start, end]) => {
                    if (editor.getValue() === text) editor.setValue(text + '.');
                    editor.setValue(text);
                    window.body = text;
                    editor.focus();
                    editor.setSelection(start, end);
                }""", [text, start, start if end is None else end])

            def button(command):
                return page.locator(f'{TEXT_BAR} [data-format="{command}"]')

            def table_button(command):
                return page.locator(f'{TABLE_BAR} [data-table="{command}"]')

            def history(row, step):
                return page.locator(f'{row} [data-history="{step}"]')

            def pressed(command):
                return button(command).get_attribute("aria-pressed")

            def cell(row, column):
                return page.locator(f'.jotdrop-edit-editor .jd-cell[data-row="{row}"][data-column="{column}"]')

            def check(expected, what):
                got = value()
                assert got == expected, f"{what}: {got!r} != {expected!r} at {width}px"
                assert page.evaluate("window.body") == got, f"{what}: the window's draft did not follow the editor"

            def one_step(before, what):
                """The last change is one step: the Undo button takes it back and is then off, Redo brings it again."""
                after = value()
                undo, redo = history(TEXT_BAR, "undo"), history(TEXT_BAR, "redo")
                assert undo.is_enabled() and redo.is_disabled(), f"{what}: Undo must be on and Redo off"
                undo.click()
                check(before, f"{what}, Undo")
                assert undo.is_disabled() and redo.is_enabled(), f"{what}: one Undo must take it all back"
                redo.click()
                check(after, f"{what}, Redo")

            def menu_labels():
                button("more").click()
                labels = page.locator(".menu .menu-item").all_inner_texts()
                page.evaluate("document.querySelectorAll('.menu').forEach((menu) => menu.remove())")
                return labels

            def choose(label):
                button("more").click()
                page.locator(".menu").get_by_role("button", name=label, exact=True).click()

            # Buttons: one replacement from the shared core each, one step for Undo; the codes stay in the text.
            put("hello world", 6, 11)
            assert history(TEXT_BAR, "undo").is_disabled() and history(TEXT_BAR, "redo").is_disabled(), "Nothing to undo or redo yet"
            button("bold").click()
            check("hello **world**", "Bold on a selection")
            assert pressed("bold") == "true", "Bold must show as on"
            looks = page.evaluate("""(selector) => { const style = getComputedStyle(document.querySelector(selector));
                return [style.borderTopWidth, style.boxShadow]; }""", f'{TEXT_BAR} [data-format="bold"]')
            assert looks[0] == "2px" and "inset" in looks[1], f"On must be a shape, not only a color: {looks}"
            one_step("hello world", "Bold")
            page.keyboard.press("Control+z")
            check("hello world", "Ctrl+Z after Bold")
            assert pressed("bold") == "false", "The bar follows Ctrl+Z"
            put("hello **world**", 10)
            assert pressed("bold") == "true"
            page.keyboard.press("Home")
            assert pressed("bold") == "false", "Off when the caret leaves the bold text"
            # Ctrl+B and Ctrl+I are the editor's own keys now (the old bar caught them on the text box).
            put("hello world", 2)
            page.keyboard.press("Control+b")
            check("**hello** world", "Ctrl+B in a word")
            one_step("hello world", "Ctrl+B")
            put("hello world", 8)
            page.keyboard.press("Control+i")
            check("hello *world*", "Ctrl+I in a word")
            put("Line", 0)
            button("heading").click()
            check("## Line", "Heading")
            assert pressed("heading") == "true"
            one_step("Line", "Heading")
            for expected in ("### Line", "Line"):
                button("heading").click()
                check(expected, "Heading cycles and never writes '# ' (the title)")
            put("a\nb", 0, 3)
            button("bullet").click()
            check("- a\n- b", "Bulleted list")
            one_step("a\nb", "Bulleted list")
            put("a\nb", 0, 3)
            button("ordered").click()
            check("1. a\n2. b", "Numbered list")
            one_step("a\nb", "Numbered list")
            put("- item", 3)
            button("checklist").click()
            check("- [ ] item", "Checklist")
            assert pressed("checklist") == "true"
            one_step("- item", "Checklist")
            button("checklist").click()
            check("- [x] item", "Checklist ticks")
            # With "Move checked items to the bottom" the Checklist button ticks and moves the task, in one step.
            page.evaluate("window.moveChecked = true")
            put("- [ ] a\n- [ ] b", 3)
            button("checklist").click()
            check("- [ ] b\n- [x] a", "Checklist with Move checked items to the bottom")
            one_step("- [ ] a\n- [ ] b", "Checklist with Move checked items to the bottom")
            page.evaluate("window.moveChecked = false")
            put("- a\n- b", 5)
            button("indent").click()
            check("- a\n\t- b", "Indent")
            one_step("- a\n- b", "Indent")
            button("outdent").click()
            check("- a\n- b", "Outdent")
            put("x y", 0, 1)
            button("highlight").click()
            check("==x== y", "Highlight")
            one_step("x y", "Highlight")
            put("```\ncode\n```", 5)
            button("bold").click()
            check("```\ncode\n```", "Nothing in a code block")
            assert history(TEXT_BAR, "undo").is_disabled(), "Nothing happened, so nothing to undo"

            # More: the four formats always; the five list actions only where they would change something.
            put("word", 0, 4)
            assert menu_labels() == FORMATS
            assert page.locator(".menu-separator").count() == 0
            choose("Strikethrough")
            check("~~word~~", "Strikethrough from More")
            one_step("word", "Strikethrough")
            put(LIST, LIST.index("bread"))
            button("more").click()
            assert page.locator(".menu .menu-item").all_inner_texts() == FORMATS + ["Move up", "Move down", "Delete item", "Uncheck all items", "Delete checked items"]
            assert page.locator(".menu .menu-separator").count() == 1, "A line between the formats and the list actions"
            page.locator(".menu").get_by_role("button", name="Move down", exact=True).click()
            moved = "- [ ] milk\n- [ ] cheese\n- [ ] bread\n\t- [ ] rye\n- [x] tea\n- [x] jam"
            check(moved, "Move down")
            one_step(LIST, "Move down")
            # Redo puts the caret where CodeMirror's history puts it; the item to move up is "bread" again.
            page.evaluate("(at) => editor.setSelection(at)", moved.index("bread"))
            choose("Move up")
            check(LIST, "Move up")
            choose("Delete checked items")
            check("- [ ] milk\n- [ ] bread\n\t- [ ] rye\n- [ ] cheese", "Delete checked items")
            assert page.evaluate("notices.at(-1)") == "2 checked items deleted"
            page.keyboard.press("Control+z")
            check(LIST, "A menu action is one step")
            choose("Uncheck all items")
            check("- [ ] milk\n- [ ] bread\n\t- [ ] rye\n- [ ] cheese\n- [ ] tea\n- [ ] jam", "Uncheck all items")
            assert page.evaluate("notices.at(-1)") == "All items unchecked"
            choose("Delete item")
            assert "bread" not in value() and "rye" not in value(), value()
            assert page.evaluate("notices.at(-1)") == "Item and 1 sub-item deleted"
            put(LIST, 3)
            assert menu_labels() == FORMATS + ["Move down", "Delete item", "Uncheck all items", "Delete checked items"], "The first item cannot go up"
            put("- [ ] a\n- [ ] b", 3)
            assert menu_labels() == FORMATS + ["Move down", "Delete item"], "Nothing ticked: nothing to uncheck or delete"

            # Table: a grid in the text. The button inserts a table and the first cell is ready; the table bar stands in
            # the text bar's place while a cell has the focus; every cell goes into the text.
            put("", 0)
            button("table").click()
            check(TABLE, "Insert table")
            page.wait_for_function(f"{SHADOW_FOCUS} === 'jd-cell-input'")
            assert page.locator(TABLE_BAR).is_visible() and page.locator(TEXT_BAR).is_hidden(), "The table bar in a cell"
            for text in ("Name", "Qty", "Note", "Milk"):
                page.keyboard.type(text)
                if text != "Milk":
                    page.keyboard.press("Tab")
            table_button("addRow").click()
            check("| Name | Qty | Note |\n| --- | --- | --- |\n| Milk |  |  |\n|  |  |  |\n|  |  |  |", "Cells and + Row")
            # Undo and Redo in the table bar: what was typed in the open cell goes back, and the table bar stays.
            before = value()
            cell(1, 1).click()
            page.keyboard.type("9")
            undo, redo = history(TABLE_BAR, "undo"), history(TABLE_BAR, "redo")
            assert undo.is_enabled()
            undo.click()
            check(before, "Undo in a cell")
            page.wait_for_timeout(150)
            assert page.locator(TABLE_BAR).is_visible(), "The table bar stays after Undo in a cell"
            redo.click()
            assert "| Milk | 9 |" in value(), value()
            undo.click()
            check(before, "Undo in a cell, again")
            # Alignment rewrites the delimiter line; formatting goes inside a cell.
            cell(0, 1).click()
            table_button("alignCenter").click()
            assert value().split("\n")[1] == "| --- | :---: | --- |", value()
            assert page.locator(f'{TABLE_BAR} [data-table="bold"]').get_attribute("aria-pressed") == "false"
            cell(1, 0).click()
            page.keyboard.press("Control+a")
            table_button("bold").click()
            assert table_button("bold").get_attribute("aria-pressed") == "true", "Bold must show as on in a cell"
            page.keyboard.press("Tab")
            assert value().split("\n")[2] == "| **Milk** |  |  |", value()
            # Escape gives the open cell back as it was; the editor uses the key, so the window must leave it alone.
            cell(2, 0).click()
            page.keyboard.type("zzz")
            assert page.evaluate("editor.usesEscape()"), "An open cell uses Escape"
            page.keyboard.press("Escape")
            assert "zzz" not in value() and value().startswith("| Name | Qty | Note |"), value()
            assert not page.evaluate("editor.usesEscape()"), "Once the cell is closed, Escape is the window's again"
            # A table between text has no strips; at the end of the text a strip adds a line under it.
            put("before\n\nafter", 7)
            button("table").click()
            check("before\n\n" + TABLE + "\n\nafter", "Insert table between text")
            assert page.locator(".jotdrop-edit-editor .jd-grid-strip:visible").count() == 0, "No strips in the middle of the text"
            put("start", 5)
            button("table").click()
            page.locator(".jotdrop-edit-editor .jd-grid-strip-after").click()
            page.keyboard.type("end")
            assert value().startswith("start\n\n|  |") and value().endswith("|\n\nend"), value()

            # Delete table asks first: Cancel keeps the table, only "Delete table" in the question takes it away, and one
            # Undo brings it back. While the question is open, the table is still the one that is meant.
            table = "Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nTotal"
            put(table, 0)
            cell(1, 0).click()
            table_button("deleteTable").click()
            assert page.locator(".modal").is_visible() and "Delete this table from the note?" in page.locator(".modal").inner_text()
            page.wait_for_timeout(150)
            assert page.locator(TABLE_BAR).is_visible(), "The table bar stays while the question is open"
            page.locator(".jotdrop-confirm-cancel").click()
            assert page.locator(".modal-container").count() == 0, "Cancel closes the question"
            page.wait_for_timeout(150)
            check(table, "Cancel keeps the table")
            cell(1, 0).click()
            table_button("deleteTable").click()
            page.wait_for_timeout(150)
            page.locator(".jotdrop-confirm-ok").click()
            assert page.locator(".modal-container").count() == 0
            check("Intro\n\nTotal", "Delete table")
            page.wait_for_timeout(150)
            assert page.locator(TEXT_BAR).is_visible() and page.locator(TABLE_BAR).is_hidden(), "The text bar is back"
            one_step(table, "Delete table")

            # Emoji: one insertion at the caret, one step; typing goes on after it; the last used come first next time;
            # Esc closes the panel first, in a key scope above the window's own (whose Esc saves and closes).
            put("hi ", 3)
            button("emoji").click()
            assert page.locator(".jotdrop-emoji-panel").is_visible()
            assert button("emoji").get_attribute("aria-expanded") == "true"
            page.locator('.jotdrop-emoji-panel button[data-emoji="👍"]').click()
            check("hi 👍", "Emoji")
            assert not page.locator(".jotdrop-emoji-panel").is_visible() and button("emoji").get_attribute("aria-expanded") == "false"
            one_step("hi ", "Emoji")
            page.keyboard.type("!")
            check("hi 👍!", "Typing goes on after the emoji")
            button("emoji").click()
            assert page.locator(".jotdrop-emoji-panel h3").first.inner_text() == "Recently used"
            assert page.evaluate("app.keymap.scopes.length") == 1
            assert page.evaluate("app.keymap.scopes[0].parent === windowScope"), "The panel's scope sits above the window's"
            page.evaluate("app.keymap.scopes[0].keys.find((key) => key.key === 'Escape').handler()")
            assert not page.locator(".jotdrop-emoji-panel").is_visible() and page.evaluate("app.keymap.scopes.length") == 0
            assert page.evaluate(SHADOW_FOCUS) is not None, "After Esc the text has the focus again"
            # In a table cell the emoji goes into that cell.
            put("| a | b |\n| --- | --- |\n| 1 | 2 |", 0)
            button("emoji").click()
            cell(1, 1).click()
            assert page.locator(TABLE_BAR).is_visible() and page.locator(".jotdrop-emoji-panel").is_visible()
            page.locator('.jotdrop-emoji-panel button[data-emoji="👍"]').first.click()
            assert page.evaluate(SHADOW_FOCUS) == "jd-cell-input", "The cell keeps the focus"
            page.keyboard.press("Tab")
            assert value().split("\n")[2] in ("| 1 | 👍2 |", "| 1 | 2👍 |"), value()

            # Dragging an item: the editor uses Escape while the item is on its way; Escape puts it back.
            put("- [ ] one\n- [ ] two\n- [ ] three", 0)
            line = page.locator(".jotdrop-edit-editor .cm-line", has_text="one")
            grip, own, three = line.locator(".cm-jd-grip").bounding_box(), line.bounding_box(), page.locator(".jotdrop-edit-editor .cm-line", has_text="three").bounding_box()
            x = grip["x"] + grip["width"] / 2
            page.mouse.move(x, own["y"] + min(own["height"] / 2, 12))
            page.mouse.down()
            page.mouse.move(x, three["y"] + three["height"] / 2, steps=12)
            page.wait_for_timeout(300)
            assert page.evaluate("editor.usesEscape()"), "An item on its way uses Escape"
            page.keyboard.press("Escape")
            page.mouse.up()
            page.wait_for_timeout(200)
            check("- [ ] one\n- [ ] two\n- [ ] three", "Escape puts the item back")
            assert not page.evaluate("editor.usesEscape()")

            # Narrow: the bar scrolls in its own row, the page never sideways.
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"Page scrolls sideways at {width}px"
            assert page.evaluate("getComputedStyle(document.querySelector('.jotdrop-format-bar')).overflowX") == "auto"
            assert errors == [], errors

            # Cleaned up: no bar, and no key scope of an emoji panel left open; then the editor goes too.
            put("abc", 1)
            button("emoji").click()
            page.evaluate("bar.destroy()")
            assert page.locator(".jotdrop-format").count() == 0 and page.evaluate("app.keymap.scopes.length") == 0
            page.evaluate("editor.destroy()")
            assert page.locator(".jd-editor-host").count() == 0
            page.close()
    finally:
        browser.close()
print("format bar browser checks passed")
