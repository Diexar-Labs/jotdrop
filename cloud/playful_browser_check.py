"""Run: python cloud/playful_browser_check.py. Synthetic check: the playful details of design A (Eric, 27 Oct)
show at the right moment only: a new note drops in and is stamped once the cloud holds it, a pin wiggles,
a tick is struck through with a pen, a card keeps its own angle, and less motion turns movement into a fade."""
import io
import sys
sys.dont_write_bytecode = True
from PIL import Image
from browser_check import main

# Every card, stamp, pin and task row the app adds, with what it looked like at that moment.
WATCH = """() => {
  window.added = [];
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      for (const element of [node, ...node.querySelectorAll('.card-stamp, .card-pin, .task-row')]) {
        const card = element.closest('.note-card');
        if (!card) continue;
        window.added.push({
          kind: element.matches('.card-stamp') ? 'stamp' : element.matches('.card-pin') ? 'pin' : element.matches('.task-row') ? 'task' : element.matches('.note-card') ? 'card' : 'other',
          path: card.dataset.path, revision: card.dataset.revision || null, classes: element.className.baseVal ?? element.className,
          checked: element.matches('.task-row') ? element.querySelector('input').checked : null,
          animation: getComputedStyle(element).animationName,
          tape: getComputedStyle(card.querySelector('.card-tape'), '::before').content,
        });
      }
    }
  }).observe(document.getElementById('items'), { childList: true, subtree: true });
}"""


# Pauses every running transition at the given millisecond and returns what was transitioning.
PAUSE = """async (ms) => {
  const paper = document.querySelector('.note-card .card-paper');
  getComputedStyle(paper).filter;
  for (let i = 0; i < 5 && !document.getAnimations().length; i++) await new Promise(r => requestAnimationFrame(r));
  const running = document.getAnimations();
  for (const animation of running) { animation.pause(); animation.currentTime = ms; }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  return running.map(a => (a.effect && a.effect.pseudoElement || '') + a.transitionProperty).sort();
}"""


MAGENTA = (255, 0, 255)


def corner_is_open(page, card):
    """#109 (mrjo118): the cut-off bit of the folded corner was painted in the page colour, so it showed as a square edge on
    anything else: the amber shadow, or another card. It has to be open. Under the card lies magenta for the measurement, a
    colour the app never uses; the cut-off bit shows it at rest, under the pointer and halfway through the shadow fading in
    and out, while the flap and the shadow are still there."""
    paper = card.locator(".card-paper")
    # Straight for the measurement, so a pixel lands on the same spot of the paper (through the CSSOM: the CSP allows no <style>).
    paper.evaluate("(e) => { e.style.rotate = '0deg'; e.closest('#items').style.background = 'rgb(255, 0, 255)'; }")

    def sample():
        left, right, bottom = paper.evaluate("(e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.bottom]; }")
        shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
        # "under": just below the paper, in the middle: the backdrop at rest, the shadow under the pointer.
        return {"cut": shot.getpixel((round(right) - 2, round(bottom) - 2)), "flap": shot.getpixel((round(right) - 11, round(bottom) - 11)),
                "under": shot.getpixel((round((left + right) / 2), round(bottom) + 2))}

    def distance(a, b):
        return max(abs(x - y) for x, y in zip(a, b))

    def open_corner(found, why):
        assert distance(found["cut"], MAGENTA) <= 6, (why, found)
        assert distance(found["flap"], MAGENTA) > 60, ("the flap is still drawn", found)

    page.mouse.move(5, 5)
    page.wait_for_timeout(400)
    rest = sample()
    open_corner(rest, "at rest the cut-off bit shows what lies under the card")
    assert distance(rest["under"], MAGENTA) <= 6, ("no shadow at rest", rest)
    card.hover()
    page.wait_for_timeout(400)
    lifted = sample()
    open_corner(lifted, "under the pointer the cut-off bit shows what lies under the card, not a painted corner")
    assert distance(lifted["under"], (244, 196, 88)) <= 6, ("under the pointer the paper lies on the amber shadow", lifted)
    page.mouse.move(5, 5)
    leaving_props = page.evaluate(PAUSE, 75)
    open_corner(sample(), ("fading out", leaving_props))
    page.evaluate("document.getAnimations().forEach(a => a.finish())")
    card.hover()
    entering_props = page.evaluate(PAUSE, 75)
    open_corner(sample(), ("fading in", entering_props))
    page.evaluate("document.getAnimations().forEach(a => a.finish())")
    paper.evaluate("(e) => { e.style.rotate = ''; e.closest('#items').style.background = ''; }")


GREY = "drop-shadow(rgba(0, 0, 0, 0.16) 0px 1px 2px) drop-shadow(rgba(0, 0, 0, 0.07) 0px 1px 3px)"


