"""Run: python cloud/signed_out_browser_check.py [browser]. A browser that stays signed in while its device was signed
out somewhere else (mrjo118, 28 Nov 2026): every request is refused, so a change made here can never go up. The page
says what happened and what to do, Log out works and says what stays behind, and the change goes up after logging in
again. Unlocking the same connection again does not hide the way out."""
import json
import os
import queue
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
from contextlib import closing
from pathlib import Path

from playwright.sync_api import sync_playwright

PASSWORD = "synthetic signed out passphrase"
EMAIL = "owner@example.com"


def check_signed_out(browser, url, codes, database):
    errors = []

    def sql(statement, *args):
        with closing(sqlite3.connect(database, timeout=5)) as db:
            rows = db.execute(statement, args).fetchall()
            db.commit()
            return rows

    def code(kind):
        while True:
            got, value = codes.get(timeout=30)
            if got == kind:
                return value

    def write(page, title):
        page.locator("#new-note").click()
        page.locator("#note-title").fill(title)
        page.locator('#editor-form button[type="submit"]').click()
        page.locator("#editor").wait_for(state="hidden")

    context = browser.new_context(viewport={"width": 1100, "height": 900})
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    result = {}
    try:
        page.goto(url, wait_until="networkidle")
        page.get_by_role("button", name="Create an account").click()
        page.locator("#signup-email").fill(EMAIL)
        page.locator("#signup-password").fill(PASSWORD)
        page.locator("#signup-confirm").fill(PASSWORD)
        page.locator("#signup-remember").check()
        page.locator('#signup-form button[type="submit"]').click()
        page.locator("#code-input").fill(code("verify"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        page.locator("#secure-later").click()
        page.locator("#other-devices-done").click()
        page.locator("#workspace").wait_for()
        write(page, "First")
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
        device = sql("SELECT id FROM devices WHERE revoked=0")[0][0]

        # Another device signs this browser out. A change made here after that cannot go up.
        sql("UPDATE devices SET revoked=1 WHERE id=?", device)
        write(page, "Waiting")
        page.locator("#workspace-message").filter(has_text="signed out").wait_for()
        said = page.locator("#workspace-message").inner_text()
        assert "Log out" in said and "log in again" in said, said
        assert "Lock the workspace" not in said, said
        result["says_what_to_do"] = True

        # Locking and unlocking opens the same refused connection: the way out stays.
        page.locator("#lock").click()
        page.locator("#unlock-password").fill(PASSWORD)
        page.locator('#unlock-form button[type="submit"]').click()
        page.locator("#workspace").wait_for()
        page.locator("#workspace-message").filter(has_text="signed out").wait_for()

        # Log out works and says first what stays on this browser.
        asked = []
        page.once("dialog", lambda dialog: (asked.append(dialog.message), dialog.accept()))
        page.get_by_role("button", name="Log out", exact=True).click()
        page.locator("#login-form").wait_for()
        assert asked and "1 change" in asked[0] and "log in here again" in asked[0], asked
        result["log_out_works"] = True

        # Logged in again, as a new device: the change that waited goes up.
        page.locator("#login-email").fill(EMAIL)
        page.locator("#login-password").fill(PASSWORD)
        page.locator("#login-remember").check()
        page.locator('#login-form button[type="submit"]').click()
        page.locator("#code-input").fill(code("login"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#workspace").wait_for()
        page.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
        assert page.locator("#items").get_by_text("Waiting", exact=False).count() >= 1
        assert sql("SELECT COUNT(*) FROM devices WHERE revoked=0")[0][0] == 1
        assert sql("SELECT COUNT(DISTINCT id) FROM changes")[0][0] == 2, "the change that waited did not reach the cloud"
        result["waiting_change_goes_up"] = True
        assert not errors, errors
        return result
    finally:
        context.close()


def main():
    root = Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix="jotdrop-signed-out-test-") as directory:
        with socket.socket() as candidate:
            candidate.bind(("127.0.0.1", 0))
            port = candidate.getsockname()[1]
        environment = dict(os.environ, JOTDROP_CLOUD_DATA_DIR=directory, JOTDROP_CLOUD_PORT=str(port), JOTDROP_CLOUD_SERVER_KEY=secrets.token_urlsafe(32))
        process = subprocess.Popen(["node", "cloud/server.mjs"], cwd=root, env=environment, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        codes = queue.Queue()

        def read_mail():
            # The development mailer prints "[mail] <kind> to <address>: <code>".
            for line in process.stdout:
                match = re.match(r"\[mail\] (\w+) to \S+: (\d{6})", line)
                if match:
                    codes.put((match.group(1), match.group(2)))

        try:
            assert "JotDrop Cloud listening" in process.stdout.readline(), "Local test server did not start."
            threading.Thread(target=read_mail, daemon=True).start()
            with sync_playwright() as playwright:
                choice = sys.argv[1] if len(sys.argv) > 1 else "msedge"
                browser = getattr(playwright, choice).launch(headless=True) if choice in ("firefox", "webkit") else playwright.chromium.launch(headless=True, channel=choice)
                try:
                    print(json.dumps(check_signed_out(browser, f"http://127.0.0.1:{port}", codes, str(Path(directory) / "cloud.db"))))
                finally:
                    browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)
            process.stdout.close()


if __name__ == "__main__":
    main()
