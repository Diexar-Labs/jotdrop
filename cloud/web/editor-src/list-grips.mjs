// The grips of a checklist in an open note (design checklists-77-v2, part 24): on every task line a handle to drag the
// item with, a cross on the task that has the caret, Alt+arrows to move an item, and pasting several lines as items.
// One CodeMirror 6 extension that knows nothing of the app around it: it uses the base of CodeMirror and the shared
// core (format.mjs), so the web app, Obsidian and Joplin can load the same one. The grips only draw and take the
// pointer; every action is one replacement from the core, the one Android makes too.
//
// The text does not change while an item is dragged. The lines it passes get a class that draws them one block further
// (the height of that block is one custom property on the scroller), and the item itself is a copy that follows the
// pointer, outside the editor's own content: it stays in view when its own line scrolls out of the part CodeMirror
// draws. Nothing here writes a style attribute in markup: what moves is a custom property, set through the CSSOM.
//
// With `checkedPart` the ticked end of a list (checkedTail) is a part of its own (design checklists-77-v2, part 6 and
// part 25): a row "+ List item" and a header "3 checked items" stand above it, and the header folds it. Folded, its
// lines are not drawn; they stay in the text. Nothing is dragged or moved past a header, in either direction.
import { EditorSelection, EditorState, Facet, Prec, StateEffect, StateField } from '@codemirror/state';
import { BlockType, Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { addItemEdit, checkedTail, deleteItemEdit, dropItemEdit, dropSlots, itemSpan, linePrefix, listEnterEdit, listItems, listLevels, moveItemEdit, pasteLinesEdit } from '/shared/format.mjs';

/** Above this many characters a note gets no grips, as it gets no formatting (md-editor.mjs, RAW_ABOVE). */
const GRIPS_UNTIL = 50000;
/** A line an item is dragged past takes this long to make room, and an item that is let go this long to reach its place. */
const SLIDE_MS = 120;
/** An item that was let go follows its place at most this long: then the copy goes, also when the lines still move. */
const SETTLE_MS = 500;
/** How long the frame around an item that landed takes to fade. */
const GLOW_MS = 600;
/** While an item is dragged, the pointer going this far sideways, in px, is one level in or out. */
const LEVEL_STEP = 28;
/** This near the top or bottom of the scroller, in px, the note scrolls along with a drag. */
const SCROLL_EDGE = 40;
/** How far a pointer on a handle moves, in px, before the item comes along: a click on a handle does nothing. */
const SLOP = { mouse: 4 };
const SLOP_TOUCH = 8;
/** What the copy of a dragged item takes over from the editor's content, so its words look the same. */
const LOOK = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'color', 'tab-size', 'direction'];

const DEFAULT_LABELS = {
  drag: 'Drag to move', deleteItem: 'Delete item', addItem: 'List item',
  checkedItems: (count) => `${count} checked item${count === 1 ? '' : 's'}`, showChecked: 'Show checked items', hideChecked: 'Hide checked items',
};

const rowsOf = new WeakMap();

/**
 * Per line of the text, from 0: 'task' for a task in a list, 'list' for every other line of a list with a task in it
 * (a bullet, a number, more text under an item), nothing for any other line. A list with a task stands a little to
 * the right as a whole and leaves the margin to the handles, as on Android (ListLayout.kt, `shifted`).
 */
function rows(state) {
  let found = rowsOf.get(state.doc);
  if (found) return found;
  found = [];
  const text = state.doc.length <= GRIPS_UNTIL ? state.doc.toString() : '';
  if (text.includes('[')) {
    const lines = text.split('\n'), levels = listLevels(text), items = listItems(text);
    for (let from = 0; from < lines.length; from++) {
      if (items[from] < 0) continue;
      // A run of list lines without a line between them is one list.
      let to = from, task = false;
      while (to + 1 < lines.length && items[to + 1] >= 0) to++;
      const kinds = [];
      for (let index = from; index <= to; index++) {
        kinds.push(levels[index] >= 0 && linePrefix(lines[index]).kind === 'task' ? 'task' : 'list');
        if (kinds[index - from] === 'task') task = true;
      }
      if (task) kinds.forEach((kind, index) => { found[from + index] = kind; });
      from = to;
    }
  }
  rowsOf.set(state.doc, found);
  return found;
}

/**
 * Where an item that is dragged lands (ListLayout.kt, `dropTarget`). `slots` are its places (dropSlots), `line` to
 * `end` its own lines, `level` its own level and `lines` the number of lines of the text. `y` is the height of the
 * pointer; `top` and `bottom` give those of a line. The place nearest to the pointer wins. A place is the gap in front
 * of its line (under the last line for the place after the text); the item's own place is all of its own lines, so a
 * pointer that stays on the item moves nothing. The item keeps its own level where the place takes it, else the nearest
 * level the place takes; `steps` is how many levels the pointer went sideways since the drag began. Null without a place.
 */
export function dropTarget(slots, line, end, level, lines, y, steps, top, bottom) {
  let best = null, nearest = Infinity;
  for (const slot of slots) {
    const distance = slot.before === line ? Math.max(top(line) - y, y - bottom(end), 0)
      : Math.abs(y - (slot.before < lines ? top(slot.before) : bottom(lines - 1)));
    if (distance < nearest) { nearest = distance; best = slot; }
  }
  if (!best) return null;
  const within = (value) => Math.max(best.minLevel, Math.min(best.maxLevel, value));
  return { before: best.before, level: within(within(level) + steps) };
}

// An item on its way: { line, end, before, slide }. `line` to `end` are its own lines, which are not drawn (the copy
// is); the lines between them and `before`, the line it would land in front of, stand a block further. With `slide`
// the lines take SLIDE_MS to get there. Null when nothing is dragged. Any other change to the text ends it.
const setDrag = StateEffect.define();
const dragField = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setDrag)) return effect.value;
    return tr.docChanged ? null : value;
  },
});

// The editors in which an item is on its way under a pointer. Escape puts it back, so a host that closes on Escape
// asks `carrying` first and leaves the key to the editor.
const carried = new WeakSet();
export const carrying = (view) => carried.has(view);

