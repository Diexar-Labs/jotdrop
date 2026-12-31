/**
 * The wall (Hand-off/ontwerp-free-een-apparaat.md, deel 5): what a full account shows when it signs in on another device.
 * Buying JotDrop Plus takes no device place, or this device takes the place of another one. The same words as the web app
 * (showDeviceWall in cloud/web/app.js); no Obsidian here, so scripts/check-plan-wall.cjs plays every case.
 */
import { APP_NAMES, type HoldDevice } from "./syncHold";

/** The refusal 'device-limit', with only what the server sent: an older or other server leaves things out. */
export type FullAccount = {
  message: string;
  devices: HoldDevice[];
  /** How many devices the plan syncs. */
  limit: number | null;
  /** JotDrop Plus can be bought in this same step. */
  sells: boolean;
  founderPrice: boolean;
  prices: { month: number; year: number } | null;
  /** There is a subscription already, and its last payment did not come in. */
  subscribed: boolean;
};
export type Offer = { interval: "month" | "year"; label: string };

export const deviceCount = (count: number): string => (count === 1 ? "1 device" : `${count} devices`);
export const deviceLabel = (device: HoldDevice): string => (device.app && APP_NAMES[device.app] ? `${device.name} (${APP_NAMES[device.app]})` : device.name);
const lastUsed = (device: HoldDevice): string => (device.lastSeenAt ? `, last used ${new Date(device.lastSeenAt).toLocaleDateString()}` : "");

/** Null for every other error: that one is for the step itself. */
export function readFullAccount(error: unknown): FullAccount | null {
  const refused = error as { code?: unknown; message?: unknown; devices?: unknown; deviceLimit?: unknown; checkout?: unknown; founderPrice?: unknown; prices?: unknown; subscribed?: unknown } | null | undefined;
  if (refused?.code !== "device-limit" || !Array.isArray(refused.devices)) return null;
  const prices = refused.prices as { month?: unknown; year?: unknown } | null | undefined;
  const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
  return {
    message: typeof refused.message === "string" ? refused.message : "",
    devices: refused.devices as HoldDevice[],
    limit: Number.isInteger(refused.deviceLimit) && (refused.deviceLimit as number) > 0 ? refused.deviceLimit as number : null,
    sells: refused.checkout === true && refused.subscribed !== true,
    founderPrice: refused.founderPrice === true,
    prices: amount(prices?.month) && amount(prices?.year) ? { month: prices.month, year: prices.year } : null,
    subscribed: refused.subscribed === true,
  };
}

/** Visitors from the US pay in dollars, everyone else in euros: the same time zones as payCurrency() in the web app. */
export function currencyFor(timeZone: string | undefined): "eur" | "usd" {
  return /^(America\/(New_York|Detroit|Kentucky\/.+|Indiana\/.+|Chicago|Menominee|North_Dakota\/.+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak)|Pacific\/Honolulu|US\/.+)$/.test(timeZone ?? "") ? "usd" : "eur";
}

/** Free with one device for this account: another one needs JotDrop Plus. `buy`: it can be bought on the website. Null when more devices sync, so also with Plus and in the trial. */
export function plusForMore(plan: unknown): { buy: boolean } | null {
  const free = plan as { name?: unknown; freeDevices?: unknown; checkout?: unknown; subscribed?: unknown } | null | undefined;
  return free && free.name !== "plus" && free.freeDevices === 1 ? { buy: free.checkout === true && free.subscribed !== true } : null;
}

/** What the wall sells. The amounts come from the server; without them the payment page says what it costs. */
export function offers(full: FullAccount, currency: "eur" | "usd"): Offer[] {
  if (!full.sells) return [];
  if (!full.prices) return [{ interval: "month", label: "Get JotDrop Plus, monthly" }, { interval: "year", label: "Get JotDrop Plus, yearly" }];
  const sign = currency === "usd" ? "$" : "€";
  // The founder price is in euros only.
  const year = full.founderPrice ? `€${full.prices.year} per year (founder price)` : `${sign}${full.prices.year} per year`;
  return [{ interval: "month", label: `Get JotDrop Plus, ${sign}${full.prices.month} per month` }, { interval: "year", label: `Get JotDrop Plus, ${year}` }];
}

export const wallTitle = (full: FullAccount): string => (full.limit ? `Your plan syncs ${deviceCount(full.limit)}` : "No room for another device");

export function wallText(full: FullAccount, currency: "eur" | "usd"): string {
  // The title follows the plan, this the devices: after a trial a plan of one device can have three signed in.
  const inUse = full.devices.length === 1 ? `JotDrop Cloud is in use on ${deviceLabel(full.devices[0])}${lastUsed(full.devices[0])}.` : `${full.devices.length} devices are signed in.`;
  if (full.subscribed) return `${inUse} We have not received the last payment for your JotDrop Plus subscription. Check it at link.com. Once it is paid, you can log in here as well.`;
  if (!full.sells) return inUse;
  return `${inUse} With JotDrop Plus your notes sync on every device.${currency === "usd" ? " Sales tax is added at checkout where it applies." : ""}`;
}

export const replaceLabel = (full: FullAccount, device: HoldDevice): string => (full.devices.length === 1 ? "Use JotDrop Cloud here instead" : `Sign out ${deviceLabel(device)}${lastUsed(device)}`);

/** Asked before a device is signed out. Android, Obsidian and Joplin keep the notes as files of their own; a browser, the clipper or an AI agent only shows the cloud's. */
export const replaceQuestion = (device: HoldDevice): string => `${device.name} will be signed out of JotDrop Cloud. ${["android", "obsidian", "joplin"].includes(device.app ?? "") ? "The notes on it stay there." : "Your notes stay in the cloud."}`;
