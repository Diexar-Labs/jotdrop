"""Run: python cloud/selection_moving_browser_check.py. Synthetic checks: what you choose while the last Move to trash, Restore,
Delete forever or Archive of the selection bar still works in the cloud stays chosen when that is done. The first
request of each is held on purpose. A note that cannot move stays chosen too, next to the new choice."""
import sys
sys.dont_write_bytecode = True
from browser_check import main


def check_selection_moving(browser, url, token):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors, held, gate = [], [], {"hold": False}
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())

    def objects(route):
        if route.request.method != "GET" and gate["hold"]:
            held.append(route)
        else:
            route.continue_()
    page.route("**/api/v1/objects/**", objects)

    def synced():
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def card(text):
        return page.locator("#items .note-card").filter(has=page.locator("h3", has_text=text))

    def view(name):
        page.locator(f'[data-view="{name}"]').click()

    def shows(text):
        page.locator("#toast:not([hidden])").filter(has_text=text).wait_for()

    def choose(*names):
        for name in names:
            card(name).hover()
            card(name).get_by_role("button", name="Select note", exact=True).click()

    def chosen(*names):
        """These cards are chosen, no others, and the bar counts them."""
        cards = page.locator("#items .note-card.is-selected h3").all_inner_texts()
        bar = page.locator("#selection-bar")
        count = bar.locator(".selection-count").inner_text() if bar.is_visible() else "no bar"
        assert (sorted(cards), count) == (sorted(names), f"{len(names)} selected"), (cards, count)

    def start(action, method, ending=""):
        """Clicks the action and waits until its first request is held."""
        gate["hold"] = True
        page.locator("#selection-bar").get_by_role("button", name=action, exact=True).click()
        for _ in range(100):
            if held:
                break
            page.wait_for_timeout(50)
        assert [route.request.method for route in held] == [method] and held[0].request.url.endswith(ending), [(route.request.method, route.request.url) for route in held]

    def release():
        gate["hold"] = False
        held.pop().continue_()

    def goes_on(name, *names):
        """The next click on a card chooses it, instead of opening the note."""
        card(name).locator("h3").click()
        assert not page.locator("#editor").evaluate("(node) => node.open"), f"{name} opened"
        chosen(name, *names)

    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic selection moving passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        synced()
        for name in ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Golf", "Hotel"]:
            page.locator("#new-note").click()
            page.locator("#note-path").fill(f"notes/{name.lower()}.md")
            page.locator("#note-content").fill(f"# {name}\n\nText.")
            page.locator('#editor-form button[type="submit"]').click()
            synced()
        # Takes the place in the archive where Echo would go, so Echo cannot be archived.
        page.locator("#new-note").click()
        page.locator("#note-path").fill("notes/Archive/echo.md")
        page.locator("#note-content").fill("# Foxtrot\n\nText.")
        page.locator('#editor-form button[type="submit"]').click()
        synced()

        # 1. Move to trash.
        choose("Alpha", "Bravo", "Golf")
        start("Move to trash", "DELETE")
        choose("Charlie")
        release()
        shows("3 notes moved to trash")
        chosen("Charlie")
        synced()
        goes_on("Delta", "Charlie")
        page.keyboard.press("Escape")

        # 2. Restore.
        view("trash")
        choose("Alpha")
        start("Restore", "POST", "/restore")
        choose("Bravo")
        release()
        shows("Note restored")
        chosen("Bravo")
        synced()

        # 3. Delete forever, which has no toast: its card goes when it is done.
        start("Delete forever", "POST", "/purge")
        choose("Golf")
        release()
        card("Bravo").wait_for(state="detached")
        chosen("Golf")
        synced()
        page.keyboard.press("Escape")

        # 4. Archive.
        view("notes")
        choose("Charlie", "Delta")
        start("Archive", "PUT")
        choose("Alpha")
        release()
        shows("2 notes archived")
        chosen("Alpha")
        synced()
        goes_on("Hotel", "Alpha")
        page.keyboard.press("Escape")

        # 5. Echo cannot be archived: it stays chosen while Alpha is still on its way, and next to the new choice after that.
        choose("Echo", "Alpha")
        start("Archive", "PUT")
        chosen("Echo")
        choose("Hotel")
        chosen("Echo", "Hotel")
        release()
        shows("Note archived")
        chosen("Echo", "Hotel")
        page.locator("#workspace-message").filter(has_text="1 of 2 notes could not be changed. They stay selected").wait_for()
        chosen("Echo", "Hotel")
        page.keyboard.press("Escape")
        assert page.locator("#selection-bar").is_hidden()

        # Every note is where it was sent.
        assert sorted(page.locator("#items .note-card h3").all_inner_texts()) == ["Echo", "Hotel"]
        view("archive")
        card("Foxtrot").wait_for()
        assert sorted(page.locator("#items .note-card h3").all_inner_texts()) == ["Alpha", "Charlie", "Delta", "Foxtrot"]
        assert not errors, errors
        return {"trash_keeps_new_choice": True, "restore_keeps_new_choice": True, "delete_forever_keeps_new_choice": True, "archive_keeps_new_choice": True, "refused_note_stays_chosen": True}
    finally:
        if sys.exc_info()[0]:
            print({"sync": page.locator("#sync-status").text_content(), "message": page.locator("#workspace-message").text_content(), "toast": page.locator("#toast").text_content(), "errors": errors})
        context.close()


if __name__ == "__main__":
    main(check_selection_moving, history_limit=200)
