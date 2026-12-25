// Pieces every page shares: the dialog, the undo message, rows and lists.
// Clicks are handled in one place (app.js): an element with data-do="move"
// runs actions.move, wherever it is.
import { store } from './store.js';
import { esc, cap, clock, relDay, shortDay, plural, timeOf, todayKey, addDays, safeUrl, hostOf } from './utils.js';
import { repeatLabel } from './models.js';
import { dayOf, whenOf, doneDay, isOpen, isPast, isStar, spanOf, projectNames, slug, inProject } from './plan.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const actions = {};

// ---- icons ----

const svg = (size, body, width = 1.8) => `<svg width="${size}" height="${size}" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const ICON = {
  calendar: svg(18, '<rect x="3" y="4" width="16" height="15" rx="3"/><path d="M3 9h16M7.5 2v4M14.5 2v4"/>'),
  repeat: svg(18, '<path d="M4 11a7 7 0 0 1 12-5l2 2M18 4v4h-4M18 11a7 7 0 0 1-12 5l-2-2M4 18v-4h4"/>'),
  close: svg(18, '<path d="M5 5l12 12M17 5L5 17"/>', 2),
  chevron: '<svg width="9" height="14" viewBox="0 0 9 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l5 5-5 5"/></svg>',
};

// ---- undo ----

const history = [];

// Make a change that can be undone. With a message (or a function that gives
// one once the change is made), it also offers Undo.
export function act(message, fn) {
  const step = store.record(fn);
  if (!step.length) return;
  remember(step);
  const said = typeof message === 'function' ? message() : message;
  if (said) toast(said, step);
}

export function remember(step) {
  history.push(step);
  if (history.length > 50) history.shift();
}

export function undo(step = history.at(-1)) {
  const i = history.indexOf(step);
  if (i === -1) return;
  history.splice(i, 1);
  hideToast();
  store.revert(step);
}

// ---- the message at the bottom ----

let toastTimer;

export function toast(message, step = null) {
  const el = $('#toast');
  const button = $('button', el);
  $('span', el).textContent = message;
  button.hidden = !step;
  button.onclick = () => undo(step);
  // Everything outside an open dialog is out of reach, so the message joins it.
  ($('#dialog').open ? $('#dialog') : document.body).append(el);
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 7000);
}

function hideToast() {
  clearTimeout(toastTimer);
  $('#toast').classList.remove('on');
}

// ---- dialog ----

let whenClosed = null;

// `side` opens it as a panel along the edge, used for editing.
export function openDialog(html, { side = false, onClose = null } = {}) {
  finishDialog();
  const dialog = $('#dialog');
  dialog.className = side ? 'panel' : '';
  $('#dialog-body').innerHTML = html;
  whenClosed = onClose;
  if (!dialog.open) dialog.showModal();
  dialog.append($('#toast'));
  dialog.scrollTop = 0;
  // Start on the dialog itself, not its close button, unless there's a box to type in.
  ($('[data-first]', dialog) || dialog).focus();
}

export function closeDialog() {
  finishDialog();
  $('#dialog').close();
}

// Runs once, however the dialog was closed (button, Esc or a tap outside).
export function finishDialog() {
  const done = whenClosed;
  whenClosed = null;
  done?.();
}

export const closeButton = `<button type="button" class="icon" data-do="close" aria-label="Close">${ICON.close}</button>`;

// ---- projects ----

export function projectClass(name) {
  const at = projectNames(store.entities).findIndex((n) => slug(n) === slug(name));
  return `k${Math.max(0, at) % 7}`;
}

export const projectHref = (name) => `#/project/${encodeURIComponent(slug(name))}`;

// Projects worth listing: something open, or finished in the last month.
export function currentProjects() {
  const recent = addDays(todayKey(), -30);
  return projectNames(store.entities)
    .filter((name) => store.entities.some((e) => inProject(e, name) && (doneDay(e) >= recent || (isOpen(e) && !isPast(e)))))
    .sort((a, b) => a.localeCompare(b));
}

const projectTag = (e) => (e.project
  ? `<a class="pj ${projectClass(e.project)}" href="${esc(projectHref(e.project))}">${esc(e.project)}</a>` : '');

// ---- rows ----

