import { App, ButtonComponent, Modal, Notice, Setting } from "obsidian";
import type { CloudController } from "./cloud";
import { ConfirmModal } from "./confirmModal";
import { accountInfo, approveDevice, changePassword, deleteAccount, disableTotp, enableTotp, listApprovals, newRecoveryCode, rejectDevice, setupTotp } from "../cloud/shared/account.mjs";
import { type Envelope, decryptEnvelope, encryptEnvelope } from "../cloud/shared/crypto.mjs";
import { addressHash, mailAddress, mailKeyPair, senderHash } from "../cloud/shared/mail.mjs";
import { deviceCount } from "./planWall";
import { APP_NAMES, type HoldDevice, type SyncPlan, choosing, readSyncPlan, startingChoice, waitUntil } from "./syncHold";

type Device = HoldDevice;
type Approval = { id: string; publicKey: string; words: string[] };
type Plan = { name: string; plusUntil?: string; trialEnds?: string | null; deviceLimit: number; freeDevices?: number; historyDays: number; subscribed?: boolean; supporter?: boolean; sync?: unknown };
type Status = { usedBytes: number; quotaBytes: number; plan: Plan; restart?: unknown };

// Every new account starts with 14 days of Plus; the plan line counts down like the website.
const trialDays = (p: Plan) => p.trialEnds ? Math.max(1, Math.ceil((Date.parse(p.trialEnds) - Date.now()) / 86400000)) : 0;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString();
const shortTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** Sync on hold (deel 8): what the plan means for this device, in words and a sign, never colour alone. */
function syncLine(sync: SyncPlan | null): string {
  if (sync?.state === "limited") return sync.thisDevice === "paused" ? " Sync is on hold on this device." : " ✓ This device syncs.";
  if (sync?.state === "ending") return sync.thisDevice === "paused" ? ` Sync goes on hold on this device${sync.pauseAt ? ` on ${shortDate(sync.pauseAt)}` : ""}.` : " ✓ This device keeps syncing.";
  return "";
}

// A wrong password or code is also a 401; only "Device access denied" means this device lost access (as on the website).
const errorText = (error: unknown) => (error as { status?: number }).status === 401 && (!(error instanceof Error) || !error.message || error.message === "Device access denied")
  ? "This device no longer has access. Log out and log in again."
  : error instanceof Error ? error.message : "Something went wrong. Try again.";

/**
 * Plan, devices, approvals and security for a signed-in device, like "Devices & recovery" on the website.
 * Returns a function that stops the approval check when the settings close.
 */
