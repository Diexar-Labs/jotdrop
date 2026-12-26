"""Run: python cloud/drag_browser_check.py [browser-channel]. Synthetic account on a local test server.

jotdrop #177 (mrjo118, 6 Dec): in "Manual order" a card moves as on the Joplin board (joplin-plugin-jotdrop#37) and as in
the Android app. The card under the pointer gets an outline all round and the dragged card takes its place; a copy of
the dragged card follows the pointer. With a finger: holding still picks the card up, moving drags it, letting go
without moving selects it, and a finger that moves straight away scrolls. The page's own drag code replaces the
browser's, so the time bar of the audio player on a card moves with the mouse again.

Every round is reported, so one run on an old copy shows all that is missing."""
import io
import sys
import wave
sys.dont_write_bytecode = True
from browser_check import main

# Newest first on the board: S (a sound), A (a file), B (a link), C, D (a task), E, F, G.
# In Firefox and WebKit only the mouse rounds run, without the two on the player: a finger needs Chromium's own input,
# and the player is the browser's own, with its time bar and its menu in other places.
CHROMIUM = sys.argv[1:2] not in (["firefox"], ["webkit"])

NOTES = [
    ("080001 G", "# Card G\n\nSeventh.", None),
    ("080002 F", "# Card F\n\nSixth.", None),
    ("080003 E", "# Card E\n\nFifth.", None),
    ("080004 D", "# Card D\n\n- [ ] Task", None),
    ("080005 C", "# Card C\n\nThird.", None),
    ("080006 B", "# Card B\n\nSee https://example.com/page for more.", None),
    ("080007 A", "# Card A\n\nWith a file.", "list.txt"),
    ("080008 S", "# Card S\n\nA sound.", "memo.wav"),
]

STATE = """() => { const names = (selector) => [...document.querySelectorAll(selector)].map((card) => card.querySelector('h3').textContent);
    return { dragging: names('#items .note-card.is-dragging'), targets: names('#items .note-card.drop-target'),
        selected: names('#items .note-card.is-selected'), copies: document.querySelectorAll('.card-drag-copy').length,
        editor: document.getElementById('editor').open, menus: document.querySelectorAll('.card-menu').length,
        bar: !document.getElementById('selection-bar').hidden, text: String(getSelection()) }; }"""

COPY = """([x, y]) => { const copy = document.querySelector('.card-drag-copy'); if (!copy) return null;
    const box = copy.getBoundingClientRect(), style = getComputedStyle(copy), under = document.elementFromPoint(x, y);
    return { left: box.left, top: box.top, width: box.width, position: style.position, pointer: style.pointerEvents, shown: style.visibility,
        hidden: copy.getAttribute('aria-hidden'), inert: copy.inert, font: style.font, cardFont: getComputedStyle(document.querySelector('#items .note-card.is-dragging')).font,
        onBoard: Boolean(copy.closest('#items')), ids: copy.querySelectorAll('[id], [for]').length,
        players: copy.querySelectorAll('audio, video').length, underCopy: Boolean(under && under.closest('.card-drag-copy')) }; }"""


def silence(seconds):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\x00\x00" * 8000 * seconds)
    return buf.getvalue()


class Lost(Exception):
    """The page did not come back after a round."""


def take_place(order, moved, target):
    """The dragged card takes the target's place and the cards in between shift one place."""
    rest = [title for title in order if title != moved]
    rest.insert(order.index(target), moved)
    return rest


