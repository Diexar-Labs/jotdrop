// Google Play rules that a later change could quietly break. They are about the Google Play version of the app: what it
// shares with the open one (src/main) and what is only its own (src/play). Which closed parts the open version may not
// have is checked by check-android-variants.mjs.
// - no direct link to a payment page in the app, and no Ko-fi anywhere (Payments policy);
// - link previews do not pretend to be a crawler or to come from Google;
// - the account deletion page has its own section and no link onward to the web app,
//   because the app and Play Console link to it and it must not lead to checkout.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const errors = [];
const check = (ok, message) => { if (!ok) errors.push(message); };

const noKofi = [
  "README.md",
  "manifest.json",
  "src/settings.ts",
  "src/i18n.ts",
  "docs/android-privacy-policy.md",
  "android/app/src/main/kotlin/com/diexar/keepcapture/MainActivity.kt",
  "android/app/src/main/res/layout/activity_main.xml",
  "android/app/src/main/res/values/strings.xml",
  "android/app/src/main/res/values-nl/strings.xml",
];
for (const file of noKofi) check(!/ko-?fi/i.test(read(file)), `${file} must not mention Ko-fi`);
check(!fs.existsSync(path.join(root, ".github/FUNDING.yml")), ".github/FUNDING.yml must not exist");

const preview = read("android/app/src/main/kotlin/com/diexar/keepcapture/OgFetcher.kt");
for (const disguise of ["Twitterbot", "facebookexternalhit", "Googlebot", "www.google.com/"]) {
  check(!preview.includes(disguise), `OgFetcher must not use ${disguise}`);
}

const privacy = read("cloud/web/privacy.html");
check(/<h2 id="delete-account">[^<]*JotDrop[^<]*<\/h2>/.test(privacy), "privacy page needs a delete-account section that names JotDrop");
check(privacy.includes('href="#delete-account"'), "privacy page needs a link to the delete-account section at the top");
check(!/href="\/"/.test(privacy), "privacy page must not link to the web app");

// User-generated content policy: terms before sharing, and reporting and blocking inside the app.
const spacesUi = read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudSpacesUi.kt");
for (const needed of ["CloudSpaces.report(", "CloudSpaces.block(", "TermsNotice(\"joining\")"]) {
  check(spacesUi.includes(needed), `CloudSpacesUi must use ${needed}`);
}
// Sharing a note has its own page; the terms come before both ways of sharing.
const shareUi = read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudShareUi.kt");
check((shareUi.match(/TermsNotice\("sharing"\)/g) || []).length >= 2, "CloudShareUi must show TermsNotice(\"sharing\") before sharing with people and before making a link");
check(/runCatching \{ context\.startActivity\(Intent\(Intent\.ACTION_VIEW, Uri\.parse\("\$\{.*\/terms"/.test(spacesUi), "the terms link must follow the server and survive a phone without a browser");
// The notice line sits under the list of groups, out of sight while a group is open: a report needs its own answer.
check(spacesUi.includes("reported = true") && !spacesUi.includes('setNotice("Thanks.'), "sending a report must answer in a dialog");
// Linked from the app, so it must not lead to checkout either.
const terms = read("cloud/web/terms.html");
check(!/href="\/"|href="https?:\/\/[^"]*jotdrop\.net/.test(terms), "the terms must not link onward to the web app or the site");

// Everything the app says about getting JotDrop Plus is in one file per version, strings_plus.xml, and is shown by that
// version's PlusLine. The Google Play version sells nothing itself, so it may name the website in words only: no price, no
// currency, no link and no button (Payments policy). Selling through Google Play will turn this rule around.
const aboutPlus = ["", "-nl", "-de", "-es", "-fr", "-it"].map((locale) => `android/app/src/play/res/values${locale}/strings_plus.xml`);
const priceOrCheckout = /€|\$\d|\bEUR\b|\bUSD\b|per month|per year|per maand|per jaar|pro Monat|por mes|par mois|al mese|checkout|stripe/i;
for (const file of aboutPlus) {
  const text = (read(file).match(/<string [^]*?<\/string>/g) || []).join("\n");
  check(!priceOrCheckout.test(text), `${file} must not name a price or a checkout`);
  check(!/https?:\/\/|www\.|jotdrop\.net/i.test(text), `${file} must not show an address`);
}
for (const key of ["plus_more", "plus_mail", "attach_plus", "sync_hold_plus"]) {
  check(new RegExp(`name="${key}">[^<]*Upgrade on our website\\.<`).test(read(aboutPlus[0])), `${key} names the website in words only`);
}
const plusLine = read("android/app/src/play/kotlin/com/diexar/keepcapture/PlusLine.kt");
check(!/https?:\/\/|Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler|startActivity|Button|clickable/.test(plusLine), "the Google Play version's PlusLine must be words only");
// No sentence about it anywhere else in the shared code or texts, or the two versions would say the same again.
const walk = (folder) => fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(`${folder}/${entry.name}`) : [`${folder}/${entry.name}`]);
for (const file of [...walk("android/app/src/main/kotlin"), ...walk("android/app/src/main/res").filter((name) => name.endsWith(".xml"))]) {
  const lines = read(file).split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /our website|onze website|unserer Website|nuestro sitio web|notre site web|nostro sito web|jotdrop\.net\/#pricing|plan=plus/i.test(line));
  check(!lines.length, `${file}: a sentence about getting JotDrop Plus belongs in strings_plus.xml (${lines[0]?.trim().slice(0, 80)})`);
}

const mailUi = read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudMailUi.kt");
check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year/i.test(mailUi), "CloudMailUi must not name a price or currency");
check(!/https?:\/\/|Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler/.test(mailUi), "CloudMailUi must not open or show a link");
check(mailUi.includes("PlusLine(R.string.plus_mail)"), "CloudMailUi says in PlusLine that Mail to JotDrop is part of Plus");

// Attach file and Share to JotDrop (11 Nov 2026): a file over the plan's maximum names Plus and the website in words
// only, without a price, a currency or a link, and the code that shows it opens nothing.
for (const locale of ["", "-nl"]) {
  const file = `android/app/src/main/res/values${locale}/strings_attach.xml`;
  const text = read(file);
  check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|per maand|per jaar|checkout|stripe/i.test(text), `${file} must not name a price or a checkout`);
  check(!/https?:\/\/|www\./i.test(text), `${file} must not show a web link`);
}
for (const file of ["Attachments.kt", "AttachProblemsDialog.kt", "ShareFilesChooser.kt"]) {
  const code = read(`android/app/src/main/kotlin/com/diexar/keepcapture/${file}`);
  check(!/https?:\/\/|Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler/.test(code), `${file} must not open or show a link`);
}

