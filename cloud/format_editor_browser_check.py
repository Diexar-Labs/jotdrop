"""Run: python cloud/format_editor_browser_check.py [msedge|chrome|firefox|webkit]. Synthetic check of the formatted note
editor (design opmaak-editor, phase 2): the buttons, signs hidden except at the caret, the Markdown switch, tables as an
editable grid, emoji, a wide table on a phone, the strict CSP (no violations), the plain text box as a safety net, and
that opening and closing a note without an edit changes nothing."""
import itertools
import os
import sys
from pathlib import Path
sys.dont_write_bytecode = True
from browser_check import body_editor, body_has_focus, body_text, fill_body, main

ROOT = Path(__file__).resolve().parent
FIXTURES = ROOT / "shared" / "fixtures" / "format"
# Screenshots for a person to look at, when JOTDROP_SHOTS names a folder.
SHOTS = os.environ.get("JOTDROP_SHOTS")
CSP_LISTENER = "document.addEventListener('securitypolicyviolation', (event) => { (window.__csp ||= []).push(`${event.violatedDirective} ${event.blockedURI} ${event.sample} ${event.sourceFile}:${event.lineNumber}:${event.columnNumber}`); }, true);"
SHADOW_FOCUS = "(() => { const host = document.querySelector('#note-editor .jd-editor-host'); const active = host?.shadowRoot?.activeElement; return active ? (active.className || active.tagName) : null; })()"


def body_part(text):
    """What the note's text box shows of a whole note file: no front matter, no # title line."""
    if text.startswith("---\n"):
        text = text[text.index("\n---\n", 4) + 5:]
    if text.startswith("# "):
        text = text.split("\n", 1)[1]
        if text.startswith("\n"):
            text = text[1:]
    return text


def sign_in(page, url, token):
    page.goto(url, wait_until="networkidle")
    page.locator("#show-connect").click()
    page.locator("#access-code").fill(token)
    for field in ["#new-password", "#confirm-password"]:
        page.locator(field).fill("synthetic format passphrase")
    page.locator('#connect-form button[type="submit"]').click()
    page.locator("#recovery-saved").check()
    page.locator("#finish-recovery").click()
    synced(page)


def synced(page):
    page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()


def new_context(browser, **options):
    context = browser.new_context(viewport={"width": 1200, "height": 900}, **options)
    # This check is about the formatted editor, the default for new viewers.
    context.add_init_script("try { localStorage.setItem('jotdrop-editor-mode', 'simple'); } catch {}")
    context.add_init_script(CSP_LISTENER)
    return context


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(Path(SHOTS) / f"{name}.png"))


def visible_text(page):
    """What the editor shows: signs are always hidden (also at the caret and in a selection)."""
    return page.locator("#note-editor .cm-content").inner_text()


def button(page, name):
    return page.locator(f'#format-bar [data-format="{name}"]')


def table_button(page, name):
    return page.locator(f'#table-bar [data-table="{name}"]')


def bullet_lefts(page):
    return page.locator("#note-editor .cm-jd-bullet").evaluate_all("dots => dots.map((dot) => dot.getBoundingClientRect().left)")


def check_levels(page):
    """Lists in levels (design kaarten-en-lijsten, part 7): Tab, Shift+Tab, the two buttons, Ctrl+] and Ctrl+[, Enter on
    an empty sub-item, the indent hidden and shown as a margin, Tab off a list and after Ctrl+M leaving the text, and
    with "Move checked items to the bottom" on a tick in the editor moving the task."""
    fill_body(page, "- milk\n- eggs")
    page.keyboard.press("Control+End")
    page.keyboard.press("Tab")
    assert body_text(page) == "- milk\n\t- eggs", repr(body_text(page))
    assert body_has_focus(page)
    # The tab itself is not shown; the level is a margin of about 1.5 em.
    assert "\t" not in visible_text(page) and page.locator("#note-editor .cm-line.cm-jd-l1").count() == 1
    lefts = bullet_lefts(page)
    assert 18 < lefts[1] - lefts[0] < 32, lefts
    shot(page, "levels")
    # Enter on a sub-item goes on on its level; on an empty sub-item it goes one level back, then the sign goes.
    page.keyboard.press("Enter")
    page.keyboard.type("bread")
    assert body_text(page) == "- milk\n\t- eggs\n\t- bread", repr(body_text(page))
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    assert body_text(page) == "- milk\n\t- eggs\n\t- bread\n- ", repr(body_text(page))
    page.keyboard.press("Enter")
    assert body_text(page) == "- milk\n\t- eggs\n\t- bread\n", repr(body_text(page))
    # The buttons, Shift+Tab, and Ctrl+] (an item takes its sub-items along).
    page.keyboard.press("Control+Home")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("End")
    button(page, "outdent").click()
    # "bread" was a sibling of "eggs" and is now its sub-item, as in every Markdown editor.
    assert body_text(page) == "- milk\n- eggs\n\t- bread\n", repr(body_text(page))
    button(page, "indent").click()
    assert body_text(page) == "- milk\n\t- eggs\n\t\t- bread\n", repr(body_text(page))
    page.keyboard.press("Shift+Tab")
    assert body_text(page) == "- milk\n- eggs\n\t- bread\n" and body_has_focus(page), repr(body_text(page))
    page.keyboard.press("Control+]")
    assert body_text(page) == "- milk\n\t- eggs\n\t\t- bread\n", repr(body_text(page))
    page.keyboard.press("Control+[")
    assert body_text(page) == "- milk\n- eggs\n\t- bread\n", repr(body_text(page))
    # Backspace at the start of a sub-item's words joins it with the line above, as in Keep; it does not go a level
    # back first (design checklists-77-v3, 4.3).
    page.keyboard.press("ArrowDown")
    page.keyboard.press("End")
    for _ in range(len("bread")):
        page.keyboard.press("Backspace")
    assert body_text(page) == "- milk\n- eggs\n\t- \n", repr(body_text(page))
    page.keyboard.press("Backspace")
    assert body_text(page) == "- milk\n- eggs\n", repr(body_text(page))
    # The first item cannot go in, but Tab stays in the text on a list line.
    page.keyboard.press("Control+Home")
    page.keyboard.press("Tab")
    assert body_text(page) == "- milk\n- eggs\n" and body_has_focus(page), repr(body_text(page))
    # Ctrl+] off a list does nothing (CodeMirror's own would put two spaces before the line).
    fill_body(page, "plain")
    page.keyboard.press("Control+]")
    assert body_text(page) == "plain", repr(body_text(page))
    # Off a list Tab leaves the text, as before; on a list Ctrl+M first lets it leave.
    page.keyboard.press("Tab")
    assert not body_has_focus(page)
    fill_body(page, "- a\n- b")
    page.keyboard.press("Control+End")
    page.keyboard.press("Control+m")
    page.keyboard.press("Tab")
    assert not body_has_focus(page) and body_text(page) == "- a\n- b", repr(body_text(page))
    body_editor(page).click()
    page.keyboard.press("Control+m")
    page.keyboard.press("Control+End")
    page.keyboard.press("Tab")
    assert body_text(page) == "- a\n\t- b", repr(body_text(page))
    # The Checklist button on an indented bullet gives it a box, no second sign.
    button(page, "checklist").click()
    assert body_text(page) == "- a\n\t- [ ] b", repr(body_text(page))

    # With "Move checked items to the bottom" on (it sits in the page's header, so the editor closes first).
    page.keyboard.press("Escape")
    page.locator("#editor").wait_for(state="hidden")
    page.locator("#move-checked").click()
    assert page.locator("#move-checked").get_attribute("aria-pressed") == "true"
    page.locator("#new-note").click()
    fill_body(page, "- [ ] one\n- [ ] two\n- [ ] three")
    page.keyboard.press("Control+End")
    page.locator("#note-editor .cm-jd-box").first.click()
    assert body_text(page) == "- [ ] two\n- [ ] three\n- [x] one", repr(body_text(page))
    # Ctrl+Z gives back the tick and the move in one step.
    page.keyboard.press("Control+z")
    assert body_text(page) == "- [ ] one\n- [ ] two\n- [ ] three", repr(body_text(page))
    # The caret stays in its own text: after a tick, typing goes on after "three".
    page.keyboard.press("Control+End")
    page.locator("#note-editor .cm-jd-box").first.click()
    page.keyboard.type("!")
    assert body_text(page) == "- [ ] two\n- [ ] three!\n- [x] one", repr(body_text(page))
    fill_body(page, "- [ ] one\n- [ ] two\n- [ ] three")
    # The Checklist button on a task ticks and moves it, the caret goes along.
    page.keyboard.press("Control+Home")
    button(page, "checklist").click()
    assert body_text(page) == "- [ ] two\n- [ ] three\n- [x] one", repr(body_text(page))
    button(page, "checklist").click()
    assert body_text(page) == "- [ ] two\n- [ ] three\n- [ ] one", repr(body_text(page))
    page.keyboard.press("Escape")
    page.locator("#editor").wait_for(state="hidden")
    page.locator("#move-checked").click()
    assert page.locator("#move-checked").get_attribute("aria-pressed") == "false"
    page.locator("#new-note").click()
    body_editor(page)
    # The rest of the check goes on in a note with the same title as before.
    page.locator("#note-title").fill("Formatting")