/** The class of line `index` while an item is dragged, with a space in front; empty for a line that stays. */
function dragClass(drag, index) {
  if (index >= drag.line && index <= drag.end) return ' cm-jd-away';
  if (drag.before === null) return '';
  if (drag.before < drag.line && index >= drag.before && index < drag.line) return ' cm-jd-down';
  if (drag.before > drag.end + 1 && index > drag.end && index < drag.before) return ' cm-jd-up';
  return '';
}

/** The element of a line that is drawn now, or null. */
function lineElement(view, index) {
  if (index < 0 || index >= view.state.doc.lines) return null;
  const line = view.state.doc.line(index + 1);
  if (line.from > view.viewport.to || line.to < view.viewport.from) return null;
  const { node } = view.domAtPos(line.from);
  const found = (node.nodeType === 1 ? node : node.parentElement)?.closest('.cm-line');
  return found && view.contentDOM.contains(found) ? found : null;
}

/** One list action: its own step for Undo, apart from the typing before and after it. */
function act(view, edit, userEvent, more = {}) {
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: EditorSelection.single(edit.selFrom, edit.selTo),
    annotations: isolateHistory.of('full'),
    userEvent,
    ...more,
  });
}

// --- The ticked end of a list as a part of its own (design checklists-77-v2, part 6 and part 25) --------------------

// What the host gives for it: { on(state), folded(), onFold(folded), labels }.
const partConfig = Facet.define({ combine: (values) => values[0] ?? null });
/** The host's `on` or `folded` may have changed (a setting, the Markdown switch): the parts are read again. */
export const checkedPartChanged = StateEffect.define();
const setFold = StateEffect.define();

/** "+ List item": a new empty task at the bottom of the open tasks of the list `line` is in, with the caret in it. */
function addListItem(view, line) {
  const edit = addItemEdit(view.state.doc.toString(), line);
  if (!edit) return false;
  act(view, edit, 'input', { scrollIntoView: true });
  view.focus();
  return true;
}

/** The row "+ List item" and, with `count` ticked tasks under it, the header that folds them. */
class PartBar extends WidgetType {
  constructor(count, folded) { super(); this.count = count; this.folded = folded; }
  eq(other) { return other.count === this.count && other.folded === this.folded; }
  toDOM(view) {
    const page = view.dom.ownerDocument, { labels } = view.state.facet(partConfig);
    const bar = page.createElement('div');
    bar.className = 'cm-jd-part';
    const button = (name, sign, text, run) => {
      const element = page.createElement('button'), mark = page.createElement('span');
      element.type = 'button';
      element.className = name;
      element.tabIndex = -1;
      // A sign and words, not a colour: a plus, and a triangle that points down while the items show.
      mark.className = 'cm-jd-sign';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = sign;
      element.append(mark, text);
      // The caret and the keyboard stay where they are: a tap on the header opens no keyboard on a phone.
      element.addEventListener('mousedown', (event) => event.preventDefault());
      element.addEventListener('click', (event) => { event.preventDefault(); run(); });
      bar.append(element);
      return element;
    };
    button('cm-jd-add', '+', labels.addItem, () => addListItem(view, view.state.doc.lineAt(view.posAtDOM(bar)).number - 1));
    if (this.count) {
      const fold = button('cm-jd-fold', this.folded ? '▸' : '▾', labels.checkedItems(this.count), () => view.dispatch({ effects: setFold.of(!this.folded) }));
      fold.setAttribute('aria-expanded', String(!this.folded));
      fold.title = this.folded ? labels.showChecked : labels.hideChecked;
    }
    return bar;
  }
  ignoreEvent() { return true; }
  get estimatedHeight() { return this.count ? 64 : 32; }
}

/**
 * The parts of a text: { on, folded, tails, ranges, decorations, hidden }. `tails` are the ticked ends of its lists
 * (checkedTail, lines from 0) and `ranges` the same as places in the text. Above each stands a bar; under the last
 * list of the note, when nothing stands under it and it has a task, the row "+ List item" alone. Folded, the lines of
 * a ticked end are not drawn and `hidden` lists them, so the caret steps over them as one.
 */
function readPart(state, folded) {
  const config = state.facet(partConfig);
  if (!config?.on(state) || state.readOnly || state.doc.length > GRIPS_UNTIL) return { on: false, folded, tails: [], ranges: [], decorations: Decoration.none, hidden: Decoration.none };
  const text = state.doc.toString(), tails = text.includes('[') ? checkedTail(text) : [], out = [], hidden = [];
  const ranges = tails.map((tail) => ({ from: state.doc.line(tail.from + 1).from, to: state.doc.line(tail.to + 1).to }));
  tails.forEach((tail, index) => {
    out.push(Decoration.widget({ widget: new PartBar(tail.count, folded), block: true, side: -1 }).range(ranges[index].from));
    if (!folded) return;
    const fold = Decoration.replace({ block: true }).range(ranges[index].from, ranges[index].to);
    out.push(fold);
    hidden.push(fold);
  });
  const last = state.doc.lines - 1;
  if (rows(state)[last] && !tails.some((tail) => tail.to === last)) out.push(Decoration.widget({ widget: new PartBar(0, false), block: true, side: 1 }).range(state.doc.length));
  return { on: true, folded, tails, ranges, decorations: Decoration.set(out, true), hidden: Decoration.set(hidden) };
}

const partField = StateField.define({
  create: (state) => readPart(state, Boolean(state.facet(partConfig)?.folded())),
  update(value, tr) {
    let folded = value.folded, again = tr.docChanged;
    for (const effect of tr.effects) {
      if (effect.is(setFold)) { folded = effect.value; again = true; }
      if (effect.is(checkedPartChanged)) { folded = Boolean(tr.state.facet(partConfig)?.folded()); again = true; }
    }
    return again ? readPart(tr.state, folded) : value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).hidden),
  ],
});

/** The ticked end line `index` is in, or undefined. */
const tailAt = (part, index) => part.tails.find((tail) => index >= tail.from && index <= tail.to);

