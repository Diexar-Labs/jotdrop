// Types for labels.mjs, for the TypeScript of the Obsidian plugin. The code is labels.mjs; this file only states the types.
import type { CloudClient } from "./client.mjs";

/** The label list as it is sealed on the server (design 5.3); `removed` by key, with the time. */
export type LabelList = { v: number; revision: number; labels: string[]; removed: Record<string, string> };
/** One change of the list (5.9); a queue entry also has an id. */
export type LabelChange = { id?: string; op: "add" | "remove" | "rename"; name: string; to?: string; hard?: boolean };

export const LABELS_VERSION: number;
export const MAX_LABEL_LENGTH: number;
export const MAX_LABELS: number;
export const MAX_REMOVED: number;
export function labelKey(name: string): string;
export function validLabel(name: unknown): boolean;
export function emptyLabels(): LabelList;
export function applyChanges(list: LabelList, changes: readonly LabelChange[], now: string): LabelList;
export function fromNotes(list: LabelList, queue: readonly LabelChange[], notes: readonly string[]): LabelChange[];
export function visibleLabels(list: LabelList, queue: readonly LabelChange[], notes: readonly string[]): string[];
export function sealLabels(vaultKey: string, vaultId: string, list: LabelList): Promise<string>;
export function openLabels(vaultKey: string, vaultId: string, sealed: unknown, revision: number): Promise<LabelList | null>;
export function pullLabels(client: CloudClient, copy: LabelList | null, status: { labels?: number } | null | undefined): Promise<{ copy: LabelList | null; outcome: "unchanged" | "updated" | "refused" | "unavailable" }>;
export function pushLabels(client: CloudClient, round: { copy: LabelList | null; queue: readonly LabelChange[]; notes: readonly string[]; now: string }): Promise<{ copy: LabelList | null; done: string[]; outcome: "saved" | "unchanged" | "later-version" | "failed" }>;
