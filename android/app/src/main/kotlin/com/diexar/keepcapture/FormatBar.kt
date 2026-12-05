package com.diexar.keepcapture

import android.content.Context
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.FormatAlignLeft
import androidx.compose.material.icons.automirrored.filled.FormatAlignRight
import androidx.compose.material.icons.automirrored.filled.FormatIndentDecrease
import androidx.compose.material.icons.automirrored.filled.FormatIndentIncrease
import androidx.compose.material.icons.automirrored.filled.FormatListBulleted
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Redo
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FormatAlignCenter
import androidx.compose.material.icons.filled.GridOn
import androidx.compose.material.icons.filled.BorderColor
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.EmojiEmotions
import androidx.compose.material.icons.filled.FormatBold
import androidx.compose.material.icons.filled.FormatItalic
import androidx.compose.material.icons.filled.FormatListNumbered
import androidx.compose.material.icons.filled.FormatQuote
import androidx.compose.material.icons.filled.FormatStrikethrough
import androidx.compose.material.icons.filled.HorizontalRule
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Title
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** The editor's own choices on this device: the Markdown switch and the recently used emoji. */
internal object EditorPrefs {
    private fun prefs(context: Context) = context.getSharedPreferences("editor", Context.MODE_PRIVATE)
    fun markdown(context: Context): Boolean = prefs(context).getBoolean("markdown", false)
    fun setMarkdown(context: Context, on: Boolean) = prefs(context).edit().putBoolean("markdown", on).apply()
    fun recentEmoji(context: Context): List<String> =
        prefs(context).getString("recent_emoji", "").orEmpty().split(' ').filter { it in EMOJI_ALL }.take(8)
    fun useEmoji(context: Context, emoji: String) {
        val recent = (listOf(emoji) + recentEmoji(context).filter { it != emoji }).take(8)
        prefs(context).edit().putString("recent_emoji", recent.joinToString(" ")).apply()
    }

    // The notes whose ticked items are folded away (design checklists-77-v2, 6.1): open is the rule, so only these are
    // kept, the last 300, the newest first. [note] is the note's address.
    private fun foldedNotes(context: Context): List<String> =
        prefs(context).getString("checked_folded", "").orEmpty().split('\n').filter { it.isNotEmpty() }
    fun checkedFolded(context: Context, note: String): Boolean = note in foldedNotes(context)
    fun setCheckedFolded(context: Context, note: String, folded: Boolean) {
        val others = foldedNotes(context).filter { it != note }
        prefs(context).edit().putString("checked_folded", ((if (folded) listOf(note) else emptyList()) + others).take(300).joinToString("\n")).apply()
    }

    // Issue #169: the file of the last new note the editor saved on its way to the background, so an editor brought
    // back from the state Android kept before that save finished still finds it. Written at once: the app may be closed
    // any moment after.
    fun savedOnLeave(context: Context, newNoteKey: String): String? =
        prefs(context).takeIf { it.getString("left_key", null) == newNoteKey }?.getString("left_uri", null)
    fun setSavedOnLeave(context: Context, newNoteKey: String, uri: String) {
        prefs(context).edit().putString("left_key", newNoteKey).putString("left_uri", uri).commit()
    }
}

/** The same emoji, in the same groups, as the web app (cloud/web/app.js, EMOJI). TalkBack reads each emoji's own name. */
private val EMOJI = listOf(
    R.string.emoji_smileys to listOf("😀", "😂", "😊", "😍", "🤔", "😎", "😢", "😮", "😴", "🥳"),
    R.string.emoji_hands to listOf("👍", "👎", "👏", "🙏", "👋", "💪", "🤝", "✌️"),
    R.string.emoji_hearts to listOf("❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔"),
    R.string.emoji_ticks to listOf("✅", "✔️", "☑️", "❌", "⭐", "🌟", "✨", "⚡", "🔥", "💯"),
    R.string.emoji_food to listOf("☕", "🍕", "🍎", "🥗", "🍰", "🍷", "🥖", "🧀"),
    R.string.emoji_travel to listOf("✈️", "🚗", "🚲", "🏠", "🏖️", "🗺️", "🧳", "⛰️"),
    R.string.emoji_symbols to listOf("📌", "📅", "⏰", "💡", "📝", "🎁", "🎉", "⚠️", "❓", "💬"),
)
private val EMOJI_ALL = EMOJI.flatMap { it.second }.toSet()

