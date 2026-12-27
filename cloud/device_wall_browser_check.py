"""Run: python cloud/device_wall_browser_check.py [msedge|chrome|firefox|webkit]. One device on Free: the wall for the next browser, with buying Plus, taking the place, a family invitation, a payment that failed, an expired authenticator code and signing in with Google, against a stand-in Stripe and Google. JOTDROP_SHOTS_DIR keeps screenshots."""
import base64
import hashlib
import hmac
import json
import os
import queue
import re
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from contextlib import closing
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.dont_write_bytecode = True
from browser_check import use_markdown_editor  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
PASSWORD = "synthetic device wall passphrase"
DAY_MS = 24 * 60 * 60 * 1000
MONTH, YEAR = "Get JotDrop Plus, €3.99 per month", "Get JotDrop Plus, €29 per year (founder price)"
HERE, CANCEL = "Use JotDrop Cloud here instead", "Cancel"
WAITING = ["I have paid", "Open the payment page again", CANCEL]

# The real cloud server with one device on Free for every new account. Stripe is replaced: /pay confirms or ends a subscription
# with a signed webhook, /advance moves the server's clock, /refuse lets the payment page fail. Nothing here reaches Stripe.
SERVER = r"""
import http from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { createCloudServer } from './cloud/server.mjs';
import { randomToken } from './cloud/shared/crypto.mjs';
const sessions = [], subscriptions = new Map(), webhookSecret = 'whsec_synthetic';
let ahead = 0, refuse = false;
const clock = () => Date.now() + ahead;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const fetcher = async (url, init = {}) => {
  if (url === 'https://api.stripe.com/v1/checkout/sessions') {
    if (refuse) return json({}, 400);
    sessions.push(Object.fromEntries(new URLSearchParams(init.body)));
    return json({ url: `https://checkout.stripe.com/c/pay/cs_${sessions.length}` });
  }
  if (url === 'https://google.test/token') return json({ access_token: 'dora' });
  if (url === 'https://google.test/userinfo') return json({ sub: 'g-dora', email: 'dora@example.com', email_verified: true });
  const id = /^https:\/\/api\.stripe\.com\/v1\/subscriptions\/(sub_\w+)$/.exec(url)?.[1];
  if (id) return json(subscriptions.get(id) ?? {}, subscriptions.has(id) ? 200 : 404);
  throw new Error(`Unexpected request ${url}`);
};
// Google signs in Dora at once and sends the browser back.
const google = http.createServer((req, res) => {
  const asked = new URL(req.url, 'http://x').searchParams, back = new URL(asked.get('redirect_uri'));
  back.search = new URLSearchParams({ state: asked.get('state'), code: 'dora' }).toString();
  res.writeHead(302, { Location: back.toString() }); res.end();
}).listen(0, '127.0.0.1');
await new Promise((resolve) => google.once('listening', resolve));
const app = await createCloudServer({ dataDir: process.env.DATA_DIR, serverKey: randomToken(), clock, fetcher, signupsPerAddress: 1000, signupTrial: 0,
  oneDeviceFrom: Date.parse('2020-01-01T00:00:00Z'), syncPauseFrom: Date.parse('2020-01-01T00:00:00Z'),
  oauth: { google: { clientId: 'g', clientSecret: 'g', authorize: `http://127.0.0.1:${google.address().port}/authorize`, token: 'https://google.test/token', api: 'https://google.test/userinfo' } },
  mailer: async (mail) => console.log(`[mail] ${mail.kind} to ${mail.to}: ${mail.code ?? ''}`),
  stripe: { secretKey: 'sk_test_synthetic', webhookSecret, monthPrice: 'price_month', yearPrice: 'price_year', founderYearPrice: 'price_founder', familyMonthPrice: 'price_family_month', familyYearPrice: 'price_family_year' } });
const url = `http://127.0.0.1:${app.port}`;
const control = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x');
  if (pathname === '/advance') ahead += Number(searchParams.get('ms'));
  if (pathname === '/refuse') refuse = searchParams.get('on') === '1';
  if (pathname === '/pay') {
    const id = searchParams.get('id'), status = searchParams.get('status'), at = Math.floor(clock() / 1000);
    subscriptions.set(id, { id, status, ended_at: status === 'canceled' ? at : null, metadata: { vaultId: searchParams.get('vault') }, items: { data: [{ price: { id: searchParams.get('price') }, current_period_end: at + 30 * 86400 }] } });
    const payload = JSON.stringify({ id: `evt_${randomUUID()}`, type: 'customer.subscription.updated', created: at, data: { object: { id } } });
    const answer = await fetch(`${url}/api/v1/stripe/webhook`, { method: 'POST', body: payload, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${at},v1=${createHmac('sha256', webhookSecret).update(`${at}.${payload}`).digest('hex')}` } });
    if (!answer.ok) { res.writeHead(500); res.end(await answer.text()); return; }
  }
  res.end(JSON.stringify({ sessions, ahead }));
}).listen(0, '127.0.0.1');
await new Promise((resolve) => control.once('listening', resolve));
console.log(JSON.stringify({ url, control: `http://127.0.0.1:${control.address().port}` }));
"""