export function renderCloudAccount(app: App, el: HTMLElement, cloud: CloudController): () => void {
  const client = cloud.connection;
  if (!client) return () => {};
  const plan = el.createDiv();
  const mail = el.createDiv();
  const approvals = el.createDiv();
  const devices = el.createDiv();
  const security = el.createDiv();
  let stopped = false;
  // One /status for the plan line and the device choice when the settings open.
  const opening = client.status() as Promise<Status>;

  const showPlan = async () => {
    try {
      const status = await opening;
      if (stopped) return;
      plan.empty();
      const p = status.plan;
      cloud.learnPlan(p.sync);
      // A start-over that waits is also heard here, for a device whose sync is off.
      cloud.learnRestart(status.restart);
      const days = trialDays(p);
      const name = days && p.trialEnds ? `JotDrop Plus trial: ${days === 1 ? "1 day" : `${days} days`} left, until ${new Date(p.trialEnds).toLocaleDateString()}. After that you are on Free and nothing is deleted`
        : p.name === "plus" && p.plusUntil ? `JotDrop Plus until ${new Date(p.plusUntil).toLocaleDateString()}` : `Free plan: ${deviceCount(p.freeDevices ?? p.deviceLimit)}, ${p.historyDays} days of history`;
      const origin = client.credentials.url;
      new Setting(plan).setName("Plan").setDesc(`${name}.${syncLine(readSyncPlan(p.sync))}${p.supporter ? " ★ Plus supporter." : ""} ${(status.usedBytes / 1048576).toFixed(1)} of ${(status.quotaBytes / 1048576).toFixed(0)} MiB encrypted storage used.`)
        .addButton((button) => button.setButtonText(p.name === "plus" && !days ? "Open the website" : "JotDrop Plus on the website").onClick(() => window.open(origin, "_blank")));
      // Like the website: findable, but out of the way.
      if (p.subscribed) {
        const details = plan.createEl("details", { cls: "jotdrop-cloud-subscription" });
        details.createEl("summary", { text: "Subscription" });
        details.createEl("p", { text: "Manage or cancel your subscription at link.com." });
      }
    } catch (error) { plan.empty(); plan.createEl("p", { text: errorText(error) }); }
  };

  type MailState = { domain: string | null; enabled: boolean; publicKey: string | null; address: string | null; mode: string | null; pending: number };
  const showMail = async () => {
    let m: MailState | undefined;
    try { m = (await client.status() as { mail?: MailState }).mail; }
    catch { mail.empty(); return; }
    if (stopped) return;
    mail.empty();
    if (!m || (!m.domain && !m.enabled)) return;
    const state = m;
    const { vaultKey } = client.credentials;
    new Setting(mail).setName("Mail to JotDrop").setHeading();
    /** Turn on, rotate or update: the server gets the public key, the address itself only hashed and sealed. */
    const register = async (options: { rotate?: boolean; senders?: string[]; plain?: { address?: string; senders?: string[] } } = {}) => {
      const pair = await mailKeyPair(vaultKey);
      const address: string = !options.rotate && options.plain?.address ? options.plain.address : mailAddress(state.domain);
      const senders = options.senders ?? options.plain?.senders ?? [];
      const envelope = JSON.stringify(await encryptEnvelope(vaultKey, { address, senders }, "jotdrop:mail-address:v1"));
      await client.call("/mail", "POST", { action: "enable", publicKey: pair.publicKey, addressHash: await addressHash(address), addressEnvelope: envelope, mode: state.enabled && state.mode === "senders" ? "senders" : "open" });
    };
    if (!state.enabled) {
      new Setting(mail).setName("Turn on Mail to JotDrop").setDesc("Email anything to your own secret address and it becomes a note in this vault, attachments included. The server seals every mail the moment it arrives, with a key only your devices hold. Part of JotDrop Plus.")
        .addButton((button) => button.setButtonText("Turn on").setCta().onClick(async () => {
          try { await register(); new Notice("Mail to JotDrop is on. Mail to your secret address becomes a note."); await showMail(); }
          catch (error) { new Notice((error as { code?: string }).code === "plus-required" ? "Mail to JotDrop is part of JotDrop Plus." : errorText(error)); }
        }));
      return;
    }
    let plain: { address?: string; senders?: string[] } = {};
    try { plain = await decryptEnvelope<typeof plain>(vaultKey, JSON.parse(state.address || "") as Envelope, "jotdrop:mail-address:v1"); }
    catch { /* Registered elsewhere with another key: the controls below still work. */ }
    new Setting(mail).setName("Your secret address").setDesc(plain.address ?? "The address could not be read on this device.")
      .addButton((button) => button.setButtonText("Copy").onClick(async () => {
        if (!plain.address) return;
        await navigator.clipboard.writeText(plain.address);
        new Notice("Address copied.");
      }))
      .addButton((button) => button.setButtonText("New address").onClick(() => {
        new ConfirmModal(app, { title: "Make a new secret address?", message: "The old address stops working at once. Use this when the address ended up with the wrong people.", confirmLabel: "New address" }, async () => {
          try { await register({ rotate: true, plain }); new Notice("This is your new address. The old one is gone."); await showMail(); }
          catch (error) { new Notice(errorText(error)); }
        }).open();
      }));
    if (state.pending) mail.createEl("p", { text: `${state.pending === 1 ? "1 mail is" : `${state.pending} mails are`} waiting to become notes. The next sync picks ${state.pending === 1 ? "it" : "them"} up.` });
    new Setting(mail).setName("Only accept mail from senders I list").setDesc("A sender address can be faked, so this is a filter against noise, not proof of who really wrote a mail.")
      .addToggle((toggle) => toggle.setValue(state.mode === "senders").onChange(async (value) => {
        try { await client.call("/mail", "POST", { action: "mode", mode: value ? "senders" : "open" }); }
        catch (error) { new Notice(errorText(error)); }
        await showMail();
      }));
    if (state.mode === "senders") {
      let list = (plain.senders ?? []).join("\n");
      new Setting(mail).setName("Allowed senders, one address per line")
        .addTextArea((input) => { input.setValue(list); input.onChange((value) => { list = value; }); })
        .addButton((button) => button.setButtonText("Save").onClick(async () => {
          const senders = [...new Set(list.split("\n").map((line) => line.trim().toLowerCase()).filter(Boolean))];
          if (senders.some((sender) => !sender.includes("@") || sender.length > 320) || senders.length > 200) { new Notice("Use one full email address per line, at most 200."); return; }
          try {
            await client.call("/mail/senders", "POST", { senders: await Promise.all(senders.map((sender) => senderHash(sender))) });
            await register({ senders, plain });
            new Notice(senders.length ? `Sender list saved: ${senders.length} address${senders.length === 1 ? "" : "es"}.` : "The sender list is empty: no mail is accepted while the filter is on.");
            await showMail();
          } catch (error) { new Notice(errorText(error)); }
        }));
    }
    new Setting(mail).setName("Turn off Mail to JotDrop").setDesc("The address stops working. Mail that already arrived stays and still becomes notes.")
      .addButton((button) => button.setButtonText("Turn off").setWarning().onClick(() => {
        new ConfirmModal(app, { title: "Turn off Mail to JotDrop?", message: "The secret address stops working at once.", confirmLabel: "Turn off", destructive: true }, async () => {
          try { await client.call("/mail", "DELETE", {}); await showMail(); }
          catch (error) { new Notice(errorText(error)); }
        }).open();
      }));
  };

  const showApprovals = async () => {
    let list: Approval[] = [];
    try { list = await listApprovals(client); }
    catch (error) { if ((error as { status?: number }).status !== 404) { approvals.empty(); approvals.createEl("p", { text: errorText(error) }); return; } }
    if (stopped) return;
    approvals.empty();
    for (const approval of list) {
      const words = approval.words.join(" ");
      new Setting(approvals).setName("A new device asks for access").setDesc(`Approve only if the new device shows exactly these words: ${words}`)
        .addButton((button) => button.setButtonText("Reject").setWarning().onClick(async () => {
          try { await rejectDevice(client, approval.id); } catch (error) { new Notice(errorText(error)); }
          await showApprovals();
        }))
        .addButton((button) => button.setButtonText("Approve").setCta().onClick(() => {
          new ConfirmModal(app, { title: "Same four words?", message: `Does the new device show exactly these words?\n\n${words}`, confirmLabel: "Yes, approve" }, async () => {
            try { await approveDevice(client, approval); new Notice("Approved. The new device can now open your notes."); }
            catch (error) { new Notice(errorText(error)); }
            await showApprovals();
          }).open();
        }));
    }
  };

  const showDevices = async (reading?: Promise<Status>) => {
    try {
      const [result, status] = await Promise.all([client.devices() as Promise<{ devices: Device[] }>, reading ?? client.status() as Promise<Status>]);
      if (stopped) return;
      devices.empty();
      // While the plan syncs fewer devices than there are, each row says whether it syncs.
      const sync = readSyncPlan(status.plan?.sync), limiting = choosing(sync) ? sync : null;
      const own = client.credentials.deviceId;
      const wanted = cloud.devicesWanted;
      cloud.devicesWanted = undefined;
      const heading = new Setting(devices).setName("Devices").setHeading();
      for (const device of result.devices) {
        const current = device.id === own;
        const state = device.revoked || !limiting ? "" : device.syncing ? "✓ Syncing" : limiting.state === "ending" && limiting.pauseAt ? `On hold from ${shortDate(limiting.pauseAt)}` : "On hold";
        const about = [device.app ? APP_NAMES[device.app] : "", device.lastSeenAt ? `last used ${shortDate(device.lastSeenAt)}` : "", state].filter(Boolean).join(" · ");
        const row = new Setting(devices).setName(`${device.name}${current ? " (this device)" : ""}`)
          .setDesc(device.revoked ? "Access revoked" : about.charAt(0).toUpperCase() + about.slice(1));
        if (!device.revoked && !current) row.addButton((button) => button.setButtonText("Revoke access").setWarning().onClick(() => {
          new ConfirmModal(app, { title: `Revoke access for ${device.name}?`, message: "That device can no longer reach your cloud. Notes already on it stay there.", confirmLabel: "Revoke access", destructive: true }, async () => {
            try {
              await client.revokeDevice(device.id);
              cloud.resetHoldDevices();
            } catch (error) { new Notice(errorText(error)); }
            // A place that comes free goes to this device when it is on hold (sync pause rule 7): ask again at once.
            if (cloud.onHold) await cloud.syncNow().catch(() => {});
            await showDevices();
          }).open();
        }));
      }
      const choice = limiting ? showChoice(limiting, result.devices.filter((device) => !device.revoked), own, !!wanted?.here) : null;
      new Setting(devices).setName("Add a device without an account").setDesc("Makes a one-time pairing code, like the website and the Android app.")
        .addButton((button) => button.setButtonText("Make pairing code").onClick(() => new PairingModal(app, cloud).open()));
      // From the board ("Sync here instead", "Devices", "Choose devices"): the choice in sight.
      if (wanted) (choice ?? heading.settingEl).scrollIntoView({ block: "start" });
    } catch (error) { devices.empty(); devices.createEl("p", { text: errorText(error) }); }
  };

  /** Which devices sync, chosen here: exactly as many as the plan syncs. "Sync here instead" ticks this device first; on a plan of one device choosing another one is a swap. */
  const showChoice = (sync: SyncPlan, active: Device[], own: string, here: boolean): HTMLElement => {
    const box = devices.createDiv({ cls: "jotdrop-sync-choice" });
    const limit = sync.limit as number;
    const single = limit === 1;
    const picked = startingChoice(active, here ? own : null, limit);
    const wait = waitUntil(sync, Date.now());
    new Setting(box).setName(single ? "Device that syncs" : "Devices that sync").setHeading();
    const about = sync.state === "ending" && sync.pauseAt ? `From ${shortDate(sync.pauseAt)} the others go on hold.` : "The others are on hold. After a change you can change again a day later.";
    box.createEl("p", { text: `Your plan syncs ${deviceCount(limit)}. Choose which ${single ? "one" : "ones"}. ${about} Notes stay on every device.${wait ? ` You can change your devices again from ${shortTime(wait)}.` : ""}` });
    let save: ButtonComponent | undefined;
    const count = createEl("p", { cls: "jotdrop-sync-choice-count" });
    const update = () => {
      save?.setDisabled(!!wait || picked.size !== limit);
      const over = picked.size - limit;
      count.setText(over === 0 ? "" : over > 0 ? `${picked.size} chosen: untick ${over === 1 ? "the device" : `${over} devices`} that ${over === 1 ? "makes" : "make"} room.` : `${picked.size} of ${limit} chosen.`);
    };
    for (const device of active) {
      const name = `${device.name}${device.id === own ? " (this device)" : ""}`;
      const row = new Setting(box).setName(name)
        .setDesc([device.app ? APP_NAMES[device.app] : "", device.lastSeenAt ? `last used ${shortDate(device.lastSeenAt)}` : ""].filter(Boolean).join(", "));
      if (single) {
        row.setClass("mod-toggle"); // Obsidian's own class for a switch: on a phone it stays next to the name
        const radio = row.controlEl.createEl("input", { type: "radio", attr: { name: "jotdrop-sync-device", "aria-label": name } });
        radio.checked = picked.has(device.id);
        radio.disabled = !!wait;
        const choose = () => { picked.clear(); picked.add(device.id); update(); };
        radio.addEventListener("change", choose);
        // The whole row chooses, as a label does.
        row.settingEl.addEventListener("click", (event) => { if (event.target !== radio && !radio.disabled && !radio.checked) { radio.checked = true; choose(); } });
      } else row.addToggle((toggle) => toggle.setValue(picked.has(device.id)).setDisabled(!!wait).onChange((on) => {
          if (on) picked.add(device.id); else picked.delete(device.id);
          update();
        }));
    }
    box.appendChild(count);
    new Setting(box).addButton((button) => {
      save = button.setButtonText("Save choice").setCta().onClick(async () => {
        button.setDisabled(true);
        try {
          await client.setSyncDevices([...picked]);
          cloud.resetHoldDevices();
          new Notice(single ? "Saved. The device you chose syncs from now on." : "Saved. The devices you chose sync from now on.");
        } catch (error) { new Notice(errorText(error)); }
        // This device may sync again now, or be on hold: one sync says so.
        await cloud.syncNow().catch(() => {});
        await showDevices();
      });
    });
    update();
    return box;
  };

  const showSecurity = async () => {
    let account: { email: string; password: boolean; totp: boolean } | undefined;
    try { account = await accountInfo(client); } catch (error) { if ((error as { status?: number }).status !== 404) return; }
    if (stopped) return;
    security.empty();
    new Setting(security).setName("Password and recovery").setHeading();
    const hasPassword = !!account?.password;
    // An account made with Google or GitHub gets a password through "Forgot password", like on the website.
    if (account && !hasPassword) {
      security.createEl("p", { text: "You sign in with Google or GitHub, so this account has no password. A password is needed to make a new recovery code. To add one: log out, choose \"Forgot password?\" and follow the steps." });
    } else {
      if (account) new Setting(security).setName("Password").setDesc("Changing it does not encrypt your notes again.")
        .addButton((button) => button.setButtonText("Change password").onClick(() => new PasswordModal(app, cloud).open()));
      if (account) {
        const totp = account.totp;
        new Setting(security).setName("Authenticator app")
          .setDesc(totp ? "On: a new device asks for a code from your app." : "Off: a new device asks for a code by email.")
          .addButton((button) => button.setButtonText(totp ? "Turn off" : "Set up an authenticator app").onClick(() => {
            if (totp) new TurnOffAuthenticatorModal(app, cloud, () => void showSecurity()).open();
            else new AuthenticatorModal(app, cloud, { onChange: () => void showSecurity() }).open();
          }));
      }
      new Setting(security).setName("Recovery code").setDesc("Make a new code if the old one is lost. The old code stops working.")
        .addButton((button) => button.setButtonText("Make a new recovery code").onClick(() => new NewRecoveryModal(app, cloud, !!account).open()));
    }
    new Setting(security).setName("Delete account").setDesc("Deletes your JotDrop Cloud and account. The notes in this vault stay.")
      .addButton((button) => button.setButtonText("Delete account").setWarning().onClick(() => new DeleteAccountModal(app, cloud, hasPassword).open()));
  };

  void showPlan();
  void showMail();
  void showApprovals();
  void showDevices(opening).then(showSecurity);
  // A request from a new device waits here while the settings are open.
  const timer = window.setInterval(() => { if (!stopped) void showApprovals(); }, 5000);
  return () => { stopped = true; window.clearInterval(timer); };
}

