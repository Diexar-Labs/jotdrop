"""Synthetic Obsidian DOM: no vault, server, account or production data. Run: python scripts/check-card-corner-browser.py.

#109 (mrjo118, 24 and 26 Nov): the cut-off bit of a card's folded corner was painted in the page colour, so it showed as a
square edge on anything else: the amber shadow under the pointer, or another card. It has to be open. The card lies on
magenta for the measurement, a colour the plugin never uses; the cut-off bit shows it at rest, under the pointer and halfway
through the shadow fading in and out, while the flap and the shadow are still there. On the pixels, in light and dark."""
import io
from pathlib import Path
import subprocess

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
css = (ROOT / "styles.css").read_text(encoding="utf-8")
# The view's own code that marks the card with keyboard focus inside (src/focusRing.ts).
focus_ring = subprocess.check_output([
    "node", "node_modules/esbuild/bin/esbuild", "src/focusRing.ts", "--bundle", "--format=iife", "--global-name=FocusRing",
], cwd=ROOT, text=True, encoding="utf-8")
THEMES = {
    "light": "--background-primary:#fbf8f1;--background-secondary:#ffffff;--background-modifier-border:#e2d9c3;--text-normal:#14213d;--text-muted:#56607a",
    "dark": "--background-primary:#0e1626;--background-secondary:#16213a;--background-modifier-border:#2b3a5c;--text-normal:#fbf8f1;--text-muted:#b7bfd0",
}
MAGENTA = (255, 0, 255)

# Pauses every running transition at the given millisecond and returns what was transitioning.
PAUSE = """async (ms) => {
  const paper = document.querySelector('.jotdrop-card-paper');
  getComputedStyle(paper).filter;
  for (let i = 0; i < 5 && !document.getAnimations().length; i++) await new Promise(r => requestAnimationFrame(r));
  const running = document.getAnimations();
  for (const animation of running) { animation.pause(); animation.currentTime = ms; }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  return running.map(a => (a.effect && a.effect.pseudoElement || '') + a.transitionProperty).sort();
}"""


