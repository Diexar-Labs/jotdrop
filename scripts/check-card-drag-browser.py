"""Synthetic Obsidian DOM: no vault, server, account or production data. Run: python scripts/check-card-drag-browser.py.

The look of a drag in manual order (#177), as in the web app: the card a drag would land on gets the outline of a selected
card (no bar above or below it any more), the card under the mouse does not lift or cast the amber shadow while a card is
carried, the copy that follows the pointer lies above the cards without the "Sealed" stamp, and on a touch screen holding a
card picks it up instead of selecting its text or opening the phone's menu. Playful and straight cards."""
from pathlib import Path
import re
import sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
css = (ROOT / "styles.css").read_text(encoding="utf-8")
THEME = "--background-primary:#fbf8f1;--background-secondary:#ffffff;--background-modifier-border:#e2d9c3;--text-normal:#14213d;--text-muted:#56607a;--interactive-accent:#7b6cd9"


def card(cid, extra=""):
    return (f'<div class="jotdrop-card{extra}" id="{cid}" style="--jotdrop-tilt: 1.2deg"><span class="jotdrop-card-paper"></span>'
            f'<span class="jotdrop-card-tape"></span><div class="jotdrop-card-title">{cid}</div><p>Milk and bread</p></div>')


def board(look):
    straight = " is-straight" if look == "straight" else ""
    return ('<style>body{margin:0;padding:40px;font:16px Arial;' + THEME + '}.jotdrop-card{width:260px}</style><style>' + css + '</style>'
            f'<main class="jotdrop-view"><div class="jotdrop-grid{straight}"><div class="jotdrop-grid-inner"><div class="jotdrop-grid-col">'
            + card("selected", " is-selected") + card("target") + card("dragged")
            + '</div></div><div class="jotdrop-card card-drag-copy" id="copy" style="position:fixed;left:420px;top:60px;width:260px;pointer-events:none">'
            '<span class="jotdrop-card-paper"></span><span class="jotdrop-card-stamp">Sealed</span><div class="jotdrop-card-title">copy</div></div>'
            '</div></main>')


OUTLINE = "(e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join(' '); }"
PAPER = "(e) => { const s = getComputedStyle(e.querySelector('.jotdrop-card-paper')); return { translate: s.translate, filter: s.filter }; }"
STILL = "() => Promise.all(document.getAnimations().map((a) => { a.finish(); return a.finished; }))"

failures = []


def check(name, condition, detail):
    print(("ok   " if condition else "FAIL ") + name + ("" if condition else f": {detail}"))
    if not condition:
        failures.append(name)


with sync_playwright() as p:
    browser = p.chromium.launch(channel=sys.argv[1] if len(sys.argv) > 1 else "msedge")
    try:
        for look in ("playful", "straight"):
            page = browser.new_page(viewport={"width": 900, "height": 900})
            page.set_content(board(look))
            target = page.locator("#target")
            selected = page.locator("#selected")

            target.evaluate("(e) => e.classList.add('drop-target')")
            rim, chosen = target.evaluate(OUTLINE), selected.evaluate(OUTLINE)
            check(f"{look}: the card a drag would land on has the outline of a selected card", rim == chosen and not rim.startswith("none"), {"target": rim, "selected": chosen})

            # A mouse over the target while nothing is carried: the card lifts as before (sanity).
            page.locator("#dragged").evaluate("(e) => e.classList.add('is-dragging')")
            page.mouse.move(10, 10)
            page.evaluate(STILL)
            rest = target.evaluate(PAPER)
            box = target.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.evaluate(STILL)
            hovered = target.evaluate(PAPER)
            check(f"{look}: without a drag the card under the mouse still shows its hover look", hovered != rest, {"rest": rest, "hover": hovered})

            page.evaluate("document.documentElement.classList.add('is-card-dragging')")
            page.evaluate(STILL)
            carried = target.evaluate(PAPER)
            check(f"{look}: while a card is carried the card under the mouse stays as at rest", carried == rest, {"rest": rest, "while carried": carried})
            cursor = target.evaluate("(e) => getComputedStyle(e).cursor")
            check(f"{look}: the pointer shows a closed hand while a card is carried", cursor == "grabbing", cursor)

            faded = page.locator("#dragged").evaluate("(e) => getComputedStyle(e).opacity")
            check(f"{look}: the card being carried fades", faded == "0.45", faded)
            copy = page.locator("#copy").evaluate("(e) => ({ z: getComputedStyle(e).zIndex, stamp: getComputedStyle(e.querySelector('.jotdrop-card-stamp')).display })")
            check(f"{look}: the copy lies above the cards and has no Sealed stamp", copy["z"] not in ("auto", "0") and int(copy["z"]) > 0 and copy["stamp"] == "none", copy)

            page.evaluate("document.documentElement.classList.remove('is-card-dragging')")
            text = target.evaluate("(e) => getComputedStyle(e).userSelect")
            check(f"{look}: with a mouse the text on a card can still be selected", text != "none", text)
            page.close()

            # A phone: holding a card picks it up, so the press must not select its text or open the phone's own menu.
            context = browser.new_context(viewport={"width": 393, "height": 700}, has_touch=True, is_mobile=True)
            phone = context.new_page()
            phone.set_content(board(look))
            assert phone.evaluate("matchMedia('(hover: none)').matches"), "the test screen has no hover, like a phone"
            held = phone.locator("#target").evaluate("(e) => { const s = getComputedStyle(e); return [s.userSelect, CSS.supports('-webkit-touch-callout', 'none') ? s.getPropertyValue('-webkit-touch-callout') : null]; }")
            # A desktop browser does not know the phone's menu property and drops it: then the rule itself is read.
            if held[1] is None:
                held[1] = "none" if re.search(r"@media \(hover: none\) \{\s*\.jotdrop-card \{[^}]*-webkit-touch-callout: none;", css) else "not set"
            check(f"{look}: on a touch screen a held card selects no text and opens no menu", held == ["none", "none"], held)
            context.close()
    finally:
        browser.close()

if failures:
    print(f"check-card-drag-browser: {len(failures)} failed")
    sys.exit(1)
print("check-card-drag-browser: ok")