/** Shown once: the recovery code is the way back in when no signed-in device is left (accounts made with Google have no password). `then` runs after "Done". */
export class RecoveryCodeModal extends Modal {
  constructor(app: App, private code: string, private then?: () => void) { super(app); }
  onOpen(): void {
    this.titleEl.setText("Save your recovery code");
    this.contentEl.createEl("p", { text: "If you lose access to all your signed-in devices, this code may be the only way back into your notes. Store it in a password manager. Nobody, including JotDrop, can recover your notes without it." });
    const box = this.contentEl.createEl("textarea", { cls: "jotdrop-recovery-code", attr: { readonly: "", rows: "4", "aria-label": "Recovery code" } });
    box.value = this.code;
    // Through the component: Obsidian ignores clicks on a button it still thinks is disabled.
    let finish!: ButtonComponent;
    new Setting(this.contentEl).addButton((button) => button.setButtonText("Copy").onClick(async () => { await navigator.clipboard.writeText(this.code); new Notice("Recovery code copied."); }));
    new Setting(this.contentEl).setName("I saved my recovery code").addToggle((toggle) => toggle.onChange((value) => { finish.setDisabled(!value); }));
    new Setting(this.contentEl).addButton((button) => { finish = button; button.setButtonText("Done").setCta().setDisabled(true).onClick(() => { this.close(); this.then?.(); }); });
  }
  onClose(): void { this.contentEl.empty(); }
}