function whenText(e, { day, start = day }) {
  const open = isOpen(e);
  const time = timeOf(whenOf(e));
  const steps = e.extra?.subtasks || [];
  const on = open ? dayOf(e) : doneDay(e);
  return cap([
    !day && on ? relDay(on) : '',
    open && time && start === day ? clock(time) : '',
    spanOf(e) ? `until ${shortDay(addDays(start || dayOf(e), spanOf(e)))}` : '',
    open ? repeatLabel(e.extra?.recurrence) : '',
    open && steps.length ? `${steps.filter((s) => s.done).length} of ${plural(steps.length, 'step')}` : '',
  ].filter(Boolean).join(', '));
}

// One task or event. `day` is the day whose list it's in, so the date isn't
// repeated there. A ghost is a coming repeat, which can't be crossed off yet.
export function row(e, { day = '', start, ghost = false, tag = true } = {}) {
  const open = isOpen(e);
  const event = e.type === 'event';
  const late = open && !event && dayOf(e) && dayOf(e) < todayKey() && !day;
  const when = whenText(e, { day, start });
  const title = esc(e.title);
  const movable = open && !ghost;
  let box = `<button type="button" class="box ${isStar(e) ? 'star' : ''}" data-do="check" aria-pressed="${!open}" aria-label="Cross off ${title}${isStar(e) ? ', important' : ''}"></button>`;
  if (event || ghost) box = `<span class="dot">${event ? ICON.calendar : ICON.repeat}</span>`;
  let under = '';
  if (when) {
    under = movable
      ? `<button type="button" class="when ${late ? 'late' : ''}" data-do="move" aria-label="Move ${title}, now ${esc(when)}">${esc(when)}</button>`
      : `<span class="when">${esc(when)}</span>`;
  }
  return `<li class="row ${open ? '' : 'done'} ${ghost ? 'ghost' : ''}" data-do="open" data-id="${esc(e.id)}" ${movable ? 'draggable="true"' : ''}>
    ${box}<div class="what"><button type="button" class="ttl" data-do="open">${title}</button>${under}</div>
    ${movable ? `<button type="button" class="mv" data-do="move" aria-label="Move ${title} to another day" title="Move to another day">${ICON.calendar}</button>` : ''}
    ${tag ? projectTag(e) : ''}</li>`;
}

export const rows = (list, options = {}) => (list.length ? `<ul>${list.map((e) => row(e, options)).join('')}</ul>` : '');
export const dayRows = (list) => (list.length ? `<ul>${list.map((p) => row(p.e, p)).join('')}</ul>` : '');

export const addRow = (day) => `<button type="button" class="addr" data-do="add" data-day="${day}"><b aria-hidden="true">+</b>Add task</button>`;

// Anything from the notebook: tap to open it. `under` is plain text, `side`
// is ready-made markup.
export function noteRow(e, { title = e.title, under = '', side = '', tag = true, cls = '' } = {}) {
  return `<li class="row ${cls}" data-do="open" data-id="${esc(e.id)}"><div class="what"><button type="button" class="ttl" data-do="open">${esc(title)}</button>${under ? `<span class="when">${esc(under)}</span>` : ''}</div>${tag ? projectTag(e) : ''}${side}</li>`;
}

// Links open the page they point to, so editing gets its own button. Only
// http(s) addresses ever become links.
export function linkRow(e, { tag = true } = {}) {
  const url = safeUrl(e.extra?.url);
  if (!url) return noteRow(e, { tag, under: e.extra?.url || 'No address' });
  return `<li class="row" data-id="${esc(e.id)}"><div class="what"><a class="ttl" href="${esc(url)}" target="_blank" rel="noopener">${esc(e.title)}</a><span class="when">${esc(hostOf(url))}</span></div>${tag ? projectTag(e) : ''}<button type="button" class="lnk edge" data-do="open" aria-label="Edit ${esc(e.title)}">Edit</button></li>`;
}

// ---- folded sections ----

const unfolded = new Set();

export function fold(key, label, count, html) {
  if (!count) return '';
  const open = unfolded.has(key);
  return `<button type="button" class="fold" data-do="fold" data-k="${key}" aria-expanded="${open}">${ICON.chevron}${label}<span>${count}</span></button>${open ? html : ''}`;
}

export const toggleFold = (key) => (unfolded.delete(key) || unfolded.add(key));
