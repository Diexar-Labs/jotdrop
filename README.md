<div align="center">

<img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/hero.png" alt="JotDrop, the open-source Google Keep alternative: Keep-style note cards, end-to-end encrypted sync and your own Markdown files" width="820" />

# JotDrop

### Your notes. Yours. Really.

The free, open-source **Google Keep alternative** for **Android**, **Obsidian**, the **web** and **Chrome**, plus a card board for **Joplin**.<br/>
Keep-style note cards, end-to-end encrypted sync and plain Markdown files you own.<br/>
Keep the ease. Lose the lock-in.<br/>
See it in action on [jotdrop.net, the private Google Keep alternative](https://jotdrop.net/).

[**Website**](https://jotdrop.net/) · [**Web app**](https://app.jotdrop.net/) · [**Get it**](#get-jotdrop) · [**Features**](#features) · [**Switch from Keep**](#switch-from-google-keep) · [**JotDrop Cloud**](#jotdrop-cloud) · [**Joplin**](#jotdrop-for-joplin) · [**FAQ**](#faq)

[![License: MIT](https://img.shields.io/badge/License-MIT-f4c458.svg)](LICENSE) [![Obsidian plugin](https://img.shields.io/badge/Obsidian-plugin-14213d)](https://community.obsidian.md/plugins/jotdrop) [![Google Play](https://img.shields.io/badge/Google%20Play-Android-14213d)](https://play.google.com/store/apps/details?id=com.diexar.keepcapture) [![Chrome clipper](https://img.shields.io/badge/Chrome-clipper-14213d)](https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo) [![Joplin plugin](https://img.shields.io/badge/Joplin-plugin-14213d)](https://joplinapp.org/plugins/plugin/net.jotdrop.joplin/) [![Build](https://github.com/Diexar-Labs/jotdrop/actions/workflows/android-build.yml/badge.svg)](https://github.com/Diexar-Labs/jotdrop/actions/workflows/android-build.yml)

</div>

> ### Free forever. No cloud required.
>
> The JotDrop apps (the Android app, the Obsidian and Joplin plugins and the Chrome clipper) are free and will always stay free. No ads for other companies, no trial, no paywall.
>
> You don't need our cloud to sync. Use your own: [Syncthing](https://syncthing.net/) with [Syncthing-Fork](https://github.com/researchxxl/syncthing-android) on Android, Obsidian Sync, iCloud, Dropbox or any folder sync. JotDrop Cloud is simply the easiest option, end-to-end encrypted, with a free plan.

---

## Why JotDrop? The private Google Keep alternative

Google Keep is great for dumping a thought in two seconds. But your notes live on Google's servers, in Google's format, and leaving means exporting. JotDrop is a **privacy-friendly Google Keep alternative** that keeps the fast, friendly cards and gives you back the rest:

- **Your own files, on Android and in Obsidian.** Every note there is a plain Markdown `.md` file in your Obsidian vault or a folder on your phone. Open it in Obsidian, VS Code, Vim or any editor. Back it up any way you like. The web app works from JotDrop Cloud and exports your notes as a ZIP.
- **Private sync, if you want it.** The optional JotDrop Cloud is end-to-end encrypted: your notes are encrypted on your device before they leave, and the server cannot read them. Even on the free plan.
- **Or no cloud at all.** Without JotDrop Cloud there is no account and no server. Sync with Syncthing (Syncthing-Fork on Android), Obsidian Sync, iCloud or any folder sync you already use, or don't sync at all.
- **Free forever.** The apps cost nothing and always will. Only the optional cloud has a paid plan, for people who want more storage.
- **One set of notes, four ways in.** The Android app, the Obsidian plugin and the web app show the same cards, and the Chrome clipper adds to them, through the Obsidian desktop plugin or straight into JotDrop Cloud.
- **Open source.** The apps and the sync server are MIT-licensed and public. Read the code, run it, change it.

## All the little things, in one place

Ideas, to-do lists, links, photos and voice memos land on colorful **Keep-style note cards**, just like you know from Google Keep.

<p align="center">
  <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/board.webp" alt="JotDrop web app, a Google Keep alternative, with colorful note cards, a checklist, a voice memo and a saved video link" width="820" />
</p>

A card shows what matters at a glance: its title and text, ticked tasks with a pen stroke through them, the first photo, a voice memo you can play right there, attached files (a PDF, a spreadsheet) as chips with their name and size, links as little chips that open at once, up to four labels and tags that filter your notes with one tap, a "Due" or "Overdue" badge for reminders and when it last changed. Pinned cards get a strip of tape and float to the top.

## Your notes, your way: Android, Obsidian, web and Chrome

<table>
  <tr>
    <td align="center" width="38%">
      <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/android.webp" alt="JotDrop Android app, a Google Keep alternative for Android, with a two-column grid of note cards" width="260" />
      <br/><b>Android</b>
      <br/><sub>Capture from anywhere: share sheet, voice, photos, reminders.</sub>
    </td>
    <td align="center" width="62%">
      <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/obsidian.webp" alt="JotDrop Google Keep-style card view inside Obsidian, ticking off a checklist" width="480" />
      <br/><b>Obsidian</b>
      <br/><sub>Your cards right inside your vault, desktop and mobile.</sub>
      <br/><br/>
      <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/clipper.webp" alt="JotDrop web clipper for Chrome saving a web page with a selection" width="240" />
      <br/><b>Chrome clipper</b>
      <br/><sub>That tab you meant to save, kept with a little context.</sub>
    </td>
  </tr>
</table>

And the **web app** at [app.jotdrop.net](https://app.jotdrop.net/) puts the same cards in any browser, with JotDrop Cloud.

Android and Obsidian work on their own, without an account. The web app needs JotDrop Cloud, and the Chrome clipper needs either the Obsidian desktop plugin or JotDrop Cloud. Not every feature is everywhere: speech-to-text is Android only, and reminder notifications come from Android and from Obsidian while it runs, not from the web app.

Already on Joplin? [JotDrop for Joplin](#jotdrop-for-joplin) turns the notes you have there into a card board, on Joplin desktop and Android. It is a separate plugin: your notes stay in Joplin and use Joplin's own sync. Connect JotDrop Cloud and notes from the JotDrop app come in too, one way.

## Get JotDrop

| Where | How | Link |
| --- | --- | --- |
| **Obsidian** | Settings → Community plugins → Browse → search **JotDrop** → Install → Enable | [Plugin page](https://community.obsidian.md/plugins/jotdrop) |
| **Android** | Install from Google Play, or download the APK and open it on your phone | [Google Play](https://play.google.com/store/apps/details?id=com.diexar.keepcapture) or [JotDrop 0.28.50 APK](https://github.com/Diexar-Labs/jotdrop/releases/download/v0.28.50/jotdrop.apk) |
| **Web** | Open the web app and sign in with Google, GitHub or email | [app.jotdrop.net](https://app.jotdrop.net/) |
| **Chrome** | One click from the Chrome Web Store; saves to the Obsidian desktop plugin or to JotDrop Cloud | [JotDrop Web Clipper](https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo) |
| **Joplin** | Tools → Options → Plugins → search **JotDrop** → Install; on Android, first Configuration → Plugins → Enable plugin support | [JotDrop for Joplin](https://joplinapp.org/plugins/plugin/net.jotdrop.joplin/) |

Step-by-step instructions for each part are under [Install](#install).

## Features

### Capture

- **Share from any app** on Android: links, text and images become a card. A shared link gets a preview with title, picture and source.
- **Type, dictate or record.** Write a note, use Android's speech recognition, or record a voice memo with one tap, on Android (`.m4a`), in Obsidian (`.webm`) and in the web app.
- **Text from photos (OCR).** Take or pick a photo and turn its text into a note. On Android this happens on your phone; in Obsidian and the web app it runs on your own device too, for English and Dutch.
- **Photo notes.** Add a photo as a card from the camera or the gallery.
- **Attach any file.** Put a PDF, a spreadsheet or any other file on a note: with **Attach file** in the editor or the card menu, by dragging it onto a card in the web app and Obsidian, by pasting a screenshot, or by sharing it to JotDrop from another app on Android and choosing a new note or an existing one. The note shows it as a chip with the name and size.
- **Clip the web.** Save the page you're on with Chrome, including your selected text, tags, color and pin.
- **Import your old notes.** Bring your notes over from Google Keep (Google Takeout), Evernote (`.enex`), Apple Notes and other Markdown exports, with colors, pins, labels, checklists, images and dates where the export has them. See [Switch from Google Keep](#switch-from-google-keep).

### Organize

- **Colors**, eleven of them, each with its name, so you never have to tell them apart by color alone.
- **Labels and #tags.** Labels work like folders in Keep; #tags can also sit in the text. Tap one on a card or in the filter strip to see only those notes.
- **Pin** what matters to the top.
- **Reminders** with a date and time, repeats (daily, weekly on chosen days, monthly, yearly, every N days or weeks, or "the last Friday") and an end date or count. Android notifies you, also after a restart.
- **Archive and trash**, each one tap away and one tap back.
- **Search** across titles, text, labels and tags.
- **Your own order.** Choose "Newest first", or drag cards to where you want them.
- **A menu on every card**: color, labels, archive, move or copy to another folder, delete.
- **Select many** with a long press, then color, label, archive or delete them together.

### Edit

- **Checklists** that you tick right on the card.
- **Photos, voice memos and files** inside a note, with a full-screen photo view, a player and a chip for every other file.
- **Excalidraw drawings** show as a picture on the card in Obsidian. JotDrop uses the picture the Excalidraw plugin saves next to the drawing, or asks the plugin to draw it. It only reads your drawings and never changes them.
- **Ask JotDrop**, an optional AI assistant with your own key: ask about your notes, add to a list, summarize a note or tidy up a draft. In Obsidian, the web app and Android it can also write out a voice memo, read the text on a photo or put a receipt in the Paper drawer, with a file you point at. In the web app, on Android and in Obsidian, "This week" writes a short overview of your week, "Merge with AI" combines two notes that look alike, and "Find duplicates" finds notes that look alike, on your device and without AI. On Android it can also run without a key: "On this phone (no key)" downloads Gemma 4 from Google once and then works on the phone itself. A change to a note waits until you apply it. See [Network use, accounts and payments](#network-use-accounts-and-payments).
- **Markdown help** for headings, lists, links, quotes, code and tables, while the card itself shows clean text without Markdown signs.
- **Saves as you go**, and a note changed elsewhere is never silently overwritten.

### Find it. Undo it.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/find.webp" alt="Searching notes in the JotDrop web app" />
      <br/><sub>The note you can't find, found.</sub>
    </td>
    <td align="center" width="50%">
      <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/readme/timeline.webp" alt="The JotDrop time machine sliding back to an earlier moment" />
      <br/><sub>The version you wish you hadn't changed, back.</sub>
    </td>
  </tr>
</table>

With JotDrop Cloud, the **time machine** shows your notes as they were at an earlier moment. Look around read-only, then restore that moment if you want it back. Every file also has its own version history.

## Switch from Google Keep

Moving from Google Keep to JotDrop takes three steps, and your notes keep their colors, pins, labels, checklists, images and dates. Google prepares the export itself, which [can take from a few minutes to a few days](https://support.google.com/accounts/answer/3024190?hl=en).

1. Go to [takeout.google.com](https://takeout.google.com/), deselect everything, select only **Keep** and export.
2. Download the zip file(s) Google sends you.
3. Import them: in the Android app with **Import from Google Keep** in Settings (a new install also offers it on the first screen), in Obsidian with the command **"Import from Google Keep"** (or Settings → JotDrop → Import from Google Keep), or in the web app with **Import notes**.

Imported on Android, your Keep notes become Markdown files in a folder you choose on your phone. You don't need an account for it, and you open the .zip file the way Google sends it. The date you made a note comes along. The date of the last edit does not, because Android does not let an app set that date on a file, so your cards show when you imported them.

Imported in Obsidian, your Keep notes become Markdown files in your own vault, and with JotDrop Cloud they reach your phone too. Imported in the web app, they go straight to JotDrop Cloud, so check that they fit: the free plan has 250 MB.

### JotDrop vs Google Keep

| | **JotDrop** | **Google Keep** |
| --- | --- | --- |
| Quick note cards with colors, labels, checklists and reminders | Yes | Yes |
| Android app | Yes | Yes |
| End-to-end encrypted sync | Yes, also on the free plan | Not offered |
| Your notes as plain Markdown files | Yes, on Android and in Obsidian | Export only |
| Works without an account | Yes, without the cloud | No |
| Card view inside Obsidian | Yes | No |
| Open source (apps and sync server) | Yes, MIT | No |
| Time machine to restore an earlier moment | Yes, with JotDrop Cloud | No |

Also considering other note apps? The [note app comparison on jotdrop.net](https://jotdrop.net/#why-switch) puts JotDrop next to Apple Notes, Evernote, Notion, OneNote, Joplin, Standard Notes, Notesnook, Simplenote and Bear.

## JotDrop Cloud

JotDrop Cloud is the optional, **end-to-end encrypted note sync** that keeps your notes and attachments the same on your phone, in Obsidian and in the web app. It is built so that we can store your notes without being able to read them.

### Your thoughts. Not our business.

To you, a thought. To us, gibberish.

1. **On your device**, JotDrop encrypts each note and attachment with AES-256-GCM, using keys that only your devices hold.
2. **Our server** stores the encrypted result. It has no key to decrypt it, so the server holds no readable copy, for us, for someone who breaks in or for anyone who asks. That protection covers the server: an unlocked or compromised device can still expose your notes.
3. **Your other devices** download the encrypted file and decrypt it themselves.

The encryption code is in this repository ([`cloud/shared/crypto.mjs`](cloud/shared/crypto.mjs)), next to the server, so anyone can check it. What the server does keep, such as your email address, device names and file sizes and times, and why, is in the [JotDrop Cloud privacy policy](https://app.jotdrop.net/privacy). The website shows it step by step: [end-to-end encrypted notes on jotdrop.net](https://jotdrop.net/#privacy).

### How it works for you

- **Start in a few taps.** On Android, the first screen offers **Continue with Google**. In Obsidian, use the JotDrop Cloud button in the JotDrop view or Settings → JotDrop → Cloud sync. On the web, sign in at [app.jotdrop.net](https://app.jotdrop.net/). You can also use GitHub or an email address with a password.
- **Keep your recovery code.** When you create your cloud you get a recovery code, shown only once. Store it in a password manager. If you lose access to all your signed-in devices, it may be the only way back to your notes.
- **Add devices** by signing in on them, or with a one-time pairing code from a device that is already connected.
- **Extra protection**: add an authenticator app to your account in the web app.
- **Syncs by itself.** Changes go up when you save and come in when you open the app; Android also syncs in the background. You can pause sync, sync now, disconnect a device or revoke one that you lost.
- **Changed in two places?** If you edit the same note on two devices before they sync, JotDrop merges what it safely can and otherwise keeps both versions. The other version shows as its own card with **Resolve now**, where you compare and choose.
- **Big files are fine.** Photos, recordings and other files are uploaded in encrypted pieces and continue after a broken connection. JotDrop checks the size when you attach a file, so a file over your plan's limit is turned away right then, not later during sync. The web app shows how much of your space goes to notes and how much to attachments.
- **Leave whenever you want.** Your local files stay yours. Export everything from the web app, or delete your cloud account in the app.

### Free to start. Yours to keep.

The apps are free and always will be. Pay only when you want more from the cloud.

| | **Free** | **Plus** |
| --- | --- | --- |
| Encrypted cloud storage | 250 MB | 10 GB |
| Devices that sync | 2 | No plan limit |
| Largest synced file | 25 MB | 200 MB |
| Time machine | 30 days | Full available history |
| End-to-end encryption | Included | Included |
| One AI key on all your devices | No | Yes |

250 MB is more than it sounds: 10,000 notes of 5 KB are about 50 MB of text. Photos, encryption and history take extra space. The free plan needs no payment details. When both free devices are in use, signing in on a third asks which one it replaces. If more devices stay signed in when a trial or Plus ends, you choose which 2 keep syncing. Sync goes on hold on the others 7 days later, in both directions, and the notes already on them stay. We email you the date first. JotDrop Plus is bought on the [JotDrop pricing page](https://jotdrop.net/#pricing), where the current prices are.

## Install

### Obsidian plugin (desktop and mobile)

1. Open Obsidian → Settings → Community plugins → **Browse**.
2. Search for **JotDrop**, click **Install**, then **Enable**.
3. Click the JotDrop icon in the left ribbon, or run the command "JotDrop: Open Keep view".

Notes go to the `Mini Notes` folder of your vault; you can choose another folder in the settings.

**JotDrop mentions its own other apps.** The settings list where else JotDrop runs, a new account shows that list once, and the board can show one card about the JotDrop Android app. Close the card and it stays away; with the Android app on your account it does not show. The texts are part of the plugin: nothing is loaded over the internet for them, and there are no ads for other companies.

**Manual install** (offline or pre-release): download `manifest.json`, `main.js` and `styles.css` from the [latest plugin release](https://github.com/Diexar-Labs/jotdrop/releases/tag/0.31.0), put them in `<your-vault>/.obsidian/plugins/jotdrop/` and enable JotDrop under Community plugins.

### Android app

1. Install [JotDrop from Google Play](https://play.google.com/store/apps/details?id=com.diexar.keepcapture), or download the latest [`jotdrop.apk`](https://github.com/Diexar-Labs/jotdrop/releases/latest/download/jotdrop.apk), open the file on your phone and allow installs from this source when Android asks.
2. Open JotDrop. Choose **Continue with Google** for a free JotDrop Cloud, or **Use without cloud** and pick a folder for your notes (for example the vault folder you sync to your computer).
3. From now on, the share menu of every app includes JotDrop.

> **About the signing key:** Up to 0.28.30, GitHub APKs were signed with a key that is published in this repository, so anyone could sign an APK with it. From 0.28.31 on they use a private key (SHA-256 `C4:A1:00:72:D1:EB:98:8E:9E:1D:94:26:D9:03:8D:D9:BD:3F:DB:7C:C4:AB:90:00:3D:ED:F8:7D:FC:4A:43:3A`). On Android 9 and newer, updating is enough: you don't need to reinstall, and the old key can't update the app after that. Android 8 can't switch keys and keeps trusting the old one. Download APKs only from the versioned `Diexar-Labs/jotdrop` release URL above. The Google Play version is signed by Google with a different key, so to switch between the GitHub APK and Google Play, uninstall the app first. Your notes stay in their folder: pick that folder again and sign in to JotDrop Cloud again.

### Web app

Open [app.jotdrop.net](https://app.jotdrop.net/) and sign in. The web app has everything the cards do, plus file uploads, importing, exporting, devices and the time machine. It needs JotDrop Cloud.

### Chrome web clipper

<p align="center">
  <img src="https://raw.githubusercontent.com/Diexar-Labs/jotdrop/main/docs/store/screenshots/1-clip-any-page.png" alt="JotDrop Web Clipper popup on an article, with the selection, tags, color, pin and Save" width="760" />
</p>

The clipper saves to Obsidian, to JotDrop Cloud or to both; you choose under **Where clips go** in its settings (right-click the icon → **Options**).

With Obsidian:

1. Install the JotDrop plugin in Obsidian desktop.
2. Install the [JotDrop Web Clipper](https://chromewebstore.google.com/detail/jotdrop-web-clipper/mkgcicjljogifeaccaclbcoemllmgjfo) from the Chrome Web Store.
3. Click the JotDrop icon on any page and press **Save**. Obsidian opens and creates the card.

That's the whole setup: saving works through Obsidian's own `obsidian://` link, with no token or port.

**With JotDrop Cloud, no Obsidian needed.** In the web app open **Devices & recovery** and create a one-time pairing code. In the clipper settings choose **JotDrop Cloud**, paste the code and pick an unlock passphrase for this browser. Clips are encrypted in the browser and show up in the web app. The clipper counts as one of your cloud devices.

**Optional: Summarize with AI.** In the clipper settings, under **Summarize with AI**, pick Claude, OpenAI, Gemini or OpenRouter, paste your own key, load and pick a model, and choose a passphrase that locks the key in this browser. The popup then shows a **Summarize with AI** button. Only when you press it do the page's title, address and text (at most 30,000 characters) go from your browser straight to that service. JotDrop receives nothing. The summary appears in a box you can edit, and goes into the note when you save, with the line "Summary by <service>, model <model>". The clipper keeps its own key: "Use this key on all my devices" does not reach it. Details are in the [clipper README](chrome-extension/README.md) and its [privacy policy](chrome-extension/privacy-policy.html).

**Optional: background connection.** To save silently without bringing Obsidian to the front, enable the clip server in Obsidian (Settings → JotDrop → Web clipper) and copy the token. In the clipper, open its settings, paste the token under **Obsidian: background connection** and choose **Save and test connection**. The server listens only on `127.0.0.1`, never on your network. If it cannot be reached, the clipper falls back to the direct link, so a clip is never lost.

**Manual ZIP install:** download the ZIP from the [latest clipper release](https://github.com/Diexar-Labs/jotdrop/releases?q=web-clipper-v&expanded=false), extract it to a permanent folder, open `chrome://extensions` (also in Edge and Brave), turn on **Developer mode** and choose **Load unpacked**.

| Problem | Fix |
| --- | --- |
| Obsidian does not open on Save | Open Obsidian desktop once so the `obsidian://` link is registered, then save again. |
| Background connection test fails | Obsidian desktop with the JotDrop plugin and its clip server must be running; copy the token again. |
| Wrong port or token | In the clipper settings open **Obsidian: background connection → Advanced**, correct the port (default 27124) and paste the token again. |
| "Selection too long for direct mode" | Shorten the selection, or use the background connection, which handles much longer quotes. |

### JotDrop for Joplin

<p align="center">
  <img src="https://raw.githubusercontent.com/Diexar-Labs/joplin-plugin-jotdrop/main/images/screenshot-board.png" alt="The JotDrop board in Joplin, showing existing notes as Google Keep-style cards" width="760" />
</p>

Works on Joplin desktop and Joplin for Android.

1. In Joplin, open **Tools > Options > Plugins** (Android: **Configuration > Plugins**, then **Enable plugin support**).
2. Search for **JotDrop** and install it. Restart Joplin if it asks.
3. Desktop: click the board button in the editor toolbar, or **View > Open JotDrop board**. Android: tap the puzzle button at the top and **Open JotDrop board**.

Your existing notes appear as cards, with pins, colors, checklists, reminders and an archive. They stay in Joplin and use Joplin's own sync, so the board needs no account. Want to catch notes on your phone? Connect JotDrop Cloud on Joplin desktop with a pairing code, choose only new notes or everything, and what you make in the JotDrop app comes in as ordinary Joplin notes. It goes one way, and whatever you changed in Joplin stays as you left it. On iPhone and iPad, Joplin only allows the plugins it recommends itself, so JotDrop is not available there. Details are in the [JotDrop for Joplin repository](https://github.com/Diexar-Labs/joplin-plugin-jotdrop).

### Staying up to date

- **Obsidian:** a plugin from Community plugins updates with one click when Obsidian shows "Update available". For a manual install, [BRAT](https://github.com/TfTHacker/obsidian42-brat) with `Diexar-Labs/jotdrop` keeps it current.
- **Android:** the [Google Play version](https://play.google.com/store/apps/details?id=com.diexar.keepcapture) updates by itself. An APK from GitHub does not, but [Obtainium](https://github.com/ImranR98/Obtainium) can: add `https://github.com/Diexar-Labs/jotdrop`, use only releases tagged `v*` and the `jotdrop.apk` asset.
- **Chrome:** the store version updates automatically.
- **Everyone:** on this repository, choose **Watch → Custom → Releases** to hear about every new version.

## Syncing without JotDrop Cloud

JotDrop Cloud is optional. The Android app and the Obsidian plugin work with plain files, so any tool that syncs a folder keeps your phone and computer in step, and JotDrop needs nothing else. Point it at the same notes folder on every device.

**Syncthing: free, private and direct.** [Syncthing](https://syncthing.net/) syncs your devices with each other, without any server in between. A popular free setup:

1. On your computer, install Syncthing and share your Obsidian vault folder.
2. On Android, install [Syncthing-Fork](https://github.com/researchxxl/syncthing-android) and accept the shared folder.
3. In the JotDrop Android app, choose **Use without cloud** and pick that same folder.

A note you jot on your phone then shows up in Obsidian within seconds, and the other way round.

**Other options:** Obsidian Sync, iCloud, Dropbox, OneDrive or anything else that syncs a folder. Use one sync system per folder, though, not JotDrop Cloud and another one on the same notes.

With Syncthing, turn on **File Versioning** (Simple Versioning is fine) for the shared folder on every device. Deleted and overwritten files are then kept in `.stversions/`, so a mistake can always be undone.

## How it works

JotDrop is deliberately simple plumbing:

- Each note is a Markdown file in `<vault>/Mini Notes/` (the folder is configurable).
- Photos, voice memos and link-preview pictures go to an attachments folder you choose, by default `.attachments` inside the notes folder. Use the same setting in the plugin and the app.
- Color, labels, pin, reminder and order live in the frontmatter at the top, so any editor can read them:

  ```markdown
  ---
  color: yellow
  jotdrop_labels: [Personal]
  pinned: true
  reminder: 2026-11-02T09:00
  reminder_repeat: weekly:1,3
  ---

  A few good things
  - [ ] Coffee beans
  - [x] Fresh bread
  ```

- The Android app, the plugin and the web app never need to talk to each other: they meet in the files. Anything else that can write to the folder (a script, a Shortcuts automation) can add notes too.
- A shared link first becomes a card right away; JotDrop then fetches the page's preview and adds it, without overwriting what you typed in the meantime.

### Network use, accounts and payments

Without JotDrop Cloud, the Obsidian plugin goes online only for these things:

- It fetches the web page of a link you save, to build the preview card.
- The first time you use "Text from photo", it asks before downloading the English and Dutch language data (about 6 MB) once from the [`ocr-data-1` release](https://github.com/Diexar-Labs/jotdrop/releases/tag/ocr-data-1), checks it against a fixed SHA-256 and keeps it in the plugin folder. The recognition itself runs on your device, and your photos never leave it. "Read photo with AI" is a separate choice that does send the photo, see the next point.
- Ask JotDrop, the AI assistant, once you turn it on in the settings and send a request. Your request, and the notes listed under "What goes along", go straight from your device to the AI service you picked: Claude, OpenAI, Gemini, OpenRouter, or an OpenAI-compatible address such as Ollama or LM Studio on your own computer. You use your own API key, and no JotDrop server sits in between. In the web app, on Android and in Obsidian, "This week" sends a short digest instead of the notes: the title, the first line, the open checklist items, the time of the last change, the reminder and the expiry date of each note it picks, which you see first and can take off. "Merge with AI" sends the two notes you chose, in full. "Find duplicates" compares your notes on your device, without AI, and sends nothing; its "Keep both" list stays on that device and does not sync. The key stays on this device, outside your vault and outside the plugin's `data.json`, unless you switch on "Use this key on all my devices" (see JotDrop Cloud below). The service handles your request under its own terms, and a paid service bills you for what you use. Some services may use what you send, files included, to improve their products, Google for example on the free tier of the Gemini API outside the EEA, Switzerland and the UK, so read the terms of the one you pick. Ask JotDrop makes new notes at once and changes an existing note only after you apply the change. It cannot delete, archive or share notes.
- A photo, PDF or recording of a note goes along only when you point at it: you tick it under "What goes along", or you pick "Transcribe with AI", "Read photo with AI" or "Receipt to Paper drawer…" on its card. You see the file's name and size before you send. The plugin makes a photo smaller on your device first and sends it as a JPEG; a PDF or recording goes as it is. OpenAI writes out a recording on its own transcription address, with its own model. For a model that cannot read PDFs itself, OpenRouter turns the PDF into text with a service of its own. A receipt changes the note only after you select Apply, so check what the AI read. A photo or recording can hold other people's details, so only send what you may share.

If you sign in to the optional JotDrop Cloud, the plugin also connects to `app.jotdrop.net` to sign in and to sync your notes and attachments, encrypted on your device first. With JotDrop Plus you can switch on "Use this key on all my devices" for Ask JotDrop. The plugin then seals the AI service, key and model, and your own address if you use one, with your workspace key, and sends only that sealed copy to `app.jotdrop.net`, which cannot open it. Your other devices offer the key, and use it after you agree. The plugin checks for a shared key when you open the Ask JotDrop settings, when you open Ask JotDrop without a key, and about once a day after a sync while it uses a shared key. The cloud needs an account. Its free plan needs no payment details; JotDrop Plus is a paid plan, bought on the website.

On Android, text recognition in photos runs on your phone. The Google Play version uses Google's ML Kit, which sends technical diagnostics to Google, as the [Android privacy policy](docs/android-privacy-policy.md) explains. The APK on GitHub uses the open source PaddleOCR instead, which sends nothing. It has none of Google's closed parts (ML Kit and Google Play services): a document is scanned with your phone's own camera app, Google sign-in opens in your browser, and it reads Latin letters only (the Google Play version also reads Chinese and Hindi). Both versions have LiteRT-LM, Google's open source library that runs Gemma if you choose AI on your phone.

## FAQ

**Can JotDrop staff read my cloud notes?**
No. We don't hold the key that decrypts your notes and attachments; the server stores only the encrypted result. It does see account details such as your email address, your devices and the size and time of your files.

**What if I lose my password or recovery code?**
Resetting your login and opening your encrypted notes are two different things. A password reset gets you into your account; your notes open on a device that is still signed in, or with your recovery code. Keep that code somewhere safe outside JotDrop.

**Does JotDrop see what I ask Ask JotDrop?**
No. Your request and the notes that go along travel from your device straight to the AI service you picked, with your own key. With a local model such as Ollama on your own computer, they stay on that computer.

**Does JotDrop see my AI key?**
No, unless you turn on "Use this key on all my devices", which is part of JotDrop Plus. Your device then seals the key with your workspace key and sends only that sealed copy to JotDrop Cloud, which cannot open it. Your other devices offer the key, and use it after you agree. Whoever gets into your workspace can use the key, so set a spending limit with your AI service. The web app, Android and the Obsidian plugin can do this; the Joplin plugin cannot.

**Can Ask JotDrop read my photos, PDFs and voice memos?**
Yes, in Obsidian, the web app and Android, but only a file you point at. Ask JotDrop never picks a file by itself, and a plain question about a note leaves its files at home. What a service can read differs: Claude reads photos and PDFs but cannot listen to recordings, Gemini and OpenAI can write out a recording, and a local model may or may not read photos. When a service cannot read a file, Ask JotDrop tells you before anything is sent. Drawings from the drawing editor do not go along. Joplin on the desktop can send files too; Joplin for Android cannot.

**Can Ask JotDrop work without a key?**
Yes, on Android. Choose "On this phone (no key)" in the Ask JotDrop settings. JotDrop downloads Gemma 4 from Google once, straight from Hugging Face (2.6 GB for E2B, 3.7 GB for E4B), and after that your notes, photos and voice memos stay on your phone. It can make a note when you ask, summarize, rewrite, make a checklist, read a photo or a receipt and write out a recording of up to 5 minutes. "This week" and "Merge with AI" need an AI service with a key. The phone needs at least 6 GB of memory, and a small model can get things wrong, so check what it made. The [Android privacy policy](docs/android-privacy-policy.md) explains the download.

**Does Find duplicates send my notes anywhere?**
No. Find duplicates compares your notes on your device, without AI, in the web app, on Android and in Obsidian. Only "Merge with AI", which you start yourself for one pair, sends those two notes to your AI service. In Obsidian the pairs you keep with "Keep both" are remembered on that computer only, outside your vault, and they do not sync.

**Is my local notes folder encrypted too?**
Not by JotDrop. Local notes are readable Markdown files, which is the point. Use your device's encryption and screen lock.

**Can I use JotDrop Cloud and Obsidian Sync together?**
Yes, as long as they don't sync the same notes. In Obsidian, open Settings > Sync > Excluded folders and exclude your JotDrop notes folder, and your attachments folder if it is somewhere else. Do this on every device: Obsidian Sync keeps excluded folders per device. JotDrop checks this before every sync and stops while Obsidian Sync still includes a JotDrop folder.

**Are photos, voice memos and files encrypted as well?**
Yes. Attachments synced with JotDrop Cloud are encrypted on your device like notes.

**Can I attach a PDF or another file to a note?**
Yes, in the Android app, Obsidian and the web app. Use **Attach file**, drag a file onto a card (web app and Obsidian on a computer), or share it to JotDrop from another app on Android. A file stays inside your plan's limit per file: 25 MB on Free, 200 MB on Plus. In Joplin you attach files the Joplin way, and the card shows them as chips.

**Does the Chrome clipper work without Obsidian?**
Yes. Choose JotDrop Cloud in its settings and clips go, encrypted, straight into your cloud and the web app. With Obsidian, the desktop plugin creates the card.

**Can the Chrome clipper summarize a page?**
Yes, with your own key for Claude, OpenAI, Gemini or OpenRouter. It is off until you set it up. The page text goes to that service only when you press **Summarize with AI**, and you can edit the summary before you save. JotDrop charges nothing for it; your AI service may.

**Will every saved link get a picture?**
Not always. The website has to offer a preview picture and allow it to load.

**Can the time machine bring everything back?**
It can restore the versions that are still stored under your plan: 30 days on Free, the full available history on Plus. Restoring creates new versions, so it can be undone too.

## Known issues

**Deleting many notes while a Syncthing device is offline.** If you delete a lot of notes at once while another device running Syncthing is offline, that device can bring them back when it reconnects. That is how Syncthing reconciles, not something JotDrop does. Keep Syncthing running on every device while you delete many notes, and turn on File Versioning so nothing is ever lost. JotDrop Cloud does not have this problem.

## Languages

English and Dutch. Spanish, German, French and Italian are ready for translators in [`src/i18n.ts`](src/i18n.ts) and [`android/app/src/main/res/`](android/app/src/main/res/). Translations are very welcome.

## Roadmap

- [x] Card grid in Obsidian, Android app and web app
- [x] Share to JotDrop, text from photos, voice-to-text and voice memos
- [x] Link previews, checklists, labels, #tags and colors
- [x] Reminders with repeats
- [x] Chrome web clipper
- [x] Import from Google Keep, Evernote and Apple Notes
- [x] Listed in the official Obsidian community plugins
- [x] End-to-end encrypted JotDrop Cloud with a web app and a time machine
- [x] The same cards and card features in the Android app, Obsidian and the web app
- [x] JotDrop for Joplin: a card board on Joplin desktop and Android
- [x] JotDrop for Joplin: notes from the JotDrop app through JotDrop Cloud, one way
- [x] JotDrop on Google Play for everyone
- [x] Attach any file to a note, in every app
- [ ] Light and dark choice in the Android app
- [ ] iOS share extension
- [ ] Firefox and Edge clipper

## Contributing

This is a project shared in the open. PRs are welcome for:

- **Translations**: add strings to `src/i18n.ts` and the matching `android/app/src/main/res/values-*/strings.xml`.
- **Bug fixes**
- **Small features** that keep JotDrop simple.

For bigger ideas, open an issue first to talk about it.

## Contact

- Bugs and ideas: [open an issue](https://github.com/Diexar-Labs/jotdrop/issues/new/choose). Issues are public, so never paste passwords, recovery codes or private notes.
- Your JotDrop Cloud account, your data or JotDrop Plus: hello@jotdrop.net

## Build from source

**Plugin**

```bash
npm install
npm run build
# main.js, manifest.json and styles.css end up in the repository root
```

**Android** (JDK 17, Android SDK 34; the Gradle wrapper pins Gradle 8.7)

```bash
npm run android:release
# APK at android/app/build/outputs/apk/open/release/app-open-release.apk
npm run android:verify -- android/app/build/outputs/apk/open/release/app-open-release.apk
npm run android:install -- android/app/build/outputs/apk/open/release/app-open-release.apk
```

Always use the optimized release build: debug APKs are disabled because Compose debug builds scroll too slowly. `npm run android:test-release` builds the same optimized variant for local testing; `android:release` requires a clean checkout at `origin/main`.

**Cloud server and web app** live in [`cloud/`](cloud/). `npm run check:cloud` runs their tests.

## Credits

Built by [Diexar Labs](https://github.com/Diexar-Labs) with [Obsidian's plugin API](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin), [Jetpack Compose](https://developer.android.com/jetpack/compose), Google's [ML Kit Text Recognition](https://developers.google.com/ml-kit/vision/text-recognition), [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) with [ONNX Runtime](https://github.com/microsoft/onnxruntime) and [Tesseract.js](https://github.com/naptha/tesseract.js). Inspired by Google Keep (the good parts) and by the belief that your notes belong to you.

The sample video card shows *Big Buck Bunny* by the Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), used without endorsement.

## License

[MIT](LICENSE): do whatever you want with it.
