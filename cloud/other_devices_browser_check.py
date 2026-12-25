"""Run: python cloud/other_devices_browser_check.py. Synthetic check of "JotDrop on your other devices" (Eric, 25 Dec 2026):
a new account hears once where else JotDrop runs, and Devices & recovery keeps the list, open while there is one device."""
import os
import queue
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

PASSWORD = "synthetic other devices passphrase"
LINKS = [
    "https://play.google.com/store/apps/details?id=com.diexar.keepcapture",
    "https://community.obsidian.md/plugins/jotdrop",
    "https://joplinapp.org/plugins/plugin/net.jotdrop.joplin/",
    "https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo",
]


def check_other_devices(browser, url, codes, shots):
    def code(kind):
        while True:
            entry = codes.get(timeout=30)
            if entry[0] == kind:
                return entry[1]

    errors = []

    def open_page(width=1280, height=900, scheme="light"):
        page = browser.new_context(viewport={"width": width, "height": height}, color_scheme=scheme).new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url, wait_until="networkidle")
        return page

    def shot(page, name):
        if shots:
            page.screenshot(path=str(Path(shots) / f"{name}.png"))

    def sign_up(page, email):
        page.get_by_role("button", name="Create an account").click()
        page.locator("#signup-email").fill(email)
        page.locator("#signup-password").fill(PASSWORD)
        page.locator("#signup-confirm").fill(PASSWORD)
        page.locator("#signup-remember").check()
        page.locator('#signup-form button[type="submit"]').click()
        page.locator("#code-input").fill(code("verify"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()

    def log_in(page, email):
        page.locator("#login-email").fill(email)
        page.locator("#login-password").fill(PASSWORD)
        page.locator("#login-remember").check()
        page.locator('#login-form button[type="submit"]').click()
        page.locator("#code-input").fill(code("login"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#workspace").wait_for()

    def devices(page):
        page.locator('[data-view="devices"]').click()
        page.locator("#device-list .device-row").first.wait_for()

    def fits(page, selector):
        return page.evaluate("s => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth; }", selector)

    # 1. A new account: after the recovery code and the authenticator offer, once, with the four other apps.
    first = open_page()
    dialog, block = first.locator("#other-devices-dialog"), first.locator("#other-devices")
    sign_up(first, "one@example.com")
    first.locator("#secure-dialog").wait_for()
    assert not dialog.is_visible(), "One window at a time."
    first.locator("#secure-later").click()
    dialog.wait_for()
    assert dialog.locator("a").evaluate_all("links => links.map((link) => link.href)") == LINKS
    assert dialog.locator("a").evaluate_all("links => links.every((link) => link.target === '_blank' && link.rel.includes('noopener'))")
    text = dialog.inner_text()
    for words in ("Free syncs 2 devices, JotDrop Plus syncs them all.", "Notes you make in Joplin stay there.", "Devices & recovery"):
        assert words in text, words
    shot(first, "web-new-account")
    first.locator("#other-devices-done").click()
    assert not dialog.is_visible()

    # 2. Devices & recovery: open with one device, and closed by the person it stays closed for this visit.
    devices(first)
    assert block.get_attribute("open") is not None and block.locator("a").count() == len(LINKS)
    assert block.bounding_box()["y"] < first.locator("#device-list").bounding_box()["y"], "The list comes above the devices."
    shot(first, "web-devices-open")
    block.locator("summary").click()
    first.locator('[data-view="notes"]').click()
    devices(first)
    assert block.get_attribute("open") is None, "Closed by the person: it stays closed."

    # 3. A second browser on the same account: no window, and the list is folded away but there.
    second = open_page()
    log_in(second, "one@example.com")
    second.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
    assert not second.locator("#other-devices-dialog").is_visible(), "Logging in is not a new account."
    devices(second)
    assert second.locator("#other-devices").get_attribute("open") is None and second.locator("#other-devices summary").is_visible()
    shot(second, "web-devices-folded")
    # A reload with one device left opens it again.
    second.on("dialog", lambda prompt: prompt.accept())
    second.get_by_role("button", name="Revoke access").click()
    second.locator("#device-list .device-row").filter(has_text="access revoked").wait_for()
    assert second.locator("#other-devices").get_attribute("open") is None, "It does not jump open while you are looking."
    second.reload(wait_until="networkidle")
    devices(second)
    assert second.locator("#other-devices").get_attribute("open") is not None

    # 4. A narrow phone in the dark: nothing sticks out. Locked under the window, it is gone, and so is the offer.
    phone = open_page(360, 740, "dark")
    sign_up(phone, "two@example.com")
    phone.locator("#secure-later").click()
    phone.locator("#other-devices-dialog").wait_for()
    assert fits(phone, "#other-devices-dialog")
    shot(phone, "web-phone-dark")
    phone.evaluate("document.getElementById('lock').click()")
    phone.locator("#access").wait_for()
    assert not phone.locator("#other-devices-dialog").is_visible()
    phone.locator("#unlock-password").fill(PASSWORD)
    phone.locator('#unlock-form button[type="submit"]').click()
    phone.locator("#workspace").wait_for()
    phone.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
    assert not phone.locator("#other-devices-dialog").is_visible()
    # Locked while the authenticator offer is open: closing that window must not open this one over the lock screen.
    third = open_page()
    sign_up(third, "three@example.com")
    third.locator("#secure-dialog").wait_for()
    third.evaluate("document.getElementById('lock').click()")
    third.locator("#access").wait_for()
    third.wait_for_timeout(300)
    assert not third.locator("#other-devices-dialog").is_visible()

    assert not errors, errors
    return {"newAccount": True, "devicesBlock": True, "loginIsNotNew": True, "narrow": True, "locked": True}


def main():
    root = Path(__file__).resolve().parent.parent
    shots = os.environ.get("JOTDROP_SHOTS_DIR")
    with tempfile.TemporaryDirectory(prefix="jotdrop-other-devices-test-") as directory:
        with socket.socket() as candidate:
            candidate.bind(("127.0.0.1", 0))
            port = candidate.getsockname()[1]
        environment = dict(os.environ, JOTDROP_CLOUD_DATA_DIR=directory, JOTDROP_CLOUD_PORT=str(port), JOTDROP_CLOUD_SERVER_KEY=secrets.token_urlsafe(32))
        process = subprocess.Popen(["node", "cloud/server.mjs"], cwd=root, env=environment, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        codes = queue.Queue()

        def read_mail():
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
                    print(check_other_devices(browser, f"http://127.0.0.1:{port}", codes, shots))
                finally:
                    browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)
            process.stdout.close()


if __name__ == "__main__":
    main()
