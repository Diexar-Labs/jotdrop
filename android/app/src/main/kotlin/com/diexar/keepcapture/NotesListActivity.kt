package com.diexar.keepcapture

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.DocumentsContract
import android.util.Log
import android.text.format.DateUtils
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.compose.ReportDrawnWhen
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import java.io.File
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridItemSpan
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.text.ClickableText
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddAPhoto
import androidx.compose.material.icons.filled.DocumentScanner
import androidx.compose.material.icons.filled.Draw
import androidx.compose.material.icons.filled.EventBusy
import androidx.compose.material.icons.filled.Inbox
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Label
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material.icons.filled.Restore
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.Done
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.TextFields
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.ImageSearch
import androidx.compose.material.icons.filled.Receipt
import androidx.compose.material.icons.filled.Summarize
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteForever
import androidx.compose.material.icons.filled.DriveFileMove
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.TextButton
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshContainer
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FloatingActionButton
import com.diexar.keepcapture.ui.TutorialTarget
import com.diexar.keepcapture.ui.FirstRunTutorial
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import coil.compose.AsyncImage
import coil.request.ImageRequest
import java.text.SimpleDateFormat
import java.util.Locale
import com.diexar.keepcapture.ui.JotDropTheme
import com.diexar.keepcapture.ui.noteCardBrush
import com.diexar.keepcapture.ui.screenBackgroundBrush
import com.diexar.keepcapture.ui.DROP_DELAY_MS
import com.diexar.keepcapture.ui.DROP_MS
import com.diexar.keepcapture.ui.FRESH_MS
import com.diexar.keepcapture.ui.Handwriting
import com.diexar.keepcapture.ui.PIN_MS
import com.diexar.keepcapture.ui.PlayfulAmber
import com.diexar.keepcapture.ui.PlayfulInk
import com.diexar.keepcapture.ui.SealedStamp
import com.diexar.keepcapture.ui.PaperShape
import com.diexar.keepcapture.ui.drawPaper
import com.diexar.keepcapture.ui.drawPaperEdge
import com.diexar.keepcapture.ui.tiltedPaperShape
import com.diexar.keepcapture.ui.drawPenLines
import com.diexar.keepcapture.ui.drawTape
import com.diexar.keepcapture.ui.tickedTasks
import com.diexar.keepcapture.ui.tiltFor
import com.diexar.keepcapture.ui.wiggle
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.material3.FloatingActionButtonDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.ui.window.DialogProperties
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.withLock
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridItemScope
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.zIndex
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.roundToInt

private const val STATE_CAMERA_FILE = "camera_file"
private const val STATE_CAMERA_URI = "camera_uri"
private const val STATE_OCR = "camera_ocr"
private const val STATE_PAPER = "camera_paper"

/** Counts the photos, drawings, scans and files that reached a note, so the board on screen shows them whichever board started them. */
private val notesSaved = MutableStateFlow(0)

/** A scan that was read and waits for its drawer. Not in the board: turning the phone builds a new one, and that asks again. */
private val pendingScan = MutableStateFlow<PendingScan?>(null)

/** Files that "Attach file" on a card refused, each with its reason; also for the board that comes after a turn. */
private val attachProblems = MutableStateFlow<List<String>>(emptyList())

class NotesListActivity : ThemedComponentActivity() {

    private val notesState = MutableStateFlow<NotesUiState>(NotesUiState.Loading)
    private val folderFlow = MutableStateFlow(NoteFolder.NOTES)
    private val labelsState = MutableStateFlow<List<String>>(emptyList())
    private var loadJob: Job? = null
    private var stateEpoch = 0L
    // The archived notes that have a label, shown at the end of an open label; null: not read yet. A list of its own, so
    // what goes over all notes of the board (reminders, the manual order) never touches them. Read ahead, after every load of
    // the board: Android needs seconds to list a large archive, and nobody should wait for that after opening a label.
    private val labelArchive = MutableStateFlow<List<NoteSummary>?>(null)
    private var labelArchiveJob: Job? = null
    private val checklistEpochs = mutableMapOf<Uri, Long>()
    // With "Move checked items to the bottom" a tick settles until the card shows the note's new order.
    private val checklistSettling = mutableMapOf<Uri, Job>()
    private val pinEpochs = mutableMapOf<Uri, Long>()
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFile: File? = null
    // OCR-modus blijft staan tot de capture-flow afgerond is. Met deze flag weet
    // de result-callback of er na de copy ook nog OCR moet draaien.
    private var pendingOcr: Boolean = false
    // Paper drawer: the camera stands in for the document scanner, so the photo goes in the drawer.
    private var pendingPaper: Boolean = false

    // Sorteermodus (newest/manual), gepersisteerd in prefs. Gedeeld met Compose
    // zodat de top-bar het actieve vinkje kan tonen en de grid weet of slepen aan staat.
    private val sortModeFlow = MutableStateFlow(NoteSortMode.MANUAL)

    // Voicememo-state — gedeeld met Compose via StateFlow zodat de FAB van
    // icoon kan wisselen (mic ↔ stop) en de confirm-dialog open kan klappen.
    private val isRecording = VoiceMemoRecordingService.recording
    private val pendingMemo = VoiceMemoRecordingService.pending
    private val isSavingMemo = VoiceMemoSave.saving
    private val recorder by lazy { VoiceMemoRecorder(applicationContext) }

