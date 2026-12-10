"""Synthetic checks of a long press on an Obsidian card (src/longPress.ts), with a real mouse in Chromium.
In memory only: no vault, no network, no real Obsidian.

Two quick clicks on Archive under two cards left the board in "1 selected": the first archive draws the board again,
the second card is replaced while its button is still pressed, the release never reaches the old card and its long
press fires anyway. A press on a control of the card is the control's own, and a card that left the page selects nothing."""
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import sync_playwright


root = Path(__file__).resolve().parent.parent
bundle = subprocess.run([
    "node", "node_modules/esbuild/bin/esbuild", "--bundle", "--format=iife", "--global-name=LP", "--loader=ts",
    "--sourcefile=entry.ts",
], input="export * from './src/longPress.ts';\n", cwd=root, text=True, encoding="utf-8",
    capture_output=True, check=True).stdout

PAGE = """<style>
  body { font: 16px Arial; margin: 20px; }
  .card { width: 300px; height: 260px; border: 1px solid #888; padding: 10px; box-sizing: border-box; }
  .card button, .card a, .card label, .card audio { display: block; margin-top: 10px; }
</style>
<div id="board"></div>"""

# Each card is a fresh element, the way the view draws the board again; fires and clicks are counted per card name.
# A card with `drag` can be moved in manual order (#177): there a finger that holds still picks it up, and the drag code
# selects it when that finger lets go without moving.
SETUP = """(drag) => {
  window.fires = []; window.clicks = [];
  window.makeCard = (name) => {
    const card = document.createElement('div');
    card.className = 'card'; card.dataset.name = name;
    if (drag) card.dataset.drag = 'others';
    card.innerHTML = '<div class="thumb"><img alt="" width="120" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>'
      + '<p class="body">Text of ' + name + '</p><button class="archive">Archive</button>'
      + '<a href="#x" class="link">A link</a><label class="tick"><input type="checkbox"> Task</label>';
    card.addEventListener('click', () => window.clicks.push(name));
    LP.attachLongPress(card, () => window.fires.push(name), () => Boolean(card.dataset.drag));
    return card;
  };
  document.getElementById('board').replaceChildren(makeCard('A'));
}"""

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=sys.argv[1] if len(sys.argv) > 1 else "msedge")
    failures = []
    try:
        page = browser.new_page(viewport={"width": 800, "height": 600})
        page.route("**/*", lambda route: route.abort())
        page.set_content(PAGE)
        page.add_script_tag(content=bundle)

        def fresh(drag=False):
            page.evaluate(SETUP, drag)

        def centre(selector):
            box = page.locator(selector).bounding_box()
            return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

        def state():
            return page.evaluate("({ fires: window.fires, clicks: window.clicks })")

        def check(name, condition, detail):
            print(("ok   " if condition else "FAIL ") + name + ("" if condition else f": {detail}"))
            if not condition:
                failures.append(name)

        # 1. A long press on the card's text selects it once, and the click that follows does not open it.
        fresh()
        page.mouse.move(*centre(".card .body"))
        page.mouse.down()
        page.wait_for_timeout(700)
        page.mouse.up()
        page.wait_for_timeout(100)
        s = state()
        check("a long press on the text selects the card once and eats its click", s == {"fires": ["A"], "clicks": []}, s)

        # 1b. The card's picture is no control: a long press on it selects the card (link and video cards are mostly picture).
        fresh()
        page.mouse.move(*centre(".card .thumb img"))
        page.mouse.down()
        page.wait_for_timeout(700)
        page.mouse.up()
        page.wait_for_timeout(100)
        s = state()
        check("a long press on the card's picture selects the card", s == {"fires": ["A"], "clicks": []}, s)

        # 2. A short click on the text opens the card (the view's own click) and selects nothing.
        fresh()
        page.mouse.click(*centre(".card .body"))
        page.wait_for_timeout(700)
        s = state()
        check("a short click on the text only clicks", s == {"fires": [], "clicks": ["A"]}, s)

        # 3. A press that moves is no long press.
        fresh()
        x, y = centre(".card .body")
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 30, y, steps=3)
        page.wait_for_timeout(700)
        page.mouse.up()
        s = state()
        check("a press that moves selects nothing", s["fires"] == [], s)

        # 4. Holding a control of the card (Archive, a link, a task's tick box) never selects the card.
        for selector, label in ((".card .archive", "the Archive button"), (".card .link", "a link"), (".card .tick input", "a tick box")):
            fresh()
            page.mouse.move(*centre(selector))
            page.mouse.down()
            page.wait_for_timeout(700)
            page.mouse.up()
            page.wait_for_timeout(100)
            s = state()
            check(f"holding {label} selects nothing", s["fires"] == [], s)

        # 5. The board is drawn again while the card's text is pressed: the release lands on the new card, and the old
        #    card, no longer in the page, must not select anything.
        fresh()
        page.mouse.move(*centre(".card .body"))
        page.mouse.down()
        page.wait_for_timeout(100)
        page.evaluate("() => document.querySelector('.card').replaceWith(makeCard('A'))")
        page.wait_for_timeout(100)
        page.mouse.up()
        page.wait_for_timeout(700)
        s = state()
        check("a card drawn again under a pressed mouse selects nothing", s["fires"] == [], s)

        # 6. The report itself: Archive under a card, and the board is drawn again before the release.
        fresh()
        page.mouse.move(*centre(".card .archive"))
        page.mouse.down()
        page.wait_for_timeout(100)
        page.evaluate("() => document.querySelector('.card').replaceWith(makeCard('A'))")
        page.wait_for_timeout(100)
        page.mouse.up()
        page.wait_for_timeout(700)
        s = state()
        check("Archive pressed while the board is drawn again selects nothing", s["fires"] == [], s)

        # 7. Manual order (#177). A mouse that holds still on a card that can move still selects it; a mouse that moves
        #    picks the card up, and that stops the clock (cancelLongPress) so the card is not also selected mid-drag.
        fresh(drag=True)
        page.mouse.move(*centre(".card .body"))
        page.mouse.down()
        page.wait_for_timeout(700)
        page.mouse.up()
        page.wait_for_timeout(100)
        s = state()
        check("a mouse held on a card that can move selects it", s == {"fires": ["A"], "clicks": []}, s)

        fresh(drag=True)
        page.mouse.move(*centre(".card .body"))
        page.mouse.down()
        page.wait_for_timeout(100)
        stopped = page.evaluate("() => typeof LP.cancelLongPress === 'function' && (LP.cancelLongPress(), true)")
        page.wait_for_timeout(700)
        page.mouse.up()
        s = state()
        check("picking the card up stops the clock", stopped and s["fires"] == [], {"cancelLongPress": stopped, **s})

        # 8. A finger (touch events through the DevTools protocol). On a card that can move, holding still is the drag
        #    code's: it selects the card when the finger lets go, so the long press must not select it as well.
        #    Elsewhere a finger long press selects, as before.
        touch = browser.new_context(viewport={"width": 800, "height": 600}, has_touch=True)
        try:
            page = touch.new_page()
            page.route("**/*", lambda route: route.abort())
            page.set_content(PAGE)
            page.add_script_tag(content=bundle)
            cdp = touch.new_cdp_session(page)

            def hold(selector):
                x, y = centre(selector)
                cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
                page.wait_for_timeout(700)
                cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
                page.wait_for_timeout(100)

            fresh(drag=True)
            hold(".card .body")
            s = state()
            check("a finger held on a card that can move leaves selecting to the drag code", s["fires"] == [], s)

            fresh(drag=False)
            hold(".card .body")
            s = state()
            check("a finger held on a card that cannot move selects it", s["fires"] == ["A"], s)
        finally:
            touch.close()
    finally:
        browser.close()

if failures:
    print(f"check-long-press-browser: {len(failures)} failed")
    sys.exit(1)
print("check-long-press-browser: ok")