/** The block of a line's own words: without a row that stands above or under it. */
function wordsBlock(view, index) {
  const block = view.lineBlockAt(view.state.doc.line(index + 1).from);
  return (Array.isArray(block.type) && block.type.find((piece) => piece.type === BlockType.Text)) || block;
}

/**
 * Enter on an empty item right above a ticked end (ListEditing.kt, `leaveAboveChecked`). Anywhere else Enter takes the
 * sign of an empty item away and leaves an empty line there, but here that line would cut the ticked items off as a
 * list of their own. So the empty item goes, and the caret comes on a new empty line under the ticked items: above
 * the text that stands under the list, when there is any. A CRLF text stays CRLF. Null when the caret at `at` is in
 * no such item.
 */
export function leaveAboveChecked(text, at, tails) {
  const starts = [0];
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  let line = starts.length - 1;
  while (starts[line] > at) line--;
  const tail = tails.find((found) => found.from === line + 1);
  if (!tail) return null;
  // Only where the core's own Enter takes the sign away and leaves the caret at the start of the line.
  const plain = listEnterEdit(text, at, at), from = starts[line], ticked = starts[line + 1];
  if (!plain || plain.from !== from || plain.insert !== '' || plain.selFrom !== from) return null;
  const to = tail.to + 1 < starts.length ? starts[tail.to + 1] - 1 : text.length, kept = text.slice(ticked, to);
  if (to === text.length) {
    // The ticked items end the text: their last line gets the `\r` of a CRLF text, the new one ends the text without.
    const insert = `${kept}${ticked >= 2 && text[ticked - 2] === '\r' && !kept.endsWith('\r') ? '\r' : ''}\n`;
    return { from, to, insert, selFrom: from + insert.length };
  }
  return { from, to, insert: `${kept}\n${kept.endsWith('\r') ? '\r' : ''}`, selFrom: from + kept.length + 1 };
}

/** `insert` with every empty box after its first line ticked: lines pasted among ticked items are ticked items. */
const tickPasted = (insert) => insert.split('\n').map((line, index) => {
  const prefix = index ? linePrefix(line.replace(/\r$/, '')) : null;
  if (prefix?.kind !== 'task' || prefix.checked) return line;
  const box = line.indexOf('[', prefix.markFrom) + 1;
  return `${line.slice(0, box)}x${line.slice(box + 1)}`;
}).join('\n');

/** Enter among ticked items makes a new open task instead of splitting one; on an empty item right above them it leaves the list at its end. */
function checkedEnter(view) {
  const { state } = view, part = state.field(partField), { main } = state.selection;
  if (!part.tails.length || !main.empty) return false;
  const line = state.doc.lineAt(main.head).number - 1;
  if (tailAt(part, line)) return addListItem(view, line);
  const edit = leaveAboveChecked(state.doc.toString(), main.head, part.tails);
  if (!edit) return false;
  view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.selFrom }, userEvent: 'input', scrollIntoView: true });
  return true;
}

/** Backspace in front of the first ticked item does nothing: there is no line above it in that part to join, and its box stays. */
function checkedBackspace(view) {
  const { state } = view, part = state.field(partField), { main } = state.selection;
  if (!main.empty) return false;
  const line = state.doc.lineAt(main.head);
  if (!part.tails.some((tail) => tail.from === line.number - 1)) return false;
  return main.head - line.from <= linePrefix(line.text.replace(/\r$/, '')).markTo;
}

const TYPED = ['input.type', 'input.paste', 'input.drop', 'input.complete', 'delete.backward', 'delete.forward', 'delete.cut', 'delete.selection'];

/**
 * A folded part keeps its lines whole. The caret does not stand in it: with an arrow key from above it goes on to the
 * line under it, from anywhere else to the end of the line above it. And what is typed or deleted at a caret next to
 * it neither changes its lines nor glues anything to them (Delete at the end of the line above, Backspace at the start
 * of the line under). A selection someone makes over a folded part is theirs, and so is every list action; a selection
 * that reaches into a part at the moment it folds is not: it was made on lines that are out of sight now, and it goes
 * where a caret goes.
 */
const keepFolded = EditorState.transactionFilter.of((tr) => {
  const was = tr.startState.field(partField, false);
  if (was?.folded && tr.docChanged && tr.startState.selection.main.empty && TYPED.some((event) => tr.isUserEvent(event))) {
    for (const range of was.ranges) {
      const from = tr.changes.mapPos(range.from, 1), to = tr.changes.mapPos(range.to, -1), doc = tr.newDoc;
      // The first test is for an edit no key of the editor makes: one the browser made itself and the editor read back.
      if (to < from || doc.sliceString(from, to) !== tr.startState.doc.sliceString(range.from, range.to)) return [];
      if ((from > 0 && doc.sliceString(from - 1, from) !== '\n') || (to < doc.length && doc.sliceString(to, to + 1) !== '\n')) return [];
    }
  }
  const folds = tr.effects.some((effect) => effect.is(setFold) || effect.is(checkedPartChanged));
  if (!tr.selection && !tr.docChanged && !folds) return tr;
  const now = tr.state.field(partField, false), { main } = tr.newSelection;
  if (!now?.folded || (!main.empty && !folds)) return tr;
  const range = now.ranges.find((found) => main.from <= found.to && main.to >= found.from);
  if (!range) return tr;
  const above = range.from > 0 ? range.from - 1 : -1, under = range.to < tr.newDoc.length ? range.to + 1 : -1;
  const down = tr.selection && !tr.docChanged && tr.startState.selection.main.head < range.from;
  const to = down && under >= 0 ? under : above >= 0 ? above : under;
  return to < 0 ? tr : [tr, { selection: { anchor: to }, sequential: true }];
});

/**
 * Undo and Redo never work out of sight: a step that changes the lines of a folded part opens it. A step that leaves
 * them as they are (the task "+ List item" made right above the header, words typed next to the part) leaves it folded.
 */