    private val recordPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            beginRecording()
        } else {
            Toast.makeText(this, R.string.record_permission_denied, Toast.LENGTH_SHORT).show()
        }
    }

    private val takePictureLauncher = registerForActivityResult(
        ActivityResultContracts.TakePicture()
    ) { success ->
        val uri = pendingCameraUri
        val file = pendingCameraFile
        val ocr = pendingOcr
        val paper = pendingPaper
        pendingCameraUri = null
        pendingCameraFile = null
        pendingOcr = false
        pendingPaper = false
        if (success && uri != null) {
            saveCapturedImage(uri, deleteSourceAfter = file, withOcr = ocr, paper = paper)
        } else {
            // Gebruiker annuleerde of capture mislukte — temp file opruimen.
            file?.delete()
        }
    }

    // A new drawing becomes a note with the picture in it, like a photo.
    private val drawLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val path = result.data?.getStringExtra(DrawingActivity.RESULT_FILE) ?: return@registerForActivityResult
        val file = File(path)
        stateEpoch++
        val app = applicationContext
        lifecycleScope.launch {
            // Not cancellable, as in saveCapturedImage: the drawing exists nowhere else.
            withContext(NonCancellable) {
                val saved = withContext(Dispatchers.IO) {
                    Storage.saveImageNote(app, Uri.fromFile(file), subject = app.getString(R.string.drawing_note_title), extraText = null, name = file.name)
                }
                file.delete()
                saved.onSuccess { notesSaved.value++ }.onFailure { err ->
                    Toast.makeText(app, app.getString(R.string.toast_error, err.message ?: err.javaClass.simpleName), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    // Paper drawer: Google's document scanner (Play services) hands back the pages and a PDF.
    private val scanner = PaperScanner(this, ::saveScan)

    private val pickImageLauncher = registerForActivityResult(
        ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        val ocr = pendingOcr
        pendingOcr = false
        if (uri != null) saveCapturedImage(uri, deleteSourceAfter = null, withOcr = ocr)
    }

    // First-run tour: only while this screen is in front, so it waits behind the cloud sign-in.
    private val tutorialPending = MutableStateFlow(false)

    override fun onPause() {
        super.onPause()
        tutorialPending.value = false
    }


    // Welcome: the notes folder first, then one screen to choose a cloud account or none (PB 51652 #9).
    private val pickVaultLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { uri ->
        if (uri == null) return@registerForActivityResult
        Storage.chooseVault(this, uri)
        reload(rescheduleReminders = true)
    }

    private fun startWelcome() {
        pickVaultLauncher.launch(suggestedVaultPlace())
    }

    /** "signup", "signin", "google" or "github" opens that sign-in; the choice stays on screen until an account is connected. Null: without cloud. */
    private fun chooseCloud(provider: String?) {
        if (provider != null) {
            startActivity(Intent(this, CloudActivity::class.java).putExtra(CloudActivity.EXTRA_WELCOME, true).putExtra(CloudActivity.EXTRA_PROVIDER, provider))
            return
        }
        Storage.setCloudChoicePending(this, false)
        reload(rescheduleReminders = true)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Here and not in onRestoreInstanceState: the camera's answer can come before that one.
        savedInstanceState?.let { state ->
            pendingCameraFile = state.getString(STATE_CAMERA_FILE)?.let(::File)
            pendingCameraUri = state.getString(STATE_CAMERA_URI)?.let(Uri::parse)
            pendingOcr = state.getBoolean(STATE_OCR)
            pendingPaper = state.getBoolean(STATE_PAPER)
        }
        VoiceMemoRecordingService.restorePending(this)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { CloudSyncManager.changes.drop(1).collect { reload(rescheduleReminders = true) } }
                launch { notesSaved.drop(1).collect { reload(rescheduleReminders = true) } }
                // While the app is open, what someone else changed in a shared group shows within 30 seconds.
                launch { while (true) { kotlinx.coroutines.delay(30_000); if (runCatching { CloudSyncManager.spacesChanged(this@NotesListActivity) }.getOrDefault(false)) CloudSyncManager.request(this@NotesListActivity) } }
                launch {
                    VoiceMemoRecordingService.failure.collect { message ->
                        if (message != null) {
                            Toast.makeText(this@NotesListActivity, getString(R.string.toast_error, message), Toast.LENGTH_LONG).show()
                            VoiceMemoRecordingService.failure.value = null
                        }
                    }
                }
                launch {
                    VoiceMemoSave.saved.collect { filename ->
                        if (filename != null) {
                            VoiceMemoSave.saved.value = null
                            Toast.makeText(this@NotesListActivity, getString(R.string.toast_saved, filename), Toast.LENGTH_SHORT).show()
                            reload()
                        }
                    }
                }
            }
        }
        sortModeFlow.value = Storage.getSortMode(this)
        setContent {
            JotDropTheme {
                val scan by pendingScan.collectAsState()
                scan?.let { pending ->
                    val labels by labelsState.collectAsState()
                    ScanSaveDialog(
                        expiresFound = pending.expires,
                        drawers = (labels.filter { PaperDrawer.drawerName(it).isNotEmpty() } +
                            PaperDrawer.SUGGESTED_DRAWERS.map(PaperDrawer::drawerLabel))
                            .distinctBy { it.lowercase() },
                        onSave = { drawer, expires, lead -> finishScan(pending, drawer, expires, lead) },
                    )
                }
                NotesListScreen(
                    stateFlow = notesState.asStateFlow(),
                    folderFlow = folderFlow.asStateFlow(),
                    labelsFlow = labelsState.asStateFlow(),
                    labelArchiveFlow = labelArchive.asStateFlow(),
                    onNoteMoved = ::noteMoved,
                    onArchivedChanged = ::archivedChanged,
                    onFolderChange = { next ->
                        if (folderFlow.value != next) {
                            folderFlow.value = next
                            notesState.value = NotesUiState.Loading
                            reload()
                        }
                    },
                    sortModeFlow = sortModeFlow.asStateFlow(),
                    onRefresh = { reload(rescheduleReminders = true) },
                    onPullRefresh = ::pullRefresh,
                    onOpenSettings = {
                        startActivity(Intent(this, MainActivity::class.java))
                    },
                    onWelcome = ::startWelcome,
                    onKeepImport = { startActivity(Intent(this, KeepImportActivity::class.java)) },
                    onCloudChoice = ::chooseCloud,
                    tutorialPendingFlow = tutorialPending.asStateFlow(),
                    onTutorialDone = {
                        Storage.setTutorialPending(this, false)
                        tutorialPending.value = false
                    },
                    onNewNote = { label ->
                        if (requireVaultOrPromptSettings()) {
                            startActivity(EditorActivity.newNoteIntent(this, label))
                        }
                    },
                    onTakePhoto = {
                        if (requireVaultOrPromptSettings()) launchCamera(withOcr = false)
                    },
                    onPickPhoto = {
                        if (requireVaultOrPromptSettings()) launchPicker(withOcr = false)
                    },
                    onDraw = {
                        if (requireVaultOrPromptSettings()) drawLauncher.launch(Intent(this, DrawingActivity::class.java))
                    },
                    onOcrCamera = {
                        if (requireVaultOrPromptSettings()) launchCamera(withOcr = true)
                    },
                    onOcrGallery = {
                        if (requireVaultOrPromptSettings()) launchPicker(withOcr = true)
                    },
                    onScanDocument = {
                        if (requireVaultOrPromptSettings()) launchScanner()
                    },
                    isRecordingFlow = isRecording.asStateFlow(),
                    pendingMemoFlow = pendingMemo.asStateFlow(),
                    isSavingMemoFlow = isSavingMemo.asStateFlow(),
                    onToggleRecord = { handleRecordToggle() },
                    onSaveMemo = { memo -> saveMemo(memo) },
                    onDiscardMemo = { discardPendingMemo() },
                    onOpenNote = { note, orderedUris ->
                        startActivity(EditorActivity.openNoteIntent(
                            this, note.uri, orderedUris, note.thumbnailBasename, note.thumbnailUri,
                        ))
                    },
                    onTogglePin = { note ->
                        togglePin(note)
                    },
                    onToggleChecklist = { note, index ->
                        toggleChecklist(note, index)
                    },
                    onSetSortMode = { mode -> setSortMode(mode) },
                    onMoveNote = { moved, finalOrder -> moveNote(moved, finalOrder) },
                )
            }
        }
        // Rotating or coming back keeps the intent; the button only counts the first time.
        if (savedInstanceState == null) handleWidgetAction(intent)
    }

    /** The camera is another app: when the phone turns under it, or Android closes this app, its photo still has to find its way. */
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_CAMERA_FILE, pendingCameraFile?.path)
        outState.putString(STATE_CAMERA_URI, pendingCameraUri?.toString())
        outState.putBoolean(STATE_OCR, pendingOcr)
        outState.putBoolean(STATE_PAPER, pendingPaper)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleWidgetAction(intent)
    }

    /** A button on the home screen or a choice under the app icon. Without a folder the welcome screen stays in charge. */
    private fun handleWidgetAction(intent: Intent) {
        if (Storage.getVaultUri(this) == null) return
        when (intent.action) {
            QuickCaptureWidget.ACTION_NOTE -> startActivity(EditorActivity.newNoteIntent(this))
            CaptureShortcutActivity.ACTION_LIST -> startActivity(EditorActivity.newListIntent(this))
            QuickCaptureWidget.ACTION_PHOTO -> launchCamera(withOcr = false)
        }
    }

    private fun requireVaultOrPromptSettings(): Boolean {
        if (Storage.getVaultUri(this) != null) return true
        Toast.makeText(this, R.string.error_no_vault, Toast.LENGTH_SHORT).show()
        startActivity(Intent(this, MainActivity::class.java))
        return false
    }

    private fun launchCamera(withOcr: Boolean) {
        val file = File(cacheDir, "camera-${System.currentTimeMillis()}.jpg")
        val uri = try {
            FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        } catch (e: Exception) {
            Toast.makeText(this, getString(R.string.camera_error, e.message ?: e.javaClass.simpleName), Toast.LENGTH_SHORT).show()
            return
        }
        pendingCameraUri = uri
        pendingCameraFile = file
        pendingOcr = withOcr
        try {
            takePictureLauncher.launch(uri)
        } catch (e: Exception) {
            pendingCameraUri = null
            pendingCameraFile = null
            pendingOcr = false
            file.delete()
            Toast.makeText(this, R.string.no_camera_app, Toast.LENGTH_SHORT).show()
        }
    }

    private fun launchPicker(withOcr: Boolean) {
        pendingOcr = withOcr
        pickImageLauncher.launch(
            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
        )
    }

    /** Opens the document scanner; where there is none, a photo with text recognition goes in the drawer instead. */
    private fun launchScanner() = scanner.start {
        pendingPaper = true
        launchCamera(withOcr = true)
    }

    /** Every page is read on this device, so search finds the paper; the note goes in the Paper drawer. */
    private fun saveScan(pages: List<Uri>, pdf: Uri?) {
        if (pages.isEmpty() && pdf == null) return
        stateEpoch++
        val app = applicationContext
        lifecycleScope.launch {
            // Not cancellable, as in saveCapturedImage: the board that is there by then asks for the drawer.
            withContext(NonCancellable) {
                Toast.makeText(app, R.string.scan_running, Toast.LENGTH_SHORT).show()
                val text = pages.mapNotNull { OcrService.recognizeFromUri(app, it).getOrNull()?.takeIf(String::isNotBlank) }
                    .joinToString("\n\n")
                val title = text.lineSequence().map(String::trim).firstOrNull { line -> line.count(Char::isLetter) >= 4 }?.take(60)
                    ?: app.getString(R.string.scan_note_title, java.text.DateFormat.getDateInstance().format(java.util.Date()))
                pendingScan.value = PendingScan(pdf, pages.firstOrNull(), text, title, PaperDrawer.findExpiry(text).ifEmpty { null })
            }
        }
    }

    /** Saves the scan in the chosen drawer, with the expiry date and its warning when the user kept them. */
    private fun finishScan(scan: PendingScan, drawer: String, expires: String?, lead: String?) {
        if (!pendingScan.compareAndSet(scan, null)) return
        val app = applicationContext
        lifecycleScope.launch {
            withContext(NonCancellable) {
                val result = withContext(Dispatchers.IO) {
                    Storage.saveScanNote(app, scan.pdf, scan.firstPage, scan.text, scan.title, drawer, expires, PaperDrawer.warnReminder(expires, lead))
                }
                result.onSuccess { filename ->
                    Toast.makeText(app, app.getString(R.string.toast_saved, filename), Toast.LENGTH_SHORT).show()
                    notesSaved.value++
                }.onFailure { err ->
                    Toast.makeText(app, app.getString(R.string.scan_failed, err.message ?: err.javaClass.simpleName), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun saveCapturedImage(uri: Uri, deleteSourceAfter: File?, withOcr: Boolean, paper: Boolean = false) {
        stateEpoch++
        val app = applicationContext
        lifecycleScope.launch {
            // Not cancellable: reading takes seconds, and turning the phone back after the photo must not drop it.
            withContext(NonCancellable) {
                if (withOcr) {
                    Toast.makeText(app, R.string.ocr_running, Toast.LENGTH_SHORT).show()
                }
                // OCR draait op de bron-URI vóór de kopie, omdat de lezer een leesbare
                // Uri nodig heeft die in de huidige flow nog gegrant is.
                val ocrText: String = if (withOcr) {
                    val ocrResult = OcrService.recognizeFromUri(app, uri)
                    ocrResult.getOrElse { err ->
                        Toast.makeText(
                            app,
                            getString(R.string.ocr_failed, err.message ?: err.javaClass.simpleName),
                            Toast.LENGTH_LONG,
                        ).show()
                        ""
                    }
                } else ""

                if (withOcr && ocrText.isBlank()) {
                    Toast.makeText(app, R.string.ocr_no_text, Toast.LENGTH_SHORT).show()
                }

                val result = withContext(Dispatchers.IO) {
                    Storage.saveImageNote(
                        app,
                        uri,
                        subject = null,
                        extraText = ocrText.ifBlank { null },
                        labels = if (paper) listOf(PaperDrawer.LABEL) else emptyList(),
                    )
                }
                deleteSourceAfter?.delete()
                result.onSuccess { filename ->
                    Toast.makeText(
                        app,
                        getString(R.string.toast_saved, filename),
                        Toast.LENGTH_SHORT,
                    ).show()
                    // This board may be gone by now: the one in its place reads the folder again.
                    notesSaved.value++
                }.onFailure { err ->
                    Toast.makeText(
                        app,
                        getString(R.string.toast_error, err.message ?: "onbekende fout"),
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        tutorialPending.value = Storage.isTutorialPending(this)
        reload(rescheduleReminders = true)
        // Opening the app is also when a phone on hold asks the cloud again.
        CloudSyncManager.request(this, check = true)
    }

    /** Pull down on the list: read the folder again and, with cloud sync on, sync right away. */
    private suspend fun pullRefresh() {
        reload(rescheduleReminders = true)
        if (!withContext(Dispatchers.IO) { CloudSyncManager.status(this@NotesListActivity).enabled }) return
        try {
            CloudSyncManager.sync(this, check = true)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Toast.makeText(this, getString(R.string.toast_error, error.message ?: error.javaClass.simpleName), Toast.LENGTH_LONG).show()
        }
    }

    override fun onStop() {
        loadJob?.cancel()
        labelArchiveJob?.cancel()
        // A tick on a card does not reload the list: leaving the app is when the home screen shows again.
        HomeWidgets.refresh(this)
        super.onStop()
    }

    private fun reload(rescheduleReminders: Boolean = false) {
        // Also after a force stop or an edit: the widgets follow what this screen shows.
        HomeWidgets.refresh(this)
        loadJob?.cancel()
        if (Storage.getVaultUri(this) == null) {
            labelsState.value = emptyList()
            notesState.value = NotesUiState.NoVault
            return
        }
        if (Storage.isCloudChoicePending(this)) {
            labelsState.value = emptyList()
            notesState.value = NotesUiState.CloudChoice
            // Back from the cloud screen with an account: the choice is made, the notes and the tour follow.
            loadJob = lifecycleScope.launch {
                if (withContext(Dispatchers.IO) { CloudPreviewStore(this@NotesListActivity).credentials() } == null) return@launch
                Storage.setCloudChoicePending(this@NotesListActivity, false)
                reload(rescheduleReminders)
            }
            return
        }
        val requestEpoch = ++stateEpoch
        val folder = folderFlow.value
        val startedAt = SystemClock.elapsedRealtime()
        labelsState.value = Storage.getLabels(this)
        if (notesState.value !is NotesUiState.Loaded) notesState.value = NotesUiState.Loading
        // Like the board, a label keeps its archived notes on screen until they are read again. Not after Archive or Trash: notes were put back or deleted there.
        labelArchiveJob?.cancel()
        if (folder != NoteFolder.NOTES) labelArchive.value = null
        loadJob = lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                Storage.noteWriteMutex.withLock { Storage.listNotes(this@NotesListActivity, folder) }
            }
            if (requestEpoch != stateEpoch) {
                if (folder == NoteFolder.NOTES) loadLabelArchive()
                return@launch
            }
            notesState.value = result.fold(
                onSuccess = { NotesUiState.Loaded(sortNotes(it, sortModeFlow.value)) },
                onFailure = { NotesUiState.Error(it.message ?: getString(R.string.error_unknown)) },
            )
            val notes = result.getOrNull() ?: return@launch
            Log.i("JotDropStartup", "cards_ready_ms=${SystemClock.elapsedRealtime() - startedAt}; count=${notes.size}")

            // Only now, so the cards of the board are never later for it; the maintenance below reads the same files and waits.
            if (folder == NoteFolder.NOTES) {
                loadLabelArchive()
                labelArchiveJob?.join()
            }

            // Publish cards first. Discovery and overdue reminders must not hold the spinner open.
            val maintenanceStarted = SystemClock.elapsedRealtime()
            val updated = withContext(Dispatchers.IO) {
                Storage.refreshLabels(this@NotesListActivity)
                currentCoroutineContext().ensureActive()
                if (folder == NoteFolder.NOTES && rescheduleReminders &&
                    ReminderScheduler.rescheduleAll(this@NotesListActivity, notes)) {
                    Storage.noteWriteMutex.withLock {
                        notes.map { note ->
                            if (note.meta.reminderRepeat != null) Storage.refreshNoteSummary(this@NotesListActivity, note) ?: note
                            else note
                        }
                    }
                } else null
            }
            if (requestEpoch != stateEpoch) return@launch
            labelsState.value = Storage.getLabels(this@NotesListActivity)
            if (updated != null) notesState.value = NotesUiState.Loaded(sortNotes(updated, sortModeFlow.value))
            Log.i("JotDropStartup", "maintenance_ms=${SystemClock.elapsedRealtime() - maintenanceStarted}")
        }
    }

    private fun loadLabelArchive() {
        labelArchiveJob?.cancel()
        val startedAt = SystemClock.elapsedRealtime()
        labelArchiveJob = lifecycleScope.launch {
            val notes = withContext(Dispatchers.IO) { Storage.listLabelArchive(this@NotesListActivity) }
            labelArchive.value = sortNotes(notes, sortModeFlow.value)
            Log.i("JotDropStartup", "label_archive_ready_ms=${SystemClock.elapsedRealtime() - startedAt}; count=${notes.size}")
        }
    }

    /** Archived or restored inside a label: the card goes to the label's other part at once, without leaving the screen first. */
    private fun noteMoved(from: Uri, to: Uri, archived: Boolean) {
        if (folderFlow.value != NoteFolder.NOTES) return
        val board = (notesState.value as? NotesUiState.Loaded)?.notes ?: return
        val archive = labelArchive.value ?: return
        val note = (if (archived) board else archive).firstOrNull { it.uri == from }?.copy(uri = to) ?: return
        stateEpoch++
        labelArchiveJob?.cancel()
        // A list read a moment ago may have the note at its new place already; twice the same card stops the grid.
        fun List<NoteSummary>.without() = filter { it.uri != from && it.uri != to }
        notesState.value = NotesUiState.Loaded(if (archived) board.without() else sortNotes(board.without() + note, sortModeFlow.value))
        labelArchive.value = if (archived) sortNotes(archive.without() + note, sortModeFlow.value) else archive.without()
    }

    /** A change to a card at the end of a label ([change] null: it is gone) shows at once: the refresh that follows needs seconds for the archive. */
    private fun archivedChanged(uri: Uri, change: (NoteSummary) -> NoteSummary?) {
        val archive = labelArchive.value ?: return
        if (archive.none { it.uri == uri }) return
        // What is being read now may still be from before this change.
        labelArchiveJob?.cancel()
        labelArchive.value = archive.mapNotNull { if (it.uri == uri) change(it) else it }
    }

    private fun setSortMode(mode: NoteSortMode) {
        sortModeFlow.value = mode
        Storage.saveSortMode(this, mode)
        labelArchive.value = labelArchive.value?.let { sortNotes(it, mode) }
        val loaded = notesState.value as? NotesUiState.Loaded
        if (loaded != null) notesState.value = NotesUiState.Loaded(sortNotes(loaded.notes, mode)) else reload()
    }

    private fun updateLoadedNotes(change: (List<NoteSummary>) -> List<NoteSummary>) {
        labelArchive.value?.let { archive ->
            val changed = change(archive)
            if (changed != archive) {
                labelArchive.value = sortNotes(changed, sortModeFlow.value)
                // What is being read now may still be from before this change.
                if (labelArchiveJob?.isActive == true) loadLabelArchive()
            }
        }
        val loaded = notesState.value as? NotesUiState.Loaded
        if (loaded != null) {
            stateEpoch++
            notesState.value = NotesUiState.Loaded(sortNotes(change(loaded.notes), sortModeFlow.value))
        } else reload()
    }

    private fun moveNote(moved: NoteSummary, finalOrder: List<NoteSummary>) {
        stateEpoch++
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                Storage.noteWriteMutex.withLock {
                    Storage.applyManualOrder(this@NotesListActivity, moved, finalOrder)
                }
            }
            result.onSuccess { assignments ->
                updateLoadedNotes { notes -> notes.map { note ->
                    val order = assignments[note.uri.toString()]
                    if (order != null) note.copy(meta = note.meta.copy(order = order))
                    else note
                } }
            }.onFailure { err ->
                Toast.makeText(
                    this@NotesListActivity,
                    err.message ?: getString(R.string.error_generic),
                    Toast.LENGTH_SHORT,
                ).show()
                reload()
            }
        }
    }

    private fun handleRecordToggle() {
        if (!requireVaultOrPromptSettings()) return
        if (isRecording.value) {
            stopAndShowConfirm()
            return
        }
        if (pendingMemo.value != null) return // confirm-dialog staat al open
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) {
            beginRecording()
        } else {
            recordPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    private fun beginRecording() {
        recorder.start().onSuccess {
            isRecording.value = true
        }.onFailure { err ->
            Toast.makeText(
                this,
                getString(R.string.record_start_failed, err.message ?: err.javaClass.simpleName),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    private fun stopAndShowConfirm() {
        recorder.stopAndFinalize().onSuccess { memo ->
            pendingMemo.value = memo
        }.onFailure { err ->
            Toast.makeText(
                this,
                getString(R.string.record_too_short, err.message ?: err.javaClass.simpleName),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    private fun saveMemo(memo: VoiceMemoRecorder.RecordedMemo) {
        stateEpoch++
        val app = applicationContext
        VoiceMemoSave.save(
            action = {
                Storage.noteWriteMutex.withLock {
                    Storage.saveVoiceMemoNote(app, memo.file, memo.durationMs)
                }
            },
            onSaved = { VoiceMemoRecordingService.clearPending(app) },
        )
    }

    private fun discardPendingMemo() {
        if (isSavingMemo.value) return
        pendingMemo.value?.file?.delete()
        recorder.clearPending()
    }

    private fun togglePin(note: NoteSummary) {
        val newMeta = note.meta.copy(pinned = !note.meta.pinned)
        val epoch = (pinEpochs[note.uri] ?: 0L) + 1L
        pinEpochs[note.uri] = epoch
        stateEpoch++
        // The card jumps on this frame. The write waits for noteWriteMutex, which a list scan or a sync can hold for seconds,
        // so the screen must not wait for it (same approach as the checklist ticks).
        updateLoadedNotes { notes -> notes.map { if (it.uri == note.uri) it.copy(meta = newMeta) else it } }
        val tappedAt = SystemClock.elapsedRealtime()
        lifecycleScope.launch {
            // Not cancellable: the card already shows the new state, so closing or turning the screen must not drop the write.
            val result = withContext(NonCancellable + Dispatchers.IO) {
                Storage.noteWriteMutex.withLock {
                    val gotLockAt = SystemClock.elapsedRealtime()
                    val written = Storage.updateNoteMeta(this@NotesListActivity, note.uri, newMeta)
                        .map { Storage.lastModified(this@NotesListActivity, note.uri, note.lastModified) }
                    // Timing only, no note text: shows whether a tap waited for the lock or the write itself was slow.
                    Log.i("JotDropPin", "lock_wait_ms=${gotLockAt - tappedAt}; write_ms=${SystemClock.elapsedRealtime() - gotLockAt}")
                    written
                }
            }
            // A later tap owns the card now; never put its state back with this older result.
            if (pinEpochs[note.uri] != epoch) return@launch
            result.onSuccess { lastModified ->
                updateLoadedNotes { notes -> notes.map { if (it.uri == note.uri) it.copy(lastModified = lastModified) else it } }
            }.onFailure { err ->
                Toast.makeText(this@NotesListActivity, err.message ?: getString(R.string.error_generic), Toast.LENGTH_SHORT).show()
                // The file did not change, so the card goes back to what the file says.
                updateLoadedNotes { notes -> notes.map { if (it.uri == note.uri) it.copy(meta = it.meta.copy(pinned = note.meta.pinned)) else it } }
            }
        }
    }

    private fun toggleChecklist(note: NoteSummary, index: Int) {
        checklistSettling[note.uri]?.takeIf { it.isActive }?.let { settling ->
            // The card still shows the order from before a task moved: this tap waits, then ticks the same task at its
            // new place (otherwise the guard against an outdated card would refuse it).
            val key = previewTaskKeys(previewTaskRows(note.snippet))[index] ?: return
            lifecycleScope.launch {
                settling.join()
                val current = ((notesState.value as? NotesUiState.Loaded)?.notes.orEmpty() + labelArchive.value.orEmpty()).firstOrNull { it.uri == note.uri } ?: return@launch
                val at = previewTaskKeys(previewTaskRows(current.snippet)).entries.firstOrNull { it.value == key }?.key ?: return@launch
                toggleChecklist(current, at)
            }
            return
        }
        val epoch = (checklistEpochs[note.uri] ?: 0L) + 1L
        checklistEpochs[note.uri] = epoch
        stateEpoch++
        val move = Storage.getMoveChecked(this)
        val tappedAt = android.os.SystemClock.uptimeMillis()
        val shown = toggleChecklistText(note.snippet, index) ?: note.snippet
        // The card responds on this frame; durable SAF IO and cloud sync follow in the background.
        updateLoadedNotes { notes -> notes.map {
            if (it.uri == note.uri) it.copy(snippet = toggleChecklistText(it.snippet, index) ?: it.snippet)
            else it
        } }
        val job = lifecycleScope.launch {
            // Not cancellable: the card already shows the tick, so closing or turning the screen must not drop the write.
            val result = withContext(NonCancellable + Dispatchers.IO) {
                Storage.noteWriteMutex.withLock {
                    Storage.toggleChecklistItem(this@NotesListActivity, note.uri, index, note.snippet).map {
                        Storage.refreshNoteSummary(this@NotesListActivity, note)
                    }
                }
            }
            result.onSuccess { updated ->
                // A later tap owns the card now; never put its optimistic change back with this older result.
                if (checklistEpochs[note.uri] == epoch) {
                    if (updated == null) reload()
                    else {
                        // A task that moved in the note takes its new place only after the pen has struck it through.
                        if (move && !sameChecklistPreview(updated.snippet, shown)) {
                            delay(STRIKE_MS + 50 - (android.os.SystemClock.uptimeMillis() - tappedAt))
                        }
                        if (checklistEpochs[note.uri] == epoch) updateLoadedNotes { notes -> notes.map { if (it.uri == note.uri) updated else it } }
                    }
                }
            }.onFailure { err ->
                Toast.makeText(
                    this@NotesListActivity,
                    err.message ?: getString(R.string.error_generic),
                    Toast.LENGTH_SHORT,
                ).show()
                if (checklistEpochs[note.uri] == epoch) reload()
            }
        }
        if (move) checklistSettling[note.uri] = job
    }
}

/**
 * Wegklikbare balk bovenaan het dashboard die meldt dat er een nieuwere release
 * is. Toont een update-icoon + tekst (niet alleen kleur — kleurenblind-veilig),
 * een "Bekijken"-knop naar de release-pagina en een ×-knop om te negeren.
 */
@Composable
private fun UpdateBanner(version: String, onView: () -> Unit, onDismiss: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(start = 12.dp, top = 4.dp, end = 4.dp, bottom = 4.dp),
        ) {
            Icon(Icons.Filled.SystemUpdate, contentDescription = null)
            Text(
                text = stringResource(R.string.update_available, version),
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onView) { Text(stringResource(R.string.update_view)) }
            IconButton(onClick = onDismiss) {
                Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.update_dismiss))
            }
        }
    }
}

/**
 * Recycling-hint voor de LazyGrid: kaarten met dezelfde lay-out-vorm
 * (thumbnail / audio-banner / alleen tekst) hergebruiken elkaars compositie
 * tijdens scroll, wat het stotteren bij veel kaarten vermindert.
 */
private fun noteContentType(note: NoteSummary): String = when {
    note.thumbnailUri != null -> "thumb"
    note.audioBasename != null -> "audio"
    else -> "text"
}

private fun sortNotes(notes: List<NoteSummary>, mode: NoteSortMode): List<NoteSummary> {
    // Eén format-instantie, key vooraf berekend (SimpleDateFormat is niet
    // thread-safe en parse() is relatief duur in een comparator).
    val fmt = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US)
    return notes
        .map { it to rankForSort(it, fmt, mode) }
        .sortedWith(
            // Gepind eerst, daarna oplopende rang. Bij gelijke rang breekt de
            // deterministische bestandsnaam de gelijkstand.
            compareByDescending<Pair<NoteSummary, Double>> { it.first.meta.pinned }
                .thenBy { it.second }
                .thenBy { it.first.filename }
        )
        .map { it.first }
}

private fun rankForSort(note: NoteSummary, fmt: SimpleDateFormat, mode: NoteSortMode): Double {
    return when (mode) {
        NoteSortMode.NEWEST -> -NoteOrder.noteCreatedMs(note.filename, note.lastModified, fmt).toDouble()
        NoteSortMode.MANUAL -> NoteOrder.manualRank(note.meta.order, note.filename)
    }
}

sealed interface NotesUiState {
    data object Loading : NotesUiState
    data object NoVault : NotesUiState
    /** First start: the folder is chosen, the cloud choice is not made yet. */
    data object CloudChoice : NotesUiState
    data class Loaded(val notes: List<NoteSummary>) : NotesUiState
    data class Error(val message: String) : NotesUiState
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NotesListScreen(
    stateFlow: StateFlow<NotesUiState>,
    folderFlow: StateFlow<NoteFolder>,
    labelsFlow: StateFlow<List<String>>,
    labelArchiveFlow: StateFlow<List<NoteSummary>?>,
    onNoteMoved: (from: Uri, to: Uri, archived: Boolean) -> Unit,
    onArchivedChanged: (Uri, (NoteSummary) -> NoteSummary?) -> Unit,
    onFolderChange: (NoteFolder) -> Unit,
    sortModeFlow: StateFlow<NoteSortMode>,
    onRefresh: () -> Unit,
    onPullRefresh: suspend () -> Unit,
    onOpenSettings: () -> Unit,
    onWelcome: () -> Unit,
    onKeepImport: () -> Unit,
    onCloudChoice: (provider: String?) -> Unit,
    tutorialPendingFlow: StateFlow<Boolean>,
    onTutorialDone: () -> Unit,
    onNewNote: (String?) -> Unit,
    onTakePhoto: () -> Unit,
    onPickPhoto: () -> Unit,
    onDraw: () -> Unit,
    onOcrCamera: () -> Unit,
    onOcrGallery: () -> Unit,
    onScanDocument: () -> Unit,
    isRecordingFlow: StateFlow<Boolean>,
    pendingMemoFlow: StateFlow<VoiceMemoRecorder.RecordedMemo?>,
    isSavingMemoFlow: StateFlow<Boolean>,
    onToggleRecord: () -> Unit,
    onSaveMemo: (VoiceMemoRecorder.RecordedMemo) -> Unit,
    onDiscardMemo: () -> Unit,
    onOpenNote: (NoteSummary, List<Uri>) -> Unit,
    onTogglePin: (NoteSummary) -> Unit,
    onToggleChecklist: (NoteSummary, Int) -> Unit,
    onSetSortMode: (NoteSortMode) -> Unit,
    onMoveNote: (NoteSummary, List<NoteSummary>) -> Unit,
) {
    val isRecording by isRecordingFlow.collectAsState()
    val pendingMemo by pendingMemoFlow.collectAsState()
    val tutorialPending by tutorialPendingFlow.collectAsState()
    val tutorialAnchors = remember { mutableStateMapOf<TutorialTarget, Rect>() }
    var tutorialStep by rememberSaveable { mutableStateOf(0) }
    val isSavingMemo by isSavingMemoFlow.collectAsState()
    val state by stateFlow.collectAsState()
    val folder by folderFlow.collectAsState()
    val storedLabels by labelsFlow.collectAsState()
    ReportDrawnWhen { state !is NotesUiState.Loading }
    val sortMode by sortModeFlow.collectAsState()
    val snackbarHostState = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var oneColumn by remember { mutableStateOf(Storage.getOneColumn(context)) }
    var straightCards by remember { mutableStateOf(Storage.getStraightCards(context)) }
    var cardImages by remember { mutableStateOf(Storage.getCardImages(context)) }
    val openTesterLink: (String) -> Unit = { url ->
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            Toast.makeText(context, context.getString(R.string.toast_error, e.message ?: ""), Toast.LENGTH_SHORT).show()
        }
    }
    val dark = isSystemInDarkTheme()
    val bgBrush = remember(dark) { screenBackgroundBrush(dark) }
    var searchQuery by remember { mutableStateOf("") }
    var selectedTags by remember { mutableStateOf<Set<String>>(emptySet()) }
    var tagSheetOpen by remember { mutableStateOf(false) }
    var selectionMode by remember { mutableStateOf(false) }
    var selectedNoteUris by remember { mutableStateOf<Set<Uri>>(emptySet()) }
    var showBulkArchiveDialog by remember { mutableStateOf(false) }
    var showBulkDeleteDialog by remember { mutableStateOf(false) }
    // Deleting several notes, or a conflict copy whose choice runs as a sync, takes a while: how far it is (#156). Null when nothing runs.
    var deleteProgress by remember { mutableStateOf<DeleteProgress?>(null) }
    var stopDeleting by remember { mutableStateOf(false) }
    var updateInfo by remember { mutableStateOf<UpdateInfo?>(null) }
    var overflowOpen by remember { mutableStateOf(false) }
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    var remindersOnly by remember { mutableStateOf(false) }
    var labelManagerOpen by remember { mutableStateOf(false) }
    var selectedLabel by rememberSaveable { mutableStateOf<String?>(null) }
    var paperTipClosed by remember { mutableStateOf(context.getSharedPreferences(PAPER_PREFS, android.content.Context.MODE_PRIVATE).getBoolean(PAPER_TIP_CLOSED, false)) }
    var bulkLabelsOpen by remember { mutableStateOf(false) }
    var bulkColorOpen by remember { mutableStateOf(false) }
    var helpOpen by remember { mutableStateOf(false) }
    // Many notes gone from this phone (design A10): the list whose question is open. Held here, not by the card, which leaves the screen when the notes come back.
    var missingAsked by remember { mutableStateOf<CloudMissingList?>(null) }
    // The note a card's own menu acts on; without it the dialogs act on the selected notes.
    var cardTarget by remember { mutableStateOf<Uri?>(null) }
    // Paper drawer: the note whose expiry date is being set from its card.
    var expiresTarget by remember { mutableStateOf<NoteSummary?>(null) }
    var cardFolderCopy by remember { mutableStateOf<Boolean?>(null) }
    var cardFolders by remember { mutableStateOf<List<String>?>(null) }

    // Eenmalige, throttled update-check (max 1x/dag) bij openen van het dashboard.
    // Banner verschijnt alleen als de gevonden versie niet eerder is weggetikt.
    LaunchedEffect(Unit) {
        val info = UpdateChecker.check(context, force = false)
        if (info != null && !UpdateChecker.isDismissed(context, info.version)) {
            updateInfo = info
        }
    }

    // Bron-notities + afgeleiden — gelift uit de Loaded-tak zodat de selection
    // top-bar (op Scaffold-niveau) toegang heeft tot het gefilterde aantal voor
    // "Alles selecteren".
    val loadedNotes = (state as? NotesUiState.Loaded)?.notes.orEmpty()
    // Like Keep: a label also shows its archived notes, last, under "Archive". They are read after the board.
    val labelArchive by labelArchiveFlow.collectAsState()
    val showsArchive = ArchiveInLabel.shows(folder == NoteFolder.NOTES, remindersOnly, selectedLabel)
    val archiveLoading = showsArchive && labelArchive == null
    val archivedInLabel = remember(labelArchive, selectedLabel, showsArchive) {
        if (showsArchive) applyFilters(labelArchive.orEmpty(), "", emptySet(), selectedLabel) else emptyList()
    }
    val boardNotes = remember(loadedNotes, archivedInLabel) { loadedNotes + archivedInLabel }
    // Conflict copies whose note still waits for a choice (design A6): their card opens the comparison, and throwing
    // one away is choosing the version on this phone. Any other copy is a note like the rest.
    // Read again after every sync, also when the list itself did not change, and once more at the moment a copy is thrown away.
    val readWaitingCopies: suspend () -> Map<Uri, CloudSyncConflict> = {
        withContext(Dispatchers.IO) {
            runCatching {
                val copies = boardNotes.filter { it.filename.contains(CLOUD_CONFLICT_MARK) }
                val waiting = if (copies.isEmpty()) emptyList() else CloudSyncManager.conflicts(context)
                copies.mapNotNull { note -> CloudSyncManager.conflictOfCopy(context, note.uri, waiting)?.let { note.uri to it } }.toMap()
            }.getOrDefault(emptyMap())
        }
    }
    // Extra copies (#175): a copy of the own notes whose note waits for no choice any more, also not for one that sync on
    // pause keeps from being made. Its card says so and offers to keep it as a note or to move it to the trash. In a
    // group this phone does not know whether a copy still waits, so a group's copy is never one of them.
    // Null while a sync runs and after one that was cut off: it may have written a copy without saving that its note waits.
    val readExtraCopies: suspend () -> Set<Uri>? = {
        withContext(Dispatchers.IO) {
            runCatching {
                val copies = boardNotes.filter { it.filename.contains(CLOUD_CONFLICT_MARK) && it.space == null }
                if (copies.isEmpty()) emptySet()
                else if (!CloudSyncManager.conflictsKnown(context)) null
                else CloudSyncManager.conflicts(context, paused = true).let { waiting -> copies.filter { CloudSyncManager.conflictOfCopy(context, it.uri, waiting) == null }.map { it.uri }.toSet() }
            }.getOrDefault(emptySet())
        }
    }
    val syncTick by CloudSyncManager.changes.collectAsState()
    var waitingCopies by remember { mutableStateOf(emptyMap<Uri, CloudSyncConflict>()) }
    var extraCopies by remember { mutableStateOf(emptySet<Uri>()) }
    var extraCopyTarget by remember { mutableStateOf<NoteSummary?>(null) }
    // While it is not known which copies are extra, the ones that were stay so: a copy does not start to wait again for the cloud version it holds.
    LaunchedEffect(boardNotes, syncTick) {
        waitingCopies = readWaitingCopies()
        readExtraCopies()?.let { extraCopies = it }
    }
    val tagsByFrequency = remember(boardNotes) {
        boardNotes.flatMap { it.meta.allTags }
            .groupingBy { it }.eachCount()
            .entries
            .sortedWith(
                compareByDescending<Map.Entry<String, Int>> { it.value }
                    .thenBy { it.key.lowercase() }
            )
            .map { it.key }
    }
    val allTagsAlpha = remember(boardNotes) {
        boardNotes.flatMap { it.meta.allTags }
            .distinctBy { it.lowercase() }.sortedBy { it.lowercase() }
    }
    val allLabels = remember(loadedNotes, storedLabels) {
        (storedLabels + loadedNotes.flatMap { it.meta.labels })
            .distinctBy { it.lowercase() }.sortedBy { it.lowercase() }
    }
    val visibleTags = remember(tagsByFrequency, selectedTags) {
        val top = tagsByFrequency.take(TAG_CHIPS_TOP_N)
        val extraSelected = selectedTags.filter { it !in top }.sortedBy { it.lowercase() }
        (top + extraSelected).distinct()
    }
    val overflowCount = (tagsByFrequency.size - visibleTags.size).coerceAtLeast(0)
    val filtered = remember(loadedNotes, searchQuery, selectedTags, selectedLabel, remindersOnly) {
        if (loadedNotes.isEmpty()) emptyList()
        else applyFilters(loadedNotes, searchQuery, selectedTags, selectedLabel).filter {
            !remindersOnly || !it.meta.reminder.isNullOrBlank()
        }
    }
    val filteredArchive = remember(archivedInLabel, searchQuery, selectedTags) { applyFilters(archivedInLabel, searchQuery, selectedTags, null) }
    val archivedUris = remember(archivedInLabel) { archivedInLabel.map { it.uri }.toSet() }

    // Selection-helpers — gewone lambdas (geen @Composable) zodat ze in callbacks/
    // dialog-onConfirm-handlers gebruikt kunnen worden.
    val exitSelection: () -> Unit = {
        selectionMode = false
        selectedNoteUris = emptySet()
    }
    val actionUris = cardTarget?.let { setOf(it) } ?: selectedNoteUris
    val finishAction: () -> Unit = {
        if (cardTarget != null) cardTarget = null else exitSelection()
    }
    val toggleSelect: (Uri) -> Unit = { uri ->
        val newSet = if (uri in selectedNoteUris) selectedNoteUris - uri else selectedNoteUris + uri
        selectedNoteUris = newSet
        if (newSet.isEmpty()) selectionMode = false
    }
    val enterSelection: (Uri) -> Unit = { uri ->
        selectionMode = true
        selectedNoteUris = setOf(uri)
    }
    val selectAll: () -> Unit = {
        selectedNoteUris = (filtered + filteredArchive).filter { it.space == null }.map { it.uri }.toSet()
    }
    val onCardClick: (NoteSummary) -> Unit = { note ->
        if (selectionMode) {
            if (note.space == null) toggleSelect(note.uri)
        } else {
            // Kaartvolgorde zoals het grid rendert (gepind eerst, dan de rest) —
            // daarmee kan de editor naar de vorige/volgende notitie navigeren.
            val ordered = filtered.filter { it.meta.pinned } + filtered.filter { !it.meta.pinned } + filteredArchive
            onOpenNote(note, ordered.map { it.uri })
        }
    }
    val onCardLongClick: (NoteSummary) -> Unit = { note ->
        // In manual order the grid sends the long press here too. Out of a group's folder means gone for everyone, so no selecting.
        if (note.space == null) { if (selectionMode) toggleSelect(note.uri) else enterSelection(note.uri) }
    }

    // BackHandler: in selection-mode vangt back-button af om uit te stappen
    // in plaats van naar het systeem-home-scherm te gaan.
    BackHandler(enabled = selectionMode) { exitSelection() }
    BackHandler(enabled = !selectionMode && drawerState.isOpen) {
        scope.launch { drawerState.close() }
    }
    BackHandler(enabled = !selectionMode && !drawerState.isOpen &&
        (folder != NoteFolder.NOTES || remindersOnly || selectedTags.isNotEmpty() || selectedLabel != null)) {
        onFolderChange(NoteFolder.NOTES)
        remindersOnly = false
        selectedTags = emptySet()
        selectedLabel = null
        searchQuery = ""
    }

    fun navigate(next: NoteFolder, reminders: Boolean, label: String?) {
        exitSelection()
        searchQuery = ""
        remindersOnly = reminders
        selectedTags = emptySet()
        selectedLabel = label
        onFolderChange(next)
        scope.launch { drawerState.close() }
    }

    val screenTitle = when {
        folder == NoteFolder.ARCHIVE -> stringResource(R.string.nav_archive)
        folder == NoteFolder.TRASH -> stringResource(R.string.nav_trash)
        remindersOnly -> stringResource(R.string.nav_reminders)
        selectedLabel != null -> selectedLabel!!
        else -> stringResource(R.string.app_name)
    }

    // A link opens at once, like a link chip on the website and in Obsidian.
    val onUrlClick: (String) -> Unit = { url ->
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (e: Throwable) {
            Toast.makeText(
                context,
                context.getString(R.string.toast_error, e.message ?: ""),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }
    // A label or tag chip on a card filters the notes by it; a second tap clears that filter.
    val onChipLabel: (String) -> Unit = { label ->
        selectedLabel = if (selectedLabel.equals(label, ignoreCase = true)) null else label
    }
    val onChipTag: (String) -> Unit = { tag ->
        selectedTags = if (tag in selectedTags) selectedTags - tag else selectedTags + tag
    }
    // The conflict copy's card opens the comparison of the note it belongs to: by its whole path, so a note of the same name in another folder is never taken for it.
    val onResolveConflict: (NoteSummary) -> Unit = { note ->
        waitingCopies[note.uri]?.let { context.startActivity(Intent(context, CloudActivity::class.java).putExtra(CloudActivity.EXTRA_RESOLVE, it.path)) }
    }
    // Attach file from the card's menu: the files go into the note without opening it, like the plugin and the website.
    var attachTarget by rememberSaveable { mutableStateOf<String?>(null) }
    val refused by attachProblems.collectAsState()
    val attachFilesLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        val target = attachTarget?.let(Uri::parse)
        attachTarget = null
        if (target == null || uris.isEmpty()) return@rememberLauncherForActivityResult
        val app = context.applicationContext
        scope.launch {
            // Not cancellable: turning the phone between the copy and the note would leave the files in no note at all.
            withContext(NonCancellable) {
                val outcome = withContext(Dispatchers.IO) { Attachments.copy(app, uris, Storage.spaceIdOf(target)) }
                val written = if (outcome.names.isEmpty()) Result.success(Unit) else withContext(Dispatchers.IO) {
                    Storage.noteWriteMutex.withLock { Storage.appendAttachmentEmbeds(app, target, outcome.names) }
                }
                written.fold(
                    { Attachments.toastAttached(app, outcome.names) },
                    { Toast.makeText(app, app.getString(R.string.toast_error, it.message ?: ""), Toast.LENGTH_SHORT).show() },
                )
                attachProblems.value = outcome.problems
                if (outcome.names.isNotEmpty()) notesSaved.value++
            }
        }
    }
    if (refused.isNotEmpty()) AttachProblemsDialog(refused) { attachProblems.value = emptyList() }
    val onCardAction: (NoteSummary, CardAction) -> Unit = { note, action ->
        when (action) {
            CardAction.ATTACH -> {
                attachTarget = note.uri.toString()
                runCatching { attachFilesLauncher.launch(arrayOf("*/*")) }.onFailure {
                    attachTarget = null
                    Toast.makeText(context, context.getString(R.string.toast_error, it.message ?: ""), Toast.LENGTH_SHORT).show()
                }
            }
            CardAction.COLOR -> { cardTarget = note.uri; bulkColorOpen = true }
            CardAction.LABELS -> { cardTarget = note.uri; bulkLabelsOpen = true }
            CardAction.EXPIRES -> expiresTarget = note
            CardAction.DELETE -> { cardTarget = note.uri; showBulkDeleteDialog = true }
            CardAction.MOVE, CardAction.COPY -> {
                cardTarget = note.uri
                cardFolderCopy = action == CardAction.COPY
                cardFolders = null
                scope.launch { cardFolders = withContext(Dispatchers.IO) { Storage.listVaultFolders(context) } }
            }
            // Archiving is undone from the Archive in one tap, so it needs no question, like in Keep.
            CardAction.ARCHIVE -> scope.launch {
                ReminderScheduler.cancel(context, note.uri)
                val result = withContext(Dispatchers.IO) {
                    Storage.noteWriteMutex.withLock { Storage.archiveNote(context, note.uri) }
                }
                result.onSuccess { onNoteMoved(note.uri, it, true) }
                Toast.makeText(
                    context,
                    result.fold({ context.getString(R.string.toast_archived) }, { context.getString(R.string.toast_error, it.message ?: "") }),
                    Toast.LENGTH_SHORT,
                ).show()
                onRefresh()
            }
            CardAction.SHARE -> context.startActivity(Intent(context, CloudActivity::class.java).putExtra(CloudActivity.EXTRA_SHARE, note.uri.toString()))
            CardAction.LINK -> context.startActivity(Intent(context, CloudActivity::class.java).putExtra(CloudActivity.EXTRA_LINK, note.uri.toString()))
            CardAction.GROUP -> context.startActivity(Intent(context, CloudActivity::class.java))
            CardAction.ASK -> context.startActivity(AskActivity.intent(context, note.uri))
            CardAction.SUMMARIZE -> context.startActivity(AskActivity.intent(context, note.uri, summarize = true, shared = note.space != null))
            CardAction.TRANSCRIBE -> context.startActivity(AskActivity.intent(context, note.uri, action = "transcribe"))
            CardAction.READ_PHOTO -> context.startActivity(AskActivity.intent(context, note.uri, action = "photo"))
            CardAction.RECEIPT -> context.startActivity(AskActivity.intent(context, note.uri, action = "receipt"))
            CardAction.MOVE_TO_MINE -> scope.launch {
                val result = withContext(Dispatchers.IO) {
                    Storage.noteWriteMutex.withLock { Storage.moveNoteOutOfSpace(context, note.uri, note.space!!.id, keepSource = note.space.frozen || note.space.gone) }
                }
                Toast.makeText(context, result.fold({ context.getString(R.string.toast_moved_to_mine) }, { context.getString(R.string.toast_error, it.message ?: "") }), Toast.LENGTH_SHORT).show()
                onRefresh()
            }
            CardAction.RESTORE -> scope.launch {
                val result = withContext(Dispatchers.IO) {
                    Storage.noteWriteMutex.withLock { Storage.restoreNote(context, note.uri) }
                }
                result.onSuccess { onNoteMoved(note.uri, it, false) }
                if (result.isSuccess) withContext(Dispatchers.IO) { ReminderScheduler.rescheduleAll(context) }
                Toast.makeText(
                    context,
                    result.fold({ context.getString(R.string.toast_restored) }, { context.getString(R.string.toast_error, it.message ?: "") }),
                    Toast.LENGTH_SHORT,
                ).show()
                onRefresh()
            }
        }
    }

    val tutorialActive = tutorialPending && state is NotesUiState.Loaded && folder == NoteFolder.NOTES &&
        !remindersOnly && !selectionMode && !isRecording && pendingMemo == null && !drawerState.isOpen
    ModalNavigationDrawer(
        drawerState = drawerState,
        gesturesEnabled = !selectionMode && !isRecording && !tutorialActive,
        drawerContent = {
            JotDropDrawer(
                labels = allLabels,
                folder = folder,
                remindersOnly = remindersOnly,
                selectedLabel = selectedLabel,
                onNavigate = ::navigate,
                onManageLabels = {
                    scope.launch { drawerState.close() }
                    labelManagerOpen = true
                },
                onSettings = onOpenSettings,
                onCloud = {
                    scope.launch { drawerState.close() }
                    context.startActivity(Intent(context, CloudActivity::class.java))
                },
                onHelp = {
                    scope.launch { drawerState.close() }
                    helpOpen = true
                },
            )
        },
    ) {
    // Where the floating buttons start, so the last card can scroll clear of them (#131).
    var fabTop by remember { mutableStateOf<Float?>(null) }
    Box(modifier = Modifier.fillMaxSize().background(bgBrush)) {
    Scaffold(
        // Also moves the floating buttons: Scaffold itself keeps them clear of the bottom only (#135).
        modifier = Modifier.safeSidesPadding(),
        containerColor = Color.Transparent,
        topBar = {
            if (selectionMode) {
                val restores = folder != NoteFolder.NOTES || ArchiveInLabel.restores(selectedNoteUris, archivedUris)
                SelectionTopBar(
                    selectedCount = selectedNoteUris.size,
                    canSelectAll = selectedNoteUris.size < filtered.size + filteredArchive.size,
                    canBulkAct = selectedNoteUris.isNotEmpty(),
                    onExit = exitSelection,
                    onSelectAll = selectAll,
                    onLabels = { bulkLabelsOpen = true },
                    onColor = { bulkColorOpen = true },
                    restoreMode = restores,
                    onArchive = {
                        if (!restores) {
                            showBulkArchiveDialog = true
                        } else {
                            val toRestore = selectedNoteUris.toList()
                            scope.launch {
                                val (ok, fail) = bulkPerform(toRestore) { uri ->
                                    withContext(Dispatchers.IO) {
                                        Storage.noteWriteMutex.withLock { Storage.restoreNote(context, uri) }
                                    }.onSuccess { onNoteMoved(uri, it, false) }.map { }
                                }
                                // Restored URIs are in Notes, regardless of the currently displayed folder.
                                if (ok > 0) withContext(Dispatchers.IO) {
                                    ReminderScheduler.rescheduleAll(context)
                                }
                                Toast.makeText(context, context.getString(R.string.toast_bulk_partial, ok, fail), Toast.LENGTH_SHORT).show()
                                exitSelection()
                                onRefresh()
                            }
                        }
                    },
                    onDelete = { showBulkDeleteDialog = true },
                )
            } else {
                TopAppBar(
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Filled.Menu, stringResource(R.string.nav_open_menu))
                        }
                    },
                    title = {
                        Column {
                            Text(
                                screenTitle,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.SemiBold,
                            )
                            // The number of notes shown, handwritten and a little askew, like the board in Joplin.
                            // Under the name, not next to it: next to it three buttons left too little width for "1000 notes".
                            if (state is NotesUiState.Loaded) Text(
                                pluralStringResource(R.plurals.notes_count, filtered.size, filtered.size),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                softWrap = false,
                                fontFamily = Handwriting,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 17.sp,
                                lineHeight = 18.sp,
                                color = if (isSystemInDarkTheme()) PlayfulAmber else Color(0xFF8A5A00),
                                modifier = Modifier.graphicsLayer { rotationZ = -2f },
                            )
                        }
                    },
                    actions = {
                        // Ask JotDrop: AI with the user's own key; off until they choose a service in Settings.
                        IconButton(onClick = { context.startActivity(AskActivity.intent(context)) }) {
                            Icon(Icons.Filled.AutoAwesome, contentDescription = stringResource(R.string.ai_title))
                        }
                        IconButton(onClick = onOpenSettings) {
                            Icon(Icons.Filled.Settings, contentDescription = stringResource(R.string.action_settings))
                        }
                        Box {
                            IconButton(onClick = { overflowOpen = true }) {
                                Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more_options))
                            }
                            SafeDropdownMenu(
                                expanded = overflowOpen,
                                onDismissRequest = { overflowOpen = false },
                            ) {
                                // Sort order lives here so the note count in the title keeps its room.
                                // The active choice has a check mark, not just a colour.
                                Text(
                                    stringResource(R.string.sort_title),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.sort_newest)) },
                                    leadingIcon = {
                                        if (sortMode == NoteSortMode.NEWEST) {
                                            Icon(Icons.Filled.Check, contentDescription = null)
                                        } else {
                                            Spacer(Modifier.size(24.dp))
                                        }
                                    },
                                    onClick = {
                                        overflowOpen = false
                                        onSetSortMode(NoteSortMode.NEWEST)
                                    },
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.sort_manual)) },
                                    leadingIcon = {
                                        if (sortMode == NoteSortMode.MANUAL) {
                                            Icon(Icons.Filled.Check, contentDescription = null)
                                        } else {
                                            Spacer(Modifier.size(24.dp))
                                        }
                                    },
                                    onClick = {
                                        overflowOpen = false
                                        onSetSortMode(NoteSortMode.MANUAL)
                                    },
                                )
                                // Cards in one column or two: a choice per device. The active choice has a check mark.
                                Text(
                                    stringResource(R.string.view_title),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                )
                                for (single in listOf(false, true)) {
                                    DropdownMenuItem(
                                        text = { Text(stringResource(if (single) R.string.view_one_column else R.string.view_two_columns)) },
                                        leadingIcon = {
                                            if (oneColumn == single) {
                                                Icon(Icons.Filled.Check, contentDescription = null)
                                            } else {
                                                Spacer(Modifier.size(24.dp))
                                            }
                                        },
                                        onClick = {
                                            overflowOpen = false
                                            oneColumn = single
                                            Storage.saveOneColumn(context, single)
                                        },
                                    )
                                }
                                // Straight cards (#48): no tilt, no folded corner, no tape. A check mark when it is on.
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.view_straight_cards)) },
                                    leadingIcon = {
                                        if (straightCards) {
                                            Icon(Icons.Filled.Check, contentDescription = null)
                                        } else {
                                            Spacer(Modifier.size(24.dp))
                                        }
                                    },
                                    onClick = {
                                        overflowOpen = false
                                        straightCards = !straightCards
                                        Storage.saveStraightCards(context, straightCards)
                                    },
                                )
                                // Show images on cards (joplin-plugin-jotdrop #70): off, a card has no photo or drawing on top.
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.view_card_images)) },
                                    leadingIcon = {
                                        if (cardImages) {
                                            Icon(Icons.Filled.Check, contentDescription = null)
                                        } else {
                                            Spacer(Modifier.size(24.dp))
                                        }
                                    },
                                    onClick = {
                                        overflowOpen = false
                                        cardImages = !cardImages
                                        Storage.saveCardImages(context, cardImages)
                                    },
                                )
                                // Find duplicates (Ask JotDrop v2, part E): on this phone, without AI, also when the AI is off.
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.dup_title)) },
                                    leadingIcon = { Icon(Icons.Filled.ContentCopy, contentDescription = null) },
                                    onClick = {
                                        overflowOpen = false
                                        context.startActivity(Intent(context, DuplicatesActivity::class.java))
                                    },
                                )
                                // F-Droid brings its own updates, so its build has nothing to look for.
                                if (BuildConfig.FLAVOR == "play" || BuildConfig.UPDATE_CHECK) DropdownMenuItem(
                                    text = { Text(stringResource(R.string.update_check)) },
                                    leadingIcon = { Icon(Icons.Filled.SystemUpdate, contentDescription = null) },
                                    onClick = {
                                        overflowOpen = false
                                        scope.launch {
                                            if (BuildConfig.FLAVOR == "play") {
                                                try {
                                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.diexar.keepcapture")))
                                                } catch (e: Exception) {
                                                    snackbarHostState.showSnackbar(context.getString(R.string.toast_error, e.message ?: ""))
                                                }
                                                return@launch
                                            }
                                            val info = UpdateChecker.check(context, force = true)
                                            if (info != null) {
                                                updateInfo = info
                                            } else {
                                                snackbarHostState.showSnackbar(
                                                    context.getString(
                                                        R.string.update_up_to_date,
                                                        UpdateChecker.installedVersion(context) ?: "",
                                                    )
                                                )
                                            }
                                        }
                                    },
                                )
                            }
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Color.Transparent,
                        scrolledContainerColor = Color.Transparent,
                    ),
                )
            }
        },
        floatingActionButton = {
            // No folder yet: nothing can be saved, and the welcome screen's own buttons stay clear. Also while the cloud choice is open.
            if (state != NotesUiState.NoVault && state != NotesUiState.CloudChoice) Column(horizontalAlignment = Alignment.End, modifier = Modifier.onGloballyPositioned { fabTop = it.boundsInRoot().top }) {
                // Voicememo-knop bovenaan de stack. Tijdens opname switcht het
                // icoon naar Stop + krijgt een rode container — vormverschil
                // (mic ↔ stop) is de primaire feedback, niet alleen kleur.
                // In idle-state pakken we de FAB-default (primaryContainer) zodat
                // de mic-knop dezelfde kleur heeft als de foto- en plus-FAB.
                SmallFloatingActionButton(
                    onClick = onToggleRecord,
                    modifier = Modifier.onGloballyPositioned { tutorialAnchors[TutorialTarget.VOICE_MEMO] = it.boundsInRoot() },
                    containerColor = if (isRecording) {
                        MaterialTheme.colorScheme.errorContainer
                    } else {
                        MaterialTheme.colorScheme.primaryContainer
                    },
                    contentColor = if (isRecording) {
                        MaterialTheme.colorScheme.onErrorContainer
                    } else {
                        MaterialTheme.colorScheme.onPrimaryContainer
                    },
                ) {
                    Icon(
                        imageVector = if (isRecording) Icons.Filled.Stop else Icons.Filled.Mic,
                        contentDescription = stringResource(
                            if (isRecording) R.string.action_stop_recording else R.string.action_start_recording
                        ),
                    )
                }
                Spacer(Modifier.height(12.dp))
                var photoMenuExpanded by remember { mutableStateOf(false) }
                Box {
                    SmallFloatingActionButton(
                        onClick = { photoMenuExpanded = true },
                        modifier = Modifier.onGloballyPositioned { tutorialAnchors[TutorialTarget.PHOTO] = it.boundsInRoot() },
                    ) {
                        Icon(Icons.Filled.AddAPhoto, contentDescription = stringResource(R.string.action_add_photo))
                    }
                    SafeDropdownMenu(
                        expanded = photoMenuExpanded,
                        onDismissRequest = { photoMenuExpanded = false },
                    ) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.action_scan_document)) },
                            leadingIcon = { Icon(Icons.Filled.DocumentScanner, contentDescription = null) },
                            onClick = {
                                photoMenuExpanded = false
                                onScanDocument()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.action_take_photo)) },
                            leadingIcon = { Icon(Icons.Filled.CameraAlt, contentDescription = null) },
                            onClick = {
                                photoMenuExpanded = false
                                onTakePhoto()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.action_pick_from_gallery)) },
                            leadingIcon = { Icon(Icons.Filled.Image, contentDescription = null) },
                            onClick = {
                                photoMenuExpanded = false
                                onPickPhoto()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.action_ocr_camera)) },
                            leadingIcon = { Icon(Icons.Filled.TextFields, contentDescription = null) },
                            onClick = {
                                photoMenuExpanded = false
                                onOcrCamera()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.action_ocr_gallery)) },
                            leadingIcon = { Icon(Icons.Filled.TextFields, contentDescription = null) },
                            onClick = {
                                photoMenuExpanded = false
                                onOcrGallery()
                            },
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                SmallFloatingActionButton(onClick = onDraw) {
                    Icon(Icons.Filled.Draw, contentDescription = stringResource(R.string.action_new_drawing))
                }
                Spacer(Modifier.height(12.dp))
                // The main button of design A: amber with an ink edge and a hard shadow, and it presses in.
                val newNoteSource = remember { MutableInteractionSource() }
                val newNotePressed by newNoteSource.collectIsPressedAsState()
                val edge = MaterialTheme.colorScheme.onBackground
                val newNoteShape = RoundedCornerShape(10.dp, 10.dp, 18.dp, 10.dp)
                FloatingActionButton(
                    onClick = { onNewNote(selectedLabel) },
                    interactionSource = newNoteSource,
                    shape = newNoteShape,
                    containerColor = PlayfulAmber,
                    contentColor = PlayfulInk,
                    elevation = FloatingActionButtonDefaults.elevation(0.dp, 0.dp, 0.dp, 0.dp),
                    modifier = Modifier
                        .offset { if (newNotePressed) IntOffset(3.dp.roundToPx(), 3.dp.roundToPx()) else IntOffset.Zero }
                        .drawBehind {
                            if (!newNotePressed) translate(3.dp.toPx(), 3.dp.toPx()) { drawOutline(newNoteShape.createOutline(size, layoutDirection, this), edge) }
                        }
                        .border(1.5.dp, edge, newNoteShape)
                        .onGloballyPositioned { tutorialAnchors[TutorialTarget.NEW_NOTE] = it.boundsInRoot() },
                ) {
                    Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.action_new_note))
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            when (val s = state) {
                NotesUiState.Loading -> LoadingSpinner()
                NotesUiState.NoVault -> WelcomeState(onChooseFolder = onWelcome, onKeepImport = onKeepImport)
                NotesUiState.CloudChoice -> WelcomeCloudChoice(onChoice = onCloudChoice)
                is NotesUiState.Error -> EmptyState(
                    text = stringResource(R.string.error_with_message, s.message),
                    actionLabel = stringResource(R.string.retry),
                    onAction = onRefresh,
                )
                is NotesUiState.Loaded -> {
                    if (s.notes.isEmpty() && archivedInLabel.isEmpty() && !archiveLoading) {
                        Column(modifier = Modifier.fillMaxSize()) {
                            StartOverNotice()
                            if (folder != NoteFolder.TRASH) ClearedCopiesLine(onOpenTrash = { navigate(NoteFolder.TRASH, false, null) })
                            // An empty list is where this card matters most: every note may be gone from this phone.
                            MissingNotes(board = true, onReview = { missingAsked = it })
                            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                                if (folder == NoteFolder.NOTES && !remindersOnly && selectedLabel == null && selectedTags.isEmpty()) EmptyNotesHint()
                                else if (folder == NoteFolder.NOTES && PaperDrawer.isPaperDrawer(selectedLabel)) PaperDrawerIntro(onScan = onScanDocument)
                                else CenteredText(stringResource(R.string.empty_collection))
                            }
                        }
                    } else {
                        Column(modifier = Modifier.fillMaxSize()) {
                            if (folder == NoteFolder.NOTES && PaperDrawer.isPaperDrawer(selectedLabel) && !paperTipClosed && (filtered.isNotEmpty() || filteredArchive.isNotEmpty())) {
                                PaperDrawerTip(onClose = {
                                    paperTipClosed = true
                                    context.getSharedPreferences(PAPER_PREFS, android.content.Context.MODE_PRIVATE).edit().putBoolean(PAPER_TIP_CLOSED, true).apply()
                                })
                            }
                            updateInfo?.let { info ->
                                UpdateBanner(
                                    version = info.version,
                                    onView = {
                                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.url)))
                                    },
                                    onDismiss = {
                                        UpdateChecker.dismiss(context, info.version)
                                        updateInfo = null
                                    },
                                )
                            }
                            StartOverNotice()
                            SyncHoldLine()
                            if (folder != NoteFolder.TRASH) ClearedCopiesLine(onOpenTrash = { navigate(NoteFolder.TRASH, false, null) })
                            MissingNotes(board = true, onReview = { missingAsked = it })
                            SearchAndFilterBar(
                                query = searchQuery,
                                onQueryChange = { searchQuery = it },
                                visibleTags = visibleTags,
                                selectedTags = selectedTags,
                                overflowCount = overflowCount,
                                onTagToggle = { tag ->
                                    selectedTags = if (tag in selectedTags) selectedTags - tag else selectedTags + tag
                                },
                                onClearTags = { selectedTags = emptySet() },
                                onShowAllTags = { tagSheetOpen = true },
                            )
                            // weight(1f) zorgt dat de grid (of "no-results"-state) de rest
                            // van de hoogte krijgt naast de bar bovenin — anders raakt de
                            // verticale layout in de knoop.
                            // Pulling the list down past the top refreshes it and syncs with the cloud when that is on.
                            val pullState = rememberPullToRefreshState(enabled = { !selectionMode })
                            if (pullState.isRefreshing) {
                                LaunchedEffect(Unit) {
                                    try { onPullRefresh() } finally { pullState.endRefresh() }
                                }
                            }
                            Box(modifier = Modifier.weight(1f).fillMaxWidth().clipToBounds().nestedScroll(pullState.nestedScrollConnection)) {
                                if (filtered.isEmpty() && archiveLoading) LoadingSpinner()
                                else if (filtered.isEmpty() && filteredArchive.isEmpty()) {
                                    // A drawer without papers yet explains itself instead of saying nothing matched.
                                    if (folder == NoteFolder.NOTES && PaperDrawer.isPaperDrawer(selectedLabel) && searchQuery.isBlank()) PaperDrawerIntro(onScan = onScanDocument)
                                    else CenteredText(stringResource(R.string.empty_no_results))
                                } else {
                                    NotesGrid(
                                        notes = filtered,
                                        archivedNotes = filteredArchive,
                                        firstPinModifier = Modifier.onGloballyPositioned { tutorialAnchors[TutorialTarget.PIN] = it.boundsInRoot() },
                                        selectionMode = selectionMode,
                                        selectedUris = selectedNoteUris,
                                        // Archived cards do not drag: a drop can number the whole archive again, thousands of notes.
                                        manualMode = sortMode == NoteSortMode.MANUAL && folder == NoteFolder.NOTES,
                                        oneColumn = oneColumn,
                                        straightCards = straightCards,
                                        cardImages = cardImages,
                                        onCardClick = onCardClick,
                                        onCardLongClick = onCardLongClick,
                                        onTogglePin = onTogglePin,
                                        onToggleChecklist = onToggleChecklist,
                                        onUrlClick = onUrlClick,
                                        onMoveNote = onMoveNote,
                                        onLabelClick = onChipLabel,
                                        onTagClick = onChipTag,
                                        onResolveConflict = onResolveConflict,
                                        // In the trash a copy is what a choice gave up; there is nothing left to resolve from there.
                                        resolvable = if (folder == NoteFolder.TRASH) emptySet() else waitingCopies.keys,
                                        // In the trash a copy has its way out already: restore it or delete it for good.
                                        onExtraCopy = { extraCopyTarget = it },
                                        extraCopies = if (folder == NoteFolder.TRASH) emptySet() else extraCopies,
                                        cardActions = cardActionsFor(folder),
                                        onCardAction = onCardAction,
                                        archived = folder == NoteFolder.ARCHIVE,
                                        fabTop = fabTop,
                                    )
                                }
                                PullToRefreshContainer(state = pullState, modifier = Modifier.align(Alignment.TopCenter))
                            }
                        }
                    }
                }
            }
        }
    }
    if (tutorialActive) {
        FirstRunTutorial(
            anchors = if (filtered.isEmpty()) tutorialAnchors - TutorialTarget.PIN else tutorialAnchors,
            step = tutorialStep,
            onStep = { tutorialStep = it },
            onFinish = onTutorialDone,
        )
    }
    missingAsked?.let { list -> MissingDialog(list, onClose = { missingAsked = null }) }
    // An extra copy's own question (#175): keep it as a note of its own, which syncs from then on, or move it to the trash.
    extraCopyTarget?.let { copy ->
        val act: (Boolean) -> Unit = { keep ->
            extraCopyTarget = null
            scope.launch {
                // A sync that runs now is waited for, and none starts until this is done: what it leaves for a choice is saved when it ends.
                val result = CloudSyncManager.exclusive {
                    // What waits may have changed since the question was put: then the card's own button comes first.
                    // The sync that was waited for may also have cleared this copy itself: then there is nothing left to do.
                    if (copy.uri !in (readExtraCopies() ?: extraCopies) || androidx.documentfile.provider.DocumentFile.fromSingleUri(context, copy.uri)?.exists() != true) null
                    else Storage.noteWriteMutex.withLock { if (keep) Storage.keepCopyAsNote(context, copy.uri) else Storage.trashNote(context, copy.uri) }
                }
                if (result == null) {
                    waitingCopies = readWaitingCopies()
                    readExtraCopies()?.let { extraCopies = it }
                    Toast.makeText(context, R.string.copy_extra_changed, Toast.LENGTH_LONG).show()
                    return@launch
                }
                if (result.isSuccess) {
                    ReminderScheduler.cancel(context, copy.uri)
                    if (keep) withContext(Dispatchers.IO) { ReminderScheduler.rescheduleAll(context) }
                }
                Toast.makeText(
                    context,
                    result.fold({ context.getString(if (keep) R.string.copy_extra_kept else R.string.copy_extra_trashed) }, { context.getString(R.string.toast_error, it.message ?: "") }),
                    Toast.LENGTH_LONG,
                ).show()
                onRefresh()
            }
        }
        // The note's name as its file has it, like the other questions about a copy; the card's title can be the first line of a list.
        val name = copy.filename.substringBefore(CLOUD_CONFLICT_MARK)
        AlertDialog(
            onDismissRequest = { extraCopyTarget = null },
            title = { Text(stringResource(R.string.copy_extra_title, name)) },
            text = { Text(stringResource(R.string.copy_extra_message, name)) },
            confirmButton = {
                Column(horizontalAlignment = Alignment.End) {
                    TextButton(onClick = { act(true) }) { Text(stringResource(R.string.copy_extra_keep)) }
                    TextButton(onClick = { act(false) }) { Text(stringResource(R.string.copy_extra_trash)) }
                    TextButton(onClick = { extraCopyTarget = null }) { Text(stringResource(R.string.action_cancel)) }
                }
            },
        )
    }
    if (tagSheetOpen) {
        TagPickerSheet(
            allTags = allTagsAlpha,
            selectedTags = selectedTags,
            onTagToggle = { tag ->
                selectedTags = if (tag in selectedTags) selectedTags - tag else selectedTags + tag
            },
            onDismiss = { tagSheetOpen = false },
        )
    }
    if (showBulkArchiveDialog) {
        // Notes chosen from both parts of a label: the archived ones stay where they are.
        val toArchive = ArchiveInLabel.moves(selectedNoteUris, archivedUris)
        AlertDialog(
            onDismissRequest = { showBulkArchiveDialog = false },
            title = { Text(stringResource(R.string.bulk_archive_title, toArchive.size)) },
            text = { Text(stringResource(R.string.bulk_archive_message)) },
            confirmButton = {
                TextButton(onClick = {
                    showBulkArchiveDialog = false
                    scope.launch {
                        val (ok, fail) = bulkPerform(toArchive) { uri ->
                            ReminderScheduler.cancel(context, uri)
                            withContext(Dispatchers.IO) {
                                Storage.noteWriteMutex.withLock { Storage.archiveNote(context, uri) }
                            }.onSuccess { onNoteMoved(uri, it, true) }.map { }
                        }
                        val msg = if (fail == 0) {
                            context.getString(R.string.toast_bulk_archived, ok)
                        } else {
                            context.getString(R.string.toast_bulk_partial, ok, fail)
                        }
                        Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                        exitSelection()
                        onRefresh()
                    }
                }) {
                    Text(stringResource(R.string.action_archive))
                }
            },
            dismissButton = {
                TextButton(onClick = { showBulkArchiveDialog = false }) {
                    Text(stringResource(R.string.action_cancel))
                }
            },
        )
    }
    if (showBulkDeleteDialog) {
        val single = cardTarget != null
        // A note with a live list link (one card, not in the trash yet): end the link too, or keep it, before the note goes.
        val knownLinks by CloudSyncManager.listLinks.collectAsState()
        val linked = remember(cardTarget, knownLinks) { cardTarget?.takeIf { folder != NoteFolder.TRASH }?.let { CloudSyncManager.listLinksOf(context, it) }.orEmpty() }
        // Conflict copies whose note still waits for a choice: throwing one away is choosing the version on this phone (design A6, part 4, point 2).
        val copies = actionUris.mapNotNull { uri -> waitingCopies[uri]?.let { uri to it } }
        val deleteNow = {
            showBulkDeleteDialog = false
            val toDelete = actionUris.toList()
            val chosen = copies.map { it.second }.distinctBy { it.path }
            scope.launch {
                // What waits may have changed since the question was put (a sync ended, sync was turned off): then the right question comes first.
                val now = readWaitingCopies()
                if (toDelete.mapNotNull { uri -> now[uri]?.let { uri to it } } != copies) {
                    waitingCopies = now
                    showBulkDeleteDialog = true
                    return@launch
                }
                // Several notes, or a choice that runs as a sync, take a while: show how far it is, with Stop (#156).
                stopDeleting = false
                if (toDelete.size > 1 || chosen.isNotEmpty()) deleteProgress = DeleteProgress(0, toDelete.size, choosing = chosen.isNotEmpty())
                val deleted = mutableSetOf<Uri>()
                // The attachments of the notes deleted for good: they and the sync go once, at the end of the run.
                val attachments = mutableListOf<String>()
                val rest: List<Uri>
                val stay: Set<Uri>
                val left: List<String>
                val ok: Int
                val fail: Int
                try {
                    // The choice comes first: only the copy of a settled note may go, or the next sync would put it back.
                    // Once started it finishes, also when the screen turns meanwhile.
                    left = if (chosen.isEmpty()) emptyList() else try {
                        withContext(NonCancellable) { CloudSyncManager.resolve(context, chosen, CloudSyncChoice.PHONE) }.left
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        Toast.makeText(context, context.getString(R.string.conflict_discard_failed, cloudProblem(error)), Toast.LENGTH_LONG).show()
                        finishAction()
                        onRefresh()
                        return@launch
                    }
                    // Outside the trash the choice moved its copy there already. A copy whose note still waits stays where it is.
                    stay = copies.filter { folder != NoteFolder.TRASH || it.second.path in left }.map { it.first }.toSet()
                    rest = toDelete - stay
                    deleteProgress = deleteProgress?.copy(done = stay.size, choosing = false)
                    val (done, failed) = bulkPerform(rest, stop = { stopDeleting }) { uri ->
                        ReminderScheduler.cancel(context, uri)
                        withContext(Dispatchers.IO) {
                            Storage.noteWriteMutex.withLock { Storage.deleteOrTrashNote(context, uri, attachments) }
                        }.also { result ->
                            if (result.isSuccess) {
                                deleted += uri
                                onArchivedChanged(uri) { null }
                            }
                            deleteProgress = deleteProgress?.let { it.copy(done = it.done + 1) }
                        }
                    }
                    ok = done
                    fail = failed
                } finally {
                    // Also after Stop, or when the screen goes meanwhile.
                    withContext(NonCancellable + Dispatchers.IO) {
                        if (attachments.isNotEmpty()) Storage.noteWriteMutex.withLock { Storage.removeUnusedAttachments(context, attachments) }
                        if (deleted.isNotEmpty() || attachments.isNotEmpty()) CloudSyncManager.request(context)
                    }
                    deleteProgress = null
                }
                // After Stop what was not deleted stays selected, so the delete button goes on from there.
                if (ok + fail < rest.size) {
                    val notDeleted = rest.filterNot { it in deleted }
                    Toast.makeText(context, context.getString(R.string.toast_delete_stopped, ok + stay.size, notDeleted.size), Toast.LENGTH_LONG).show()
                    if (cardTarget != null) cardTarget = null else { selectedNoteUris = notDeleted.toSet(); selectionMode = notDeleted.isNotEmpty() }
                    onRefresh()
                    return@launch
                }
                val msg = when {
                    left.isNotEmpty() -> context.getString(R.string.conflict_discard_left)
                    fail > 0 -> context.getString(R.string.toast_bulk_partial, ok, fail)
                    toDelete.size == 1 && stay.isNotEmpty() -> context.getString(if (copies.first().second.onPhone) R.string.conflict_discard_done else R.string.conflict_discard_done_gone)
                    toDelete.size == 1 -> context.getString(R.string.toast_deleted)
                    else -> context.getString(R.string.toast_bulk_deleted, ok + stay.size)
                }
                Toast.makeText(context, msg, if (copies.isEmpty()) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
                finishAction()
                onRefresh()
            }
            Unit
        }
        if (linked.isNotEmpty()) AlertDialog(
            onDismissRequest = { showBulkDeleteDialog = false; cardTarget = null },
            title = { Text("Live list link") },
            text = { Text("This note has a live list link. End the link too?") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        val ended = runCatching { CloudSyncManager.endListLinks(context, linked) }
                        ended.onFailure { Toast.makeText(context, context.getString(R.string.toast_error, it.message ?: ""), Toast.LENGTH_LONG).show() }
                        if (ended.isSuccess) deleteNow()
                    }
                }) { Text("End the link") }
            },
            dismissButton = { TextButton(onClick = deleteNow) { Text("Keep the link") } },
        )
        // In the trash the question is the usual one: the copy goes for good, and the note keeps the version on this phone.
        else if (copies.isNotEmpty() && folder != NoteFolder.TRASH) {
            val first = copies.first().second
            val alone = actionUris.size == 1
            val gone = copies.count { !it.second.onPhone }
            AlertDialog(
                onDismissRequest = { showBulkDeleteDialog = false; cardTarget = null },
                title = { Text(if (alone) stringResource(if (first.onPhone) R.string.conflict_discard_title else R.string.conflict_discard_title_gone) else stringResource(R.string.bulk_delete_title, actionUris.size)) },
                text = {
                    Text(if (alone) stringResource(if (first.onPhone) R.string.conflict_discard_message else R.string.conflict_discard_gone, first.path.substringAfterLast('/').removeSuffix(".md"))
                        else listOfNotNull(
                            pluralStringResource(R.plurals.conflict_discard_bulk, copies.size, copies.size),
                            if (gone > 0) pluralStringResource(R.plurals.conflict_discard_bulk_gone, gone, gone) else null,
                            if (copies.size < actionUris.size) stringResource(R.string.conflict_discard_rest) else null,
                        ).joinToString(" "))
                },
                confirmButton = {
                    TextButton(onClick = deleteNow) {
                        Text(stringResource(if (!alone) R.string.action_delete else if (first.onPhone) R.string.conflict_discard_confirm else R.string.conflict_discard_confirm_gone))
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showBulkDeleteDialog = false; cardTarget = null }) {
                        Text(stringResource(R.string.action_cancel))
                    }
                },
            )
        }
        else AlertDialog(
            onDismissRequest = { showBulkDeleteDialog = false; cardTarget = null },
            title = { Text(if (single) stringResource(R.string.delete_title) else stringResource(R.string.bulk_delete_title, actionUris.size)) },
            text = {
                Text(stringResource(when {
                    folder == NoteFolder.TRASH -> R.string.delete_permanent_message
                    Storage.deletesForEveryone(cardTarget) -> R.string.shared_delete_message
                    single -> R.string.delete_message
                    else -> R.string.bulk_delete_message
                }))
            },
            confirmButton = {
                TextButton(onClick = deleteNow) {
                    Text(stringResource(R.string.action_delete))
                }
            },
            dismissButton = {
                TextButton(onClick = { showBulkDeleteDialog = false; cardTarget = null }) {
                    Text(stringResource(R.string.action_cancel))
                }
            },
        )
    }

    deleteProgress?.let { progress ->
        // Only Stop ends it: a dialog that closed would look as if the deleting had stopped (#156).
        AlertDialog(
            onDismissRequest = {},
            properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
            title = { Text(stringResource(R.string.delete_progress_title)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(if (progress.choosing) stringResource(R.string.delete_progress_choosing) else stringResource(R.string.delete_progress_count, progress.done, progress.total))
                    if (progress.choosing) LinearProgressIndicator(Modifier.fillMaxWidth())
                    else LinearProgressIndicator(progress = { progress.done.toFloat() / progress.total }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                // Keeping the phone's version runs as a sync and cannot stop halfway; Stop comes once the deleting starts.
                if (!progress.choosing) TextButton(onClick = { stopDeleting = true }, enabled = !stopDeleting) {
                    Text(stringResource(if (stopDeleting) R.string.delete_stopping else R.string.delete_stop))
                }
            },
        )
    }

    pendingMemo?.let { memo ->
        val durationLabel = formatMemoDuration(memo.durationMs)
        AlertDialog(
            onDismissRequest = {},
            title = { Text(stringResource(R.string.record_confirm_title)) },
            text = { Text(stringResource(R.string.record_confirm_message, durationLabel)) },
            confirmButton = {
                TextButton(onClick = { onSaveMemo(memo) }, enabled = !isSavingMemo) {
                    Text(stringResource(R.string.action_save))
                }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = onOpenSettings, enabled = !isSavingMemo) {
                        Text(stringResource(R.string.action_settings))
                    }
                    TextButton(onClick = onDiscardMemo, enabled = !isSavingMemo) {
                        Text(stringResource(R.string.action_cancel))
                    }
                }
            },
        )
    }
    if (labelManagerOpen) {
        LabelManagerSheet(
            labels = allLabels,
            onChanged = {
                selectedLabel = null
                onRefresh()
            },
            onDismiss = { labelManagerOpen = false },
        )
    }
    expiresTarget?.let { note ->
        ExpiresDialog(
            initial = note.meta.expires,
            onSave = { day, lead ->
                expiresTarget = null
                scope.launch {
                    val result = withContext(Dispatchers.IO) { Storage.setExpires(context, note.uri, day, lead) }
                    result.onSuccess { reminder ->
                        if (reminder != null) {
                            ReminderScheduler.cancel(context, note.uri)
                            ReminderScheduler.schedule(context, note.uri, reminder)
                        }
                    }.onFailure { Toast.makeText(context, context.getString(R.string.toast_error, it.message ?: ""), Toast.LENGTH_LONG).show() }
                    onRefresh()
                }
            },
            onDismiss = { expiresTarget = null },
        )
    }
    if (bulkColorOpen) {
        // Like Keep: long-press cards, then pick one color for all of them.
        val colors = boardNotes.filter { it.uri in actionUris }.map { it.meta.color }.distinct()
        ColorPickerDialog(
            current = colors.singleOrNull(),
            dark = dark,
            onPick = { picked ->
                bulkColorOpen = false
                val uris = actionUris.toList()
                scope.launch {
                    val (ok, fail) = bulkPerform(uris) { uri ->
                        withContext(Dispatchers.IO) {
                            Storage.noteWriteMutex.withLock { Storage.setNoteColor(context, uri, picked) }
                        }.onSuccess { onArchivedChanged(uri) { it.copy(meta = it.meta.copy(color = picked)) } }
                    }
                    if (fail > 0) Toast.makeText(context, context.getString(R.string.toast_bulk_partial, ok, fail), Toast.LENGTH_SHORT).show()
                    finishAction()
                    onRefresh()
                }
            },
            onDismiss = { bulkColorOpen = false; cardTarget = null },
        )
    }
    if (bulkLabelsOpen) {
        val chosen = boardNotes.filter { it.uri in actionUris }
        val memberships = chosen.flatMap { it.meta.labels }.distinctBy { it.lowercase() }
        val common = memberships.filter { label -> chosen.all { note -> note.meta.labels.any { it.equals(label, true) } } }.toSet()
        LabelAssignmentSheet(
            labels = allLabels,
            selectedLabels = common,
            mixedLabels = memberships.filterNot { it in common }.toSet(),
            onApply = { added, removed ->
                val uris = actionUris.toList()
                val (ok, fail) = bulkPerform(uris) { uri ->
                    withContext(Dispatchers.IO) {
                        if (added.isEmpty() && removed.isEmpty()) Result.success(Unit)
                        else Storage.updateLabels(context, uri, added, removed).map { Unit }
                    }.onSuccess {
                        onArchivedChanged(uri) { note -> note.copy(meta = note.meta.copy(labels = note.meta.labels.filterNot { label -> removed.any { it.equals(label, true) } })) }
                    }
                }
                onRefresh()
                if (fail == 0) {
                    finishAction()
                    Result.success(Unit)
                } else {
                    Result.failure(IllegalStateException(context.getString(R.string.toast_bulk_partial, ok, fail)))
                }
            },
            onDismiss = { bulkLabelsOpen = false; cardTarget = null },
        )
    }
    cardFolderCopy?.let { copy ->
        FolderPickerDialog(
            title = stringResource(if (copy) R.string.folder_picker_copy_title else R.string.folder_picker_move_title),
            hint = if (copy) null else stringResource(R.string.folder_picker_move_hint),
            folders = cardFolders,
            onPick = { picked ->
                cardFolderCopy = null
                val uri = cardTarget ?: return@FolderPickerDialog
                cardTarget = null
                scope.launch {
                    val result = withContext(Dispatchers.IO) {
                        Storage.noteWriteMutex.withLock { Storage.moveNoteToVaultFolder(context, uri, picked, copy) }
                    }
                    val shownFolder = picked.ifEmpty { context.getString(R.string.folder_root_label) }
                    result.onSuccess {
                        Toast.makeText(context, context.getString(if (copy) R.string.toast_copied_to else R.string.toast_moved_to, shownFolder), Toast.LENGTH_SHORT).show()
                        // The note left JotDrop, so its reminder goes with it.
                        if (!copy) {
                            ReminderScheduler.cancel(context, uri)
                            onArchivedChanged(uri) { null }
                        }
                    }.onFailure { err ->
                        Toast.makeText(context, context.getString(R.string.toast_error, err.message ?: ""), Toast.LENGTH_LONG).show()
                    }
                    onRefresh()
                }
            },
            onDismiss = { cardFolderCopy = null; cardTarget = null },
        )
    }
    if (helpOpen) {
        AlertDialog(
            onDismissRequest = { helpOpen = false },
            title = { Text(stringResource(R.string.nav_help)) },
            text = { Text(stringResource(R.string.nav_help_message)) },
            confirmButton = {
                TextButton(onClick = { helpOpen = false }) { Text(stringResource(R.string.action_close)) }
            },
            dismissButton = {
                TextButton(onClick = {
                    helpOpen = false
                    openTesterLink("https://github.com/Diexar-Labs/jotdrop/issues")
                }) { Text(stringResource(R.string.nav_feedback)) }
            },
        )
    }
    }
    }
}