def check_item_backspace(page):
    """Backspace right behind the sign of a list item, or in front of it (design checklists-77-v3, 4.3): the item joins
    the line above it, an empty one is gone, the first line of a list only loses its sign. One key is one step for Undo,
    and no half sign ever shows. In the Markdown view Backspace takes what is there to see."""
    def before_words(count):
        page.keyboard.press("Control+End")
        for _ in range(count):
            page.keyboard.press("ArrowLeft")

    # An empty task under a task is gone in one key (it took seven), the caret behind the words above.
    fill_body(page, "- [ ] Milk\n- [ ] ")
    page.keyboard.press("Control+End")
    page.keyboard.press("Backspace")
    assert body_text(page) == "- [ ] Milk", repr(body_text(page))
    page.keyboard.type("!")
    assert body_text(page) == "- [ ] Milk!", repr(body_text(page))
    # A task with words joins the task above, the caret between the words; no `[ ]` comes in sight.
    fill_body(page, "- [ ] Milk\n- [x] Bread")
    before_words(len("Bread"))
    page.keyboard.press("Backspace")
    assert body_text(page) == "- [ ] MilkBread" and "[" not in visible_text(page), repr(body_text(page))
    assert page.locator("#note-editor .cm-jd-box").count() == 1
    # One step for Undo: the task is back, Redo joins it again with the caret between the words, and after Undo the
    # caret stands behind the box again.
    page.keyboard.press("Control+z")
    assert body_text(page) == "- [ ] Milk\n- [x] Bread", repr(body_text(page))
    page.keyboard.press("Control+y")
    assert body_text(page) == "- [ ] MilkBread", repr(body_text(page))
    page.keyboard.type(" ")
    assert body_text(page) == "- [ ] Milk Bread", repr(body_text(page))
    page.keyboard.press("Control+z")
    page.keyboard.press("Control+z")
    assert body_text(page) == "- [ ] Milk\n- [x] Bread", repr(body_text(page))
    page.keyboard.type("x")
    assert body_text(page) == "- [ ] Milk\n- [x] xBread", repr(body_text(page))
    # The caret in front of the box does the same as right behind it.
    fill_body(page, "- [ ] Milk\n- [ ] Bread")
    page.keyboard.press("Control+End")
    page.keyboard.press("Home")
    page.keyboard.press("Backspace")
    assert body_text(page) == "- [ ] MilkBread", repr(body_text(page))
    # A sub-task joins its main task; a bullet and a numbered line join too, and the numbers after it stay.
    fill_body(page, "- [ ] Greens\n\t- [ ] Kale")
    before_words(len("Kale"))
    page.keyboard.press("Backspace")
    assert body_text(page) == "- [ ] GreensKale", repr(body_text(page))
    fill_body(page, "- Milk\n- Bread")
    before_words(len("Bread"))
    page.keyboard.press("Backspace")
    assert body_text(page) == "- MilkBread", repr(body_text(page))
    fill_body(page, "1. Milk\n2. Bread\n3. Eggs")
    page.keyboard.press("Control+Home")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("End")
    for _ in range(len("Bread")):
        page.keyboard.press("ArrowLeft")
    page.keyboard.press("Backspace")
    assert body_text(page) == "1. MilkBread\n3. Eggs", repr(body_text(page))
    # The first line of a list only loses its sign: the task does not end up behind the heading. The next Backspace is
    # an ordinary one.
    fill_body(page, "## List\n- [ ] Bread")
    before_words(len("Bread"))
    page.keyboard.press("Backspace")
    assert body_text(page) == "## List\nBread" and page.locator("#note-editor .cm-jd-box").count() == 0, repr(body_text(page))
    page.keyboard.type("x")
    assert body_text(page) == "## List\nxBread", repr(body_text(page))
    page.keyboard.press("Backspace")
    page.keyboard.press("Backspace")
    assert body_text(page) == "## ListBread", repr(body_text(page))
    # Holding Backspace from the end of a task: its words go, it joins, and the line above goes on. Never half a sign.
    fill_body(page, "- [ ] Milk\n- [ ] ab")
    page.keyboard.press("Control+End")
    seen = []
    for _ in range(5):
        page.keyboard.press("Backspace")
        seen.append(body_text(page))
    assert seen == ["- [ ] Milk\n- [ ] a", "- [ ] Milk\n- [ ] ", "- [ ] Milk", "- [ ] Mil", "- [ ] Mi"], seen
    # In the Markdown view the signs are text: Backspace takes one of them.
    fill_body(page, "- [ ] Milk\n- [ ] ")
    page.locator("#markdown-mode").click()
    raw = page.locator("#note-content")
    raw.press("Control+End")
    raw.press("Backspace")
    assert raw.input_value().endswith("- [ ] Milk\n- [ ]"), repr(raw.input_value())
    page.locator("#markdown-mode").click()
    assert body_text(page) == "- [ ] Milk\n- [ ]", repr(body_text(page))


