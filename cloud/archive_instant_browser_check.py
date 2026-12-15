"""Run: python cloud/archive_instant_browser_check.py. Synthetic checks for design A15, reparatie 1: a move between the
notes, the archive and the trash folder shows at once while the cloud still works on it. The upload is held on purpose.
The card leaves at once; in a label it shows once, under "Archive", with "Moving…" and cannot be opened or chosen;
"Moving…" first, then the toast with Undo; a newer action keeps the toast; a refused upload puts the card back; paused
sync moves nothing; three cards at once; Restore from the trash folder; locking while cards move; and the "Leave site?"
question while moving."""
import sys
sys.dont_write_bytecode = True
from browser_check import main


def check_archive_instant(browser, url, token):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())

    # Uploads (PUT of an object) wait here while `gate["mode"]` is "hold", or are refused while it is "fail".
    gate = {"mode": "open"}
    held = []

    def objects(route):
        if route.request.method == "PUT" and gate["mode"] == "hold":
            held.append(route)
        elif route.request.method == "PUT" and gate["mode"] == "fail":
            route.fulfill(status=500, json={"error": "Synthetic upload refused"})
        else:
            route.continue_()
    page.route("**/api/v1/objects/*", objects)

    def release():
        gate["mode"] = "open"
        while held:
            try:
                held.pop(0).continue_()
            except Exception:
                pass  # the page already gave up on it (locked)

    def wait_held():
        for _ in range(100):
            if held:
                return
            page.wait_for_timeout(50)
        raise AssertionError("the copy's upload never came")

    def synced():
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def card(text):
        return page.locator("#items .note-card").filter(has=page.locator("h3", has_text=text))

    def board():
        return page.eval_on_selector_all("#items > h2, #items > .note-card", "nodes => nodes.map((node) => node.tagName === 'H2' ? `# ${node.textContent}` : node.querySelector('h3').textContent)")

    def shows(text):
        page.locator("#toast:not([hidden])").filter(has_text=text).wait_for()

    def undo():
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()

    def label(name):
        page.locator("#label-list").get_by_role("button", name=name).click()

    def view(name):
        page.locator(f'[data-view="{name}"]').click()

    def click_away(text, name):
        """Clicks a card's button and says how long until that card is off the board or shown as moving, in ms."""
        return page.evaluate("""([text, name]) => new Promise((resolve) => {
          const find = () => [...document.querySelectorAll('#items .note-card')].find((node) => node.querySelector('h3')?.textContent === text);
          const card = find();
          const button = [...card.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === name || node.textContent === name);
          const start = performance.now();
          button.click();
          // Gives up after 5 seconds, with that time, so a card that waits for the cloud fails the check instead of hanging it.
          const look = () => { const now = find(); if (!now || now.classList.contains('is-moving') || performance.now() - start > 5000) resolve(performance.now() - start); else requestAnimationFrame(look); };
          look();
        })""", [text, name])

    def watch(text):
        """Counts, from now on, the most cards with this text on the board after any change (strict), and the fewest in
        any frame the browser paints (what you see: two renders in one go, with nothing painted between, are one)."""
        page.evaluate("""(text) => {
          window.__most = 0; window.__least = Infinity;
          const count = () => [...document.querySelectorAll('#items .note-card h3')].filter((h) => h.textContent === text).length;
          const most = () => { window.__most = Math.max(window.__most, count()); };
          most();
          window.__watch?.disconnect();
          window.__watch = new MutationObserver(most);
          window.__watch.observe(document.getElementById('items'), { childList: true, subtree: true });
          const token = window.__frames = {};
          const frame = () => { if (window.__frames !== token) return; window.__least = Math.min(window.__least, count()); requestAnimationFrame(frame); };
          frame();
        }""", text)

    def toasts():
        """Every text the toast shows from now on."""
        page.evaluate("""() => {
          window.__toasts = [];
          window.__toastWatch?.disconnect();
          const toast = document.getElementById('toast');
          window.__toastWatch = new MutationObserver(() => { if (!toast.hidden) window.__toasts.push(toast.firstChild?.textContent ?? ''); });
          window.__toastWatch.observe(toast, { childList: true, attributes: true, attributeFilter: ['hidden'] });
        }""")

    def leave_asks():
        return page.evaluate("() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; }")

    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic archive instant passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        synced()
        for name, content in [
            ("notes/a.md", '---\njotdrop_labels: ["Shop"]\n---\n# Card A\n\nBread.'),
            ("notes/b.md", '---\njotdrop_labels: ["Shop"]\n---\n# Card B\n\nMilk.'),
            ("notes/Archive/c.md", '---\njotdrop_labels: ["Shop"]\n---\n# Card C\n\nOld list.'),
            ("notes/d.md", "# Card D\n\nNo label."),
            ("notes/e.md", "# Card E\n\nNo label."),
            ("notes/f.md", "# Card F\n\nNo label."),
            ("notes/Trash/t.md", "# Card T\n\nIn the trash folder."),
        ]:
            page.locator("#new-note").click()
            page.locator("#note-path").fill(name)
            page.locator("#note-content").fill(content)
            page.locator('#editor-form button[type="submit"]').click()
            synced()
        assert not leave_asks()

        # 1. Notes: the card is gone at once while the upload waits; "Moving…", and leaving asks first.
        gate["mode"] = "hold"
        toasts()
        gone_ms = click_away("Card D", "Archive")
        assert gone_ms < 300, gone_ms
        assert card("Card D").count() == 0
        shows("Moving…")
        wait_held()
        assert card("Card D").count() == 0 and leave_asks()
        release()
        shows("Note archived")
        synced()
        assert not leave_asks()
        assert page.evaluate("window.__toasts")[:1] == ["Moving…"], page.evaluate("window.__toasts")
        view("archive")
        assert board().count("Card D") == 1, board()
        view("notes")
        undo()
        assert sorted(board()) == ["Card A", "Card B", "Card D", "Card E", "Card F"], board()

        # 2. A label (K2): the card shows at once under "Archive", once, with "Moving…"; it does not open and cannot be chosen.
        label("Shop")
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        gate["mode"] = "hold"
        watch("Card A")
        moved_ms = click_away("Card A", "Archive")
        assert moved_ms < 300, moved_ms
        assert board()[:2] == ["Card B", "# Archive"] and sorted(board()[2:]) == ["Card A", "Card C"], board()
        assert card("Card A").locator(".card-moving").inner_text() == "Moving…"
        assert card("Card A").get_by_role("button").count() == card("Card A").locator(".label-chip").count(), "no card buttons while moving"
        card("Card A").locator("h3").click()
        assert not page.locator("#editor").evaluate("(node) => node.open")
        assert page.locator("#workspace-message").inner_text() == "This note is still moving."
        wait_held()
        release()
        shows("Note archived")
        synced()
        assert card("Card A").locator(".card-moving").count() == 0
        assert page.evaluate("[window.__most, window.__least]") == [1, 1], page.evaluate("[window.__most, window.__least]")
        undo()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        assert page.evaluate("[window.__most, window.__least]") == [1, 1], page.evaluate("[window.__most, window.__least]")

        # 3. A newer action keeps the toast (Undo rule 3): Card A archives, Card C comes up while A still waits.
        gate["mode"] = "hold"
        toasts()
        click_away("Card A", "Archive")
        shows("Moving…")
        click_away("Card C", "Unarchive")
        assert "Card C" in board()[:board().index("# Archive")], board()
        wait_held()
        release()
        shows("Note back in your notes")
        synced()
        assert "Note archived" not in page.evaluate("window.__toasts"), page.evaluate("window.__toasts")
        assert sorted(board()[:2]) == ["Card B", "Card C"] and board()[2:] == ["# Archive", "Card A"], board()
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()
        card("Card A").hover()
        card("Card A").get_by_role("button", name="Unarchive", exact=True).click()
        shows("Note back in your notes")
        synced()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()

        # 4. Three cards at once: all off the board at once, "Moving 3 notes…", one toast, one Undo.
        view("notes")
        for name in ["Card D", "Card E", "Card F"]:
            card(name).hover()
            card(name).get_by_role("button", name="Select note", exact=True).click()
        gate["mode"] = "hold"
        toasts()
        page.locator("#selection-bar").get_by_role("button", name="Archive", exact=True).click()
        page.wait_for_function("() => !['Card D', 'Card E', 'Card F'].some((text) => [...document.querySelectorAll('#items .note-card h3')].some((h) => h.textContent === text))", timeout=1000)
        shows("Moving 3 notes…")
        wait_held()
        release()
        shows("3 notes archived")
        synced()
        assert sorted(board()) == ["Card A", "Card B"], board()
        undo()
        assert sorted(board()) == ["Card A", "Card B", "Card D", "Card E", "Card F"], board()

        # 5. Restore from the trash folder moves at once too.
        view("trash")
        gate["mode"] = "hold"
        card("Card T").hover()
        click_away("Card T", "Restore note")
        assert card("Card T").count() == 0
        shows("Moving…")
        wait_held()
        release()
        shows("Note restored")
        synced()
        view("notes")
        assert board().count("Card T") == 1, board()

        # 6. Paused sync (K4): nothing moves, the bar says why, no copy waits on this browser.
        def slow_status(route):
            held.append(route)
        page.route("**/api/v1/status", slow_status)
        page.locator("#sync").click()
        page.locator("#pause-sync").wait_for(state="visible")
        page.locator("#pause-sync").click()
        page.locator("#sync-status").filter(has_text="Sync paused").wait_for()
        page.unroute("**/api/v1/status", slow_status)
        for route in held:
            try:
                route.continue_()
            except Exception:
                pass
        held.clear()
        card("Card E").hover()
        card("Card E").get_by_role("button", name="Archive", exact=True).click()
        page.locator("#workspace-message").filter(has_text="Sync is paused. Select Resume sync, then try again.").wait_for()
        assert board().count("Card E") == 1 and card("Card E").locator(".card-moving").count() == 0, board()
        assert page.locator("#items .note-card.is-pending").count() == 0
        assert not page.locator("#toast").evaluate("(node) => !node.hidden && node.textContent.startsWith('Moving')")
        page.get_by_role("button", name="Resume sync", exact=True).click()
        synced()
        view("archive")
        assert "Card E" not in board(), board()
        view("notes")

        # 7. Locked while three cards move (rule 7): after unlocking no "Moving…", no card on its way, nothing asks on leaving.
        # What was already queued goes on with the next sync, as before; the board itself is not checked here.
        for name in ["Card D", "Card E", "Card F"]:
            card(name).hover()
            card(name).get_by_role("button", name="Select note", exact=True).click()
        gate["mode"] = "hold"
        page.locator("#selection-bar").get_by_role("button", name="Archive", exact=True).click()
        shows("Moving 3 notes…")
        wait_held()
        page.locator("#lock").click()
        page.locator("#unlock-password").wait_for()
        release()
        page.wait_for_timeout(500)
        page.locator("#unlock-password").fill("synthetic archive instant passphrase")
        page.locator('#unlock-form button[type="submit"]').click()
        synced()
        page.wait_for_timeout(500)
        assert not page.locator("#toast").evaluate("(node) => !node.hidden && node.textContent.startsWith('Moving')"), page.locator("#toast").text_content()
        assert page.locator("#items .note-card.is-moving").count() == 0
        assert not leave_asks()

        # 8. A refused upload: the card goes back to its place and the bar says why; no "Note archived".
        label("Shop")
        gate["mode"] = "fail"
        toasts()
        card("Card B").hover()
        card("Card B").get_by_role("button", name="Archive", exact=True).click()
        page.locator("#workspace-message").filter(has_text="The new copy is still waiting to sync").wait_for()
        assert "Card B" in board()[:board().index("# Archive")], board()
        assert "Note archived" not in page.evaluate("window.__toasts"), page.evaluate("window.__toasts")
        assert not leave_asks()
        gate["mode"] = "open"
        assert not errors, errors
        return {"card_leaves_at_once": True, "gone_ms": round(gone_ms), "label_moves_at_once_once": True, "moving_card_not_opened": True, "moving_then_undo_toast": True, "newer_action_keeps_toast": True, "three_at_once": True, "trash_folder_restore": True, "paused_moves_nothing": True, "lock_while_moving_clears": True, "refused_upload_card_back": True, "leave_asks_while_moving": True}
    finally:
        if sys.exc_info()[0]:
            print({"sync": page.locator("#sync-status").text_content(), "message": page.locator("#workspace-message").text_content(), "toast": page.locator("#toast").text_content(), "board": board(), "errors": errors})
        context.close()


if __name__ == "__main__":
    main(check_archive_instant, history_limit=200)
