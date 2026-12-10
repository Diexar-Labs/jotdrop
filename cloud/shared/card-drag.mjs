// Moving a card by dragging it onto another card (#177). This is the drag code of the Joplin board
// (Diexar-Labs/joplin-plugin-jotdrop#37, mrjo118), cut loose from that board so the web app and the plugin share it.
//
// One code path for mouse and finger. A mouse drag starts after a small move. A finger first holds still for a moment,
// because a finger that moves straight away is scrolling; a finger that lets go without having moved is reported as
// `held`. The dragged card fades (`is-dragging`), a copy of it follows the pointer, and the card under the pointer gets
// an outline (`drop-target`); nothing shifts until the drop. The page says which cards move and what a drop does.

const HOLD_MS = 350;
const MOUSE_SLOP = 8;
const TOUCH_SLOP = 16;
// Near the top or bottom of the board a drag scrolls it.
const EDGE = 70;

/**
 * @param {object} app
 * @param {HTMLElement} app.board holds the cards
 * @param {(part: Element) => HTMLElement | null} app.card the card a pressed part belongs to, if that card can move now
 * @param {(card: HTMLElement) => string} app.id
 * @param {(card: HTMLElement) => string} app.group a card only lands on a card of its own group
 * @param {() => boolean} app.allowed whether a press may pick a card up now
 * @param {(part: Element, touch: boolean) => boolean} app.skip parts of a card where a press never picks it up
 * @param {() => { scroller: Element, top: number, bottom: number }} app.view what scrolls, and where the board begins and ends on screen
 * @param {(id: string, targetId: string) => void} app.drop a card was let go on another card
 * @param {(id: string) => void} app.held a finger picked a card up and let go without moving
 * @param {(id: string) => void} [app.lifted] a card was picked up
 * @param {HTMLElement} [app.layer] where the copy that follows the pointer goes, if not straight in the page: there it
 *   gets the look the board gives its cards
 * @returns {{ busy: () => boolean, cancel: () => void, destroy: () => void }} `busy`: a press or a drag is going on, so
 *   the board must keep its cards (draw it again later, and not at the moment of release: the click that follows must
 *   still find its card). `destroy`: the board is gone; ends a drag and stops listening.
 */