def check_beside_sign(page):
    """The caret never stands in front of the hidden sign of a line, or in it: typing there broke the sign (`X- [ ] milk`,
    a task without a box). Every way to the start of a line ends at its words, and one step further to the left is the
    end of the line above. A number is text to see, so there Home goes to the words first and then in front of it."""
    lines = page.locator("#note-editor .cm-content .cm-line")
    wrong = []

    def press(keys):
        for key in keys:
            page.keyboard.type(key[1:]) if key.startswith("=") else page.keyboard.press(key)

    def case(name, source, line, keys, expected):
        fill_body(page, source)
        if line is not None:
            lines.nth(line).click()
            page.keyboard.press("End")
        press(keys)
        if body_text(page) != expected:
            wrong.append((name, keys, body_text(page), expected))

    for sign in ("- [ ] ", "- [x] ", "\t- [ ] ", "- ", "## ", "> ", "- [ ] **", "1. "):
        close = "**" if sign.endswith("**") else ""
        base = "- [ ] bread\n" if sign.startswith("\t") else "above\n"
        text, at = f"{base}{sign}milk{close}\n\nunder", base.count("\n")
        # Signs of bold text in front of the words: the caret stands before them, which looks the same.
        front = sign[:-2] if close else sign
        typed = f"{base}{front}X{'**' if close else ''}milk{close}\n\nunder"
        case(sign, text, at, ["Home", "=X"], typed)
        case(sign, text, at, ["Shift+Home", "=X"], f"{base}{front}X\n\nunder")
        case(sign, text, at, ["Shift+Home", "Delete"], f"{base}{front}\n\nunder")
        case(sign, text, at - 1, ["Home", "ArrowDown", "Home", "=X"], typed)
        if sign == "1. ":
            case(sign, text, at, ["Home", "Home", "=X"], f"{base}X1. milk\n\nunder")
            case(sign, text, at, ["Home", "Home", "Home", "=X"], typed)
            case(sign, text, at, ["Home", "ArrowLeft", "ArrowLeft", "=2"], f"{base}12. milk\n\nunder")
            case(sign, text, at, ["Home", "Home", "Delete", "=2"], f"{base}2. milk\n\nunder")
            continue
        above = base[:-1]
        case(sign, text, at, ["Home", "Home", "=X"], typed)
        case(sign, text, at, ["Home", "ArrowLeft", "=X"], f"{above}X\n{sign}milk{close}\n\nunder")
        case(sign, text, at, ["Home", "Shift+ArrowLeft", "=X"], f"{above}X{'**' if close else ''}milk{close}\n\nunder")
        case(sign, text, at - 1, ["ArrowRight", "=X"], typed)
        case(sign, text, at + 1, ["ArrowUp", "=X"], typed)
        if not close:
            case(sign, text, at, ["Home", "Delete", "=X"], typed.replace("Xm", "X"))
            case(sign, text, at, ["Control+ArrowLeft", "Control+ArrowLeft", "=X"], text.replace(above, f"- [ ] X{above[6:]}" if above.startswith("- ") else f"X{above}"))
    # A numbered line in a level: its indent is out of sight, so the caret stays behind that.
    case("number in a level", "- a\n\t1. milk", 1, ["Home", "Home", "=X"], "- a\n\tX1. milk")

    # The first line: to the very start, and to the left of its words there is nothing.
    first = "- [ ] milk\n- [ ] eggs"
    case("first line", first, 1, ["Control+Home", "=X"], "- [ ] Xmilk\n- [ ] eggs")
    case("first line", first, 0, ["Home", "ArrowLeft", "ArrowLeft", "Shift+ArrowLeft", "=X"], "- [ ] Xmilk\n- [ ] eggs")
    # Words from right to left stand with their last letter next to the sign: arrow left goes on from there too.
    arabic = "- [ ] \u0645\u0631\u062d\u0628\u0627"
    fill_body(page, f"above\n{arabic}")
    lines.nth(1).click()
    press(["Home"] + ["ArrowLeft"] * 7 + ["=X"])
    if not body_text(page).endswith(f"\n{arabic}") or "X" not in body_text(page).split("\n")[0]:
        wrong.append(("words from right to left", ascii(body_text(page))))
    # A selection over more lines, and one of whole lines or of the whole note, stay what they are.
    case("over two lines", first, 1, ["Shift+ArrowLeft"] * 5 + ["Delete"], "- [ ] milk")
    case("whole note", "- [ ] milk", 0, ["ControlOrMeta+a", "Delete"], "")
    fill_body(page, first)
    lines.nth(0).click(click_count=3)
    page.keyboard.press("Delete")
    if body_text(page) != "- [ ] eggs":
        wrong.append(("three clicks", body_text(page)))
    # Down through the tasks and back up: the caret keeps its place on the line, at the start and further on.
    three = "abcdef\n- [ ] abcdef\n- [ ] abcdef\nabcdef"
    case("down", three, 0, ["Home"] + ["ArrowDown"] * 3 + ["=X"], three[:-6] + "Xabcdef")
    case("up", three, 3, ["Home"] + ["ArrowUp"] * 3 + ["=X"], "X" + three)
    # Enter in front of a heading or a quote makes an empty line above it; behind an empty one it goes on under it.
    # In front of ticked words the tick stays with the words; the new empty task above them is open.
    for sign, kept in (("## ", ""), ("> ", ""), ("- [ ] ", "- [ ] "), ("- ", "- "), ("- [x] ", "- [ ] ")):
        case(f"Enter {sign}", f"above\n{sign}milk", 1, ["Home", "Enter", "=X"], f"above\n{kept}\n{sign}Xmilk")
        case(f"Enter and Undo {sign}", f"above\n{sign}milk", 1, ["Home", "Enter", "ControlOrMeta+z"], f"above\n{sign}milk")
    ticked = "- [x] milk\n- [ ] eggs"
    case("Enter ticked sub-task", "- [ ] a\n\t- [x] milk\n- [ ] b", 1, ["Home", "Enter", "=X"], "- [ ] a\n\t- [ ] \n\t- [x] Xmilk\n- [ ] b")
    case("Enter ticked bold", "- [x] **milk**\n- [ ] eggs", 0, ["Home", "Enter"], "- [ ] \n- [x] **milk**\n- [ ] eggs")
    case("Enter in ticked words", ticked, 0, ["Home", "ArrowRight", "ArrowRight", "Enter", "=X"], "- [x] mi\n- [ ] Xlk\n- [ ] eggs")
    # Letters chosen from the start of the words go, and the rest keeps its box.
    case("Enter over ticked letters", ticked, 0, ["Home", "Shift+ArrowRight", "Shift+ArrowRight", "Enter", "=X"], "- [ ] \n- [x] Xlk\n- [ ] eggs")
    case("Enter over ticked letters and Undo", ticked, 0, ["Home", "Shift+ArrowRight", "Shift+ArrowRight", "Enter", "ControlOrMeta+z"], ticked)
    # Backspace right after that Enter gives the task back with its tick, as one step of its own for Undo.
    split = "- [ ] \n- [x] milk\n- [ ] eggs"
    case("Enter and Backspace ticked", ticked, 0, ["Home", "Enter", "Backspace"], ticked)
    case("Enter, Backspace and a letter", ticked, 0, ["Home", "Enter", "Backspace", "=X"], "- [x] Xmilk\n- [ ] eggs")
    case("Enter, Backspace and Undo", ticked, 0, ["Home", "Enter", "Backspace", "ControlOrMeta+z"], split)
    case("Enter, Backspace and two times Undo", ticked, 0, ["Home", "Enter", "Backspace", "ControlOrMeta+z", "ControlOrMeta+z"], ticked)
    case("Enter, Backspace, Undo and Redo", ticked, 0, ["Home", "Enter", "Backspace", "ControlOrMeta+z", "ControlOrMeta+Shift+z"], ticked)
    for name, source, line in (("sub-task", "- [ ] a\n\t- [x] milk\n- [ ] b", 1), ("bold", "- [x] **milk**\n- [ ] eggs", 0)):
        case(f"Enter and Backspace ticked {name}", source, line, ["Home", "Enter", "Backspace"], source)
    # With words in the line above that line keeps its own box, as before; an empty ticked task does too.
    case("Backspace ticked under words", "- [ ] eggs\n- [x] milk", 1, ["Home", "Backspace", "=X"], "- [ ] eggsXmilk")
    case("Backspace open under an empty ticked task", "- [x] \n- [ ] milk", 1, ["Home", "Backspace", "=X"], "- [x] Xmilk")
    case("Enter bold heading", "## **milk**", 0, ["Home", "ArrowRight", "ArrowLeft", "Enter"], "\n## **milk**")
    case("Enter empty heading", "above\n## ", 1, ["Enter", "=X"], "above\n## \nX")
    # What only looks like a sign: in a code block the caret goes where it always went.
    case("code", "```\n- [ ] milk\n```", 1, ["Home", "=X"], "```\nX- [ ] milk\n```")
    # Delete on the empty line above a task leaves the caret at the task: behind its box.
    case("line above gone", "above\n\n- [ ] milk", 1, ["Delete", "=X"], "above\n- [ ] Xmilk")
    # A click in the gap between the box and the first word.
    fill_body(page, "above\n- [ ] milk")
    box = page.locator("#note-editor .cm-jd-box").bounding_box()
    page.mouse.click(box["x"] + box["width"] + 0.5, box["y"] + box["height"] / 2)
    page.keyboard.type("X")
    if body_text(page) != "above\n- [ ] Xmilk":
        wrong.append(("click behind the box", body_text(page)))
    # A long task over more rows: Home goes to the start of the row, a second one to the start of the words.
    words = " ".join(f"word{number}" for number in range(60))
    for sign in ("", "- [ ] ", "- ", "1. ", "> "):
        fill_body(page, f"above\n\n{sign}{words}")
        page.keyboard.press("Control+End")
        page.keyboard.press("Home")
        page.keyboard.type("X")
        row = body_text(page).split("\n")[-1]
        if not row.startswith(f"{sign}word0 ") or " Xword" not in row:
            wrong.append((f"row of a long line {sign}", row[:24], row[-40:]))
        page.keyboard.press("Home")
        page.keyboard.press("Home")
        page.keyboard.type("Y")
        if not body_text(page).split("\n")[-1].startswith(f"{sign}Yword0 "):
            wrong.append((f"start of a long line {sign}", body_text(page).split("\n")[-1][:24]))
    # A note that opens with a task on its first line: the keyboard goes straight to its words.
    fill_body(page, "- [ ] milk")
    page.locator("#markdown-mode").click()
    page.locator("#note-content").fill("# Formatting\n\n- [ ] eggs")
    page.locator("#markdown-mode").click()
    page.locator("#note-title").press("Enter")
    page.keyboard.type("X")
    if body_text(page) != "- [ ] Xeggs":
        wrong.append(("opened", body_text(page)))
    assert not wrong, f"{len(wrong)} wrong:\n" + "\n".join(map(repr, wrong))


