"""Run: python cloud/start_over_browser_check.py. "Start an empty cloud" waits 7 days while the cloud is in use: the request, the notice on a signed-in browser, and the authenticator step."""
import base64
import hashlib
import hmac
import os
import queue
import re
import secrets
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

PASSWORD = "synthetic start over passphrase"
NEW_PASSWORD = "another synthetic passphrase"


def totp(secret, steps_ahead=0):
    """RFC 6238 as authenticator apps compute it."""
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    digest = hmac.new(key, struct.pack(">Q", int(time.time() // 30) + steps_ahead), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1000000).zfill(6)


def check_start_over(browser, url, codes, database):
    def code(kind):
        while True:
            entry = codes.get(timeout=30)
            if entry[0] == kind:
                return entry[1]

    errors = []

    def open_page():
        page = browser.new_context(viewport={"width": 1280, "height": 900}).new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url, wait_until="networkidle")
        return page

    def sign_up(page, email, authenticator=False):
        page.get_by_role("button", name="Create an account").click()
        page.locator("#signup-email").fill(email)
        page.locator("#signup-password").fill(PASSWORD)
        page.locator("#signup-confirm").fill(PASSWORD)
        page.locator("#signup-forget").check()
        page.locator('#signup-form button[type="submit"]').click()
        page.locator("#code-input").fill(code("verify"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        page.locator("#secure-dialog").wait_for()
        if not authenticator:
            page.locator("#secure-later").click()
            page.locator("#other-devices-done").click()
            return None
        page.locator("#secure-start").click()
        page.locator("#secure-qr svg").wait_for()
        secret = page.locator("#secure-secret").input_value()
        page.locator("#secure-code").fill(totp(secret))
        page.locator('#secure-form button[type="submit"]').click()
        page.locator("#secure-dialog").wait_for(state="hidden")
        page.locator("#other-devices-done").click()
        return secret

    def start_over(page, email):
        """Forgot password, "I lost both: start an empty cloud", up to the first answer of the server."""
        page.get_by_role("button", name="Forgot password?").click()
        page.locator("#forgot-email").fill(email)
        page.locator('#forgot-form button[type="submit"]').click()
        page.locator("#reset-code").fill(code("reset"))
        page.locator('input[name="reset-route"][value="restart"]').check()
        page.locator("#reset-restart-confirm").check()
        page.locator("#reset-password").fill(NEW_PASSWORD)
        page.locator("#reset-confirm").fill(NEW_PASSWORD)
        page.locator("#reset-forget").check()
        page.locator('#reset-form button[type="submit"]').click()

    def expect_wait(page):
        page.locator("#restart-wait").wait_for()
        text = page.locator("#restart-wait-text").inner_text()
        assert "7 days" in text and "nothing is deleted" in text and "come back here" in text, text
        assert page.locator("#reset-form").is_hidden()
        page.get_by_role("button", name="Back to log in").click()
        page.locator("#login-form").wait_for()

    notice_text = "Someone asked to start your JotDrop cloud over"

    # A phone that uses the cloud, and someone else who chooses "start an empty cloud" with a code from the mail.
    phone = open_page()
    sign_up(phone, "wait@example.com")
    phone.locator("#workspace").wait_for()
    assert phone.locator("#restart-notice").is_hidden()
    other = open_page()
    start_over(other, "wait@example.com")
    expect_wait(other)
    # The signed-in browser says so after its next sync, and can stop it there.
    phone.locator("#sync").click()
    notice = phone.locator("#restart-notice")
    notice.filter(has_text=notice_text).wait_for()
    assert "they can delete everything in your cloud" in notice.inner_text()
    notice.get_by_role("button", name="Cancel the request").click()
    notice.wait_for(state="hidden")
    phone.locator("#workspace-message").filter(has_text="cancelled").wait_for()
    assert sqlite3.connect(database).execute("SELECT COUNT(*) FROM restarts").fetchone()[0] == 0
    # Asked again: the notice is back; "It was me" hides it for this request, also after the next sync.
    start_over(other, "wait@example.com")
    expect_wait(other)
    phone.locator("#sync").click()
    notice.filter(has_text=notice_text).wait_for()
    notice.get_by_role("button", name="It was me").click()
    notice.wait_for(state="hidden")
    with phone.expect_response(lambda response: response.url.endswith("/api/v1/status")):
        phone.locator("#sync").click()
    phone.wait_for_timeout(300)
    assert notice.is_hidden()
    # Once its day has come (set in the database, the server has no clock to turn) the same choice starts over.
    connection = sqlite3.connect(database, timeout=10)
    connection.execute("UPDATE restarts SET readyAt=?", (int(time.time() * 1000) - 1000,))
    connection.commit()
    connection.close()
    start_over(other, "wait@example.com")
    other.locator("#recovery-saved").check()
    other.locator("#finish-recovery").click()
    other.locator("#workspace").wait_for()
    assert other.locator("#restart-notice").is_hidden()
    assert not other.locator("#other-devices-dialog").is_visible(), "Starting over is not a new account."

    # With an authenticator: its code is asked first, and "I lost my authenticator app too" turns it into the 7 days.
    guard = open_page()
    secret = sign_up(guard, "guard@example.com", authenticator=True)
    assert secret
    lost = open_page()
    start_over(lost, "guard@example.com")
    lost.locator("#access-message").filter(has_text="protected by an authenticator app").wait_for()
    assert lost.locator("#reset-totp-code").is_visible() and lost.locator("#reset-totp-lost").is_visible()
    # An empty code asks again; the email code stays valid.
    lost.locator('#reset-form button[type="submit"]').click()
    lost.locator("#access-message").filter(has_text="protected by an authenticator app").wait_for()
    lost.locator("#reset-totp-lost").check()
    lost.locator('#reset-form button[type="submit"]').click()
    expect_wait(lost)
    guard.locator("#sync").click()
    guard.locator("#restart-notice").filter(has_text=notice_text).wait_for()
    assert not errors, errors
    return {"waitScreen": True, "noticeAndCancel": True, "itWasMe": True, "startsOverOnItsDay": True, "authenticatorLost": True}


def main():
    root = Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix="jotdrop-start-over-test-") as directory:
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
                browser = playwright.chromium.launch(headless=True, channel=sys.argv[1] if len(sys.argv) > 1 else "msedge")
                try:
                    print(check_start_over(browser, f"http://127.0.0.1:{port}", codes, str(Path(directory) / "cloud.db")))
                finally:
                    browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)
            process.stdout.close()


if __name__ == "__main__":
    main()
