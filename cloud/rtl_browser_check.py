"""Run: python cloud/rtl_browser_check.py. Synthetic check (design rtl-per-regel, part 7, fase 3): on a card every line
reads from its own side, the first letter decides. An Arabic task has its box and its tick area on the right, a sub-task
is indented from the right and the pen strikes from the right; lines of one side stay one block of text. The pages of a
note and a list shared by link do the same. A card without right-to-left letters stays exactly as it was: no dir."""
import json
import sys
import tempfile
from pathlib import Path
sys.dont_write_bytecode = True
from browser_check import main

TASKS = "# قائمة التسوق\n- [ ] حليب طازج\n- [ ] Milk for the cat\n\t- [ ] طماطم وخيار\n- [ ] 2\n- [ ] خبز"
MIXED = "# ملاحظة مختلطة\nمقدمة قصيرة\nسطر ثان\nEnglish line\n123\n- [x] خبز أسمر\n- [x] Brown bread\n- عنصر\n1. Item"
LATIN = "# Groceries\nIntro line\n- [ ] milk\n\t- [ ] oat\n- bullet\n\n| a | b |\n|---|---|\n| 1 | 2 |"
LIST = "- [ ] حليب\n- [x] Milk\nملاحظة\n- [ ] 3"

# The box, the tick area just outside it and the words of one row; elementFromPoint only sees the window.
GEO = """el => {
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect(), box = el.querySelector('input')?.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(el.querySelector('.task-text') || el);
  const words = range.getBoundingClientRect(), rtl = el.getAttribute('dir') === 'rtl';
  // Just outside the row on the box's side: still the tick area (it reaches 14 px past the row), not cut off by the card.
  const outside = box && document.elementFromPoint(rtl ? r.right + 8 : r.left - 8, box.top + box.height / 2);
  const strike = el.querySelector('.strike');
  return { dir: getComputedStyle(el).direction, left: r.left, right: r.right, boxLeft: box?.left, boxRight: box?.right,
    tick: Boolean(outside?.closest('.task-tick, input')), wordsLeft: words.left, wordsRight: words.right,
    strike: strike && getComputedStyle(strike).scale };
}"""


def stub(body):
    return lambda route: route.fulfill(status=200, content_type="text/javascript", body=body)