private fun formatMemoDuration(ms: Long): String {
    val totalSec = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(totalSec / 60, totalSec % 60)
}

/**
 * Sequentiële uitvoer van een suspend-bewerking op een lijst URIs. Geeft (ok, fail) terug.
 * Sequentieel ipv parallel omdat Storage's DocumentFile-IO door SAF heen niet altijd
 * thread-safe is — beter conservatief.
 */
private suspend fun bulkPerform(
    uris: List<Uri>,
    stop: () -> Boolean = { false },
    op: suspend (Uri) -> Result<Unit>,
): Pair<Int, Int> {
    var ok = 0
    var fail = 0
    for (uri in uris) {
        // Stop (#156) waits for the note in hand: a move to Trash is never left half done.
        if (stop()) break
        if (op(uri).isSuccess) ok++ else fail++
    }
    return ok to fail
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun NotesGrid(
    notes: List<NoteSummary>,
    archivedNotes: List<NoteSummary>,
    firstPinModifier: Modifier,
    selectionMode: Boolean,
    selectedUris: Set<Uri>,
    manualMode: Boolean,
    oneColumn: Boolean,
    straightCards: Boolean,
    cardImages: Boolean,
    onCardClick: (NoteSummary) -> Unit,
    onCardLongClick: (NoteSummary) -> Unit,
    onTogglePin: (NoteSummary) -> Unit,
    onToggleChecklist: (NoteSummary, Int) -> Unit,
    onUrlClick: (String) -> Unit,
    onMoveNote: (NoteSummary, List<NoteSummary>) -> Unit,
    onLabelClick: (String) -> Unit,
    onTagClick: (String) -> Unit,
    onResolveConflict: (NoteSummary) -> Unit,
    resolvable: Set<Uri>,
    onExtraCopy: (NoteSummary) -> Unit,
    extraCopies: Set<Uri>,
    cardActions: List<CardAction>,
    onCardAction: (NoteSummary, CardAction) -> Unit,
    archived: Boolean,
    fabTop: Float?,
) {
    val dark = isSystemInDarkTheme()
    // Vast 2 kolommen in portrait (Google Keep-style), 4 in landscape voor tablets/
    // brede telefoons in liggend. Geen Adaptive — consistente look ongeacht zoom.
    val isLandscape = LocalConfiguration.current.screenWidthDp >= 600
    // One column when the user chose it (also on a tablet or sideways), otherwise 2 upright and 4 sideways.
    val columnCount = if (oneColumn) 1 else if (isLandscape) 4 else 2

    val gridState = rememberLazyStaggeredGridState()
    val scope = rememberCoroutineScope()

    // A note that turns up while the list is open (just made, or arrived from the cloud) drops onto the board.
    // Once the cloud has stored one that dropped in the last minute, it gets the "Sealed" stamp, never before.
    val arrivals = remember { object { val known = HashSet<String>(); var primed = false } }
    val droppedAt = remember { mutableMapOf<String, Long>() }
    remember(notes) {
        val now = System.currentTimeMillis()
        for (note in notes) {
            val key = noteKey(note)
            if (arrivals.primed && key !in arrivals.known && now - note.lastModified < FRESH_MS) droppedAt[key] = now
        }
        arrivals.known += notes.map(::noteKey)
        arrivals.primed = true
    }
    val uploaded by CloudSyncManager.lastUploaded.collectAsState()
    val sealedAt = remember { mutableStateMapOf<String, Long>() }
    LaunchedEffect(uploaded) {
        val now = System.currentTimeMillis()
        for (note in notes) {
            val key = noteKey(note)
            val at = droppedAt[key] ?: continue
            if (now - at < FRESH_MS && key !in sealedAt && "notes/${note.filename}" in uploaded) sealedAt[key] = now
        }
    }

    // Laat de grid staan tijdens de gesture: anders kan Compose de gesleepte
    // pointerInput afbreken terwijl de tekst tussen vaste kaartvakken wisselt.
    var ordered by remember(notes) { mutableStateOf(notes) }
    var pendingOrder by remember(notes) { mutableStateOf(notes) }
    var draggingUri by remember { mutableStateOf<Uri?>(null) }
    var dragOrigin by remember { mutableStateOf(IntOffset.Zero) }
    var dragSize by remember { mutableStateOf(IntSize.Zero) }
    var dragOffset by remember { mutableStateOf(Offset.Zero) }
    var dragFingerViewportX by remember { mutableStateOf(0f) }
    var dragFingerViewportY by remember { mutableStateOf(0f) }
    var autoScrollJob by remember { mutableStateOf<Job?>(null) }

    // De vinger in content-coördinaten: viewport-start + vingerpositie in de
    // viewport + opgebouwde beweging. Blijft kloppen terwijl autoscroll de
    // inhoud onder een stilstaande vinger doorschuift.
    fun fingerContentY(): Float =
        gridState.layoutInfo.viewportStartOffset + dragFingerViewportY + dragOffset.y
    fun fingerContentX(): Float = dragFingerViewportX + dragOffset.x

    fun recompute() {
        val uri = draggingUri ?: return
        val next = reorderForDrag(gridState, ordered, uri, fingerContentX(), fingerContentY())
        // Alleen herschrijven als de volgorde echt veranderde (geen zinloze
        // recomposities tijdens autoscroll).
        if (next.map { it.uri } != pendingOrder.map { it.uri }) {
            pendingOrder = next
        }
    }

    // Eén doorlopende autoscroll-loop voor de hele drag. Herberekent de
    // doelpositie na elke scrollstap, ook als de vinger stilstaat; stopt pas bij
    // drag-eind/cancel.
    fun startAutoScrollLoop() {
        autoScrollJob?.cancel()
        val edgeThreshold = 96f
        val scrollStep = 48f
        autoScrollJob = scope.launch {
            while (isActive) {
                val layout = gridState.layoutInfo
                val f = fingerContentY()
                val direction = when {
                    f < layout.viewportStartOffset + edgeThreshold -> -1f
                    f > layout.viewportEndOffset - edgeThreshold -> 1f
                    else -> 0f
                }
                if (direction != 0f) {
                    gridState.scroll(MutatePriority.Default) { scrollBy(direction * scrollStep) }
                    recompute()
                }
                delay(16)
            }
        }
    }

    // In a right-to-left app the grid counts a card's x from its right edge (the start), a finger's x still from the
    // left. The finger is mirrored into the grid's terms, else a tap, press or drag took the card in the other column.
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val handleDragStart: (NoteSummary, Offset) -> Unit = { note, localOffset ->
        draggingUri = note.uri
        pendingOrder = ordered
        val layout = gridState.layoutInfo
        val info = layout.visibleItemsInfo.firstOrNull { (it.key as? String) == noteKey(note) }
        dragOrigin = info?.offset ?: IntOffset.Zero
        dragSize = info?.size ?: IntSize.Zero
        dragFingerViewportX = (info?.offset?.x ?: 0) + localOffset.x
        dragFingerViewportY = if (info != null) {
            info.offset.y - layout.viewportStartOffset + localOffset.y
        } else 0f
        dragOffset = Offset.Zero
        startAutoScrollLoop()
    }
    val handleDragMove: (NoteSummary, Offset) -> Unit = { _, total ->
        dragOffset = if (rtl) Offset(-total.x, total.y) else total
        recompute()
    }
    val handleDragEnd: (NoteSummary) -> Unit = { note ->
        autoScrollJob?.cancel()
        autoScrollJob = null
        draggingUri = null
        val finalOrder = pendingOrder
        if (finalOrder.map { it.uri } != ordered.map { it.uri }) {
            ordered = finalOrder
            onMoveNote(note, finalOrder)
        }
    }
    val handleDragCancel: () -> Unit = {
        autoScrollJob?.cancel()
        autoScrollJob = null
        draggingUri = null
        pendingOrder = ordered
    }

    val draggedNote = ordered.firstOrNull { it.uri == draggingUri }
    val targetIndex = pendingOrder.indexOfFirst { it.uri == draggingUri }
    val dropTarget = if (targetIndex >= 0 && pendingOrder.map { it.uri } != ordered.map { it.uri }) {
        ordered.getOrNull(targetIndex)?.uri
    } else null
    val density = LocalDensity.current
    val placementSpec = remember { tween<IntOffset>(220, easing = FastOutSlowInEasing) }
    val hitTest: (Offset) -> Pair<NoteSummary, Offset>? = { position ->
        val x = if (rtl) gridState.layoutInfo.viewportSize.width - position.x else position.x
        val item = gridState.layoutInfo.visibleItemsInfo.firstOrNull { info ->
            info.key is String && (info.key as String).startsWith("note:") &&
                x >= info.offset.x && x <= info.offset.x + info.size.width &&
                position.y >= info.offset.y && position.y <= info.offset.y + info.size.height
        }
        val note = ordered.firstOrNull { item?.key == noteKey(it) } ?: archivedNotes.firstOrNull { item?.key == noteKey(it) }
        if (item != null && note != null) note to Offset(x - item.offset.x, position.y - item.offset.y)
        else null
    }
    // The long press itself turns selection on or off; the detector must keep running through that, so it reads these
    // two through state instead of restarting on them (else the lift opened or re-toggled the card).
    val longPressHitTest by rememberUpdatedState(hitTest)
    val longPressAction by rememberUpdatedState(onCardLongClick)
    val gridGesture = if (manualMode) Modifier.noteGridDragGestures(
        notes = notes + archivedNotes,
        selectionMode = selectionMode,
        hitTest = hitTest,
        canDrag = { it !in archivedNotes },
        onClick = onCardClick,
        onLongPress = onCardLongClick,
        onDragStart = handleDragStart,
        onDragMove = handleDragMove,
        onDragEnd = handleDragEnd,
        onDragCancel = handleDragCancel,
    ) else Modifier.noteGridLongPress({ longPressHitTest(it) }, { longPressAction(it) })

    // The last card can scroll clear of the floating buttons (#131): room below it from the top of the buttons down, plus 8dp.
    var gridBottom by remember { mutableStateOf<Float?>(null) }
    val fabRoom = with(density) { ((gridBottom ?: 0f) - (fabTop ?: Float.MAX_VALUE)).coerceAtLeast(0f).toDp() }
    val firstCardUri = (ordered.firstOrNull { it.meta.pinned } ?: ordered.firstOrNull())?.uri
    val card: @Composable LazyStaggeredGridItemScope.(NoteSummary, Boolean) -> Unit = { note, archivedCard ->
            NoteCard(
                note = note,
                darkTheme = dark,
                selectionMode = selectionMode,
                isSelected = note.uri in selectedUris,
                isDragPlaceholder = note.uri == draggingUri,
                isDropTarget = note.uri == dropTarget,
                modifier = if (manualMode && !archivedCard) Modifier.animateItemPlacement(
                    animationSpec = placementSpec,
                ) else Modifier,
                manualMode = manualMode,
                onClick = { onCardClick(note) },
                onLongClick = { onCardLongClick(note) },
                onPinClick = { onTogglePin(note) },
                pinModifier = if (note.uri == firstCardUri) firstPinModifier else Modifier,
                onChecklistClick = { index -> onToggleChecklist(note, index) },
                onUrlClick = onUrlClick,
                onLabelClick = onLabelClick,
                onTagClick = onTagClick,
                onResolveConflict = { onResolveConflict(note) },
                resolvable = note.uri in resolvable,
                onExtraCopy = { onExtraCopy(note) },
                extraCopy = note.uri in extraCopies,
                cardActions = if (archivedCard) cardActionsFor(NoteFolder.ARCHIVE) else cardActions,
                onCardAction = { action -> onCardAction(note, action) },
                archived = archivedCard,
                straight = straightCards,
                showImages = cardImages,
                droppedAt = droppedAt[noteKey(note)],
                sealedAt = sealedAt[noteKey(note)],
            )
    }
    Box(Modifier.fillMaxSize().onGloballyPositioned { gridBottom = it.boundsInRoot().bottom }.then(gridGesture)) {
    LazyVerticalStaggeredGrid(
        columns = StaggeredGridCells.Fixed(columnCount),
        contentPadding = PaddingValues(start = 10.dp, top = 8.dp, end = 10.dp, bottom = 8.dp + fabRoom),
        verticalItemSpacing = 10.dp,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        state = gridState,
        modifier = Modifier.fillMaxSize(),
    ) {
        val pinned = ordered.filter { it.meta.pinned }
        val rest = ordered.filter { !it.meta.pinned }
        if (pinned.isNotEmpty()) {
            item(span = StaggeredGridItemSpan.FullLine, key = "label-pinned") {
                SectionLabel(stringResource(R.string.section_pinned))
            }
            items(pinned, key = { noteKey(it) }, contentType = { noteContentType(it) }) { note -> card(note, archived) }
            item(span = StaggeredGridItemSpan.FullLine, key = "label-other") {
                SectionLabel(stringResource(R.string.section_other))
            }
        }
        items(rest, key = { noteKey(it) }, contentType = { noteContentType(it) }) { note -> card(note, archived) }
        // A word, not a colour, marks where the archived notes of a label start, as Keep has it.
        if (archivedNotes.isNotEmpty()) {
            item(span = StaggeredGridItemSpan.FullLine, key = "label-archive") {
                SectionLabel(stringResource(R.string.nav_archive))
            }
            items(archivedNotes, key = { noteKey(it) }, contentType = { noteContentType(it) }) { note -> card(note, true) }
        }
    }
    if (draggedNote != null && dragSize.width > 0 && dragSize.height > 0) {
        NoteCard(
            note = draggedNote,
            darkTheme = dark,
            selectionMode = false,
            isSelected = false,
            onClick = {},
            onLongClick = {},
            onPinClick = {},
            onChecklistClick = {},
            onUrlClick = {},
            archived = archived,
            straight = straightCards,
            showImages = cardImages,
            isDragging = true,
            dragPreview = true,
            modifier = Modifier
                .offset {
                    IntOffset(
                        dragOrigin.x + dragOffset.x.roundToInt(),
                        dragOrigin.y + dragOffset.y.roundToInt(),
                    )
                }
                .width(with(density) { dragSize.width.toDp() })
                .height(with(density) { dragSize.height.toDp() })
                .zIndex(2f)
                .clearAndSetSemantics {},
        )
    }
    }
}

private fun noteKey(note: NoteSummary): String = "note:" + note.uri.toString()

/**
 * Bepaalt de levende volgorde tijdens een drag: zet de gesleepte notitie op de
 * plek waarvoor de zichtbare buurkaarten boven het sleeppunt liggen. Beperkt tot
 * de eigen sectie (gepind/overige) — een gepinde kaart kan niet de "overige"-
 * sectie in.
 */
private fun reorderForDrag(
    gridState: LazyStaggeredGridState,
    ordered: List<NoteSummary>,
    draggedUri: Uri,
    draggedContentX: Float,
    draggedContentY: Float,
): List<NoteSummary> {
    val from = ordered.indexOfFirst { it.uri == draggedUri }
    if (from < 0) return ordered
    val dragged = ordered[from]
    val pinned = dragged.meta.pinned
    val pinnedCount = ordered.count { it.meta.pinned }

    val sectionUris = ordered
        .filter { it.meta.pinned == pinned && it.uri != draggedUri }
        .map { it.uri.toString() }
    val visible = gridState.layoutInfo.visibleItemsInfo
    val source = visible.firstOrNull { it.key == noteKey(dragged) }
    if (source != null && draggedContentX >= source.offset.x &&
        draggedContentX <= source.offset.x + source.size.width &&
        draggedContentY >= source.offset.y &&
        draggedContentY <= source.offset.y + source.size.height
    ) return ordered
    val target = visible.mapNotNull { info ->
        val key = (info.key as? String)?.removePrefix("note:") ?: return@mapNotNull null
        val index = sectionUris.indexOf(key)
        if (index < 0) return@mapNotNull null
        val centerX = info.offset.x + info.size.width / 2f
        val centerY = info.offset.y + info.size.height / 2f
        val dx = ((draggedContentX - centerX) / (info.size.width / 2f)).let { it * it }
        val dy = ((draggedContentY - centerY) / (info.size.height / 2f)).let { it * it }
        Triple(index, info, dx + dy)
    }.minByOrNull { it.third } ?: return ordered
    val (index, info) = target
    val centerX = info.offset.x + info.size.width / 2f
    val centerY = info.offset.y + info.size.height / 2f
    val horizontal = (draggedContentX - centerX) / info.size.width
    val vertical = (draggedContentY - centerY) / info.size.height
    val insertOffset = index + if (kotlin.math.abs(horizontal) > kotlin.math.abs(vertical)) {
        if (horizontal > 0) 1 else 0
    } else {
        if (vertical > 0) 1 else 0
    }

    val result = ordered.toMutableList()
    result.removeAt(from)
    val sectionStart = if (pinned) 0 else pinnedCount
    result.add(sectionStart + insertOffset, dragged)
    return result
}

/**
 * De grid blijft bestaan wanneer een kaart tijdens autoscroll uit beeld valt.
 * Daarom bewaakt zij de gesture in plaats van een virtueel kaart-item.
 */
private fun Modifier.noteGridDragGestures(
    notes: List<NoteSummary>,
    selectionMode: Boolean,
    hitTest: (Offset) -> Pair<NoteSummary, Offset>?,
    canDrag: (NoteSummary) -> Boolean,
    onClick: (NoteSummary) -> Unit,
    onLongPress: (NoteSummary) -> Unit,
    onDragStart: (NoteSummary, Offset) -> Unit,
    onDragMove: (NoteSummary, Offset) -> Unit,
    onDragEnd: (NoteSummary) -> Unit,
    onDragCancel: () -> Unit,
): Modifier = this.pointerInput(notes, selectionMode) {
    val longPressTimeout = viewConfiguration.longPressTimeoutMillis
    val touchSlop = viewConfiguration.touchSlop
    awaitEachGesture {
        // Initial pass: de hele kaart pakt de lange druk op, ook boven een
        // checklist of thumbnail. Een korte tap blijft voor het kind bestemd.
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val (note, localOffset) = hitTest(down.position) ?: return@awaitEachGesture
        var releasedWithoutMove = false
        var childHandledTap = false
        var dragActive = false
        var dragFinished = false
        try {
            // Kleine vingerbewegingen blijven een druk; voorbij touch slop
            // neemt de grid het scrollen over en mag een latere up niet klikken.
            val timedOut = withTimeoutOrNull(longPressTimeout) {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    if ((change.position - down.position).getDistance() > touchSlop) break
                    if (change.changedToUpIgnoreConsumed()) {
                        releasedWithoutMove = true
                        val finalEvent = awaitPointerEvent(PointerEventPass.Final)
                        childHandledTap = finalEvent.changes
                            .firstOrNull { it.id == down.id }?.isConsumed == true
                        break
                    }
                }
            }
            if (timedOut != null) {
                // Geen long-press: alleen een tap (up zonder beweging) opent de kaart.
                if (releasedWithoutMove && !childHandledTap) onClick(note)
                return@awaitEachGesture
            }

            if (!canDrag(note)) {
                onLongPress(note)
                consumeRest(down.id)
                return@awaitEachGesture
            }

            // Long-press geslaagd. Als ouder van de scrollbare grid lezen we
            // verdere beweging op Initial en consumeren die vóór de grid.
            onDragStart(note, localOffset)
            dragActive = true
            var moved = false
            var total = Offset.Zero
            while (true) {
                val change = awaitPointerEvent(PointerEventPass.Initial).changes
                    .firstOrNull { it.id == down.id }
                if (change == null || change.isConsumed) {
                    onDragCancel()
                    dragFinished = true
                    break
                }
                if (change.changedToUpIgnoreConsumed()) {
                    change.consume()
                    if (moved) onDragEnd(note)
                    else {
                        onDragCancel()
                        onLongPress(note)
                    }
                    dragFinished = true
                    break
                }
                val delta = change.positionChange()
                if (delta.x != 0f || delta.y != 0f) {
                    total += delta
                    // A finger always moves a little: only past touch slop does the long press become a drag, and a
                    // lift before that selects (#130). The card stays put until then, so a twitch never reorders.
                    if (!moved && total.getDistance() > touchSlop) moved = true
                    if (moved) onDragMove(note, total)
                }
                change.consume()
            }
        } finally {
            if (dragActive && !dragFinished) onDragCancel()
        }
    }
}

