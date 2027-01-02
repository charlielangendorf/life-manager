// Pieces every page shares: the dialog, the undo message, rows and lists.
// Clicks are handled in one place (app.js): an element with data-do="move"
// runs actions.move, wherever it is.
import { store, loadSettings, saveSettings } from './store.js';
import { esc, cap, clock, relDay, shortDay, plural, timeOf, todayKey, nowKey, addDays, safeUrl, hostOf, dollars } from './utils.js';
import { repeatLabel } from './models.js';
import { dayOf, whenOf, deadlineOf, doneDay, isOpen, isPast, isStar, spanOf, itemsOn, byTime, projectNames, slug, inProject, inPlace } from './plan.js';
import { googleOn, calendars } from './google.js';
import { colorOf } from './colors.js';
import { duesOn } from './dues.js';
import { startDay } from './ahead.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const wide = matchMedia('(min-width: 861px)'); // there's room for the sidebar

export const actions = {};

// The page and whatever follows it in the address, as in #/project/admin.
export function route() {
  const [page, ...rest] = (location.hash.replace(/^#\/?/, '') || 'today').split('/');
  let arg = rest.join('/');
  try { arg = decodeURIComponent(arg); } catch { /* leave a damaged address as it is */ }
  return [page, arg];
}

// ---- icons ----

const svg = (size, body, width = 1.8) => `<svg width="${size}" height="${size}" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const ICON = {
  calendar: svg(18, '<rect x="3" y="4" width="16" height="15" rx="3"/><path d="M3 9h16M7.5 2v4M14.5 2v4"/>'),
  flag: svg(13, '<path d="M5 20V3M5 4h12l-3 4.5 3 4.5H5"/>', 2.2),
  repeat: svg(18, '<path d="M4 11a7 7 0 0 1 12-5l2 2M18 4v4h-4M18 11a7 7 0 0 1-12 5l-2-2M4 18v-4h4"/>'),
  card: svg(15, '<rect x="2" y="4.5" width="18" height="13" rx="2.5"/><path d="M2 9.5h18"/>', 2),
  close: svg(18, '<path d="M5 5l12 12M17 5L5 17"/>', 2),
  plus: svg(22, '<circle cx="11" cy="11" r="9.4"/><path d="M11 7v8M7 11h8"/>', 1.6),
  up: svg(18, '<path d="M5 13.5l6-6 6 6"/>', 2),
  down: svg(18, '<path d="M5 8.5l6 6 6-6"/>', 2),
  grip: '<svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor" aria-hidden="true"><path d="M6 3.5h.01M12 3.5h.01M6 11h.01M12 11h.01M6 18.5h.01M12 18.5h.01" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/></svg>',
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
  else hideToast(); // an older message would offer to undo the wrong thing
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
  if (document.activeElement?.matches('[data-save], [data-change]')) document.activeElement.blur(); // or its text would go back in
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

// One line of a form.
export const field = (id, label, value, hint, type = 'text', fill = 'off') => `<div class="fld"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(hint)}" autocomplete="${fill}" autocapitalize="off" spellcheck="false"></div>`;

// ---- projects ----

// Its own colour if one was picked, or else the next of the first seven.
export const HUES = ['Clay', 'Sage', 'Rose', 'Sky', 'Lavender', 'Stone', 'Spruce', 'Indigo', 'Brick', 'Straw', 'Moss', 'Walnut'];

export function projectClass(name) {
  const picked = entryOf(name)?.extra?.color;
  if (HUES[picked]) return `k${Number(picked)}`;
  const at = projectNames(store.entities).findIndex((n) => slug(n) === slug(name));
  return `k${Math.max(0, at) % 7}`;
}

// The project whose page this is, or ''.
export function projectHere() {
  const [page, arg] = route();
  return page === 'project' ? projectNames(store.entities).find((n) => slug(n) === arg) || '' : '';
}

export const projectHref = (name) => `#/project/${encodeURIComponent(slug(name))}`;

// A project's own entry, if it has one, and the headings kept in it.
export const entryOf = (name) => store.all('project').find((p) => slug(p.title) === slug(name));
export const sectionsOf = (name) => (name && entryOf(name)?.extra?.sections) || [];
// What the tasks that aren't under a heading are listed under.
export const tasksTitle = (name) => (name && entryOf(name)?.extra?.tasksTitle) || 'Tasks';
export function ensureProject(name, { onlyNew = false } = {}) {
  if (onlyNew && projectNames(store.entities).some((n) => slug(n) === slug(name))) return entryOf(name);
  return entryOf(name) || store.add({ type: 'project', title: name });
}

// The id of the entry that holds the order projects were put in.
export const ORDER = 'project-order';
export const orderOf = () => store.get(ORDER)?.extra?.list || [];

// A finished project can be put away: it's off every list until it's brought
// back, by hand or by adding something to it.
export const isAway = (name) => Boolean(entryOf(name)?.extra?.away);
export const awayProjects = () => projectNames(store.entities).filter(isAway);
export function wake(name) {
  const entry = name && entryOf(name);
  if (entry?.extra?.away) store.update(entry.id, { extra: { ...entry.extra, away: null } });
}

// Projects worth listing: added by hand, something open, or finished in the last month.
export function currentProjects() {
  const recent = addDays(todayKey(), -30);
  return inPlace(projectNames(store.entities)
    .filter((name) => !isAway(name) && (entryOf(name) || store.entities.some((e) => inProject(e, name) && (doneDay(e) >= recent || (isOpen(e) && !isPast(e)))))), orderOf());
}

// The class for a color picked for one event, if there is one.
export function tintClass(p) {
  const n = p.e.type === 'event' ? colorOf(p) : null;
  return HUES[n] ? `k${n}` : '';
}
const eventIcon = (p) => `<span class="dot ${tintClass(p) && `tinted ${tintClass(p)}`}">${ICON.calendar}</span>`;

export const projectTag = (e) => (e.project
  ? `<a class="pj ${projectClass(e.project)}" href="${esc(projectHref(e.project))}">${esc(e.project)}</a>` : '');

// ---- rows ----

function whenText(e, { day, start = day }) {
  const open = isOpen(e);
  const time = timeOf(whenOf(e));
  const on = open ? dayOf(e) : doneDay(e);
  return cap([
    !day && on ? relDay(on) : '',
    open && time && start === day ? clock(time) : '',
    spanOf(e) ? `until ${shortDay(addDays(start || dayOf(e), spanOf(e)))}` : '',
    open ? repeatLabel(e.extra?.recurrence) : '',
  ].filter(Boolean).join(', '));
}

function deadline(e) {
  const at = deadlineOf(e);
  const day = at.slice(0, 10);
  const today = todayKey();
  const tight = day <= today || day < dayOf(e); // here already, or planned too late to make it
  const time = timeOf(at) ? `, ${clock(timeOf(at))}` : '';
  return `<span class="when ${tight ? 'late' : ''}">${ICON.flag}${day < today ? 'Was due' : 'Due'} ${esc(relDay(day) + time)}</span>`;
}

// Which tasks have their subtasks showing. Kept on this device, so they stay
// open from one visit to the next.
const showing = () => loadSettings().subtasks || [];
export function showSubtasks(id, on = !showing().includes(id)) {
  const others = showing().filter((x) => x !== id && store.get(x)); // forgetting deleted ones
  saveSettings({ subtasks: on ? [...others, id] : others });
}
export const showsSubtasks = (id) => showing().includes(id);

// How many are done, which opens the list of them under the task.
function subtasks(e) {
  const list = e.extra?.subtasks || [];
  if (!list.length) return { count: '', names: '' };
  const open = showsSubtasks(e.id);
  return {
    count: `<button type="button" class="when subs" data-do="subtasks" aria-expanded="${open}">${ICON.chevron}${list.filter((s) => s.done).length} of ${plural(list.length, 'subtask')}</button>`,
    names: open ? `<ul class="nest">${list.map((s) => `<li class="${s.done ? 'done' : ''}"><button type="button" class="box" data-do="step" data-step="${esc(s.id)}" aria-pressed="${Boolean(s.done)}" aria-label="Cross off ${esc(s.title)}"></button><span class="ttl">${esc(s.title)}</span></li>`).join('')}</ul>` : '',
  };
}

// One task or event. `day` is the day whose list it's in, so the date isn't
// repeated there. A ghost is a coming repeat, which can't be crossed off yet.
// `soon` is for Coming up, which says when to start and has a + to do it today;
// `next` marks a project's next step, and `side` is ready-made markup for the end.
export function row(e, { day = '', start, ghost = false, tag = true, due = false, soon = false, next = false, side = '' } = {}) {
  if (e.type === 'due') return dueRow(e, day);
  const open = isOpen(e);
  const event = e.type === 'event';
  const late = open && !event && dayOf(e) && dayOf(e) < todayKey() && !day;
  // Here for its deadline: say which day it's planned for instead.
  const when = due || soon ? (dayOf(e) && `Planned for ${relDay(dayOf(e))}`) : whenText(e, { day, start });
  const title = esc(e.title);
  const movable = open && !ghost;
  let box = `<button type="button" class="box ${isStar(e) ? 'star' : ''}" data-do="check" aria-pressed="${!open}" aria-label="Cross off ${title}${isStar(e) ? ', important' : ''}"></button>`;
  if (event) box = eventIcon({ e, start: start || dayOf(e) });
  else if (ghost) box = `<span class="dot">${ICON.repeat}</span>`;
  let under = '';
  if (when) {
    under = movable
      ? `<button type="button" class="when ${late ? 'late' : ''}" data-do="move" aria-label="Move ${title}, now ${esc(when)}">${esc(when)}</button>`
      : `<span class="when">${esc(when)}</span>`;
  }
  if (open && deadlineOf(e)) under = soon ? deadline(e) + under : under + deadline(e);
  // Anything due in the next three days plainly has to be started now.
  if (soon && !dayOf(e) && deadlineOf(e).slice(0, 10) > addDays(todayKey(), 3)) under += `<span class="when">Start ${esc(startDay(e) <= todayKey() ? 'today' : relDay(startDay(e)))}</span>`;
  if (open && e.extra?.canvas?.gone) under += '<span class="when late">No longer on Canvas</span>';
  if (next) under = `<span class="when next">Next step</span>${under}`;
  const { count, names } = movable ? subtasks(e) : { count: '', names: '' };
  return `<li class="row ${open ? '' : 'done'} ${ghost ? 'ghost' : ''}" data-do="open" data-id="${esc(e.id)}" ${movable ? 'draggable="true"' : ''}>
    ${box}<div class="what"><button type="button" class="ttl" data-do="open">${title}</button>${under}${count}</div>
    ${movable && !soon ? `<button type="button" class="mv" data-do="move" aria-label="Move ${title} to another day" title="Move to another day">${ICON.calendar}</button>` : ''}
    ${tag ? projectTag(e) : ''}${soon ? takeButton(e) : side}${names}</li>`;
}

export const takeButton = (e) => `<button type="button" class="take" data-do="take" aria-label="Do ${esc(e.title)} today" title="Do it today">${ICON.plus}</button>`;

// A bill or a card on the day it's due. Crossing it off means it's paid.
function dueRow({ id, title, status, due }, day) {
  const paid = status === 'done';
  const cost = Number(due.amount) ? dollars(due.amount) : '';
  const when = paid ? 'paid' : due.date > day ? `due ${relDay(due.date)}` : 'due';
  return `<li class="row ${paid ? 'done' : ''}" data-do="${due.card ? 'balances' : 'open'}" data-id="${esc(id)}">
    <button type="button" class="box" data-do="paid" data-k="${esc(due.key)}" aria-pressed="${paid}" aria-label="Mark ${esc(title)} as paid"></button><div class="what"><button type="button" class="ttl" data-do="${due.card ? 'balances' : 'open'}">${esc(title)}</button><span class="when">${esc(cap(`${cost} ${when}`.trim()))}</span></div>
    <span class="aside">${due.card ? 'Card' : 'Bill'}</span></li>`;
}

export const rows = (list, options = {}) => (list.length ? `<ul>${list.map((e) => row(e, options)).join('')}</ul>` : '');

// An event from Google Calendar. Tapping it shows it in full, with its color and
// a link to that day over there, the only place the rest of it can be changed.
export const googleLink = (day) => `https://calendar.google.com/calendar/r/day/${day.replace(/-0?/g, '/')}`;
export const googleDoes = (e, day) => `data-do="gevent" data-day="${day}" data-k="${googleOn(day).findIndex((g) => g.e === e)}"`;

export function googleTime(e, { day, start }) {
  const { end } = e.google;
  const last = e.dueDate || start;
  if (!timeOf(e.date)) return e.dueDate ? `All day, until ${relDay(last)}` : 'All day';
  if (!e.dueDate) return clock(timeOf(e.date)) + (end > e.date ? ` to ${clock(timeOf(end))}` : '');
  if (day === start) return `${clock(timeOf(e.date))}, until ${relDay(last)}`;
  return day === last && timeOf(end) !== '00:00' ? `Until ${clock(timeOf(end))}` : 'All day';
}

function googleRow(e, { day, start }) {
  const { end, where, cal } = e.google;
  const when = googleTime(e, { day, start });
  const over = end <= nowKey();
  return `<li class="row ${over ? 'ghost' : ''}" ${googleDoes(e, day)}>${eventIcon({ e, start })}<div class="what"><button type="button" class="ttl" ${googleDoes(e, day)}>${esc(e.title)}</button><span class="when">${esc([when, where].filter(Boolean).join(', '))}</span></div>
    ${calendars().length > 1 ? `<span class="aside">${esc(cal.name)}</span>` : ''}</li>`;
}

// Everything on one day: the planner's own items, Google's events and what has
// to be paid. `soon` adds what's due in the next few days, for Today.
export const onDay = (day, soon) => [...itemsOn(store.entities, day), ...googleOn(day), ...duesOn(day, soon)].sort(byTime);
export const finished = (p) => !p.e.google && !isOpen(p.e);
// Whole-day ones, like a holiday, share one quiet line instead of a row each.
// What's crossed off is left to doneFold.
export const dayRows = (day, soon) => {
  const list = onDay(day, soon).filter((p) => !finished(p));
  const whole = list.filter((p) => p.e.google && !timeOf(p.e.date));
  const rest = list.filter((p) => !whole.includes(p));
  return (whole.length ? `<p class="whole">All day: ${whole.map((p) => `<button type="button" ${googleDoes(p.e, day)}>${esc(p.e.title)}</button>`).join(', ')}</p>` : '')
    + (rest.length ? `<ul>${rest.map((p) => (p.e.google ? googleRow(p.e, p) : row(p.e, p))).join('')}</ul>` : '');
};

// The round + that adds a task, and the place the add box opens in. `at` ties
// the two together ('' lets the box float); the rest is what a task added there
// gets. `main` marks the one that the N key and the sidebar's button stand for.
export const addPlus = ({ at = '', day = '', project = '', section = '' }, label, { main = false, does = 'add' } = {}) => `<button type="button" class="icon plus" data-do="${does}" data-at="${esc(at)}" data-day="${day}" data-project="${esc(project)}" data-section="${esc(section)}" ${main ? 'data-main' : ''} aria-label="${esc(label)}" title="${esc(label)}">${ICON.plus}</button>`;
export const addSpot = (at) => `<div class="spot" data-spot="${esc(at)}"></div>`;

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

// Finished things take one short line until they're asked for.
export const doneFold = (list, options) => fold('done', 'Crossed off', list.length, `<div class="tight">${rows(list, options)}</div>`);
export const doneOn = (day, soon) => doneFold(onDay(day, soon).filter(finished).map((p) => p.e), { day });

export const toggleFold = (key) => (unfolded.delete(key) || unfolded.add(key));