/** The body after a formatting button: one replacement from the shared core; null when nothing changes. */
internal fun TextFieldValue.withFormat(command: String): TextFieldValue? {
    val edit = FormatCore.applyFormat(text, selection.min, selection.max, command) ?: return null
    return TextFieldValue(text.replaceRange(edit.from, edit.to, edit.insert), TextRange(edit.selFrom, edit.selTo))
}

/** The body as it is saved: an empty pair at the caret (a button pressed, nothing typed yet) is not kept. */
internal fun TextFieldValue.withoutEmptyPair(): TextFieldValue {
    val pair = FormatCore.emptyPair(text, selection.min, selection.max) ?: return this
    return TextFieldValue(text.removeRange(pair.from, pair.to), TextRange(pair.from))
}

/**
 * [next] after [this]: when only the caret moved and it left an empty pair (a button pressed, then tapped elsewhere),
 * the pair goes, so no `****` stays behind in the note.
 */
internal fun TextFieldValue.leavingEmptyPair(next: TextFieldValue): TextFieldValue {
    if (next.text != text) return next
    val pair = FormatCore.emptyPair(text, selection.min, selection.max) ?: return next
    if (FormatCore.emptyPair(next.text, next.selection.min, next.selection.max)?.from == pair.from) return next
    val size = pair.to - pair.from
    fun map(at: Int) = when {
        at <= pair.from -> at
        at >= pair.to -> at - size
        else -> pair.from
    }
    return TextFieldValue(text.removeRange(pair.from, pair.to), TextRange(map(next.selection.start), map(next.selection.end)))
}

/** What a change of a field is after [backspacing]. [item]: a Backspace took the sign of a list item, a step of its own for Undo. */
internal class Backspaced(val value: TextFieldValue, val item: Boolean = false)

/**
 * [next] after [this]: when it is one Backspace right behind signs the formatted view hides, it becomes the shared
 * core's Backspace (FormatCore.backspaceEdit): the last visible letter goes, not half a hidden sign that would then show.
 * In a note's body ([lists]: a table's cell has no lists, and a note too long to format shows its signs) a Backspace
 * next to the sign of a list item comes first (design checklists-77-v3, 4.3, [signBackspace]): the item joins the line
 * above it, also when the keyboard takes more than a letter at once.
 */
internal fun TextFieldValue.backspacing(next: TextFieldValue, formatted: Boolean, lists: Boolean = false): Backspaced {
    if (!formatted || !selection.collapsed || !next.selection.collapsed) return Backspaced(next)
    val caret = selection.start
    val removed = caret - next.selection.start
    if (removed < 1 || next.text.length != text.length - removed || next.text != text.removeRange(caret - removed, caret)) return Backspaced(next)
    val body = lists && text.length <= FORMAT_RAW_ABOVE
    // More than a letter at once is the keyboard's own, except next to the sign of a list item.
    if (removed > 2 && !body) return Backspaced(next)
    val hidden = hiddenSigns(text)
    if (body) signBackspace(text, caret, removed, hidden)?.let { return Backspaced(TextFieldValue(it.text, TextRange(it.caret)), it.joined) }
    val edit = (if (removed > 2) null else FormatCore.backspaceEdit(text, caret, hidden)) ?: return Backspaced(next)
    return Backspaced(TextFieldValue(text.replaceRange(edit.from, edit.to, edit.insert), TextRange(edit.selFrom)))
}