/**
 * Outside "Drag cards" the grid catches a long press too, anywhere on the card. The card's text, photo and chips have
 * tap handlers of their own that kept the press, so only the title selected and a press on the text opened the note
 * (Eric, 4 Dec). Like [noteGridDragGestures] it reads on the Initial pass; a tap or a scroll stays with the card and its parts.
 */
private fun Modifier.noteGridLongPress(
    hitTest: (Offset) -> Pair<NoteSummary, Offset>?,
    onLongPress: (NoteSummary) -> Unit,
): Modifier = this.pointerInput(Unit) {
    val longPressTimeout = viewConfiguration.longPressTimeoutMillis
    val touchSlop = viewConfiguration.touchSlop
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val (note, _) = hitTest(down.position) ?: return@awaitEachGesture
        // Lifted or moved past touch slop before the timeout: a tap or a scroll, not a long press.
        val notLong = withTimeoutOrNull(longPressTimeout) {
            while (true) {
                val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                if (change.changedToUpIgnoreConsumed() || (change.position - down.position).getDistance() > touchSlop) break
            }
        }
        if (notLong != null) return@awaitEachGesture
        onLongPress(note)
        consumeRest(down.id)
    }
}

/** The rest of a touch after a long press is ours, so the card or its text does not open the note on lift and the list stays put. */
private suspend fun AwaitPointerEventScope.consumeRest(id: PointerId) {
    while (true) {
        val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == id } ?: break
        change.consume()
        if (change.changedToUpIgnoreConsumed()) break
    }
}