def check(browser, url, token, phone, failed):
    where = "phone" if phone else "desktop"
    # The phone screen is tall: under the menu and the heading every card is in sight, clear of the edges where a drag
    # scrolls the page.
    # 1100 high on the desktop: the card about the Android app stands above the notes, and every card must be in view.
    context = browser.new_context(viewport={"width": 412, "height": 3400} if phone else {"width": 1280, "height": 1100}, has_touch=phone, is_mobile=phone)
    context.route("https://example.com/**", lambda route: route.fulfill(status=200, content_type="text/html", body="synthetic page"))
    page = context.new_page()
    cdp = context.new_cdp_session(page) if phone else None
    errors, before = [], len(failed)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def synced():
        # A save that lands while a sync runs can wait for the next round, half a minute later.
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for(timeout=70000)

    def card(title):
        return page.locator("#items .note-card").filter(has=page.locator("h3", has_text=title))

    def order():
        return page.locator("#items .note-card h3").all_text_contents()

    def state():
        return page.evaluate(STATE)

    def revisions():
        return page.evaluate("() => Object.fromEntries([...document.querySelectorAll('#items .note-card')].map((card) => [card.querySelector('h3').textContent, card.dataset.revision]))")

    def at(title, part="h3"):
        """A point on a card to press: on its title unless another part is named."""
        box = card(title).locator(part).first.bounding_box()
        return box["x"] + min(40, box["width"] / 2), box["y"] + box["height"] / 2

    def until(script, seconds=10):
        # The app's content policy forbids eval, which wait_for_function needs.
        for _ in range(seconds * 10):
            if page.evaluate(script):
                return
            page.wait_for_timeout(100)
        raise AssertionError(f"timed out waiting for {script}")

    def landed(expected):
        for _ in range(50):
            if order() == expected:
                break
            page.wait_for_timeout(100)
        assert order() == expected, f"the cards are {order()}, expected {expected}"
        synced()

    def untouched(cards, saved, what):
        page.wait_for_timeout(700)
        assert order() == cards, f"{what}: the cards moved to {order()}"
        assert revisions() == saved, f"{what}: a note was saved"

    def editor_open():
        return page.locator("#editor").evaluate("dialog => dialog.open")

    def close_editor():
        if editor_open():
            page.locator("#close-editor").click()
            page.locator("#editor:not([open])").wait_for(state="attached")

    def redraw(wait=250):
        """What a sync does: the page is asked to draw the board again."""
        page.evaluate("document.getElementById('search').dispatchEvent(new Event('input'))")
        page.wait_for_timeout(wait)

    def probe(title):
        card(title).evaluate("node => { window.probe = node; }")

    def probe_kept():
        return page.evaluate("window.probe.isConnected")

    # A finger, through the browser's own touch input: start, move and end, with the pauses of a hand.
    def touch(kind, x=None, y=None):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [] if x is None else [{"x": x, "y": y}]})

    def hold(x, y, ms=450, restless=False):
        touch("touchStart", x, y)
        if restless:
            # A real finger is never quite still.
            for dx, dy in ((3, 2), (-2, 3), (1, -2)):
                page.wait_for_timeout(80)
                touch("touchMove", x + dx, y + dy)
            ms -= 240
        page.wait_for_timeout(ms)

    def slide(start, end, steps=10, pause=30):
        for i in range(1, steps + 1):
            touch("touchMove", start[0] + (end[0] - start[0]) * i / steps, start[1] + (end[1] - start[1]) * i / steps)
            page.wait_for_timeout(pause)

    def lift():
        touch("touchEnd")
        page.wait_for_timeout(300)

    def pull(start, end):
        """Press at start and move to end, past the few pixels a click may wander; the button stays down."""
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(start[0] + 12, start[1] + 6, steps=3)
        page.mouse.move(*end, steps=12)
        page.wait_for_timeout(100)

    def drop():
        page.mouse.up()
        page.wait_for_timeout(300)

    def carry(start, end):
        """Pick a card up at start and take it to end, with the mouse or a finger; it is not let go yet."""
        if phone:
            hold(*start)
            slide(start, end)
        else:
            pull(start, end)

    def release():
        lift() if phone else drop()

    def reset():
        try:
            touch("touchCancel") if phone else page.mouse.up()
        except Exception:
            pass
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        close_editor()
        if page.locator("#sort").input_value() != "manual":
            page.locator("#sort").select_option("manual")
        if phone:
            page.set_viewport_size({"width": 412, "height": 3400})
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        synced()

    def run(name, body):
        try:
            body()
        except Exception as error:
            failed.append(f"{where}, {name}: {(str(error) or type(error).__name__).splitlines()[0]}")
        try:
            reset()
        except Exception as error:
            failed.append(f"{where}, after {name}: the page could not be put back, the rounds after it did not run ({(str(error) or type(error).__name__).splitlines()[0]}; now at {page.url})")
            raise Lost() from None

    def dots():
        """The three dots of the player: its own menu, which the page cannot see."""
        box = page.locator("#items .note-card audio").bounding_box()
        point = box["x"] + box["width"] - 14, box["y"] + box["height"] / 2
        page.touchscreen.tap(*point) if phone else page.mouse.click(*point)
        page.wait_for_timeout(300)
        assert page.evaluate("document.activeElement.matches('#items .note-card audio')"), "the press on the player did not give it the focus"

    # ---- rounds for mouse and finger alike ----

    def moves():
        cards = order()
        moved, target = cards[0], cards[4]
        start, end = at(moved), at(target)
        if not phone:
            assert card(moved).bounding_box()["x"] != card(target).bounding_box()["x"], "the target is in the same column"
        carry(start, end)
        seen = state()
        assert seen["dragging"] == [moved], f"the dragged card is not marked: {seen}"
        assert seen["targets"] == [target], f"not exactly the card under the pointer has the outline: {seen}"
        ring = card(target).evaluate("node => { const style = getComputedStyle(node, '::before'); return style.content !== 'none' && style.backgroundColor; }")
        assert ring and ring != "rgba(0, 0, 0, 0)", f"the target card shows no outline ({ring})"
        copy = page.evaluate(COPY, list(end))
        assert copy, "no copy of the card follows the pointer"
        assert copy["position"] == "fixed" and copy["pointer"] == "none" and copy["hidden"] == "true" and copy["inert"] and not copy["onBoard"], f"the copy is not a loose picture: {copy}"
        assert copy["shown"] == "visible", f"the copy does not show while the card is carried: {copy}"
        assert copy["font"] == copy["cardFont"], f"the copy's letters differ from the card's: {copy}"
        assert not copy["ids"] and not copy["players"], f"the copy kept ids or a player: {copy}"
        assert not copy["underCopy"], "the copy lies between the pointer and the target"
        assert abs(copy["width"] - card(moved).bounding_box()["width"]) <= 1, f"the copy is not as wide as its card: {copy}"
        tilts = page.evaluate("() => ['#items .note-card.is-dragging', '.card-drag-copy'].map((card) => getComputedStyle(document.querySelector(card + ' .card-paper')).rotate)")
        assert tilts[0] == tilts[1], f"the copy's paper is not turned like its card's: {tilts}"
        # The copy keeps the place where the card was taken: it moves as far as the pointer does.
        further = end[0] + 30, end[1] + 20
        touch("touchMove", *further) if phone else page.mouse.move(*further)
        page.wait_for_timeout(100)
        after = page.evaluate(COPY, list(further))
        assert abs(after["left"] - copy["left"] - 30) <= 1 and abs(after["top"] - copy["top"] - 20) <= 1, f"the copy does not follow the pointer: {copy} then {after}"
        release()
        landed(take_place(cards, moved, target))
        seen = state()
        assert not seen["dragging"] and not seen["targets"] and not seen["copies"], f"the drag left something behind: {seen}"
        assert not seen["editor"] and not seen["selected"] and not seen["text"], f"letting go opened, selected or marked something: {seen}"

        # Up the order: again the target's own place.
        cards = order()
        moved, target = cards[5], cards[1]
        carry(at(moved), at(target))
        assert state()["targets"] == [target], f"dragging up: {state()}"
        release()
        landed(take_place(cards, moved, target))
        assert not state()["editor"], "letting go opened the note"

    def gap():
        # Beside the cards there is nowhere to land: nothing moves and nothing is saved.
        cards, saved = order(), revisions()
        box = card(cards[3]).bounding_box()
        end = box["x"] + box["width"] + 8, box["y"] + 20
        assert page.evaluate("([x, y]) => !document.elementFromPoint(x, y).closest('.note-card')", list(end)), "no gap between the cards at that point"
        carry(at(cards[3]), end)
        seen = state()
        assert seen["dragging"] == [cards[3]] and not seen["targets"], f"over the gap: {seen}"
        release()
        untouched(cards, saved, "let go beside the cards")
        seen = state()
        assert not seen["editor"] and not seen["selected"] and not seen["text"], f"letting go beside the cards opened, selected or marked something: {seen}"

    def chosen():
        # With a note selected nothing is picked up: a press chooses, as before.
        cards, saved = order(), revisions()
        select = card(cards[7]).get_by_role("button", name="Select note")
        select.tap() if phone else select.click()
        assert state()["selected"] == [cards[7]], f"the select button did not choose its card: {state()}"
        if phone:
            hold(*at(cards[2]))
            assert not state()["dragging"] and not state()["copies"], f"a card was picked up while one is selected: {state()}"
            page.wait_for_timeout(300)
            assert sorted(state()["selected"]) == sorted([cards[2], cards[7]]), f"a long press did not add the card to the choice: {state()}"
            lift()
            assert sorted(state()["selected"]) == sorted([cards[2], cards[7]]), f"letting go changed the choice: {state()}"
        else:
            pull(at(cards[2]), at(cards[3]))
            assert not state()["dragging"] and not state()["copies"], f"a card was picked up while one is selected: {state()}"
            drop()
        untouched(cards, saved, "with a note selected")
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        assert not state()["selected"], "Escape did not clear the choice"

    def closing(name, opened):
        # #88, joplin #52: the press that closes a menu or the player's own menu does nothing else, so it picks nothing up.
        cards, saved = order(), revisions()
        opened(cards)
        if phone:
            hold(*at(cards[5]), ms=700)
        else:
            pull(at(cards[5]), at(cards[6]))
        seen = state()
        assert not seen["dragging"] and not seen["copies"] and not seen["selected"], f"the press that closes {name} picked up or chose a card: {seen}"
        assert not seen["menus"], f"the press did not close {name}"
        release()
        untouched(cards, saved, f"the press that closes {name}")
        assert not state()["editor"] and not state()["selected"], f"the press that closes {name} did more: {state()}"
        # The next press works as usual.
        carry(at(cards[5]), at(cards[6]))
        assert state()["targets"] == [cards[6]], f"after closing {name} the next drag did not start: {state()}"
        release()
        landed(take_place(cards, cards[5], cards[6]))

    def menu():
        def opened(cards):
            card(cards[0]).get_by_role("button", name="More", exact=True).evaluate("node => node.click()")
            page.locator(".card-menu").wait_for()
        closing("a menu", opened)

    def player():
        closing("the player", lambda cards: dots())

    def sorted_by_title():
        # Dragging belongs to "Manual order": under another order a long press only selects, at once.
        page.locator("#sort").select_option("title")
        cards, saved = order(), revisions()
        if phone:
            hold(*at(cards[2]))
            assert not state()["dragging"] and not state()["copies"], f"a card was picked up outside manual order: {state()}"
            page.wait_for_timeout(300)
            assert state()["selected"] == [cards[2]], f"outside manual order a long press did not select while pressing: {state()}"
            # The release is as it was: the bar that appears moves the board under the finger, which is not this check's matter.
            lift()
            assert cards[2] in state()["selected"], f"letting go dropped the choice: {state()}"
        else:
            pull(at(cards[2]), at(cards[3]))
            assert not state()["dragging"] and not state()["copies"], f"a card was picked up outside manual order: {state()}"
            drop()
        untouched(cards, saved, "outside manual order")
        page.keyboard.press("Escape")
        page.locator("#sort").select_option("manual")

    def redrawn():
        # A sync that asks for a new board during a press waits: the press keeps its card and the tap still opens it.
        cards = order()
        point = at(cards[3])
        probe(cards[3])
        if phone:
            touch("touchStart", *point)
        else:
            page.mouse.move(*point)
            page.mouse.down()
        # Short, so the finger is up again before holding still would pick the card up; the page tries again every 100 ms.
        redraw(wait=120)
        assert probe_kept(), "the board was drawn again under the press"
        release()
        assert editor_open(), "the tap during a redraw did not open its card"
        close_editor()
        # The same during a drag: it goes on and lands. The board is drawn again afterwards.
        moved, target = cards[1], cards[4]
        probe(moved)
        start, end = at(moved), at(target)
        if phone:
            hold(*start)
            redraw()
            assert probe_kept() and state()["dragging"] == [moved], f"the board was drawn again under the finger: {state()}"
            slide(start, end)
        else:
            pull(start, end)
            redraw()
            assert probe_kept() and state()["dragging"] == [moved], f"the board was drawn again under the drag: {state()}"
        assert state()["targets"] == [target], f"after the redraw the drag lost its target: {state()}"
        release()
        landed(take_place(cards, moved, target))
        assert not probe_kept(), "the board was not drawn again after the drag"

    def groups():
        # A pinned card and the others keep their own groups: a card of the other group is no place to land.
        first = order()[0]
        card(first).get_by_role("button", name="Pin", exact=True).evaluate("node => node.click()")
        page.locator("#items .note-card.is-pinned").wait_for()
        synced()
        page.wait_for_timeout(300)
        cards, saved = order(), revisions()
        assert cards[0] == first, cards
        for moved, target in ((cards[3], first), (first, cards[3])):
            carry(at(moved), at(target))
            seen = state()
            assert seen["dragging"] == [moved] and not seen["targets"], f"a card of the other group got the outline: {seen}"
            release()
            untouched(cards, saved, "let go on a card of the other group")
        # Within its own group a card still moves.
        carry(at(cards[3]), at(cards[1]))
        assert state()["targets"] == [cards[1]], f"beside a pinned card the others no longer move: {state()}"
        release()
        landed(take_place(cards, cards[3], cards[1]))

    # ---- mouse only ----

    def columns():
        lefts = {round(box["x"]) for box in (card(title).bounding_box() for title in order())}
        assert len(lefts) == 3, f"the board has {len(lefts)} columns, this check wants three"

    def same_card():
        # Out and back to where the press began: the click at the end of a drag opens nothing.
        cards, saved = order(), revisions()
        start = at(cards[2])
        pull(start, (start[0] + 60, start[1] + 40))
        assert state()["dragging"] == [cards[2]], f"the card was not picked up: {state()}"
        page.mouse.move(*start, steps=5)
        drop()
        untouched(cards, saved, "back on its own card")
        assert not state()["editor"] and not state()["text"], f"the click at the end of a drag opened the note or text is marked: {state()}"

    def escape():
        cards, saved = order(), revisions()
        pull(at(cards[0]), at(cards[4]))
        assert state()["targets"] == [cards[4]], f"before Escape: {state()}"
        page.keyboard.press("Escape")
        seen = state()
        assert not seen["dragging"] and not seen["targets"] and not seen["copies"], f"Escape left the drag standing: {seen}"
        # Let go where the press began: that click belongs to the drag that was given up.
        page.mouse.move(*at(cards[0]), steps=5)
        drop()
        untouched(cards, saved, "after Escape")
        assert not state()["editor"] and not state()["text"], f"letting go after Escape opened the note or text is marked: {state()}"
        page.mouse.click(*at(cards[0]))
        page.wait_for_timeout(300)
        assert editor_open(), "after Escape the next click on a card did not open it"

    def chips():
        # A link and a file button pick the card up too; a click on them without moving does what it did.
        for part, title in ((".link-chip", "Card B"), (".file-chip", "Card A")):
            cards = order()
            target = cards[6] if cards.index(title) < 5 else cards[1]
            pull(at(title, part), at(target))
            assert state()["dragging"] == [title] and state()["targets"] == [target], f"dragging by the {part}: {state()}"
            drop()
            landed(take_place(cards, title, target))
            assert not state()["editor"], f"letting go after a drag by the {part} opened the note"
        with page.expect_popup() as popup:
            page.mouse.click(*at("Card B", ".link-chip"))
        popup.value.close()
        with page.expect_download() as download:
            page.mouse.click(*at("Card A", ".file-chip"))
        assert download.value.suggested_filename == "list.txt", download.value.suggested_filename
        assert not editor_open(), "a click on a link or a file button opened the note"

    def time_bar():
        # The browser's own drag kept a mouse drag on the player to itself; now the time bar moves.
        cards, saved = order(), revisions()
        page.evaluate("() => { const a = document.querySelector('#items .note-card audio'); a.preload = 'metadata'; a.load(); }")
        until("() => document.querySelector('#items .note-card audio').readyState >= 1")
        page.evaluate("""() => { const a = document.querySelector('#items .note-card audio'); window.seeks = 0; a.addEventListener('seeked', () => window.seeks++);
            a.style.width = '380px'; a.closest('.note-card').style.overflow = 'visible'; a.closest('.note-card').style.zIndex = '5'; }""")
        page.wait_for_timeout(300)
        a = page.locator("#items .note-card audio").bounding_box()
        y = a["y"] + a["height"] / 2
        page.mouse.move(a["x"] + 115, y)
        page.mouse.down()
        page.mouse.move(a["x"] + a["width"] - 100, y, steps=10)
        seen = state()
        page.mouse.up()
        page.wait_for_timeout(500)
        seeks = page.evaluate("window.seeks")
        page.evaluate("() => { const a = document.querySelector('#items .note-card audio'); a.pause(); a.currentTime = 0; a.style.width = ''; a.closest('.note-card').style.overflow = ''; a.closest('.note-card').style.zIndex = ''; }")
        assert seeks >= 5 and not seen["dragging"] and not seen["copies"], f"the drag along the time bar did not move it ({seeks} jumps) or picked the card up: {seen}"
        untouched(cards, saved, "a drag along the time bar")

    # ---- finger only ----

    def held():
        # Holding still picks the card up; letting go without moving selects it, and only then.
        cards, saved = order(), revisions()
        hold(*at(cards[2]), restless=True)
        seen = state()
        assert seen["dragging"] == [cards[2]] and seen["copies"] == 1, f"holding still did not pick the card up: {seen}"
        assert not seen["selected"] and not seen["bar"], f"the card was selected while the finger was still down: {seen}"
        # The finger sees its card fade: the copy would lie exactly on it, so it does not show before the finger moves
        # (found on a phone, 8 Dec: nothing on the screen told that the card was picked up).
        look = page.evaluate("() => [getComputedStyle(document.querySelector('.card-drag-copy')).visibility, Number(getComputedStyle(document.querySelector('#items .note-card.is-dragging')).opacity)]")
        assert look[0] == "hidden" and look[1] < 1, f"a finger that holds still does not see its card fade (the copy is {look[0]}, the card's opacity {look[1]})"
        # Past the half second that used to select: still once, and at the release.
        page.wait_for_timeout(400)
        assert not state()["selected"], f"the card was selected while the finger was still down: {state()}"
        lift()
        seen = state()
        assert seen["selected"] == [cards[2]] and seen["bar"], f"letting go without moving did not select the card: {seen}"
        assert not seen["dragging"] and not seen["copies"] and not seen["editor"], f"letting go left the drag or opened the note: {seen}"
        untouched(cards, saved, "hold and let go")
        # Picked up, moved away and brought back: that was a drag, so nothing is selected.
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)
        start = at(cards[2])
        hold(*start)
        slide(start, (start[0] + 60, start[1] + 50))
        assert page.evaluate("() => getComputedStyle(document.querySelector('.card-drag-copy')).visibility") == "visible", "the copy does not show once the finger moves"
        slide((start[0] + 60, start[1] + 50), start)
        lift()
        assert not state()["selected"] and not state()["editor"], f"a card brought back to its place was selected or opened: {state()}"
        untouched(cards, saved, "brought back to its place")

    def replaced():
        # The page may replace the part a finger rests on: a card lays its text out again when the screen changes size, as
        # when the address bar of a phone slides away. The touch still belongs to that part and the board no longer hears
        # it. The drag goes on and lands all the same, and a tap ends as a tap: no card stays picked up without a finger.
        cards = [title for title in order() if title != "Card D"]
        moved, target = cards[2], cards[4]
        text = card(moved).locator(".note-preview").first
        swap = "node => node.replaceWith(node.cloneNode(true))"
        start, end = at(moved, ".note-preview"), at(target)
        before = order()
        hold(*start)
        assert state()["dragging"] == [moved], f"the card was not picked up by its text: {state()}"
        text.evaluate(swap)
        slide(start, end)
        seen = state()
        assert seen["dragging"] == [moved] and seen["targets"] == [target], f"the drag stopped when its part was replaced: {seen}"
        lift()
        landed(take_place(before, moved, target))
        seen = state()
        assert not seen["dragging"] and not seen["copies"] and not seen["selected"], f"the drag did not end with the finger: {seen}"
        # A tap whose part is replaced under the finger.
        text = card(cards[5]).locator(".note-preview").first
        touch("touchStart", *at(cards[5], ".note-preview"))
        text.evaluate(swap)
        page.wait_for_timeout(60)
        touch("touchEnd")
        page.wait_for_timeout(600)
        seen = state()
        assert not seen["dragging"] and not seen["copies"] and not seen["selected"], f"a card was picked up after the finger had gone: {seen}"
        close_editor()

    def swipe():
        # A finger that moves straight away scrolls the page and picks nothing up.
        page.set_viewport_size({"width": 412, "height": 700})
        cards, saved = order(), revisions()

        def middle(title):
            card(title).locator("h3").evaluate("node => node.scrollIntoView({ block: 'center' })")
            page.wait_for_timeout(300)
            return at(title)

        x, y = middle(cards[2])
        top = page.evaluate("window.scrollY")
        touch("touchStart", x, y)
        slide((x, y), (x, y - 300), steps=8, pause=20)
        seen = state()
        lift()
        assert not seen["dragging"] and not seen["copies"], f"a swipe picked a card up: {seen}"
        assert page.evaluate("window.scrollY") > top + 100, f"the swipe did not scroll the page (from {top} to {page.evaluate('window.scrollY')})"
        assert not state()["selected"] and not state()["editor"], f"a swipe selected or opened a card: {state()}"
        # A hold that drifts off before the card is picked up is a swipe too.
        x, y = middle(cards[4])
        touch("touchStart", x, y)
        page.wait_for_timeout(150)
        slide((x, y), (x, y - 60), steps=4, pause=20)
        page.wait_for_timeout(400)
        assert not state()["dragging"], f"a finger that drifted off still picked the card up: {state()}"
        lift()
        untouched(cards, saved, "a swipe")

    def twice():
        # Two drags close together: the second begins while the first is still being saved, and both land.
        cards = order()
        first, second = (cards[6], cards[5]), (cards[1], cards[2])
        places = {title: at(title) for title in first + second}
        hold(*places[first[0]])
        slide(places[first[0]], places[first[1]])
        touch("touchEnd")
        page.wait_for_timeout(120)
        hold(*places[second[0]])
        slide(places[second[0]], places[second[1]])
        lift()
        landed(take_place(take_place(cards, *first), *second))

    def shifted():
        # Found on a phone (8 Dec): right after a drop the sync line above the board is two lines high for a moment. The
        # browser keeps the cards where they are by correcting the scroll position, and that is a scroll event while
        # the finger of the next drag is already waiting. The card has not moved under that finger: it is picked up.
        page.set_viewport_size({"width": 412, "height": 700})
        cards = order()
        moved, target = cards[3], cards[4]
        card(moved).locator("h3").evaluate("node => node.scrollIntoView({ block: 'center' })")
        page.wait_for_timeout(300)
        start, end = at(moved), at(target)
        page.evaluate("() => { window.scrolls = 0; window.addEventListener('scroll', () => window.scrolls++, { passive: true }); }")
        touch("touchStart", *start)
        page.wait_for_timeout(100)
        heights = page.evaluate("""() => new Promise((done) => { const line = document.getElementById('sync-status'), kept = line.textContent, was = line.getBoundingClientRect().height;
            line.textContent = 'Encrypted bytes confirmed. Finalizing cloud version... Encrypted bytes confirmed. Finalizing cloud version...';
            const high = line.getBoundingClientRect().height;
            requestAnimationFrame(() => requestAnimationFrame(() => { line.textContent = kept; done([was, high]); })); })""")
        page.wait_for_timeout(350)
        scrolls = page.evaluate("window.scrolls")
        assert heights[1] > heights[0] and scrolls, f"the page did not scroll by itself (the line was {heights[0]} and {heights[1]} high, {scrolls} scroll events): this round shows nothing"
        seen = state()
        assert seen["dragging"] == [moved] and seen["copies"] == 1, f"a scroll that left the card in its place let the waiting finger go: {seen}"
        slide(start, end)
        assert state()["targets"] == [target], f"after the page scrolled by itself the drag lost its target: {state()}"
        lift()
        landed(take_place(cards, moved, target))

    def carried_off():
        # The other side of that rule: a page that really moves under a waiting finger takes the card away from it, and
        # that card is not picked up.
        page.set_viewport_size({"width": 412, "height": 700})
        cards, saved = order(), revisions()
        card(cards[3]).locator("h3").evaluate("node => node.scrollIntoView({ block: 'center' })")
        page.wait_for_timeout(300)
        top = page.evaluate("window.scrollY")
        touch("touchStart", *at(cards[3]))
        page.wait_for_timeout(100)
        page.evaluate("window.scrollBy({ top: 40, behavior: 'instant' })")
        page.wait_for_timeout(400)
        gone = page.evaluate("window.scrollY") - top
        seen = state()
        touch("touchCancel")
        page.wait_for_timeout(200)
        page.keyboard.press("Escape")
        assert gone >= 30, f"the page did not move under the finger ({gone} px): this round shows nothing"
        assert not seen["dragging"] and not seen["copies"] and not seen["selected"], f"a card that the page carried away from the waiting finger was still picked up: {seen}"
        untouched(cards, saved, "a page that moves under a waiting finger")

    def controls():
        # Where a press never picks up: the buttons under the card, the pin, the select button and a tick box.
        cards, saved = order(), revisions()

        def middle(title, part):
            box = card(title).locator(part).first.bounding_box()
            return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

        box = middle("Card D", ".task-row input")
        places = {"a button under the card": middle(cards[5], ".card-actions [aria-label='Color']"), "the pin": middle(cards[5], ".card-pin"),
                  "the select button": middle(cards[5], ".card-select"), "a tick box": box, "the edge of a tick box": (box[0] + 18, box[1])}
        for name, place in places.items():
            hold(*place, ms=600)
            seen = state()
            touch("touchCancel")
            page.wait_for_timeout(200)
            page.keyboard.press("Escape")
            assert not seen["dragging"] and not seen["copies"] and not seen["selected"], f"a long press on {name} picked up or selected the card: {seen}"
        untouched(cards, saved, "long presses on the controls")
        # A tap on the tick box still ticks it.
        page.touchscreen.tap(*box)
        page.locator('#items .note-card[data-revision="2"]').filter(has_text="Card D").wait_for()
        synced()
        assert card("Card D").locator(".task-row input").is_checked(), "a tap on the tick box did not tick it"

    def taps():
        cards = order()
        page.touchscreen.tap(*at(cards[4]))
        page.wait_for_timeout(400)
        assert editor_open(), "a tap on a card did not open it"
        close_editor()
        with page.expect_popup() as popup:
            page.touchscreen.tap(*at("Card B", ".link-chip"))
        popup.value.close()
        assert not editor_open() and not state()["selected"], f"a tap on a link did more than open the link: {state()}"

    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic drag passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        for name, content, attachment in NOTES:
            page.locator("#new-note").click()
            page.locator("#note-path").fill(f"notes/2026-10-27 {name}.md")
            page.locator("#note-content").fill(content)
            if attachment:
                buffer = silence(30) if attachment.endswith(".wav") else b"synthetic list\n"
                page.locator("#attach-file").set_input_files({"name": attachment, "mimeType": "audio/wav" if attachment.endswith(".wav") else "text/plain", "buffer": buffer})
                page.locator("#editor-message").filter(has_text="encrypted attachment").wait_for()
            page.locator('#editor-form button[type="submit"]').click()
            page.locator("#editor:not([open])").wait_for(state="attached")
            synced()
        assert page.locator("#sort").input_value() == "manual"
        assert order() == [f"Card {letter}" for letter in "SABCDEFG"], order()
        page.locator("#items .note-card audio").wait_for()
        page.locator("#items .note-card .file-chip").wait_for()
        page.locator("#items .note-card .link-chip").wait_for()

        if not phone:
            columns()
        page.set_default_timeout(10000)
        try:
            run("a card takes the place of the card it is dropped on", moves)
            run("let go beside the cards", gap)
            if phone:
                run("hold and let go selects", held)
                run("a swipe scrolls", swipe)
                run("two drags close together", twice)
                run("the page scrolls by itself under a waiting finger", shifted)
                run("the page carries the card away from a waiting finger", carried_off)
                run("the pressed part is replaced", replaced)
                run("long press on a control", controls)
                run("taps", taps)
            else:
                run("back on its own card", same_card)
                run("Escape", escape)
                run("link and file button", chips)
                if CHROMIUM:
                    run("time bar of the player", time_bar)
            run("with a note selected", chosen)
            run("a menu open", menu)
            if CHROMIUM:
                run("the player open", player)
            run("another order", sorted_by_title)
            run("redraw during a press", redrawn)
            run("pinned and others", groups)
        except Lost:
            pass
        if errors:
            failed.append(f"{where}: page errors {errors}")
        return {where: "ok" if len(failed) == before else "failed"}
    finally:
        context.close()


if __name__ == "__main__":
    missing = []
    for on_phone in (False, True) if CHROMIUM else (False,):
        main(lambda browser, url, token: check(browser, url, token, on_phone, missing), history_limit=100)
    if missing:
        raise SystemExit("\n".join(missing))