/**
 * One button of the bar: an icon with its name for TalkBack; "on" is a frame and a line under it, not only a color.
 * One that can do nothing now ([enabled] false) keeps its shape, faded, and takes no tap.
 */
@Composable
private fun BarButton(icon: ImageVector, @StringRes label: Int, foreground: Color, on: Boolean? = null, enabled: Boolean = true, onClick: () -> Unit) {
    val name = stringResource(label)
    val shape = RoundedCornerShape(8.dp)
    val action = if (on == null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        else Modifier.toggleable(value = on, role = Role.Switch, onValueChange = { onClick() })
    Box(
        modifier = Modifier
            .size(44.dp)
            .padding(2.dp)
            .clip(shape)
            .then(if (on == true) Modifier.border(2.dp, foreground, shape) else Modifier)
            .then(action)
            .semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = foreground.copy(alpha = if (enabled) 1f else 0.35f))
        if (on == true) Box(
            Modifier.align(Alignment.BottomCenter).padding(bottom = 3.dp).width(18.dp).height(2.dp)
                .background(foreground, RoundedCornerShape(1.dp)),
        )
    }
}

/** Undo and Redo as a bar shows them (design checklists-77-v2, 4.4): whether each can be done now, and doing it ([step] with true for Redo). */
internal class UndoRedo(val canUndo: Boolean, val canRedo: Boolean, val step: (redo: Boolean) -> Unit)

/** The two buttons, at the start of every bar and outside what scrolls, so they are always at the same place. */
@Composable
private fun UndoRedoButtons(steps: UndoRedo, foreground: Color) {
    BarButton(Icons.AutoMirrored.Filled.Undo, R.string.drawing_undo, foreground, enabled = steps.canUndo) { steps.step(false) }
    BarButton(Icons.AutoMirrored.Filled.Redo, R.string.drawing_redo, foreground, enabled = steps.canRedo) { steps.step(true) }
}

/**
 * Undo and Redo while the caret is not in the body or a table, so no bar is there (design checklists-77-v3, 3.3): the
 * two buttons in a small block of their own that lies over the note, as the floating buttons lie over the notes on the
 * board. It takes no row, so the note does not jump when it comes or goes. A frame and a light shadow set it apart, not
 * only a color; [background] is the note's own color. A touch between its buttons is the block's, never the note's
 * under it.
 */
@Composable
internal fun UndoBlock(steps: UndoRedo, foreground: Color, background: Color, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier
            .shadow(3.dp, shape)
            .background(background, shape)
            .border(1.dp, foreground.copy(alpha = 0.4f), shape)
            .pointerInput(Unit) {}
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { UndoRedoButtons(steps, foreground) }
}

/**
 * The formatting bar right above the keyboard (design part 5.3, 7.1): Undo and Redo, which stay put, then Bold · Italic · Heading · Bullets · Numbers ·
 * Checklist · Indent · Outdent · Highlight · Table · Emoji · More (Strikethrough, Quote, Code, Line), and at the end the
 * Markdown switch, always in sight so someone who knows Markdown switches to the raw text in one tap (Eric, 16 Nov).
 * Tapping a button keeps the focus and the keyboard in the text. Indent and Outdent move a list item one level in or
 * out (design checklists-77, 6.3). Under More also Move up, Move down and Delete item ([onItem] with "up", "down" or
 * "delete"; [canItem] says which of them the item with the caret can take now).
 */
