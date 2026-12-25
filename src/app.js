// The shell: which page is showing, the add box, search, clicks, keys and
// drags, and keeping GitHub up to date.
import { store } from './store.js';
import { sync } from './github.js';
import { esc, cap, clock, relDay, fullDay, todayKey, addDays, addMonths, weekend, nextMonday } from './utils.js';
import { repeatLabel } from './models.js';
import { parseLine } from './parse.js';
import { dayOf, isItem, isOpen, itemsOn, lateItems, moveTo, projectNames, matchProject, inProject, slug } from './plan.js';
import {
  $, $$, actions, act, undo, openDialog, closeDialog, finishDialog, closeButton,
  projectClass, projectHref, currentProjects, toggleFold,
} from './ui.js';
import { openEditor, editorInput, editorLeaving, editorLost, setDayInEditor, moveChips } from './editor.js';
import { today, upcoming, month, byProject, project, calendar } from './views/plan.js';
import { habits, addHabit } from './views/habits.js';
import { notebook, pageList, pageOf, addToPage, saveText } from './views/notebook.js';
import { settings, connect, importFile } from './views/settings.js';

const PAGES = { today, upcoming, calendar: month, tasks: byProject, project, habits, notebook, settings };

// Addresses from the old layout still work.
const MOVED = {
  dashboard: 'today', focus: 'today', goals: 'notebook/goals', journal: 'notebook/journal', reading: 'notebook/reading',
  finance: 'notebook/money', bookmarks: 'notebook/links', contacts: 'notebook/people', trips: 'notebook/trips',
};

const main = $('#main');
const add = $('#add');
const line = $('#line');
const dialog = $('#dialog');

// ---- pages ----

