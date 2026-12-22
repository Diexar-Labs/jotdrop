// The formatted note editor of the web app (design opmaak-editor, part 6). Bundled by `npm run build:cloud-editor`
// into cloud/web/editor.mjs; the formatting core and the table grid stay separate files that the server serves.
//
// The Markdown text is and stays the source: the CodeMirror document is the note's text, byte for byte. Formatting
// only hides signs on the screen (decorations from the shared core, format.mjs), a button is one small replacement,
// and a table is a grid widget whose changes go back as tableEdit replacements. The module knows nothing of app.js:
// everything goes through createBodyEditor's functions, so the Obsidian edit window can use it later.
//
// The Content Security Policy allows no inline <style>. CodeMirror is mounted in a shadow root, where it uses an
// adopted (constructed) style sheet instead of a <style> element, and our own style comes in with a <link>.
import { EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, Direction, EditorView, WidgetType, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, isolateHistory, redo, redoDepth, toggleTabFocusMode, undo, undoDepth } from '@codemirror/commands';
import { activeFormats, applyFormat, backspaceEdit, blocks, checkedTail, checklistEdit, emptyPair, indentEdit, inlineSpans, itemBackspaceEdit, linePrefix, listEnterEdit, listLevels, parseTable, tableEdit, tickEdit } from '/shared/format.mjs';
import { createTableGrid } from '/shared/table-grid.mjs';
import { carrying, checkedPartChanged, itemMoveEdit, listGrips } from './list-grips.mjs';

// Above this many characters the note shows raw, for speed.
export const RAW_ABOVE = 50000;
const INLINE_COMMANDS = new Set(['bold', 'italic', 'strike', 'highlight', 'code']);
const LIST_COMMANDS = new Set(['indent', 'outdent', 'checklist']);
const TABLE_COMMANDS = new Set(['addRow', 'addColumn', 'deleteRow', 'deleteColumn', 'alignLeft', 'alignCenter', 'alignRight', 'deleteTable']);
const MARK_CLASS = { bold: 'cm-jd-bold', italic: 'cm-jd-italic', strike: 'cm-jd-strike', highlight: 'cm-jd-mark', code: 'cm-jd-code', link: 'cm-jd-link', wikilink: 'cm-jd-link', url: 'cm-jd-link' };
// What someone does to a selection or at the caret that can cut through a hidden sign (`wholeSigns`).
const REPLACES = ['input.type', 'input.paste', 'delete.selection', 'delete.forward', 'delete.cut'];
const setFormatted = StateEffect.define();

const DEFAULT_LABELS = {
  note: 'Note',
  placeholder: 'Take a note…',
  done: 'Done',
  table: 'Table',
  keys: 'In a list, Tab and Shift+Tab change the level of an item, and Alt+Up and Alt+Down move it. To leave the note with Tab, press Ctrl+M first.',
  drag: 'Drag to move',
  deleteItem: 'Delete item',
};

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM(view) {
    const dot = view.dom.ownerDocument.createElement('span');
    dot.className = 'cm-jd-bullet';
    dot.textContent = '•';
    return dot;
  }
}

class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM(view) {
    const line = view.dom.ownerDocument.createElement('span');
    line.className = 'cm-jd-hr';
    line.setAttribute('aria-hidden', 'true');
    return line;
  }
}

/**
 * The box of a task: ☐ or ☑ (a shape, not only a color). A click ticks it in the source through the shared core, so
 * with "Move checked items to the bottom" the task moves too; the caret stays in its own text and does not jump.
 */
class BoxWidget extends WidgetType {
  constructor(checked, host) { super(); this.checked = checked; this.host = host; }
  eq(other) { return other.checked === this.checked; }
  toDOM(view) {
    const box = view.dom.ownerDocument.createElement('span');
    box.className = `cm-jd-box${this.checked ? ' cm-jd-box-checked' : ''}`;
    box.textContent = this.checked ? '☑' : '☐';
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(this.checked));
    box.setAttribute('aria-label', this.host.labels.done);
    box.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(box)).number - 1, { main } = view.state.selection;
      const edit = tickEdit(view.state.doc.toString(), line, this.host.moveChecked(), main.from, main.to);
      if (!edit) return;
      view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: EditorSelection.single(edit.selFrom, edit.selTo), userEvent: 'input.check' });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

// Levels show up to 8 deep in the editor (design kaarten-en-lijsten, part 7); deeper lines stay on level 8.
const MAX_LEVEL = 8;

/**
 * The list lines and the lines of more text under an item, per line number from 0: { level, kind } for a list line,
 * { level, kind, more: true } for more text (the level and kind of its item); null for every other line.
 */
function listLines(text) {
  const levels = listLevels(text), lines = text.split('\n'), out = [];
  lines.forEach((line, index) => {
    if (levels[index] >= 0) { out.push({ level: levels[index], kind: linePrefix(line).kind }); return; }
    // More text under an item: indented, not blank, right after a list line or more text, and not a new list.
    const above = out[index - 1];
    out.push(above && line.trim() && /^[ \t]/.test(line) && !linePrefix(line).kind ? { ...above, more: true } : null);
  });
  return out;
}

/** A table as a grid. Equal source means equal widget, so selection changes never redraw it. */
class TableWidget extends WidgetType {
  constructor(source, edges, host) { super(); this.source = source; this.edges = edges; this.host = host; }
  eq(other) { return other.source === this.source && other.edges.top === this.edges.top && other.edges.bottom === this.edges.bottom; }
  get table() { return parseTable(this.source.split('\n')); }
  toDOM(view) { return this.host.makeGrid(view, this); }
  updateDOM(dom) {
    if (!dom.jdGrid) return false;
    dom.jdGrid.update(this.table, this.edges);
    return true;
  }
  destroy(dom) { this.host.forget(dom); }
  ignoreEvent() { return true; }
  get estimatedHeight() { return (this.source.split('\n').length - 1) * 34 + 8; }
}