@Composable
internal fun FormatBar(
    active: List<String>,
    markdown: Boolean,
    foreground: Color,
    steps: UndoRedo,
    onFormat: (String) -> Unit,
    onChecklist: () -> Unit,
    onIndent: (String) -> Unit,
    onItem: (String) -> Unit,
    canItem: (String) -> Boolean,
    onEmoji: (String) -> Unit,
    onMarkdown: () -> Unit,
) {
    val context = LocalContext.current
    var emojiOpen by remember { mutableStateOf(false) }
    var moreOpen by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = foreground.copy(alpha = 0.15f))
        if (emojiOpen) EmojiPanel(foreground) { emoji ->
            EditorPrefs.useEmoji(context, emoji)
            emojiOpen = false
            onEmoji(emoji)
        }
        // The buttons scroll sideways; the Markdown switch stays in sight at the end.
        ScrollHintRow(foreground, Modifier.padding(horizontal = 4.dp), lead = { UndoRedoButtons(steps, foreground) }, extra = { MarkdownSwitch(markdown, foreground, onMarkdown) }) {
            BarButton(Icons.Filled.FormatBold, R.string.format_bold, foreground, "bold" in active) { onFormat("bold") }
            BarButton(Icons.Filled.FormatItalic, R.string.format_italic, foreground, "italic" in active) { onFormat("italic") }
            BarButton(Icons.Filled.Title, R.string.format_heading, foreground, "heading" in active) { onFormat("heading") }
            BarButton(Icons.AutoMirrored.Filled.FormatListBulleted, R.string.format_bullet, foreground, "bullet" in active) { onFormat("bullet") }
            BarButton(Icons.Filled.FormatListNumbered, R.string.format_numbered, foreground, "ordered" in active) { onFormat("ordered") }
            BarButton(Icons.Filled.CheckBox, R.string.action_checklist, foreground, "checklist" in active) { onChecklist() }
            BarButton(Icons.AutoMirrored.Filled.FormatIndentIncrease, R.string.format_indent, foreground) { onIndent("in") }
            BarButton(Icons.AutoMirrored.Filled.FormatIndentDecrease, R.string.format_outdent, foreground) { onIndent("out") }
            BarButton(Icons.Filled.BorderColor, R.string.format_highlight, foreground, "highlight" in active) { onFormat("highlight") }
            BarButton(Icons.Filled.GridOn, R.string.format_table, foreground) { onFormat("table") }
            BarButton(Icons.Filled.EmojiEmotions, R.string.format_emoji, foreground) { emojiOpen = !emojiOpen }
            Box {
                BarButton(Icons.Filled.MoreHoriz, R.string.format_more, foreground) { moreOpen = true }
                SafeDropdownMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                    for ((command, label, icon) in listOf(
                        Triple("strike", R.string.format_strike, Icons.Filled.FormatStrikethrough),
                        Triple("quote", R.string.format_quote, Icons.Filled.FormatQuote),
                        Triple("code", R.string.format_code, Icons.Filled.Code),
                        Triple("rule", R.string.format_rule, Icons.Filled.HorizontalRule),
                    )) {
                        DropdownMenuItem(
                            text = { Text(stringResource(label) + if (command in active) "  ✓" else "") },
                            leadingIcon = { Icon(icon, contentDescription = null) },
                            onClick = { moreOpen = false; onFormat(command) },
                        )
                    }
                    // The item with the caret, on any list line (design checklists-77, 6.4): up and down trade it with its
                    // sibling, and the menu stays open so it can go on; Delete takes it away with what is under it.
                    HorizontalDivider()
                    for ((action, label, icon) in listOf(
                        Triple("up", R.string.list_move_up, Icons.Filled.ArrowUpward),
                        Triple("down", R.string.list_move_down, Icons.Filled.ArrowDownward),
                        Triple("delete", R.string.list_delete_item, Icons.Filled.Close),
                    )) {
                        DropdownMenuItem(
                            text = { Text(stringResource(label)) },
                            leadingIcon = { Icon(icon, contentDescription = null) },
                            enabled = canItem(action),
                            onClick = {
                                if (action == "delete") moreOpen = false
                                onItem(action)
                            },
                        )
                    }
                }
            }
        }
    }
}