const showUndone = EditorState.transactionExtender.of((tr) => {
  const was = tr.startState.field(partField, false);
  if (!was?.folded || !tr.docChanged || !(tr.isUserEvent('undo') || tr.isUserEvent('redo'))) return null;
  const text = tr.newDoc.toString(), lines = text.split('\n'), tails = checkedTail(text);
  const same = tails.length === was.ranges.length && tails.every((tail, index) => lines.slice(tail.from, tail.to + 1).join('\n') === tr.startState.doc.sliceString(was.ranges[index].from, was.ranges[index].to));
  return same ? null : { effects: setFold.of(false) };
});

/**
 * The replacement that moves the item with the caret one place 'up' or 'down' among its siblings, with the lines under
 * it (moveItemEdit): a task, a bullet or a numbered line. Null when it stays: outside a list, the first or last of its
 * siblings, or a header in the way (nothing moves past one, as nothing is dragged past one).
 */
export function itemMoveEdit(state, direction) {
  const { main } = state.selection, text = state.doc.toString(), line = state.doc.lineAt(main.head).number - 1;
  const span = itemSpan(text, line), part = state.field(partField, false);
  if (!span) return null;
  if (part?.tails.some((tail) => tail.from === (direction === 'down' ? span.end + 1 : span.line))) return null;
  return moveItemEdit(text, line, direction, main.from, main.to);
}

/**
 * Moves the list item the caret is in one place 'up' or 'down' (itemMoveEdit). True when the caret is in a list, also
 * when the item stays; false outside a list, so a key can do there what it did.
 */
export function moveListItem(view, direction) {
  const { state } = view;
  if (state.readOnly || !itemSpan(state.doc.toString(), state.doc.lineAt(state.selection.main.head).number - 1)) return false;
  const edit = itemMoveEdit(state, direction);
  if (edit) act(view, edit, 'move.item', { scrollIntoView: true });
  return true;
}

const theme = EditorView.baseTheme({
  // The room of the handle and of the cross: wider for a finger than for a mouse.
  '.cm-scroller': { '--jd-grip-room': '20px', '--jd-cross-room': '24px', '--jd-row': '32px' },
  '@media (pointer: coarse)': { '.cm-scroller': { '--jd-grip-room': '29px', '--jd-cross-room': '28px', '--jd-row': '44px' } },
  // The ticked end of a list as a part of its own: a row to add a task and a header that folds the ticked ones. They
  // start where the lines of the list start, and are as high as a finger needs on a phone (`--jd-row`).
  '.cm-jd-part': {
    display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingInlineStart: 'var(--jd-grip-room)',
    textIndent: '0', userSelect: 'none', WebkitUserSelect: 'none',
  },
  '.cm-jd-add, .cm-jd-fold': {
    display: 'flex', alignItems: 'center', gap: '.5em', minHeight: 'var(--jd-row)', minWidth: '0', margin: '0', padding: '0 6px',
    marginInlineStart: '-6px', border: '0', borderRadius: '6px', background: 'none', color: 'inherit', font: 'inherit',
    textAlign: 'start', cursor: 'pointer', opacity: '.7', appearance: 'none', WebkitAppearance: 'none', boxShadow: 'none',
  },
  '.cm-jd-add:hover, .cm-jd-fold:hover, .cm-jd-add:focus-visible, .cm-jd-fold:focus-visible': { opacity: '1' },
  '.cm-jd-sign': { display: 'inline-block', width: '1.15em', textAlign: 'center' },
  '.cm-line.cm-jd-shift': { paddingInlineStart: 'var(--jd-grip-room)' },
  '.cm-line.cm-jd-task': { position: 'relative', paddingInlineEnd: 'var(--jd-cross-room)' },
  // The handle: the whole height of the line, from the edge of the editor (`--jd-edge`: how far the host's own margin
  // lets it reach out) to where the line starts. Six dots, two by three, at the height of the first row of words.
  '.cm-jd-grip': {
    position: 'absolute', insetInlineStart: 'calc(-1 * var(--jd-edge, 0px))', top: '0', bottom: '0',
    width: 'calc(var(--jd-grip-room) + var(--jd-edge, 0px))', cursor: 'grab', touchAction: 'none', userSelect: 'none',
    WebkitUserSelect: 'none', WebkitTouchCallout: 'none', opacity: '.45', textIndent: '0',
  },
  // Fuller under a mouse; a finger leaves no hover behind.
  '@media (hover: hover)': { '.cm-jd-grip:hover': { opacity: '.9' } },
  '.cm-jd-grip::before': {
    content: '""', position: 'absolute', left: 'calc(50% - 5px)', top_: 'calc(.775em - 7px)', top: 'calc((1lh - 15px) / 2)',
    width: '10px', height: '15px',
    backgroundImage: 'radial-gradient(circle, currentColor 1.3px, transparent 1.8px)', backgroundSize: '5px 5px',
  },
  // The cross: only on the task with the caret, in the room on the other side.
  '.cm-jd-cross': {
    position: 'absolute', insetInlineEnd: 'calc(-1 * var(--jd-edge, 0px))', top: '0', bottom: '0',
    width: 'calc(var(--jd-cross-room) + var(--jd-edge, 0px))', margin: '0', padding: '0', border: '0', borderRadius: '6px',
    background: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', opacity: '.6', textIndent: '0',
    appearance: 'none', WebkitAppearance: 'none', minWidth: '0', boxShadow: 'none',
  },
  '.cm-jd-cross:hover, .cm-jd-cross:focus-visible': { opacity: '1' },
  '.cm-jd-cross::before, .cm-jd-cross::after': {
    content: '""', position: 'absolute', left: 'calc(50% - 6px)', top_: 'calc(.775em - 1px)', top: 'calc(.5lh - 1px)',
    width: '12px', height: '1.6px', background: 'currentColor', transform: 'rotate(45deg)',
  },
  '.cm-jd-cross::after': { transform: 'rotate(-45deg)' },
  // While an item is dragged: its own lines are not drawn, the lines it passes stand a block further.
  '&.cm-jd-moving .cm-line': { transition: `transform ${SLIDE_MS}ms ease-out` },
  '.cm-line.cm-jd-down': { transform: 'translateY(var(--jd-room, 0px))' },
  '.cm-line.cm-jd-up': { transform: 'translateY(calc(-1 * var(--jd-room, 0px)))' },
  '.cm-line.cm-jd-away': { visibility: 'hidden' },
  // The item on its way: a copy of its lines over the text, with a frame, a light shadow and the editor's own ground.
  // `--jd-x`, `--jd-y` and `--jd-w` are where the item's lines stand and how wide they are; the block reaches as far
  // out on both sides as the handle does, and its frame is drawn inside it, so the scroller never cuts it off.
  '.cm-jd-carry, .cm-jd-frame': {
    position: 'absolute', left: 'calc(-1 * var(--jd-edge, 0px))', top: '0', width: 'calc(var(--jd-w, 0px) + 2 * var(--jd-edge, 0px))',
    padding: '0 var(--jd-edge, 0px)', boxSizing: 'border-box', pointerEvents: 'none',
    transform: 'translate(var(--jd-x, 0px), var(--jd-y, 0px))', outline: '1.5px solid var(--jd-lift-line, currentColor)',
    outlineOffset: '-2px', borderRadius: '6px',
  },
  '.cm-jd-carry': {
    zIndex: '5', whiteSpace: 'break-spaces', wordBreak: 'break-word', overflowWrap: 'anywhere', cursor: 'grabbing',
    background: 'var(--jd-lift-ground, Canvas)', boxShadow: '0 3px 10px rgba(0, 0, 0, .25)',
  },
  '.cm-jd-carry.cm-jd-settle': { transition: `transform ${SLIDE_MS}ms ease-out` },
  '.cm-jd-carry .cm-jd-cross': { display: 'none' },
  // Where it landed: the frame stays a moment and fades.
  '.cm-jd-frame': { zIndex: '4', height: 'var(--jd-h, 0px)', transition: `opacity ${GLOW_MS}ms ease-out` },
  '.cm-jd-frame.cm-jd-fade': { opacity: '0' },
});

