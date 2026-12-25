import { type App, Modal, Setting } from "obsidian";
import { t } from "./i18n";

// Where else JotDrop runs (Eric, 25 Dec 2026), the same list as in the web app and on Android. Each text has its link
// between square brackets, so every language puts it where it belongs.
const PLACES: Array<[string, string]> = [
  ["computer", "https://app.jotdrop.net"],
  ["android", "https://play.google.com/store/apps/details?id=com.diexar.keepcapture"],
  ["joplin", "https://joplinapp.org/plugins/plugin/net.jotdrop.joplin/"],
  ["chrome", "https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo"],
];

export function renderOtherDevices(el: HTMLElement): void {
  el.createEl("p", { text: t("other_devices_intro") });
  const list = el.createEl("ul", { cls: "jotdrop-other-devices" });
  for (const [place, href] of PLACES) {
    const item = list.createEl("li");
    item.createEl("strong", { text: t(`other_devices_${place}`) });
    const [before, link, after] = t(`other_devices_${place}_how`).split(/[[\]]/);
    item.appendText(before);
    item.createEl("a", { text: link, attr: { href, target: "_blank", rel: "noopener noreferrer" } });
    item.appendText(after);
  }
}

/** Once, right after making an account here: after the recovery code and the authenticator offer. */
export class OtherDevicesModal extends Modal {
  constructor(app: App) { super(app); }
  onOpen(): void {
    this.titleEl.setText(t("other_devices_next"));
    renderOtherDevices(this.contentEl);
    this.contentEl.createEl("p", { cls: "setting-item-description", text: t("other_devices_again") });
    new Setting(this.contentEl).addButton((button) => button.setButtonText(t("other_devices_done")).setCta().onClick(() => this.close()));
  }
  onClose(): void { this.contentEl.empty(); }
}
