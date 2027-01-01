import { type App, Modal, Setting } from "obsidian";
import type { CloudController } from "./cloud";
import { t } from "./i18n";

// Where else JotDrop runs (Eric, 25 Dec 2026), the same list as in the web app and on Android. Each text has its link
// between square brackets, so every language puts it where it belongs.
// The third is what /devices calls the app.
export const ANDROID_APP = "https://play.google.com/store/apps/details?id=com.diexar.keepcapture";
/** What {@link CloudController.plusForMore} says. */
export type PlusForMore = { buy: boolean; website: string };
const PLACES: Array<[string, string, string]> = [
  ["android", ANDROID_APP, "android"],
  ["computer", "https://app.jotdrop.net", "web"],
  ["joplin", "https://joplinapp.org/plugins/plugin/net.jotdrop.joplin/", "joplin"],
  ["chrome", "https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo", "clipper"],
];

/**
 * Without the apps the account already has (`known`). With `plus` (Free with one device) another device needs JotDrop
 * Plus, so then the text says that, with a button to the website when it is sold there. False, and nothing drawn, when
 * the account has every app.
 */
export function renderOtherDevices(el: HTMLElement, known: Set<string> = new Set(), plus: PlusForMore | null = null): boolean {
  const places = PLACES.filter(([, , app]) => !known.has(app));
  if (!places.length) return false;
  el.createEl("p", { text: t(plus ? "other_devices_intro_plus" : "other_devices_intro") });
  if (plus?.buy) el.createEl("p").createEl("button", { text: t("hold_plus") }).addEventListener("click", () => { window.open(plus.website, "_blank"); });
  const list = el.createEl("ul", { cls: "jotdrop-other-devices" });
  for (const [place, href] of places) {
    const item = list.createEl("li");
    item.createEl("strong", { text: t(`other_devices_${place}`) });
    const [before, link, after] = t(`other_devices_${place}_how`).split(/[[\]]/);
    item.appendText(before);
    item.createEl("a", { text: link, attr: { href, target: "_blank", rel: "noopener noreferrer" } });
    item.appendText(after);
  }
  return true;
}

/** Once, right after making an account here: after the recovery code and the authenticator offer. */
export class OtherDevicesModal extends Modal {
  constructor(app: App, private cloud: CloudController) { super(app); }
  onOpen(): void {
    this.titleEl.setText(t("other_devices_next"));
    const places = this.contentEl.createDiv();
    renderOtherDevices(places);
    // What the plan syncs is known a moment later.
    void this.cloud.connectedApps(true).then(() => {
      if (!places.isConnected || !this.cloud.plusForMore) return;
      places.empty();
      renderOtherDevices(places, undefined, this.cloud.plusForMore);
    });
    this.contentEl.createEl("p", { cls: "setting-item-description", text: t("other_devices_again") });
    new Setting(this.contentEl).addButton((button) => button.setButtonText(t("other_devices_done")).setCta().onClick(() => this.close()));
  }
  onClose(): void { this.contentEl.empty(); }
}