// Ask JotDrop (generative AI with the user's own key): no price, currency or checkout link in its screens and texts,
// a way to report an answer, every answer marked as AI, and a change to a note only after a yes.
// "Use this key on all my devices" (13 Nov 2026, Ask JotDrop v2 phase 8) may name JotDrop Plus in words, as Mail to
// JotDrop does: no price, no currency, no link, no offer to buy, and its code opens nothing.
const aiLocales = ["", "-nl", "-de", "-es", "-fr", "-it"];
const keySyncCode = ["AiKeySyncUi.kt", "AiKeyCloud.kt", "AiKeySync.kt"].map((file) => `android/app/src/main/kotlin/com/diexar/keepcapture/${file}`);
const aiFiles = ["android/app/src/main/kotlin/com/diexar/keepcapture/AiActivity.kt", ...keySyncCode, ...aiLocales.map((locale) => `android/app/src/main/res/values${locale}/strings_ai.xml`)];
for (const file of aiFiles) {
  const text = read(file);
  check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|per maand|per jaar|pro Monat|por mes|par mois|al mese|checkout|stripe/i.test(text), `${file} must not name a price or a checkout`);
  check(!/https?:\/\/[a-z0-9]/i.test(text), `${file} must not show a web link`);
}
for (const file of keySyncCode) check(!/Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler|startActivity/.test(read(file)), `${file} must not open a link or a page`);
// Plus is named only where the key sync speaks of it, and never as an offer to buy or upgrade.
for (const locale of aiLocales) {
  const strings = read(`android/app/src/main/res/values${locale}/strings_ai.xml`);
  const plus = [...strings.matchAll(/<string name="([a-z_]+)">[^<]*JotDrop Plus[^<]*<\/string>/g)].map((match) => match[1]).sort();
  check(JSON.stringify(plus) === JSON.stringify(["ai_sync_note", "ai_sync_plus", "ai_sync_waiting"]), `strings_ai.xml${locale}: JotDrop Plus belongs in ai_sync_note, ai_sync_plus and ai_sync_waiting only (found ${plus.join(", ")})`);
  check(!/upgrade|subscri|abonne|suscri|abbona|abonnier|kopen|kaufen|comprar|acheter|acquista/i.test(strings), `strings_ai.xml${locale} must not ask the user to buy or upgrade`);
}
const aiUi = read(aiFiles[0]);
check(aiUi.includes("R.string.ai_report") && aiUi.includes("mailto:hello@jotdrop.net"), "Ask JotDrop needs a report button for answers");
check(aiUi.includes("R.string.ai_answer_label"), "Ask JotDrop must mark an answer as coming from AI");
check(aiUi.includes("AiConfirmDialog(") && read("android/app/src/main/kotlin/com/diexar/keepcapture/AiAssistant.kt").includes('tool.mode == "confirm"'), "Ask JotDrop must ask before it changes a note");

