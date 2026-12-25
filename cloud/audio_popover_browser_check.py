"""Run: python cloud/audio_popover_browser_check.py [browser-channel]. Synthetic account on a local test server.

joplin #52 (mrjo118, 3 Dec), the same player here: the speed menu (three dots) and, on the desktop, the volume slider of
the audio player on a card stay open until you tap somewhere else, and that tap landed on a card and opened it. A tap
outside the player now only closes what the player has open. The browser draws those popups itself, so this checks the
page's rule rather than the popup: a press on the player that did not play, pause, pick a speed or seek leaves it open;
the next press outside it opens nothing and picks nothing up; the press after that opens the card. After play, pause or
a drag along the time bar the next tap opens a card straight away. On the desktop and on a phone-sized touch screen.
On the desktop the volume slider also has to fit in the player on a narrow card (mrjo118, 9 Dec)."""
import io
import sys
import wave
sys.dont_write_bytecode = True
from browser_check import main
from playwright.sync_api import Error


def silence(seconds):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\x00\x00" * 8000 * seconds)
    return buf.getvalue()


PARTS = {"-webkit-media-controls-volume-slider": "slider", "-webkit-media-controls-mute-button": "speaker", "-internal-media-controls-overflow-button": "dots"}


def player_parts(page):
    """Where the browser's own controls stand in the player: left and right edge, measured from the player's left edge."""
    cdp = page.context.new_cdp_session(page)
    left = page.locator(".note-card audio").bounding_box()["x"]
    found = {}

    def walk(node):
        names = node.get("attributes") or []
        part = PARTS.get(dict(zip(names[0::2], names[1::2])).get("pseudo"))
        if part:
            try:
                quad = cdp.send("DOM.getBoxModel", {"backendNodeId": node["backendNodeId"]})["model"]["border"]
                found[part] = min(quad[0::2]) - left, max(quad[0::2]) - left
            except Error:
                pass  # not on the screen
        for child in (node.get("shadowRoots") or []) + (node.get("children") or []):
            walk(child)
    walk(cdp.send("DOM.getDocument", {"depth": -1, "pierce": True})["root"])
    cdp.detach()
    assert set(found) == set(PARTS.values()), f"the player of this browser has other parts: {found}"
    return found


def check_volume_fits(page):
    """At every width a card gives the player, the speaker, the open volume slider and the three dots stay inside it (#52)."""
    page.evaluate("() => { const card = document.querySelector('.note-card audio').closest('.note-card'); card.style.overflow = 'visible'; card.style.zIndex = '5'; }")
    for width in (144, 160, 176, 194, 208, 220, 241, 262, 284, 300, 340):
        page.evaluate("(w) => { document.querySelector('.note-card audio').style.width = w + 'px'; }", width)
        page.mouse.move(2, 2)
        page.wait_for_timeout(250)
        rest = player_parts(page)
        assert rest["dots"][1] <= width - 8, f"{width}px: the three dots stick out of the player: {rest}"
        box = page.locator(".note-card audio").bounding_box()
        page.mouse.move(box["x"] + sum(rest["speaker"]) / 2, box["y"] + box["height"] / 2)
        for _ in range(20):  # the slider takes a moment to slide out
            page.wait_for_timeout(100)
            out = player_parts(page)
            if out["slider"][1] - out["slider"][0] >= (50 if width >= 194 else 14):
                break
        else:
            raise AssertionError(f"{width}px: the volume slider did not come out: {out}")
        assert out["slider"][0] >= 42 and out["dots"][1] <= width - 8, f"{width}px: with the volume slider out the controls do not fit: {out}"


