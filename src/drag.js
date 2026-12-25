// Putting things in another order by dragging them, with a mouse or a finger.
// Dragging a task to another day or project is separate, and lives in app.js.
import { $$, actions } from './ui.js';

const kinds = [];

// One kind of thing that can be dragged:
//   grab   what to press: a handle, or the thing itself
//   item   what moves
//   lists  where it can go
//   done   called with it once it's been let go in its new place
//   link   pressing it also opens something, so it only starts to move once
//          the mouse does. A finger there scrolls instead
export const sortable = (kind) => kinds.push(kind);

let held = null; // { kind, el, pointer, x, y, box, timer }

function lift() {
  const { el, pointer, kind } = held;
  el.classList.add('held');
  document.documentElement.setPointerCapture(pointer);
  held.box = $$(kind.lists)[0].closest('.side, dialog');
  // Near the top or bottom of the window, sidebar or dialog, it moves along.
  held.timer = setInterval(() => {
    const { box, y } = held;
    const { top, bottom } = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const edge = Math.min(70, (bottom - top) / 5);
    if (y < top + edge) (box || window).scrollBy(0, -9);
    else if (y > bottom - edge) (box || window).scrollBy(0, 9);
  }, 16);
}

function letGo(keep) {
  if (!held) return;
  const { el, timer, kind } = held;
  held = null;
  if (!timer) return; // it was only a click
  clearInterval(timer);
  el.classList.remove('held');
  if (kind.link) {
    // Letting go isn't a click on the link.
    const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
  }
  // The page may have been redrawn meanwhile, by another device's changes.
  if (keep && el.isConnected) kind.done(el);
  else actions.redraw();
}

document.addEventListener('pointerdown', (ev) => {
  const kind = !ev.button && kinds.find((k) => ev.target.closest?.(k.grab));
  if (!kind || (kind.link && ev.pointerType === 'touch')) return;
  const grab = ev.target.closest(kind.grab);
  held = { kind, el: grab.closest(kind.item), pointer: ev.pointerId, x: ev.clientX, y: ev.clientY, timer: 0 };
  if (kind.link) return;
  ev.preventDefault(); // or it would start selecting text
  grab.focus({ preventScroll: true });
  lift();
});

document.addEventListener('pointermove', (ev) => {
  if (!held) return;
  if (!held.timer) {
    if (!ev.buttons) held = null; // let go outside the window
    else if (Math.hypot(ev.clientX - held.x, ev.clientY - held.y) > 6) lift();
    if (!held?.timer) return;
  }
  held.y = ev.clientY;
  const { el, kind } = held;
  if (!el.isConnected) return;
  const away = (list) => {
    const r = list.getBoundingClientRect();
    return Math.max(r.left - ev.clientX, 0, ev.clientX - r.right) + Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom);
  };
  const [list] = $$(kind.lists).sort((a, b) => away(a) - away(b));
  if (!list) return;
  const next = $$(kind.item, list).find((other) => {
    if (other === el) return false;
    const r = other.getBoundingClientRect();
    return ev.clientY < r.top + r.height / 2;
  }) || null;
  if (el.parentNode !== list || el.nextElementSibling !== next) list.insertBefore(el, next);
});

document.addEventListener('pointerup', () => letGo(true));
document.addEventListener('pointercancel', () => letGo(false));