function here() {
  const [page, ...rest] = (location.hash.replace(/^#\/?/, '') || 'today').split('/');
  let arg = rest.join('/');
  try { arg = decodeURIComponent(arg); } catch { /* leave a damaged address as it is */ }
  return Object.hasOwn(PAGES, page) ? [page, arg] : ['today', ''];
}

// Redrawing must not disturb someone who is typing: note what's in the boxes
// and which control has focus, and put both back afterwards.
function remembering(redraw) {
  const boxes = $$('input[id], textarea[id]', main)
    .filter((el) => el.type !== 'file' && (el === document.activeElement || (!el.dataset.save && el.value !== el.defaultValue)))
    .map((el) => [el.id, el.value, el.selectionStart, el.selectionEnd]);
  const focused = main.contains(document.activeElement) ? document.activeElement : null;
  const { do: action, day, k, step } = focused?.dataset || {};
  const id = focused?.closest('[data-id]')?.dataset.id;
  const focusId = focused?.id;
  redraw();
  for (const [boxId, value, from, to] of boxes) {
    const el = document.getElementById(boxId);
    if (!el) continue;
    el.value = value;
    if (boxId === focusId) {
      el.focus({ preventScroll: true });
      if (typeof from === 'number') el.setSelectionRange(from, to);
    }
  }
  if (focused && !focusId && action) {
    $$(`[data-do="${action}"]`, main).find((el) => el.dataset.day === day && el.dataset.k === k && el.dataset.step === step
      && el.closest('[data-id]')?.dataset.id === id)?.focus({ preventScroll: true });
  }
}

function draw() {
  const [page, arg] = here();
  main.innerHTML = PAGES[page](arg);
  $$('textarea', main).forEach(grow);
  drawSide(page, arg);
  if (!add.classList.contains('open')) hint();
}

function drawSide(page, arg) {
  const left = itemsOn(store.entities, todayKey()).filter((p) => isOpen(p.e)).length;
  $('#count').textContent = left || '';
  $('#books').innerHTML = `<h2><a href="#/notebook">Notebook</a></h2>${pageList().map(({ key, name }) => `<a href="#/notebook/${key}">${name}</a>`).join('')}`;
  const names = currentProjects();
  $('#projs').innerHTML = names.length ? `<h2>Projects</h2>${names.map((name) => {
    const open = store.all('task').filter((e) => isOpen(e) && inProject(e, name)).length;
    return `<a href="${esc(projectHref(name))}"><span class="pdot ${projectClass(name)}"></span><span class="pname">${esc(name)}</span><span class="n">${open || ''}</span></a>`;
  }).join('')}` : '';
  const place = { calendar: 'upcoming', tasks: 'upcoming', project: 'upcoming' }[page] || page;
  const exact = page === 'project' ? projectHref(arg) : `#/${page}/${arg}`;
  for (const a of $$('.side a')) {
    const href = a.getAttribute('href');
    // The four places also light up for the pages inside them. A project has
    // its own line in the sidebar, so Tasks only stands in for it on a phone.
    const on = href === exact || (href === `#/${place}` && !a.closest('h2'));
    a.toggleAttribute('data-inside', on && page === 'project' && href !== exact);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function go() {
  const [first] = location.hash.replace(/^#\/?/, '').split('/');
  if (MOVED[first]) {
    location.replace(`#/${MOVED[first]}`);
    return;
  }
  draw();
  scrollTo(0, 0);
}

actions.redraw = () => remembering(draw);

store.subscribe((changes) => {
  for (const change of changes) if (change.verb !== 'merge') sync.noteChange(change);
  if (changes.some((c) => !c.quiet)) remembering(draw);
  if (editorLost()) closeDialog();
  if (sorting) sorter(); // the list shrinks as things are dealt with, and undo brings them back
});

// Boxes grow with their text where the browser can't do it alone.
function grow(el) {
  if (CSS.supports('field-sizing', 'content')) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

// ---- the add box ----

const skip = new Set();
let picked = null;   // a day chosen by tapping: 'YYYY-MM-DD', '' for no date, or null
let asEvent = false;

function usualDay() {
  const [page] = here();
  if (page === 'calendar') return calendar.day;
  return page === 'tasks' || page === 'project' ? '' : todayKey();
}

function read() {
  const found = parseLine(line.value, { skip });
  const names = projectNames(store.entities);
  const [page, arg] = here();
  let name = found.project ? matchProject(names, cap(found.project.replace(/-+/g, ' '))) : null;
  if (!name && page === 'project' && !skip.has('project')) name = names.find((n) => slug(n) === arg) || null;
  const repeatStart = found.repeat ? todayKey() : '';
  return { ...found, project: name, day: found.date || (picked ?? usualDay()) || repeatStart || (found.time ? todayKey() : '') };
}

function hint() {
  const found = read();
  const got = [
    found.date && ['date', fullDay(found.date)], found.time && ['time', clock(found.time)],
    found.repeat && ['repeat', repeatLabel(found.repeat)], found.project && ['project', found.project], found.star && ['star', 'important'],
  ].filter(Boolean);
  const days = [['today', todayKey()], ['tomorrow', addDays(todayKey(), 1)], ['weekend', weekend()], ['no date', '']]
    .filter(([, day], i, list) => list.findIndex((x) => x[1] === day) === i);
  $('#hint').innerHTML = `${line.value ? '' : '<span class="eg">Try “call landlord mon 3pm #admin”</span>'}
    ${got.map(([key, label]) => `<button type="button" class="chip got" data-skip="${key}" aria-label="Ignore ${esc(label)}">${esc(label)} ×</button>`).join('')}
    ${found.date ? '' : days.map(([label, day]) => `<button type="button" class="chip ${found.day === day ? 'on' : ''}" data-pick="${day}" aria-pressed="${found.day === day}">${label}</button>`).join('')}
    <button type="button" class="chip ${asEvent ? 'on' : ''}" data-event aria-pressed="${asEvent}">event</button>`;
}

function openAdd(day = null) {
  picked = day;
  add.classList.add('open');
  line.focus({ preventScroll: true });
  hint();
}

function shutAdd() {
  add.classList.remove('open');
}

function clearAdd() {
  line.value = '';
  skip.clear();
}

add.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const { title, day, time, repeat, project: name, star } = read();
  if (!title) return line.focus({ preventScroll: true });
  const type = asEvent ? 'event' : 'task';
  const item = {
    type, title: cap(title), project: name, priority: star && !asEvent ? 'high' : null, extra: repeat ? { recurrence: repeat } : {},
  };
  act(`Added to ${day ? relDay(day) : 'No date yet'}`, () => store.add({ ...item, ...moveTo({ type }, day || null, time || '') }));
  clearAdd(); // stays open for the next one
  line.focus({ preventScroll: true });
  return hint();
});
$('#hint').addEventListener('pointerdown', (ev) => ev.preventDefault()); // keep the keyboard up
$('#hint').addEventListener('click', (ev) => {
  const chip = ev.target.closest('button');
  if (!chip) return;
  if (chip.dataset.skip) skip.add(chip.dataset.skip);
  else if (chip.dataset.pick !== undefined) picked = chip.dataset.pick;
  else asEvent = !asEvent;
  hint();
  line.focus({ preventScroll: true });
});
line.addEventListener('input', () => {
  if (!line.value) skip.clear();
  hint();
});
$('#plus').onclick = () => openAdd();
document.addEventListener('pointerdown', (ev) => {
  // Closing keeps whatever was typed, ready for next time.
  if (add.classList.contains('open') && !ev.target.closest('#add, #plus, #toast, [data-do="add"]')) shutAdd();
});

// ---- search ----

function openSearch() {
  openDialog(`<div class="dh"><label class="sr" for="q">Search</label><input class="big" id="q" enterkeyhint="search" data-first placeholder="Find anything" autocomplete="off">${closeButton}</div><ul id="found"></ul>`);
  search('');
}

const WHERE = { event: 'event', habit: 'habit', goal: 'goal', journal: 'journal', reading: 'reading', bookmark: 'link', finance: 'money', contact: 'person', trip: 'trip' };

function search(text) {
  const q = text.trim().toLowerCase();
  const names = projectNames(store.entities).map((n) => ({ label: n, note: 'project', to: projectHref(n), at: n }));
  const pages = pageList().map((p) => ({ label: p.name, note: 'page', to: `#/notebook/${p.key}`, at: p.name }));
  const items = store.entities.map((e) => ({
    id: e.id,
    label: e.type === 'journal' ? (e.notes || e.title).slice(0, 80) : e.title,
    note: e.type === 'task' ? (!isOpen(e) ? 'done' : dayOf(e) ? relDay(dayOf(e)) : 'no date') : WHERE[e.type] || '',
    at: [e.title, e.notes, e.project, e.extra?.url, e.extra?.author, ...Object.values(e.extra?.review || {}), ...(e.tags || [])].join(' '),
    open: isOpen(e),
  })).sort((a, b) => b.open - a.open);
  const found = (q ? [...items, ...names, ...pages] : [...pages, ...names]).filter((x) => x.at.toLowerCase().includes(q)).slice(0, 12);
  $('#found').innerHTML = found.map((x) => `<li class="row"><button type="button" class="ttl" data-do="goto" data-to="${esc(x.to || '')}" data-found="${esc(x.id || '')}">${esc(x.label)}</button><span class="aside">${esc(x.note)}</span></li>`).join('') || '<li class="note">Nothing matches.</li>';
}
$('#find').onclick = openSearch;
$('#find2').onclick = openSearch;

// ---- what buttons do ----

const itemOf = (el) => store.get(el.closest('[data-id]')?.dataset.id);

function moveItem(e, day) {
  act(day ? `Moved to ${relDay(day)}` : 'Date cleared', () => store.update(e.id, moveTo(e, day || null)));
}

let moving = null;   // the item in the small "move" dialog
let sorting = false; // whether the "carried over" list is open

function sorter() {
  const list = lateItems(store.entities);
  if (!list.length) {
    if (dialog.open) closeDialog();
    return;
  }
  const chip = (label, day) => `<button type="button" class="chip" data-do="put" data-day="${day}">${label}</button>`;
  openDialog(`<div class="dh"><h1>${list.length === 1 ? '1 thing' : `${list.length} things`} carried over</h1>${closeButton}</div><p class="sub">Decide once, then they stop following you around.</p>
    ${list.map((e) => `<div class="sort" data-id="${esc(e.id)}">${esc(e.title)} <span class="cue">from ${relDay(dayOf(e))}</span><div class="opts">${chip('Today', todayKey())}${chip('Next week', nextMonday())}${chip('No date', '')}<button type="button" class="chip" data-do="drop">Drop</button></div></div>`).join('')}
    <p class="end"><button type="button" class="stampbtn" data-do="fresh">Start fresh: clear all the dates</button></p>`, { onClose: () => { sorting = false; } });
  sorting = true;
}

Object.assign(actions, {
  check(el) {
    const e = itemOf(el);
    let next = null;
    const said = () => (isOpen(e) ? 'Back on the list' : next ? `Done. Next one ${relDay(dayOf(next))}` : 'Crossed off');
    act(said, () => { next = store.toggleComplete(e.id); });
  },
  open(el) {
    const e = itemOf(el);
    if (e) openEditor(e);
  },
  move(el) {
    moving = itemOf(el).id;
    const e = store.get(moving);
    openDialog(`<div class="dh"><h1>Move “${esc(e.title)}”</h1>${closeButton}</div>${moveChips(e)}<div class="fld"><label for="mvd">Or pick</label><input id="mvd" type="date" value="${dayOf(e)}"></div>`,
      { onClose: () => { moving = null; } });
  },
  setday(el) {
    if (setDayInEditor(el.dataset.day)) return;
    const e = store.get(moving);
    closeDialog();
    if (e) moveItem(e, el.dataset.day);
  },
  put(el) {
    moveItem(itemOf(el), el.dataset.day);
  },
  drop(el) {
    const { id } = itemOf(el);
    act('Dropped', () => store.remove(id));
  },
  fresh() {
    const list = lateItems(store.entities);
    closeDialog();
    act('Fresh page. They’re under No date yet', () => list.forEach((e) => store.update(e.id, moveTo(e, null))));
  },
  sort: sorter,
  close: closeDialog,
  add: (el) => openAdd(el.dataset.day),
  fold(el) {
    toggleFold(el.dataset.k);
    actions.redraw();
  },
  day(el) {
    calendar.day = el.dataset.day;
    calendar.month = calendar.day.slice(0, 7);
    actions.redraw();
  },
  month(el) {
    calendar.month = addMonths(`${calendar.month}-01`, Number(el.dataset.n)).slice(0, 7);
    actions.redraw();
  },
  thismonth() {
    calendar.day = todayKey();
    calendar.month = calendar.day.slice(0, 7);
    actions.redraw();
  },
  goto(el) {
    const e = store.get(el.dataset.found);
    if (e) {
      if (!isItem(e) && pageOf(e.type)) location.hash = `#/notebook/${pageOf(e.type)}`;
      if (e.type === 'habit') location.hash = '#/habits';
      openEditor(e);
      return;
    }
    closeDialog();
    location.hash = el.dataset.to;
  },
});

let pressed = null; // so that dragging out of a text box doesn't count as a tap outside
document.addEventListener('pointerdown', (ev) => { pressed = ev.target; });
document.addEventListener('click', (ev) => {
  if (ev.target === dialog) return pressed === dialog ? closeDialog() : undefined;
  if (ev.target.closest('a[href]')) return undefined;
  const el = ev.target.closest('[data-do]');
  return el ? actions[el.dataset.do]?.(el) : undefined;
});

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  document.body.append($('#toast'));
  finishDialog();
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.tagName === 'TEXTAREA') grow(el);
  if (el.id === 'q') search(el.value);
  else if (el.dataset.save) saveText(el);
  else if (el.id === 'mvd') {
    if (el.value < '2000') return; // still typing the year
    const e = store.get(moving);
    closeDialog();
    if (e) moveItem(e, el.value);
  } else editorInput(el);
});

document.addEventListener('change', (ev) => {
  if (ev.target.id === 's-import') importFile(ev.target);
  else editorInput(ev.target, { leaving: true });
});

const FORMS = { habit: addHabit, github: connect };
document.addEventListener('submit', (ev) => {
  const { form } = ev.target.dataset;
  if (!form) return;
  ev.preventDefault();
  (FORMS[form] || addToPage)(ev.target);
  if (form !== 'github') $('[data-first]', main)?.focus();
});

// ---- keys ----

const PLACES = { 1: 'today', 2: 'upcoming', 3: 'habits', 4: 'notebook' };

document.addEventListener('keydown', (ev) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName);
  if (ev.key === 'Enter' && ev.target.id === 'e-title') {
    ev.preventDefault();
    closeDialog();
  } else if (ev.key === 'Enter' && ev.target.id === 'q') {
    ev.preventDefault();
    $('#found .ttl')?.click();
  } else if (ev.key === 'Enter' && ev.target.dataset.col && ev.target.type !== 'checkbox') {
    ev.preventDefault();
    actions.addline($('[data-do=addline]', ev.target.closest('[data-list]')));
  } else if (ev.key === 'Escape' && !dialog.open && add.classList.contains('open')) {
    shutAdd();
    line.blur();
  } else if (typing || dialog.open || ev.altKey) {
    // leave the key to whatever has focus
  } else if (ev.metaKey || ev.ctrlKey) {
    if (ev.key.toLowerCase() !== 'z' || ev.shiftKey) return;
    ev.preventDefault();
    undo();
  } else if (ev.key === 'n') {
    // On a page with its own add line (habits, reading, …) that's the one.
    ev.preventDefault();
    const own = $('[data-first]', main);
    if (own) own.focus();
    else openAdd();
  } else if (ev.key === '/') {
    ev.preventDefault();
    openSearch();
  } else if (PLACES[ev.key]) {
    location.hash = `#/${PLACES[ev.key]}`;
  }
});