def check_rtl(browser, url, token):
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic long passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
        for number, text in enumerate([TASKS, MIXED, LATIN]):
            page.locator("#new-note").click()
            page.locator("#note-path").fill(f"notes/2026-12-19 1200{number:02d} rtl {number}.md")
            page.locator("#note-content").fill(text)
            page.locator('#editor-form button[type="submit"]').click()
            page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

        def card(title):
            return page.locator(".note-card").filter(has=page.locator("h3", has_text=title)).first

        def rows(found):
            return found.locator(".compact-card-preview > *")

        def sides(found):
            return rows(found).evaluate_all("els => els.map((el) => el.getAttribute('dir'))")

        # A Latin card: not one dir, so it is exactly what it was (checklist point 12).
        latin = card("Groceries")
        latin.wait_for()
        assert latin.locator("[dir]").count() == 0, latin.evaluate("el => el.outerHTML")
        milk = rows(latin).nth(1).evaluate(GEO)
        assert milk["dir"] == "ltr" and milk["boxLeft"] < milk["wordsLeft"] and milk["tick"], milk

        # An Arabic checklist: the title and its tasks from the right, a Latin task from the left; "2" has no letter, so
        # it reads as the line above it.
        tasks = card("قائمة التسوق")
        assert tasks.locator("h3").get_attribute("dir") == "rtl"
        assert sides(tasks) == ["rtl", "ltr", "rtl", "rtl", "rtl"], sides(tasks)
        arabic, cat, sub = (rows(tasks).nth(n).evaluate(GEO) for n in range(3))
        assert arabic["dir"] == "rtl" and arabic["boxLeft"] >= arabic["wordsRight"] - 1 and arabic["boxRight"] >= arabic["right"] - 3 and arabic["tick"], arabic
        assert cat["dir"] == "ltr" and cat["boxRight"] <= cat["wordsLeft"] + 1 and cat["tick"], cat
        assert sub["dir"] == "rtl" and arabic["right"] - sub["right"] > 15 and abs(sub["left"] - arabic["left"]) < 1 and sub["tick"], (arabic, sub)

        # A mixed card: text in blocks of one side, a bullet and a number on their own side, the pen from the words' start.
        mixed = card("ملاحظة مختلطة")
        assert sides(mixed) == ["rtl", "ltr", "rtl", "ltr", "rtl", "ltr"], sides(mixed)
        texts = rows(mixed).evaluate_all("els => els.map((el) => el.textContent.trim())")
        assert texts[0] == "مقدمة قصيرة\nسطر ثان" and texts[1] == "English line\n123", texts
        first = rows(mixed).nth(0).evaluate(GEO)
        assert first["dir"] == "rtl" and first["wordsRight"] >= first["right"] - 2 and first["wordsLeft"] > first["left"] + 20, first
        assert rows(mixed).nth(2).evaluate(GEO)["strike"] == "-1 1" and rows(mixed).nth(3).evaluate(GEO)["strike"] in ("none", "1 1", "1")
        bullet = rows(mixed).nth(4).evaluate("el => { const m = el.querySelector('.list-mark').getBoundingClientRect(), r = el.getBoundingClientRect(); return { mark: m.right, row: r.right }; }")
        assert bullet["mark"] >= bullet["row"] - 2, bullet
        page.screenshot(path=str(Path(tempfile.gettempdir()) / "jotdrop-rtl-cards.png"), full_page=True)

        # The page of a shared note and of a shared list: the same rule (format_cards_browser_check.py stubs the same way).
        def reader(kind, module, body):
            stranger = browser.new_context(viewport={"width": 420, "height": 900})
            page = stranger.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route(f"**/shared/{module}", stub(body))
            page.goto(f"{url}/{kind}/00000000-0000-4000-8000-000000000000#{'k' * 43}", wait_until="networkidle")
            return stranger, page

        note_body = TASKS.split("\n", 1)[1]
        stranger, shared = reader("n", "links.mjs", "export const readLinkAddress = () => ({ id: 'x', key: 'k' }); export const reportLink = async () => {}; export const openLink = async () => (%s);" % json.dumps({"title": "قائمة التسوق", "text": note_body}))
        shared.locator("#note-article").wait_for()
        assert shared.locator("#note-title").get_attribute("dir") == "rtl"
        assert shared.locator("#note-body > *").evaluate_all("els => els.map((el) => el.getAttribute('dir'))") == ["rtl", "ltr", "rtl", "rtl", "rtl"]
        stranger.close()
        stranger, shared = reader("n", "links.mjs", "export const readLinkAddress = () => ({ id: 'x', key: 'k' }); export const reportLink = async () => {}; export const openLink = async () => (%s);" % json.dumps({"title": "Groceries", "text": LATIN.split("\n", 1)[1]}))
        shared.locator("#note-article").wait_for()
        assert shared.locator("#note-article [dir]").count() == 0
        stranger.close()
        stranger, shared = reader("l", "list-links.mjs",
                                  "import * as real from '/shared/list-links.mjs?real'; export const { addItem, guestName, reportList, tickItem } = real;"
                                  " export const readListLinkAddress = () => ({ id: 'x', key: 'k' });"
                                  " export const openList = async () => { const t = %s; return { title: %s, text: t, marks: [], revision: 1, expiresAt: null, lines: real.listLines(t, []) }; };"
                                  % (json.dumps(LIST), json.dumps("قائمة")))
        shared.locator("#list-article").wait_for()
        assert shared.locator("#list-title").get_attribute("dir") == "rtl"
        assert shared.locator("#list-body > *").evaluate_all("els => els.map((el) => el.getAttribute('dir'))") == ["rtl", "ltr", "rtl", "rtl"]
        stranger.close()
        assert not errors, errors
        return {"rtl_cards": 3, "shared_pages": 3}
    finally:
        context.close()


if __name__ == "__main__":
    main(check_rtl)
