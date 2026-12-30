const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
const source = name => fs.readFileSync(path.join(root, 'kotlin', 'com', 'diexar', 'keepcapture', name + '.kt'), 'utf8');
const list = source('NotesListActivity');
const service = source('VoiceMemoRecordingService');
const storage = source('Storage');
const drawer = source('JotDropNavigation');

assert(!list.includes('recorder.discard()'), 'Backgrounding must not discard recordings');
assert(list.includes('VoiceMemoRecordingService.recording'), 'Activity recreation must reuse recording state');
assert(list.includes('VoiceMemoRecordingService.pending'), 'Pending audio must survive activity recreation');
assert(!list.includes('memo.file.delete()'), 'A failed vault save must keep the recording');
assert(service.indexOf('startForeground(') < service.indexOf('media.start()'), 'Promote service before starting the microphone');
assert(service.includes('File(noBackupFilesDir,'), 'Pending audio must be durable but excluded from system backups');
assert(service.includes('context.noBackupFilesDir.canonicalFile'), 'Recovery must use the same no-backup folder');
const memoSave = list.slice(list.indexOf('private fun saveMemo('), list.indexOf('private fun discardPendingMemo()'));
assert(!memoSave.includes('lifecycleScope'), 'Activity destruction must not cancel memo-save cleanup');
assert(memoSave.includes('VoiceMemoSave.save('), 'Memo saves must use the shared save owner');
assert(list.includes('VoiceMemoSave.saving'), 'Saving state must survive Activity recreation');
const memoDialog = list.slice(list.indexOf('pendingMemo?.let'), list.indexOf('if (labelManagerOpen)'));
assert(memoDialog.includes('onOpenSettings'), 'A failed vault save must allow settings without discarding audio');
assert(service.includes('.putString(PENDING_FILE'), 'Persist finalized recording recovery');
assert(service.includes('START_NOT_STICKY'), 'Do not restart a killed microphone without user input');
assert(!source('VoiceMemoRecorder').includes('CountDownLatch'), 'Never block the service main looper');
assert(storage.includes('strict = true'), 'Metadata management must reject unreadable folders');
assert(storage.indexOf('val verified = readNote') < storage.indexOf('if (!sourceDoc.delete())'), 'Verify a move before deleting its source');
assert(storage.includes('"/Trash"'), 'Attachment refcounts must include Trash');
assert(storage.includes('FrontmatterWriter.applyLabels(current, labels)'), 'Label edits preserve the latest body and leave tags untouched');
const drawerBinding = list.slice(list.indexOf('JotDropDrawer('), list.indexOf('onManageLabels ='));
assert(!drawerBinding.includes('allTagsAlpha'), 'The drawer must not contain the tag list');
const labelDiscovery = storage.slice(storage.indexOf('private suspend fun listLabels('), storage.indexOf('private fun saveLabels('));
assert(!labelDiscovery.includes('.meta.tags'), 'Do not discover collections from tags');
assert(labelDiscovery.includes('.meta.labels'), 'Only dedicated collection memberships belong in the drawer');
assert(!source('EditorActivity').includes('suggestions = Storage.getLabels(context)'), 'Labels must not become tag suggestions');
assert(drawer.includes('LabelManagerSheet') && drawer.includes('LabelAssignmentSheet'), 'Label creation and assignment must both be reachable');
const assignment = drawer.slice(drawer.indexOf('internal fun LabelAssignmentSheet'));
assert(assignment.includes('TriStateCheckbox'), 'Labels need checked and mixed membership, not a blind add button');
assert(assignment.includes('OutlinedTextField'), 'The assignment picker must support label search');
assert(assignment.includes('Storage.addLabel'), 'Create labels inline without leaving the note');
assert(source('EditorActivity').includes('LabelAssignmentSheet('), 'Individual notes need a direct labels picker');
const editor = source('EditorActivity');
const editorBody = editor.slice(editor.indexOf('private fun EditorBody('), editor.indexOf('private fun EditorNavHeader('));
for (const name of ['google', 'github']) assert(list.includes(`ProviderButton("${name}", stringResource(R.string.welcome_${name})`), `The welcome screen must offer ${name}`);
// Back arrow + 6 buttons of 48dp fit on a 360dp phone; a seventh slides over the back arrow, unless the bar
// drops to the buttons' own 40dp below 400dp (Attach file got its own button next to the photo button, 12 Nov 2026).
const editorActions = editor.slice(editor.indexOf('actions = {', editor.indexOf('geen titel')), editor.indexOf('R.string.action_save)', editor.indexOf('geen titel')));
const editorButtons = (editorActions.match(/IconButton\(/g) || []).length;
assert(editorButtons <= 7, 'The editor bar must not hold more than 7 buttons, or they cover the back arrow');
assert(editorButtons <= 6 || /LocalMinimumInteractiveComponentEnforcement provides \(LocalConfiguration\.current\.screenWidthDp >= 400\)/.test(editor), 'Seven editor buttons need the 40dp bar on phones narrower than 400dp');
assert(editorActions.includes('pickFilesLauncher.launch(arrayOf("*/*"))') && !/DropdownMenuItem\([^]*?action_attach_file/.test(editorActions), 'Attach file is its own button in the editor bar, not an item in the photo menu');
for (const name of ['action_color', 'action_link']) assert.match(editorActions, new RegExp(`DropdownMenuItem\\([^]*?R\\.string\\.${name}`), `${name} must stay reachable in the More menu`);
assert(editor.includes('mutableStateOf(initialUri == null)'), 'New notes must remain directly editable');
assert.match(editor, /bodyText = TextFieldValue\(loadedBody\)\s+bodyEditing = false/, 'Navigation must reset the link reading view');
assert(editorBody.includes('renderPreviewAnnotated(value.text, foreground, underlineLinks = false)'), 'Reuse the renderer with calm editor styling without changing the source body');
assert(list.includes('underlineLinks: Boolean = true'), 'Keep the existing list-card link styling by default');
assert.equal((list.match(/if \(underlineLinks\) TextDecoration.Underline else TextDecoration.None/g) || []).length, 2, 'Web and wiki link styles must both respect the reading style');
assert(editorBody.includes('val previewLinks = preview.getStringAnnotations("URL", 0, preview.length)'), 'Detect link bodies using actual renderer annotations');
assert(editorBody.includes('!bodyEditing && previewLinks.isNotEmpty()'), 'Only link bodies should enter reading view');
assert(editorBody.includes('TextButton(onClick = onEditBody)'), 'Reading view must have an accessible edit action');
assert(editorBody.includes('CustomAccessibilityAction('), 'Screen readers must be able to open individual preview links');
assert(editorBody.includes('Intent(Intent.ACTION_VIEW, Uri.parse(url))'), 'Link labels must open their annotated destination');
assert.match(editorBody, /TextField\(\s+value = value,\s+onValueChange = onValueChange/, 'Editing must retain the original Markdown value');
assert.equal((editor.match(/bodyText = (?:bodyText\.text|savedBody),/g) || []).length, 4, 'All save paths must persist raw Markdown, never the preview');
// Issue #169: going to the background saves the note, so swiping the app away loses nothing. Not when the phone
// turns or the editor closes, and an editor that stays open takes the written body for its next save.
const leaveSave = editor.slice(editor.indexOf('fun saveOnLeave('), editor.indexOf('BackHandler(enabled = true)'));
assert(leaveSave.includes('LifecycleEventEffect(Lifecycle.Event.ON_PAUSE, LocalLifecycleOwner.current) { saveOnLeave() }'), 'The editor must save when it goes to the background');
assert(editor.includes('import androidx.compose.ui.platform.LocalLifecycleOwner') && !editor.includes('import androidx.lifecycle.compose.LocalLifecycleOwner'), 'The lifecycle comes from Compose UI: the lifecycle library one is not provided here and crashes the editor');
assert(leaveSave.includes('!toBackground() ||') && editor.includes('toBackground = { !isChangingConfigurations && !isFinishing }'), 'Turning the phone or closing the editor is no going to the background');
assert(leaveSave.includes('onWritten = { bodyHash -> loadedBodyHash = bodyHash }') && leaveSave.includes('closeWhenClean = false'), 'The editor stays open after that save and remembers what it wrote');
// Android keeps the editor's state when it goes out of sight; the save on the way can finish after that. An editor
// brought back from that state looks at the file once, and a new note finds its file again: no second note, no conflict.
const restoreCheck = editor.slice(editor.indexOf('LifecycleEventEffect(Lifecycle.Event.ON_PAUSE'), editor.indexOf('BackHandler(enabled = true)'));
assert(restoreCheck.includes('if (!restored || !loaded || loadError != null) return@LaunchedEffect') && restoreCheck.includes('EditorPrefs.savedOnLeave(context, newNoteKey)') && restoreCheck.includes('onFile != editorBodyHash(shown)'), 'A restored editor must check its note against the file once');
assert(leaveSave.includes('EditorPrefs.setSavedOnLeave(context, newNoteKey, newUri.toString())') && editor.includes('restored = savedInstanceState != null'), 'A new note saved on the way out must be findable after a restore');
assert(editor.slice(editor.indexOf('fun closeWithSaveIfNeeded('), editor.indexOf('writeBody(finishedBody().withoutEmptyPair()', editor.indexOf('fun closeWithSaveIfNeeded('))).includes('if (saving) return'), 'Back must wait for a running save, or a new note is made twice');
// After Android closed the app the emoji font comes in later than the note. A text field that is not placed again then
// takes the first tap for its very first place, and what you type lands in front of the note. The whole editor is placed
// again and not one field, so the title is right as well as the text, and so is a field that comes later.
assert(editor.includes('Box(modifier = Modifier.fillMaxSize().background(brush = editorBrush).placedAgainWithEmojiFont()) {'), 'The whole editor must be placed again when the emoji font comes in');
const placedAgain = editor.slice(editor.indexOf('fun Modifier.placedAgainWithEmojiFont()'), editor.indexOf('private fun EditorBody('));
assert(/layout\(editor\.width, editor\.height\) \{[^}]*\btext\.hasStaleResolvedFonts\r?\n[^}]*editor\.place\(0, 0\)/.test(placedAgain), 'The font is read while placing, or nothing is placed again');
// The cloud screen too: the email address you typed comes back, and a letter in front of it sends the code to someone else.
const cloudContent = source('CloudActivity').slice(source('CloudActivity').indexOf('setContent {'), source('CloudActivity').indexOf('companion object'));
assert(cloudContent.indexOf('.placedAgainWithEmojiFont()) {') >= 0 && ['ConflictScreen(', 'ShareNoteScreen(', 'CloudScreen('].every(name => cloudContent.indexOf(name) > cloudContent.indexOf('.placedAgainWithEmojiFont()) {')), 'Every page of the cloud screen must be placed again when the emoji font comes in');
for (const name of ['insertOcrAndEmbed', 'toggleOrInsertChecklist', 'insertText']) {
  const start = editor.indexOf(`fun ${name}(`);
  const end = editor.indexOf('\n    fun ', start + 1);
  assert(editor.slice(start, end < 0 ? undefined : end).includes('bodyEditing = true'), `${name} must reveal edits in the raw editor`);
}
assert.match(editor, /writeBody\(TextFieldValue\(\s+text = newText,[\s\S]*?bodyEditing = true/, 'Inserted wiki links must enter editing mode');
// Undo and Redo (design checklists-77-v2, 4.7): every change of the body and the title goes through one place, which
// puts it on the note's undo stack. A writer next to it would change the note behind the stack's back, and Undo would
// then drop every step. Loading a note is the one other writer: it takes the note's own stack, or starts a new one.
const writeBody = editor.slice(editor.indexOf('fun writeBody('), editor.indexOf('fun writeTitle('));
assert(writeBody.includes('history.record(EditField.BODY,') && writeBody.includes('staleBody.settle(fieldText, next.text)') && writeBody.includes('bodyText = next'), 'writeBody must record the change, settle the keyboard and write the body');
assert.equal((editor.match(/\bbodyText = (?!(?:bodyText\.text|savedBody),)/g) || []).length, 2, 'The body is written in writeBody and when a note is loaded, nowhere else');
// The capital of a list item waits until the caret leaves its line (itemCapital): changing the text under a keyboard that
// is typing costs letters on a Samsung. Whatever is no typing starts from the body with that capital, so it cannot get
// lost: only the field's own changes, their writer and Undo (which finishes the item first) read the body as it is.
assert.equal((editor.match(/val current = bodyText\r?\n/g) || []).length, 3, 'A change that is no typing starts from finishedBody()');
assert(!/writeBody\(bodyText\b/.test(editor), 'Saving and leaving the body start from finishedBody()');
// Changing the field while the app goes away crashed it with FUTO Keyboard: the finished body goes to the file only, and
// whatever compares the file with the editor after that takes the finished body too.
const leaving = editor.slice(editor.indexOf('fun saveOnLeave('), editor.indexOf('LifecycleEventEffect(Lifecycle.Event.ON_PAUSE'));
assert(leaving.includes('val savedBody = finishedBody().withoutEmptyPair().text') && leaving.includes('bodyText = savedBody,') && leaving.includes('originalBody = savedBody') && !/\bwrite(?:Body|OnScreen)\(/.test(leaving), 'Going to the background saves the finished body and leaves the field alone');
assert(restoreCheck.includes('val shownBody = finishedBody().withoutEmptyPair().text'), 'A restored editor compares the finished body with the file');
assert(writeBody.includes('history.retype(bodyText.text, current.text)'), 'Undo must know the capital as typed, or it drops every step');
assert(/capitalAt = -1\r?\n\s+bodyText = TextFieldValue\(loadedBody\)/.test(editor), 'A letter of the note before must not wait in a loaded note');
const writeTitle = editor.slice(editor.indexOf('fun writeTitle('), editor.indexOf('fun stepHistory('));
assert(writeTitle.includes('history.record(EditField.TITLE,') && writeTitle.includes('titleText = next'), 'writeTitle must record the change and write the title');
assert.equal((editor.match(/\btitleText = /g) || []).length, 2, 'The title is written in writeTitle and when a note is loaded, nowhere else');
assert(!/\bstaleBody\.settle\(/.test(editor.replace(writeBody, '')), 'Only writeBody settles the keyboard: every other writer goes through it');
const loadNote = editor.slice(editor.indexOf('suspend fun loadInto('), editor.indexOf('fun resolveParked('));
assert(loadNote.includes('history = EditHistories.of(uriString, loadedTitle, loadedBody)'), 'A loaded note takes its own undo stack, and only when it is as that stack left it');
assert.equal((editor.match(/historySaved\(/g) || []).length, 6, 'All four save paths, and the editor that finds its note saved, must tell the undo stack how the note is read back');
// The swipe over the editor to the next note is gone (4.6); the only sideways drag left is the one that takes the strip away.
assert(!editor.includes('onSwipeNavigate'), 'A swipe over the editor must not go to another note');
assert.equal((editor.match(/detectHorizontalDragGestures\(/g) || []).length, 1, 'The strip is the only thing in the editor that takes a sideways swipe');
// Undo and Redo stand at the start of every bar, outside what scrolls (4.4).
const formatBar = source('FormatBar');
assert.equal((formatBar.match(/lead = \{ UndoRedoButtons\(steps, foreground\) \}/g) || []).length, 2, 'The formatting bar and the table bar both start with Undo and Redo');
// Only the caret in the body or in a table has a bar (design checklists-77-v3, 3.3): a note that is only read keeps its
// whole height, and no bar holds only the two buttons. Once the caret came into the note in this visit, or the note
// changed without one, the two stand in a block over the note wherever no bar is: with the caret in the title, among
// the tags or nowhere. Another note starts without it.
assert(!formatBar.includes('UndoBar') && !editor.includes('UndoBar'), 'No bar holds only the two buttons: without the full bar they are in the block');
assert(formatBar.includes('internal fun UndoBlock(') && editor.includes('if (undoBlock) UndoBlock(steps, fg, bg, Modifier.align(Alignment.BottomEnd)'), 'Without a bar the two buttons lie over the note, at its end');
assert(/val barCaret = bodyFocused \|\| cellFocus != null\r?\n/.test(editor), 'The caret in the body or in a cell of a table has a bar; the caret in the title has none');
assert(editor.includes('val undoBlock = undoInSight && !barCaret && caretSettled && (canUndo || canRedo)'), 'The block is there where no bar is, only while there is a step');
assert(writeBody.includes('if (kind == EditKind.STEP) undoInSight = true'), 'A step made without a caret in the note brings Undo in sight');
assert.equal((editor.match(/undoInSight = true/g) || []).length, 4, 'Undo comes in sight with a step, and with the caret in the body, a cell or the title');
assert(loadNote.includes('undoInSight = false'), 'Another note starts without the block');
assert.equal((editor.match(/undoInSight = false/g) || []).length, 1, 'Only loading a note takes Undo out of sight again: the block stays when the caret goes from the text or the title to the tags');
// A change can take the caret's own field away while the caret goes on to another one (the cell next to a row that went,
// a task ticked with the caret in it): the block waits for that, so it does not flash in between. It does not wait for
// the caret in the title, and it is there when a field went and the caret went nowhere (a table that is deleted).
assert(/LaunchedEffect\(barCaret, titleFocused\) \{\s+if \(barCaret\) \{\s+caretSettled = false\s+return@LaunchedEffect\s+\}\s+if \(!titleFocused\) \{\s+delay\(CARET_SETTLES_MS\)\s+while \(tableFocus != null\) delay\(50\)\s+\}\s+caretSettled = true\s+\}/.test(editor), 'The block waits until the caret has left the body and the tables, unless the caret is in the title');
// The block lies over the note's bottom corner, where a title with the caret can stand (an image above it, the keyboard
// open). It would cover what is typed there: the title then goes up until it is clear of the block.
assert(editor.includes('val blockRoom = with(density) { roomUnder.toPx() }') && /if \(titleHasCaret && blockRoom > 0f && titleSize != IntSize\.Zero\) \{\s+titleView\.bringIntoView\(Rect\(0f, 0f, titleSize\.width\.toFloat\(\), titleSize\.height \+ blockRoom\)\)/.test(editor), 'A title with the caret goes up until it stands clear of the block');
assert(storage.includes('LabelNames.applyChanges(meta.labels, added, removed)'), 'Only user-toggled memberships may change');
assert(drawer.includes('Storage.addLabel(context, normalized)'), 'Creation must merge a fresh label registry under the write mutex');
assert(storage.includes('private fun saveLabels('), 'Callers must not overwrite label snapshots without coordination');
assert.match(storage, /suspend fun addLabel\([^\n]+noteWriteMutex\.withLock/);
// The scan itself runs outside the mutex (check-android-startup.cjs); the registry merge and save stay inside it.
const refreshOp = storage.slice(storage.indexOf('suspend fun refreshLabels('), storage.indexOf('fun setExpires('));
const lockedRefresh = refreshOp.slice(refreshOp.indexOf('noteWriteMutex.withLock'));
// getLabels also shows what the last scan saw on notes (with JotDrop Cloud); the registry alone is labelRegister.
assert(lockedRefresh.includes('labelRegister(context)') && lockedRefresh.includes('saveLabels(context, labels)'), 'Discovery must merge into a fresh registry read under the write mutex');
assert(storage.includes('saveLabels(context, labelRegister(context) + label)'), 'Creation must read the registry inside the locked operation');
assert(list.includes('Storage.refreshLabels('), 'Discovery must use the coordinated registry operation');
const restoreAction = list.slice(list.indexOf('val toRestore ='), list.indexOf('onDelete = { showBulkDeleteDialog'));
assert(restoreAction.includes('ReminderScheduler.rescheduleAll(context)'), 'Restore must schedule Notes even while Archive or Trash is displayed');
assert(list.includes('LabelNames.matchesSelection(note.meta.allTags, selectedTags)'), 'Tag filtering must match label case-folding');
// First run: only people who came through the welcome screen get the short tour, never someone updating.
const tutorial = source(path.join('ui', 'FirstRunTutorial'));
const vaultPicked = list.slice(list.indexOf('private val pickVaultLauncher'), list.indexOf('private fun startWelcome('));
assert(vaultPicked.includes('Storage.setTutorialPending(this, true)'), 'Choosing a folder on the welcome screen must start the tour');
assert.equal((list.match(/setTutorialPending\([^)]*true\)/g) || []).length, 1, 'The welcome screen must be the only way into the tour, or people updating would get it');
// Welcome (PB 51652 #9): first only the folder, then one screen with the cloud choice; the form after it does not offer Google or GitHub again.
const welcomeFolder = list.slice(list.indexOf('private fun WelcomeState('), list.indexOf('private fun WelcomeCloudChoice('));
assert(welcomeFolder.includes('R.string.welcome_choose_folder') && !welcomeFolder.includes('ProviderButton(') && !welcomeFolder.includes('R.string.welcome_local'), 'The first welcome screen must only ask for the folder');
const welcomeChoice = list.slice(list.indexOf('private fun WelcomeCloudChoice('), list.indexOf('private fun formatTimestamp('));
const choiceOrder = ['onChoice("signup")', 'onChoice("signin")', 'onChoice("google")', 'onChoice("github")', 'onChoice(null)'].map(name => welcomeChoice.indexOf(name));
assert(choiceOrder.every((at, i) => at >= 0 && (i === 0 || at > choiceOrder[i - 1])), 'After the folder: create account and sign in first, then Google, GitHub and without cloud');
assert(vaultPicked.includes('Storage.setCloudChoicePending(this, true)') && !vaultPicked.includes('CloudActivity'), 'The folder leads to the cloud choice, not straight into a sign-in');
const accountUi = source('CloudAccountUi');
const providerRows = (accountUi.match(/ProviderButtons\(providers,/g) || []).length;
assert(providerRows > 0 && (accountUi.match(/if \(!welcome\) ProviderButtons\(providers,/g) || []).length === providerRows, 'Opened from the welcome screen, the form must not offer Google or GitHub again');
const welcomeStart = accountUi.slice(accountUi.indexOf('val chosen = flow.startProvider'), accountUi.indexOf('// Back from the browser'));
assert(welcomeStart.indexOf('startAgain()') > 0 && welcomeStart.indexOf('startAgain()') < welcomeStart.indexOf('mode = chosen'), 'A new choice on the welcome screen must not land on a GitHub or Google sign-in left half done');
for (const name of ['NEW_NOTE', 'VOICE_MEMO', 'PHOTO', 'PIN']) assert(list.includes(`TutorialTarget.${name}`), `A balloon must point at ${name}`);
assert(list.includes('FirstRunTutorial('), 'The notes screen must show the tour');
assert(list.includes('gesturesEnabled = !selectionMode && !isRecording && !tutorialActive'), 'The drawer must not slide open during the tour');
assert(tutorial.includes('R.string.tutorial_skip'), 'Skipping must be possible');
assert(tutorial.includes('BackHandler'), 'Back must end the tour');
assert(tutorial.includes('tutorial_sample'), 'Without cards the pin balloon points at an example card');
for (const folder of ['values', 'values-nl']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  const lines = strings.split('\n').filter(line => line.includes('name="tutorial_'));
  assert.equal(lines.length, 9, `${folder} must hold all tour texts`);
  assert(!lines.some(line => line.includes('—')), `${folder}: no em-dashes in the tour`);
}
// Just signed in: straight to the notes, wherever the sign-in started; someone already signed in stays on the screen.
const cloudActivity = source('CloudActivity');
assert(cloudActivity.includes('var justSignedIn by rememberSaveable { mutableStateOf(welcome) }'), 'The welcome route counts as signing in, and rotating must not forget it');
assert.match(cloudActivity, /if \(wasConnected == false && connected\) justSignedIn = true/, 'Only a change from signed out to signed in may return to the notes');
const signedInReturn = cloudActivity.slice(cloudActivity.indexOf('if (justSignedIn) LaunchedEffect'), cloudActivity.indexOf('// From a conflict copy'));
for (const name of ['status?.enabled == true', 'CloudAccountFlow.recoveryCode == null', 'CloudAccountFlow.secureOffer == null', '!CloudAccountFlow.totpTurnedOn', 'onSignedIn()']) assert(signedInReturn.includes(name), `Return to the notes needs ${name}: the recovery code must not fall away`);
assert(!/if \(welcome\) LaunchedEffect/.test(cloudActivity), 'The return must not depend on the welcome route alone');
// The number of notes next to the name, handwritten and a little askew, like the board in Joplin (Eric, 1 Nov).
const titleBar = list.slice(list.indexOf('TopAppBar(', list.indexOf('SelectionTopBar(')), list.indexOf('actions = {', list.indexOf('TopAppBar(', list.indexOf('SelectionTopBar('))));
assert(titleBar.includes('R.plurals.notes_count'), 'The top bar must show the number of notes');
assert(titleBar.includes('fontFamily = Handwriting'), 'The number must be in the handwriting of the Joplin board');
assert(titleBar.includes('rotationZ = -2f'), 'The number must sit a little askew, like in Joplin');
// 10 Nov: next to the name the number was cut off at 1000 notes ("1000 no...") on a 375 dp phone; under the name it has the full width.
assert(titleBar.includes('Column {'),'The number sits under the name, in a column, so the buttons never push it away');
assert(!titleBar.includes('Row('), 'The name and the number must not share a row: the buttons leave too little width');
assert(!titleBar.includes('Modifier.weight('), 'Nothing in the title may give way to the buttons');
assert(titleBar.indexOf('screenTitle') < titleBar.indexOf('R.plurals.notes_count'), 'The name comes first, the number under it');
assert(titleBar.includes('graphicsLayer { rotationZ = -2f }'), 'The askew number must stay');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  assert(fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8').includes('<plurals name="notes_count">'), `${folder} must say how many notes there are`);
}
const manifest = fs.readFileSync(path.join(root, 'AndroidManifest.xml'), 'utf8');
// Holding the app icon starts a voice memo. A launcher shortcut closes every open screen of its task,
// and the editor saves only on the way back: the shortcut needs its own task, or unsaved text is lost.
const launcherActivity = manifest.slice(manifest.indexOf('android:name=".NotesListActivity"'), manifest.indexOf('android:name=".EditorActivity"'));
assert(launcherActivity.includes('android:resource="@xml/shortcuts"'), 'The launcher activity must publish the voice memo shortcut');
const shortcutEntry = manifest.slice(manifest.indexOf('android:name=".VoiceMemoShortcutActivity"'), manifest.indexOf('android:name=".ShareActivity"'));
assert(shortcutEntry.includes('android:exported="false"'), 'Other apps must not be able to start the microphone');
assert(shortcutEntry.includes('android:taskAffinity=""'), 'The shortcut must not share a task with the editor');
assert(shortcutEntry.includes('android:excludeFromRecents="true"'), 'The shortcut screen must not show in recents');
assert(!shortcutEntry.includes('singleInstance'), 'The microphone permission result needs a normal launch mode');
const shortcuts = fs.readFileSync(path.join(root, 'res', 'xml', 'shortcuts.xml'), 'utf8');
assert(shortcuts.includes('android:targetClass="com.diexar.keepcapture.VoiceMemoShortcutActivity"'), 'The shortcut must open the voice memo screen');
assert(shortcuts.includes('android:shortcutShortLabel="@string/shortcut_voice_memo"'), 'The shortcut label must be translatable');
const shortcutActivity = source('VoiceMemoShortcutActivity');
for (const name of ['Storage.getVaultUri(this)', 'VoiceMemoRecordingService.recording.value', 'VoiceMemoRecordingService.pending.value', 'VoiceMemoRecordingService.restorePending(this)']) assert(shortcutActivity.includes(name), `Check ${name} before recording: no folder, a running recording or an unsaved memo must only open the app`);
assert(shortcutActivity.includes('Manifest.permission.RECORD_AUDIO'), 'A first use must ask for the microphone');
assert(shortcutActivity.includes('Intent.FLAG_ACTIVITY_REORDER_TO_FRONT'), 'Show the board without closing an open editor');
assert(!shortcutActivity.includes('CLEAR_TASK'), 'Never close the screens of the app');
assert(list.includes('!selectionMode && !isRecording && pendingMemo == null && !drawerState.isOpen'), 'The tour must not cover the stop button or the save dialog');
for (const [folder, hint] of [['values', 'Voice memo'], ['values-nl', 'Spraakmemo']]) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  assert(strings.includes(`<string name="shortcut_voice_memo">${hint}</string>`), `${folder}: the shortcut needs its label`);
  const balloon = strings.split('\n').find(line => line.includes('name="tutorial_voice_memo"'));
  assert(balloon.includes(hint), `${folder}: the microphone balloon must explain the shortcut, with the label people see`);
}
// Turning the phone builds a screen from scratch, and what it was still busy with is gone: these four lay themselves out again.
for (const name of ['EditorActivity', 'AskActivity', 'DrawingActivity', 'ShareActivity']) {
  const entry = manifest.slice(manifest.indexOf(`android:name=".${name}"`)).split('>')[0];
  assert(entry.includes('android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout"'), `${name}: turning the phone must not drop work in progress`);
}
// Holding the app icon also offers a new note, a new list and a photo (issue #91), each through a screen of its own task.
assert(manifest.includes('android:name=".CaptureShortcutActivity"'), 'The capture shortcuts need their own screen');
const captureEntry = manifest.slice(manifest.indexOf('android:name=".CaptureShortcutActivity"'));
const captureTag = captureEntry.slice(0, captureEntry.indexOf('/>'));
assert(captureTag.includes('android:exported="false"'), 'Other apps must not start the capture shortcuts');
assert(captureTag.includes('android:taskAffinity=""'), 'The capture shortcuts must not share a task with the editor');
assert(captureTag.includes('android:excludeFromRecents="true"'), 'The capture shortcut screen must not show in recents');
const captureActivity = source('CaptureShortcutActivity');
assert(captureActivity.includes('Intent.FLAG_ACTIVITY_REORDER_TO_FRONT'), 'Show the board without closing an open editor');
assert(!captureActivity.includes('CLEAR_TASK'), 'Never close the screens of the app');
assert(captureActivity.includes('it in ACTIONS'), 'Only the three choices may reach the board');
assert(!shortcuts.includes('android:targetClass="com.diexar.keepcapture.NotesListActivity"'), 'A shortcut straight to the board closes an open editor');
for (const [id, action, label] of [['new_note', 'WIDGET_NOTE', 'shortcut_new_note'], ['new_list', 'NEW_LIST', 'shortcut_new_list'], ['photo_note', 'WIDGET_PHOTO', 'shortcut_photo_note']]) {
  assert(shortcuts.includes(`android:shortcutId="${id}"`), `The ${id} shortcut is missing; its id must stay, a pinned shortcut is found by it`);
  const entry = shortcuts.slice(shortcuts.indexOf(`android:shortcutId="${id}"`));
  const one = entry.slice(0, entry.indexOf('</shortcut>'));
  assert(one.includes(`android:action="com.diexar.keepcapture.action.${action}"`), `${id}: wrong action`);
  assert(one.includes('android:targetClass="com.diexar.keepcapture.CaptureShortcutActivity"'), `${id} must go through its own task`);
  assert(one.includes(`android:shortcutShortLabel="@string/${label}"`) && one.includes(`android:shortcutLongLabel="@string/${label}_long"`), `${id}: the labels must be translatable`);
}
assert(list.includes('CaptureShortcutActivity.ACTION_LIST -> startActivity(EditorActivity.newListIntent(this))'), 'New list must open a new list');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  for (const name of ['shortcut_new_note', 'shortcut_new_list', 'shortcut_photo_note']) {
    const short = strings.match(new RegExp(`<string name="${name}">([^<]*)</string>`));
    const long = strings.match(new RegExp(`<string name="${name}_long">([^<]*)</string>`));
    assert(short && long, `${folder}: ${name} needs a short and a long label`);
    assert(short[1].length <= 10 && long[1].length <= 25, `${folder}: ${name} is too long for the launcher (10 and 25 characters)`);
  }
}
// A new list that is left as it started is not saved, by the button or on the way back.
assert((editor.match(/untouchedNewList\(/g) || []).length === 3, 'Both the save button and the save itself must skip an untouched new list');
// The home screen widget: three buttons, no note text, so nothing private shows on the home screen.
const widgetEntry = manifest.slice(manifest.indexOf('android:name=".QuickCaptureWidget"'));
assert(manifest.includes('android:name=".QuickCaptureWidget"'), 'The widget must be registered');
assert(widgetEntry.slice(0, widgetEntry.indexOf('</receiver>')).includes('android:exported="false"'), 'Other apps must not be able to poke the widget');
assert(widgetEntry.slice(0, widgetEntry.indexOf('</receiver>')).includes('android.appwidget.action.APPWIDGET_UPDATE'), 'The launcher must be able to update the widget');
assert(widgetEntry.slice(0, widgetEntry.indexOf('</receiver>')).includes('@xml/quick_capture_widget_info'), 'The widget needs its description file');
const widget = source('QuickCaptureWidget');
assert(widget.includes('FLAG_IMMUTABLE'), 'Widget buttons need immutable pending intents');
assert(widget.includes('VoiceMemoShortcutActivity::class.java'), 'The voice button must reuse the shortcut, with its permission and recording checks');
assert(!/Storage\.|readText|openInputStream/.test(widget), 'The widget must not read notes');
assert(list.includes('override fun onNewIntent'), 'A widget tap must reach a list that is already open');
for (const name of ['QuickCaptureWidget.ACTION_NOTE', 'QuickCaptureWidget.ACTION_PHOTO']) assert(list.includes(name), `The list must handle ${name}`);
const widgetAction = list.slice(list.indexOf('private fun handleWidgetAction('));
assert(widgetAction.slice(0, widgetAction.indexOf('\n    }\n')).includes('Storage.getVaultUri(this) == null'), 'Without a folder the widget must leave the welcome screen in charge');
const widgetLayout = fs.readFileSync(path.join(root, 'res', 'layout', 'widget_quick_capture.xml'), 'utf8');
for (const id of ['widget_note', 'widget_voice', 'widget_photo']) assert(widgetLayout.includes(`@+id/${id}`), `The widget needs the ${id} button`);
for (const label of ['@string/widget_note', '@string/widget_voice', '@string/widget_photo']) assert(widgetLayout.includes(label), 'Every widget button needs a text label, not only an icon');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  for (const name of ['widget_name', 'widget_description', 'widget_note', 'widget_voice', 'widget_photo']) assert(strings.includes(`name="${name}"`), `${folder}: ${name} is missing`);
}
// The note widget: every copy shows its own note, and ticking on the home screen changes that note.
assert(manifest.includes('android:name=".NoteWidget"'), 'The note widget must be registered');
const noteWidgetEntry = manifest.slice(manifest.indexOf('android:name=".NoteWidget"'));
assert(noteWidgetEntry.slice(0, noteWidgetEntry.indexOf('</receiver>')).includes('android:exported="false"'), 'Other apps must not be able to tick items');
assert(manifest.includes('android.appwidget.action.APPWIDGET_CONFIGURE'), 'Placing a note widget must ask which note');
const noteService = manifest.slice(manifest.indexOf('android:name=".NoteWidgetService"'));
assert(noteService.slice(0, noteService.indexOf('/>')).includes('android.permission.BIND_REMOTEVIEWS'), 'Only the system may read the widget rows');
const noteWidget = source('NoteWidget');
assert(noteWidget.includes('Storage.noteWriteMutex'), 'A tick must wait for other note writes');
assert(noteWidget.includes('Storage.toggleChecklistItem'), 'A tick must use the same write as the board');
assert(noteWidget.includes('EXTRA_ROW_TEXT'), 'A tick must check that the row is still the one the person saw');
assert(noteWidget.includes('goAsync()'), 'Reading a note must not block the main thread');
assert(noteWidget.includes('FLAG_MUTABLE'), 'Rows fill in their own item, which needs a mutable template');
assert(noteWidget.includes('getAppWidgetInfo'), 'The note picker must only serve this app\'s own widgets');
assert(list.includes('HomeWidgets.refresh'), 'Opening the app must repair widgets after a force stop');
assert(source('CloudSyncManager').includes('HomeWidgets.refresh'), 'A background sync must update the widgets');
const noteRow = fs.readFileSync(path.join(root, 'res', 'layout', 'widget_note_item.xml'), 'utf8');
assert(noteRow.includes('@+id/widget_note_item_box'), 'A ticked item must differ by shape, not only by colour');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  for (const name of ['widget_note_name', 'widget_note_picker_name', 'widget_note_description', 'widget_note_pick', 'widget_note_gone', 'widget_note_empty', 'widget_note_none']) assert(strings.includes(`name="${name}"`), `${folder}: ${name} is missing`);
}
// Widget pickers (HyperOS among them) search by label: both labels carry the brand, the widget itself keeps the short name.
assert(manifest.includes('android:label="@string/widget_note_picker_name"'), 'The note widget picker label must be the branded one');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  for (const name of ['widget_name', 'widget_note_picker_name']) assert(new RegExp(`name="${name}">JotDrop `).test(strings), `${folder}: ${name} must start with JotDrop`);
}
// In-app theme (Settings > Theme): every screen must go through the themed base classes, or it ignores the choice on Android 8 to 11.
const kotlinDir = path.join(root, 'kotlin', 'com', 'diexar', 'keepcapture');
for (const file of fs.readdirSync(kotlinDir).filter(f => f.endsWith('.kt') && f !== 'AppTheme.kt')) {
  const text = fs.readFileSync(path.join(kotlinDir, file), 'utf8');
  assert(!/:\s*(ComponentActivity|AppCompatActivity)\(\)/.test(text), `${file}: extend ThemedComponentActivity or ThemedAppCompatActivity so the theme choice applies`);
}
const appTheme = source('AppTheme');
assert(appTheme.includes('setApplicationNightMode') && appTheme.includes('applyOverrideConfiguration'), 'The theme choice needs the system API on 12+ and the override on older Android');
const settingsLayout = fs.readFileSync(path.join(root, 'res', 'layout', 'activity_main.xml'), 'utf8');
for (const label of ['@string/theme_system', '@string/theme_light', '@string/theme_dark']) assert(settingsLayout.includes(label), 'Each theme option needs a text label, not only a colour');
for (const folder of ['values', 'values-nl', 'values-de', 'values-es', 'values-fr', 'values-it']) {
  const strings = fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8');
  for (const name of ['section_theme', 'theme_system', 'theme_light', 'theme_dark']) assert(strings.includes(`name="${name}"`), `${folder}: ${name} is missing`);
}
// Plus: a weekly ZIP. A half-written file never gets the name of a finished one, and only our own files are cleared.
const backup = source('CloudBackup');
assert(backup.includes('.part') && backup.includes('renameTo'), 'A backup must only get its name when it is finished');
assert(backup.includes('it.name?.startsWith(PREFIX)'), 'Clearing old backups must never touch other files in that folder');
assert(backup.includes('insideNotes'), 'A backup folder inside the notes folder would copy itself');
assert(backup.includes('hasPlus'), 'Backups are part of Plus');
assert(source('CloudActivity').includes('BackupSection'), 'The backup needs its place in the cloud screen');
assert(manifest.includes('android:foregroundServiceType="microphone"'));
assert(manifest.includes('android.permission.FOREGROUND_SERVICE_MICROPHONE'));
assert(manifest.includes('android.permission.WAKE_LOCK'));
// Back closes the open menu: with targetSdk 36 Android 16 no longer sends KEYCODE_BACK, and the Compose popups of
// BOM 2024.06 only listen for that key, so the menus stayed open. Remove this opt-out only after a Compose upgrade
// that is tested on an Android 16 device.
const application = manifest.slice(manifest.indexOf('<application'), manifest.indexOf('>', manifest.indexOf('<application')));
assert(application.includes('android:enableOnBackInvokedCallback="false"'), 'Back must close dropdown menus on Android 16 (old Compose popups)');
// The pin must not wait for the write: noteWriteMutex is shared with list scans and sync, and a tap took 8 to 10 seconds
// to move the card (Eric, 15 Nov 2026). The card changes first; the write follows, survives leaving the screen, and a
// later tap wins over an older result.
const pinToggle = list.slice(list.indexOf('private fun togglePin('), list.indexOf('private fun toggleChecklist('));
assert(pinToggle.includes('updateLoadedNotes'), 'togglePin must show the new state at once');
assert(pinToggle.indexOf('updateLoadedNotes') < pinToggle.indexOf('Storage.noteWriteMutex'), 'The card must change before the write waits for the mutex');
assert(pinToggle.includes('NonCancellable'), 'A pin write must survive closing or turning the screen');
assert(pinToggle.includes('pinEpochs[note.uri] != epoch'), 'An older pin result must not undo a later tap');
assert(pinToggle.includes('pinned = note.meta.pinned'), 'A failed pin write must put the card back');
// One column of cards is a choice per device (Eric, 10 Nov 2026; Keep's list view). It is saved, offered in the
// overflow menu with a check mark, and the grid takes its column count from it, also on a tablet or sideways.
const gridCode = list.slice(list.indexOf('private fun NotesGrid('));
assert(gridCode.includes('val columnCount = if (oneColumn) 1 else if (isLandscape) 4 else 2'), 'The grid must give one column when the user chose it');
assert(list.includes('modifier = Modifier.onGloballyPositioned { fabTop = it.boundsInRoot().top }') && list.includes('fabTop = fabTop,'), 'The floating buttons must tell the grid where they start (#131)');
assert(gridCode.includes('bottom = 8.dp + fabRoom'), 'The last card must scroll clear of the floating buttons (#131)');
assert(list.includes('Storage.saveOneColumn(context, single)') && list.includes('Storage.getOneColumn(context)'), 'The one-column choice must be saved per device');
assert(list.includes('R.string.view_one_column') && list.includes('R.string.view_two_columns'), 'The overflow menu must offer both views');
// Straight cards (Eric, 6 Dec 2026, joplin-plugin-jotdrop #48): a choice per device under View, off by default. On, a
// card has no tilt, no folded corner and no tape; its pin button stays. Every card on the board follows it, the dragged one too.
assert(storage.includes('getBoolean(KEY_STRAIGHT_CARDS, false)'), 'Straight cards must be off by default');
assert(list.includes('Storage.getStraightCards(context)') && list.includes('Storage.saveStraightCards(context, straightCards)'), 'The straight-cards choice must be saved per device');
assert(list.includes('R.string.view_straight_cards'), 'The overflow menu must offer straight cards');
assert.strictEqual(gridCode.split('straight = straightCards,').length - 1, 2, 'Both cards of the grid (the one for every section, and the dragged one) must follow straight cards');
const cardCode = list.slice(list.indexOf('private fun NoteCard('), list.indexOf('private fun NoteCard(') + 8000);
assert(cardCode.includes('if (straight) 0f else tiltFor(note.filename)'), 'A straight card must not be tilted');
assert(cardCode.includes('straight = straight)'), 'A straight card must be drawn without the folded corner');
assert(cardCode.includes('if (note.meta.pinned && !straight) drawTape('), 'A straight card must not get tape');
assert(cardCode.includes('if (straight) CARD_SHAPE else PaperShape'), 'The shadow of a dragged straight card must follow its rounded corner');
for (const folder of ['values', 'values-nl']) {
  assert(fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8').includes('<string name="view_straight_cards">'), `${folder} must name straight cards`);
}
// Show images on cards (Eric, 24 Dec 2026, joplin-plugin-jotdrop #70): a choice per device under View, on by default. Off, a
// card is drawn as one without a photo: no picture, no paper edge over it, and a recording in the same note shows instead.
assert(storage.includes('getBoolean(KEY_CARD_IMAGES, true)'), 'Images on cards must be on by default');
assert(list.includes('Storage.getCardImages(context)') && list.includes('Storage.saveCardImages(context, cardImages)'), 'The images choice must be saved per device');
assert(list.includes('R.string.view_card_images'), 'The overflow menu must offer images on cards');
assert.strictEqual(gridCode.split('showImages = cardImages,').length - 1, 2, 'Both cards of the grid (the one for every section, and the dragged one) must follow the images choice');
assert(cardCode.includes('val thumbnailUri = if (showImages) note.thumbnailUri else null'), 'A card without images must be drawn as a card without a photo');
assert(list.includes('note.audioBasename != null && (!showImages || note.thumbnailBasename == null)'), 'A recording beside a photo shows only when images are off');
assert(!/val firstAudio = if \(firstImage == null\)/.test(storage), 'The recording of a note with a photo must be known, for the card without images');
for (const folder of ['values', 'values-nl']) {
  assert(fs.readFileSync(path.join(root, 'res', folder, 'strings.xml'), 'utf8').includes('<string name="view_card_images">'), `${folder} must name images on cards`);
}
// A photo on a card (#174, mrjo118): the paper's edge goes over the photo again, so a selected card keeps its whole blue
// frame; a playful card clips its content to the askew paper, so the photo does not stick out past the paper's edge.
const photoEdge = cardCode.slice(cardCode.indexOf('drawContent()'), cardCode.indexOf('drawTape('));
assert(photoEdge.includes('if (thumbnailUri != null)') && photoEdge.includes('drawPaperEdge(edgeColor, edgeWidth, tilt, straight)'), 'The paper edge must be drawn again over a photo, under the tape');
assert(cardCode.includes('if (thumbnailUri != null && !straight) tiltedPaperShape(tilt) else CARD_SHAPE') && cardCode.includes('.clip(contentShape)'), 'A playful card with a photo must clip it to its askew paper; other cards keep the card shape');
console.log('Android navigation and recording safety wiring checks passed');