/**
 * A row of buttons that scrolls sideways and shows that it does (Eric, 18 Nov: the Table button sat behind the edge and
 * he did not know the bar moved). Where more buttons wait, the row fades out and a small arrow next to it points on; a tap
 * on the arrow moves the row on by a few buttons, and back to the start once the end is in sight. The arrow is a shape,
 * not a color. [lead] (Undo and Redo) stays put at the start and [extra] (the Markdown switch) at the end; a swipe that
 * starts on them moves the row too.
 */
@Composable
private fun ScrollHintRow(
    foreground: Color,
    modifier: Modifier = Modifier,
    lead: (@Composable () -> Unit)? = null,
    extra: (@Composable () -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val density = LocalDensity.current
    val step = with(density) { 132.dp.toPx() }
    val fade = with(density) { 24.dp.toPx() }
    // Our own test (not ScrollState.canScrollForward): it follows the real width of the content at once.
    val more = scroll.value < scroll.maxValue
    Row(
        modifier = modifier.fillMaxWidth().draggable(
            orientation = Orientation.Horizontal,
            state = rememberDraggableState { scroll.dispatchRawDelta(if (rtl) it else -it) },
        ),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        lead?.invoke()
        Row(
            modifier = Modifier
                .weight(1f)
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    val start = if (rtl) size.width else 0f
                    val end = if (rtl) 0f else size.width
                    val sign = if (rtl) -1f else 1f
                    if (scroll.value > 0) drawRect(
                        Brush.horizontalGradient(0f to Color.Transparent, 1f to Color.Black, startX = start, endX = start + sign * fade),
                        blendMode = BlendMode.DstIn,
                    )
                    if (scroll.value < scroll.maxValue) drawRect(
                        Brush.horizontalGradient(0f to Color.Black, 1f to Color.Transparent, startX = end - sign * fade, endX = end),
                        blendMode = BlendMode.DstIn,
                    )
                }
                .horizontalScroll(scroll),
            verticalAlignment = Alignment.CenterVertically,
            content = content,
        )
        // Its own place next to the row, so it never sits on a button. It points on while more buttons wait, and back to
        // the start once the end is in sight. No room is kept for it when all buttons fit.
        if (scroll.maxValue > 0) ScrollArrow(forward = more, foreground = foreground) {
            scope.launch { scroll.animateScrollTo(if (more) (scroll.value + step.toInt()).coerceAtMost(scroll.maxValue) else 0) }
        }
        extra?.invoke()
    }
}

/** The arrow next to a [ScrollHintRow], framed like the Markdown switch: points to where more buttons wait; TalkBack hears a button. */
@Composable
private fun ScrollArrow(forward: Boolean, foreground: Color, onClick: () -> Unit) {
    val name = stringResource(if (forward) R.string.format_bar_forward else R.string.format_bar_back)
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .padding(horizontal = 2.dp)
            .size(width = 30.dp, height = 40.dp)
            .clip(shape)
            .border(1.dp, foreground.copy(alpha = 0.4f), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            if (forward) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.AutoMirrored.Filled.KeyboardArrowLeft,
            contentDescription = null,
            tint = foreground,
        )
    }
}

/**
 * The table bar, in the place of the formatting bar while a cell has the focus (design 5.4): Undo and Redo where the
 * formatting bar has them, then Bold, Italic and Highlight for the text in the cell, then Add row · Add column · Delete row · Delete column · Align (left, center, right) ·
 * Delete table. The row and column buttons have words, not only an icon; an alignment that is on has a frame.
 */
