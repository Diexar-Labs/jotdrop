// Notes missing on this device in the Obsidian plugin (design A10, part 6.3): which answers go to a sync and what the
// plugin says, the rules in src/cloudMissing.ts case by case. The same cases as checkMissing in
// cloud/android/CloudSyncEngineCheck.kt, with "this device" for "this phone".
const esbuild = require("esbuild");
const path = require("path");

const ROOT = path.join(__dirname, "..");

(async () => {
  const result = await esbuild.build({
    stdin: { contents: `export * from "./src/cloudMissing.ts";`, resolveDir: ROOT, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
  });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(loaded, loaded.exports, require);
  const { answers, words, done, pick } = loaded.exports;

  let failures = 0;
  const check = (ok, message) => { if (!ok) { failures++; console.error("FAIL: " + message); } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const numbered = (count, folder = "notes") => Array.from({ length: count }, (_, n) => `${folder}/Note ${String(n).padStart(3, "0")}.md`);
  const photos = (count) => Array.from({ length: count }, (_, n) => `attachments/photo-${String(n).padStart(3, "0")}.jpg`);
  const asked = (paths, revision = 1) => paths.map((file) => ({ path: file, revision }));
  const twenty = numbered(20), gone = twenty.slice(0, 15);
  const say = (files, notesFolder = "Mini Notes", attachmentsFolder = "Mini Notes/.attachments", extra = {}) => words({ files, ...extra }, notesFolder, attachmentsFolder);

  // 1. An answer goes for what the person saw, and only for what the last sync still asked about, in that cloud version.
  const seen = asked(gone);
  check(same(answers(seen, seen, true), Object.fromEntries(gone.map((file) => [file, { revision: 1, restore: true }]))), "put them back: every file shown");
  check(same(answers(seen, seen, false), Object.fromEntries(gone.map((file) => [file, { revision: 1, restore: false }]))), "delete: every file shown");
  check(same(Object.keys(answers(seen, asked(twenty.slice(0, 18)), false)).sort(), gone), "three more went missing after the window opened: the answer is for the 15");
  check(same(Object.keys(answers(seen, asked(gone.slice(5)), false)).sort(), gone.slice(5)), "five came back by themselves: only the 10 that still wait");
  check(same(Object.keys(answers(seen, [...asked(gone.slice(0, 1), 2), ...asked(gone.slice(1))], false)).sort(), gone.slice(1)), "the last sync asked about another version of a note: no answer for that one");
  check(same(answers(seen, [], false), {}) && same(answers([], seen, false), {}), "nothing asked or nothing shown: nothing answered");

  // 2. What the plugin says. The heading counts the notes; attachments and what was in the trash wait under the same answer.
  const fifteen = say(asked(gone));
  check(fifteen.title === "15 notes are missing on this device" && fifteen.card === "They are still in your cloud. Choose what should happen.", "15 notes: title and card");
  check(fifteen.body === 'They were in "Mini Notes" at the last sync and are not there now. They are still in your cloud.', "15 notes: body");
  check(fifteen.names === "Note 000, Note 001, Note 002, Note 003, Note 004 and 10 more" && fifteen.also === null, "15 notes: names");
  check(fifteen.restore === "Put them back on this device" && fifteen.remove === "Delete 15 from the cloud too", "15 notes: buttons");
  check(fifteen.status === '15 notes are missing on this device. They are still in your cloud: choose what should happen with "Review".', "15 notes: status");
  const single = say(asked(["notes/Work/Plan.MD"]), "JotDrop", "JotDrop/.attachments");
  check(single.title === "1 note is missing on this device" && single.names === "Plan" && single.restore === "Put it back on this device" && single.remove === "Delete 1 from the cloud too", "1 note: title, name, buttons");
  check(single.body === 'It was in "JotDrop" at the last sync and is not there now. It is still in your cloud.' && single.card === "It is still in your cloud. Choose what should happen.", "1 note: body and card");
  check(say(asked(numbered(5)), "N", "A").names === "Note 000, Note 001, Note 002, Note 003, Note 004", "5 names fit");
  check(say(asked(numbered(6)), "N", "A").names === "Note 000, Note 001, Note 002, Note 003, Note 004 and 1 more", "6 names: 1 more");
  check(say([], "N", "A") === null, "nothing waits: nothing to say");
  // The notes folder itself is gone.
  const folder = say(asked(twenty), "Mini Notes", "Mini Notes/.attachments", { folderGone: true });
  check(folder.title === "Your notes folder is missing on this device" && folder.remove === "Delete 20 from the cloud too", "folder gone: title and button");
  check(folder.body === '"Mini Notes" was there at the last sync and is gone now. Your 20 notes are still in your cloud.', "folder gone: body");
  check(folder.status === 'Your notes folder is missing on this device. Your 20 notes are still in your cloud: choose what should happen with "Review".' && folder.card === "Your 20 notes are still in your cloud. Choose what should happen.", "folder gone: status and card");
  const lone = say(asked(numbered(1)), "Mini Notes", "A", { folderGone: true });
  check(lone.body === '"Mini Notes" was there at the last sync and is gone now. Your note is still in your cloud.' && lone.card === "Your note is still in your cloud. Choose what should happen." && lone.remove === "Delete 1 from the cloud too", "folder gone, one note");
  // Notes with attachments and notes from the trash: the heading and the names are the notes'; the delete button counts every file it deletes.
  const mixed = say(asked([...photos(3), ...gone, ...numbered(1, "notes/Trash")]), "JotDrop", "Files");
  check(mixed.title === "15 notes are missing on this device" && mixed.names === fifteen.names && mixed.remove === "Delete all 19 files from the cloud too" && mixed.restore === "Put them back on this device", "mixed: title, names, buttons");
  check(mixed.also === "Also missing: 3 attached files and 1 note from the trash. The same choice goes for them." && mixed.body === fifteen.body.replace("Mini Notes", "JotDrop"), "mixed: also and body");
  const pair = say(asked([...photos(1), ...numbered(1)]), "JotDrop", "Files");
  check(pair.also === "Also missing: 1 attached file. The same choice goes for it." && pair.restore === "Put them back on this device" && pair.title === "1 note is missing on this device" && pair.remove === "Delete all 2 files from the cloud too", "one note and one attached file");
  const withTrash = say(asked([...numbered(12), ...numbered(2, "notes/Trash")]), "JotDrop", "Files");
  check(withTrash.also === "Also missing: 2 notes from the trash. The same choice goes for them." && withTrash.remove === "Delete all 14 files from the cloud too", "notes and the trash");
  // Only attachments, with or without notes from the trash: the folder of attachments is gone or empty.
  const files = say(asked([...photos(12), ...numbered(2, "notes/Trash")]), "JotDrop", "Files");
  check(files.title === "12 attached files are missing on this device" && files.remove === "Delete all 14 files from the cloud too", "only attachments: title and button");
  check(files.body === 'They were in "Files" at the last sync and are not there now. They are still in your cloud. Notes that show them lose them if you delete them.', "only attachments: body");
  check(files.names === "photo-000.jpg, photo-001.jpg, photo-002.jpg, photo-003.jpg, photo-004.jpg and 7 more" && files.also === "Also missing: 2 notes from the trash. The same choice goes for them.", "only attachments: names and also");
  const filesGone = say(asked(photos(12)), "JotDrop", "Files", { folderGone: true });
  check(filesGone.title === "12 attached files are missing on this device" && filesGone.also === null && filesGone.remove === "Delete 12 from the cloud too" && filesGone.card === "They are still in your cloud. Choose what should happen.", "only attachments with the notes folder gone");
  check(say(asked(photos(1)), "JotDrop", "Files").body === 'It was in "Files" at the last sync and is not there now. It is still in your cloud. Notes that show it lose it if you delete it.', "one attached file");
  // Only notes from the trash: what is left of a bigger question.
  const onlyTrash = say(asked(numbered(2, "notes/Trash")), "JotDrop", "Files");
  check(onlyTrash.title === "2 notes are missing on this device" && onlyTrash.also === null && onlyTrash.remove === "Delete 2 from the cloud too", "only notes from the trash");
  // A shared group: the answer is for everyone, and a folder that is gone is the group's own rule.
  const group = say(asked(numbered(12)), "", "", { folderGone: true, group: "Family" });
  check(group.title === '12 notes of "Family" are missing on this device' && group.card === "They are still in the group. Choose what should happen.", "group: title and card");
  check(group.body === "They were in this group's folder at the last sync and are not there now. They are still in the group." && group.remove === "Delete 12 for everyone", "group: body and button");
  check(group.status === '12 notes of "Family" are missing on this device. They are still in the group: choose what should happen with "Review".', "group: status");
  const nameless = say(asked(numbered(1)), "", "", { group: "" });
  check(nameless.title === "1 note of a shared group is missing on this device" && nameless.card === "It is still in the group. Choose what should happen.", "group without a name");
  const groupFiles = say(asked([...photos(3), ...numbered(12)]), "", "", { group: "Family" });
  check(groupFiles.remove === "Delete all 15 files for everyone" && groupFiles.also === "Also missing: 3 attached files. The same choice goes for them.", "group with attached files");

  // 3. What an answer did, and what still waits after it.
  check(done(asked(gone), true, false) === "15 notes are back on this device.", "15 back");
  check(done(asked(numbered(1)), true, false) === "1 note is back on this device.", "1 back");
  check(done(asked([...photos(3), ...gone, ...numbered(1, "notes/Trash")]), true, false) === "15 notes and 4 other files are back on this device.", "notes and other files back");
  check(done(asked(gone), false, false) === "Deleted 15 notes in the cloud too. You can bring them back from the cloud's trash for 30 days.", "15 deleted");
  check(done(asked(numbered(1)), false, false) === "Deleted 1 note in the cloud too. You can bring it back from the cloud's trash for 30 days.", "1 deleted");
  check(done(asked(photos(12)), false, false) === "Deleted 12 files in the cloud too. You can bring them back from the cloud's trash for 30 days.", "12 files deleted");
  check(done(asked(numbered(2, "notes/Trash")), true, false) === "2 files are back on this device.", "trash notes back count as files");
  check(done(asked(numbered(12)), false, true) === "Deleted 12 notes for everyone." && done(asked(numbered(12)), true, true) === "12 notes are back on this device.", "group answers");
  check(done([], false, false) === "Nothing was changed: the files you saw do not wait for an answer any more." && done([], true, true) === done([], false, false), "nothing applied, nothing waits");
  check(done(asked(gone), true, false, 3) === '15 notes are back on this device. 3 files still wait: choose again with "Review".', "3 still wait");
  check(done(asked(gone), false, true, 1) === 'Deleted 15 notes for everyone. 1 file still waits: choose again with "Review".', "1 still waits");
  check(done([], false, false, 15) === 'Nothing was changed. 15 files still wait: choose again with "Review".', "nothing applied, 15 wait");

  // 4. Which question the window shows: the one that was clicked while it is still open, then the first.
  const own = { files: asked(gone) }, family = { files: asked(numbered(2)), space: "s1", group: "Family" }, work = { files: asked(numbered(3)), space: "s2", group: "Work" };
  check(pick([own, family, work]) === own && pick([family, work]) === family && pick([]) === undefined, "nothing clicked: the first question");
  check(pick([own, family, work], work) === work && pick([own, family, work], { ...family, files: [] }) === family && pick([own, family], own) === own, "the question that was clicked");
  check(pick([own, family], work) === own && pick([family], own) === family && pick([], own) === undefined, "the clicked question is answered: the first that is left");

  // 5. The question the other way (phase R4): files deleted in the cloud that wait on this device. The answer is for
  // what the person saw and the last sync still asked about, with that deletion.
  const there = asked(gone, 2);
  check(same(answers(there, there, true), Object.fromEntries(gone.map((file) => [file, { revision: 2, restore: true }]))), "put them back in the cloud: every file shown");
  check(same(Object.keys(answers(there, asked(twenty.slice(0, 18), 2), false)).sort(), gone), "three more were deleted there after the window opened: the answer is for the 15");
  check(same(Object.keys(answers(there, [...asked(gone.slice(0, 1), 4), ...asked(gone.slice(1), 2)], false)).sort(), gone.slice(1)), "the last sync asked about another deletion of a note: no answer for that one");
  check(same(answers(seen, there, false), {}) && same(answers(there, seen, false), {}), "the files of the one question are none of the other: nothing answered");
  const sayThere = (files, extra = {}) => words({ files, removed: true, ...extra }, "Mini Notes", "Mini Notes/.attachments");
  const deleted = sayThere(there);
  check(deleted.title === "15 notes were deleted in your cloud" && deleted.card === "They are still on this device. Choose what should happen.", "deleted there: title and card");
  check(deleted.body === "They were in your cloud at the last sync and were deleted there since. They are still on this device.", "deleted there: body");
  check(deleted.names === "Note 000, Note 001, Note 002, Note 003, Note 004 and 10 more" && deleted.also === null, "deleted there: names");
  check(deleted.restore === "Put them back in the cloud" && deleted.remove === "Remove 15 from this device too", "deleted there: buttons");
  check(deleted.status === '15 notes were deleted in your cloud. They are still on this device: choose what should happen with "Review".', "deleted there: status");
  check(sayThere(there, { folderGone: true }).title === deleted.title, "deleted there: the notes folder says nothing about it");
  const loneThere = sayThere(asked(["notes/Work/Plan.MD"], 2));
  check(loneThere.title === "1 note was deleted in your cloud" && loneThere.names === "Plan" && loneThere.restore === "Put it back in the cloud" && loneThere.remove === "Remove 1 from this device too", "1 note deleted there: title, name, buttons");
  check(loneThere.body === "It was in your cloud at the last sync and was deleted there since. It is still on this device." && loneThere.card === "It is still on this device. Choose what should happen.", "1 note deleted there: body and card");
  check(sayThere([]) === null, "nothing waits the other way: nothing to say");
  const mixedThere = sayThere(asked([...photos(3), ...gone, ...numbered(1, "notes/Trash")], 2));
  check(mixedThere.title === deleted.title && mixedThere.names === deleted.names && mixedThere.remove === "Remove all 19 files from this device too" && mixedThere.restore === "Put them back in the cloud" && mixedThere.body === deleted.body, "mixed deleted there: title, names, buttons, body");
  check(mixedThere.also === "Also deleted there: 3 attached files and 1 note from the trash. The same choice goes for them.", "mixed deleted there: also");
  const pairThere = sayThere(asked([...photos(1), ...numbered(1)], 2));
  check(pairThere.also === "Also deleted there: 1 attached file. The same choice goes for it." && pairThere.restore === "Put them back in the cloud" && pairThere.title === "1 note was deleted in your cloud" && pairThere.remove === "Remove all 2 files from this device too", "one note and one attached file deleted there");
  const filesThere = sayThere(asked([...photos(12), ...numbered(2, "notes/Trash")], 2));
  check(filesThere.title === "12 attached files were deleted in your cloud" && filesThere.remove === "Remove all 14 files from this device too", "only attachments deleted there: title and button");
  check(filesThere.body === "They were in your cloud at the last sync and were deleted there since. They are still on this device. Notes that show them lose them if you remove them.", "only attachments deleted there: body");
  check(filesThere.names === "photo-000.jpg, photo-001.jpg, photo-002.jpg, photo-003.jpg, photo-004.jpg and 7 more" && filesThere.also === "Also deleted there: 2 notes from the trash. The same choice goes for them.", "only attachments deleted there: names and also");
  check(sayThere(asked(photos(1), 2)).body === "It was in your cloud at the last sync and was deleted there since. It is still on this device. Notes that show it lose it if you remove it.", "one attached file deleted there");
  const trashThere = sayThere(asked(numbered(2, "notes/Trash"), 2));
  check(trashThere.title === "2 notes were deleted in your cloud" && trashThere.also === null && trashThere.remove === "Remove 2 from this device too", "only notes from the trash deleted there");
  // A shared group: putting them back is for everyone, removing them is for this device.
  const groupThere = sayThere(asked(numbered(12), 2), { group: "Family" });
  check(groupThere.title === '12 notes of "Family" were deleted in the group' && groupThere.card === "They are still on this device. Choose what should happen.", "group, deleted there: title and card");
  check(groupThere.body === "They were in the group at the last sync and were deleted there since. They are still on this device.", "group, deleted there: body");
  check(groupThere.restore === "Put them back for everyone" && groupThere.remove === "Remove 12 from this device too", "group, deleted there: buttons");
  check(groupThere.status === '12 notes of "Family" were deleted in the group. They are still on this device: choose what should happen with "Review".', "group, deleted there: status");
  const namelessThere = sayThere(asked(numbered(1), 2), { group: "" });
  check(namelessThere.title === "1 note of a shared group was deleted in the group" && namelessThere.restore === "Put it back for everyone", "group without a name, deleted there");
  // What an answer the other way did.
  check(done(there, true, false, 0, true) === "15 notes are back in the cloud.", "15 back in the cloud");
  check(done(asked(numbered(1), 2), true, false, 0, true) === "1 note is back in the cloud.", "1 back in the cloud");
  check(done(asked([...photos(3), ...gone, ...numbered(1, "notes/Trash")], 2), true, false, 0, true) === "15 notes and 4 other files are back in the cloud.", "notes and other files back in the cloud");
  check(done(there, false, false, 0, true) === "Removed 15 notes from this device too. The cloud's trash may still have them.", "15 removed here");
  check(done(asked(numbered(1), 2), false, false, 0, true) === "Removed 1 note from this device too. The cloud's trash may still have it.", "1 removed here");
  check(done(asked(photos(12), 2), false, false, 0, true) === "Removed 12 files from this device too. The cloud's trash may still have them.", "12 files removed here");
  check(done(asked(numbered(12), 2), false, true, 0, true) === "Removed 12 notes from this device too." && done(asked(numbered(12), 2), true, true, 0, true) === "12 notes are back in the group.", "group answers the other way");
  check(done([], false, false, 0, true) === "Nothing was changed: the files you saw do not wait for an answer any more.", "nothing applied the other way");
  check(done(there, true, false, 3, true) === '15 notes are back in the cloud. 3 files still wait: choose again with "Review".', "3 still wait the other way");
  check(done(there, false, true, 1, true) === 'Removed 15 notes from this device too. 1 file still waits: choose again with "Review".', "1 still waits the other way");
  // Two questions about the same notes folder or group: the window shows the one that was clicked.
  const ownThere = { files: there, removed: true }, familyThere = { files: asked(numbered(2), 2), space: "s1", group: "Family", removed: true };
  check(pick([own, ownThere, family, familyThere], ownThere) === ownThere && pick([own, ownThere, family, familyThere], own) === own, "own notes: the question that was clicked");
  check(pick([own, ownThere, family, familyThere], familyThere) === familyThere && pick([own, ownThere, family, familyThere], family) === family, "a group: the question that was clicked");
  check(pick([own, family], ownThere) === own && pick([ownThere], own) === ownThere && pick([family], familyThere) === family, "the clicked question is answered: the first that is left");

  if (failures) { console.error(`${failures} missing-notes check(s) failed.`); process.exit(1); }
  console.log("Missing-notes checks passed: an answer only for what the person saw and the last sync still asked, what the plugin says for notes, attachments, the trash, a folder that is gone and a group, which question the window shows, and the same the other way for files deleted in the cloud");
})().catch((error) => { console.error(error); process.exit(1); });
