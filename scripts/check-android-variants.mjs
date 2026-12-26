import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The two versions of the Android app, "play" (Google Play) and "open" (F-Droid and the APK on GitHub):
// - the open one has none of Google's closed parts (ML Kit, Play services), and its text reader sends nothing home;
// - no release of either is built without the version gate, and no debug APK at all;
// - F-Droid's way around that gate, and around our update check, is in none of our own builds.
// It asks Gradle itself, so it sees what is really built and not what the build file seems to say.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(root, "android");
const errors = [];
const check = (ok, message) => { if (!ok) errors.push(message); };

const env = { ...process.env };
for (const name of Object.keys(env)) if (name.toLowerCase() === "nodefaultcurrentdirectoryinexepath") delete env[name];
const windows = process.platform === "win32";
// About ten short questions: they share one Gradle, which goes away by itself after a minute.
const gradle = (...args) => execFileSync(windows ? process.env.ComSpec || "cmd.exe" : "./gradlew",
  [...(windows ? ["/d", "/c", "gradlew.bat"] : []), "-Dorg.gradle.daemon.idletimeout=60000", "--console=plain", ...args],
  { cwd: androidDir, env, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

// What Gradle would run for a task, without running it.
const plan = (...args) => new Set([...gradle("--dry-run", ...args).matchAll(/^(:\S+) SKIPPED/gm)].map((match) => match[1]));
const GATE = ":app:verifyReleaseSource";
for (const variant of ["Play", "Open"]) for (const kind of ["assemble", "bundle", "install"]) {
  check(plan(`:app:${kind}${variant}Release`).has(GATE), `${kind}${variant}Release must run the version gate`);
}
check(plan(":app:assemblePlayRelease", "-Pjotdrop.fdroid=true").has(GATE), "F-Droid's setting must not open the gate for the Google Play version");
check(!plan(":app:assembleOpenRelease", "-Pjotdrop.fdroid=true").has(GATE), "F-Droid must be able to build the open version from an older tag");

// A debug APK is refused while it is made, so a dry run does not show it. Everything before the last step is left out here:
// that is only compiling, and it does not change the answer.
for (const variant of ["Play", "Open"]) for (const kind of ["assemble", "install"]) {
  const task = `:app:${kind}${variant}Debug`;
  const before = [...plan(task)].filter((name) => name !== task).flatMap((name) => ["-x", name]);
  let refused = "";
  try { gradle(task, ...before); } catch (error) { refused = `${error.stdout}${error.stderr}`; }
  check(refused.includes("Debug APKs are disabled for JotDrop"), `${kind}${variant}Debug must refuse to make a debug APK`);
}

// Every library in a version, by its full name.
const libraries = (configuration) => {
  const found = new Set([...gradle(":app:dependencies", "--configuration", configuration).matchAll(/--- ([\w.-]+:[\w.-]+)(?::(\S+))?(?: -> (\S+))?/g)]
    .map(([, name, asked, got]) => `${name}:${got || asked}`));
  check(found.size > 50, `${configuration}: expected a full list of libraries, got ${found.size}`);
  return [...found];
};
const closed = /^com\.google\.(android\.gms|android\.play|mlkit|firebase|android\.libraries\.identity|android\.libraries\.places)|^com\.android\.billingclient|^androidx\.credentials:credentials-play-services|^com\.google\.ai\.edge\.litert:/;
const open = libraries("openReleaseRuntimeClasspath");
check(!open.some((name) => closed.test(name)), `the open version must not have ${open.filter((name) => closed.test(name)).join(", ")}`);
// The same question must find something in the other version, or it asks the wrong thing.
check(libraries("playReleaseRuntimeClasspath").some((name) => closed.test(name)), "the Google Play version has Google's parts, but this check does not see them");
for (const name of open.filter((entry) => entry.startsWith("com.microsoft.onnxruntime:"))) {
  const [major, minor] = name.split(":")[2].split(".").map(Number);
  check(major === 1 && minor < 29, `${name} sends usage data to Microsoft; stay below 1.29`);
}

const ours = [".github/workflows", "scripts"].flatMap((folder) => fs.readdirSync(path.join(root, folder)).map((file) => `${folder}/${file}`))
  .filter((file) => /\.(ya?ml|mjs|cjs|js|py|sh|ps1)$/.test(file) && file !== "scripts/check-android-variants.mjs").concat("package.json", "android/gradle.properties");
for (const file of ours) check(!fs.readFileSync(path.join(root, file), "utf8").includes("jotdrop.fdroid"), `${file} must not use F-Droid's setting: it skips the version gate`);

console.log(gradle("checkOpenReader").split("\n").find((line) => line.startsWith("Open text reader checks passed")));

if (errors.length) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exit(1);
}
console.log("Android version checks passed");