abstract class FormModal extends Modal {
  protected message!: HTMLElement;
  constructor(app: App, protected cloud: CloudController) { super(app); }
  protected password(name: string, autocomplete: AutoFill, set: (value: string) => void): void {
    new Setting(this.contentEl).setName(name).addText((input) => { input.inputEl.type = "password"; input.inputEl.autocomplete = autocomplete; input.onChange(set); });
  }
  protected submit(label: string, action: () => Promise<void>): void {
    this.message = this.contentEl.createEl("p", { attr: { role: "status" } });
    new Setting(this.contentEl).addButton((button) => button.setButtonText(label).setCta().onClick(async () => {
      button.setDisabled(true);
      this.message.setText("Working securely on this device...");
      try { await action(); }
      catch (error) { this.message.setText(errorText(error)); }
      finally { button.setDisabled(false); }
    }));
  }
  onClose(): void { this.contentEl.empty(); }
}

class PasswordModal extends FormModal {
  onOpen(): void {
    this.titleEl.setText("Change password");
    let current = "", next = "", repeat = "", signOut = false;
    this.password("Current password", "current-password", (value) => { current = value; });
    this.password("New password", "new-password", (value) => { next = value; });
    this.password("Repeat new password", "new-password", (value) => { repeat = value; });
    new Setting(this.contentEl).setName("Sign out my other devices").setDesc("They log in again with the new password.").addToggle((toggle) => toggle.onChange((value) => { signOut = value; }));
    this.submit("Change password", async () => {
      if (next !== repeat) throw new Error("The new passwords do not match.");
      const client = this.cloud.connection;
      if (!client) throw new Error("Log in first.");
      await changePassword(client, { currentPassword: current, newPassword: next, signOutOtherDevices: signOut });
      this.close();
      new Notice("Password changed. Your notes did not need to be encrypted again.");
    });
  }
}