def check_over_sign(page):
    """Deleting or typing over a selection, and Delete at the end of a line, never leave half a hidden sign or a sign in
    the middle of a line (`above- [ ] milk`). A line that is chosen whole is replaced or deleted as a line, and from
    inside a line the words of the next one join it, as with Backspace."""
    lines = page.locator("#note-editor .cm-content .cm-line")
    wrong = []

    def press(keys):
        for key in keys:
            if callable(key):
                key()
            elif key.startswith("="):
                page.keyboard.type(key[1:])
            else:
                page.keyboard.press(key)

    def judge(name, keys, expected):
        if body_text(page) != expected:
            wrong.append((name, [key if isinstance(key, str) else "..." for key in keys], body_text(page), expected))

    def case(name, source, line, keys, expected):
        fill_body(page, source)
        lines.nth(line).click()
        page.keyboard.press("End")
        press(keys)
        judge(name, keys, expected)

    def drag(name, source, start, end, keys, expected):
        """The mouse from `start` to `end`, each (word, its side, pixels further to the right)."""
        fill_body(page, source)
        spots = [page.evaluate("""([word, side]) => {
          const walk = document.createTreeWalker(document.querySelector('#note-editor .jd-editor-host').shadowRoot.querySelector('.cm-content'), 4);
          for (let node; (node = walk.nextNode());) {
            const at = node.data.indexOf(word);
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + word.length);
            const box = range.getBoundingClientRect();
            return [side === 'left' ? box.left : box.right, (box.top + box.bottom) / 2];
          }
        }""", [word, side]) for word, side, _ in (start, end)]
        page.mouse.move(spots[0][0] + start[2], spots[0][1])
        page.mouse.down()
        page.mouse.move(spots[1][0] + end[2], spots[1][1], steps=5)
        page.mouse.up()
        press(keys)
        judge(name, keys, expected)

    def triple(name, source, line, keys, expected):
        fill_body(page, source)
        lines.nth(line).click(click_count=3)
        press(keys)
        judge(name, keys, expected)

    def paste(text):
        return lambda: page.locator("#note-editor .cm-content").evaluate("""(content, text) => {
          const data = new DataTransfer();
          data.setData('text/plain', text);
          // Firefox fills the event's clipboard from `data` and `dataType`.
          content.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, dataType: 'text/plain', data: text, bubbles: true, cancelable: true }));
        }""", text)

    def emoji():
        button(page, "emoji").click()
        page.locator("#emoji-panel").get_by_role("button", name="thumbs up").first.click()

    signs = ("- [ ] ", "- [x] ", "\t- [ ] ", "- ", "## ", "> ", "1. ")
    # Delete at the end of the line above: the words join it, without their sign, and Undo brings the line back whole.
    for sign in signs:
        above = "- [ ] bread" if sign.startswith("\t") else "above"
        text = f"{above}\n{sign}milk\nunder"
        for keys in (["Delete"], ["Control+Delete"], ["Shift+ArrowRight", "Delete"], ["Shift+ArrowRight", "Backspace"]):
            case(f"join {sign}", text, 0, [*keys, "=X"], f"{above}Xmilk\nunder")
        case(f"join {sign}", text, 0, ["Delete", "ControlOrMeta+z"], text)
        case(f"typed over the break {sign}", text, 0, ["Shift+ArrowRight", "=X"], f"{above}Xmilk\nunder")
        case(f"part of the line {sign}", text, 0, ["ArrowLeft", "ArrowLeft", *["Shift+ArrowRight"] * 3, "Delete"], f"{above[:-2]}milk\nunder")
        # A line chosen whole and typed over: the next line stays as it is, on a line of its own.
        triple(f"three clicks above {sign}", f"above\n{sign}milk\nunder", 0, ["=X"], f"X\n{sign}milk\nunder")
        triple(f"three clicks above {sign}", f"above\n{sign}milk\nunder", 0, ["Delete"], f"{sign}milk\nunder")
        triple(f"three clicks on {sign}", f"{text}\n- [ ] eggs", 1, ["=X"], f"{above}\n{sign}X\nunder\n- [ ] eggs")
        triple(f"three clicks on {sign}", f"{text}\n- [ ] eggs", 1, ["Delete"], f"{above}\nunder\n- [ ] eggs")
        triple(f"three clicks and Undo {sign}", text, 1, ["=X", "ControlOrMeta+z"], text)
        # The mouse from just left of the first letter.
        front = {"\t- [ ] ": "- [ ] bread\n"}.get(sign, "")
        if sign != "1. ":
            drag(f"from left of the letter {sign}", f"{front}{sign}milk\n- [ ] eggs", ("milk", "left", -2), ("milk", "right", 6), ["=X"], f"{front}{sign}X\n- [ ] eggs")
            drag(f"from left of the letter, part {sign}", f"{front}{sign}milk butter\n- [ ] eggs", ("milk", "left", -2), ("milk", "right", 0), ["Delete"], f"{front}{sign} butter\n- [ ] eggs")
            drag(f"from left of the letter, one line {sign}", f"{front}{sign}milk", ("milk", "left", -2), ("milk", "right", 6), ["=X"], f"{front}{sign}X")
            drag(f"from left of the letter to the next line {sign}", f"{front}{sign}milk\n- [ ] eggs\nunder", ("milk", "left", -2), ("eggs", "right", 6), ["=X"], f"{front}{sign}X\nunder")
    two = "- [ ] milk\n- [x] eggs"
    # With the keyboard from the start of the words to the start of the next line: that line goes or is replaced.
    case("line down", f"{two}\nunder", 0, ["Home", "Shift+ArrowDown", "=X"], "- [ ] X\n- [x] eggs\nunder")
    case("line down", f"{two}\nunder", 0, ["Home", "Shift+ArrowDown", "Delete"], "- [x] eggs\nunder")
    case("two lines down", f"{two}\n- [ ] jam", 0, ["Home", "Shift+ArrowDown", "Shift+ArrowDown", "=X"], "- [ ] X\n- [ ] jam")
    case("line up", f"{two}\nunder", 1, ["Home", "Shift+ArrowUp", "=X"], "- [ ] X\n- [x] eggs\nunder")
    case("from a line of text", "above\n- [ ] milk", 0, ["Home", "Shift+ArrowDown", "=X"], "X\n- [ ] milk")
    # An empty line or an empty task above goes as a line: the task under it keeps its own box.
    case("empty line above", "above\n\n- [x] milk", 1, ["Delete", "=X"], "above\n- [x] Xmilk")
    case("empty task above", "above\n- [ ] \n- [x] milk", 1, ["Delete", "=X"], "above\n- [x] Xmilk")
    # Holding Delete: the words of the line under it join, and then go one by one.
    case("held", "- [ ] milk\n- [ ] eggs", 0, ["Delete"] * 3, "- [ ] milkgs")
    # A line of text, a number and more text under an item.
    case("more text", "- [ ] milk\n  fresh", 0, ["Delete"], "- [ ] milkfresh")
    case("text under a task", "- [ ] milk\nunder", 0, ["Delete"], "- [ ] milkunder")
    # Pasted lines bring their own sign and their own line break; one word goes behind the sign that is there.
    triple("paste a word", f"{two}\nunder", 0, [paste("tea")], "- [ ] tea\n- [x] eggs\nunder")
    triple("paste a line", f"{two}\nunder", 0, [paste("- [x] tea\n")], "- [x] tea\n- [x] eggs\nunder")
    triple("paste a line without its break", f"{two}\nunder", 0, [paste("- [x] tea")], "- [x] tea\n- [x] eggs\nunder")
    triple("paste two lines", f"{two}\nunder", 0, [paste("- [x] tea\n- [ ] jam\n")], "- [x] tea\n- [ ] jam\n- [x] eggs\nunder")
    triple("emoji", f"{two}\nunder", 0, [emoji], "- [ ] \U0001f44d\n- [x] eggs\nunder")
    triple("Enter", f"{two}\nunder", 0, ["Enter"], "- [ ] \n- [x] eggs\nunder")
    triple("paste words with a break", f"{two}\nunder", 0, [paste("tea\n")], "- [ ] tea\n- [x] eggs\nunder")
    case("paste over the break", f"{two}\nunder", 0, ["ArrowLeft", "Shift+ArrowRight", "Shift+ArrowRight", paste("tea\n")], "- [ ] miltea\n- [x] eggs\nunder")
    # A line keeps its sign through the clipboard, chosen with the mouse or the keyboard, and stays on its own line.
    three, cut, copy, put = "- [x] milk\n- [ ] eggs\n- [ ] jam", "ControlOrMeta+x", "ControlOrMeta+c", "ControlOrMeta+v"
    triple("cut and paste", three, 0, [cut, put], three)
    triple("cut and paste lower", three, 0, [cut, "ArrowDown", put], "- [ ] eggs\n- [x] milk\n- [ ] jam")
    triple("copy and paste over", three, 0, [copy, "ArrowRight", "Home", "Shift+ArrowDown", put], "- [x] milk\n- [x] milk\n- [ ] jam")
    case("cut and paste, keyboard", three, 0, ["Home", "Shift+ArrowDown", cut, put], three)
    case("cut and paste two, keyboard", three, 0, ["Home", "Shift+ArrowDown", "Shift+ArrowDown", cut, put, "=X"], three.replace("jam", "Xjam"))
    case("cut and paste a heading", "## Shop\n- [ ] eggs", 0, ["Home", "Shift+ArrowDown", cut, put], "## Shop\n- [ ] eggs")
    case("cut and paste words", three, 0, ["Shift+Home", cut, put], three)
    case("cut and paste without a selection", three, 0, [cut, put], three)
    # A sign someone types first is what they typed, not a sign that takes the place of the box.
    triple("typed sign", f"{two}\nunder", 0, ["=> a"], "- [ ] > a\n- [x] eggs\nunder")
    # The whole note is all of it, with the first box; a note of one line chosen with three clicks keeps its sign.
    case("whole note", two, 0, ["ControlOrMeta+a", "=X"], "X")
    case("whole note", two, 0, ["ControlOrMeta+a", "Delete"], "")
    case("whole note of one line", "- [ ] milk", 0, ["ControlOrMeta+a", "=X"], "X")
    triple("note of one line", "- [ ] milk", 0, ["=X"], "- [ ] X")
    triple("last line", two, 1, ["=X"], "- [ ] milk\n- [x] X")
    # An input method (the keyboard of a phone) starts its word over a selection: the same rules.
    if page.context.browser.browser_type.name == "chromium":
        cdp = page.context.new_cdp_session(page)

        def compose():
            for text in ("t", "te", "tea"):
                cdp.send("Input.imeSetComposition", {"text": text, "selectionStart": len(text), "selectionEnd": len(text)})
            cdp.send("Input.insertText", {"text": "tea"})
        triple("composed", f"{two}\nunder", 0, [compose], "- [ ] tea\n- [x] eggs\nunder")
        case("composed over the break", f"{two}\nunder", 0, ["Shift+ArrowRight", compose], "- [ ] milkteaeggs\nunder")
        drag("composed from left of the letter", two, ("milk", "left", -2), ("milk", "right", 6), [compose], "- [ ] tea\n- [x] eggs")
        cdp.detach()
    assert not wrong, f"{len(wrong)} wrong:\n" + "\n".join(map(ascii, wrong))