def check(browser, url, token, phone):
    where = "phone" if phone else "desktop"
    # Tall enough that the player and the cards fit without scrolling: scrolling takes the focus from the player.
    context = browser.new_context(viewport={"width": 412, "height": 2200} if phone else {"width": 1280, "height": 900}, has_touch=phone, is_mobile=phone)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic audio passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        for name, content in [("c", "# Card C\n\nThird."), ("b", "# Card B\n\nSecond."), ("a", "# Card A\n\nA sound.")]:
            page.locator("#new-note").click()
            page.locator("#note-path").fill(f"notes/{name}.md")
            page.locator("#note-content").fill(content)
            if name == "a":
                page.locator("#attach-file").set_input_files({"name": "memo.wav", "mimeType": "audio/wav", "buffer": silence(30)})
                page.locator("#editor-message").filter(has_text="encrypted attachment").wait_for()
            page.locator('#editor-form button[type="submit"]').click()
            page.locator("#editor:not([open])").wait_for(state="attached")
            page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
        audio = page.locator(".note-card audio")
        audio.wait_for()

        def until(script, seconds=10):
            # The app's content policy forbids eval, which wait_for_function needs.
            for _ in range(seconds * 10):
                if page.evaluate(script):
                    return
                page.wait_for_timeout(100)
            raise AssertionError(f"{where}: timed out waiting for {script}")
        # The card loads the sound only on play; load its length now, so the time bar has one from the start.
        page.evaluate("() => { const a = document.querySelector('.note-card audio'); a.preload = 'metadata'; a.load(); }")
        until("() => document.querySelector('.note-card audio').readyState >= 1")

        def press(x, y):
            if phone:
                page.touchscreen.tap(x, y)
            else:
                page.mouse.click(x, y)
            page.wait_for_timeout(300)

        def player():
            return audio.bounding_box()

        def card_point(title):
            target = page.locator(".note-card").filter(has_text=title).get_by_text(title, exact=True)
            target.scroll_into_view_if_needed()
            box = target.bounding_box()
            return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

        def opened():
            return page.locator("#editor[open]").count() == 1

        def close_editor():
            page.locator("#close-editor").click()
            page.locator("#editor:not([open])").wait_for(state="attached")
            page.wait_for_timeout(300)

        def paused():
            return page.evaluate("document.querySelector('.note-card audio').paused")

        def stop():
            page.evaluate("() => { const a = document.querySelector('.note-card audio'); a.pause(); a.currentTime = 0; }")
            page.wait_for_timeout(300)

        def dots():
            a = player()
            press(a["x"] + a["width"] - 14, a["y"] + a["height"] / 2)

        def play():
            a = player()
            press(a["x"] + 16, a["y"] + a["height"] / 2)

        events = """() => { window.mediaEvents = []; const a = document.querySelector('.note-card audio');
            for (const type of ['play', 'pause', 'ratechange', 'seeked', 'volumechange']) a.addEventListener(type, () => window.mediaEvents.push(type)); }"""
        page.evaluate(events)

        # The three dots: no play, rate or seek event, so the menu may be open. The next tap only closes it.
        page.evaluate("window.mediaEvents = []")
        dots()
        assert not set(page.evaluate("window.mediaEvents")) & {"play", "pause", "ratechange", "seeked"}, f"{where}: the press on the three dots did more than open the menu"
        assert paused(), f"{where}: the three dots started the sound"
        assert page.evaluate("document.activeElement.matches('.note-card audio')"), f"{where}: the press on the player did not give it the focus"
        x, y = card_point("Card B")
        press(x, y)
        assert not opened(), f"{where}: the tap that closes the player's menu opened a card"
        press(x, y)
        assert opened(), f"{where}: the tap after closing the menu did not open the card"
        close_editor()

        # Play, then the menu, then a tap outside: that tap only closes the menu, and the sound plays on.
        play()
        until("() => !document.querySelector('.note-card audio').paused")
        dots()
        x, y = card_point("Card C")
        press(x, y)
        assert not opened(), f"{where}: after play, the tap that closes the menu opened a card"
        assert not paused(), f"{where}: the sound stopped"
        press(x, y)
        assert opened(), f"{where}: the tap after closing the menu did not open the card"
        close_editor()
        stop()

        # After play the next tap opens a card straight away; after pause too.
        play()
        until("() => !document.querySelector('.note-card audio').paused")
        x, y = card_point("Card B")
        press(x, y)
        assert opened(), f"{where}: after play the tap on a card did not open it"
        close_editor()
        stop()
        play()
        until("() => !document.querySelector('.note-card audio').paused")
        page.wait_for_timeout(400)
        play()
        assert paused(), f"{where}: the second press on play did not pause"
        press(x, y)
        assert opened(), f"{where}: after pause the tap on a card did not open it"
        close_editor()
        stop()

        # With the menu open a long press on another card closes the menu and selects or picks up nothing.
        dots()
        x, y = card_point("Card C")
        if phone:
            cdp = context.new_cdp_session(page)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            page.wait_for_timeout(700)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            page.mouse.move(x, y)
            page.mouse.down()
            page.wait_for_timeout(700)
            page.mouse.up()
        page.wait_for_timeout(300)
        assert page.locator(".note-card.is-selected").count() == 0, f"{where}: the press that closes the player's menu selected a card"
        assert not opened(), f"{where}: the press that closes the player's menu opened a card"

        if not phone:
            # A short mouse drag on the player (it moves the time bar, also on a card you can drag in your own order: #177)
            # must not leave the player counted as open.
            a = player()
            y = a["y"] + a["height"] / 2
            page.mouse.move(a["x"] + a["width"] / 2 - 20, y)
            page.mouse.down()
            page.mouse.move(a["x"] + a["width"] / 2 + 30, y, steps=5)
            page.mouse.up()
            page.wait_for_timeout(300)
            x, y = card_point("Card B")
            press(x, y)
            assert opened(), "desktop: after a drag on the player of a card you can drag, the click on a card did not open it"
            close_editor()
            stop()

        # Dragging along the time bar: the player lets go of the focus at each jump, which must not cut the drag short,
        # and the next tap opens a card straight away.
        page.evaluate("() => { const a = document.querySelector('.note-card audio'); a.style.width = '380px'; a.closest('.note-card').style.overflow = 'visible'; a.closest('.note-card').style.zIndex = '5'; }")
        page.wait_for_timeout(300)
        a = player()
        y = a["y"] + a["height"] / 2
        x0, x1 = a["x"] + 115, a["x"] + a["width"] - 100
        page.evaluate("window.mediaEvents = []")
        if phone:
            cdp = context.new_cdp_session(page)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y}]})
            for i in range(1, 11):
                page.wait_for_timeout(40)
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x0 + (x1 - x0) * i / 10, "y": y}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            page.mouse.move(x0, y)
            page.mouse.down()
            page.mouse.move(x1, y, steps=10)
            page.mouse.up()
        page.wait_for_timeout(500)
        seeks = page.evaluate("window.mediaEvents").count("seeked")
        under = page.evaluate("([a, b, y]) => [a, b].map((x) => { const e = document.elementFromPoint(x, y); return e && (e.tagName + '.' + e.className); })", [x0, x1, y])
        assert seeks >= 5, f"{where}: the drag along the time bar did not seek step by step ({seeks} seeks, under the pointer {under}, player {a}); check the player layout"
        assert page.evaluate("document.querySelector('.note-card audio').currentTime") > 20, f"{where}: the drag along the time bar stopped short"
        page.evaluate("() => { const a = document.querySelector('.note-card audio'); a.style.width = ''; a.closest('.note-card').style.overflow = ''; a.closest('.note-card').style.zIndex = ''; }")
        page.wait_for_timeout(300)
        x, y = card_point("Card B")
        press(x, y)
        assert opened(), f"{where}: after dragging the time bar the tap on a card did not open it"
        close_editor()
        stop()

        # A new render puts the player back on its card and takes its focus: nothing is open then, so no tap is lost.
        dots()
        page.evaluate("() => { const a = document.querySelector('.note-card audio'); a.parentNode.append(a); }")
        press(x, y)
        assert opened(), f"{where}: after the player was put back, the tap on a card did not open it"
        close_editor()

        if not phone:
            # The desktop volume slider stays out after it was moved, until a click elsewhere: that click only closes it.
            a = player()
            y = a["y"] + a["height"] / 2
            page.mouse.move(a["x"] + sum(player_parts(page)["speaker"]) / 2, y)
            page.wait_for_timeout(500)
            page.evaluate("document.querySelector('.note-card audio').volume = 1")
            page.evaluate("window.mediaEvents = []")
            sx = a["x"] + sum(player_parts(page)["slider"]) / 2
            page.mouse.click(sx, y)
            page.wait_for_timeout(300)
            if "volumechange" not in page.evaluate("window.mediaEvents"):
                under = page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return e && (e.tagName + '.' + e.className); }", [sx, y])
                raise SystemExit(f"desktop: could not reach the volume slider in this browser ({page.evaluate('window.mediaEvents')}, under the pointer {under}); check the player layout")
            x, y = card_point("Card B")
            press(x, y)
            assert not opened(), "desktop: the click that closes the volume slider opened a card"
            press(x, y)
            assert opened(), "desktop: the click after closing the volume slider did not open the card"
            close_editor()
            check_volume_fits(page)
        assert not errors, errors
        return {where: "ok"}
    finally:
        context.close()


if __name__ == "__main__":
    main(lambda browser, url, token: check(browser, url, token, phone=False), history_limit=100)
    main(lambda browser, url, token: check(browser, url, token, phone=True), history_limit=100)