/**
 * listGrips({ labels, onDeleted, levelWidth, checkedPart }) → a CodeMirror extension.
 * `labels`: { drag, deleteItem }, what the handle and the cross are called. `onDeleted(count)` runs after the cross
 * deleted an item, with the number of sub-items that went along. `levelWidth(view)`: how many px one level of a list
 * stands further in this editor (default 1.5 em of its text), for the copy of an item that is dragged in or out.
 * `checkedPart`: { on(state), folded(), onFold(folded) } shows the ticked end of a list as a part of its own while
 * `on` says so (the host's "Move checked items to the bottom", and only where it draws the boxes itself). `folded()`
 * is asked when a text opens, `onFold` told when someone folds or unfolds, so the host can keep it per note. After
 * `on` or `folded` changed for the text that is open, the host dispatches `checkedPartChanged`. Its labels:
 * { addItem, checkedItems(count), showChecked, hideChecked }.
 */
export function listGrips({ labels: given = {}, onDeleted, levelWidth, checkedPart } = {}) {
  const labels = { ...DEFAULT_LABELS, ...given };
  let plugin;

  class Grip extends WidgetType {
    eq() { return true; }
    toDOM(view) {
      const grip = view.dom.ownerDocument.createElement('span');
      grip.className = 'cm-jd-grip';
      // A screen reader cannot drag: it gets Alt+arrows and the host's own buttons.
      grip.setAttribute('aria-hidden', 'true');
      grip.title = labels.drag;
      grip.addEventListener('pointerdown', (event) => view.plugin(plugin)?.press(grip, event));
      // A finger that rests on the handle is no long press. On a phone the browser would take one for the text next to
      // the handle: it puts the caret in that line and opens the keyboard, under an item that is on its way.
      grip.addEventListener('touchstart', (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
      grip.addEventListener('mousedown', (event) => event.preventDefault());
      grip.addEventListener('contextmenu', (event) => event.preventDefault());
      return grip;
    }
    ignoreEvent() { return true; }
  }

  class Cross extends WidgetType {
    eq() { return true; }
    toDOM(view) {
      // The cross is drawn on the other side of the line, but what holds it stands at the start (crossMark) and has no box
      // there of its own: a point by the cross is a point behind the words for CodeMirror, for End and for a pointer.
      const holder = view.dom.ownerDocument.createElement('span'), cross = view.dom.ownerDocument.createElement('button');
      holder.append(cross);
      cross.type = 'button';
      cross.className = 'cm-jd-cross';
      cross.tabIndex = -1;
      cross.title = labels.deleteItem;
      cross.setAttribute('aria-label', labels.deleteItem);
      // The caret and the keyboard stay where they are.
      cross.addEventListener('mousedown', (event) => event.preventDefault());
      cross.addEventListener('click', (event) => {
        event.preventDefault();
        view.plugin(plugin)?.remove(view.state.doc.lineAt(view.posAtDOM(cross)).number - 1);
      });
      return holder;
    }
    ignoreEvent() { return true; }
  }

  // The cross stands at the start of its line, in front of the handle. Behind the words a long press on a phone selected
  // it, or the room CodeMirror keeps for a caret next to it; the editor put that selection back to the caret while the
  // finger was still down, and the menu with Paste went away (joplin-plugin-jotdrop #82). So nothing stands behind the words.
  const gripMark = Decoration.widget({ widget: new Grip(), side: -1 }), crossMark = Decoration.widget({ widget: new Cross(), side: -2 });

  function build(view) {
    const { state } = view, found = rows(state), drag = state.field(dragField), part = state.field(partField), out = [];
    const caret = view.hasFocus && !drag && !state.readOnly ? state.doc.lineAt(state.selection.main.head).number - 1 : -1;
    for (let pos = view.viewport.from; pos <= view.viewport.to;) {
      const line = state.doc.lineAt(pos), index = line.number - 1, kind = found[index];
      // The lines of a folded part are not drawn: nothing to put a handle on.
      const folded = part.folded && part.ranges.find((range) => line.from >= range.from && line.from <= range.to);
      if (folded) { pos = folded.to + 1; continue; }
      const name = (kind === 'task' ? 'cm-jd-shift cm-jd-task' : kind ? 'cm-jd-shift' : '') + (drag ? dragClass(drag, index) : '');
      if (name) out.push(Decoration.line({ class: name.trim() }).range(line.from));
      if (kind === 'task' && !state.readOnly) {
        out.push(gripMark.range(line.from));
        if (index === caret) out.push(crossMark.range(line.from));
      }
      pos = line.to + 1;
    }
    return Decoration.set(out, true);
  }

  plugin = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.decorations = build(view);
      // A pointer on a handle; once it moved far enough it holds the item it carries too.
      this.held = null;
      this.own = false;
      this.wait = 0;
      this.timers = new Set();
      this.glowing = null;
      // The copy of an item that was let go, on its way to its place.
      this.settling = null;
      this.onMove = (event) => this.move(event);
      this.onUp = (event) => this.up(event);
      this.onKey = (event) => this.key(event);
      this.onScroll = () => this.ask();
    }

    update(update) {
      const drag = update.state.field(dragField);
      if (update.docChanged && !this.own) {
        // The text changed under a pointer on a handle (someone typed): the item goes back, and nothing is taken from
        // or dropped on another text than the one the pointer came down on.
        if (this.held) this.stop();
        this.glowing?.remove();
      }
      const part = update.state.field(partField), parted = update.startState.field(partField) !== part;
      if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged || parted || update.startState.field(dragField) !== drag) this.decorations = build(update.view);
      // Someone folded or unfolded here (the header, or Undo in a folded part): the host keeps it for this note.
      if (update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setFold)))) checkedPart?.onFold?.(part.folded);
    }

    destroy() {
      this.stop();
      for (const timer of this.timers) clearTimeout(timer);
      this.glowing?.remove();
      this.settling?.remove();
    }

    /** The place on the screen of the scroller's own top left corner, scrolled along: what its children are placed from. */
    base() {
      const scroller = this.view.scrollDOM, box = scroller.getBoundingClientRect();
      return { left: box.left + scroller.clientLeft - scroller.scrollLeft, top: box.top + scroller.clientTop - scroller.scrollTop };
    }

    later(run, ms) {
      const timer = setTimeout(() => { this.timers.delete(timer); run(); }, ms);
      this.timers.add(timer);
    }

    /**
     * `put()` now and again in every frame, while `element` is in the page and `put` does not say false. After a drop
     * the lines may still move a moment: a host that measures them anew draws a long task on another number of rows
     * (joplin-plugin-jotdrop #85), and what stands on a line has to go along.
     */
    keep(element, put) {
      const step = () => { if (element.isConnected && put() !== false) requestAnimationFrame(step); };
      step();
    }

    /** Sets the drag in the editor's state: which lines make room. Not a change to the text. */
    show(drag) {
      this.own = true;
      try { this.view.dispatch({ effects: setDrag.of(drag) }); } finally { this.own = false; }
    }

    press(grip, event) {
      const { view } = this;
      if (this.held || view.state.readOnly || (event.pointerType === 'mouse' && event.button !== 0)) return;
      // No focus, no selection and no scrolling page from a pointer on a handle.
      event.preventDefault();
      event.stopPropagation();
      this.held = { id: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, line: view.state.doc.lineAt(view.posAtDOM(grip)).number - 1 };
      try { grip.setPointerCapture(event.pointerId); } catch { /* The listeners on the document get the pointer anyway. */ }
      // On the document, not on the handle: CodeMirror may draw the handle's line anew while the item is on its way.
      const page = view.dom.ownerDocument;
      page.addEventListener('pointermove', this.onMove, true);
      page.addEventListener('pointerup', this.onUp, true);
      page.addEventListener('pointercancel', this.onUp, true);
      page.addEventListener('keydown', this.onKey, true);
    }

    move(event) {
      const held = this.held;
      if (!held || event.pointerId !== held.id) return;
      // A mouse button that was let go outside the window: its release never came here.
      if (held.type === 'mouse' && event.buttons === 0) { this.release(false); return; }
      held.x = event.clientX;
      held.y = event.clientY;
      if (!held.carry) {
        if (Math.hypot(held.x - held.startX, held.y - held.startY) < (SLOP[held.type] ?? SLOP_TOUCH)) return;
        if (!this.lift()) { this.release(false); return; }
      }
      event.preventDefault();
      this.ask();
    }

    up(event) {
      const held = this.held;
      if (!held || event.pointerId !== held.id) return;
      const drop = event.type === 'pointerup';
      if (drop) { held.x = event.clientX; held.y = event.clientY; }
      this.release(drop);
    }

    key(event) {
      if (event.key !== 'Escape' || !this.held?.carry) return;
      // Escape puts the item back; it does not close what the editor stands in.
      event.preventDefault();
      event.stopImmediatePropagation();
      this.release(false);
    }

    /** The pointer moved far enough: the item comes along as a copy of its lines. False when there is nothing to take. */
    lift() {
      const { view, held } = this, { state } = view, text = state.doc.toString();
      const span = itemSpan(text, held.line), first = lineElement(view, held.line), part = state.field(partField), home = tailAt(part, held.line);
      let slots = dropSlots(text, held.line), keep = null;
      if (part.tails.length) {
        // Nothing is dragged past a header: a ticked item stays among the ticked items of its list, on the main level
        // when it comes first there, and any other item stays on its own side of every ticked end. `keep` are the
        // lines the block stays between: it stops at the edge of its own part.
        if (home) {
          slots = slots.filter((slot) => slot.before >= home.from && slot.before <= home.to + 1).map((slot) => (slot.before === home.from ? { ...slot, minLevel: 0, maxLevel: 0 } : slot));
          keep = { first: home.from, last: home.to };
        } else {
          const above = part.tails.filter((tail) => tail.to < held.line).pop(), below = part.tails.find((tail) => tail.from > held.line);
          slots = slots.filter((slot) => (!above || slot.before > above.to + 1) && (!below || slot.before <= below.from));
          keep = { after: above?.to, before: below?.from };
        }
      }
      if (!span || span.line !== held.line || !first || !slots.length) return false;
      const page = view.dom.ownerDocument, scroller = view.scrollDOM;
      const carry = page.createElement('div');
      carry.className = 'cm-jd-carry';
      carry.setAttribute('aria-hidden', 'true');
      for (let index = span.line; index <= span.end; index++) {
        const element = lineElement(view, index);
        if (element) carry.append(element.cloneNode(true));
      }
      const look = page.defaultView.getComputedStyle(view.contentDOM);
      for (const name of LOOK) carry.style.setProperty(name, look.getPropertyValue(name));
      const box = first.getBoundingClientRect(), base = this.base();
      const top = wordsBlock(view, span.line).top, bottom = wordsBlock(view, span.end).bottom;
      carry.style.setProperty('--jd-w', `${box.width}px`);
      scroller.style.setProperty('--jd-room', `${bottom - top}px`);
      scroller.append(carry);
      Object.assign(held, {
        carry, span, slots, text, home, keep, target: null, lines: state.doc.lines, level: listLevels(text)[span.line],
        // Where the pointer has the block, and where the block's lines start from the side.
        grabY: held.startY - box.top, left: box.left - base.left, height: carry.offsetHeight,
        step: (levelWidth?.(view) ?? parseFloat(look.fontSize) * 1.5) * (look.direction === 'rtl' ? -1 : 1),
        towards: look.direction === 'rtl' ? -1 : 1,
        motion: !page.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
      scroller.addEventListener('scroll', this.onScroll);
      carried.add(view);
      return true;
    }

    ask() {
      if (!this.wait) this.wait = requestAnimationFrame(() => { this.wait = 0; this.frame(); });
    }

    /** Where the item would land with the pointer where it is now. */
    aim() {
      const { view, held } = this, { doc } = view.state;
      // A ticked item measures from the words of a line. Any other item measures the top of a line with the bar that
      // stands above it, so the place at the end of the open tasks is right under the last of them.
      const top = (index) => (held.home ? wordsBlock(view, index) : view.lineBlockAt(doc.line(index + 1).from)).top;
      const steps = Math.round((held.x - held.startX) / LEVEL_STEP) * held.towards;
      held.target = dropTarget(held.slots, held.span.line, held.span.end, held.level, held.lines, held.y - view.documentTop, steps, top, (index) => wordsBlock(view, index).bottom);
      return held.target;
    }

    /** One frame of a drag: scroll along at the edge, choose the place, let the lines make room, put the copy at the pointer. */
    frame() {
      const { view, held } = this;
      if (!held?.carry) return;
      const scroller = view.scrollDOM, box = scroller.getBoundingClientRect();
      const past = held.y < box.top + SCROLL_EDGE ? held.y - box.top - SCROLL_EDGE : held.y > box.bottom - SCROLL_EDGE ? held.y - box.bottom + SCROLL_EDGE : 0;
      if (past) {
        const was = scroller.scrollTop;
        scroller.scrollTop += Math.sign(past) * Math.min(16, 1 + Math.ceil(Math.abs(past) / 4));
        if (scroller.scrollTop !== was) this.ask();
      }
      const target = this.aim(), before = target ? target.before : null, drag = view.state.field(dragField);
      if (!drag || drag.before !== before) this.show({ line: held.span.line, end: held.span.end, before, slide: held.motion });
      this.place(target ? target.level - held.level : 0);
    }

    /** The copy at the pointer, `levels` further in or out; it stays inside the editor's content. */
    place(levels) {
      const { view, held } = this, base = this.base(), content = view.contentDOM.getBoundingClientRect(), { keep } = held;
      let top = content.top, bottom = content.bottom;
      if (keep) {
        // Between the lines of its own part: not over a bar, and not over the ticked items of another part.
        const edge = (index, side, words) => view.documentTop + (words ? wordsBlock(view, index) : view.lineBlockAt(view.state.doc.line(index + 1).from))[side];
        if (keep.first !== undefined) top = Math.max(top, edge(keep.first, 'top', true));
        else if (keep.after !== undefined) top = Math.max(top, edge(keep.after, 'bottom', true));
        if (keep.last !== undefined) bottom = Math.min(bottom, edge(keep.last, 'bottom', true));
        else if (keep.before !== undefined) bottom = Math.min(bottom, edge(keep.before, 'top', false));
      }
      const y = Math.max(top - base.top, Math.min(bottom - base.top - held.height, held.y - base.top - held.grabY));
      held.carry.style.setProperty('--jd-x', `${held.left + levels * held.step}px`);
      held.carry.style.setProperty('--jd-y', `${y}px`);
    }

    /** Takes the listeners and the pointer away; what was carried is returned. */
    letGo() {
      const { view, held } = this;
      this.held = null;
      carried.delete(view);
      if (this.wait) cancelAnimationFrame(this.wait);
      this.wait = 0;
      const page = view.dom.ownerDocument;
      page.removeEventListener('pointermove', this.onMove, true);
      page.removeEventListener('pointerup', this.onUp, true);
      page.removeEventListener('pointercancel', this.onUp, true);
      page.removeEventListener('keydown', this.onKey, true);
      view.scrollDOM.removeEventListener('scroll', this.onScroll);
      return held;
    }

    /** The drag ends without a word to the editor's state: the text changed under it, or the editor goes away. */
    stop() {
      this.letGo()?.carry?.remove();
    }

    /**
     * The pointer let go (`drop`), or the drag was broken off. A drop is one replacement, at once: a note that is
     * saved or closed in the next moment has it. The copy then slides to where the item stands in the new text; the
     * item's own lines stay undrawn until it is there. Where it stands is measured again in every frame: a host may
     * draw the lines anew a moment after the drop, and the copy goes there, not to where the line stood at first.
     */
    release(drop) {
      const { view } = this;
      const target = drop && this.held?.carry ? this.aim() : null;
      const held = this.letGo();
      if (!held?.carry) return;
      const { main } = view.state.selection;
      const edit = target && dropItemEdit(held.text, held.span.line, target.before, target.level, main.from, main.to);
      const size = held.span.end - held.span.line;
      const rest = edit ? { line: edit.line, end: edit.line + size, before: null, slide: false } : { line: held.span.line, end: held.span.end, before: null, slide: held.motion };
      if (edit) {
        this.own = true;
        try { act(view, edit, 'move.item', { effects: setDrag.of(rest) }); } finally { this.own = false; }
      } else this.show(rest);
      const done = () => {
        held.carry.remove();
        if (this.settling === held.carry) this.settling = null;
        // Another change came first (someone typed, another drag): the item's line may be another one now.
        if (view.state.field(dragField) !== rest) return;
        this.show(null);
        if (edit) this.glow(rest);
      };
      if (!held.motion) { done(); return; }
      held.carry.classList.add('cm-jd-settle');
      this.settling = held.carry;
      const shift = edit ? (target.level - held.level) * held.step : 0, start = performance.now();
      let x = null, y = null, still = start;
      // The copy goes when it stood still for a slide, or after SETTLE_MS; at once when its line is not drawn.
      this.keep(held.carry, () => {
        const now = performance.now(), line = view.state.field(dragField) === rest && lineElement(view, rest.line);
        if (line) {
          const box = line.getBoundingClientRect(), base = this.base(), left = box.left - base.left + shift, top = box.top - base.top;
          // Less than half a pixel is no move: a host that keeps shifting a little does not hold the copy.
          if (x === null || Math.abs(left - x) > 0.5 || Math.abs(top - y) > 0.5) {
            x = left;
            y = top;
            still = now;
            held.carry.style.setProperty('--jd-x', `${x}px`);
            held.carry.style.setProperty('--jd-y', `${y}px`);
          }
          if (now - still < SLIDE_MS + 20 && now - start < SETTLE_MS) return true;
        }
        done();
        return false;
      });
    }

    /** A frame around the item that landed, which fades: where it went shows, also between lines that look alike. */
    glow(rest) {
      const { view } = this;
      if (!lineElement(view, rest.line)) return;
      const frame = view.dom.ownerDocument.createElement('div');
      frame.className = 'cm-jd-frame';
      frame.setAttribute('aria-hidden', 'true');
      this.glowing?.remove();
      this.glowing = frame;
      view.scrollDOM.append(frame);
      // It stands around the item's lines as long as it shows, also when they move a moment after the drop. Any other
      // change to the text takes it away (update).
      let was = '';
      this.keep(frame, () => {
        const first = lineElement(view, rest.line);
        if (!first) return;
        let last = first;
        for (let index = rest.line + 1; index <= rest.end; index++) last = lineElement(view, index) ?? last;
        const base = this.base(), box = first.getBoundingClientRect();
        const values = [box.left - base.left, box.top - base.top, box.width, last.getBoundingClientRect().bottom - box.top], now = values.join();
        if (now === was) return;
        was = now;
        ['--jd-x', '--jd-y', '--jd-w', '--jd-h'].forEach((name, index) => frame.style.setProperty(name, `${values[index]}px`));
      });
      // Drawn once as it is, so the fade has something to start from.
      frame.getBoundingClientRect();
      frame.classList.add('cm-jd-fade');
      this.later(() => { frame.remove(); if (this.glowing === frame) this.glowing = null; }, GLOW_MS + 50);
    }

    /** The cross: the item goes with everything under it (deleteItemEdit). */
    remove(line) {
      const { view } = this, { main } = view.state.selection;
      if (view.state.readOnly) return;
      const edit = deleteItemEdit(view.state.doc.toString(), line, main.from, main.to);
      if (!edit) return;
      act(view, edit, 'delete.item', { scrollIntoView: true });
      onDeleted?.(edit.count);
    }
  }, { decorations: (value) => value.decorations });

  return [
    dragField,
    partConfig.of({ on: checkedPart?.on ?? (() => false), folded: checkedPart?.folded ?? (() => false), labels }),
    partField,
    keepFolded,
    showUndone,
    plugin,
    EditorView.editorAttributes.from(dragField, (drag) => (drag?.slide ? { class: 'cm-jd-moving' } : null)),
    Prec.high(keymap.of([
      { key: 'Alt-ArrowUp', run: (view) => moveListItem(view, 'up') },
      { key: 'Alt-ArrowDown', run: (view) => moveListItem(view, 'down') },
    ])),
    // Among ticked items Enter and Backspace keep them ticked (design checklists-77-v2, 6.1): before the host's own keys.
    Prec.highest(keymap.of([
      { key: 'Enter', run: checkedEnter },
      { key: 'Backspace', run: checkedBackspace },
    ])),
    EditorView.domEventHandlers({
      // Several lines pasted in a list item: every line an item of its own (pasteLinesEdit), ticked among ticked items.
      // Any other paste is the editor's.
      paste(event, view) {
        const pasted = event.clipboardData?.getData('text/plain');
        if (!pasted || view.state.readOnly) return false;
        const { main } = view.state.selection;
        const edit = pasteLinesEdit(view.state.doc.toString(), main.from, main.to, pasted);
        if (!edit) return false;
        event.preventDefault();
        const insert = tailAt(view.state.field(partField), view.state.doc.lineAt(main.from).number - 1) ? tickPasted(edit.insert) : edit.insert;
        view.dispatch({ changes: { from: edit.from, to: edit.to, insert }, selection: { anchor: edit.selFrom }, userEvent: 'input.paste', scrollIntoView: true });
        return true;
      },
      // A click in the room under ticked items that end the note: a new line under the list to type on, as on
      // Android (`withLineUnder`). Without it there is no place under such a list to put the caret.
      mousedown(event, view) {
        const { doc } = view.state, last = view.contentDOM.lastElementChild;
        if (event.button !== 0 || !view.state.field(partField).tails.some((tail) => tail.to === doc.lines - 1)) return false;
        if (!last || event.clientY <= last.getBoundingClientRect().bottom) return false;
        event.preventDefault();
        const cr = doc.lines > 1 && doc.line(doc.lines - 1).text.endsWith('\r') && !doc.line(doc.lines).text.endsWith('\r') ? '\r' : '';
        view.dispatch({ changes: { from: doc.length, insert: `${cr}\n` }, selection: { anchor: doc.length + cr.length + 1 }, annotations: isolateHistory.of('full'), userEvent: 'input', scrollIntoView: true });
        view.focus();
        return true;
      },
    }),
    theme,
  ];
}