def check_format_editor(browser, url, token):
    context = new_context(browser)
    page = context.new_page()
    errors, dialogs = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("response", lambda response: errors.append(f"{response.status} {response.url}") if response.status >= 400 and "/api/" not in response.url else None)
    page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.accept()))
    try:
        sign_in(page, url, token)

        # The formatted editor takes the plain text box's place.
        page.locator("#new-note").click()
        body_editor(page)
        assert page.locator("#note-body").is_hidden() and not page.locator("#note-editor").is_hidden()
        page.locator("#note-title").fill("Formatting")
        page.locator("#note-title").press("Enter")
        assert body_has_focus(page)

        # Bold on a selection: one pair of signs in the source, hidden on screen once the caret leaves it.
        page.keyboard.type("Hello world")
        page.keyboard.press("Shift+Control+ArrowLeft")
        button(page, "bold").click()
        assert body_text(page) == "Hello **world**", body_text(page)
        assert button(page, "bold").get_attribute("aria-pressed") == "true"
        page.keyboard.press("Home")
        assert visible_text(page) == "Hello world", visible_text(page)
        assert button(page, "bold").get_attribute("aria-pressed") == "false"
        assert page.locator("#note-editor .cm-jd-bold").inner_text() == "world"
        # Signs stay hidden at the caret and in a selection (Eric, 16 nov): only the Markdown switch shows them.
        page.keyboard.press("End")
        assert visible_text(page) == "Hello world", visible_text(page)
        page.keyboard.press("Shift+Control+ArrowLeft")
        assert visible_text(page) == "Hello world", visible_text(page)
        assert page.locator("#note-editor .cm-jd-sign").count() == 0
        page.keyboard.press("End")
        # A caret in a word formats that word; Ctrl+I is italic.
        page.keyboard.press("Home")
        page.keyboard.press("ArrowRight")
        page.keyboard.press("Control+i")
        assert body_text(page) == "*Hello* **world**", body_text(page)
        page.keyboard.press("Control+i")
        assert body_text(page) == "Hello **world**", body_text(page)

        # First the button, then type (Eric, 16 nov): the button is on, no signs show, and pressing it again at the end
        # of the words stops the formatting there.
        fill_body(page, "Say ")
        page.keyboard.press("Control+End")
        button(page, "bold").click()
        assert button(page, "bold").get_attribute("aria-pressed") == "true"
        assert body_text(page) == "Say ****" and "*" not in visible_text(page), repr(visible_text(page))
        page.keyboard.type("hello")
        button(page, "bold").click()
        assert button(page, "bold").get_attribute("aria-pressed") == "false"
        page.keyboard.type(" there")
        assert body_text(page) == "Say **hello** there", body_text(page)
        assert visible_text(page) == "Say hello there", visible_text(page)
        # A pair the caret leaves without typing goes again: no **** stays in the note.
        page.keyboard.type(" ")
        button(page, "bold").click()
        assert body_text(page) == "Say **hello** there ****", body_text(page)
        page.keyboard.press("Home")
        assert body_text(page) == "Say **hello** there ", body_text(page)
        # On an empty line the pair is no rule, and a strike pair no code fence.
        fill_body(page, "a\n\nb")
        page.keyboard.press("Control+Home")
        page.keyboard.press("ArrowDown")
        button(page, "bold").click()
        assert body_text(page) == "a\n****\nb" and page.locator("#note-editor .cm-jd-hr").count() == 0, body_text(page)
        page.keyboard.type("x")
        assert body_text(page) == "a\n**x**\nb" and page.locator("#note-editor .cm-jd-bold").inner_text() == "x"
        # Backspace takes a letter you see, never half a hidden sign; in an empty pair the whole pair goes.
        page.keyboard.press("Backspace")
        assert body_text(page) == "a\n****\nb" and button(page, "bold").get_attribute("aria-pressed") == "true", body_text(page)
        page.keyboard.press("Backspace")
        assert body_text(page) == "a\n\nb", body_text(page)
        fill_body(page, "**hello** world")
        page.keyboard.press("Control+End")
        for _ in range(6):
            page.keyboard.press("Backspace")
        assert body_text(page) == "**hello**", body_text(page)
        page.keyboard.press("Backspace")
        assert body_text(page) == "**hell**" and "*" not in visible_text(page), body_text(page)
        fill_body(page, "## Shop")
        page.keyboard.press("Control+End")
        for _ in range(4):
            page.keyboard.press("Backspace")
        assert body_text(page) == "## ", body_text(page)
        page.keyboard.press("Backspace")
        assert body_text(page) == "", body_text(page)

        # Lists: bullets, numbers, and Enter goes on with the next number.
        fill_body(page, "milk\neggs")
        page.keyboard.press("ControlOrMeta+a")
        button(page, "bullet").click()
        assert body_text(page) == "- milk\n- eggs", body_text(page)
        # A bullet's sign is always drawn as a dot.
        assert visible_text(page).count("•") == 2 and "-" not in visible_text(page), visible_text(page)
        button(page, "ordered").click()
        assert body_text(page) == "1. milk\n2. eggs", body_text(page)
        assert button(page, "ordered").get_attribute("aria-pressed") == "true"
        page.keyboard.press("Control+End")
        page.keyboard.press("Enter")
        page.keyboard.type("bread")
        assert body_text(page) == "1. milk\n2. eggs\n3. bread", body_text(page)
        page.keyboard.press("Enter")
        page.keyboard.press("Enter")
        assert body_text(page) == "1. milk\n2. eggs\n3. bread\n", body_text(page)

        # Heading: none, ##, ###, none. Never # (that is the title).
        page.keyboard.type("Shopping")
        button(page, "heading").click()
        assert body_text(page).endswith("\n## Shopping"), body_text(page)
        assert page.locator("#note-editor .cm-jd-h2").count() == 1
        # The ## is hidden while the caret is on the heading and while its text is selected.
        assert visible_text(page).endswith("Shopping") and "#" not in visible_text(page), visible_text(page)
        page.keyboard.press("Shift+Home")
        assert "#" not in visible_text(page), visible_text(page)
        page.keyboard.press("End")
        button(page, "heading").click()
        assert body_text(page).endswith("\n### Shopping")
        button(page, "heading").click()
        assert body_text(page).endswith("\nShopping")

        # Checklist (the existing button's code), highlight, and the More menu.
        button(page, "checklist").click()
        assert body_text(page).endswith("\n- [ ] Shopping"), body_text(page)
        assert page.locator("#note-editor .cm-jd-box").count() == 1 and page.locator("#note-editor .cm-jd-box").get_attribute("aria-checked") == "false"
        page.locator("#note-editor .cm-jd-box").click()
        assert body_text(page).endswith("\n- [x] Shopping"), body_text(page)
        # The box is 1.5 em (design kaarten-en-lijsten, part 7): about 1.5 times the text.
        size = page.locator("#note-editor .cm-jd-box").evaluate("box => parseFloat(getComputedStyle(box).fontSize) / parseFloat(getComputedStyle(box.closest('.cm-content')).fontSize)")
        assert 1.45 < size < 1.55, size
        check_levels(page)
        check_item_backspace(page)
        check_beside_sign(page)
        check_over_sign(page)
        fill_body(page, "very important")
        page.keyboard.press("Shift+Control+ArrowLeft")
        button(page, "highlight").click()
        assert body_text(page) == "very ==important==", body_text(page)
        # The caret in the highlighted word: strikethrough goes on that word, inside the highlight.
        page.keyboard.press("End")
        page.keyboard.press("ArrowLeft")
        page.keyboard.press("ArrowLeft")
        button(page, "more").click()
        page.get_by_role("menuitem", name="Strikethrough").click()
        assert body_text(page) == "very ==~~important~~==", body_text(page)
        fill_body(page, "run npm")
        page.keyboard.press("Shift+Control+ArrowLeft")
        button(page, "more").click()
        page.get_by_role("menuitem", name="Code").click()
        assert body_text(page) == "run `npm`", body_text(page)
        fill_body(page, "wise words")
        button(page, "more").click()
        page.get_by_role("menuitem", name="Quote").click()
        assert body_text(page) == "> wise words", body_text(page)
        page.keyboard.press("End")
        button(page, "more").click()
        page.get_by_role("menuitem", name="Dividing line").click()
        assert body_text(page) == "> wise words\n\n---\n", body_text(page)
        page.keyboard.type("after")
        assert page.locator("#note-editor .cm-jd-hr").count() == 1

        # Emoji: plain text at the caret; the last used come first next time.
        fill_body(page, "Thanks ")
        page.keyboard.press("End")
        button(page, "emoji").click()
        assert page.locator("#emoji-panel").is_visible() and button(page, "emoji").get_attribute("aria-expanded") == "true"
        assert page.locator("#emoji-panel button[data-emoji]").count() >= 60
        page.locator("#emoji-panel").get_by_role("button", name="thumbs up").first.click()
        assert body_text(page) == "Thanks 👍", body_text(page)
        assert page.locator("#emoji-panel").is_hidden()
        page.keyboard.type("!")
        assert body_text(page) == "Thanks 👍!", body_text(page)
        button(page, "emoji").click()
        assert page.locator("#emoji-panel h3").first.inner_text() == "Recently used"
        page.keyboard.press("Escape")
        assert page.locator("#emoji-panel").is_hidden() and page.locator("#editor").get_attribute("open") is not None

        # The Markdown switch shows the whole file; the buttons work there too; switching back keeps the text.
        fill_body(page, "plain words")
        page.locator("#markdown-mode").click()
        assert page.locator("#markdown-mode").inner_text() == "✓ Markdown" and page.locator("#markdown-mode").get_attribute("aria-pressed") == "true"
        assert page.locator("#note-content").input_value() == "# Formatting\n\nplain words"
        page.locator("#note-content").press("Control+End")
        page.locator("#note-content").press("Shift+Control+ArrowLeft")
        button(page, "bold").click()
        assert page.locator("#note-content").input_value() == "# Formatting\n\nplain **words**", page.locator("#note-content").input_value()
        # In the Markdown view too, Tab and the buttons change a list item's level (design kaarten-en-lijsten).
        raw = page.locator("#note-content")
        raw.fill("# Formatting\n\n- a\n- b")
        raw.press("Control+End")
        raw.press("Tab")
        assert raw.input_value() == "# Formatting\n\n- a\n\t- b" and page.evaluate("document.activeElement.id") == "note-content", repr(raw.input_value())
        button(page, "outdent").click()
        assert raw.input_value() == "# Formatting\n\n- a\n- b", repr(raw.input_value())
        button(page, "checklist").click()
        assert raw.input_value() == "# Formatting\n\n- a\n- [ ] b", repr(raw.input_value())
        raw.fill("# Formatting\n\nplain **words**")
        raw.press("Control+End")
        raw.press("Tab")
        assert page.evaluate("document.activeElement.id") != "note-content"
        page.locator("#markdown-mode").click()
        assert page.locator("#markdown-mode").inner_text() == "Markdown"
        assert body_text(page) == "plain **words**" and visible_text(page) == "plain words", visible_text(page)

        # A table: inserted under the text with a blank line, the first cell ready for typing; Tab goes on, and Tab
        # in the last cell makes a new row. A | in a cell is escaped in the source.
        fill_body(page, "Intro")
        page.keyboard.press("End")
        button(page, "table").click()
        page.locator("#note-editor .jd-cell textarea").wait_for()
        assert page.evaluate(SHADOW_FOCUS) == "jd-cell-input"
        assert page.locator("#table-bar").is_visible() and page.locator("#format-bar").is_hidden()
        for text in ["Name", "Qty", "Note", "Apples", "3", "a | b", "Pears", "12"]:
            page.keyboard.type(text)
            page.keyboard.press("Tab")
        page.keyboard.type("ripe")
        page.keyboard.press("Tab")
        page.keyboard.type("Plums")
        page.locator("#note-editor .jd-cell textarea").press("Enter")
        lines = body_text(page).split("\n")
        assert lines == ["Intro", "", "| Name | Qty | Note |", "| --- | --- | --- |", "| Apples | 3 | a \\| b |", "| Pears | 12 | ripe |", "| Plums |  |  |"], lines
        assert page.locator("#note-editor .jd-grid tbody tr").count() == 3
        # The table bar: rows and columns in and out, alignment, formatting inside a cell, all as small source edits.
        page.locator('#note-editor .jd-cell[data-row="1"][data-column="1"]').click()
        table_button(page, "addColumn").click()
        assert body_text(page).split("\n")[2:5] == ["| Name | Qty |  | Note |", "| --- | --- | --- | --- |", "| Apples | 3 |  | a \\| b |"], body_text(page)
        page.keyboard.type("x")
        table_button(page, "deleteColumn").click()
        assert body_text(page).split("\n")[2] == "| Name | Qty | Note |", body_text(page)
        table_button(page, "addRow").click()
        assert body_text(page).split("\n")[4:6] == ["| Apples | 3 | a \\| b |", "|  |  |  |"], body_text(page)
        table_button(page, "deleteRow").click()
        assert len(body_text(page).split("\n")) == 7, body_text(page)
        # After "− Column" the caret stays in the third column; only the delimiter line changes.
        table_button(page, "alignRight").click()
        assert body_text(page).split("\n")[3] == "| --- | --- | ---: |", body_text(page)
        assert page.locator('#note-editor .jd-grid thead th').nth(2).get_attribute("class") == "jd-align-right"
        page.locator('#note-editor .jd-cell[data-row="1"][data-column="0"]').click()
        page.keyboard.press("ControlOrMeta+a")
        table_button(page, "bold").click()
        page.keyboard.press("Tab")
        assert body_text(page).split("\n")[4] == "| **Apples** | 3 | a \\| b |", body_text(page)
        assert page.locator('#note-editor .jd-cell[data-row="1"][data-column="0"] .jd-bold').inner_text() == "Apples"
        # Escape gives the cell back as it was. The table ends the note, so the focus goes to the strip below it to
        # write under the table: leaving the table writes nothing by itself.
        page.locator('#note-editor .jd-cell[data-row="2"][data-column="0"]').click()
        page.keyboard.type(" changed")
        before = body_text(page)
        page.keyboard.press("Escape")
        assert "| Pears | 12 | ripe |" in body_text(page) and "changed" not in body_text(page) and body_text(page) == before
        assert "jd-grid-strip" in page.evaluate(SHADOW_FOCUS), page.evaluate(SHADOW_FOCUS)
        strip = page.locator("#note-editor .jd-grid-strip-after")
        assert strip.is_visible()
        strip.click()
        page.keyboard.type("Total")
        assert body_text(page).endswith("| Plums |  |  |\n\nTotal"), body_text(page)
        shot(page, "editor-table-light")
        # Delete table asks first (accepted here), then leaves at most one blank line.
        page.locator('#note-editor .jd-cell[data-row="0"][data-column="0"]').click()
        dialogs.clear()
        table_button(page, "deleteTable").click()
        assert dialogs == ["Delete this table? Undo with Ctrl+Z."], dialogs
        assert body_text(page) == "Intro\n\nTotal", body_text(page)
        page.locator("#note-editor .cm-content").press("ControlOrMeta+z")
        assert "| Name | Qty | Note |" in body_text(page), body_text(page)

        # Saving keeps exactly the source.
        saved = body_text(page)
        page.locator('#editor-form button[type="submit"]').click()
        synced(page)

        # A real Obsidian note and the 8-column table: opening and closing without an edit writes nothing.
        for name in ["obsidian-note.md", "decimos.md"]:
            text = (FIXTURES / name).read_text(encoding="utf8").replace("\r\n", "\n")
            page.locator("#new-note").click()
            page.locator("#markdown-mode").click()
            page.locator("#note-path").fill(f"notes/Fixture {name}")
            page.locator("#note-content").fill(text)
            page.locator("#markdown-mode").click()
            page.locator('#editor-form button[type="submit"]').click()
            synced(page)
        for title, name in [("Garden plans", "obsidian-note.md"), ("Lotería", "decimos.md")]:
            text = (FIXTURES / name).read_text(encoding="utf8").replace("\r\n", "\n")
            page.locator(".note-card").filter(has_text=title).first.locator("h3").click()
            body_editor(page)
            assert body_text(page) == body_part(text), (name, body_text(page))
            assert page.locator("#note-content").input_value() == text, name
            assert page.locator("#note-editor .jd-grid").count() == 1
            dialogs.clear()
            page.locator("#close-editor").click()
            assert dialogs == [] and page.locator("#editor").get_attribute("open") is None, (name, dialogs)

        # A wide table on a phone scrolls inside its own frame; the page and the editor do not move sideways.
        page.set_viewport_size({"width": 390, "height": 844})
        page.locator(".note-card").filter(has_text="Lotería").first.locator("h3").click()
        grid = page.locator("#note-editor .jd-grid").first
        grid.wait_for()
        sizes = grid.evaluate("(el) => ({ scroll: el.scrollWidth, width: el.clientWidth, sticky: getComputedStyle(el.querySelector('th')).position })")
        assert sizes["scroll"] > sizes["width"] and sizes["sticky"] == "sticky", sizes
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        assert page.evaluate("(() => { const d = document.getElementById('editor'); return d.scrollWidth <= d.clientWidth; })()")
        widths = grid.evaluate("(el) => [...el.querySelectorAll('thead th')].map((th) => th.getBoundingClientRect().width)")
        assert max(widths) <= 221, widths
        shot(page, "editor-phone")
        page.locator("#close-editor").click()
        page.set_viewport_size({"width": 1200, "height": 900})

        # A very long note shows raw: no hidden signs, for speed.
        page.locator("#new-note").click()
        fill_body(page, "**x** " * 9000)
        page.keyboard.press("Control+End")
        assert "**x**" in visible_text(page)[:200]
        page.locator("#close-editor").click()

        # Dark: the same editor in the ink colors (a screenshot for a person to judge).
        page.emulate_media(color_scheme="dark")
        page.locator("#new-note").click()
        page.locator("#note-title").fill("Dark")
        fill_body(page, "Some **bold** and ==marked==\n- [ ] task\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n> quote and `code`")
        page.keyboard.press("Control+Home")
        shot(page, "editor-dark")
        page.locator("#close-editor").click()
        page.emulate_media(color_scheme="light")

        csp = page.evaluate("window.__csp || []")
        assert csp == [], csp
        assert not errors, errors
        result = {"buttons": True, "signs_at_caret": True, "numbered_enter": True, "markdown_switch": True, "table_grid": True, "table_bar": True,
                  "emoji": True, "unchanged_open_close": True, "phone_wide_table": True, "long_note_raw": True, "csp_clean": True, "saved_source": saved.startswith("Intro")}
        result.update(check_safety_net(context, url))
        result.update(check_android_keyboard(context, url))
        return result
    finally:
        if sys.exc_info()[0]:
            print({"body": page.evaluate("document.getElementById('note-content')?.value"), "errors": errors, "dialogs": dialogs, "csp": page.evaluate("window.__csp || []")})
            shot(page, "failure")
        context.close()