private fun applyFilters(
    notes: List<NoteSummary>,
    query: String,
    selectedTags: Set<String>,
    selectedLabel: String?,
): List<NoteSummary> {
    val q = query.trim().lowercase()
    if (q.isEmpty() && selectedTags.isEmpty() && selectedLabel == null) return notes
    return notes.filter { note ->
        val matchesQuery = q.isEmpty() ||
            note.title.lowercase().contains(q) ||
            Storage.plainSnippet(note.snippet).lowercase().contains(q) ||
            note.meta.allTags.any { it.lowercase().contains(q) }
        // OR-semantiek binnen tags: notitie matcht als 'ie minstens één van de gekozen tags heeft.
        // Sparse handmatige tags maken AND-mode (vrijwel) altijd leeg, daarom OR.
        val matchesTags = LabelNames.matchesSelection(note.meta.allTags, selectedTags)
        val matchesLabel = selectedLabel == null ||
            if (PaperDrawer.isPaperDrawer(selectedLabel)) PaperDrawer.inDrawer(note.meta.labels, selectedLabel)
            else note.meta.labels.any { it.equals(selectedLabel, true) }
        matchesQuery && matchesTags && matchesLabel
    }
}

private const val TAG_CHIPS_TOP_N = 8

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchAndFilterBar(
    query: String,
    onQueryChange: (String) -> Unit,
    visibleTags: List<String>,
    selectedTags: Set<String>,
    overflowCount: Int,
    onTagToggle: (String) -> Unit,
    onClearTags: () -> Unit,
    onShowAllTags: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
        OutlinedTextField(
            value = query,
            onValueChange = onQueryChange,
            placeholder = { Text(stringResource(R.string.search_hint)) },
            leadingIcon = {
                Icon(Icons.Filled.Search, contentDescription = null)
            },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { onQueryChange("") }) {
                        Icon(
                            Icons.Filled.Close,
                            contentDescription = stringResource(R.string.action_clear_search),
                        )
                    }
                }
            },
            singleLine = true,
            // What the user types reads from the side of its own first letter (design rtl-per-regel, 6.6).
            textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Content),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        )
        if (visibleTags.isNotEmpty() || overflowCount > 0) {
            Spacer(Modifier.height(6.dp))
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                contentPadding = PaddingValues(vertical = 2.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                if (selectedTags.isNotEmpty()) {
                    item(key = "__clear__") {
                        FilterChip(
                            selected = false,
                            onClick = onClearTags,
                            label = { Text(stringResource(R.string.tag_filter_clear)) },
                            leadingIcon = {
                                Icon(
                                    Icons.Filled.Close,
                                    contentDescription = null,
                                    modifier = Modifier.size(FilterChipDefaults.IconSize),
                                )
                            },
                        )
                    }
                }
                items(visibleTags, key = { it }) { tag ->
                    val isSelected = tag in selectedTags
                    FilterChip(
                        selected = isSelected,
                        onClick = { onTagToggle(tag) },
                        // Expliciet ✓-icoon bij selectie — vorm-gebaseerde bevestiging
                        // naast de kleurwissel, conform de UI-regel om niet alleen op
                        // kleur te leunen.
                        leadingIcon = if (isSelected) {
                            {
                                Icon(
                                    Icons.Filled.Done,
                                    contentDescription = null,
                                    modifier = Modifier.size(FilterChipDefaults.IconSize),
                                )
                            }
                        } else null,
                        label = { Text("#$tag", style = LocalTextStyle.current.copy(textDirection = TextDirection.Content)) },
                    )
                }
                if (overflowCount > 0) {
                    item(key = "__more__") {
                        FilterChip(
                            selected = false,
                            onClick = onShowAllTags,
                            label = {
                                Text(stringResource(R.string.tag_overflow_more, overflowCount))
                            },
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TagPickerSheet(
    allTags: List<String>,
    selectedTags: Set<String>,
    onTagToggle: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var query by remember { mutableStateOf("") }
    val filtered = remember(allTags, query) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) allTags
        else allTags.filter { it.lowercase().contains(q) }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Text(
                text = stringResource(R.string.tag_sheet_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(bottom = 12.dp),
            )
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text(stringResource(R.string.tag_sheet_search)) },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) {
                            Icon(
                                Icons.Filled.Close,
                                contentDescription = stringResource(R.string.action_clear_search),
                            )
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            if (filtered.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = stringResource(R.string.tag_sheet_empty),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            } else {
                LazyColumn(modifier = Modifier.fillMaxWidth()) {
                    items(filtered, key = { it }) { tag ->
                        val isSelected = tag in selectedTags
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onTagToggle(tag) }
                                .padding(vertical = 12.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            // Vaste 24dp-cel zodat selected/non-selected rijen identiek
                            // inspringen — vorm-gebaseerd: ✓ óf niets.
                            Box(
                                modifier = Modifier.size(24.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (isSelected) {
                                    Icon(
                                        Icons.Filled.Done,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                            Spacer(Modifier.size(12.dp))
                            Text(
                                text = "#$tag",
                                style = MaterialTheme.typography.bodyLarge.copy(
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                                ),
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text = text.uppercase(),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 4.dp, top = 4.dp, bottom = 4.dp),
    )
}

// As on the website: 10 dp corners, the bottom-right one folded over by the paper.
private val CARD_SHAPE = RoundedCornerShape(10.dp)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SelectionTopBar(
    selectedCount: Int,
    canSelectAll: Boolean,
    canBulkAct: Boolean,
    onExit: () -> Unit,
    onSelectAll: () -> Unit,
    onLabels: () -> Unit,
    onColor: () -> Unit,
    restoreMode: Boolean,
    onArchive: () -> Unit,
    onDelete: () -> Unit,
) {
    TopAppBar(
        navigationIcon = {
            IconButton(onClick = onExit) {
                Icon(
                    Icons.Filled.Close,
                    contentDescription = stringResource(R.string.action_exit_selection),
                )
            }
        },
        title = {
            Text(
                text = stringResource(R.string.selection_count, selectedCount),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
        },
        actions = {
            // A word, not two ticks: the icon did not say "select all" (Eric, 4 Dec). To make room, colour and labels
            // moved into the menu, with their names.
            if (canSelectAll) {
                TextButton(onClick = onSelectAll) {
                    Text(stringResource(R.string.action_select_all), maxLines = 1)
                }
            }
            IconButton(onClick = onArchive, enabled = canBulkAct) {
                Icon(
                    if (restoreMode) Icons.Filled.Restore else Icons.Filled.Archive,
                    contentDescription = stringResource(if (restoreMode) R.string.action_restore else R.string.action_archive),
                )
            }
            IconButton(onClick = onDelete, enabled = canBulkAct) {
                Icon(
                    Icons.Filled.Delete,
                    contentDescription = stringResource(R.string.action_delete),
                )
            }
            Box {
                var moreOpen by remember { mutableStateOf(false) }
                IconButton(onClick = { moreOpen = true }) {
                    Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more_options))
                }
                SafeDropdownMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.action_color)) },
                        leadingIcon = { Icon(Icons.Filled.Palette, contentDescription = null) },
                        enabled = canBulkAct,
                        onClick = { moreOpen = false; onColor() },
                    )
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.nav_labels)) },
                        leadingIcon = { Icon(Icons.Filled.Label, contentDescription = null) },
                        enabled = canBulkAct,
                        onClick = { moreOpen = false; onLabels() },
                    )
                }
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = Color.Transparent,
            scrolledContainerColor = Color.Transparent,
        ),
    )
}

@Composable
private fun repeatIndicatorLabel(repeat: String?): String? {
    if (repeat.isNullOrBlank()) return null
    return when {
        repeat.equals("daily", true) -> stringResource(R.string.repeat_daily)
        repeat.equals("weekly", true) || repeat.startsWith("weekly:", true) -> stringResource(R.string.repeat_weekly)
        repeat.equals("monthly", true) -> stringResource(R.string.repeat_monthly)
        repeat.equals("yearly", true) -> stringResource(R.string.repeat_yearly)
        repeat.startsWith("every:", true) -> stringResource(R.string.repeat_every)
        repeat.startsWith("ordinal:", true) -> stringResource(R.string.repeat_ordinal)
        else -> stringResource(R.string.repeat_every)
    }
}

/** [choosing]: the phone's version is being kept first, as a sync, which cannot stop halfway (#156). */
private data class DeleteProgress(val done: Int, val total: Int, val choosing: Boolean)

/** [dir]: the side the row reads from, when the card works sides out (design rtl-per-regel, 6.4); null: as the app. */
private data class PreviewLayoutRow(val source: PreviewTaskRow, val text: AnnotatedString, val lines: Int, val height: Int,
                                    val table: FormatCore.Table? = null, val indent: Int = 0, val dir: LayoutDirection? = null)
/** [dots]: the card leaves something out that its last row cannot show, so a line with only "…" goes under it. */
private data class PreviewLayout(val rows: List<PreviewLayoutRow>, val tasks: Int, val more: Int, val checked: Int, val dots: Boolean)

private const val MAX_CARD_TASKS = 10
// Lower cards (plan lagere kaarten, joplin #41 and #54): fixed sizes, the same on a phone lying down as standing up.
private val CARD_TEXT_HEIGHT = 200.dp
private val CARD_HEIGHT = 480.dp
// The card shows 3 levels (design kaarten-en-lijsten, part 7); deeper items stay on the third.
private const val CARD_LEVELS = 3
// The pen's stroke through a ticked task (drawPenLines) lasts 350 ms.
private const val STRIKE_MS = 350L
private val checkedTaskRow = Regex("^[ \\t]*-[ \\t]+\\[[xX]\\]")
private val tagOnlyRow = Regex("^\\s*(?:\\\\?#[^\\s#]+\\s*)+$")
private val taskBoxSign = Regex("^[ \\t]*-[ \\t]+\\[[ xX]\\][ \\t]*")

internal enum class PreviewMode { CHECKLIST, MIXED, TEXT }

/**
 * Like Google Keep (measured 9 Nov 2026, Eric's decision): a note of nothing but tasks is a checklist card,
 * up to 10 open tasks with the ticked ones folded into "+ N checked items". A note with tasks and other text is a
 * mixed card (design kaarten-en-lijsten, part 5): its rows in the note's order, tasks with the same big boxes that
 * tick both ways, ticked ones struck through in place. A note without tasks is a text card. A blank row (a bare link,
 * shown as a chip) or a row of only tags is no text.
 */
internal fun previewMode(rows: List<PreviewTaskRow>): PreviewMode {
    val content = rows.filter { it.checklistIndex != null || (it.text.isNotBlank() && !tagOnlyRow.matches(it.text)) }
    return when {
        content.none { it.checklistIndex != null } -> PreviewMode.TEXT
        content.all { it.checklistIndex != null } -> PreviewMode.CHECKLIST
        else -> PreviewMode.MIXED
    }
}

/**
 * Each task's identity on the card, by checklist index: its text without the box, and the how-manieth of equal ones.
 * It stays when "Move checked items to the bottom" moves the task in the note, so its stroke and its row follow it.
 */
internal fun previewTaskKeys(rows: List<PreviewTaskRow>): Map<Int, String> {
    val seen = HashMap<String, Int>()
    return rows.filter { it.checklistIndex != null }.associate { row ->
        val text = row.text.replace(taskBoxSign, "")
        row.checklistIndex!! to "$text\u0000${seen.merge(text, 1, Int::plus)}"
    }
}

/** A list line's text without its indent: the card shows its level as a margin instead. */
private fun PreviewTaskRow.shown() = if (level >= 0) text.trimStart(' ', '\t') else text
private fun PreviewTaskRow.cardLevel() = level.coerceIn(0, CARD_LEVELS - 1)

// On a card a table is small (design opmaak-editor, part 9): 3 columns, the header and 3 rows, the rest in words.
private const val CARD_TABLE_COLUMNS = 3
private const val CARD_TABLE_ROWS = 3

/**
 * The card rows with each table as one row (its text: the table in words), the tables by row, and with [lineSides] (the
 * side of every line of the snippet) the side of each row, the side of its own line. A table comes after its row, so
 * a row is found by itself, not by its place; the rows are equal data, so by identity.
 */
private fun previewRowsWithTables(snippet: String, lineSides: List<String>?): Triple<List<PreviewTaskRow>, Map<Int, FormatCore.Table>, Map<PreviewTaskRow, LayoutDirection>?> {
    val rows = previewTaskRows(snippet)
    // Should the two ways of splitting the snippet into lines ever count differently, the card reads as it always did.
    val sides = lineSides?.takeIf { it.size == rows.size }?.let { lines ->
        java.util.IdentityHashMap<PreviewTaskRow, LayoutDirection>().apply {
            rows.forEachIndexed { line, row -> put(row, if (lines[line] == "rtl") LayoutDirection.Rtl else LayoutDirection.Ltr) }
        }
    }
    val runs = if ('|' in snippet) FormatCore.blocks(snippet).filter { it.kind == "table" } else emptyList()
    if (runs.isEmpty()) return Triple(rows, emptyMap(), sides)
    val lines = snippet.split("\n")
    val out = mutableListOf<PreviewTaskRow>()
    val tables = HashMap<Int, FormatCore.Table>()
    var line = 0
    for (run in runs) {
        while (line < run.fromLine) out += rows[line++]
        val own = lines.subList(run.fromLine, run.toLine + 1)
        tables[out.size] = FormatCore.parseTable(own)
        out += PreviewTaskRow(Storage.plainSnippet(own.joinToString("\n")), null)
        line = run.toLine + 1
    }
    while (line < rows.size) out += rows[line++]
    return Triple(out, tables, sides)
}

/** The style for a row that reads from [dir], or the style itself without one. */
private fun TextStyle.along(dir: LayoutDirection?): TextStyle =
    if (dir == null) this else copy(textDirection = if (dir == LayoutDirection.Rtl) TextDirection.Rtl else TextDirection.Ltr)

@Composable
private fun CardTable(table: FormatCore.Table, style: TextStyle, foreground: Color, rowHeight: Dp, moreHeight: Dp) {
    val columns = minOf(CARD_TABLE_COLUMNS, table.header.size)
    val line = foreground.copy(alpha = 0.14f)
    // The columns keep their order in an app that reads from the right; each cell reads from its own first letter, and a
    // column set to the right or the left stays there (design rtl-per-regel, part 3 point 8).
    @Composable
    fun cells(sources: List<String>, header: Boolean, shade: Boolean) = CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row(Modifier.fillMaxWidth().height(rowHeight)
            .then(if (shade) Modifier.background(foreground.copy(alpha = 0.06f)) else Modifier)
            .drawBehind {
                val width = (if (header) 1.5.dp else 1.dp).toPx()
                drawLine(if (header) foreground.copy(alpha = 0.6f) else line, Offset(0f, size.height - width / 2), Offset(size.width, size.height - width / 2), width)
            },
            verticalAlignment = Alignment.CenterVertically) {
            for (i in 0 until columns) {
                Text(Storage.cardCellText(sources[i]), style = (if (header) style.copy(fontWeight = FontWeight.Bold) else style).copy(textDirection = TextDirection.Content),
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
                    textAlign = when (table.align[i]) { "center" -> TextAlign.Center; "right" -> TextAlign.Right; "left" -> TextAlign.Left; else -> TextAlign.Start })
            }
        }
    }
    // TalkBack reads the table as one item, cell by cell.
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        cells(table.header, header = true, shade = false)
        table.rows.take(CARD_TABLE_ROWS).forEachIndexed { index, row -> cells(row, header = false, shade = index % 2 == 1) }
        val moreColumns = table.header.size - columns
        val moreRows = table.rows.size - CARD_TABLE_ROWS
        if (moreColumns > 0 || moreRows > 0) {
            val parts = buildList {
                if (moreColumns > 0) add(pluralStringResource(R.plurals.card_table_more_columns, moreColumns, moreColumns))
                if (moreRows > 0) add(pluralStringResource(R.plurals.card_table_more_rows, moreRows, moreRows))
            }
            Text(parts.joinToString(" · "), style = style, color = foreground.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 2.dp).height(moreHeight))
        }
    }
}