/**
 * The decorations: signs always hidden (Eric, 16 nov: a heading or bold text must never show its codes, not even at
 * the caret or in a selection; the Markdown switch is for seeing them), lines styled, tables as grids. `atomic` lists
 * the hidden ranges, so the caret and Backspace treat a hidden sign as one step instead of landing inside it.
 * `starts` gives, for a line (by where it starts) with a sign or a hidden indent in front of its words, `front`: the
 * first place in it for the caret, and `words`: where its words start. Only a number stands between the two: it is text
 * to see and to change.
 */
function decorate(state, formatted, host) {
  const none = { decorations: Decoration.none, atomic: Decoration.none, signs: [], starts: new Map() };
  const source = state.doc.toString();
  if (!formatted || source.length > RAW_ABOVE) return none;
  const out = [], hidden = [], starts = new Map();
  // A button pressed before typing leaves an empty pair at the caret: hidden, and read as spaces, so `****` is no rule
  // and `~~~~` no code fence while the caret waits in it.
  const { main } = state.selection, pair = emptyPair(source, main.from, main.to);
  const text = pair ? source.slice(0, pair.from) + ' '.repeat(pair.to - pair.from) + source.slice(pair.to) : source;
  const lineText = (line) => text.slice(line.from, line.to);
  // `signs`: only what is hidden outright (no widget), for Backspace (format.mjs, backspaceEdit).
  const signs = [];
  const hide = (from, to) => { if (to > from) { const range = Decoration.replace({}).range(from, to); out.push(range); hidden.push(range); signs.push([from, to]); } };
  const replaceWith = (widget, from, to) => { const range = Decoration.replace({ widget }).range(from, to); out.push(range); hidden.push(range); };
  if (pair) {
    hide(pair.from, main.from);
    hide(main.from, pair.to);
  }
  const lists = listLines(text);
  for (const run of blocks(text)) {
    if (run.kind === 'table') {
      const source = text.slice(run.from, run.to);
      const edges = { top: run.from === 0, bottom: run.to === text.length };
      out.push(Decoration.replace({ widget: new TableWidget(source, edges, host), block: true }).range(run.from, run.to));
      continue;
    }
    for (let number = run.fromLine; number <= run.toLine; number++) {
      const line = state.doc.line(number + 1);
      if (run.kind === 'code') {
        const fence = number === run.fromLine || (number === run.toLine && /^ {0,3}(`{3,}|~{3,})/.test(lineText(line)));
        out.push(Decoration.line({ class: fence ? 'cm-jd-codeblock cm-jd-fence' : 'cm-jd-codeblock' }).range(line.from));
        continue;
      }
      const prefix = linePrefix(lineText(line));
      const at = (offset) => line.from + offset;
      // A list line springs in per level and wraps under its own words; the tab or spaces themselves are hidden.
      const list = lists[number];
      if (list) {
        const level = Math.min(list.level, MAX_LEVEL);
        out.push(Decoration.line({ class: `${list.more ? 'cm-jd-more' : 'cm-jd-li'} cm-jd-li-${list.kind} cm-jd-l${level}` }).range(line.from));
        hide(line.from, at(prefix.indent));
      }
      const front = prefix.kind === 'ordered' || !prefix.kind ? (list ? at(prefix.indent) : line.from) : at(prefix.markTo);
      if (prefix.kind !== 'rule' && (front > line.from || prefix.kind === 'ordered')) starts.set(line.from, { front, words: Math.max(front, at(prefix.markTo)) });
      switch (prefix.kind) {
        case 'heading':
          out.push(Decoration.line({ class: `cm-jd-h cm-jd-h${prefix.level}` }).range(line.from));
          hide(at(prefix.markFrom), at(prefix.markTo));
          break;
        case 'quote':
          out.push(Decoration.line({ class: 'cm-jd-quote' }).range(line.from));
          hide(at(prefix.markFrom), at(prefix.markTo));
          break;
        case 'rule':
          out.push(Decoration.line({ class: 'cm-jd-rule' }).range(line.from));
          replaceWith(new RuleWidget(), at(prefix.markFrom), line.to);
          continue;
        case 'bullet':
          replaceWith(new BulletWidget(), at(prefix.markFrom), at(prefix.markFrom + 1));
          break;
        case 'task': {
          const close = lineText(line).indexOf(']', prefix.markFrom) + 1;
          if (prefix.checked) out.push(Decoration.line({ class: 'cm-jd-done' }).range(line.from));
          replaceWith(new BoxWidget(prefix.checked, host), at(prefix.markFrom), at(close));
          break;
        }
        case 'ordered':
          out.push(Decoration.mark({ class: 'cm-jd-number' }).range(at(prefix.markFrom), at(prefix.markTo)));
          break;
        default:
      }
      // Inline signs after the line's own sign, so a bullet star is never read as italic.
      const offset = line.from + prefix.markTo;
      for (const span of inlineSpans(lineText(line).slice(prefix.markTo))) {
        const from = offset + span.from, to = offset + span.to, openTo = offset + span.openTo, closeFrom = offset + span.closeFrom;
        hide(from, openTo);
        hide(closeFrom, to);
        const name = MARK_CLASS[span.kind];
        if (name && closeFrom > openTo) out.push(Decoration.mark({ class: name }).range(openTo, closeFrom));
      }
    }
  }
  return { decorations: Decoration.set(out, true), atomic: Decoration.set(hidden, true), signs, starts };
}

/**
 * createBodyEditor({ parent, value, formatted, labels, onChange, onState, onItemDeleted, isTableTool, moveChecked,
 *                     checkedFolded, onCheckedFold, stylesheet })
 *   → { element, getValue, setValue, focus, hasFocus(), revealCaret(), getSelection, setSelection,
 *       replace(edit, focus), insertText(text), apply(command), activeFormats(), context(), setFormatted(bool),
 *       undo(), redo(), canUndo(), canRedo(), itemMove(direction), usesEscape(), refreshChecked(), flush(), destroy() }
 * onChange(text) runs on every change the user makes (not for setValue); onState({ context, active, canUndo, canRedo })
 * whenever the selection, the text or the focus changes, so the host can show which buttons are on and which bar to
 * show. onItemDeleted(count) runs after the cross on a task deleted it, with the number of sub-items that went along.
 * While moveChecked() is true and the text shows formatted, the ticked end of a list is a part of its own under a header
 * that folds (design checklists-77-v2, part 25): checkedFolded() says whether the note that opens has it folded,
 * onCheckedFold(folded) runs when someone folds or unfolds it, and refreshChecked() reads both again after the host's
 * setting changed. itemMove('up' | 'down') gives the replacement that moves the item with the caret, or null when it
 * stays (a header in the way counts). usesEscape() is true while Escape has work inside the editor (an item that is
 * dragged goes back, an open table cell closes without its change): a host that closes on Escape leaves the key alone
 * then. `stylesheet` is the address of the editor's style sheet, or the sheet itself for
 * a host that has no address for it.
 */
export function createBodyEditor({ parent, value = '', formatted = true, labels: given = {}, onChange, onState, onItemDeleted, isTableTool, moveChecked = () => false, checkedFolded = () => false, onCheckedFold, stylesheet = '/editor.css' }) {
  const doc = parent.ownerDocument;
  const labels = { ...DEFAULT_LABELS, ...given };
  let view, context = 'text', activeGrid = null;
  const grids = new Set();

  const element = doc.createElement('div');
  element.className = 'jd-editor-host';
  parent.append(element);
  const root = element.attachShadow({ mode: 'open' });
  const mount = doc.createElement('div');
  mount.className = 'jd-editor';
  if (typeof stylesheet === 'string') {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = stylesheet;
    root.append(link);
  } else {
    // A host without an address for the sheet (Obsidian) hands over the sheet itself.
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, stylesheet];
  }
  root.append(mount);

  // A table cell that is being written in holds text the editor does not have yet: that can be undone too.
  const canUndo = () => undoDepth(view.state) > 0 || Boolean(context === 'table' && activeGrid?.activeCell());
  const canRedo = () => redoDepth(view.state) > 0;
  const notify = () => onState?.({ context, active: currentFormats(), canUndo: canUndo(), canRedo: canRedo() });

  /** Where the table with this grid starts, as a line number from 0. */
  const tableLine = (dom) => view.state.doc.lineAt(view.posAtDOM(dom)).number - 1;
  const gridAtLine = (line) => [...grids].find((dom) => dom.isConnected && tableLine(dom) === line)?.jdGrid;

  const host = {
    labels,
    moveChecked,
    makeGrid(editorView, widget) {
      let grid;
      grid = createTableGrid(doc, {
        table: widget.table,
        edges: widget.edges,
        labels: given.grid,
        onEdit: (op) => {
          const edit = tableEdit(editorView.state.doc.toString(), tableLine(grid.element), op);
          if (edit) editorView.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, userEvent: 'input.table' });
        },
        onFocusCell: () => { context = 'table'; activeGrid = grid; notify(); },
        // The table bar stays while the focus goes to the next cell or to the host's own table tools.
        onBlurCell: () => setTimeout(() => {
          if (activeGrid !== grid || grid.activeCell()) return;
          if (isTableTool?.(doc.activeElement) || (root.activeElement && grid.element.contains(root.activeElement))) return;
          context = 'text';
          activeGrid = null;
          notify();
        }),
        onLeave: (where) => leaveTable(grid, where),
        onTypeOutside: (where) => typeOutside(grid, where),
      });
      grid.element.jdGrid = grid;
      grids.add(grid.element);
      return grid.element;
    },
    forget(dom) { grids.delete(dom); if (activeGrid?.element === dom) activeGrid = null; },
  };

  /** The table run (format.mjs `blocks`) that starts on this line. */
  const runAt = (line) => blocks(view.state.doc.toString()).find((item) => item.kind === 'table' && item.fromLine === line);

  /** The caret in the text right before or after a table; at the edge of the text, a new line is made there. */
  function leaveTable(grid, where) {
    const run = runAt(tableLine(grid.element));
    if (!run) return;
    if (where === 'before' && run.from === 0) return typeOutside(grid, 'before');
    if (where === 'after' && run.to === view.state.doc.length) return typeOutside(grid, 'after');
    context = 'text';
    activeGrid = null;
    view.focus();
    view.dispatch({ selection: { anchor: where === 'before' ? run.from - 1 : run.to + 1 }, scrollIntoView: true });
  }

  /** Typing above a table at the very start or below one at the very end: a new line with a blank line between. */
  function typeOutside(grid, where) {
    const run = runAt(tableLine(grid.element));
    if (!run) return;
    const cr = view.state.doc.lineAt(run.from).text.endsWith('\r') ? '\r' : '';
    const pos = where === 'before' ? 0 : run.to;
    const insert = `${cr}\n${cr}\n`;
    context = 'text';
    activeGrid = null;
    view.focus();
    view.dispatch({ changes: { from: pos, insert }, selection: { anchor: where === 'before' ? 0 : pos + insert.length }, userEvent: 'input', scrollIntoView: true });
  }

  const formatField = StateField.define({
    create: (state) => ({ formatted, ...decorate(state, formatted, host) }),
    update(field, tr) {
      let next = field.formatted;
      for (const effect of tr.effects) if (effect.is(setFormatted)) next = effect.value;
      if (!tr.docChanged && !tr.selection && next === field.formatted) return field;
      return { formatted: next, ...decorate(tr.state, next, host) };
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value) => value.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    ],
  });

  /** `front` and `words` of the line with `pos` (decorate, `starts`), or undefined. */
  const startOf = (state, pos) => state.field(formatField).starts.get(state.doc.lineAt(pos).from);

  /**
   * The caret never stands in front of the hidden sign of a line, or in it: what is typed there breaks the sign
   * (`X- [ ] milk`, a task without a box). It goes to the first place behind it, however it got there. So does the
   * loose end of a selection within one line; one over more lines, or of the whole note, stays as it was made.
   */
  const besideSign = EditorState.transactionFilter.of((tr) => {
    if (!tr.selection && !tr.docChanged && !tr.effects.some((effect) => effect.is(setFormatted))) return tr;
    const { main } = tr.newSelection, front = startOf(tr.state, main.head)?.front;
    if (!(main.head < front)) return tr;
    if (!main.empty && (main.anchor < front || main.anchor > tr.newDoc.lineAt(front).to)) return tr;
    const selection = main.empty ? EditorSelection.cursor(front, 1, undefined, main.goalColumn) : EditorSelection.range(main.anchor, front, main.goalColumn);
    return [tr, { selection: EditorSelection.create([selection]), sequential: true }];
  });

  /** Whether pasted text starts with a sign and words behind it; a sign by itself is what someone types. */
  const hasSign = (text) => { const line = text.split('\n', 1)[0], prefix = linePrefix(line); return Boolean(prefix.kind) && prefix.markTo < line.length; };

  // The last selection came from the mouse or a finger: three clicks on a note of one line are not "select all".
  const pointed = StateField.define({ create: () => false, update: (was, tr) => (tr.selection ? tr.isUserEvent('select.pointer') : was) });

  /**
   * What to replace instead of `from` to `to`, so no half sign stays behind and no sign ends up in the middle of a line
   * (`above- [ ] milk`); null when it is good as it is. Whole lines, from the start of their words to the start of
   * another line, go with their signs, and what is typed over them (`insert`) stands behind the first sign on a line of
   * its own. From inside a line to the start of the next one, the words of that one join it, as with Backspace; not
   * those of the first checked item, which has no line above it in its part. In front of the words the sign stays.
   * Pasted lines bring their own signs and line breaks.
   */
  function besideSigns(state, from, to, insert) {
    const { doc } = state, { starts } = state.field(formatField), first = doc.lineAt(from), last = doc.lineAt(to);
    const a = starts.get(first.from), b = starts.get(last.from);
    if (from === to || (!a && !b)) return null;
    // The whole note is all of it.
    if (from === 0 && to === doc.length && !(insert && doc.lines === 1 && state.field(pointed))) return null;
    const own = hasSign(insert);
    if (first.from < last.from && to <= (b?.front ?? last.from)) {
      const above = doc.lineAt(last.from - 1), end = above.to - (above.text.endsWith('\r') ? 1 : 0), words = a?.words ?? first.from;
      if (!insert && from <= words) return { from: first.from, to: last.from };
      const start = from > words ? Math.min(from, end) : own ? first.from : words;
      if (insert.endsWith('\n')) return { from: start, to: last.from };
      const checked = moveChecked() && checkedTail(doc.toString()).some((tail) => tail.from === last.number - 1);
      return { from: start, to: from <= words || checked ? end : b?.words ?? last.from };
    }
    if (!insert && from === first.from && to === last.to) return null;
    const start = Math.max(from, a?.front ?? from);
    return { from: own && start > from ? first.from : start, to: Math.max(to, start) };
  }

  // A composition that starts over a selection (`compositionstart`): the keyboard replaces it itself, or it went first and
  // the first letter comes at `composesAt`.
  let keyboardReplaces = false, composesAt = -1;

  /**
   * Typing, pasting and deleting over a selection, and Delete at the caret, replace what `besideSigns` says. The
   * selection itself stays as it was made: nothing moves under a finger that is still choosing.
   */
  const wholeSigns = EditorState.transactionFilter.of((tr) => {
    // The newer CodeMirror of Obsidian takes a selection over more lines out itself when a composition starts.
    if (keyboardReplaces && tr.docChanged) return [];
    const { doc, selection: { main } } = tr.startState, parts = [];
    // `input` by itself is what the host puts in (an emoji, a link); a tick, Tab and every list action have their own name.
    if (!tr.docChanged || !(tr.annotation(Transaction.userEvent) === 'input' || REPLACES.some((event) => tr.isUserEvent(event)))) return tr;
    tr.changes.iterChanges((from, to, _from, _to, insert) => parts.push({ from, to, insert }));
    let [{ from, to, insert }] = parts;
    if (parts.length > 1) return tr;
    // The first letter of a composition that began over a selection (`compositionstart`): on Android CodeMirror can leave
    // the caret in front of it, and the next letter would come there.
    if (tr.isUserEvent('input.type.compose') && composesAt >= 0) {
      const first = composesAt === from && from === to && tr.newSelection.main.head === from;
      composesAt = -1;
      if (first) return [tr, { selection: { anchor: from + insert.length }, sequential: true }];
    }
    // From the keyboard of a phone comes only the difference: `b` over `bread` is `read` deleted.
    const before = doc.slice(main.from, Math.max(from, main.from)), behind = doc.slice(Math.min(to, main.to), main.to);
    if (tr.isUserEvent('input.type') && !main.empty && from >= main.from && to <= main.to && before.lines === 1 && behind.lines === 1) {
      insert = before.append(insert).append(behind);
      ({ from, to } = main);
    }
    if (main.empty ? from !== main.head : from > main.from || to < main.to) return tr;
    const range = besideSigns(tr.startState, from, to, insert.toString());
    // That keyboard goes on at the place where its word began, whatever the note says: there the change begins too. So a
    // box that was selected with the words goes, and the lines below stay whole.
    if (range && tr.isUserEvent('input.type.compose')) range.from = from;
    if (!range || (range.from === from && range.to === to)) return tr;
    const at = (pos) => range.from + Math.min(Math.max(pos - from, 0), insert.length), after = tr.newSelection.main;
    // Written over all that was replaced, with what stays put back: on Android CodeMirror first takes back what the
    // keyboard did, and it only does that for a change that reaches as far. It counts in the new text, so when that is
    // too short the change runs on to the end. Otherwise the keyboard goes on with another text than the note.
    const length = doc.length - (range.to - range.from) + insert.length;
    const start = Math.min(range.from, from), end = length < to ? doc.length : Math.max(range.to, to);
    return { changes: { from: start, to: end, insert: doc.slice(start, range.from).append(insert).append(doc.slice(range.to, end)) }, selection: EditorSelection.single(at(after.anchor), at(after.head)), effects: tr.effects, annotations: tr.annotations, scrollIntoView: tr.scrollIntoView };
  });

  /**
   * Lines keep their signs on the way through the clipboard, though the caret stands behind them. Whole lines chosen
   * from the start of their words are copied with the first sign, and lines pasted in front of the words of a line go
   * above it as they are. (Obsidian brings its own CodeMirror, and an old one has no such filter.)
   */
  const wholeLines = [
    EditorView.clipboardOutputFilter?.of((text, state) => {
      const { main } = state.selection, range = besideSigns(state, main.from, main.to, '');
      return range && range.from !== main.from ? state.sliceDoc(range.from, range.to) : text;
    }) ?? [],
    EditorView.domEventHandlers({
      paste(event, target) {
        const { state } = target, { main } = state.selection, pasted = event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n');
        if (!pasted?.endsWith('\n') || !hasSign(pasted) || state.readOnly || !main.empty || startOf(state, main.head)?.front !== main.head) return false;
        event.preventDefault();
        target.dispatch({ changes: { from: state.doc.lineAt(main.head).from, insert: pasted }, selection: { anchor: main.head + pasted.length }, userEvent: 'input.paste', scrollIntoView: true });
        return true;
      },
    }),
  ];

  const moveTo = (target, extend, head, assoc, column) => target.dispatch({
    selection: EditorSelection.create([extend ? EditorSelection.range(target.state.selection.main.anchor, head) : EditorSelection.cursor(head, assoc, undefined, column)]),
    scrollIntoView: true,
    userEvent: 'select',
  });

  /**
   * An arrow key that would go from the words into the hidden sign in front of them goes on to the end of the line
   * above; on the first line it stays. `step` is CodeMirror's own step, a letter or a word at a time. Where that ends
   * counts, not where the caret was: an Arabic word stands with its last letter next to the sign.
   */
  const pastSign = (step, left, extend) => (target) => {
    const { state } = target, { main } = state.selection, line = state.doc.lineAt(main.head), start = startOf(state, main.head);
    if (!start || (!extend && !main.empty)) return false;
    const next = target[step](main, left !== (target.textDirectionAt(main.head) === Direction.LTR)).head;
    if (next < line.from || next >= start.front) return false;
    if (line.from > 0) moveTo(target, extend, target[step](EditorSelection.cursor(line.from), false).head);
    return true;
  };
  const arrow = (key, mac, step, left) => ({ key, mac, run: pastSign(step, left, false), shift: pastSign(step, left, true) });

  /**
   * Up and down past hidden signs. CodeMirror forgets which column the caret came from when it lands in a hidden sign;
   * without it the caret would go on from the first word there, a little further to the side with every list it passes.
   */
  const keepColumn = (down) => (target) => {
    const { main } = target.state.selection, coords = main.empty && target.coordsAtPos(main.head, main.assoc || -1);
    if (!coords) return false;
    const column = main.goalColumn ?? coords.left - target.contentDOM.getBoundingClientRect().left;
    const next = target.moveVertically(EditorSelection.cursor(main.head, main.assoc, undefined, column), down);
    if (next.head === main.head || next.goalColumn !== undefined) return false;
    moveTo(target, false, next.head, next.assoc, column);
    return true;
  };

  /**
   * Home on a line with a sign: to the start of its words, on a lower row of a long line first to the start of that row.
   * (CodeMirror looks for that at the edge of the editor, where the handle of a task stands along all its rows.) In a
   * numbered line a second Home goes in front of the number.
   */
  const home = (extend) => (target) => {
    const { main } = target.state.selection, start = startOf(target.state, main.head);
    if (!start) return false;
    let to = main.head === start.words ? start.front : start.words;
    const first = target.coordsAtPos(start.words, 1), here = target.coordsAtPos(main.head, main.assoc || 1);
    const y = here && (here.top + here.bottom) / 2;
    if (first && here && y > first.bottom) {
      // Somewhere in the first letters of the row, and from there back to where the row starts.
      let row = target.posAtCoords({ x: first.left + 4, y }) ?? main.head;
      while (row > start.words && target.coordsAtPos(row - 1, 1)?.bottom > y) row--;
      if (row > start.words && row < main.head) to = row;
    }
    moveTo(target, extend, to, 1);
    return true;
  };

  /**
   * Enter in front of the words of a heading or a quote: an empty line above it, as at the start of any line. Without it
   * the hidden sign would stay behind on a line of its own. Null anywhere else, and when there are no words.
   */
  function enterAboveSign(state, from, to) {
    const line = state.doc.lineAt(from), cr = line.text.endsWith('\r') ? '\r' : '';
    if (from !== to || from >= line.to - cr.length || !['heading', 'quote'].includes(linePrefix(line.text).kind)) return null;
    let start = from;
    for (let run; (run = state.field(formatField).signs.find(([a, b]) => b === start && a < start));) start = run[0];
    if (start >= (startOf(state, from)?.front ?? 0)) return null;
    return { from: line.from, to: line.from, insert: `${cr}\n`, selFrom: from + cr.length + 1 };
  }

  /**
   * Tab and Shift+Tab on a list line, Mod+] and Mod+[ anywhere (they replace CodeMirror's own indenting, which would
   * put 2 spaces before any line). On a list line Tab is always the editor's, also when the item cannot move; off a
   * list it leaves the field as before. Ctrl+M (CodeMirror's own switch, here also on a Mac) makes Tab leave it anyway.
   */
  const indentKey = (direction, always) => (target) => {
    const { from, to } = target.state.selection.main, text = target.state.doc.toString();
    const edit = indentEdit(text, from, to, direction);
    if (!edit) {
      if (always) return true;
      const levels = listLevels(text), first = target.state.doc.lineAt(from).number - 1, last = target.state.doc.lineAt(to).number - 1;
      return levels.slice(first, last + 1).some((level) => level >= 0) || !!indentEdit(text, from, to, direction === 'in' ? 'out' : 'in');
    }
    target.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: EditorSelection.single(edit.selFrom, edit.selTo), userEvent: 'input.indent', scrollIntoView: true });
    return true;
  };

  const keys = Prec.high(keymap.of([
    { key: 'Tab', run: indentKey('in', false), shift: indentKey('out', false) },
    { key: 'Ctrl-m', run: toggleTabFocusMode },
    { key: 'Mod-]', run: indentKey('in', true) },
    { key: 'Mod-[', run: indentKey('out', true) },
    arrow('ArrowLeft', undefined, 'moveByChar', true),
    arrow('ArrowRight', undefined, 'moveByChar', false),
    arrow('Mod-ArrowLeft', 'Alt-ArrowLeft', 'moveByGroup', true),
    arrow('Mod-ArrowRight', 'Alt-ArrowRight', 'moveByGroup', false),
    { key: 'ArrowUp', run: keepColumn(false) },
    { key: 'ArrowDown', run: keepColumn(true) },
    { key: 'Home', run: home(false), shift: home(true) },
    { mac: 'Cmd-ArrowLeft', run: home(false), shift: home(true) },
    {
      key: 'Enter',
      run: (target) => {
        const { from, to } = target.state.selection.main;
        const edit = listEnterEdit(target.state.doc.toString(), from, to) ?? enterAboveSign(target.state, from, to);
        if (!edit) return false;
        // A name of its own: this edit has its signs right already, also over a selection, so `wholeSigns` leaves it alone.
        target.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.selFrom }, userEvent: 'input.enter', scrollIntoView: true });
        return true;
      },
    },
    // Backspace right behind hidden signs takes the last letter you see, not half a sign (shared with Android).
    {
      key: 'Backspace',
      run: (target) => {
        const { main } = target.state.selection, field = target.state.field(formatField);
        if (!main.empty || !field.formatted) return false;
        const text = target.state.doc.toString();
        // Right behind the sign of a list item, or in it, the item joins the line above it, as in Keep, and the first
        // line of a list only loses its sign (design checklists-77-v3, 4.3; shared with Android). It is a step of its
        // own for Undo. Not in a note too long to format: there the signs are text to see.
        const item = text.length > RAW_ABOVE ? null : itemBackspaceEdit(text, main.head, field.signs);
        const edit = item ?? backspaceEdit(text, main.head, field.signs);
        if (!edit) return false;
        target.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.selFrom }, annotations: item ? isolateHistory.of('full') : undefined, userEvent: 'delete.backward', scrollIntoView: true });
        return true;
      },
    },
    { key: 'Mod-b', run: () => apply('bold') },
    { key: 'Mod-i', run: () => apply('italic') },
  ]));

  let silent = false;
  const extensions = [
    // Only \n splits lines: a \r stays in the text, so a CRLF note comes back exactly as it went in.
    EditorState.lineSeparator.of('\n'),
    history(),
    keys,
    keymap.of([...defaultKeymap, ...historyKeymap]),
    EditorView.lineWrapping,
    placeholder(labels.placeholder),
    EditorView.contentAttributes.of({ spellcheck: 'true', autocapitalize: 'sentences', autocorrect: 'on', 'aria-label': labels.note, 'aria-description': labels.keys }),
    formatField,
    // Before the grips, so it has the last word on where the caret goes (filters run from the last to the first).
    besideSign,
    pointed,
    wholeSigns,
    wholeLines,
    // The handle and the cross of a task, Alt+arrows and pasting lines as items (design checklists-77-v2, part 24).
    // With "Move checked items to the bottom" the ticked end of a list is a part of its own, only where the boxes are drawn.
    listGrips({
      labels,
      onDeleted: (count) => onItemDeleted?.(count),
      checkedPart: { on: (state) => moveChecked() && (state.field(formatField, false)?.formatted ?? formatted), folded: checkedFolded, onFold: (folded) => onCheckedFold?.(folded) },
    }),
    // An empty pair the caret leaves without typing in it (a button pressed, then the caret moved on) goes again, so
    // no `****` stays behind in the note.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.selection && !tr.docChanged) return tr;
      const before = tr.startState.selection.main;
      const pair = emptyPair(tr.startState.doc.toString(), before.from, before.to);
      if (!pair) return tr;
      const from = tr.changes.mapPos(pair.from, 1), to = tr.changes.mapPos(pair.to, -1);
      const signs = tr.startState.doc.sliceString(pair.from, pair.to), after = tr.newSelection.main;
      if (to - from !== signs.length || tr.newDoc.sliceString(from, to) !== signs) return tr;
      if (after.empty && emptyPair(tr.newDoc.toString(), after.from)?.from === from) return tr;
      return [tr, { changes: { from, to }, sequential: true }];
    }),
    // Typing over a selection is CodeMirror's replacement, not the browser's: after deleting formatted text Chrome
    // tries to keep its look with a style attribute, which the page's CSP blocks (and reports). Backspace, Delete,
    // paste and cut already go through CodeMirror; a caret without a selection types as usual.
    EditorView.domEventHandlers({
      beforeinput(event, target) {
        if (event.inputType !== 'insertText' || event.isComposing || !event.cancelable || event.data == null) return false;
        if (target.state.selection.main.empty) return false;
        event.preventDefault();
        target.dispatch(target.state.replaceSelection(event.data), { userEvent: 'input.type', scrollIntoView: true });
        return true;
      },
      // Text from a Windows program comes with \r\n. Only \n splits lines here, so the \r would stay in the note as a
      // sign at the end of every pasted line. (Lines pasted in a list item were already split by the list layer.)
      paste(event, target) {
        const pasted = event.clipboardData?.getData('text/plain');
        if (!pasted || !pasted.includes('\r') || target.state.readOnly) return false;
        event.preventDefault();
        target.dispatch(target.state.replaceSelection(pasted.replace(/\r\n?/g, '\n')), { userEvent: 'input.paste', scrollIntoView: true });
        return true;
      },
    }),
    // An input method (IME) starting over a selection: Firefox does not replace a selection with hidden signs in it, so
    // the selection goes first, as when something is typed over it, and the composition starts at a plain caret. An
    // observer, to be there before the newer CodeMirror of Obsidian, which deletes a selection over more lines itself (an
    // old one has only handlers). Chrome on Android sends the page no such event; see `wholeSigns`.
    // Not when the keyboard of an Android phone composes over the selected text itself (Samsung; in Obsidian, which does
    // not use the edit context): it then replaces that place in the text, whatever stands there by then, and would take
    // as many letters of what follows. Such a composition starts with no text, any other one with the selected text.
    (EditorView.domEventObservers ?? EditorView.domEventHandlers)({
      compositionstart(event, target) {
        const { main } = target.state.selection;
        if (main.empty) return;
        if (event.data === '' && /Android.*Chrome\//.test(navigator.userAgent)) {
          keyboardReplaces = true;
          queueMicrotask(() => { keyboardReplaces = false; });
          return;
        }
        const { from, to } = besideSigns(target.state, main.from, main.to, 'x') ?? main;
        target.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: 'delete' });
        composesAt = from;
      },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !silent) onChange?.(update.state.doc.toString());
      if (update.focusChanged && update.view.hasFocus) { context = 'text'; activeGrid = null; }
      if (update.docChanged || update.selectionSet || update.focusChanged) notify();
    }),
  ];
  const makeState = (text) => {
    const state = EditorState.create({ doc: text, extensions });
    // A note that opens starts with the caret at its first words, not in front of their sign.
    return startOf(state, 0)?.front ? state.update({ selection: { anchor: 0 } }).state : state;
  };
  view = new EditorView({ state: makeState(String(value)), parent: mount, root });

  function currentFormats() {
    if (context === 'table' && activeGrid) return [...new Set(['table', ...activeGrid.activeFormats()])].sort();
    const { from, to } = view.state.selection.main;
    return activeFormats(view.state.doc.toString(), from, to);
  }

  function flush() {
    for (const dom of grids) dom.jdGrid?.flush();
    // Saving or closing right after a button press: the empty pair is not kept.
    const { main } = view.state.selection, pair = emptyPair(view.state.doc.toString(), main.from, main.to);
    if (pair) view.dispatch({ changes: { from: pair.from, to: pair.to }, selection: { anchor: pair.from }, userEvent: 'delete' });
  }

  function replace(edit, focus = true) {
    if (!edit) return false;
    // What the host puts in (a link, a menu action) is one step for Undo, apart from the typing around it.
    view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: EditorSelection.single(edit.selFrom ?? edit.from + edit.insert.length, edit.selTo ?? edit.selFrom ?? edit.from + edit.insert.length), annotations: isolateHistory.of('full'), userEvent: 'input', scrollIntoView: true });
    // Without `focus` the editor stays as it is: the host puts text in while another window of its own is open.
    if (focus) view.focus();
    return true;
  }

  function tableCommand(command) {
    const grid = activeGrid;
    if (!grid) return false;
    const cell = grid.activeCell() || grid.lastCell() || { row: 0, column: 0 };
    grid.flush();
    const line = tableLine(grid.element), run = runAt(line);
    if (!run) return false;
    const current = parseTable(view.state.doc.sliceString(run.from, run.to).split('\n'));
    const align = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' }[command];
    const op = {
      addRow: { type: 'addRow', after: cell.row },
      addColumn: { type: 'addColumn', at: cell.column + 1 },
      deleteRow: { type: 'deleteRow', row: cell.row },
      deleteColumn: { type: 'deleteColumn', column: cell.column },
      deleteTable: { type: 'deleteTable' },
    }[command] || (align && { type: 'setAlign', column: cell.column, align: current.align[cell.column] === align ? '' : align });
    const edit = op && tableEdit(view.state.doc.toString(), line, op);
    if (!edit) { gridAtLine(line)?.focusCell(cell.row, cell.column); return false; }
    view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, userEvent: 'input.table' });
    if (command === 'deleteTable') {
      context = 'text';
      activeGrid = null;
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(edit.selFrom, view.state.doc.length) }, scrollIntoView: true });
      return true;
    }
    const next = {
      addRow: [cell.row + 1, cell.column],
      addColumn: [cell.row, cell.column + 1],
      deleteRow: [Math.min(cell.row, current.rows.length - 1), cell.column],
      deleteColumn: [cell.row, Math.max(0, Math.min(cell.column, current.header.length - 2))],
    }[command] || [cell.row, cell.column];
    gridAtLine(line)?.focusCell(next[0], next[1]);
    return true;
  }

  /** A formatting button, a table button or a keyboard shortcut. */
  function apply(command) {
    if (TABLE_COMMANDS.has(command)) return tableCommand(command);
    if (context === 'table' && activeGrid && INLINE_COMMANDS.has(command)) {
      const done = activeGrid.applyToCell(command);
      notify();
      return done;
    }
    const { from, to } = view.state.selection.main, text = view.state.doc.toString();
    // Indent, outdent and the Checklist button go through the shared core too (design kaarten-en-lijsten, part 7).
    if (LIST_COMMANDS.has(command) && context === 'table') return false;
    const edit = command === 'indent' || command === 'outdent' ? indentEdit(text, from, to, command === 'indent' ? 'in' : 'out')
      : command === 'checklist' ? checklistEdit(text, from, to, moveChecked()) : applyFormat(text, from, to, command);
    if (!edit) { view.focus(); return false; }
    view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: EditorSelection.single(edit.selFrom, edit.selTo), userEvent: 'input.format', scrollIntoView: true });
    if (command === 'table') {
      // A new table opens with its first cell ready for typing.
      const grid = gridAtLine(view.state.doc.lineAt(edit.selFrom).number - 1);
      if (grid) { grid.focusCell(0, 0); return true; }
    }
    view.focus();
    return true;
  }

  /**
   * Undo or Redo from a button (`run` is CodeMirror's own command). The focus stays where it was: no keyboard opens
   * on a phone. In a table the open cell goes into the text first, and the same cell gets the focus back when the
   * table is still there, so the table bar stays.
   */
  function step(run) {
    const grid = context === 'table' ? activeGrid : null;
    const cell = grid && (grid.activeCell() || grid.lastCell()), line = grid ? tableLine(grid.element) : -1;
    grid?.flush();
    const done = run(view);
    if (cell) gridAtLine(line)?.focusCell(cell.row, cell.column);
    return done;
  }

  function insertText(text) {
    if (context === 'table' && activeGrid?.activeCell()) {
      const area = activeGrid.element.querySelector('textarea');
      if (area) {
        const start = area.selectionStart, end = area.selectionEnd;
        area.setRangeText(text, start, end, 'end');
        area.dispatchEvent(new Event('input'));
        area.focus();
        return true;
      }
    }
    const { from, to } = view.state.selection.main;
    return replace({ from, to, insert: text, selFrom: from + text.length });
  }

  return {
    element,
    getValue: () => view.state.doc.toString(),
    setValue(text) {
      text = String(text ?? '');
      if (text === view.state.doc.toString()) return;
      // A different note starts with a fresh history.
      silent = true;
      try { view.setState(makeState(text)); } finally { silent = false; }
      context = 'text';
      activeGrid = null;
      notify();
    },
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    // The line with the caret back in view, in the editor and in what the editor stands in (a keyboard came up).
    revealCaret: () => view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest' }) }),
    getSelection: () => ({ from: view.state.selection.main.from, to: view.state.selection.main.to }),
    setSelection: (from, to = from) => view.dispatch({ selection: EditorSelection.single(from, to), scrollIntoView: true }),
    replace,
    insertText,
    apply,
    activeFormats: currentFormats,
    context: () => context,
    setFormatted: (on) => view.dispatch({ effects: [setFormatted.of(Boolean(on)), checkedPartChanged.of(null)] }),
    undo: () => step(undo),
    redo: () => step(redo),
    canUndo,
    canRedo,
    itemMove: (direction) => itemMoveEdit(view.state, direction),
    usesEscape: () => carrying(view) || Boolean(context === 'table' && activeGrid?.activeCell()),
    refreshChecked: () => view.dispatch({ effects: checkedPartChanged.of(null) }),
    flush,
    destroy() { view.destroy(); element.remove(); },
  };
}
