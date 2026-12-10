import { Notice } from "obsidian";
import { opensDirectly, visibleName } from "./fileKinds";
import { t } from "./i18n";

/**
 * Hands a file to the computer's own app (desktop only). A kind that could start a program is only shown in its
 * folder, with its real name. Returns Electron's error text, empty when it went well.
 */
export async function openOnComputer(fullPath: string): Promise<string> {
  // Electron's shell — desktop only; not part of Obsidian's plugin TS types.
  const { shell } = (window as unknown as {
    require: (name: "electron") => { shell: { openPath(path: string): Promise<string>; showItemInFolder(path: string): void } };
  }).require("electron");
  if (opensDirectly(fullPath)) return shell.openPath(fullPath);
  shell.showItemInFolder(fullPath);
  new Notice(t("attach_blocked", visibleName(fullPath.split(/[\\/]/).pop() ?? "")));
  return "";
}