def check_straight(page, card):
    """Straight cards (Diexar-Labs/joplin-plugin-jotdrop#48), on a pinned card: no tilt, no folded corner, no flap, no tape,
    the pushpin stays; under the pointer the card stays put on a soft grey shadow instead of the amber one."""
    style = """(e) => { const s = getComputedStyle(e), t = getComputedStyle(e.closest('.note-card').querySelector('.card-tape')),
      p = e.closest('.note-card').querySelector('.card-pin');
      return { rotate: s.rotate, translate: s.translate, filter: s.filter, tapeRotate: t.rotate,
        corner: getComputedStyle(e, '::before').clipPath, flap: getComputedStyle(e, '::after').content,
        tape: getComputedStyle(e.closest('.note-card').querySelector('.card-tape'), '::before').content,
        pin: p.getAttribute('aria-pressed'), pinShown: getComputedStyle(p).opacity }; }"""
    paper = card.locator(".card-paper")
    button = page.locator("#straight-cards")
    assert button.is_visible() and button.get_attribute("aria-pressed") == "false" and button.inner_text() == "Straight cards"
    button.click()
    # The state is in words too, not only in a colour.
    assert button.get_attribute("aria-pressed") == "true" and button.inner_text() == "✓ Straight cards"
    assert page.evaluate("document.documentElement.dataset.cards") == "straight"
    page.mouse.move(5, 5)
    page.wait_for_timeout(300)
    rest = paper.evaluate(style)
    assert rest["rotate"] == "none" and rest["tapeRotate"] == "none" and rest["corner"] == "none", rest
    assert rest["flap"] == "none" and rest["tape"] == "none" and rest["filter"] == "none", rest
    assert rest["pin"] == "true" and rest["pinShown"] == "1", rest
    # A chosen card's ring follows the paper, so its corner is round now too.
    ring = card.evaluate("(e) => { e.classList.add('is-selected'); const c = getComputedStyle(e, '::before').clipPath; e.classList.remove('is-selected'); return c; }")
    assert ring == "none", ring
    # On the pixels: the corner is closed and round, the same as the bottom left one. Magenta under the card, as above.
    paper.evaluate("(e) => { e.closest('#items').style.background = 'rgb(255, 0, 255)'; }")
    left, right, bottom = paper.evaluate("(e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.bottom]; }")

    def pixels():
        shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
        return {"right": shot.getpixel((round(right) - 5, round(bottom) - 5)), "left": shot.getpixel((round(left) + 5, round(bottom) - 5)),
                "under": shot.getpixel((round((left + right) / 2), round(bottom) + 2))}

    def distance(a, b):
        return max(abs(x - y) for x, y in zip(a, b))

    seen = pixels()
    assert distance(seen["right"], MAGENTA) > 60 and distance(seen["right"], seen["left"]) <= 6, ("the corner is closed", seen)
    card.hover()
    page.wait_for_timeout(400)
    lifted = paper.evaluate(style)
    assert lifted["rotate"] == "none" and lifted["translate"] == "none" and lifted["filter"] == GREY, lifted
    seen = pixels()
    assert distance(seen["under"], (244, 196, 88)) > 60 and distance(seen["under"], MAGENTA) > 6, ("a grey shadow, not amber", seen)
    assert distance(seen["right"], seen["left"]) <= 6, ("the corner stays closed under the pointer", seen)
    paper.evaluate("(e) => { e.closest('#items').style.background = ''; }")
    # Off again: the playful look is back.
    page.mouse.move(5, 5)
    button.click()
    page.wait_for_timeout(300)
    back = paper.evaluate(style)
    assert button.get_attribute("aria-pressed") == "false" and page.evaluate("document.documentElement.dataset.cards") == "", back
    assert back["rotate"] not in ("none", "0deg") and back["flap"] == '""' and back["tape"] == '""' and back["corner"] != "none", back