@Composable
internal fun TableBar(
    cell: TableCell,
    foreground: Color,
    steps: UndoRedo,
    onOp: (FormatCore.TableOp) -> Unit,
    onDeleteTable: () -> Unit,
) {
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = foreground.copy(alpha = 0.15f))
        ScrollHintRow(foreground, Modifier.padding(horizontal = 4.dp), lead = { UndoRedoButtons(steps, foreground) }) {
            BarButton(Icons.Filled.FormatBold, R.string.format_bold, foreground, "bold" in cell.active) { cell.format("bold") }
            BarButton(Icons.Filled.FormatItalic, R.string.format_italic, foreground, "italic" in cell.active) { cell.format("italic") }
            BarButton(Icons.Filled.BorderColor, R.string.format_highlight, foreground, "highlight" in cell.active) { cell.format("highlight") }
            WordButton(R.string.table_add_row, foreground) { onOp(FormatCore.TableOp("addRow", after = cell.row)) }
            WordButton(R.string.table_add_column, foreground) { onOp(FormatCore.TableOp("addColumn", at = cell.column + 1)) }
            WordButton(R.string.table_delete_row, foreground, enabled = cell.row > 0) { onOp(FormatCore.TableOp("deleteRow", row = cell.row)) }
            WordButton(R.string.table_delete_column, foreground, enabled = cell.columns > 1) { onOp(FormatCore.TableOp("deleteColumn", column = cell.column)) }
            for ((align, label, icon) in listOf(
                Triple("left", R.string.table_align_left, Icons.AutoMirrored.Filled.FormatAlignLeft),
                Triple("center", R.string.table_align_center, Icons.Filled.FormatAlignCenter),
                Triple("right", R.string.table_align_right, Icons.AutoMirrored.Filled.FormatAlignRight),
            )) {
                // Pressing the alignment that is on takes it away again (no alignment).
                BarButton(icon, label, foreground, cell.align == align) {
                    onOp(FormatCore.TableOp("setAlign", column = cell.column, align = if (cell.align == align) "" else align))
                }
            }
            WordButton(R.string.table_delete, foreground, onClick = onDeleteTable)
        }
    }
}

/** A button with its name as the label; a button that cannot be used now is faded and does nothing. */
@Composable
private fun WordButton(@StringRes label: Int, foreground: Color, enabled: Boolean = true, onClick: () -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .padding(horizontal = 3.dp)
            .heightIn(min = 40.dp)
            .clip(shape)
            .border(1.dp, foreground.copy(alpha = if (enabled) 0.4f else 0.15f), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(stringResource(label), color = foreground.copy(alpha = if (enabled) 1f else 0.4f), style = MaterialTheme.typography.labelLarge)
    }
}

/** The Markdown switch: "Markdown" or "✓ Markdown", a frame when on; TalkBack hears a switch with its state. */
@Composable
private fun MarkdownSwitch(on: Boolean, foreground: Color, onToggle: () -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .padding(horizontal = 4.dp)
            .heightIn(min = 40.dp)
            .clip(shape)
            .border(if (on) 2.dp else 1.dp, foreground.copy(alpha = if (on) 1f else 0.4f), shape)
            .toggleable(value = on, role = Role.Switch, onValueChange = { onToggle() })
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            (if (on) "✓ " else "") + stringResource(R.string.format_markdown),
            color = foreground,
            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
            style = MaterialTheme.typography.labelLarge,
        )
    }
}

/** About 60 emoji in groups plus the recently used ones; more come from the keyboard's own emoji key. */
@Composable
private fun EmojiPanel(foreground: Color, onPick: (String) -> Unit) {
    val context = LocalContext.current
    val recent = remember { EditorPrefs.recentEmoji(context) }
    val groups = (if (recent.isEmpty()) emptyList() else listOf(R.string.emoji_recent to recent)) + EMOJI
    LazyVerticalGrid(
        columns = GridCells.Adaptive(44.dp),
        modifier = Modifier.fillMaxWidth().height(220.dp).padding(horizontal = 8.dp),
        horizontalArrangement = Arrangement.Center,
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Text(stringResource(R.string.format_emoji_more), color = foreground.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 6.dp))
        }
        for ((label, list) in groups) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Text(stringResource(label), color = foreground, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp, bottom = 2.dp))
            }
            items(list) { emoji ->
                Box(
                    modifier = Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { onPick(emoji) },
                    contentAlignment = Alignment.Center,
                ) { Text(emoji, fontSize = 24.sp) }
            }
        }
    }
}