class NewRecoveryModal extends FormModal {
  constructor(app: App, cloud: CloudController, private hasAccount: boolean) { super(app, cloud); }
  onOpen(): void {
    this.titleEl.setText("Make a new recovery code");
    this.contentEl.createEl("p", { text: "The old recovery code stops working as soon as the new one is made." });
    let current = "";
    if (this.hasAccount) this.password("Password", "current-password", (value) => { current = value; });
    this.submit("Make a new recovery code", async () => {
      const client = this.cloud.connection;
      if (!client) throw new Error("Log in first.");
      const code = await newRecoveryCode(client, this.hasAccount ? { password: current } : {});
      this.close();
      new RecoveryCodeModal(this.app, code).open();
    });
  }
}

class DeleteAccountModal extends FormModal {
  constructor(app: App, cloud: CloudController, private hasPassword: boolean) { super(app, cloud); }
  onOpen(): void {
    this.titleEl.setText("Delete account");
    this.contentEl.createEl("p", { text: "This deletes your JotDrop Cloud: every note and version stored there, your account and the devices signed in to it. A running JotDrop Plus subscription is cancelled. The notes in this vault stay. This cannot be undone." });
    let current = "", typed = "";
    if (this.hasPassword) this.password("Password", "current-password", (value) => { current = value; });
    new Setting(this.contentEl).setName("Type DELETE to confirm").addText((input) => input.onChange((value) => { typed = value.trim(); }));
    this.message = this.contentEl.createEl("p", { attr: { role: "status" } });
    new Setting(this.contentEl).addButton((button) => button.setButtonText("Delete my account and cloud").setWarning().onClick(async () => {
      if (typed !== "DELETE") { this.message.setText("Type DELETE to confirm."); return; }
      const client = this.cloud.connection;
      if (!client) { this.message.setText("Log in first."); return; }
      button.setDisabled(true);
      this.message.setText("Deleting...");
      try {
        await deleteAccount(client, this.hasPassword ? { password: current } : {});
        await this.cloud.forgetDeletedCloud();
        this.close();
        new Notice("Your account and cloud were deleted. Your notes stay in this vault.");
      } catch (error) { this.message.setText(errorText(error)); }
      finally { button.setDisabled(false); }
    }));
  }
}

