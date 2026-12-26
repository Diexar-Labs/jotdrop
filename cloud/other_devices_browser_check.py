"""Run: python cloud/other_devices_browser_check.py. Synthetic check of "JotDrop on your other devices" (Eric, 25 Dec 2026):
a new account hears once where else JotDrop runs, and Devices & recovery keeps the list, open while there is one device.
Neither the list nor the card about the Android app on the board names an app the account already has."""
import json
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

    # 4. The card about the Android app: on the plain board with notes, never next to a notice, and closed is closed.
    def write_note(page, title):
        page.locator('[data-view="notes"]').click()
        page.locator("#new-note").click()
        page.locator("#note-title").fill(title)
        page.locator('#editor-form button[type="submit"]').click()
        page.locator("#items").get_by_text(title).first.wait_for()

    def answer_devices(page, apps):
        """What /devices says, with these apps added as signed-out devices."""
        def handle(route):
            response = route.fetch()
            body = response.json()
            own = body["devices"][0]
            body["devices"] += [{**own, "id": f"00000000-0000-4000-8000-00000000000{index}", "app": app, "revoked": True} for index, app in enumerate(apps)]
            route.fulfill(response=response, body=json.dumps(body))
        page.route("**/api/v1/devices", handle)

    card = second.locator("#phone-card")
    second.locator('[data-view="notes"]').click()
    assert not card.is_visible(), "Not on an empty board."
    write_note(second, "Milk and bread")
    card.wait_for()
    assert "Free syncs 2 devices." in card.inner_text()
    shot(second, "web-card")
    with second.expect_popup() as store:
        card.get_by_role("button", name="Get it on Google Play").click()
    assert "com.diexar.keepcapture" in store.value.url or store.value.url == "about:blank"
    store.value.close()
    devices(second)
    assert not card.is_visible(), "Only on the board."
    second.locator('[data-view="notes"]').click()
    card.wait_for()
    second.locator("#search").fill("milk")
    card.wait_for(state="hidden")
    second.locator("#search").fill("")
    card.wait_for()
    for notice in ("restart-notice", "sync-hold", "plus-nudge", "resolve-now"):
        second.evaluate("id => { document.getElementById(id).hidden = false; }", notice)
        assert not card.is_visible(), f"{notice} comes first."
        second.evaluate("id => { document.getElementById(id).hidden = true; }", notice)
        assert card.is_visible()
    # The same account in browsers whose account also has the Android app, or every app. Signed out counts: that person knows it.
    for apps, rows in ((["android"], 3), (["android", "obsidian", "joplin", "clipper"], 0)):
        answer_devices(second, apps)
        second.reload(wait_until="networkidle")
        second.locator("#items").get_by_text("Milk and bread").first.wait_for()
        second.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
        second.wait_for_timeout(300)
        assert not card.is_visible(), "This account has the Android app."
        devices(second)
        assert second.locator("#other-devices [data-app]:not([hidden])").count() == rows
        assert second.locator("#other-devices").is_visible() == bool(rows)
        if rows:
            shot(second, "web-devices-known")
        second.unroute("**/api/v1/devices")
    # The cloud does not say: no card.
    second.route("**/api/v1/devices", lambda route: route.abort())
    second.reload(wait_until="networkidle")
    second.locator("#items").get_by_text("Milk and bread").first.wait_for()
    second.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
    second.wait_for_timeout(300)
    assert not card.is_visible()
    second.unroute("**/api/v1/devices")
    # An iPhone gets no card, also not after a look at Devices & recovery, which learns the apps on its own.
    cdp = second.context.new_cdp_session(second)
    own_agent = second.evaluate("navigator.userAgent")
    cdp.send("Emulation.setUserAgentOverride", {"userAgent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"})
    second.reload(wait_until="networkidle")
    second.locator("#items").get_by_text("Milk and bread").first.wait_for()
    assert "iPhone" in second.evaluate("navigator.userAgent")
    devices(second)
    second.locator("#device-list > *").first.wait_for()
    second.locator('[data-view="notes"]').click()
    second.locator("#items").get_by_text("Milk and bread").first.wait_for()
    second.wait_for_timeout(300)
    assert not card.is_visible(), "Not on an iPhone."
    cdp.send("Emulation.setUserAgentOverride", {"userAgent": own_agent})
    cdp.detach()
    second.reload(wait_until="networkidle")
    card.wait_for()
    card.get_by_role("button", name="Don't show again").click()
    assert not card.is_visible()
    second.reload(wait_until="networkidle")
    second.locator("#items").get_by_text("Milk and bread").first.wait_for()
    second.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
    second.wait_for_timeout(300)
    assert not card.is_visible(), "Closed is closed."

    # 5. A narrow phone in the dark: nothing sticks out. Locked under the window, it is gone, and so is the offer.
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
    return {"newAccount": True, "devicesBlock": True, "phoneCard": True, "loginIsNotNew": True, "narrow": True, "locked": True}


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
