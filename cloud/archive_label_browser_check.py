"""Run: python cloud/archive_label_browser_check.py. Synthetic checks for an archived note in its label (design
archief-blijft-in-label): a label shows its archived notes below an "Archive" heading, Notes does not; archive and
unarchive within the label, with Undo; a label with only archived notes; search and tags in both parts; a mixed
selection; no dragging under the heading; the label count; "Note in Archive" in the open note; a phone width."""
import sys
sys.dont_write_bytecode = True
from browser_check import main


def check_archive_label(browser, url, token):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())

    def synced():
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()

    def card(text):
        return page.locator("#items .note-card").filter(has_text=text)

    def board():
        """The board as it reads: headings and card titles in order."""
        return page.eval_on_selector_all("#items > h2, #items > .note-card", "nodes => nodes.map((node) => node.tagName === 'H2' ? `# ${node.textContent}` : node.querySelector('h3').textContent)")

    def action(text, name):
        target = card(text)
        target.hover()
        target.get_by_role("button", name=name, exact=True).click()

    def shows(text):
        page.locator("#toast:not([hidden])").filter(has_text=text).wait_for()

    def label(name):
        page.locator("#label-list").get_by_role("button", name=name).click()

    def counts():
        return {item.split("\n")[0]: item.split("\n")[-1] for item in page.locator("#label-list button").all_inner_texts()}

    def select(*names):
        for name in names:
            card(name).hover()
            card(name).get_by_role("button", name="Select note", exact=True).click()

    def watch(text):
        """Counts, from now on, the most cards with this text on the board at one time."""
        page.evaluate("""(text) => {
          window.__most = 0;
          const look = () => { window.__most = Math.max(window.__most, [...document.querySelectorAll('#items .note-card h3')].filter((h) => h.textContent === text).length); };
          look();
          window.__watch?.disconnect();
          window.__watch = new MutationObserver(look);
          window.__watch.observe(document.getElementById('items'), { childList: true, subtree: true });
        }""", text)

    def most():
        return page.evaluate("window.__most")

    try:
        page.goto(url, wait_until="networkidle")
        page.locator("#show-connect").click()
        page.locator("#access-code").fill(token)
        for field in ["#new-password", "#confirm-password"]:
            page.locator(field).fill("synthetic archive label passphrase")
        page.locator('#connect-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        synced()
        for name, content in [
            ("notes/a.md", '---\njotdrop_labels: ["Shop"]\n---\n# Card A\n\nBread.'),
            ("notes/b.md", '---\njotdrop_labels: ["Shop"]\n---\n# Card B\n\nMilk.'),
            # Pinned in its header: under "Archive" that makes no "Pinned" heading.
            ("notes/Archive/c.md", '---\njotdrop_labels: ["Shop"]\npinned: true\n---\n# Card C\n\nOld list #winter'),
            ("notes/Archive/d.md", '---\njotdrop_labels: ["Old"]\n---\n# Card D\n\nOnly archived.'),
            ("notes/e.md", "# Card E\n\nNo label."),
            ("notes/Archive/f.md", "# Card F\n\nArchived, no label."),
        ]:
            page.locator("#new-note").click()
            page.locator("#note-path").fill(name)
            page.locator("#note-content").fill(content)
            page.locator('#editor-form button[type="submit"]').click()
            synced()

        # Notes shows no archived note; the label count is what is not archived, and a label with only archived notes stays, with 0.
        assert sorted(board()) == ["Card A", "Card B", "Card E"], board()
        assert counts() == {"Old": "0", "Shop": "2"}, counts()

        # R1/R2: the label shows its archived notes last, under "Archive", paler and with their own button.
        label("Shop")
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        assert card("Card C").evaluate("(node) => node.classList.contains('is-archived')")
        assert not card("Card A").evaluate("(node) => node.classList.contains('is-archived')")
        card("Card C").hover()
        assert card("Card C").get_by_role("button", name="Unarchive", exact=True).count() == 1
        assert card("Card C").get_by_role("button", name="Pin", exact=True).count() == 0
        card("Card A").hover()
        assert card("Card A").get_by_role("button", name="Archive", exact=True).count() == 1
        assert card("Card A").get_by_role("button", name="Pin", exact=True).count() == 1
        # R5: a tag of an archived note filters here too.
        assert page.locator("#tag-filter").get_by_role("button", name="#winter").count() == 1

        # R4: archive in the label, the card goes down under "Archive", never twice on the board; Undo takes it back up.
        watch("Card A")
        action("Card A", "Archive")
        shows("Note archived")
        synced()
        assert board() == ["Card B", "# Archive", "Card A", "Card C"] or board() == ["Card B", "# Archive", "Card C", "Card A"], board()
        assert most() == 1, most()
        assert counts()["Shop"] == "1", counts()
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        assert most() == 1, most()

        # Unarchive from under the heading: back up, once.
        watch("Card C")
        action("Card C", "Unarchive")
        shows("Note back in your notes")
        synced()
        assert "Card C" in board()[:board().index("# Archive")] if "# Archive" in board() else "Card C" in board(), board()
        assert most() == 1, most()
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()

        # A pinned note keeps "Pinned" and "Others" above the archive part.
        action("Card B", "Pin")
        shows("Note pinned")
        synced()
        assert board() == ["# Pinned", "Card B", "# Others", "Card A", "# Archive", "Card C"], board()
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()

        # R5: search in the label finds both parts.
        page.locator("#search").fill("old list")
        assert board() == ["# Archive", "Card C"], board()
        page.locator("#search").fill("card")
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        page.locator("#search").fill("")

        # R10: the open note says it is in the archive; an ordinary note does not.
        card("Card C").locator("h3").click()
        page.locator("#editor[open]").wait_for()
        assert page.locator("#note-archived").is_visible() and page.locator("#note-archived").inner_text() == "Note in Archive"
        page.locator("#close-editor").click()
        card("Card A").locator("h3").click()
        page.locator("#editor[open]").wait_for()
        assert page.locator("#note-archived").is_hidden()
        page.locator("#close-editor").click()

        # R7: a mixed selection offers Archive and archives only what is not archived yet.
        select("Card A", "Card C")
        bar = page.locator("#selection-bar")
        assert bar.get_by_role("button", name="Archive", exact=True).count() == 1 and bar.get_by_role("button", name="Unarchive", exact=True).count() == 0
        bar.get_by_role("button", name="Archive", exact=True).click()
        shows("Note archived")
        synced()
        assert board()[:2] == ["Card B", "# Archive"] and sorted(board()[2:]) == ["Card A", "Card C"], board()
        # Undo puts back what that choice moved: Card A goes up, Card C was archived already and stays.
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        select("Card A", "Card C")
        bar.get_by_role("button", name="Archive", exact=True).click()
        shows("Note archived")
        synced()
        assert board()[:2] == ["Card B", "# Archive"] and sorted(board()[2:]) == ["Card A", "Card C"], board()
        # All chosen notes archived: the same place says Unarchive.
        select("Card A", "Card C")
        assert bar.get_by_role("button", name="Unarchive", exact=True).count() == 1 and bar.get_by_role("button", name="Archive", exact=True).count() == 0
        bar.get_by_role("button", name="Unarchive", exact=True).click()
        shows("2 notes back in your notes")
        synced()
        # Card C has `pinned` in its header: back on top it is pinned again.
        assert board() == ["# Pinned", "Card C", "# Others", "Card A", "Card B"] or board() == ["# Pinned", "Card C", "# Others", "Card B", "Card A"], board()
        page.locator("#toast").get_by_role("button", name="Undo", exact=True).click()
        shows("Undone")
        synced()
        assert board()[:2] == ["Card B", "# Archive"] and sorted(board()[2:]) == ["Card A", "Card C"], board()
        action("Card A", "Unarchive")
        shows("Note back in your notes")
        synced()
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        # "Select all" chooses what the label shows, both parts.
        select("Card A")
        bar.get_by_role("button", name="Select all", exact=True).click()
        assert bar.locator(".selection-count").inner_text() == "3 selected"
        bar.get_by_role("button", name="Deselect all", exact=True).click()

        # Klaar als #11: opening a label and its notes, and Previous/Next across the "Archive" heading, write nothing.
        # In both editor views; the simple one is the default for a new browser.
        writes = []
        page.on("request", lambda request: writes.append(f"{request.method} {request.url}") if request.method in ("PUT", "DELETE") or (request.method == "POST" and ("/objects" in request.url or "/chunks" in request.url)) else None)

        def revisions():
            return page.eval_on_selector_all("#items .note-card[data-path]", "cards => Object.fromEntries(cards.map((c) => [c.dataset.path, c.dataset.revision]))")
        synced()
        before, start = revisions(), len(writes)
        for markdown in [True, False]:
            card("Card B").locator("h3").click()
            page.locator("#editor[open]").wait_for()
            if (page.locator("#markdown-mode").get_attribute("aria-pressed") == "true") != markdown:
                page.locator("#markdown-mode").click()
            if not markdown:
                page.locator("#note-editor .cm-content").wait_for(state="visible")
            page.locator("#note-next").click()
            page.locator("#note-archived").wait_for(state="visible")
            assert page.locator("#note-path").input_value() == "notes/Archive/c.md"
            page.locator("#note-prev").click()
            page.locator("#note-archived").wait_for(state="hidden")
            assert page.locator("#note-path").input_value() == "notes/b.md"
            page.locator("#note-next").click()
            page.locator("#note-archived").wait_for(state="visible")
            page.locator("#close-editor").click()
            page.locator("#editor:not([open])").wait_for(state="attached")
        label("Old")
        label("Shop")
        page.wait_for_timeout(1500)
        synced()
        assert writes[start:] == [], writes[start:]
        assert revisions() == before, (revisions(), before)

        # R8: in manual order (the default) only the top part drags.
        assert page.locator("#sort").input_value() == "manual"
        assert card("Card A").get_attribute("data-drag") == "others"
        assert card("Card C").get_attribute("data-drag") is None

        # R6: a label with only archived notes shows them under the heading, without an empty message.
        label("Old")
        assert board() == ["# Archive", "Card D"], board()
        assert page.locator("#items .empty-state").count() == 0

        # The archive itself is unchanged, and its open note says the same.
        page.locator('[data-view="archive"]').click()
        assert sorted(board()) == ["Card C", "Card D", "Card F"], board()
        card("Card F").locator("h3").click()
        page.locator("#editor[open]").wait_for()
        assert page.locator("#note-archived").is_visible()
        page.locator("#close-editor").click()

        # A phone: the label with its archive part fits the width.
        label("Shop")
        page.set_viewport_size({"width": 390, "height": 844})
        assert board() == ["Card A", "Card B", "# Archive", "Card C"], board()
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        assert not errors, errors
        return {"label_shows_archive_part": True, "notes_without_archive": True, "label_count_unarchived": True, "archive_in_label_moves_down_once": True, "unarchive_in_label": True, "pinned_above_archive": True, "search_both_parts": True, "note_in_archive_line": True, "mixed_selection": True, "mixed_selection_undo": True, "opening_writes_nothing": True, "select_all_both_parts": True, "no_drag_under_archive": True, "only_archived_label": True, "phone_width": True}
    finally:
        if sys.exc_info()[0]:
            print({"sync": page.locator("#sync-status").text_content(), "message": page.locator("#workspace-message").text_content(), "toast": page.locator("#toast").text_content(), "board": board(), "errors": errors})
        context.close()


if __name__ == "__main__":
    main(check_archive_label, history_limit=200)