// Sync on hold above the plan's devices (20 Nov 2026, Hand-off/ontwerp-sync-pauzeren-boven-free.md deel 8): the line on
// the board and the Cloud screen name JotDrop Plus and the website in words only: no price, no currency, no link, and
// the line opens nothing but JotDrop's own Devices page.
for (const locale of ["", "-nl", "-de", "-es", "-fr", "-it"]) {
  const file = `android/app/src/main/res/values${locale}/strings_sync.xml`;
  const text = read(file);
  check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|per maand|per jaar|pro Monat|por mes|par mois|al mese|checkout|stripe/i.test(text), `${file} must not name a price or a checkout`);
  check(!/https?:\/\/|www\./i.test(text), `${file} must not show a web link`);
}
for (const file of ["CloudSyncHold.kt", "CloudSyncHoldUi.kt", "CloudSyncManager.kt", "CloudActivity.kt"]) {
  const code = read(`android/app/src/main/kotlin/com/diexar/keepcapture/${file}`);
  check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|checkout|stripe/i.test(code), `${file} must not name a price or a checkout`);
  if (file.startsWith("CloudSyncHold")) check(!/https?:\/\/|Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler/.test(code), `${file} must not open or show a link`);
}

// The wall (Hand-off/ontwerp-free-een-apparaat.md deel 5): signing in while the plan is full. Until the app itself sells JotDrop
// Plus, it says so in PlusLine only: no price, no link, and the server is never asked for a payment page.
const planWall = read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudPlanWall.kt");
check(!/https?:\/\/|www\.|link\.com|Uri\.parse|ACTION_VIEW|uriHandler|startActivity/.test(planWall), "CloudPlanWall must not name or open a link");
const accountUi = read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudAccountUi.kt").replace(/\r\n/g, "\n");
const wallDialog = /private fun DeviceChoiceDialog\([^]*?\n\}\n/.exec(accountUi)?.[0] ?? "";
check(wallDialog.includes("PlusLine(R.string.plus_devices)"), "the wall names JotDrop Plus in PlusLine");
check(wallDialog.includes("CloudPlanWall.question("), "the wall asks before it signs a device out");
check(wallDialog && !/https?:\/\/|Uri\.parse|ACTION_VIEW|uriHandler|startActivity/.test(wallDialog), "the wall must not open or show a link");
for (const [name, code] of [["CloudPlanWall.kt", planWall], ["CloudAccountUi.kt", accountUi], ["CloudAccount.kt", read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudAccount.kt")], ["CloudClient.kt", read("android/app/src/main/kotlin/com/diexar/keepcapture/CloudClient.kt")]]) {
  check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|checkout|stripe|founderPrice/i.test(code), `${name} must not name a price or ask for a payment page`);
}

// JotDrop on your other devices (25 Dec 2026): where else JotDrop runs, in words. The web app sells Plus, so its address is
// text to copy: no link, no price, and no word about upgrading next to it.
const otherDevices = read("android/app/src/main/kotlin/com/diexar/keepcapture/OtherDevices.kt");
check(!/https?:\/\/|www\.|Uri\.parse|ACTION_VIEW|uriHandler|LocalUriHandler|LinkAnnotation|startActivity/.test(otherDevices), "OtherDevices must not open or show a link");
check(!/€|\$\d|\bEUR\b|\bUSD\b|per month|per year|checkout|stripe|upgrade|subscri/i.test(otherDevices), "OtherDevices must not name a price or ask to upgrade");

if (errors.length) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exit(1);
}
console.log("Play policy checks passed");