class PairingModal extends FormModal {
  onOpen(): void {
    this.titleEl.setText("Make a pairing code");
    this.contentEl.createEl("p", { text: "Keep the code private. It works once and expires soon." });
    let name = "";
    new Setting(this.contentEl).setName("Name of the new device").addText((input) => input.setPlaceholder("For example: Work laptop").onChange((value) => { name = value.trim(); }));
    this.submit("Make pairing code", async () => {
      const client = this.cloud.connection;
      if (!client) throw new Error("Log in first.");
      const { pairingCode, expiresAt } = await client.makePairing(name || "New device");
      this.contentEl.empty();
      this.contentEl.createEl("p", { text: `Use this code once on the new device before ${new Date(expiresAt).toLocaleTimeString()}.` });
      const box = this.contentEl.createEl("textarea", { cls: "jotdrop-recovery-code", attr: { readonly: "", rows: "4", "aria-label": "Pairing code" } });
      box.value = pairingCode;
      new Setting(this.contentEl).addButton((button) => button.setButtonText("Copy").onClick(async () => { await navigator.clipboard.writeText(pairingCode); new Notice("Pairing code copied."); }))
        .addButton((button) => button.setButtonText("Close").setCta().onClick(() => this.close()));
    });
  }
}

/** Draws the server's QR rows ("1" = dark), dark on white with a quiet zone in every theme, so any authenticator app can scan it. */
function drawQr(parent: HTMLElement, rows: string[]): void {
  const size = rows.length + 8;
  const svg = parent.createSvg("svg", { cls: "jotdrop-qr", attr: { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code for your authenticator app", "shape-rendering": "crispEdges" } });
  svg.createSvg("rect", { attr: { width: size, height: size, fill: "#fff" } });
  svg.createSvg("path", { attr: { fill: "#000", d: rows.flatMap((row, y) => [...row].map((dark, x) => (dark === "1" ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("") } });
}

/**
 * Sets up an authenticator app. With `password` it is the recommended step right after signing up
 * (the password was just typed); without it, from the settings, where the password is asked again.
 */
export class AuthenticatorModal extends FormModal {
  constructor(app: App, cloud: CloudController, private options: { password?: string; onChange?: () => void; then?: () => void } = {}) { super(app, cloud); }
  onOpen(): void {
    if (this.options.password === undefined) { void this.setup(); return; }
    this.titleEl.setText("Secure your account with an authenticator app (recommended)");
    this.intro();
    this.contentEl.createEl("p", { cls: "setting-item-description", text: "You can also do this later in the JotDrop Cloud settings." });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("Later").onClick(() => this.close()))
      .addButton((button) => button.setButtonText("Set up now").setCta().onClick(() => void this.setup()));
  }
  private intro(): void {
    this.contentEl.createEl("p", { text: "An authenticator app, like Google Authenticator, Microsoft Authenticator or 2FAS, shows a new 6-digit code every 30 seconds. With one set up, a new device asks for that code instead of a code by email, so your account stays safe even if someone gets into your email." });
  }
  private async setup(): Promise<void> {
    const client = this.cloud.connection;
    const fromSettings = this.options.password === undefined;
    this.contentEl.empty();
    this.titleEl.setText("Set up an authenticator app");
    if (!client) { this.contentEl.createEl("p", { text: "Log in first." }); return; }
    let setup: { secret: string; qr: string[] };
    try { setup = await setupTotp(client); }
    catch (error) { this.contentEl.createEl("p", { text: errorText(error) }); return; }
    if (fromSettings) this.intro();
    this.contentEl.createEl("p", { text: "Scan this QR code with your authenticator app, then enter the code it shows. No camera? Choose \"enter a setup key\" in the app and type the key below." });
    drawQr(this.contentEl, setup.qr);
    new Setting(this.contentEl).setName("Setup key").setDesc(setup.secret)
      .addButton((button) => button.setButtonText("Copy").onClick(async () => { await navigator.clipboard.writeText(setup.secret); new Notice("Setup key copied."); }));
    let code = "", password = this.options.password ?? "";
    new Setting(this.contentEl).setName("Code from the app").addText((input) => { input.inputEl.inputMode = "numeric"; input.inputEl.autocomplete = "one-time-code"; input.onChange((value) => { code = value.trim(); }); });
    if (fromSettings) this.password("Password", "current-password", (value) => { password = value; });
    this.submit("Turn on", async () => {
      await enableTotp(client, { password, code });
      this.close();
      new Notice("Authenticator app turned on. A new device now asks for a code from the app.");
      this.options.onChange?.();
    });
  }
  onClose(): void { this.options.password = undefined; super.onClose(); this.options.then?.(); }
}

class TurnOffAuthenticatorModal extends FormModal {
  constructor(app: App, cloud: CloudController, private onChange: () => void) { super(app, cloud); }
  onOpen(): void {
    this.titleEl.setText("Turn off the authenticator app");
    this.contentEl.createEl("p", { text: "A new device then asks for a code by email instead." });
    let current = "";
    this.password("Password", "current-password", (value) => { current = value; });
    this.submit("Turn off", async () => {
      const client = this.cloud.connection;
      if (!client) throw new Error("Log in first.");
      await disableTotp(client, { password: current });
      this.close();
      new Notice("Authenticator app turned off. New devices get a code by email.");
      this.onChange();
    });
  }
}