def distance(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge")
    try:
        results = {}
        for theme, variables in THEMES.items():
            page = browser.new_page(viewport={"width": 900, "height": 600})
            page.set_content('<style>body{margin:0;padding:40px;font:16px Arial;background:rgb(255,0,255);color:var(--text-normal);' + variables + '}.jotdrop-card{width:260px}</style><style>' + css + '</style>'
                             '<main class="jotdrop-view"><div class="jotdrop-card" tabindex="0"><span class="jotdrop-card-paper"></span><div class="jotdrop-card-title">Groceries</div><p>Milk and bread</p></div></main>')
            card = page.locator(".jotdrop-card")
            paper = page.locator(".jotdrop-card-paper")
            # Straight for the measurement, so a pixel lands on the same spot of the paper.
            paper.evaluate("(e) => { e.style.rotate = '0deg'; }")

            def sample():
                left, right, bottom = paper.evaluate("(e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.bottom]; }")
                shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
                # "under": just below the paper, in the middle: the amber shadow under the pointer.
                return {"cut": shot.getpixel((round(right) - 2, round(bottom) - 2)), "flap": shot.getpixel((round(right) - 11, round(bottom) - 11)),
                        "under": shot.getpixel((round((left + right) / 2), round(bottom) + 2))}

            def open_corner(found, why):
                assert distance(found["cut"], MAGENTA) <= 6, (theme, why, found)
                assert distance(found["flap"], MAGENTA) > 60, (theme, "the flap is still drawn", found)

            page.mouse.move(890, 590)
            page.wait_for_timeout(400)
            rest = sample()
            open_corner(rest, "at rest the cut-off bit shows what lies under the card")
            card.hover()
            page.wait_for_timeout(400)
            lifted = sample()
            open_corner(lifted, "under the pointer the cut-off bit shows what lies under the card, not a painted corner")
            assert distance(lifted["under"], (244, 196, 88)) <= 6, (theme, "under the pointer the paper lies on the amber shadow", lifted)
            page.mouse.move(890, 590)
            leaving_props = page.evaluate(PAUSE, 75)
            leaving = sample()
            open_corner(leaving, ("fading out", leaving_props))
            page.evaluate("document.getAnimations().forEach(a => a.finish())")
            card.hover()
            entering_props = page.evaluate(PAUSE, 75)
            entering = sample()
            open_corner(entering, ("fading in", entering_props))
            results[theme] = {name: value["cut"] for name, value in (("rest", rest), ("lifted", lifted), ("leaving", leaving), ("entering", entering))}
            page.close()

        # Straight cards (Diexar-Labs/joplin-plugin-jotdrop#48), in light and dark: on a board with the setting on, a pinned card
        # with its own tilt lies straight, without the folded corner, the flap or the tape, and keeps its pushpin. Under the
        # pointer it stays put on a soft grey shadow, not the amber one. The tilt is left on, so a missing rule shows; with the
        # setting off again the card is playful again.
        STYLE = """(card) => { const paper = card.querySelector('.jotdrop-card-paper'), tape = card.querySelector('.jotdrop-card-tape'), s = getComputedStyle(paper);
          return { rotate: s.rotate, translate: s.translate, filter: s.filter, tapeRotate: getComputedStyle(tape).rotate,
            corner: getComputedStyle(paper, '::before').clipPath, flap: getComputedStyle(paper, '::after').content,
            tape: getComputedStyle(tape, '::before').content, pin: getComputedStyle(card.querySelector('.jotdrop-card-quick-pin')).opacity }; }"""
        GREY = "drop-shadow(rgba(0, 0, 0, 0.16) 0px 1px 2px) drop-shadow(rgba(0, 0, 0, 0.07) 0px 1px 3px)"
        for theme, variables in THEMES.items():
            page = browser.new_page(viewport={"width": 900, "height": 600})
            page.set_content('<style>body{margin:0;padding:40px;font:16px Arial;background:rgb(255,0,255);color:var(--text-normal);' + variables + '}.jotdrop-card{width:260px}</style><style>' + css + '</style>'
                             '<main class="jotdrop-view"><div class="jotdrop-grid is-straight"><div class="jotdrop-card is-pinned" style="--jotdrop-tilt: 1.2deg">'
                             '<span class="jotdrop-card-paper"></span><span class="jotdrop-card-tape"></span><button class="jotdrop-card-quick-pin is-active">P</button>'
                             '<div class="jotdrop-card-title">Groceries</div><p>Milk and bread</p></div></div></main>')
            card = page.locator(".jotdrop-card")
            paper = page.locator(".jotdrop-card-paper")

            def pixels():
                left, right, bottom = paper.evaluate("(e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.bottom]; }")
                shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
                return {"right": shot.getpixel((round(right) - 5, round(bottom) - 5)), "left": shot.getpixel((round(left) + 5, round(bottom) - 5)),
                        "under": shot.getpixel((round((left + right) / 2), round(bottom) + 2))}

            page.mouse.move(890, 590)
            page.wait_for_timeout(400)
            rest = card.evaluate(STYLE)
            assert rest["rotate"] == "none" and rest["tapeRotate"] == "none" and rest["corner"] == "none", (theme, rest)
            assert rest["flap"] == "none" and rest["tape"] == "none" and rest["pin"] == "1", (theme, rest)
            seen = pixels()
            assert distance(seen["right"], MAGENTA) > 60 and distance(seen["right"], seen["left"]) <= 6, (theme, "the corner is closed and round", seen)
            card.hover()
            page.wait_for_timeout(400)
            lifted = card.evaluate(STYLE)
            assert lifted["rotate"] == "none" and lifted["translate"] == "none" and lifted["filter"] == GREY, (theme, lifted)
            seen = pixels()
            assert distance(seen["under"], (244, 196, 88)) > 60 and distance(seen["under"], MAGENTA) > 6, (theme, "a grey shadow, not amber", seen)
            assert distance(seen["right"], seen["left"]) <= 6, (theme, "the corner stays closed under the pointer", seen)
            page.mouse.move(890, 590)
            page.locator(".jotdrop-grid").evaluate("(e) => e.classList.remove('is-straight')")
            page.wait_for_timeout(400)
            back = card.evaluate(STYLE)
            assert back["rotate"] == "1.2deg" and back["corner"] != "none" and back["flap"] == '""' and back["tape"] == '""', (theme, back)
            results[theme + " straight"] = seen["under"]
            page.close()

        # A touch screen (Diexar-Labs/joplin-plugin-jotdrop#48, mrjo118 on 7 Dec; Eric: every app reacts the same way, only the
        # look may differ): a phone keeps :hover on the card it last touched, so the hover look is for a mouse only, for playful
        # and straight cards alike, as in the web app. A tap, and :hover forced on the card through the DevTools protocol, leave
        # the card as it was at rest; keyboard focus inside the card still shows the hover look.
        for look in ("playful", "straight"):
            context = browser.new_context(viewport={"width": 393, "height": 700}, has_touch=True, is_mobile=True)
            page = context.new_page()
            page.set_content('<style>body{margin:0;padding:40px;font:16px Arial;' + THEMES["light"] + '}.jotdrop-card{width:260px}</style><style>' + css + '</style>'
                             '<main class="jotdrop-view"><div class="jotdrop-grid' + (' is-straight' if look == "straight" else '') + '"><div class="jotdrop-card is-pinned" style="--jotdrop-tilt: 1.2deg">'
                             '<span class="jotdrop-card-paper"></span><span class="jotdrop-card-tape"></span><button class="jotdrop-card-quick-pin is-active">P</button>'
                             '<div class="jotdrop-card-title">Groceries</div><p>Milk and bread</p></div></div></main>')
            page.add_script_tag(content=focus_ring)
            page.evaluate("() => { window.stopFocusRing = FocusRing.watchFocusRing(document.querySelector('.jotdrop-view')); }")
            assert page.evaluate("matchMedia('(hover: none)').matches"), "the test screen has no hover, like a phone"
            card = page.locator(".jotdrop-card")
            rest = card.evaluate(STYLE)
            # Keyboard first: after a tap on the title, Tab would start after it, where nothing can take the focus.
            page.keyboard.press("Tab")
            page.wait_for_timeout(400)
            focused = card.evaluate(STYLE)
            if look == "playful":
                assert focused["translate"] == "-2px -2px" and "244, 196, 88" in focused["filter"], (look, "keyboard focus lifts the card", focused)
            else:
                assert focused["translate"] == "none" and focused["filter"] == GREY, (look, "keyboard focus shows the grey shadow", focused)
            page.evaluate("document.activeElement.blur()")
            card.locator(".jotdrop-card-title").tap()
            page.wait_for_timeout(400)
            tapped = card.evaluate(STYLE)
            cdp = context.new_cdp_session(page)
            cdp.send("DOM.enable")
            cdp.send("CSS.enable")
            node = cdp.send("DOM.querySelector", {"nodeId": cdp.send("DOM.getDocument")["root"]["nodeId"], "selector": ".jotdrop-card"})["nodeId"]
            cdp.send("CSS.forcePseudoState", {"nodeId": node, "forcedPseudoClasses": ["hover"]})
            page.wait_for_timeout(400)
            hovered = card.evaluate(STYLE)
            for name, seen in (("a tap", tapped), ("a :hover that stays", hovered)):
                assert seen["translate"] == rest["translate"] == "none" and seen["filter"] == rest["filter"], (look, name, rest, seen)
            results["touch " + look] = {"rest": rest["filter"], "hover": hovered["filter"], "focus": focused["filter"]}
            context.close()

        # Less motion: the shadow comes and goes at once.
        page = browser.new_page(viewport={"width": 900, "height": 600}, reduced_motion="reduce")
        page.set_content('<style>body{' + THEMES["light"] + '}</style><style>' + css + '</style><main class="jotdrop-view"><div class="jotdrop-card"><span class="jotdrop-card-paper"></span></div></main>')
        duration = page.locator(".jotdrop-card-paper").evaluate("(e) => getComputedStyle(e).transitionDuration")
        assert set(duration.replace(" ", "").split(",")) == {"0s"}, duration
    finally:
        browser.close()
print(results)
print("PASS card corner (#109), straight cards and touch (joplin-plugin-jotdrop#48)")
