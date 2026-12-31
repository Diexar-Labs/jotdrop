// The wall in the Obsidian plugin (Hand-off/ontwerp-free-een-apparaat.md, deel 5): what a full account shows when it signs in
// on another device, case by case, from src/planWall.ts. The same words as the web app; no amount lives in the plugin.
const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

(async () => {
  const result = await esbuild.build({ stdin: { contents: `export * from "./src/planWall.ts";`, resolveDir: ROOT, loader: "ts" }, bundle: true, platform: "node", format: "cjs", write: false });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(loaded, loaded.exports, require);
  const { readFullAccount, offers, wallTitle, wallText, replaceLabel, replaceQuestion, currencyFor, deviceCount, plusForMore } = loaded.exports;

  let failures = 0;
  const check = (ok, message) => { if (!ok) { failures++; console.error("FAIL: " + message); } };
  const same = (got, wanted, message) => check(JSON.stringify(got) === JSON.stringify(wanted), `${message}: ${JSON.stringify(got)}`);

  const seen = "2026-11-05T10:00:00.000Z", day = new Date(seen).toLocaleDateString();
  const phone = { id: "a", name: "Redmi", app: "android", lastSeenAt: seen }, browser = { id: "b", name: "Chrome on Windows", app: "web", lastSeenAt: seen }, old = { id: "c", name: "Old one", lastSeenAt: seen };
  const refusal = (extra = {}) => Object.assign(new Error("The free plan includes 1 device."), { status: 403, code: "device-limit", deviceLimit: 1, devices: [phone], checkout: true, founderPrice: true, familyCheckout: true, prices: { month: 3.99, year: 29 }, ...extra });
  const full = (extra) => readFullAccount(refusal(extra));

  // Only this refusal builds the wall; every other error is for the step itself.
  for (const other of [undefined, null, "device-limit", new Error("x"), refusal({ code: "plus-required" }), refusal({ devices: undefined }), refusal({ devices: "a" })]) check(readFullAccount(other) === null, "another error is not the wall");

  // A plan of one device with one device signed in.
  same(wallTitle(full()), "Your plan syncs 1 device", "the title");
  same(wallText(full(), "eur"), `JotDrop Cloud is in use on Redmi (Android app), last used ${day}. With JotDrop Plus your notes sync on every device.`, "one device");
  same(offers(full(), "eur").map((offer) => [offer.interval, offer.label]), [["month", "Get JotDrop Plus, €3.99 per month"], ["year", "Get JotDrop Plus, €29 per year (founder price)"]], "the founder price");
  same(replaceLabel(full(), phone), "Use JotDrop Cloud here instead", "one device moves");
  same(replaceQuestion(phone), "Redmi will be signed out of JotDrop Cloud. The notes on it stay there.", "the question for an app with files");
  same(replaceQuestion(browser), "Chrome on Windows will be signed out of JotDrop Cloud. Your notes stay in the cloud.", "the question for a browser");
  same(replaceQuestion(old), "Old one will be signed out of JotDrop Cloud. Your notes stay in the cloud.", "the question for an unknown app");

  // Dollars, and the founder price that has none.
  same(offers(full(), "usd").map((offer) => offer.label), ["Get JotDrop Plus, $3.99 per month", "Get JotDrop Plus, €29 per year (founder price)"], "dollars with the founder price");
  same(offers(full({ founderPrice: false, prices: { month: 3.99, year: 39 } }), "usd").map((offer) => offer.label), ["Get JotDrop Plus, $3.99 per month", "Get JotDrop Plus, $39 per year"], "dollars");
  check(wallText(full(), "usd").endsWith("With JotDrop Plus your notes sync on every device. Sales tax is added at checkout where it applies."), "sales tax in the US");

  // The title follows the plan and the text the devices: after a trial one plan of one device can have three signed in.
  const three = full({ devices: [phone, browser, old] });
  same(wallTitle(three), "Your plan syncs 1 device", "one device on the plan, three signed in");
  same(wallText(three, "eur"), "3 devices are signed in. With JotDrop Plus your notes sync on every device.", "three signed in");
  same([phone, browser, old].map((device) => replaceLabel(three, device)), [`Sign out Redmi (Android app), last used ${day}`, `Sign out Chrome on Windows (web app), last used ${day}`, `Sign out Old one, last used ${day}`], "each device by name");
  same(wallTitle(full({ deviceLimit: 2, devices: [phone, browser] })), "Your plan syncs 2 devices", "two devices on the plan");

  // Nothing is sold without payments, with a subscription that waits for its payment, or by an older server.
  const none = full({ checkout: undefined, founderPrice: undefined, prices: undefined });
  same([offers(none, "eur"), wallText(none, "eur")], [[], `JotDrop Cloud is in use on Redmi (Android app), last used ${day}.`], "a server without payments");
  const waiting = full({ checkout: undefined, subscribed: true });
  check(offers(waiting, "eur").length === 0 && /We have not received the last payment .* Check it at link\.com\. /.test(wallText(waiting, "eur")), "a subscription that waits is not sold again");
  same(offers(full({ subscribed: true }), "eur"), [], "never both");
  for (const prices of [undefined, null, {}, { month: "3.99", year: 29 }, { month: 0, year: 29 }, { month: 3.99 }]) same(offers(full({ prices }), "eur").map((offer) => offer.label), ["Get JotDrop Plus, monthly", "Get JotDrop Plus, yearly"], "no amounts: the button without one");
  for (const deviceLimit of [undefined, null, 0, "1"]) same(wallTitle(full({ deviceLimit })), "No room for another device", "a limit the server did not say");

  // The other texts.
  same([deviceCount(1), deviceCount(2)], ["1 device", "2 devices"], "one device, two devices");
  same(plusForMore({ name: "free", freeDevices: 1, checkout: true }), { buy: true }, "Free with one device");
  same(plusForMore({ name: "free", freeDevices: 1, checkout: true, subscribed: true }), { buy: false }, "with a subscription that waits");
  same(plusForMore({ name: "free", freeDevices: 1, checkout: false }), { buy: false }, "nothing for sale");
  for (const plan of [undefined, null, {}, { name: "plus", freeDevices: 1, checkout: true }, { name: "free", freeDevices: 2, checkout: true }, { name: "free", checkout: true }]) same(plusForMore(plan), null, "more devices sync, or not said");

  // The same dollar rule as the web app, and no amount in the plugin.
  const web = fs.readFileSync(path.join(ROOT, "cloud/web/app.js"), "utf8"), source = fs.readFileSync(path.join(ROOT, "src/planWall.ts"), "utf8");
  const zones = /\/\^\(America.*?\)\$\//;
  same(zones.exec(source)?.[0], zones.exec(web)?.[0], "the US time zones are those of the web app");
  same([currencyFor("America/Chicago"), currencyFor("Europe/Madrid"), currencyFor("America/Toronto"), currencyFor(undefined)], ["usd", "eur", "eur", "eur"], "who pays in dollars");
  const plugin = fs.readdirSync(path.join(ROOT, "src")).filter((name) => name.endsWith(".ts")).map((name) => fs.readFileSync(path.join(ROOT, "src", name), "utf8")).join("\n");
  check(!/3[.,]99|[€$]\s?(?:29|39)\b/.test(plugin), "the plugin carries no price of its own");

  if (failures) { console.error(`${failures} plan-wall check(s) failed.`); process.exit(1); }
  console.log("PASS: the wall in Obsidian says what the web app says, with the amounts of the server.");
})().catch((error) => { console.error(error); process.exit(1); });
