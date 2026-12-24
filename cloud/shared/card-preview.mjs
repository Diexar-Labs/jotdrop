// Presentation only: callers retain their own parser, source identities and write path.
//
// Cards follow Google Keep (measured 9 Nov 2026, Eric's decision): a note whose content is only
// tasks is a checklist card with up to 10 open tasks, the ticked ones folded into "+ N checked items".
// A note with tasks and other text is a mixed card (design kaarten-en-lijsten, part 5): its rows in the
// note's own order, tasks with real boxes that tick both ways, ticked ones struck through in place. A note
// without tasks is a text card.
//
// Lower cards (plan lagere kaarten, joplin #41 and #54, Eric 11 Dec 2026): tapping the card opens the note, so a card
// has no button. Its sizes are fixed, the same in a low window as in a tall one. The first block of a note is always
// on it. When there is more, the card shows exactly one sign: "…" behind its last line of text, or one small line
// under it with the count of the tasks it does not show, or only "…" there. A mixed card that ends on text always gets
// the first, so a count only stands under a task or a table (joplin #70, PR #88 by mrjo118).
export const MAX_CARD_TASKS = 10;
const TEXT_HEIGHT = 200;
const CARD_HEIGHT = 480;

/** A line with only hashtags is metadata: the tags already show as chips on the card. */
export function tagOnly(text) {
  return /^\s*(?:\\?#[^\s#]+\s*)+$/u.test(String(text || ''));
}

/** True when every content row is a task (and there is at least one). */
export function checklistOnly(rows, isTask, isMeta = () => false) {
  const content = rows.filter((row) => isTask(row) || !isMeta(row));
  return content.length > 0 && content.every(isTask);
}

export function cardPreview(host, rows, options) {
  const doc = host.ownerDocument, win = doc.defaultView;
  const controls = doc.createElement('div');
  if (!host.id) host.id = `compact-preview-${++previewSequence}`;
  controls.className = 'compact-preview-controls';
  host.after(controls);
  let signature = '', frame = 0, settle = 0, disposed = false, watched = [];
  const isMeta = (row) => !options.isTask(row) && Boolean(options.isMeta?.(row));
  const bottomOf = (node) => node.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
  const fits = (node, limit) => bottomOf(node) <= limit + .5;
  const level = (row) => options.level?.(row) || 0;
  /** A task's text past its own line clamp ends in its own "…"; a clipped link must not stay focusable. */
  const clampedTask = (node) => {
    const text = node.querySelector('[data-preview-task-text]');
    if (!text || text.scrollHeight <= text.clientHeight + 1) return;
    for (const link of text.querySelectorAll('a, button, [tabindex]')) link.replaceWith(doc.createTextNode(link.textContent || ''));
  };
  /** A text block that only partly fits becomes plain text ending in "…", as long as `ok` holds; false: nothing fits. */
  const clipText = (node, ok) => {
    const chars = Array.from(node.textContent || '');
    let low = 0, high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      node.textContent = chars.slice(0, mid).join('') + '…';
      if (ok()) low = mid; else high = mid - 1;
    }
    node.textContent = chars.slice(0, low).join('') + '…';
    return ok() && low > 0;
  };
  /** A whole line that has more after it: "…" behind its text, also when the line is short; cut it when that does not fit. */
  const endWithEllipsis = (node, ok) => {
    if ((node.textContent || '').trimEnd().endsWith('…')) return;
    const last = node.lastChild;
    if (last?.nodeType === 3) last.data = last.data.trimEnd();
    const dots = doc.createTextNode('…');
    node.append(dots);
    if (ok()) return;
    dots.remove();
    clipText(node, ok);
  };
  const measure = () => {
    host.replaceChildren();
    const nodes = [], shown = [];
    const keep = (node, row) => { nodes.push(node); shown.push(row); };
    const mode = checklistOnly(rows, options.isTask, options.isMeta) ? 'checklist' : rows.some(options.isTask) ? 'mixed' : 'text';
    let height = mode === 'text' ? TEXT_HEIGHT : CARD_HEIGHT, tasks = 0, more = 0, checked = 0, wait = 0, cut = false;
    host.style.maxHeight = `${height}px`;
    if (mode === 'checklist') {
      // A ticked task with an open sub-task under it stays, struck through, as the heading of its open sub-tasks.
      const all = rows.filter(options.isTask);
      const heads = new Set(all.filter((row, i) => {
        if (!options.isChecked(row)) return false;
        for (let j = i + 1; j < all.length && level(all[j]) > level(row); j++) if (!options.isChecked(all[j])) return true;
        return false;
      }));
      // A task ticked on the card stays until its stroke is drawn, then joins the checked ones.
      const open = all.filter((row) => {
        if (!options.isChecked(row) || heads.has(row)) return true;
        const left = options.lingering?.(row) || 0;
        wait = Math.max(wait, left);
        return left > 0;
      });
      checked = all.length - open.length;
      for (const row of open) {
        if (tasks >= MAX_CARD_TASKS) break;
        const node = options.render(row, false);
        host.append(node);
        // The first task is always there.
        if (tasks && !fits(node, height)) { node.remove(); break; }
        keep(node, row);
        tasks++;
        clampedTask(node);
      }
      more = open.length - tasks;
    } else if (mode === 'mixed') {
      // The text keeps the text card's room; up to 10 tasks come on top, the whole card as high as a checklist card.
      let text = 0, above = 0;
      // The card is a window on the start of the note: it ends at the first row that does not fit, never skipping one.
      for (const row of rows) {
        const task = options.isTask(row);
        if (task && tasks >= MAX_CARD_TASKS) break;
        const node = options.render(row, false);
        host.append(node);
        const bottom = bottomOf(node), first = !nodes.length;
        if (task) {
          if (!first && bottom > height + .5) { node.remove(); break; }
          tasks++;
          clampedTask(node);
        } else if (bottom > height + .5 || text + bottom - above > TEXT_HEIGHT + .5) {
          // A table is whole or not there; as the first block of the note it is always there.
          if (options.atomic?.(row)) { if (first) keep(node, row); else node.remove(); break; }
          if (clipText(node, () => fits(node, height) && text + bottomOf(node) - above <= TEXT_HEIGHT + .5)) { keep(node, row); cut = true; }
          else node.remove();
          break;
        } else text += bottom - above;
        keep(node, row);
        above = bottom;
      }
      // Each task under the cut counts, a ticked one as well (review point 1 of #43).
      const hidden = rows.slice(shown.length).filter(options.isTask);
      checked = hidden.filter(options.isChecked).length;
      more = hidden.length - checked;
    } else {
      for (const row of rows) {
        const node = options.render(row, true);
        host.append(node);
        if (!fits(node, height)) {
          // A table is whole or not there; as the first block of the note it is always there.
          if (options.atomic?.(row)) { if (!nodes.length) keep(node, row); else node.remove(); break; }
          // A partial text block becomes plain text: clipped links must not remain focusable.
          if (clipText(node, () => fits(node, height))) { keep(node, row); cut = true; } else node.remove();
          break;
        }
        keep(node, row);
      }
    }
    // A first block taller than the card (a table in large text) makes the card taller, never goes.
    if (nodes.length) height = Math.max(height, bottomOf(nodes[0]));
    // A checklist card counts all it leaves out; a text or mixed card also hides the rows after its last one.
    const rest = mode !== 'checklist' && shown.length < rows.length;
    let dots = false, inlineDots = false;
    if (more || checked || cut || rest || options.truncated) {
      // An empty line says nothing: the card does not end on one when more follows.
      while (nodes.length > 1 && !options.isTask(shown.at(-1)) && !options.atomic?.(shown.at(-1)) && !nodes.at(-1).textContent.trim()) {
        nodes.pop().remove();
        shown.pop();
      }
      // A table that is left out gets a line of its own; so does whatever comes after a task or a table.
      const blank = (row) => !options.isTask(row) && !options.atomic?.(row) && !options.render(row, mode === 'text').textContent.trim();
      const next = cut ? undefined : rows.slice(shown.length).find((row) => !blank(row));
      const row = shown.at(-1);
      const textRow = row !== undefined && !options.isTask(row) && !options.atomic?.(row);
      const inline = textRow && (mode === 'mixed' || (!more && !checked && !(next !== undefined && options.atomic?.(next))));
      if (inline) {
        endWithEllipsis(nodes.at(-1), () => fits(nodes.at(-1), height));
        inlineDots = true;
      } else if (!more && !checked) dots = true;
    }
    return { mode, nodes, height, tasks, more, checked, wait, dots, inlineDots };
  };
  const fit = () => {
    if (disposed || !host.isConnected || !host.clientWidth) return;
    const active = doc.activeElement;
    const focusIndex = host.contains(active) ? [...host.querySelectorAll('button, input, a')].indexOf(active) : -1;
    const result = measure();
    host.replaceChildren(...result.nodes);
    // A preview at its height cap keeps its size when the text grows; its rows still notice.
    for (const node of watched) observer.unobserve(node);
    watched = result.nodes;
    for (const node of watched) observer.observe(node);
    host.style.maxHeight = `${result.height}px`;
    host.dataset.mode = result.mode;
    host.dataset.visibleTasks = String(result.tasks);
    host.dataset.hiddenTasks = String(result.more);
    host.dataset.checkedTasks = String(result.checked);
    // One small line, part of the card: a tap on it opens the note like a tap anywhere else on the card.
    const sign = result.inlineDots ? '' : result.more || result.checked ? options.countLabel(result.more, result.checked) : result.dots ? '…' : '';
    const line = doc.createElement('span');
    line.textContent = sign;
    controls.replaceChildren(...(sign ? [line] : []));
    controls.hidden = !sign;
    if (focusIndex >= 0) (host.querySelectorAll('button, input, a')[focusIndex] || host.closest('[tabindex]'))?.focus({ preventScroll: true });
    win.clearTimeout(settle);
    if (result.wait > 0) settle = win.setTimeout(fit, result.wait + 30);
    options.changed?.();
  };
  const schedule = () => {
    if (disposed) return;
    const style = win.getComputedStyle(host);
    const next = [host.clientWidth, style.fontSize, style.lineHeight].join(':');
    if (next === signature) return;
    signature = next;
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(fit);
  };
  const observer = new win.ResizeObserver(schedule);
  observer.observe(host);
  win.addEventListener('resize', schedule);
  const fontsChanged = () => { signature = ''; schedule(); };
  doc.fonts?.addEventListener('loadingdone', fontsChanged);
  doc.fonts?.ready.then(fontsChanged);
  fit();
  return {
    fit,
    destroy() {
      disposed = true; observer.disconnect(); win.cancelAnimationFrame(frame); win.clearTimeout(settle);
      win.removeEventListener('resize', schedule);
      doc.fonts?.removeEventListener('loadingdone', fontsChanged);
    },
  };
}

let previewSequence = 0;