export function cardDrag(app) {
  const { board } = app;
  const doc = board.ownerDocument;
  const win = doc.defaultView;
  const listening = new AbortController();
  const { signal } = listening;
  // A press that may become a drag, the drag itself, and the mouse whose drag was stopped while its button is still down.
  let pending = null, drag = null, stopped = null;
  let dropCard = null, swallowClick = false;

  const cancelPending = () => {
    if (pending) win.clearTimeout(pending.timer);
    pending = null;
  };
  const showDrop = (card) => {
    if (dropCard) dropCard.classList.remove('drop-target');
    dropCard = card || null;
    if (card) card.classList.add('drop-target');
  };
  // The click that ends a drag must not open the note, follow a link or press a button on the card.
  const swallowNextClick = () => {
    swallowClick = true;
    win.setTimeout(() => { swallowClick = false; }, 50);
  };

  const begin = (from) => {
    const card = from.card;
    // One drag at a time: a finger does not take a second card while the mouse holds one.
    if (drag || !card.isConnected || !app.allowed()) return;
    const box = card.getBoundingClientRect();
    // A picture of the card that goes with the pointer. It keeps the place where the card was taken.
    const copy = card.cloneNode(true);
    copy.classList.add('card-drag-copy');
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    // The card's own entrance does not play again on its picture.
    copy.style.animation = 'none';
    for (const part of copy.querySelectorAll('audio, video')) part.remove();
    for (const part of [copy, ...copy.querySelectorAll('[id], [for]')]) { part.removeAttribute('id'); part.removeAttribute('for'); }
    copy.style.position = 'fixed';
    copy.style.left = '0px';
    copy.style.top = '0px';
    copy.style.width = `${box.width}px`;
    // Never between the pointer and the card it points at.
    copy.style.pointerEvents = 'none';
    // A finger that holds still sees its card fade: that tells it the card is picked up. The picture would lie exactly
    // on the card and hide that, so it shows once the finger moves.
    if (from.hold) copy.style.visibility = 'hidden';
    drag = {
      id: app.id(card), group: app.group(card), card, copy, source: from.source, pointerId: from.pointerId, touchId: from.touchId,
      x: from.lastX, y: from.lastY, fromX: from.lastX, fromY: from.lastY, grabX: from.lastX - box.left, grabY: from.lastY - box.top,
      // A mouse begins by moving; a finger or pen that held still has not moved yet.
      held: from.hold, moved: !from.hold, target: null, frame: 0, originX: 0, originY: 0,
    };
    if (card.contains(doc.activeElement)) doc.activeElement.blur();
    card.classList.add('is-dragging');
    doc.documentElement.classList.add('is-card-dragging');
    (app.layer || doc.body).append(copy);
    // `fixed` counts from the corner of the screen, or from a part of the page that keeps its layout to itself (a pane in
    // Obsidian does): where the copy lands at 0, 0 is that corner.
    const origin = copy.getBoundingClientRect();
    drag.originX = origin.left;
    drag.originY = origin.top;
    aim();
    drag.frame = win.requestAnimationFrame(autoScroll);
    app.lifted?.(drag.id);
  };

  const finish = (drop) => {
    if (!drag) return;
    const { id, card, copy, held, moved, target, frame } = drag;
    win.cancelAnimationFrame(frame);
    card.classList.remove('is-dragging');
    doc.documentElement.classList.remove('is-card-dragging');
    copy.remove();
    showDrop(null);
    drag = null;
    swallowNextClick();
    if (!drop) return;
    if (!moved) { if (held) app.held(id); }
    else if (target) app.drop(id, target);
  };

  // Escape, a second finger, or the page: nothing lands. A mouse button that is still down ends without a click.
  const stop = () => {
    cancelPending();
    if (drag?.source === 'pointer') stopped = drag.pointerId;
    finish(false);
  };

  const moveTo = (x, y) => {
    drag.x = x;
    drag.y = y;
    if (!drag.moved && Math.hypot(x - drag.fromX, y - drag.fromY) >= TOUCH_SLOP) {
      drag.moved = true;
      drag.copy.style.visibility = '';
    }
    aim();
  };

  // One target per card: the card under the pointer, in the dragged card's own group. A gap is no target.
  function aim() {
    drag.copy.style.left = `${drag.x - drag.grabX - drag.originX}px`;
    drag.copy.style.top = `${drag.y - drag.grabY - drag.originY}px`;
    const hit = doc.elementFromPoint(drag.x, drag.y);
    let target = hit && app.card(hit);
    if (target && (app.id(target) === drag.id || app.group(target) !== drag.group)) target = null;
    drag.target = target ? app.id(target) : null;
    showDrop(target);
  }

  function autoScroll() {
    if (!drag) return;
    const { scroller, top, bottom } = app.view();
    const push = drag.y < top + EDGE ? drag.y - (top + EDGE) : drag.y > bottom - EDGE ? drag.y - (bottom - EDGE) : 0;
    // A finger that only holds still near the edge is choosing the card, not taking it somewhere.
    if (push && drag.moved) {
      scroller.scrollTop += push / 5;
      aim();
    }
    drag.frame = win.requestAnimationFrame(autoScroll);
  }

  // ---- mouse and pen: pointer events ----

  // A new press: what follows belongs to it, not to the drag before it.
  win.addEventListener('pointerdown', () => {
    swallowClick = false;
    stopped = null;
  }, { capture: true, signal });
  board.addEventListener('pointerdown', (e) => {
    // A touch uses touch events alone, below.
    if (e.pointerType === 'touch') return;
    const card = app.card(e.target);
    if (!card || e.button !== 0 || !e.isPrimary || !app.allowed() || app.skip(e.target, false)) return;
    cancelPending();
    pending = { source: 'pointer', pointerId: e.pointerId, card, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, hold: e.pointerType !== 'mouse', timer: 0 };
    if (pending.hold) pending.timer = win.setTimeout(() => { const from = pending; pending = null; if (from?.source === 'pointer') begin(from); }, HOLD_MS);
  }, { signal });
  doc.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    // The button was let go where the page did not see it: without this the board would wait for that release for ever.
    if (!(e.buttons & 1) && (pending?.source === 'pointer' || drag?.source === 'pointer')) {
      cancelPending();
      return finish(false);
    }
    if (pending?.source === 'pointer' && pending.pointerId === e.pointerId) {
      pending.lastX = e.clientX;
      pending.lastY = e.clientY;
      if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) < (pending.hold ? TOUCH_SLOP : MOUSE_SLOP)) return;
      if (pending.hold) return cancelPending();
      const from = pending;
      pending = null;
      begin(from);
    }
    if (drag?.source === 'pointer' && drag.pointerId === e.pointerId) moveTo(e.clientX, e.clientY);
  }, { signal });
  doc.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') return;
    if (pending?.source === 'pointer' && pending.pointerId === e.pointerId) cancelPending();
    if (stopped === e.pointerId) { stopped = null; swallowNextClick(); }
    if (drag?.source !== 'pointer' || drag.pointerId !== e.pointerId) return;
    moveTo(e.clientX, e.clientY);
    finish(true);
  }, { signal });
  doc.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') return;
    if (pending?.source === 'pointer' && pending.pointerId === e.pointerId) cancelPending();
    if (drag?.source === 'pointer' && drag.pointerId === e.pointerId) finish(false);
  }, { signal });

  // ---- a finger: touch events, so an active drag can keep its moves from scrolling the page ----

  const touchById = (touches, id) => Array.from(touches).find((touch) => touch.identifier === id);
  const onTouchMove = (e) => {
    if (pending?.source === 'touch') {
      const touch = touchById(e.touches, pending.touchId);
      // Moving before the card is picked up is scrolling.
      if (!touch || e.touches.length !== 1 || !e.cancelable || Math.hypot(touch.clientX - pending.x, touch.clientY - pending.y) >= TOUCH_SLOP) return cancelPending();
      pending.lastX = touch.clientX;
      pending.lastY = touch.clientY;
      return;
    }
    if (drag?.source !== 'touch') return;
    const touch = touchById(e.touches, drag.touchId);
    if (!touch || e.touches.length !== 1 || !e.cancelable) return finish(false);
    e.preventDefault();
    moveTo(touch.clientX, touch.clientY);
  };
  const onTouchEnd = (e) => {
    if (pending?.source === 'touch' && touchById(e.changedTouches, pending.touchId)) cancelPending();
    if (drag?.source !== 'touch') return;
    const touch = touchById(e.changedTouches, drag.touchId);
    if (!touch) return;
    // No click follows the finger that carried a card.
    if (e.cancelable) e.preventDefault();
    moveTo(touch.clientX, touch.clientY);
    finish(true);
  };
  const onTouchCancel = (e) => {
    if (pending?.source === 'touch' && touchById(e.changedTouches, pending.touchId)) cancelPending();
    if (drag?.source === 'touch' && touchById(e.changedTouches, drag.touchId)) finish(false);
  };
  win.addEventListener('touchstart', (e) => {
    // A second finger ends what the first began.
    if (pending?.source === 'touch') cancelPending();
    if (drag?.source === 'touch') finish(false);
    if (e.touches.length !== 1) return;
    const touch = e.changedTouches[0];
    const part = e.target.nodeType === 1 ? e.target : e.target.parentElement;
    const card = touch && part && app.card(part);
    if (!card || !app.allowed() || app.skip(part, true)) return;
    cancelPending();
    // A touch keeps sending its moves and its end to the part it began on, also once the page has replaced that part
    // (a card lays its text out again when the screen changes size): then the board no longer hears them, and a card
    // would stay picked up with no finger on it. So this touch is followed on that part itself. Adding the same
    // listeners to a part that has them does nothing.
    e.target.addEventListener('touchmove', onTouchMove, { passive: false, signal });
    e.target.addEventListener('touchend', onTouchEnd, { signal });
    e.target.addEventListener('touchcancel', onTouchCancel, { signal });
    pending = { source: 'touch', touchId: touch.identifier, card, box: card.getBoundingClientRect(), x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastY: touch.clientY, hold: true, timer: 0 };
    pending.timer = win.setTimeout(() => { const from = pending; pending = null; if (from?.source === 'touch') begin(from); }, HOLD_MS);
  }, { capture: true, passive: true, signal });
  // The browser decides before the press whether a move may be stopped from scrolling the page: this listener, not
  // passive and there from the start, says so for the whole board. The moves themselves are handled above.
  board.addEventListener('touchmove', () => {}, { passive: false, signal });
  // Whatever scrolls the card away from under a finger that waits: that finger is scrolling. A scroll that leaves the
  // card where it is does not count. The page scrolls by itself when a line above the board changes height (the sync
  // line does, right after a drop): the browser then corrects the scroll position to keep the cards in place, and
  // the finger of the next drag is already waiting.
  win.addEventListener('scroll', () => {
    if (pending?.source !== 'touch') return;
    const box = pending.card.getBoundingClientRect();
    if (Math.abs(box.left - pending.box.left) >= 2 || Math.abs(box.top - pending.box.top) >= 2) cancelPending();
  }, { capture: true, passive: true, signal });

  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); }, { signal });
  // The browser's own long-press menu and its own drag of a link or picture would take the press away. A mouse press
  // that is not a drag yet keeps its menu (Ctrl+click on a Mac).
  doc.addEventListener('contextmenu', (e) => { if (pending?.hold || drag) e.preventDefault(); }, { signal });
  doc.addEventListener('dragstart', (e) => { if (pending || drag) e.preventDefault(); }, { signal });
  win.addEventListener('click', (e) => {
    if (!swallowClick) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true, signal });

  return {
    busy: () => Boolean(pending || drag),
    cancel: stop,
    destroy: () => {
      stop();
      listening.abort();
    },
  };
}