def check(browser, url, control, codes, database, shots):
    errors, ahead, recovery_codes = [], [0], {}

    def ask(path):
        return json.loads(urllib.request.urlopen(control + path).read())

    def advance(ms):
        ahead[0] += ms
        ask(f"/advance?ms={ms}")

    def sql(statement, *args):
        with closing(sqlite3.connect(database, timeout=10)) as db, db:
            return db.execute(statement, args).fetchall()

    def code(page, kind):
        """Listens to the browser while it waits: open_page() stands in for Stripe, and WebKit then holds every request until this script answers."""
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            try:
                entry = codes.get_nowait()
            except queue.Empty:
                page.wait_for_timeout(50)
                continue
            if entry[0] == kind:
                return entry[1]
        raise AssertionError(f"No {kind} mail within 30 seconds.")

    def totp(secret):
        """RFC 6238 as authenticator apps compute it, at the time of the server's clock."""
        key = base64.b32decode(secret + "=" * (-len(secret) % 8))
        digest = hmac.new(key, struct.pack(">Q", int((time.time() + ahead[0] / 1000) // 30)), hashlib.sha1).digest()
        offset = digest[-1] & 15
        return str((struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1000000).zfill(6)

    def shot(page, name):
        if shots:
            page.screenshot(path=str(Path(shots) / f"device-wall-{name}.png"))

    def open_page(path="/", phone=False, popups=True):
        context = browser.new_context(viewport={"width": 390, "height": 844} if phone else {"width": 1280, "height": 900})
        # The payment page itself is Stripe's: a stand-in with its two ways back.
        context.route("https://checkout.stripe.com/**", lambda route: route.fulfill(content_type="text/html", body=f'<h1>Payment page</h1><a id="pay" href="{url}/?plus=welcome">Pay</a> <a id="back" href="{url}/">Back</a>'))
        context.set_default_timeout(10000)
        if not popups:
            context.add_init_script("window.open = () => null")
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url + path, wait_until="networkidle")
        return page

    def sign_up(email, authenticator=False):
        page = open_page()
        page.get_by_role("button", name="Create an account").click()
        page.locator("#signup-email").fill(email)
        page.locator("#signup-password").fill(PASSWORD)
        page.locator("#signup-confirm").fill(PASSWORD)
        page.locator("#signup-forget").check()
        page.locator('#signup-form button[type="submit"]').click()
        page.locator("#code-input").fill(code(page, "verify"))
        page.locator('#code-form button[type="submit"]').click()
        page.locator("#recovery-saved").wait_for()
        recovery_codes[email] = page.locator("#recovery-code").input_value()
        page.locator("#recovery-saved").check()
        page.locator("#finish-recovery").click()
        secret = None
        if authenticator:
            page.locator("#secure-start").click()
            page.locator("#secure-qr svg").wait_for()
            secret = page.locator("#secure-secret").input_value()
            page.locator("#secure-code").fill(totp(secret))
            page.locator('#secure-form button[type="submit"]').click()
        else:
            page.locator("#secure-later").click()
        page.locator("#other-devices-dialog").wait_for()
        return page, secret

    def wrong(right):
        return str((int(right) + 500000) % 1000000).zfill(6)

    def enter_code(page, digits):
        page.locator("#code-input").fill(digits)
        page.locator('#code-form button[type="submit"]').click()

    def log_in(page, email, secret=None):
        page.locator("#login-email").fill(email)
        page.locator("#login-password").fill(PASSWORD)
        page.locator("#login-forget").check()
        page.locator('#login-form button[type="submit"]').click()
        page.locator("#code-form").wait_for()
        enter_code(page, totp(secret) if secret else code(page, "login"))

    def wall_of(page, heading):
        wall = page.locator("#device-limit")
        wall.locator("h2").filter(has_text=heading).wait_for()
        assert page.evaluate("document.activeElement.id") == "device-limit-title", "A screen reader starts at the heading."
        assert page.locator("[data-access]:visible").count() == 0 and page.locator("#provider-buttons").is_hidden(), "The wall is the whole screen."
        return wall

    def names(wall):
        return [name.strip() for name in wall.locator("button").all_inner_texts()]

    def vault_of(email):
        return sql("SELECT vaultId FROM accounts WHERE email=?", email)[0][0]

    def signed_in(email):
        return sql("SELECT COUNT(*) FROM devices WHERE revoked=0 AND vaultId=?", vault_of(email))[0][0]

    def buy(page, choice):
        """The payment page opens in a tab of its own; the page with the sign-in waits."""
        with page.expect_popup() as popup:
            page.locator("#device-limit").get_by_role("button", name=choice).click()
        popup.value.locator("h1", has_text="Payment page").wait_for()
        assert popup.value.evaluate("window.opener") is None, "The payment page gets no hold on the page with the sign-in."
        waiting = wall_of(page, "Finish paying in the other tab")
        assert names(waiting) == WAITING, names(waiting)
        return popup.value, waiting

    def leave(tab, link):
        """Pays or goes back on the payment page: that tab closes by itself."""
        with tab.expect_event("close"):
            tab.locator(link).click()

    def guesses(email):
        """Wrong codes the server counted: for the sign-in that is open, and towards the lock of the account."""
        account = sql("SELECT id FROM accounts WHERE email=?", email)[0][0]
        return sql("SELECT attempts FROM login_challenges WHERE accountId=?", account), sql("SELECT count FROM code_failures WHERE scope=?", f"login:{account}")

    full = "Your plan syncs 1 device"

    # 1. A new account on Free: every text says one device, and an invitation to add one leads to Plus.
    anna, _ = sign_up("anna@example.com")
    apps = anna.locator("#other-devices-dialog")
    assert "Free syncs 1 device. With JotDrop Plus your notes are on all your devices." in apps.inner_text(), apps.inner_text()
    shot(anna, "apps")
    apps.get_by_role("button", name="Get JotDrop Plus").click()
    assert apps.is_hidden() and anna.locator("#buy-month").is_visible()
    anna.locator("#plan-status").filter(has_text="Free plan: 1 device, 30 days of history").wait_for()
    assert anna.locator("#plan-end-devices").text_content() == "1 device"
    anna.locator("#new-note").click()
    anna.locator("#note-path").fill("notes/shopping.md")
    anna.locator("#note-content").fill("# Milk and bread")
    anna.locator('#editor-form button[type="submit"]').click()
    anna.locator("#items").filter(has_text="Milk and bread").wait_for()  # The status below was there before the note as well.
    anna.locator("#sync-status").filter(has_text="Cloud copy up to date").wait_for()
    anna.reload(wait_until="networkidle")  # The card about Android waits for the visit after the one that made the account.
    card = anna.locator("#phone-card")
    card.wait_for()
    assert "With JotDrop Plus your notes are on your phone too." in card.inner_text() and card.get_by_role("button", name="Get it on Google Play").count() == 0
    shot(anna, "phone-card")
    card.get_by_role("button", name="Get JotDrop Plus").click()

    # 2. The next browser, as small as a phone: the wall says where JotDrop is in use, sells Plus and offers the swap.
    phone = open_page(phone=True)
    log_in(phone, "anna@example.com")
    wall = wall_of(phone, full)
    assert names(wall) == [MONTH, YEAR, HERE, CANCEL], names(wall)
    assert "JotDrop Cloud is in use on Web browser" in wall.inner_text() and "your notes sync on every device" in wall.inner_text(), wall.inner_text()
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Nothing sticks out on a phone."
    assert all(box["height"] >= 40 for box in (choice.bounding_box() for choice in wall.locator("button").all())), "Large enough for a finger."
    shot(phone, "phone")
    wall.get_by_role("button", name=CANCEL).click()
    phone.locator("#login-form").wait_for()
    assert wall.is_hidden()

    # 3. To the payment page and back without paying: nothing changed, and Plus is still for sale, without logging in again.
    log_in(phone, "anna@example.com")
    wall_of(phone, full)
    tab, waiting = buy(phone, MONTH)
    shot(phone, "waiting")
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Nothing sticks out on a phone."
    leave(tab, "#back")
    wall = wall_of(phone, full)
    assert names(wall) == [MONTH, YEAR, HERE, CANCEL], names(wall)

    # 4. Paid, and Stripe confirms later: no second sale, and then the notes open by themselves, without logging in again.
    tab, waiting = buy(phone, YEAR)
    waiting.get_by_role("button", name="I have paid").click()
    phone.locator("#access-message").filter(has_text="Not confirmed yet.").wait_for()
    assert names(waiting) == WAITING, names(waiting)
    with phone.expect_popup() as popup:
        waiting.get_by_role("button", name="Open the payment page again").click()
    popup.value.locator("h1", has_text="Payment page").wait_for()
    assert popup.value.url == tab.url and len(ask("/")["sessions"]) == 2, "The same payment page, not a second one."
    popup.value.close()
    vault, sessions = vault_of("anna@example.com"), ask("/")["sessions"]
    assert [(each["line_items[0][price]"], each["client_reference_id"]) for each in sessions] == [("price_month", vault), ("price_founder", vault)], sessions
    leave(tab, "#pay")
    wall = wall_of(phone, "Thank you. Your payment is being confirmed.")
    assert names(wall) == ["Try again", HERE, CANCEL], names(wall)
    assert signed_in("anna@example.com") == 1, "Paying took no device place."
    shot(phone, "confirming")
    ask(f"/pay?id=sub_anna&status=active&price=price_founder&vault={vault}")
    phone.locator("#workspace").wait_for()
    phone.locator("#items").filter(has_text="Milk and bread").wait_for()
    assert phone.locator("#plan-status").text_content().startswith("JotDrop Plus"), phone.locator("#plan-status").text_content()
    assert phone.evaluate("sessionStorage.getItem('jotdrop-paid')") is None and wall.is_hidden()
    assert signed_in("anna@example.com") == 2
    assert phone.locator("#plus-nudge").is_hidden(), "Nothing to sell to somebody who just paid."

    # 5. An authenticator code that got old on the wall is not sent, because the server counts it as a wrong guess: a new code
    #    goes on with the choice made there, also after a typing error.
    ben, secret = sign_up("ben@example.com", authenticator=True)
    ben.locator("#other-devices-done").click()
    advance(60000)
    second, prompts, answer = open_page(), [], [False]

    def prompted(prompt):
        prompts.append(prompt.message)
        prompt.accept() if answer[0] else prompt.dismiss()
    second.on("dialog", prompted)
    log_in(second, "ben@example.com", secret)
    wall = wall_of(second, full)
    wall.get_by_role("button", name=HERE).click()
    assert prompts == ["Web browser will be signed out of JotDrop Cloud. Your notes stay in the cloud."], prompts
    assert wall.is_visible() and signed_in("ben@example.com") == 1, "Dismissed: nothing happened."
    advance(180000)
    second.evaluate("(ms) => { const now = Date.now.bind(Date); Date.now = () => now() + ms; }", 180000)
    answer[0] = True
    wall.get_by_role("button", name=HERE).click()
    second.locator("#access-message").filter(has_text="That code has expired. Enter the new code").wait_for()
    assert wall.is_hidden() and second.locator("#code-input").input_value() == ""
    assert guesses("ben@example.com") == ([(0,)], []), f"The old code counted as a wrong guess: {guesses('ben@example.com')}"
    enter_code(second, wrong(totp(secret)))
    second.locator("#access-message").filter(has_text="Invalid or expired code").wait_for()
    assert second.locator("#code-form").is_visible(), "One typing error does not end the sign-in."
    enter_code(second, totp(secret))
    second.locator("#workspace").wait_for()
    assert signed_in("ben@example.com") == 1 and len(prompts) == 2, "The choice from the wall was kept."
    second.locator("#plus-nudge").filter(has_text="JotDrop Plus has no device limit.").wait_for()
    ben.locator("#sync").click()
    ben.locator("#access-message").filter(has_text="You were signed out: this page was closed, or another device signed it out.").wait_for()

    # 6. Invited into a family: nothing for sale on the wall, and after the swap the invitation goes on.
    sql("INSERT INTO family_subscriptions VALUES ('sub_anna')")
    anna.locator("#sync").click()
    anna.locator("#open-family:not([hidden])").wait_for()
    anna.locator("#open-family").click()
    anna.locator("#family-dialog").get_by_role("button", name="Invite someone").click()
    anna.locator("#family-invite").wait_for()
    link = anna.locator("#family-link").input_value()
    anna.locator("#family-dialog").get_by_role("button", name="Done").click()
    carl, _ = sign_up("carl@example.com")
    invited = open_page(link[len(url):])
    invited.on("dialog", lambda prompt: prompt.accept())
    log_in(invited, "carl@example.com")
    wall = wall_of(invited, full)
    assert names(wall) == [HERE, CANCEL] and "You were invited to a family plan" in wall.inner_text(), wall.inner_text()
    wall.get_by_role("button", name=HERE).click()
    join = invited.locator("#family-join-dialog")
    join.wait_for()
    join.get_by_role("button", name="Join").click()
    invited.locator("#plan-status").filter(has_text="JotDrop Plus through your family").wait_for()

    # 7. With Google, in a browser that opens no second tab: the wall after the recovery code, back to the Google button, and the
    #    payment is remembered over the trip to Google.
    def with_google(page):
        page.get_by_role("button", name="Continue with Google").click()
        page.locator("#provider-step").wait_for()  # Hidden until the page is back from Google; the choice below is on the old page too.
        page.locator("#provider-forget").check()

    dora = open_page()
    dora.on("dialog", lambda prompt: prompt.accept())
    with_google(dora)
    dora.get_by_role("button", name="Create my JotDrop cloud").click()
    recovery = dora.locator("#recovery-code")
    recovery.wait_for()
    recovery = recovery.input_value()
    dora.locator("#recovery-saved").check()
    dora.locator("#finish-recovery").click()
    dora.locator("#other-devices-done").click()
    other = open_page(popups=False)

    def with_recovery_code():
        with_google(other)
        other.locator("#provider-recovery").fill(recovery)
        other.get_by_role("button", name="Use recovery code").click()
    with_recovery_code()
    wall_of(other, full).get_by_role("button", name=CANCEL).click()
    other.get_by_role("button", name="Continue with Google").wait_for()
    with_recovery_code()
    wall = wall_of(other, full)
    assert names(wall) == [MONTH, YEAR, HERE, CANCEL], names(wall)
    wall.get_by_role("button", name=MONTH).click()
    other.locator("#pay").click()
    other.locator("#access-message").filter(has_text="Thank you. JotDrop Plus turns on").wait_for()

    # This time the signed-in browser approves with the four words.
    def with_approval(page):
        with_google(page)
        page.get_by_role("button", name="Approve on a signed-in device").click()
        page.locator("#approval-words").wait_for()
        # The row with the same four words: an approved request can still be in the list for a moment.
        request = dora.locator("#approval-requests .device-row").filter(has_text=" ".join(page.locator("#approval-words").inner_text().split()))
        for _ in range(5):
            dora.get_by_role("button", name="Devices & recovery").click()
            if request.count():
                break
            dora.wait_for_timeout(500)
        request.get_by_role("button", name="Approve").click()
    with_approval(other)
    wall = wall_of(other, "Thank you. Your payment is being confirmed.")
    assert names(wall) == ["Try again", HERE, CANCEL], names(wall)
    ask(f"/pay?id=sub_dora&status=active&price=price_month&vault={vault_of('dora@example.com')}")
    wall.get_by_role("button", name="Try again").click()
    other.locator("#workspace").wait_for()
    assert signed_in("dora@example.com") == 2 and len(ask("/")["sessions"]) == 3

    # 8. "Forgot password" on a full account: the new password is only kept once this browser is in, so nothing is sold before that.
    eva, _ = sign_up("eva@example.com")
    forgot = open_page()
    forgot.on("dialog", lambda prompt: prompt.accept())
    forgot.get_by_role("button", name="Forgot password?").click()
    forgot.locator("#forgot-email").fill("eva@example.com")
    forgot.locator('#forgot-form button[type="submit"]').click()
    forgot.locator("#reset-code").fill(code(forgot, "reset"))
    forgot.locator('input[name="reset-route"][value="recover"]').check()
    forgot.locator("#reset-recovery-code").fill(recovery_codes["eva@example.com"])
    forgot.locator("#reset-password").fill(PASSWORD + " 2")
    forgot.locator("#reset-confirm").fill(PASSWORD + " 2")
    forgot.locator("#reset-forget").check()
    forgot.locator('#reset-form button[type="submit"]').click()
    wall = wall_of(forgot, full)
    assert names(wall) == [HERE, CANCEL] and "JotDrop Plus" not in wall.inner_text(), wall.inner_text()
    wall.get_by_role("button", name=HERE).click()
    forgot.locator("#workspace").wait_for()
    forgot.locator("#plus-nudge").filter(has_text="JotDrop Plus has no device limit.").wait_for()
    assert signed_in("eva@example.com") == 1

    # 9. Plus ended with two browsers: one of them syncs, chosen with one click instead of unticking the other.
    sql("DELETE FROM family_subscriptions")
    ask(f"/pay?id=sub_anna&status=canceled&price=price_founder&vault={vault}")
    now = int(time.time() * 1000) + ahead[0]
    first = sql("SELECT id FROM devices WHERE vaultId=? AND revoked=0 ORDER BY createdAt LIMIT 1", vault)[0][0]
    sql("INSERT OR REPLACE INTO sync_pauses(vaultId,createdAt,pauseAt,mailed) VALUES(?,?,?,1)", vault, now - 8 * DAY_MS, now - DAY_MS)
    sql("UPDATE devices SET keepSync=CASE WHEN id=? THEN 1 ELSE 0 END WHERE vaultId=?", first, vault)
    phone.locator("#sync").click()
    hold = phone.locator("#sync-hold")
    hold.filter(has_text="Your plan syncs 1 device, and that is another one.").wait_for()
    shot(phone, "on-hold")
    hold.get_by_role("button", name="Sync here instead").click()
    choice = phone.locator("#sync-choice")
    choice.filter(has_text="Your plan syncs 1 device. Choose which one.").wait_for()
    assert choice.locator('input[type="radio"]').count() == 2 and choice.locator('input[type="checkbox"]').count() == 0
    assert [box.is_checked() for box in choice.locator("input").all()].count(True) == 1, "This browser takes the place."
    shot(phone, "choice")
    choice.get_by_role("button", name="Save choice").click()
    phone.locator("#workspace-message").filter(has_text="Saved. The device you chose syncs from now on.").wait_for()
    assert sql("SELECT COUNT(*) FROM devices WHERE vaultId=? AND revoked=0 AND keepSync=1 AND id<>?", vault, first)[0][0] == 1

    # 10. A subscription whose payment failed: nothing is sold twice, and the wall says where to arrange it.
    finn, _ = sign_up("finn@example.com")
    ask(f"/pay?id=sub_finn&status=past_due&price=price_month&vault={vault_of('finn@example.com')}")
    late = open_page(phone=True)
    log_in(late, "finn@example.com")
    wall = wall_of(late, full)
    assert names(wall) == [HERE, CANCEL], names(wall)
    assert "We have not received the last payment for your JotDrop Plus subscription. Check it at link.com." in wall.inner_text() and "your notes sync on every device" not in wall.inner_text(), wall.inner_text()
    shot(late, "payment-failed")

    # 11. The sign-in itself ran out on the wall (15 minutes): after two new codes in vain the person starts again.
    gina, secret = sign_up("gina@example.com", authenticator=True)
    gina.locator("#other-devices-done").click()
    advance(60000)
    slow = open_page()
    slow.on("dialog", lambda prompt: prompt.accept())
    log_in(slow, "gina@example.com", secret)
    wall = wall_of(slow, full)
    advance(16 * 60000)
    wall.get_by_role("button", name=HERE).click()
    slow.locator("#access-message").filter(has_text="That code has expired. Enter the new code").wait_for()
    enter_code(slow, totp(secret))
    slow.locator("#access-message").filter(has_text="Invalid or expired code").wait_for()
    enter_code(slow, totp(secret))
    slow.locator("#access-message").filter(has_text="The sign-in has expired. Start again.").wait_for()
    assert slow.locator("#login-form").is_visible() and slow.locator("#code-form").is_hidden()

    # 12. Approved with Google, then paid in the second tab: one approval is enough.
    ask(f"/pay?id=sub_dora&status=canceled&price=price_month&vault={vault_of('dora@example.com')}")
    third = open_page()
    with_approval(third)
    wall_of(third, full)
    tab, waiting = buy(third, MONTH)
    ask(f"/pay?id=sub_dora2&status=active&price=price_month&vault={vault_of('dora@example.com')}")
    # Not every browser lets a tab close itself: then it says where to go on, and does not sign in as well. Its news can come while
    # "I have paid" is still at work: a second try would use the same approval twice.
    tab.add_init_script("window.close = () => {}")
    third.evaluate("""() => { const real = fetch; window.tries = 0; window.fetch = async (url, init) => {
      if (String(url).endsWith('/complete')) { window.tries++; await new Promise((resolve) => setTimeout(resolve, 3000)); }
      return real(url, init);
    }; }""")
    waiting.get_by_role("button", name="I have paid").click()
    tab.locator("#pay").click()
    tab.locator("#device-limit").filter(has_text="Your notes open in the tab where you started. You can close this one.").wait_for()
    assert tab.locator("#login-form").is_hidden() and tab.locator("#workspace").is_hidden() and tab.locator("#access-message").inner_text() == ""
    shot(tab, "paid-tab")
    third.locator("#workspace").wait_for()
    assert signed_in("dora@example.com") == 3, signed_in("dora@example.com")
    assert third.evaluate("window.tries") == 1, third.evaluate("window.tries")
    assert third.locator("#login-form").is_hidden() and third.locator("#access-message").inner_text() == ""

    # 13. The payment page cannot be opened: the empty tab goes away and the wall says why.
    hana, _ = sign_up("hana@example.com")
    shy = open_page()
    log_in(shy, "hana@example.com")
    wall = wall_of(shy, full)
    ask("/refuse?on=1")
    with shy.expect_popup() as popup:
        wall.get_by_role("button", name=MONTH).click()
    shy.locator("#access-message").filter(has_text="Could not start the payment.").wait_for()
    ask("/refuse?on=0")
    if not popup.value.is_closed():
        popup.value.wait_for_event("close")  # Playwright can hear of it a moment after the message.
    assert names(wall) == [MONTH, YEAR, HERE, CANCEL], names(wall)

    # 14. Cancel while the payment page is open, and pay after all: this page does not sign in behind the person's back, and the
    #     tab of the payment says how to go on.
    tab, waiting = buy(shy, MONTH)
    waiting.get_by_role("button", name=CANCEL).click()
    shy.locator("#login-form").wait_for()
    tab.locator("#pay").click()
    tab.locator("#access-message").filter(has_text="Thank you. JotDrop Plus turns on as soon as Stripe confirms your payment.").wait_for()
    assert tab.locator("#login-form").is_visible() and shy.locator("#login-form").is_visible() and wall.is_hidden()
    assert signed_in("hana@example.com") == 1

    # 15. The page with the sign-in was closed before the payment: the same, and logging in there works.
    shy.close()
    assert not tab.is_closed()
    ask(f"/pay?id=sub_hana&status=active&price=price_month&vault={vault_of('hana@example.com')}")
    log_in(tab, "hana@example.com")
    tab.locator("#workspace").wait_for()
    assert signed_in("hana@example.com") == 2

    # 16. With an authenticator app the old code is not sent after the payment: the new code opens the notes.
    iris, secret = sign_up("iris@example.com", authenticator=True)
    iris.locator("#other-devices-done").click()
    advance(60000)
    calm = open_page()
    log_in(calm, "iris@example.com", secret)
    wall_of(calm, full)
    tab, _ = buy(calm, MONTH)
    advance(180000)
    calm.evaluate("(ms) => { const now = Date.now.bind(Date); Date.now = () => now() + ms; }", 180000)
    ask(f"/pay?id=sub_iris&status=active&price=price_month&vault={vault_of('iris@example.com')}")
    leave(tab, "#pay")
    calm.locator("#access-message").filter(has_text="Enter the new code from your authenticator app").wait_for()
    assert guesses("iris@example.com") == ([(0,)], []), f"The old code counted as a wrong guess: {guesses('iris@example.com')}"
    enter_code(calm, totp(secret))
    calm.locator("#workspace").wait_for()
    assert signed_in("iris@example.com") == 2

    # 17. The sign-in ran out during the payment: the person hears that the payment arrived, and logs in.
    jane, _ = sign_up("jane@example.com")
    long = open_page()
    log_in(long, "jane@example.com")
    wall_of(long, full)
    tab, _ = buy(long, MONTH)
    advance(16 * 60000)
    leave(tab, "#pay")
    long.locator("#access-message").filter(has_text="Thank you. JotDrop Plus turns on as soon as Stripe confirms your payment. Log in").wait_for()
    assert long.locator("#login-form").is_visible()
    for page in (anna, phone, second, invited, dora, other, eva, forgot, finn, late, gina, slow, third, hana, iris, calm, jane, long):
        assert "1 devices" not in page.locator("body").inner_text(), "One device, not 1 devices."
    assert not errors, errors
    return "PASS: the wall sells Plus without a device place in a tab of its own, waits for Stripe and then opens the notes, swaps, keeps the choice over an expired code, sells nothing to an invited member, with a new password or next to a subscription that waits for its payment, lets no old code count as a guess, starts again when the sign-in ran out, does the same with Google, and one device is chosen with one click"


def main():
    with tempfile.TemporaryDirectory(prefix="jotdrop-device-wall-") as directory:
        process = subprocess.Popen(["node", "--input-type=module", "-e", SERVER], cwd=ROOT, env=dict(os.environ, DATA_DIR=directory), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        codes = queue.Queue()

        def read_mail():
            for line in process.stdout:
                match = re.match(r"\[mail\] (\w+) to \S+: (\d{6})", line)
                if match:
                    codes.put((match.group(1), match.group(2)))
                elif not line.startswith("[mail]"):
                    print(line, end="", file=sys.stderr)

        try:
            started = json.loads(process.stdout.readline())
            threading.Thread(target=read_mail, daemon=True).start()
            with sync_playwright() as playwright:
                choice = sys.argv[1] if len(sys.argv) > 1 else "msedge"
                browser = getattr(playwright, choice).launch(headless=True) if choice in ("firefox", "webkit") else playwright.chromium.launch(headless=True, channel=choice)
                use_markdown_editor(browser)
                browser_shots = os.environ.get("JOTDROP_SHOTS_DIR")
                try:
                    print(check(browser, started["url"], started["control"], codes, Path(directory) / "cloud.db", browser_shots))
                finally:
                    browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)
            process.stdout.close()


if __name__ == "__main__":
    main()
