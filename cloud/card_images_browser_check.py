"""Run: python cloud/card_images_browser_check.py [browser-channel]. "Show images on cards" (Diexar-Labs/joplin-plugin-jotdrop#70):
on by default, kept per browser. Off, the photo or drawing leaves the card only; recordings, file chips, the editor and the
files view keep theirs. Synthetic files only."""
import os
import sys
from pathlib import Path
sys.dont_write_bytecode = True
from browser_check import main

SHOTS = os.environ.get("JOTDROP_SHOTS_DIR")
PDF = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n" + bytes(range(256)) * 40
WAV = b"RIFF" + (36 + 800).to_bytes(4, "little") + b"WAVEfmt " + (16).to_bytes(4, "little") + b"\x01\x00\x01\x00@\x1f\x00\x00@\x1f\x00\x00\x01\x00\x08\x00data" + (800).to_bytes(4, "little") + b"\x80" * 800


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(Path(SHOTS) / f"{name}.png"), full_page=True)


def check_card_images(browser, url, token):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" and "Failed to load resource" not in message.text else None)
    page.on("dialog", lambda dialog: dialog.accept())
    switch = page.locator("#card-images")

    def synced():
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def card(path):
        return page.locator(f'.note-card[data-path="{path}"]')

    def picture(name, color):
        import base64
        return {"name": name, "mimeType": "image/png", "buffer": base64.b64decode(page.evaluate("""(color) => {
          const c = document.createElement('canvas'); c.width = 640; c.height = 360;
          const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
          return c.toDataURL('image/png').split(',')[1];
        }""", color))}

    def new_note(path, content, attached=()):
        page.locator("#new-note").click()
        page.locator("#editor[open]").wait_for()
        page.locator("#note-path").fill(path)
        for item in attached:
            page.locator("#attach-file").set_input_files(item)
            page.wait_for_function("(name) => document.getElementById('note-content').value.includes(name)", arg=item["name"])
        page.locator("#note-content").fill(content)
        page.locator('#editor-form button[type="submit"]').click()
        page.locator("#editor:not([open])").wait_for(state="attached")
        synced()

    def board():
        """What each card has on it, and its height."""
        page.wait_for_function("() => [...document.querySelectorAll('.note-card img')].every((image) => image.complete)")
        return page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('#items .note-card')].map((card) => [card.dataset.path, {
          title: card.querySelector('h3').textContent, images: card.querySelectorAll('img').length, cover: card.querySelectorAll('img.card-cover').length,
          audio: card.querySelectorAll('audio').length, files: card.querySelectorAll('.file-chip').length, height: card.offsetHeight }]))""")

    photo, only, voice, plain = "notes/photo.md", "notes/only-a-photo.md", "notes/voice.md", "notes/plain.md"
    try:
        page.goto(url, wait_until="networkidle")
        assert switch.is_hidden(), "the images switch shows in the top bar while signed out"
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic card images passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()

        new_note(plain, "# Plain\n\nWords only.")
        new_note(photo, "# Garden\n\nThe roses.\n\n![[roses.png]]\n![[soil.png]]\n", [picture("roses.png", "crimson"), picture("soil.png", "sienna")])
        new_note(only, "![[alone.png]]\n", [picture("alone.png", "teal")])
        new_note(voice, "# Interview\n\n![[face.png]]\n![[talk.wav]]\n![[notes.pdf]]\n",
                 [picture("face.png", "navy"), {"name": "talk.wav", "mimeType": "audio/wav", "buffer": WAV}, {"name": "notes.pdf", "mimeType": "application/pdf", "buffer": PDF}])

        # On by default: one cover per card, also with two photos in the note.
        assert switch.is_visible() and switch.get_attribute("aria-pressed") == "true" and switch.inner_text() == "✓ Show images on cards", switch.inner_text()
        before = board()
        assert [before[path]["cover"] for path in (photo, only, voice, plain)] == [1, 1, 1, 0], before
        assert before[photo]["images"] == 1 and before[voice]["audio"] == 1 and before[voice]["files"] == 1, before
        shot(page, "card-images-on")

        # Off: the photos go at once; the recording, the file chip and every title stay.
        switch.click()
        off = board()
        assert switch.get_attribute("aria-pressed") == "false" and switch.inner_text() == "Show images on cards", switch.inner_text()
        assert page.evaluate("localStorage.getItem('jotdrop-card-images')") == "off"
        assert all(item["images"] == 0 for item in off.values()), off
        assert off[voice]["audio"] == 1 and off[voice]["files"] == 1, off
        assert off[photo]["files"] == 0 and off[only]["files"] == 0, off
        assert {path: item["title"] for path, item in off.items()} == {path: item["title"] for path, item in before.items()}, off
        assert off[only]["title"].strip(), off
        assert off[plain] == before[plain] and off[photo]["height"] < before[photo]["height"], (before, off)
        # The pin keeps clear of the title of a card that lost its cover.
        assert page.evaluate("""() => [...document.querySelectorAll('#items .note-card.has-pin')].every((card) => {
          const range = document.createRange(); range.selectNodeContents(card.querySelector('h3'));
          const pin = card.querySelector('.card-pin').getBoundingClientRect();
          return [...range.getClientRects()].every((line) => line.right <= pin.left || line.left >= pin.right || line.bottom <= pin.top || line.top >= pin.bottom);
        })"""), "a pin lies over a title"
        shot(page, "card-images-off")

        # The note still has its photos: in the editor and in the files view.
        card(photo).hover()
        card(photo).get_by_role("button", name="Open note", exact=True).click()
        page.locator("#editor[open]").wait_for()
        assert page.locator("#editor[open] img").count() >= 1, "the editor lost the photo"
        assert "![[roses.png]]" in page.locator("#note-content").input_value()
        page.keyboard.press("Escape")
        page.locator("#editor:not([open])").wait_for(state="attached")
        page.locator('[data-view="files"]').click()
        assert page.locator("#items .note-card img").count() == 4, page.locator("#items .note-card img").count()
        page.locator('[data-view="notes"]').click()
        assert page.locator("#items .note-card img").count() == 0

        # The choice is kept on this browser.
        page.reload(wait_until="networkidle")
        if page.locator("#unlock-form").is_visible():
            page.locator('#unlock-form input[type="password"]').first.fill("synthetic card images passphrase")
            page.locator('#unlock-form button[type="submit"]').click()
        card(photo).wait_for()
        assert switch.get_attribute("aria-pressed") == "false" and page.locator("#items .note-card img").count() == 0

        # On again: the board is what it was.
        switch.click()
        assert board() == before, (before, board())
        assert page.evaluate("localStorage.getItem('jotdrop-card-images')") == "on"

        # On a phone the top bar wraps, the page does not grow sideways.
        page.set_viewport_size({"width": 390, "height": 844})
        assert switch.is_visible() and not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        shot(page, "card-images-phone")
        assert not errors, errors
        return {"on_by_default": True, "off_hides_photos_only": True, "editor_and_files_view_keep_photos": True, "kept_after_reload": True, "photo_only_title": off[only]["title"]}
    finally:
        context.close()


if __name__ == "__main__":
    main(check_card_images, history_limit=100)