def check_android_keyboard(context, url):
    """On Android the keyboard writes to an edit context: the page gets no composition events, only the difference with what
    was selected comes in, and the next letter goes where the keyboard thinks the last one is. So a word is typed letter by
    letter over a selection, and the keyboard has to hold the same text as the note. `fixed` is the keyboard of Samsung: it
    first composes the selected text itself and then replaces that place in the text, whatever stands there by then.
    Obsidian switches the edit context off (`EditorView.EDIT_CONTEXT`): there the keyboard writes in the page, and the one
    of Samsung says so with a composition that starts with no text. The selection then has to stay where it is."""
    if context.browser.browser_type.name != "chromium":
        return {}
    for through_page in (False, True):
        android_keyboard(context, url, through_page)
    return {"android_keyboard": True}


def android_keyboard(context, url, through_page):
    page = context.new_page()
    if through_page:
        page.add_init_script("delete window.EditContext;")
    page.add_init_script("Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' });")
    page.goto(url, wait_until="networkidle")
    three = "- [ ] melk\n- [ ] brood\n- [ ] kaas\nx"
    assert page.evaluate("""async () => {
      const { createBodyEditor } = await import('/editor.mjs'), parent = document.createElement('div');
      document.body.prepend(parent);
      window.__probe = createBodyEditor({ parent, value: '' });
      const content = parent.querySelector('.jd-editor-host').shadowRoot.querySelector('.cm-content');
      window.__view = content.cmView.rootView.view;
      return Boolean(content.editContext);
    }""") != through_page, "the keyboard does not come in the way this check is about"
    cdp, wrong = context.new_cdp_session(page), []
    texts = lambda: page.evaluate("[window.__view.state.doc.toString(), window.__view.contentDOM.editContext?.text ?? window.__view.state.doc.toString()]")
    # What is selected (`|` where it starts and ends), the word, and what is left; `b`, `d` and `s` are also in the selected
    # words. The last one, if any: what is left when the word is composed from in front of a box through the edit context.
    for marked, word, expected, *plain in [
        ("- [ ] melk\n- [ ] |brood\n|- [ ] kaas\nx", "sap", "- [ ] melk\n- [ ] sap\n- [ ] kaas\nx"),
        ("- [ ] melk\n- [ ] |brood\n|- [ ] kaas\nx", "bier", "- [ ] melk\n- [ ] bier\n- [ ] kaas\nx"),
        ("- [ ] melk\n- [ ] |brood\n- [ ] |kaas\nx", "sap", "- [ ] melk\n- [ ] sap\n- [ ] kaas\nx"),
        ("- [ ] melk\n- [ ] |brood|\n- [ ] kaas\nx", "bier", "- [ ] melk\n- [ ] bier\n- [ ] kaas\nx"),
        ("- [ ] melk\n- [ ] |brood|\n- [ ] kaas\nx", "dag", "- [ ] melk\n- [ ] dag\n- [ ] kaas\nx"),
        ("- [ ] melk\n|- [ ] brood|\n- [ ] kaas\nx", "sap", "- [ ] melk\n- [ ] sap\n- [ ] kaas\nx", "- [ ] melk\nsap\n- [ ] kaas\nx"),
        ("- [ ] melk\n|- [ ] brood\n|- [ ] kaas\nx", "sap", "- [ ] melk\n- [ ] sap\n- [ ] kaas\nx", "- [ ] melk\nsap\n- [ ] kaas\nx"),
        ("- [ ] |melk\n- [ ] brood|\n- [ ] kaas\nx", "sap", "- [ ] sap\n- [ ] kaas\nx"),
        ("|- [ ] melk\n- [ ] brood\n|- [ ] kaas\nx", "sap", "- [ ] sap\n- [ ] kaas\nx", "sap\n- [ ] kaas\nx"),
        ("- [ ] me|lk\n|- [ ] brood\n- [ ] kaas\nx", "sap", "- [ ] mesapbrood\n- [ ] kaas\nx"),
        ("- [ ] me|lk\n|- [ ] brood\n- [ ] kaas\nx", "lap", "- [ ] melapbrood\n- [ ] kaas\nx"),
        ("- [ ] melk\n- [ ] brood\n|- [ ] kaas|\nx", "sap", "- [ ] melk\n- [ ] brood\n- [ ] sap\nx", "- [ ] melk\n- [ ] brood\nsap\nx"),
        ("- [ ] melk\n- [ ] brood\n|- [ ] kaas\n|x", "sap", "- [ ] melk\n- [ ] brood\n- [ ] sap\nx", "- [ ] melk\n- [ ] brood\nsap\nx"),
        ("- [ ] melk\n|- [ ] brood\n- [ ] kaas\nx|", "sap", "- [ ] melk\n- [ ] sap", "- [ ] melk\nsap"),
    ]:
        start, end = marked.index("|"), marked.rindex("|") - 1
        for how in ("composed", "letters") if through_page else ("composed", "fixed", "letters"):
            page.evaluate("""([text, anchor, head]) => {
              window.__view.dispatch({ changes: { from: 0, to: window.__view.state.doc.length, insert: text } });
              window.__view.focus();
              window.__view.dispatch({ selection: { anchor, head } });
            }""", [three, start, end])
            page.wait_for_timeout(50)
            steps, want = [], expected if how == "letters" or through_page or not plain else plain[0]
            if how == "fixed":
                cdp.send("Input.imeSetComposition", {"text": three[start:end], "selectionStart": 0, "selectionEnd": end - start, "replacementStart": start, "replacementEnd": end})
            for size in range(1, len(word) + 1):
                if how == "letters":
                    cdp.send("Input.insertText", {"text": word[size - 1]})
                else:
                    place = {"replacementStart": start, "replacementEnd": end if size == 1 else start + size - 1} if how == "fixed" else {}
                    cdp.send("Input.imeSetComposition", {"text": word[:size], "selectionStart": size, "selectionEnd": size, **place})
                page.wait_for_timeout(10)
                steps.append(texts())
            if how != "letters":
                cdp.send("Input.insertText", {"text": word})
                page.wait_for_timeout(10)
            text, keyboard = texts()
            if text != want or keyboard != want:
                wrong.append((marked, word, how, text, keyboard, steps))
        if through_page:
            after = [page.evaluate("""([text, anchor, head, data]) => {
              const view = window.__view, said = (type, data) => view.contentDOM.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }));
              view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
              view.dispatch({ selection: { anchor, head } });
              said('compositionstart', data);
              const { main } = view.state.selection, doc = view.state.doc.toString();
              said('compositionend', '');
              return [doc, main.from, main.to];
            }""", [three, start, end, data]) for data in ("", three[start:end])]
            if after[0] != [three, start, end] or after[1][1] != after[1][2] or len(after[1][0]) >= len(three):
                wrong.append((marked, "composition starts", after))
    # Enter in front of the words of a ticked task changes the text in front of the caret too (its box moves down with the
    # words), and the keyboard types on at once. `marked`: it had the word behind the caret underlined, and settles it before Enter.
    # Backspace right after it gives the task back with its tick, and the keyboard types on there. In front of bold words
    # the caret stands behind their hidden signs.
    hows = ("composed", "letters") if through_page else ("composed", "letters", "marked")
    for words, keys, how in itertools.product(("kaas", "**kaas**"), (["Enter"], ["Enter", "Backspace"]), hows):
        ticked, at = f"- [ ] melk\n- [x] {words}\n- [ ] brood", 17 + words.index("k")
        want = ticked.replace("kaas", "sapkaas")
        if "Backspace" not in keys:
            want = want.replace("- [x]", "- [ ] \n- [x]")
        page.evaluate("""([text, anchor]) => {
          window.__view.dispatch({ changes: { from: 0, to: window.__view.state.doc.length, insert: text } });
          window.__view.focus();
          window.__view.dispatch({ selection: { anchor } });
        }""", [ticked, at])
        page.wait_for_timeout(50)
        if how == "marked":
            cdp.send("Input.imeSetComposition", {"text": "kaas", "selectionStart": 0, "selectionEnd": 0, "replacementStart": at, "replacementEnd": at + 4})
            cdp.send("Input.insertText", {"text": "kaas"})
            page.evaluate("(anchor) => window.__view.dispatch({ selection: { anchor } })", at)
            page.wait_for_timeout(50)
        for key in keys:
            # Sooner after a change CodeMirror drops a key that changed nothing in the page (a Backspace behind hidden signs).
            page.wait_for_timeout(60)
            page.keyboard.press(key)
        page.wait_for_timeout(10)
        steps = [texts()]
        for size in range(1, 4):
            if how == "letters":
                cdp.send("Input.insertText", {"text": "sap"[size - 1]})
            else:
                cdp.send("Input.imeSetComposition", {"text": "sap"[:size], "selectionStart": size, "selectionEnd": size})
            page.wait_for_timeout(10)
            steps.append(texts())
        if how != "letters":
            cdp.send("Input.insertText", {"text": "sap"})
            page.wait_for_timeout(10)
        if texts() != [want, want]:
            wrong.append((" and ".join(keys) + f" in front of ticked {words}", how, texts(), steps))
    page.close()
    assert not wrong, f"{len(wrong)} wrong {'through the page' if through_page else 'through the edit context'}:\n" + "\n".join(map(ascii, wrong))