/**
 * A tap on the card opens the note, so a card has no button (plan lagere kaarten, R1). The first block of a note is
 * always on it (R3). When there is more, it shows exactly one sign (R4): "…" behind its last line of text, or one
 * small line under it with the count of the tasks it does not show, or only "…" there. A mixed card that ends on text
 * always gets the first, so a count only stands under a task or a table (joplin #70, PR #88 by mrjo118).
 */
@Composable
private fun CompactNotePreview(
    snippet: String, title: String, accent: Color, foreground: Color, style: TextStyle,
    onOpen: () -> Unit, onTask: (Int) -> Unit, onUrl: (String) -> Unit,
) {
    // A row reads from the side of its first letter, as in the editor (design rtl-per-regel, 6.4). Without a letter
    // from the right, in an app that reads from the left, there are no sides and the card is laid out as it always was.
    val appDirection = LocalLayoutDirection.current
    val withTables = remember(snippet, title, appDirection) {
        previewRowsWithTables(snippet, bodySides(snippet, title, appDirection == LayoutDirection.Rtl)?.lines)
    }
    val rows = withTables.first
    val tables = withTables.second
    val sides = withTables.third
    val mode = remember(rows) { previewMode(rows) }
    // A task keeps its key when it moves in the note, so its stroke and its row go along with it.
    val keys = remember(rows) { previewTaskKeys(rows) }
    // A task ticked here keeps its place until the pen has struck it through, then joins the checked ones.
    val checkedNow = remember(rows) { rows.filter { it.checklistIndex != null && checkedTaskRow.containsMatchIn(it.text) }.mapNotNull { keys[it.checklistIndex] }.toSet() }
    val seen = remember { arrayOf(checkedNow) }
    val tickedAt = remember { mutableMapOf<String, Long>() }
    var settled by remember { mutableIntStateOf(0) }
    val now = remember(checkedNow, settled) {
        val time = android.os.SystemClock.uptimeMillis()
        if (checkedNow != seen[0]) { (checkedNow - seen[0]).forEach { tickedAt[it] = time }; seen[0] = checkedNow }
        time
    }
    val lingering = tickedAt.filter { (key, at) -> key in checkedNow && now - at < STRIKE_MS + 50 }.keys
    LaunchedEffect(lingering) { if (lingering.isNotEmpty()) { kotlinx.coroutines.delay(STRIKE_MS + 80); settled++ } }
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = with(density) { maxWidth.roundToPx() }
        val touchHeight = with(density) { 32.dp.roundToPx() }
        val taskStyle = style.copy(lineHeight = 2.2.em)
        // Each level a margin of about 1.25 em (design kaarten-en-lijsten, part 7).
        val levelPx = with(density) { style.fontSize.toPx() } * 1.25f
        val oneLine = measurer.measure(AnnotatedString("Ag"), style, constraints = Constraints(maxWidth = width)).size.height.coerceAtLeast(1)
        val tableRowPx = oneLine + with(density) { 4.dp.roundToPx() }
        fun indentOf(row: PreviewTaskRow) = (row.cardLevel() * levelPx).roundToInt()
        /** A task row, up to 2 lines with a touch area of at least 32 dp; a longer task ends in its own "…". */
        fun taskRow(row: PreviewTaskRow): PreviewLayoutRow {
            val indent = indentOf(row)
            val dir = sides?.get(row)
            val annotated = renderPreviewAnnotated(row.shown(), accent, firstChecklistIndex = row.checklistIndex ?: 0, checklists = true)
            val layout = measurer.measure(annotated, taskStyle.along(dir), overflow = TextOverflow.Ellipsis, maxLines = 2,
                constraints = Constraints(maxWidth = (width - indent).coerceAtLeast(1)), layoutDirection = dir ?: appDirection)
            return PreviewLayoutRow(row, annotated, 2, maxOf(touchHeight, layout.size.height), indent = indent, dir = dir)
        }
        /** A text row of at most [maxLines] lines; true when it is cut off (it then ends in "…" itself). */
        fun textRow(row: PreviewTaskRow, maxLines: Int, text: AnnotatedString = renderPreviewAnnotated(row.shown(), accent, checklists = false)): Pair<PreviewLayoutRow, Boolean> {
            val indent = indentOf(row)
            val dir = sides?.get(row)
            val layout = measurer.measure(text, style.along(dir), overflow = TextOverflow.Ellipsis, maxLines = maxLines,
                constraints = Constraints(maxWidth = (width - indent).coerceAtLeast(1)), layoutDirection = dir ?: appDirection)
            return PreviewLayoutRow(row, text, maxLines, layout.size.height, indent = indent, dir = dir) to layout.hasVisualOverflow
        }
        /** A table is on the card whole or not at all; its height is known before it is drawn. */
        fun tableHeight(table: FormatCore.Table): Int {
            val more = table.header.size > CARD_TABLE_COLUMNS || table.rows.size > CARD_TABLE_ROWS
            return (1 + minOf(CARD_TABLE_ROWS, table.rows.size)) * tableRowPx + (if (more) oneLine + with(density) { 2.dp.roundToPx() } else 0)
        }
        /**
         * A text or mixed card that leaves rows out gets exactly one sign (R4): "…" behind its last text, or a line under
         * a last task or table with the count of the tasks left out, or with only "…" when there are none. On a text card
         * a table that is left out gets that line too; a mixed card that ends on text always has its "…" behind it.
         */
        fun ending(visible: MutableList<PreviewLayoutRow>, tasks: Int, more: Int, checked: Int, cut: Boolean): PreviewLayout {
            val counted = more > 0 || checked > 0
            if (!counted && !cut && visible.size >= rows.size) return PreviewLayout(visible, tasks, 0, 0, false)
            fun blank(index: Int) = rows[index].checklistIndex == null && tables[index] == null && rows[index].text.isBlank()
            // An empty line says nothing: the card does not end on one when more follows.
            while (visible.size > 1 && blank(visible.lastIndex)) visible.removeAt(visible.lastIndex)
            val next = if (cut) null else (visible.size until rows.size).firstOrNull { !blank(it) }
            val last = visible.lastOrNull()
            if (last == null || last.table != null || last.source.checklistIndex != null ||
                (mode != PreviewMode.MIXED && next != null && tables[next] != null)) {
                return PreviewLayout(visible, tasks, more, checked, !counted)
            }
            // A row that is cut off already ends in "…"; a whole one gets it behind its text, also when it is short.
            val kept = last.text.text.trimEnd()
            if (!cut && !kept.endsWith("…")) {
                visible[visible.lastIndex] = textRow(last.source, last.lines, last.text.subSequence(0, kept.length) + AnnotatedString("…")).first
            }
            return PreviewLayout(visible, tasks, 0, 0, false)
        }
        fun measure(): PreviewLayout {
            val visible = mutableListOf<PreviewLayoutRow>()
            var used = 0
            if (mode == PreviewMode.CHECKLIST) {
                // Room for 10 one-line tasks; the first task is always there.
                val budget = with(density) { CARD_HEIGHT.roundToPx() }
                val tasks = rows.filter { it.checklistIndex != null }
                fun checked(row: PreviewTaskRow) = checkedTaskRow.containsMatchIn(row.text)
                // A ticked task with an open sub-task under it stays, struck through, as the heading of its open sub-tasks.
                val heads = tasks.filterIndexed { i, row ->
                    checked(row) && tasks.drop(i + 1).takeWhile { it.cardLevel() > row.cardLevel() }.any { !checked(it) }
                }.toSet()
                val open = tasks.filter { !checked(it) || it in heads || keys[it.checklistIndex] in lingering }
                for (row in open) {
                    if (visible.size >= MAX_CARD_TASKS) break
                    val shown = taskRow(row)
                    if (visible.isNotEmpty() && used + shown.height > budget) break
                    visible += shown
                    used += shown.height
                }
                return PreviewLayout(visible, visible.size, open.size - visible.size, tasks.size - open.size, false)
            }
            if (mode == PreviewMode.MIXED) {
                // The text keeps the text card's room; up to 10 tasks come on top, the whole card as high as a checklist card.
                val height = with(density) { CARD_HEIGHT.roundToPx() }
                val budget = with(density) { CARD_TEXT_HEIGHT.roundToPx() }
                var text = 0
                var tasks = 0
                var cut = false
                // The card is a window on the start of the note: it ends at the first row that does not fit, never skipping one.
                for ((index, row) in rows.withIndex()) {
                    val table = tables[index]
                    if (row.checklistIndex != null) {
                        if (tasks >= MAX_CARD_TASKS) break
                        val shown = taskRow(row)
                        if (visible.isNotEmpty() && used + shown.height > height) break
                        visible += shown
                        used += shown.height
                        tasks++
                    } else if (table != null) {
                        val tableHeight = tableHeight(table)
                        // A table is whole or not there; as the first block of the note it is always there.
                        if (visible.isNotEmpty() && (used + tableHeight > height || text + tableHeight > budget)) break
                        visible += PreviewLayoutRow(row, AnnotatedString(""), 0, tableHeight, table)
                        used += tableHeight
                        text += tableHeight
                    } else {
                        val maxLines = (minOf(height - used, budget - text) / oneLine).coerceAtMost(1000)
                        if (maxLines <= 0) break
                        val (shown, overflow) = textRow(row, maxLines)
                        visible += shown
                        used += shown.height
                        text += shown.height
                        if (overflow) { cut = true; break }
                    }
                }
                // Each task under the cut counts, a ticked one as well (review point 1 of #43).
                val left = rows.drop(visible.size).filter { it.checklistIndex != null }
                val checked = left.count { checkedTaskRow.containsMatchIn(it.text) }
                return ending(visible, tasks, left.size - checked, checked, cut)
            }
            val budget = with(density) { CARD_TEXT_HEIGHT.roundToPx() }
            var cut = false
            for ((index, row) in rows.withIndex()) {
                val table = tables[index]
                if (table != null) {
                    val height = tableHeight(table)
                    // A table is whole or not there; as the first block of the note it is always there (#54).
                    if (visible.isNotEmpty() && used + height > budget) break
                    visible += PreviewLayoutRow(row, AnnotatedString(""), 0, height, table)
                    used += height
                    continue
                }
                val maxLines = ((budget - used) / oneLine).coerceAtMost(1000)
                if (maxLines <= 0) break
                val (shown, overflow) = textRow(row, maxLines)
                visible += shown
                used += shown.height
                if (overflow) { cut = true; break }
            }
            return ending(visible, 0, 0, 0, cut)
        }
        val chosen = measure()
        Column(Modifier.fillMaxWidth()) {
            chosen.rows.forEachIndexed { rowIndex, row ->
                val index = row.source.checklistIndex
                if (row.table != null) androidx.compose.runtime.key("table-$rowIndex") {
                    CardTable(row.table, style, foreground, with(density) { tableRowPx.toDp() }, with(density) { oneLine.toDp() })
                } else androidx.compose.runtime.key(if (index != null) "task-${keys[index]}" else "text-$rowIndex") {
                    val checked = index != null && checkedTaskRow.containsMatchIn(row.source.text)
                    val ticked = remember(row.text) { if (index == null) emptyMap() else tickedTasks(row.text) }
                    var previouslyChecked by remember { mutableStateOf(checked) }
                    val pen = remember { Animatable(1f) }
                    LaunchedEffect(checked) {
                        if (checked && !previouslyChecked) { pen.snapTo(0f); pen.animateTo(1f, tween(STRIKE_MS.toInt())) }
                        previouslyChecked = checked
                    }
                    var textLayout by remember { mutableStateOf<TextLayoutResult?>(null) }
                    val taskModifier = if (index == null) Modifier else Modifier.heightIn(min = 32.dp)
                    // A row with a side of its own takes it along: its indent, the place its box ticks, and its text.
                    CompositionLocalProvider(LocalLayoutDirection provides (row.dir ?: appDirection)) {
                        Box(Modifier.fillMaxWidth().then(taskModifier).padding(start = with(density) { row.indent.toDp() })) {
                            ClickableText(text = row.text, style = (if (index == null) style else taskStyle).along(row.dir),
                                maxLines = row.lines, overflow = TextOverflow.Ellipsis, onTextLayout = { textLayout = it },
                                modifier = Modifier.fillMaxWidth().drawWithContent {
                                    drawContent()
                                    val layout = textLayout ?: return@drawWithContent
                                    if (ticked.isNotEmpty()) drawPenLines(layout, ticked, foreground) { pen.value }
                                },
                                onClick = { offset ->
                                    val link = row.text.getStringAnnotations("URL", offset, offset).firstOrNull()
                                    if (link != null) onUrl(link.item) else onOpen()
                                })
                            // Only the box ticks (#81): 48 dp wide, reaching into the card's padding, and as high as the row.
                            if (index != null) Box(Modifier.matchParentSize()) {
                                Box(Modifier.offset(x = (-14).dp).width(48.dp).fillMaxHeight()
                                    .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onTask(index) })
                                    .semantics { contentDescription = row.source.text.replace(taskBoxSign, "") })
                            }
                        }
                    }
                }
            }
            // One small grey line on the right, part of the card: a tap on it is a tap on the card (R5). It wraps, never
            // cuts a count. It has the card's whole width in both columns: a card that is as high in either column keeps
            // the board from shuffling its cards while it scrolls (#176).
            val sign = when {
                chosen.more > 0 && chosen.checked > 0 ->
                    pluralStringResource(R.plurals.card_preview_more_checked, chosen.checked, chosen.more + chosen.checked, chosen.checked)
                chosen.more > 0 -> pluralStringResource(R.plurals.card_preview_hidden, chosen.more, chosen.more)
                chosen.checked > 0 -> pluralStringResource(R.plurals.card_preview_checked, chosen.checked, chosen.checked)
                chosen.dots -> "…"
                else -> null
            }
            if (sign != null) Text(sign, style = style, color = foreground.copy(alpha = 0.7f), textAlign = TextAlign.End,
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
private fun NoteCard(
    note: NoteSummary,
    darkTheme: Boolean,
    selectionMode: Boolean,
    isSelected: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    onPinClick: () -> Unit,
    pinModifier: Modifier = Modifier,
    onChecklistClick: (Int) -> Unit,
    onUrlClick: (String) -> Unit,
    onLabelClick: (String) -> Unit = {},
    onTagClick: (String) -> Unit = {},
    onResolveConflict: () -> Unit = {},
    resolvable: Boolean = false,
    onExtraCopy: () -> Unit = {},
    extraCopy: Boolean = false,
    cardActions: List<CardAction> = emptyList(),
    onCardAction: (CardAction) -> Unit = {},
    archived: Boolean = false,
    straight: Boolean = false,
    showImages: Boolean = true,
    isDragging: Boolean = false,
    isDragPlaceholder: Boolean = false,
    isDropTarget: Boolean = false,
    dragPreview: Boolean = false,
    manualMode: Boolean = false,
    droppedAt: Long? = null,
    sealedAt: Long? = null,
    modifier: Modifier = Modifier,
) {
    val bg = noteBackground(note.meta.color, darkTheme)
    val fg = contentColorOn(note.meta.color, darkTheme)
    // Brush memoizen — Brush.linearGradient maakt anders bij elke
    // recomposition een nieuw object aan en dat zorgt voor GC-druk tijdens scroll.
    val brush = remember(bg, darkTheme) { noteCardBrush(bg, darkTheme) }
    val primaryColor = MaterialTheme.colorScheme.primary
    val edgeColor = if (isSelected || isDropTarget) primaryColor else fg.copy(alpha = 0.08f)
    val edgeWidth = with(LocalDensity.current) { (if (isSelected || isDropTarget) 2.dp else 0.7.dp).toPx() }
    // Playful details (design A): only the paper is askew, so the text on it stays sharp. Straight cards (#48) are not.
    val tilt = remember(note.filename, straight) { if (straight) 0f else tiltFor(note.filename) }
    val fold = remember(bg, fg) { lerp(bg, fg, 0.22f) }
    // A pin pressed here wiggles, and pinning sticks the tape on.
    val pinHolder = remember { arrayOfNulls<Boolean>(1) }
    val pinMoment = remember(note.meta.pinned) {
        val before = pinHolder[0]
        pinHolder[0] = note.meta.pinned
        if (before != null && before != note.meta.pinned) Animatable(0f) else null
    }
    LaunchedEffect(pinMoment) { pinMoment?.animateTo(1f, tween(PIN_MS, easing = LinearEasing)) }
    // A note that just arrived drops onto the board.
    val drop = remember { droppedAt?.let { Animatable(((System.currentTimeMillis() - it - DROP_DELAY_MS).toFloat() / DROP_MS).coerceIn(0f, 1f)) } }
    LaunchedEffect(drop) {
        if (drop == null) return@LaunchedEffect
        delay((DROP_DELAY_MS - (System.currentTimeMillis() - droppedAt!!)).coerceAtLeast(0L))
        drop.animateTo(1f, tween((DROP_MS * (1f - drop.value)).toInt(), easing = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)))
    }
    val accent = remember(note.meta.color, fg) { accentOn(note.meta.color, fg) }
    val timestampText = remember(note.lastModified) { formatTimestamp(note.lastModified) }
    val timestampColor = remember(fg) { fg.copy(alpha = 0.7f) }
    // TextStyle.copy maakt anders een nieuwe TextStyle per recomposition; memoizen
    // bespaart per-frame allocations.
    val baseSnippetStyle = MaterialTheme.typography.bodySmall
    val snippetStyle = remember(baseSnippetStyle, fg) { baseSnippetStyle.copy(color = fg) }
    val labelStyle = MaterialTheme.typography.labelSmall

    // With images off the card is drawn as one without a photo; the note itself keeps it.
    val thumbnailUri = if (showImages) note.thumbnailUri else null
    // A playful card's paper is askew, its photo is not: the content is clipped to the askew paper then, so the photo
    // does not stick out past the paper's edge (#174). Every other card keeps the straight card shape.
    val contentShape = remember(tilt, thumbnailUri != null, straight) {
        if (thumbnailUri != null && !straight) tiltedPaperShape(tilt) else CARD_SHAPE
    }

    // De grid bewaakt handmatige gestures, ook wanneer deze kaart uit beeld
    // scrollt. Buiten Manual behoudt combinedClickable de bestaande ripple.
    val gestureModifier = if (dragPreview) {
        Modifier.graphicsLayer { scaleX = 1.03f; scaleY = 1.03f }
    } else if (manualMode) {
        Modifier.graphicsLayer { alpha = if (isDragPlaceholder) 0.16f else 1f }
    } else {
        // The grid catches the long press everywhere on the card (noteGridLongPress); a second one here would select
        // and deselect at once. TalkBack keeps its long-press action through the semantics.
        Modifier
            .graphicsLayer { }
            .combinedClickable(onClick = onClick)
            .semantics { this.onLongClick(label = null) { onLongClick(); true } }
    }

    // Geen Card: the paper is drawn behind the content, askew, and may reach past the card (tape), so only the
    // content is clipped to the card's shape. In Manual handelt de grid de gesture af, anders combinedClickable.
    Box(
        modifier = modifier
            // An archived card is paler, like on the website and in Obsidian.
            .then(if (archived) Modifier.alpha(0.7f) else Modifier)
            .then(if (isDragging) Modifier.shadow(10.dp, if (straight) CARD_SHAPE else PaperShape, clip = false) else Modifier)
            .graphicsLayer {
                val p = drop?.value ?: return@graphicsLayer
                translationY = -44.dp.toPx() * (1f - p)
                alpha = (p / 0.4f).coerceAtMost(1f)
                rotationZ = -3f * (1f - p)
            }
            .drawBehind { drawPaper(brush, edgeColor, edgeWidth, fold, tilt, highlight = isSelected || isDropTarget, straight = straight) }
            // Tape lies on top of the card, a photo included (Eric, 27 Oct). A straight card has none: its pin button shows it.
            .drawWithContent {
                drawContent()
                // A photo lies over the paper's edge, so the edge goes over the photo again: a selected card keeps its
                // whole blue frame, and the edge runs along the photo as along the text (#174). Only where the photo can
                // be (its 16:9 band, inside the content's shape), so a card without one stays as it was.
                if (thumbnailUri != null) {
                    clipRect(bottom = size.width * 9f / 16f) {
                        clipPath(Path().apply { addOutline(contentShape.createOutline(size, layoutDirection, this@drawWithContent)) }) {
                            drawPaperEdge(edgeColor, edgeWidth, tilt, straight)
                        }
                    }
                }
                if (note.meta.pinned && !straight) drawTape(tilt, pinMoment?.let { (it.value * PIN_MS / 280f).coerceAtMost(1f) } ?: 1f)
            }
            .clip(contentShape)
            .then(gestureModifier)
            .zIndex(if (isDragging) 1f else 0f),
    ) {
        CompositionLocalProvider(LocalContentColor provides fg) {
            Column {
                if (thumbnailUri != null) {
                    // De thumbnail hoort bij de kaart: een tap opent eerst de editor.
                    // Daar kan de gebruiker vervolgens de afbeelding groot openen.
                    AsyncImage(
                        // Decode begrenzen tot ~kaartgrootte i.p.v. de volledige
                        // foto-resolutie, en geen crossfade: scheelt geheugen en
                        // frame-tijd bij het scrollen door veel kaarten.
                        model = ImageRequest.Builder(LocalContext.current)
                            .data(thumbnailUri)
                            // 480 dekt een 2-koloms cel (~180dp) ook op hoge density
                            // ruim; 720 decodeerde onnodig groot via de trage SAF-laag.
                            .size(480)
                            .crossfade(false)
                            .build(),
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        // A scanned paper shows its top, where its name is.
                        alignment = if (note.thumbnailBasename?.startsWith("scan-") == true) Alignment.TopCenter else Alignment.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clickable(onClick = onClick),
                    )
                } else if (note.audioBasename != null && (!showImages || note.thumbnailBasename == null)) {
                    VoiceMemoBanner(
                        foreground = fg,
                        audioUri = if (dragPreview) null else note.audioUri,
                        selectionMode = selectionMode,
                        onCardClick = onClick,
                    )
                }
                Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
                    // A title reads from the side of its first letter (design rtl-per-regel, 6.4), which needs the
                    // card's width to show; a title from the left in an app that reads from the left stays as it was.
                    val ownSide = LocalLayoutDirection.current == LayoutDirection.Rtl || FormatCore.hasRightToLeft(note.title)
                    Text(
                        text = note.title,
                        style = if (ownSide) MaterialTheme.typography.titleMedium.copy(textDirection = TextDirection.Content) else MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        color = fg,
                        // Room for the pin in the corner.
                        modifier = if (ownSide) Modifier.fillMaxWidth().padding(end = 22.dp) else Modifier.padding(end = 22.dp),
                    )
                    val reminderAt = remember(note.meta.reminder) {
                        note.meta.reminder?.takeIf { it.isNotBlank() }?.let(ReminderScheduler::parseToEpochMillis)
                    }
                    if (reminderAt != null) {
                        Spacer(Modifier.height(6.dp))
                        ReminderBadge(reminderAt, foreground = fg)
                    }
                    note.meta.expires?.let { expires ->
                        Spacer(Modifier.height(6.dp))
                        ExpiresBadge(expires, foreground = fg)
                    }
                    // A cloud conflict copy says what it is and opens the comparison, like in Obsidian.
                    if (note.filename.contains(CLOUD_CONFLICT_MARK)) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = stringResource(if (extraCopy && !resolvable) R.string.card_copy_extra_text else R.string.card_conflict_text),
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Medium,
                            color = fg,
                        )
                        // Resolve now only while its note waits for a choice. In a group the other version is simply a note here; the comparison only knows the own cloud.
                        // An extra copy stands for no choice any more (#175): its button asks whether to keep it as a note or to move it to the trash.
                        if (resolvable || extraCopy) OutlinedButton(
                            onClick = if (selectionMode) onClick else if (resolvable) onResolveConflict else onExtraCopy,
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                            modifier = Modifier.padding(top = 4.dp).heightIn(min = 32.dp),
                        ) {
                            Text(stringResource(if (resolvable) R.string.card_conflict_resolve else R.string.card_copy_extra_action), style = MaterialTheme.typography.labelMedium, color = fg)
                        }
                    }
                    if (note.snippet.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        CompactNotePreview(note.snippet, note.title, accent, fg, snippetStyle,
                            onClick, if (selectionMode || note.space?.frozen == true || note.space?.gone == true || note.filename.contains(CLOUD_CONFLICT_MARK)) ({ _: Int -> onClick() }) else onChecklistClick,
                            if (selectionMode) ({ _: String -> onClick() }) else onUrlClick)
                    }
                    if (note.urls.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        // In selection-mode: link-chips niet kunnen klikken, zodat de
                        // hele kaart selecteerbaar blijft. We renderen ze wel (visueel
                        // beeld klopt nog), maar maken ze inert.
                        LinkChips(
                            note.urls,
                            foreground = fg,
                            onChipClick = if (selectionMode) ({ onClick() }) else onUrlClick,
                        )
                    }
                    if (note.documents.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        // A PDF or document from the note, like the web app's file chips; in selection mode a chip selects the card.
                        DocumentChips(note.documents, foreground = fg, selectionMode = selectionMode, onCardClick = onClick)
                    }
                    if (note.meta.labels.isNotEmpty() || note.meta.allTags.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        // In selection mode a chip selects the card, like the rest of it.
                        TagChips(
                            note.meta.labels,
                            note.meta.allTags,
                            foreground = fg,
                            onLabelClick = if (selectionMode) ({ onClick() }) else onLabelClick,
                            onTagClick = if (selectionMode) ({ onClick() }) else onTagClick,
                            onMoreClick = onClick,
                        )
                    }
                    // Words and an icon, never only a colour: who else is in this note. On its own line, so the time keeps its room.
                    note.space?.let { space ->
                        Spacer(Modifier.height(8.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(imageVector = Icons.Filled.Group, contentDescription = null, tint = timestampColor, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.size(3.dp))
                            Text(
                                text = when {
                                    space.gone -> stringResource(R.string.shared_no_access)
                                    space.frozen -> stringResource(R.string.shared_read_only)
                                    space.others.isEmpty() -> stringResource(R.string.shared_only_you)
                                    else -> stringResource(R.string.shared_with, space.others.joinToString(", "))
                                },
                                style = labelStyle,
                                color = timestampColor,
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = timestampText,
                            style = labelStyle,
                            color = timestampColor,
                            modifier = Modifier.weight(1f),
                        )
                        val repeatText = repeatIndicatorLabel(note.meta.reminderRepeat)
                        if (repeatText != null) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Filled.Repeat,
                                    contentDescription = null,
                                    tint = timestampColor,
                                    modifier = Modifier.size(14.dp),
                                )
                                Spacer(Modifier.size(3.dp))
                                Text(
                                    text = repeatText,
                                    style = labelStyle,
                                    color = timestampColor,
                                )
                            }
                        }
                        // Each card has its own menu, like the card buttons in Obsidian; selecting uses the top bar.
                        if (cardActions.isNotEmpty() && !selectionMode) {
                            CardMenu(if (note.space != null) SHARED_CARD_ACTIONS else withFileActions(cardActions, note), foreground = fg, onAction = onCardAction)
                        }
                    }
                }
            }
            // Rechtsboven: in selection-mode altijd ✓-circle (gevuld als selected,
            // alleen-outline als niet). Anders: de bestaande pin-knop als 'ie pinned is.
            if (selectionMode) {
                Icon(
                    imageVector = if (isSelected) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
                    contentDescription = stringResource(R.string.action_select_note),
                    tint = if (isSelected) primaryColor else fg.copy(alpha = 0.55f),
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(24.dp),
                )
            } else if (note.space == null) {
                IconButton(
                    onClick = onPinClick,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(4.dp)
                        .size(28.dp)
                        .then(pinModifier),
                ) {
                    Icon(
                        imageVector = if (note.meta.pinned) Icons.Filled.PushPin else Icons.Outlined.PushPin,
                        contentDescription = stringResource(
                            if (note.meta.pinned) R.string.action_unpin else R.string.action_pin
                        ),
                        tint = fg,
                        modifier = Modifier.graphicsLayer { rotationZ = pinMoment?.let { wiggle(it.value) } ?: 0f },
                    )
                }
            }
            // Never before the cloud has it: the stamp says the encrypted note is stored.
            if (sealedAt != null) {
                SealedStamp(
                    sealedAt = sealedAt,
                    ink = fg,
                    paper = bg,
                    label = stringResource(R.string.stamp_sealed),
                    modifier = Modifier.align(Alignment.BottomEnd).padding(end = 24.dp, bottom = 10.dp),
                )
            }
        }
    }
}