// ---- dragging a task to another day ----

let dragging = null;
const clearDrop = (except) => $$('.drop').forEach((el) => el !== except && el.classList.remove('drop'));

document.addEventListener('dragstart', (ev) => {
  const el = ev.target.closest?.('.row[draggable]');
  if (!el) return;
  dragging = el.dataset.id;
  ev.dataTransfer.effectAllowed = 'move';
  ev.dataTransfer.setData('text/plain', $('.ttl', el).textContent);
});
document.addEventListener('dragover', (ev) => {
  const place = ev.target.closest?.('[data-drop]');
  clearDrop(place);
  if (!dragging || !place) return;
  ev.preventDefault();
  place.classList.add('drop');
});
document.addEventListener('drop', (ev) => {
  const place = ev.target.closest?.('[data-drop]');
  const e = store.get(dragging);
  if (!e || !place) return;
  ev.preventDefault();
  if (dayOf(e) !== place.dataset.drop) moveItem(e, place.dataset.drop);
});
document.addEventListener('dragend', () => {
  dragging = null;
  clearDrop();
});

// ---- keeping up to date ----

const MESSAGE = {
  local: () => 'Saved on this device only. Connect GitHub to keep a copy.',
  offline: () => 'Offline. Changes are saved here and will go up later.',
  error: (detail) => `Not saved to GitHub yet. ${detail}.`,
};
sync.onStatus((status, detail) => {
  // Quiet while things work; a line at the top when they don't.
  const strip = $('#sync');
  strip.hidden = !MESSAGE[status];
  strip.textContent = MESSAGE[status]?.(detail) || '';
});

let shownDay = todayKey();
function newDay() {
  if (shownDay === todayKey()) return;
  if (calendar.day === shownDay) {
    calendar.day = todayKey();
    calendar.month = calendar.day.slice(0, 7);
  }
  shownDay = todayKey();
  remembering(draw);
}
setInterval(newDay, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    editorLeaving();
    if (sync.dirty) sync.flush();
    return;
  }
  newDay();
  sync.refresh();
});
window.addEventListener('focus', () => sync.refresh());
window.addEventListener('pagehide', () => {
  editorLeaving();
  if (sync.dirty) sync.flush();
});

// On phones the keyboard covers the bottom of the page; lift the add box.
window.visualViewport?.addEventListener('resize', () => {
  const covered = Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop);
  document.documentElement.style.setProperty('--keyboard', `${covered}px`);
});

// ---- start ----

window.addEventListener('hashchange', go);
go();
if (sync.configured()) sync.pull();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
