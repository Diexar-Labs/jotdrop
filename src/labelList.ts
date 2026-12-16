// Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md): a label lives from when you make it until you delete
// it in the label menu, also without notes. The rules are those of cloud/shared/labels.mjs (design 5.9), shared with
// the web app and Android. Without JotDrop Cloud the list is settings.localLabels (R10); with it, a copy of the cloud's
// list and a queue of this device's own changes, kept with the sync state (src/cloud.ts), never in data.json: Obsidian
// Sync can carry that file to other devices. settings.localLabels then follows the list, so turning the cloud off
// keeps the same labels.
import { getFrontMatterInfo, parseYaml } from "obsidian";
import { type LabelList, applyChanges, emptyLabels, labelKey, visibleLabels } from "../cloud/shared/labels.mjs";
import { PAPER_DRAWER } from "../cloud/shared/paper.mjs";
import { readLabels } from "./metadata";

/** One change of the list, with an id: a sync takes out of the queue only the changes it sent. */
export type LabelChange = { id: string; op: "add" | "remove" | "rename"; name: string; to?: string; hard?: boolean };
type NewChange = Omit<LabelChange, "id">;
export type LabelCopy = LabelList;
/** This device's part of the list of its own cloud (design 5.4): the list as last read, and its changes not in it yet. */
export type LabelState = { copy: LabelCopy | null; queue: LabelChange[] };

const withId = (change: NewChange): LabelChange => ({ ...change, id: crypto.randomUUID() });

/** The first label round on this device for this cloud (5.7): the labels made here go in soft, so one deleted elsewhere stays deleted. */
export const startLabels = (local: string[]): LabelState => ({ copy: null, queue: readLabels(local).map((name) => withId({ op: "add", name, hard: false })) });

/** The labels of the list: the copy with the queue applied. */
export const listNames = (state: LabelState): string[] => visibleLabels(state.copy ?? emptyLabels(), state.queue, []);

/** The labels in a note's text as it is on disk; Obsidian's metadata cache can lag behind a note the sync just wrote. */
export function labelsInText(text: string): string[] {
  const info = getFrontMatterInfo(text);
  if (!info.exists) return [];
  try { return readLabels((parseYaml(info.frontmatter) as Record<string, unknown> | null)?.jotdrop_labels); }
  catch { return []; }
}

/** Where the list lives with JotDrop Cloud: the sync state of this vault, or null when there is none. */
export interface LabelCloud { whenReady(): Promise<void>; labelState(): LabelState | null; saveLabelState(): Promise<void> }
export interface LabelHost { settings: { localLabels: string[] }; saveSettings(): Promise<void>; cloud?: LabelCloud }

/** settings.localLabels follows the list, saved only when it changed. A save that fails is tried again at the next change. */
export async function mirrorLabels(host: LabelHost, names: string[]): Promise<void> {
  if (JSON.stringify(names) === JSON.stringify(host.settings.localLabels ?? [])) return;
  host.settings.localLabels = names;
  try { await host.saveSettings(); } catch { /* The list itself is saved; this copy follows. */ }
}

export class Labels {
  constructor(private host: LabelHost) {}

  /** The labels of this device's list, without the labels on notes. */
  names(): string[] {
    const state = this.host.cloud?.labelState();
    return state ? listNames(state) : readLabels(this.host.settings.localLabels ?? []);
  }

  /** Changes made on this device, in order: with the cloud into the queue (the next sync sends them), and into localLabels. */
  async change(changes: NewChange[]): Promise<void> {
    if (!changes.length) return;
    const cloud = this.host.cloud;
    await cloud?.whenReady();
    const state = cloud?.labelState();
    if (cloud && state) {
      state.queue.push(...changes.map(withId));
      await cloud.saveLabelState();
      await mirrorLabels(this.host, listNames(state));
    } else {
      await mirrorLabels(this.host, applyChanges({ ...emptyLabels(), labels: readLabels(this.host.settings.localLabels ?? []) }, changes, "").labels);
    }
  }

  /**
   * R2: labels that left a note stay. A soft add (5.4), only for a name the list does not have; the Paper drawer itself
   * is built in. It never stops what the person did (trashing, moving, unticking): a label that cannot be kept now comes
   * back from its notes or not at all.
   */
  async keep(left: string[]): Promise<void> {
    try {
      await this.host.cloud?.whenReady();
      const known = new Set([...this.names().map(labelKey), labelKey(PAPER_DRAWER)]);
      await this.change(readLabels(left).filter((name) => !known.has(labelKey(name))).map((name) => ({ op: "add" as const, name, hard: false })));
    } catch { /* Best effort. */ }
  }
}
