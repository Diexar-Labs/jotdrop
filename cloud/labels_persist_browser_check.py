"""Run: python cloud/labels_persist_browser_check.py. Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md, deel 8):
a label stays until "Edit labels" deletes it, and two browsers on the same cloud show the same labels."""
import subprocess
import sys
from pathlib import Path
sys.dont_write_bytecode = True
from browser_check import main

# The web app from before labels that stay, served once to make a label the old way (deel 5.7, the step over).
OLD_APP = "029aba64f8f76cdd794a4d70821d06abe257d679"


def check_labels_persist(browser, url, token):
    old_app = subprocess.run(["git", "show", f"{OLD_APP}:cloud/web/app.js"], cwd=Path(__file__).resolve().parent.parent, capture_output=True, check=True).stdout
    first_context = browser.new_context(viewport={"width": 1280, "height": 900})
    second_context = browser.new_context(viewport={"width": 1280, "height": 900})
    first, second = first_context.new_page(), second_context.new_page()
    errors, prompts = [], []
    password = "synthetic labels that stay passphrase"
    for page in (first, second):
        page.on("pageerror", lambda error: errors.append(str(error)))

        def dialog(d):
            if d.type == "prompt":
                d.accept(prompts.pop(0))
            else:
                d.accept()
        page.on("dialog", dialog)

    def synced(page):
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def sync(page):
        page.locator("#sync").click()
        synced(page)

    def sidebar(page):
        """The labels in the sidebar with their count, as shown."""
        return [text.replace("\n", " ") for text in page.locator("#label-list button").all_inner_texts()]

    def card(page, text):
        return page.locator(".note-card").filter(has_text=text)

    def card_labels(page, text):
        target = card(page, text)
        target.hover()
        target.get_by_role("button", name="Labels", exact=True).click()
        names = page.get_by_role("menu").get_by_role("menuitemcheckbox").all_inner_texts()
        page.keyboard.press("Escape")
        return [name.replace("✓", "").strip() for name in names]

    def edit_labels(page):
        page.locator("#edit-labels").click()
        page.locator("#labels-dialog[open]").wait_for()
        names = [page.locator("#label-rows input").nth(index).input_value() for index in range(page.locator("#label-rows input").count())]
        page.locator("#close-labels").click()
        return names

    def write(page, path, content):
        page.locator("#new-note").click()
        page.locator("#note-path").fill(path)
        page.locator("#note-content").fill(content)
        page.locator('#editor-form button[type="submit"]').click()
        synced(page)

    def raw(page, path):
        target = page.locator(f'.note-card[data-path="{path}"]')
        target.hover()
        target.get_by_role("button", name="Open note", exact=True).click()
        page.locator("#editor[open]").wait_for()
        value = page.locator("#note-content").input_value()
        page.locator("#close-editor").click()
        page.locator("#editor:not([open])").wait_for(state="attached")
        return value

    def new_label(page, name):
        page.locator("#edit-labels").click()
        page.locator("#new-label").fill(name)
        page.locator("#new-label-form button").click()
        page.locator("#label-list").get_by_role("button", name=name).wait_for()
        page.locator("#close-labels").click()

    try:
        # 1. The step over: a label made in the sidebar by the old web app stays after the update (keuze a = A).
        old = lambda route: route.fulfill(status=200, content_type="text/javascript", body=old_app)
        first_context.route("**/app.js", old)
        first.goto(url, wait_until="networkidle")
        first.locator("#show-connect").click()
        first.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            first.locator(field).fill(password)
        first.locator('#connect-form button[type="submit"]').click()
        first.locator("#recovery-saved").check()
        first.locator("#finish-recovery").click()
        new_label(first, "Old idea")
        # The old page really ran: it kept the label at the old place, and nothing at the new one yet.
        stored_keys = """async () => {
          const db = await new Promise(done => { const r = indexedDB.open('jotdrop-cloud-v1', 1); r.onsuccess = () => done(r.result); });
          const keys = await new Promise(done => { const r = db.transaction('values').objectStore('values').getAllKeys(); r.onsuccess = () => done(r.result); });
          db.close(); return keys.map(String).filter(key => key.startsWith('labels:') || key.startsWith('label-list:')).map(key => key.split(':')[0]).sort();
        }"""
        assert first.evaluate(stored_keys) == ["labels"], first.evaluate(stored_keys)
        first_context.unroute("**/app.js", old)
        first.reload(wait_until="networkidle")
        first.locator("#label-list").get_by_role("button", name="Old idea").wait_for()
        synced(first)
        assert sidebar(first) == ["Old idea 0"], sidebar(first)
        # The new page took it over into a place of its own and left the old one as it was.
        assert first.evaluate(stored_keys) == ["label-list", "labels"], first.evaluate(stored_keys)

        # 2. Unticking a label on its last card (card menu) leaves it in the sidebar with 0, in the card menu and in
        # "Edit labels", also after a reload (deel 8 punt 1). On main the label is gone at once.
        write(first, "notes/garden.md", '---\njotdrop_labels: ["Garden"]\n---\n# Garden plan')
        assert sidebar(first) == ["Garden 1", "Old idea 0"], sidebar(first)
        target = card(first, "Garden plan")
        target.hover()
        target.get_by_role("button", name="Labels", exact=True).click()
        first.get_by_role("menu").get_by_role("menuitemcheckbox", name="Garden", exact=True).click()
        card(first, "Garden plan").get_by_role("button", name="Garden", exact=True).wait_for(state="detached")
        synced(first)
        assert sidebar(first) == ["Garden 0", "Old idea 0"], sidebar(first)
        assert card_labels(first, "Garden plan") == ["Garden", "Old idea"], card_labels(first, "Garden plan")
        assert edit_labels(first) == ["Garden", "Old idea"], edit_labels(first)
        first.reload(wait_until="networkidle")
        first.locator(".note-card").first.wait_for()
        assert sidebar(first) == ["Garden 0", "Old idea 0"], sidebar(first)

        # Offline, before any sync could put these labels in the list from their notes (R6): the card menu, the selection
        # bar, the open note and moving the last note to the trash leave the label too (5.4, the soft add).
        def draft(path, content, text):
            first.locator("#new-note").click()
            first.locator("#note-path").fill(path)
            first.locator("#note-content").fill(content)
            first.locator('#editor-form button[type="submit"]').click()
            card(first, text).wait_for()

        first_context.set_offline(True)
        draft("notes/scans.md", '---\njotdrop_labels: ["Scans"]\n---\n# Scanned letters', "Scanned letters")
        draft("notes/books.md", '---\njotdrop_labels: ["Books"]\n---\n# Reading list', "Reading list")
        draft("notes/plants.md", '---\njotdrop_labels: ["Plants"]\n---\n# Seed order', "Seed order")
        draft("notes/trip.md", '---\njotdrop_labels: ["Holidays"]\n---\n# Summer trip', "Summer trip")
        target = card(first, "Scanned letters")
        target.hover()
        target.get_by_role("button", name="Labels", exact=True).click()
        first.get_by_role("menu").get_by_role("menuitemcheckbox", name="Scans", exact=True).click()
        card(first, "Scanned letters").get_by_role("button", name="Scans", exact=True).wait_for(state="detached")
        card(first, "Reading list").get_by_role("button", name="Select note").click()
        first.locator("#selection-bar").get_by_role("button", name="Labels", exact=True).click()
        first.get_by_role("menu").get_by_role("menuitemcheckbox", name="Books", exact=True).click()
        card(first, "Reading list").get_by_role("button", name="Books", exact=True).wait_for(state="detached")
        first.keyboard.press("Escape")
        target = card(first, "Seed order")
        target.hover()
        target.get_by_role("button", name="Open note", exact=True).click()
        first.locator("#editor[open]").wait_for()
        first.get_by_role("button", name="Remove Plants").click()
        first.locator('#editor-form button[type="submit"]').click()
        first.locator("#editor:not([open])").wait_for(state="attached")
        card(first, "Seed order").get_by_role("button", name="Plants", exact=True).wait_for(state="detached")
        target = card(first, "Summer trip")
        target.hover()
        target.get_by_role("button", name="More", exact=True).click()
        first.get_by_role("menu").get_by_role("menuitem", name="Move to trash").click()
        card(first, "Summer trip").wait_for(state="detached")
        assert sidebar(first) == ["Books 0", "Garden 0", "Holidays 0", "Old idea 0", "Plants 0", "Scans 0"], sidebar(first)
        first_context.set_offline(False)
        sync(first)
        assert sidebar(first) == ["Books 0", "Garden 0", "Holidays 0", "Old idea 0", "Plants 0", "Scans 0"], sidebar(first)

        # 3. A second browser on the same cloud shows the same labels, also the empty ones (deel 8 punt 2).
        first.locator('[data-view="devices"]').click()
        first.locator("#pair-name").fill("Second labels browser")
        first.locator("#pair-form button").click()
        first.wait_for_function("() => document.getElementById('pair-code').value.length > 20")
        code = first.locator("#pair-code").input_value()
        first.locator('[data-view="notes"]').click()
        second.goto(url, wait_until="networkidle")
        second.locator("#show-connect").click()
        second.locator("#connect-method").select_option("pair")
        second.locator("#access-code").fill(code)
        for field in ["#new-password", "#confirm-password"]:
            second.locator(field).fill(password)
        second.locator('#connect-form button[type="submit"]').click()
        second.locator(".note-card").filter(has_text="Garden plan").wait_for()
        synced(second)
        assert sidebar(second) == ["Books 0", "Garden 0", "Holidays 0", "Old idea 0", "Plants 0", "Scans 0"], sidebar(second)

        # 4. Deleting in one browser removes it in the other, and it does not come back (deel 8 punt 3).
        second.locator("#edit-labels").click()
        second.get_by_role("button", name="Delete Garden").click()
        second.locator("#label-list").get_by_role("button", name="Garden").wait_for(state="detached")
        synced(second)
        second.locator("#close-labels").click()
        sync(first)
        assert "Garden 0" not in sidebar(first), sidebar(first)
        sync(first)
        sync(second)
        first.reload(wait_until="networkidle")
        first.locator(".note-card").first.wait_for()
        synced(first)
        assert sidebar(first) == ["Books 0", "Holidays 0", "Old idea 0", "Plants 0", "Scans 0"], sidebar(first)
        assert sidebar(second) == ["Books 0", "Holidays 0", "Old idea 0", "Plants 0", "Scans 0"], sidebar(second)

        # 5. Renaming gives only the new name in the other browser (deel 8 punt 4).
        write(first, "notes/idea.md", '---\njotdrop_labels: ["Old idea"]\n---\n# Idea note')
        first.locator("#edit-labels").click()
        first.get_by_role("textbox", name="New name for Old idea").fill("Ideas")
        first.get_by_role("textbox", name="New name for Old idea").press("Enter")
        first.locator("#label-list").get_by_role("button", name="Ideas").wait_for()
        synced(first)
        first.locator("#close-labels").click()
        sync(second)
        second.locator("#label-list").get_by_role("button", name="Ideas").wait_for()
        assert sidebar(second) == ["Books 0", "Holidays 0", "Ideas 1", "Plants 0", "Scans 0"], sidebar(second)

        # 6. Made offline, it reaches the other browser at the next sync (deel 8 punt 5).
        second_context.set_offline(True)
        new_label(second, "Trips")
        assert "Trips 0" in sidebar(second), sidebar(second)
        second_context.set_offline(False)
        sync(second)
        sync(first)
        first.locator("#label-list").get_by_role("button", name="Trips").wait_for()
        assert sidebar(first) == ["Books 0", "Holidays 0", "Ideas 1", "Plants 0", "Scans 0", "Trips 0"], sidebar(first)

        # 7. The trash folder: a label only there is not in the menu (R6 reads Notes and Archive), and deleting a label
        # takes it off a note in the trash folder too (R4).
        write(first, "notes/Trash/bin.md", '---\njotdrop_labels: ["Bin", "Trips"]\n---\n# Thrown away')
        assert "Bin 0" not in sidebar(first) and "Bin" not in card_labels(first, "Idea note"), sidebar(first)
        first.locator("#edit-labels").click()
        first.get_by_role("button", name="Delete Trips").click()
        first.locator("#label-list").get_by_role("button", name="Trips").wait_for(state="detached")
        synced(first)
        first.locator("#close-labels").click()
        first.locator('[data-view="trash"]').click()
        assert '"Trips"' not in raw(first, "notes/Trash/bin.md")
        first.locator('[data-view="notes"]').click()
        sync(second)
        assert sidebar(second) == ["Books 0", "Holidays 0", "Ideas 1", "Plants 0", "Scans 0"], sidebar(second)

        # 8. The copy and the queue are sealed in the browser like the cache: no label name in plain text (5.9).
        for page in (first, second):
            assert page.evaluate("""async () => {
              const db = await new Promise(done => { const r = indexedDB.open('jotdrop-cloud-v1', 1); r.onsuccess = () => done(r.result); });
              const rows = await new Promise(done => { const r = db.transaction('values').objectStore('values').getAll(); r.onsuccess = () => done(r.result); });
              const keys = await new Promise(done => { const r = db.transaction('values').objectStore('values').getAllKeys(); r.onsuccess = () => done(r.result); });
              db.close(); const text = JSON.stringify(rows);
              return keys.some(key => String(key).startsWith('label-list:')) && !['Trips', 'Old idea', 'Ideas', 'Holidays', 'Garden'].some(name => text.includes(name));
            }""")

        assert not errors, errors
        return {"step_over_keeps_old_label": True, "sealed_in_browser": True, "untick_keeps_label": True, "kept_after_reload": True, "selection_editor_trash_keep_label": True, "second_browser_same_labels": True, "delete_reaches_other_browser": True, "rename_reaches_other_browser": True, "offline_label_reaches_other_browser": True, "trash_folder": True}
    finally:
        if sys.exc_info()[0]:
            for name, page in (("first", first), ("second", second)):
                if page.locator("#sync-status").count():
                    print(name, {"sync": page.locator("#sync-status").text_content(), "message": page.locator("#workspace-message").text_content(), "labels": page.locator("#labels-message").text_content(), "sidebar": page.locator("#label-list").inner_text()})
            print({"errors": errors})
        first_context.close()
        second_context.close()


if __name__ == "__main__":
    main(check_labels_persist, history_limit=100)