def check_safety_net(context, url):
    """When editor.mjs cannot load, the plain text box works as before: never an empty editor."""
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/editor.mjs", lambda route: route.abort())
    page.goto(url, wait_until="networkidle")
    if page.locator("#unlock-form").is_visible():
        page.locator("#unlock-password").fill("synthetic format passphrase")
        page.locator("#unlock-password").press("Enter")
    synced(page)
    page.locator("#new-note").click()
    page.wait_for_timeout(500)
    assert page.locator("#note-body").is_visible() and page.locator("#note-editor").is_hidden()
    page.locator("#note-title").fill("Safety net")
    page.locator("#note-body").fill("plain words")
    page.locator("#note-body").press("End")
    page.locator("#note-body").press("Shift+Control+ArrowLeft")
    button(page, "bold").click()
    assert page.locator("#note-body").input_value() == "plain **words**", page.locator("#note-body").input_value()
    page.locator("#note-body").press("Control+End")
    button(page, "table").click()
    assert page.locator("#note-body").input_value() == "plain **words**\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |", page.locator("#note-body").input_value()
    page.locator('#editor-form button[type="submit"]').click()
    synced(page)
    assert page.evaluate("window.__csp || []") == []
    assert not errors, errors
    page.close()
    return {"safety_net": True}


if __name__ == "__main__":
    main(check_format_editor, history_limit=100)