/** A copy the cloud kept because the note changed in two places (`CloudVaultAdapter.conflict`). */
private const val CLOUD_CONFLICT_MARK = ".cloud-conflict-"

/** What a card's own menu can do, depending on the folder it is shown in. */
internal enum class CardAction { COLOR, LABELS, EXPIRES, ATTACH, ARCHIVE, RESTORE, MOVE, COPY, DELETE, SHARE, LINK, GROUP, MOVE_TO_MINE, ASK, SUMMARIZE, TRANSCRIBE, READ_PHOTO, RECEIPT }
/** Pin, labels and archive are per person, so a shared note's card offers what goes for everyone. */
internal val SHARED_CARD_ACTIONS = listOf(CardAction.COLOR, CardAction.ATTACH, CardAction.GROUP, CardAction.MOVE_TO_MINE, CardAction.DELETE)

/**
 * Ask JotDrop's file actions after "Summarize with AI", only where the AI actions are (Notes and Archive) and only for
 * a file the card has: a recording, a photo that is not a drawing, and for a receipt a photo or a PDF.
 */
internal fun withFileActions(actions: List<CardAction>, note: NoteSummary): List<CardAction> {
    val at = actions.indexOf(CardAction.SUMMARIZE)
    if (at < 0 || note.aiKinds.isEmpty()) return actions
    val files = listOfNotNull(
        CardAction.TRANSCRIBE.takeIf { "audio" in note.aiKinds },
        CardAction.READ_PHOTO.takeIf { "image" in note.aiKinds },
        CardAction.RECEIPT.takeIf { "image" in note.aiKinds || "pdf" in note.aiKinds },
    )
    return actions.take(at + 1) + files + actions.drop(at + 1)
}