def check_playful(browser, url, token):
    context = browser.new_context(viewport={"width": 1100, "height": 1000})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def synced():
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def card(text):
        return page.locator(".note-card").filter(has_text=text)

    def added(kind, path):
        return [item for item in page.evaluate("window.added") if item["kind"] == kind and item["path"] == path]

    def new_note(name, content):
        page.locator("#new-note").click()
        page.locator("#note-path").fill(f"notes/{name}.md")
        page.locator("#note-content").fill(content)
        page.locator('#editor-form button[type="submit"]').click()
        synced()
        # The stamp shows for 1.8 s once the cloud has the note.
        page.wait_for_timeout(2200)

    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic playful passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        synced()

        # An empty list points to New note in handwriting.
        assert "New note" in page.locator(".empty-state .empty-hint").inner_text()

        page.evaluate(WATCH)
        new_note("Groceries", "# Groceries\n\n- [ ] Milk\n- [ ] Bread")
        path = "notes/Groceries.md"
        cards = added("card", path)
        assert "is-dropped" in cards[0]["classes"] and cards[0]["animation"] == "drop", cards
        stamps = added("stamp", path)
        # Stamped only on the version the cloud confirmed, never while it was still on its way.
        assert stamps and all(item["revision"] for item in stamps), (stamps, cards)
        assert not card("Groceries").locator(".card-stamp").count()
        # The folded corner, like the logo.
        assert page.evaluate("getComputedStyle(document.querySelector('.card-paper'), '::after').content") == '""'

        # A card keeps its own small angle across renders, also under the pointer, where it lifts onto an amber shadow.
        page.mouse.move(5, 5)
        page.wait_for_timeout(300)
        angle = page.evaluate("getComputedStyle(document.querySelector('.card-paper')).rotate")
        assert angle not in ("none", "0deg"), angle
        # Only the paper turns: the card with the text stays straight, so the text stays sharp.
        assert page.evaluate("getComputedStyle(document.querySelector('.note-card')).rotate") == "none"
        paper = card("Groceries").locator(".card-paper")
        resting = paper.evaluate("(element) => getComputedStyle(element).rotate")
        card("Groceries").hover()
        page.wait_for_timeout(300)
        lifted = paper.evaluate("(element) => { const style = getComputedStyle(element); return [style.rotate, style.translate, style.filter]; }")
        assert lifted[0] == resting and lifted[1] == "-2px -2px" and "drop-shadow(rgb(244, 196, 88) 5px 5px 0px)" in lifted[2], lifted
        # #109: the folded corner is cut off for real, on the pixels, also while the shadow comes and goes.
        corner_is_open(page, card("Groceries"))

        # Ticking strikes the task through with a pen; the other task has no stroke.
        page.evaluate("window.added = []")
        card("Groceries").locator(".task-row input").first.check()
        synced()
        rows = [item for item in added("task", path) if item["checked"]]
        assert any("just-struck" in item["classes"] for item in rows), rows
        strokes = card("Groceries").locator(".strike")
        assert strokes.nth(0).is_visible() and not strokes.nth(1).is_visible()
        # The ticked box keeps focus, and a card with focus stands straight too.
        page.locator("#search").focus()
        page.mouse.move(5, 5)
        page.wait_for_timeout(300)
        assert page.evaluate("getComputedStyle(document.querySelector('.card-paper')).rotate") == angle, "a re-render changed the card's angle"

        # Pinning wiggles the pin and sticks tape on the card; no stamp, since the note is not new.
        page.evaluate("window.added = []")
        card("Groceries").get_by_role("button", name="Pin", exact=True).click()
        synced()
        pins = added("pin", path)
        assert any("wiggling" in item["classes"] for item in pins), pins
        assert any("just-pinned" in item["classes"] and item["tape"] == '""' for item in added("card", path)), added("card", path)
        assert not added("stamp", path)
        # The tape lies on top of the card's content, also over a cover photo.
        assert card("Groceries").locator(".card-tape").evaluate("(element) => getComputedStyle(element).zIndex") == "1"

        # Straight cards, on and off again (Diexar-Labs/joplin-plugin-jotdrop#48).
        check_straight(page, card("Groceries"))

        # With less motion nothing moves, but a new note and its stamp still show, as a fade.
        page.emulate_media(reduced_motion="reduce")
        # The shadow comes and goes at once then, it does not fade.
        assert page.evaluate("getComputedStyle(document.querySelector('.card-paper')).transitionDuration") == "0s"
        page.evaluate("window.added = []")
        new_note("Quiet", "# Quiet\n\nA calm note.")
        cards = added("card", "notes/Quiet.md")
        assert cards[0]["animation"] == "fade-in", cards
        stamps = added("stamp", "notes/Quiet.md")
        assert stamps and stamps[0]["animation"] == "stamp-fade", stamps
        # The straight cards choice is kept on this browser, also before signing in again.
        page.locator("#straight-cards").click()
        page.reload(wait_until="networkidle")
        assert page.evaluate("[document.documentElement.dataset.cards, localStorage.getItem('jotdrop-straight-cards')]") == ["straight", "on"]
        assert page.locator("#straight-cards").get_attribute("aria-pressed") == "true"
        assert not errors, errors
        return {"empty_hint": True, "new_note_drops": True, "stamp_after_cloud": True, "fold": True, "stable_tilt": True, "pen_strike": True, "pin_wiggle_tape": True, "straight_cards": True, "less_motion_fades": True}
    finally:
        context.close()


if __name__ == "__main__":
    main(check_playful)