internal fun cardActionsFor(folder: NoteFolder): List<CardAction> = when (folder) {
    NoteFolder.NOTES -> listOf(CardAction.COLOR, CardAction.LABELS, CardAction.EXPIRES, CardAction.ATTACH, CardAction.ARCHIVE, CardAction.SHARE, CardAction.MOVE, CardAction.COPY, CardAction.ASK, CardAction.SUMMARIZE, CardAction.DELETE)
    NoteFolder.ARCHIVE -> listOf(CardAction.COLOR, CardAction.LABELS, CardAction.EXPIRES, CardAction.ATTACH, CardAction.RESTORE, CardAction.MOVE, CardAction.COPY, CardAction.ASK, CardAction.SUMMARIZE, CardAction.DELETE)
    NoteFolder.TRASH -> listOf(CardAction.RESTORE, CardAction.DELETE)
}

@Composable
private fun CardMenu(actions: List<CardAction>, foreground: Color, onAction: (CardAction) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.size(28.dp)) {
            Icon(
                Icons.Filled.MoreVert,
                contentDescription = stringResource(R.string.card_menu),
                tint = foreground.copy(alpha = 0.7f),
                modifier = Modifier.size(18.dp),
            )
        }
        SafeDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            val inTrash = CardAction.ARCHIVE !in actions && CardAction.COLOR !in actions
            for (action in actions) {
                val (icon, text) = when (action) {
                    CardAction.COLOR -> Icons.Filled.Palette to R.string.action_color
                    CardAction.LABELS -> Icons.Filled.Label to R.string.nav_labels
                    CardAction.EXPIRES -> Icons.Filled.EventBusy to R.string.action_expires
                    CardAction.ATTACH -> Icons.Filled.AttachFile to R.string.action_attach_file
                    CardAction.ARCHIVE -> Icons.Filled.Archive to R.string.action_archive
                    CardAction.RESTORE -> Icons.Filled.Restore to R.string.action_restore
                    CardAction.MOVE -> Icons.Filled.DriveFileMove to R.string.action_move_to_folder
                    CardAction.COPY -> Icons.Filled.ContentCopy to R.string.action_copy_to_folder
                    CardAction.SHARE -> Icons.Filled.Group to R.string.action_share_note
                    CardAction.LINK -> Icons.Filled.Link to R.string.action_share_link
                    CardAction.GROUP -> Icons.Filled.Group to R.string.action_group
                    CardAction.MOVE_TO_MINE -> Icons.Filled.DriveFileMove to R.string.action_move_to_mine
                    CardAction.ASK -> Icons.Filled.AutoAwesome to R.string.ai_card_ask
                    CardAction.SUMMARIZE -> Icons.Filled.Summarize to R.string.ai_card_summarize
                    CardAction.TRANSCRIBE -> Icons.Filled.Mic to R.string.ai_card_transcribe
                    CardAction.READ_PHOTO -> Icons.Filled.ImageSearch to R.string.ai_card_photo
                    CardAction.RECEIPT -> Icons.Filled.Receipt to R.string.ai_card_receipt
                    CardAction.DELETE -> if (inTrash) Icons.Filled.DeleteForever to R.string.action_delete_forever
                        else Icons.Filled.Delete to R.string.action_delete
                }
                DropdownMenuItem(
                    text = { Text(stringResource(text)) },
                    leadingIcon = { Icon(icon, contentDescription = null) },
                    onClick = { open = false; onAction(action) },
                )
            }
        }
    }
}

/** "⏰ Due in 2 h" or "⚠ Overdue 3 d overdue": a word and a sign, never only a color (like Obsidian and the website). */
@Composable
private fun ReminderBadge(at: Long, foreground: Color) {
    val diff = at - System.currentTimeMillis()
    val overdue = diff < 0
    val minutes = kotlin.math.abs(diff) / 60_000.0
    val relative = when {
        minutes < 1 -> stringResource(if (overdue) R.string.reminder_just_overdue else R.string.reminder_now)
        minutes < 60 -> stringResource(if (overdue) R.string.reminder_min_overdue else R.string.reminder_in_min, minutes.roundToInt())
        minutes < 60 * 24 -> stringResource(if (overdue) R.string.reminder_hr_overdue else R.string.reminder_in_hr, (minutes / 60).roundToInt())
        minutes < 60 * 24 * 30 -> stringResource(if (overdue) R.string.reminder_day_overdue else R.string.reminder_in_day, (minutes / 60 / 24).roundToInt())
        else -> java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString()
    }
    Surface(
        color = foreground.copy(alpha = if (overdue) 0.16f else 0.08f),
        contentColor = foreground,
        shape = RoundedCornerShape(10.dp),
        border = if (overdue) androidx.compose.foundation.BorderStroke(1.dp, foreground.copy(alpha = 0.6f)) else null,
    ) {
        Row(modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = stringResource(if (overdue) R.string.reminder_badge_overdue else R.string.reminder_badge_due),
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            )
            Spacer(Modifier.size(4.dp))
            Text(text = relative, style = MaterialTheme.typography.labelSmall)
        }
    }
}

/** One voice memo plays at a time on the board: starting another stops the one before. */
private object CardAudio {
    private var stopCurrent: (() -> Unit)? = null
    fun claim(stop: () -> Unit) {
        if (stopCurrent !== stop) stopCurrent?.invoke()
        stopCurrent = stop
    }
    fun release(stop: () -> Unit) {
        if (stopCurrent === stop) stopCurrent = null
    }
}

/**
 * Banner bovenaan een voicememo-kaart, met een afspeelknop: de memo speelt op de
 * kaart zelf, zonder de notitie te openen (Eric, 29 okt; zoals website en plugin).
 * De speler ontstaat pas bij de eerste tik, zodat scrollen geen spelers aanmaakt.
 */
@Composable
private fun VoiceMemoBanner(foreground: Color, audioUri: Uri?, selectionMode: Boolean, onCardClick: () -> Unit) {
    val context = LocalContext.current
    var player by remember(audioUri) { mutableStateOf<MediaPlayer?>(null) }
    var playing by remember(audioUri) { mutableStateOf(false) }
    var positionMs by remember(audioUri) { mutableStateOf(0) }
    var durationMs by remember(audioUri) { mutableStateOf(0) }
    var failed by remember(audioUri) { mutableStateOf(false) }
    val stop: () -> Unit = remember(audioUri) {
        {
            player?.let { runCatching { it.stop() }; runCatching { it.release() } }
            player = null
            playing = false
            positionMs = 0
        }
    }
    DisposableEffect(audioUri) {
        onDispose {
            CardAudio.release(stop)
            stop()
        }
    }
    LaunchedEffect(playing) {
        while (playing) {
            positionMs = runCatching { player?.currentPosition }.getOrNull() ?: positionMs
            delay(250)
        }
    }
    val toggle: () -> Unit = toggle@{
        if (selectionMode) { onCardClick(); return@toggle }
        val current = player
        if (current != null) {
            if (playing) {
                runCatching { current.pause() }
                playing = false
            } else if (runCatching { current.start() }.isSuccess) {
                CardAudio.claim(stop)
                playing = true
            }
            return@toggle
        }
        if (audioUri == null || failed) { onCardClick(); return@toggle }
        CardAudio.claim(stop)
        val created = MediaPlayer()
        player = created
        try {
            created.setDataSource(context, audioUri)
            created.setOnPreparedListener {
                durationMs = it.duration.coerceAtLeast(0)
                if (player === it) { it.start(); playing = true }
            }
            created.setOnCompletionListener { playing = false; positionMs = 0 }
            created.setOnErrorListener { _, _, _ -> failed = true; stop(); true }
            created.prepareAsync()
        } catch (_: Exception) {
            failed = true
            stop()
        }
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .background(foreground.copy(alpha = 0.10f)),
        contentAlignment = Alignment.Center,
    ) {
        if (audioUri == null || failed) {
            Icon(
                imageVector = Icons.Filled.GraphicEq,
                contentDescription = stringResource(R.string.voice_memo_card_label),
                tint = foreground.copy(alpha = 0.85f),
                modifier = Modifier.size(64.dp),
            )
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = toggle,
                    modifier = Modifier
                        .size(52.dp)
                        .background(foreground.copy(alpha = 0.12f), androidx.compose.foundation.shape.CircleShape),
                ) {
                    Icon(
                        imageVector = if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                        contentDescription = stringResource(if (playing) R.string.audio_pause else R.string.audio_play),
                        tint = foreground,
                        modifier = Modifier.size(34.dp),
                    )
                }
                Spacer(Modifier.size(10.dp))
                // The name stays and the time goes below it, so the button does not shift while playing.
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Filled.GraphicEq,
                            contentDescription = null,
                            tint = foreground.copy(alpha = 0.7f),
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.size(4.dp))
                        Text(
                            text = stringResource(R.string.voice_memo_card_label),
                            style = MaterialTheme.typography.labelMedium,
                            color = foreground,
                        )
                    }
                    Text(
                        text = if (playing || positionMs > 0) formatMemoDuration(positionMs.toLong())
                            else if (durationMs > 0) formatMemoDuration(durationMs.toLong())
                            else "",
                        style = MaterialTheme.typography.labelMedium,
                        color = foreground.copy(alpha = 0.8f),
                    )
                }
            }
        }
    }
}

/** Labels first, then #tags; at most four, the rest as "+N", which opens the note (Eric, 29 Oct). */
private const val CARD_CHIPS_VISIBLE = 4

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun TagChips(
    labels: List<String>,
    tags: List<String>,
    foreground: Color,
    onLabelClick: (String) -> Unit,
    onTagClick: (String) -> Unit,
    onMoreClick: () -> Unit,
) {
    val shownLabels = labels.take(CARD_CHIPS_VISIBLE)
    val shownTags = tags.take(CARD_CHIPS_VISIBLE - shownLabels.size)
    val hidden = labels.size + tags.size - shownLabels.size - shownTags.size
    androidx.compose.foundation.layout.FlowRow(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        // A chip filters the notes by its label or tag, like on the website and in Obsidian.
        for (label in shownLabels) {
            LabelChip(label, foreground, onClick = { onLabelClick(label) })
        }
        for (tag in shownTags) {
            TagChip(tag, foreground, onClick = { onTagClick(tag) })
        }
        if (hidden > 0) {
            val description = stringResource(R.string.chip_more_description, hidden)
            Surface(
                color = foreground.copy(alpha = 0.06f),
                contentColor = foreground,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .clickable(onClick = onMoreClick)
                    .semantics { contentDescription = description },
            ) {
                Text(
                    text = stringResource(R.string.chip_more, hidden),
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium),
                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                )
            }
        }
    }
}

private const val LINK_CHIPS_VISIBLE = 3

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun LinkChips(urls: List<String>, foreground: Color, onChipClick: (String) -> Unit) {
    val visible = urls.take(LINK_CHIPS_VISIBLE)
    val overflow = urls.size - visible.size
    androidx.compose.foundation.layout.FlowRow(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (url in visible) {
            LinkChip(url = url, foreground = foreground, onClick = { onChipClick(url) })
        }
        if (overflow > 0) {
            Surface(
                color = foreground.copy(alpha = 0.06f),
                contentColor = foreground,
                shape = RoundedCornerShape(10.dp),
            ) {
                Text(
                    text = stringResource(R.string.link_chip_more, overflow),
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium),
                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                )
            }
        }
    }
}

@Composable
private fun LinkChip(url: String, foreground: Color, onClick: () -> Unit) {
    val host = remember(url) { hostnameOf(url) }
    Surface(
        color = foreground.copy(alpha = 0.14f),
        contentColor = foreground,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        // A link sign in front, like the website's 🔗 chips: shape, not only underline, says it is a link.
        Row(
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.Link, contentDescription = null, modifier = Modifier.size(13.dp))
            Spacer(Modifier.size(3.dp))
            Text(
                text = host,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontWeight = FontWeight.Medium,
                    textDecoration = TextDecoration.Underline,
                ),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private fun hostnameOf(url: String): String {
    return try {
        val uri = java.net.URI(url)
        (uri.host ?: url).removePrefix("www.")
    } catch (_: Throwable) {
        url
    }
}

@Composable
private fun TagChip(tag: String, foreground: Color, onClick: () -> Unit) {
    Surface(
        color = foreground.copy(alpha = 0.10f),
        contentColor = foreground,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = "#$tag",
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium, textDirection = TextDirection.Content),
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

// Labelpictogram ervoor: zo verschilt een label van een #tag door vorm, niet door kleur.
@Composable
private fun LabelChip(label: String, foreground: Color, onClick: () -> Unit) {
    Surface(
        color = foreground.copy(alpha = 0.10f),
        contentColor = foreground,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // A paper shows its drawer as "Work" with the drawer icon, not "Paper drawer/Work".
            val paper = PaperDrawer.isPaperDrawer(label)
            Icon(if (paper) Icons.Filled.Inbox else Icons.Filled.Label, contentDescription = null, modifier = Modifier.size(12.dp))
            Spacer(Modifier.size(3.dp))
            Text(
                text = PaperDrawer.drawerName(label).ifEmpty { label },
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium, textDirection = TextDirection.Content),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun CenteredText(text: String) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
    }
}

/** No notes yet: the usual line, and a handwritten one with a drawn arrow down to the + button. */
@Composable
private fun EmptyNotesHint() {
    val hand = if (isSystemInDarkTheme()) PlayfulAmber else Color(0xFF8A5A00)
    Box(modifier = Modifier.fillMaxSize().padding(24.dp)) {
        Column(modifier = Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = stringResource(R.string.empty_no_notes),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
            )
        }
        Row(
            verticalAlignment = Alignment.Bottom,
            modifier = Modifier.align(Alignment.BottomEnd).padding(end = 52.dp, bottom = 40.dp),
        ) {
            Text(
                text = stringResource(R.string.empty_hint_new_note),
                fontFamily = Handwriting,
                fontWeight = FontWeight.SemiBold,
                fontSize = 24.sp,
                color = hand,
                modifier = Modifier.graphicsLayer { rotationZ = -3f },
            )
            // The website's arrow, turned to point down to the button (viewBox 64 x 44).
            Canvas(modifier = Modifier.size(52.dp, 36.dp)) {
                val sx = size.width / 64f
                val sy = size.height / 44f
                val stroke = Stroke(2.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                drawPath(Path().apply { moveTo(6 * sx, 6 * sy); cubicTo(24 * sx, 4 * sy, 44 * sx, 12 * sy, 52 * sx, 36 * sy) }, hand, style = stroke)
                drawPath(Path().apply { moveTo(59 * sx, 27 * sy); lineTo(52 * sx, 36 * sy); lineTo(44 * sx, 28 * sy) }, hand, style = stroke)
            }
        }
    }
}

@Composable
private fun LoadingSpinner() {
    // Vervangt de eerdere kleine "Loading…"-tekst. Visuele consistentie met de
    // splash-spinner: één en hetzelfde draaiend-ring-idiom door de hele app.
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(
            modifier = Modifier.size(48.dp),
            strokeWidth = 4.dp,
        )
    }
}

@Composable
private fun EmptyState(text: String, actionLabel: String, onAction: () -> Unit) {
    Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(16.dp))
            Button(onClick = onAction) { Text(actionLabel) }
        }
    }
}

/** Where the folder picker opens on a first start: Documents, where "New folder" makes the suggested JotDrop folder. */
internal fun suggestedVaultPlace(): Uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents")

/** First start, step one: only the folder for the notes, or the import from Google Keep, which asks for it too. The cloud choice follows on its own screen. */
@Composable
private fun WelcomeState(onChooseFolder: () -> Unit, onKeepImport: () -> Unit) {
    Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.widthIn(max = 420.dp).verticalScroll(rememberScrollState()),
        ) {
            Text(stringResource(R.string.welcome_title), style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
            Text(stringResource(R.string.welcome_text), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
            Text(stringResource(R.string.welcome_folder_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(4.dp))
            Button(onClick = onChooseFolder, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.welcome_choose_folder)) }
            OutlinedButton(onClick = onKeepImport, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.welcome_keep), textAlign = TextAlign.Center) }
        }
    }
}

/** First start, step two: email first (Eric signs in with email himself), then Google or GitHub (many Obsidian users are on GitHub), or no cloud. */
@Composable
private fun WelcomeCloudChoice(onChoice: (String?) -> Unit) {
    Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.widthIn(max = 420.dp).verticalScroll(rememberScrollState()),
        ) {
            Text(stringResource(R.string.welcome_cloud_title), style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
            Text(stringResource(R.string.welcome_cloud_text), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(4.dp))
            Button(onClick = { onChoice("signup") }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.welcome_create_account)) }
            Button(onClick = { onChoice("signin") }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.welcome_sign_in)) }
            ProviderButton("google", stringResource(R.string.welcome_google), enabled = true, onClick = { onChoice("google") })
            ProviderButton("github", stringResource(R.string.welcome_github), enabled = true, onClick = { onChoice("github") })
            OutlinedButton(onClick = { onChoice(null) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.welcome_local)) }
        }
    }
}

private fun formatTimestamp(epochMillis: Long): String {
    if (epochMillis <= 0) return ""
    // SECOND_IN_MILLIS-resolutie: kaarten van seconden geleden krijgen niet allemaal
    // hetzelfde "X min ago"-label.
    return DateUtils.getRelativeTimeSpanString(
        epochMillis,
        System.currentTimeMillis(),
        DateUtils.SECOND_IN_MILLIS,
        DateUtils.FORMAT_ABBREV_RELATIVE,
    ).toString()
}

internal fun noteBackground(color: NoteColor, darkTheme: Boolean): Color {
    val palette = if (darkTheme) Palette.dark else Palette.light
    return palette[color] ?: palette[NoteColor.DEFAULT]!!
}

internal fun contentColorOn(color: NoteColor, darkTheme: Boolean): Color {
    if (color == NoteColor.DEFAULT) {
        // Paper and ink, as on the website.
        return if (darkTheme) Color(0xFFFBF8F1) else Color(0xFF14213D)
    }
    // Pastel achtergrond: gebruik bijna-zwart op licht, bijna-wit op donker.
    return if (darkTheme) Color(0xFFEFEFEF) else Color(0xFF1A1A1A)
}

internal fun accentOn(color: NoteColor, foreground: Color): Color {
    // Voor wiki-links: gebruik een opvallende variant van de forground-kleur.
    return if (color == NoteColor.DEFAULT) {
        // The house link colors: blue on paper, amber on ink.
        if (foreground.luminance() > 0.5f) Color(0xFFF4C458) else Color(0xFF315FB4)
    } else {
        foreground
    }
}

/**
 * Rendert een preview waarbij `[[link]]` / `[[link|alias]]` onderstreept worden,
 * en zowel `[label](url)` als losse http(s)-URL's met een `"URL"`-string-annotation
 * gemarkeerd worden zodat ClickableText ze als kliktarget kan herkennen.
 */
internal fun renderPreviewAnnotated(
    text: String,
    accent: Color,
    underlineLinks: Boolean = true,
    firstChecklistIndex: Int = 0,
    checklists: Boolean = true,
): androidx.compose.ui.text.AnnotatedString {
    data class Match(
        val start: Int,
        val end: Int,
        val display: String,
        val href: String? = null,
        val checklistIndex: Int? = null,
    )

    // Normaliseer de ondersteunde lijstsubset. Checklists eerst, zodat ze geen
    // gewone bullets worden; behoud voorloopinspringing voor geneste items.
    val source = text
        .replace(Regex("(?m)^([ \\t]*)-[ \\t]+\\[ \\]([ \\t]|$)")) {
            "${it.groupValues[1]}☐${it.groupValues[2]}"
        }
        .replace(Regex("(?m)^([ \\t]*)-[ \\t]+\\[[xX]\\]([ \\t]|$)")) {
            "${it.groupValues[1]}☑${it.groupValues[2]}"
        }
        .replace(Regex("(?m)^([ \\t]*)[-*+][ \\t]+")) {
            "${it.groupValues[1]}• "
        }
        .replace(Regex("(?m)^([ \\t]*)(\\d{1,9})[.)][ \\t]+")) {
            "${it.groupValues[1]}${it.groupValues[2]}. "
        }

    val wikiRegex = Regex("\\[\\[([^\\]\\|\\n]+)(?:\\|([^\\]\\n]+))?\\]\\]")
    val mdRegex = Regex("\\[([^\\]\\n]+)\\]\\((https?://[^)\\s]+)\\)")
    val urlRegex = Regex("https?://\\S+")
    val checklistRegex = Regex("(?m)^[ \\t]*([☐☑])(?=[ \\t]|$)")

    val matches = mutableListOf<Match>()
    checklistRegex.findAll(source).forEachIndexed { index, match ->
        val glyph = match.groups[1] ?: return@forEachIndexed
        if (checklists) matches.add(Match(glyph.range.first, glyph.range.last + 1, glyph.value, checklistIndex = index + firstChecklistIndex))
    }
    for (m in wikiRegex.findAll(source)) {
        val target = m.groupValues[1].trim()
        val alias = m.groupValues.getOrNull(2)?.trim().orEmpty()
        val display = alias.ifEmpty { target }
        matches.add(Match(m.range.first, m.range.last + 1, display, null))
    }
    for (m in mdRegex.findAll(source)) {
        val label = m.groupValues[1].trim()
        val url = m.groupValues[2].trim().trimEnd('.', ',', ';', ':', '!', '?')
        matches.add(Match(m.range.first, m.range.last + 1, label, url))
    }
    for (m in urlRegex.findAll(source)) {
        val overlap = matches.any { m.range.first >= it.start && m.range.first < it.end }
        if (overlap) continue
        val raw = m.value
        val trail = raw.takeLastWhile { it in ".,;:!?)]\"'" }.length
        val clean = raw.dropLast(trail)
        if (clean.isEmpty()) continue
        matches.add(Match(m.range.first, m.range.first + clean.length, clean, clean))
    }
    matches.sortBy { it.start }

    return buildAnnotatedString {
        var i = 0
        for (m in matches) {
            if (m.start < i) continue // overlappende match, sla over
            if (m.start > i) append(source.substring(i, m.start))
            if (m.checklistIndex != null) {
                pushStringAnnotation(tag = "CHECKLIST", annotation = m.checklistIndex.toString())
                // A box one and a half times the text, so it is easy to see and to hit.
                withStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold, fontSize = 1.5.em)) {
                    append(m.display)
                }
                pop()
            } else if (m.href != null) {
                pushStringAnnotation(tag = "URL", annotation = m.href)
                withStyle(
                    SpanStyle(
                        color = accent,
                        textDecoration = if (underlineLinks) TextDecoration.Underline else TextDecoration.None,
                        fontWeight = FontWeight.Medium,
                    )
                ) {
                    append(m.display)
                }
                pop()
            } else {
                withStyle(
                    SpanStyle(
                        color = accent,
                        textDecoration = if (underlineLinks) TextDecoration.Underline else TextDecoration.None,
                        fontWeight = FontWeight.Medium,
                    )
                ) {
                    append(m.display)
                }
            }
            i = m.end
        }
        if (i < source.length) append(source.substring(i))
    }
}
