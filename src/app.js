// The shell: which page is showing, search, clicks, keys and drags, and keeping
// GitHub up to date.
import { store } from './store.js';
import { sync } from './github.js';
import { onGoogle, findGoogle } from './google.js';
import { esc, relDay, todayKey, nextMonday } from './utils.js';
import { dayOf, deadlineOf, isItem, isPaper, isOpen, itemsOn, lateItems, moveTo, projectNames, inProject } from './plan.js';
import {
  $, $$, actions, act, undo, toast, openDialog, closeDialog, finishDialog, closeButton,
  route, projectClass, projectHref, currentProjects, toggleFold, showSubtasks, showsSubtasks,
} from './ui.js';
import { openEditor, editorInput, editorLeaving, editorLost, setDayInEditor, moveChips } from './editor.js';
import { keepPad, savePad } from './pad.js';
import { openAdd, liftAdd, settleAdd, escapeAdd, dueWords } from './addbox.js';
import { isStale } from './ahead.js';
import { nameGiven, moveInto, addItem, addDate } from './projects.js';
import { today, upcoming, byProject } from './views/plan.js';
import { project, stopEditing } from './views/project.js';
import { calendarPage, calendar, moveNow } from './views/calendar.js';
import { habits, addHabit } from './views/habits.js';
import { notebook, pageList, pageOf, addToPage, saveText } from './views/notebook.js';
import { closeMoneyAdd } from './views/money.js';
import { forgetDraft } from './views/week.js';
import { takeAssignments, saveCourses } from './courses.js';
import { settings, connect, logIn, importFile } from './views/settings.js';
import { loginReady } from './login.js';
import { onBank } from './bank.js';
import { deviceHas } from './lock.js';
import { takeBalances, watchBank, lockMoney, unlockMoney, saveBankPicks } from './views/banks.js';

const PAGES = { today, upcoming, calendar: calendarPage, tasks: byProject, project, habits, notebook, settings };

// Addresses from the old layout still work.
const MOVED = {
  dashboard: 'today', focus: 'today', goals: 'notebook/goals', journal: 'notebook/journal', reading: 'notebook/reading',
  finance: 'notebook/money', bookmarks: 'notebook/links', contacts: 'notebook/people', trips: 'notebook/trips',
};

const main = $('#main');
const dialog = $('#dialog');

// ---- pages ----

function here() {
  const [page, arg] = route();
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
  const putBack = keepPad(focused);
  const label = (el) => $('summary', el).textContent;
  const folds = new Map($$('details', main).map((el) => [label(el), el.open]));
  redraw();
  putBack();
  for (const el of $$('details', main)) el.open = folds.get(label(el)) ?? el.open;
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
  liftAdd();
  main.innerHTML = PAGES[page](arg);
  settleAdd();
  moveNow();
  $$('textarea', main).forEach(grow);
  drawSide(page, arg);
}

function drawSide(page, arg) {
  const left = itemsOn(store.entities, todayKey()).filter((p) => isOpen(p.e)).length;
  $('#count').textContent = left || '';
  $('#books').innerHTML = `<h2><a href="#/notebook">Notebook</a></h2>${pageList().map(({ key, name }) => `<a href="#/notebook/${key}">${name}</a>`).join('')}`;
  const names = currentProjects();
  $('#projs').innerHTML = `<h2>Projects<button type="button" class="plus" data-do="newproject" aria-label="Add project" title="Add project">+</button></h2>${names.map((name) => {
    const open = store.all('task').filter((e) => isOpen(e) && !isStale(e) && inProject(e, name)).length;
    return `<a href="${esc(projectHref(name))}" data-name="${esc(name)}" draggable="false"><span class="pdot ${projectClass(name)}"></span><span class="pname">${esc(name)}</span><span class="n">${open || ''}</span></a>`;
  }).join('')}`;
  const place = { tasks: 'upcoming', project: 'upcoming' }[page] || page;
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
  stopEditing();
  closeMoneyAdd();
  forgetDraft();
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

onGoogle(() => remembering(draw));
sync.onCalendar = takeAssignments;
onBank(() => remembering(draw));
sync.onBank = takeBalances;
sync.onLock = () => toast('Money is locked on this device. Open it on the Money page');

// Boxes grow with their text where the browser can't do it alone.
function grow(el) {
  if (CSS.supports('field-sizing', 'content')) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

// ---- search ----

function openSearch() {
  openDialog(`<div class="dh"><label class="sr" for="q">Search</label><input class="big" id="q" enterkeyhint="search" data-first placeholder="Find anything" autocomplete="off">${closeButton}</div><ul id="found"></ul>`);
  search('');
}

const WHERE = { event: 'event', habit: 'habit', goal: 'goal', journal: 'journal', reading: 'reading', bookmark: 'link', finance: 'money', contact: 'person', trip: 'trip', note: 'notepad', checklist: 'checklist' };

function search(text) {
  const q = text.trim().toLowerCase();
  const names = projectNames(store.entities).map((n) => ({ label: n, note: 'project', to: projectHref(n), at: n }));
  const pages = pageList().map((p) => ({ label: p.name, note: 'page', to: `#/notebook/${p.key}`, at: p.name }));
  const items = store.entities.filter((e) => e.type !== 'project' && e.type !== 'order').map((e) => ({
    id: e.id,
    label: e.type === 'journal' ? (e.notes || e.title).slice(0, 80) : e.title,
    note: e.type === 'task' ? (!isOpen(e) ? 'done' : dayOf(e) ? relDay(dayOf(e)) : 'no date')
      : (WHERE[e.type] || '') + (isPaper(e) ? ` in ${e.project}` : ''),
    inside: [...(e.extra?.subtasks || []), ...(e.extra?.milestones || [])].map((s) => s.title || '').find((t) => q && t.toLowerCase().includes(q)),
    at: [e.title, e.notes, e.project, e.extra?.url, e.extra?.author, ...Object.values(e.extra?.review || {}), ...['items', 'subtasks', 'milestones'].flatMap((k) => e.extra?.[k] || []).map((i) => i.title), ...(e.tags || [])].join(' '),
    open: isOpen(e),
  })).sort((a, b) => b.open - a.open);
  const google = q ? findGoogle(q, todayKey()).map(({ e, day }) => ({ label: e.title, note: relDay(day), day, at: `${e.title} ${e.google.where}` })) : [];
  const found = (q ? [...items, ...names, ...pages, ...google] : [...pages, ...names]).filter((x) => x.at.toLowerCase().includes(q)).slice(0, 12);
  $('#found').innerHTML = found.map((x) => `<li class="row"><button type="button" class="ttl" data-do="goto" data-to="${esc(x.to || '')}" data-found="${esc(x.id || '')}" data-day="${x.day || ''}">${esc(x.label)}</button><span class="aside">${esc(x.inside && !x.label.toLowerCase().includes(q) ? x.inside : x.note)}</span></li>`).join('') || '<li class="note">Nothing matches.</li>';
}
$('#plus').onclick = () => openAdd();
$('#find').onclick = openSearch;
$('#find2').onclick = openSearch;

// ---- what buttons do ----

const itemOf = (el) => store.get(el.closest('[data-id]')?.dataset.id);

function moveItem(e, day) {
  act(day ? `Moved to ${relDay(day)}` : 'Date cleared', () => store.update(e.id, moveTo(e, day || null)));
}

// Go to a notepad or checklist on its project's page.
function showBlock(e) {
  const show = () => $(`[data-block="${CSS.escape(e.id)}"]`, main)?.scrollIntoView({ block: 'center' });
  const to = projectHref(e.project);
  if (location.hash === to) {
    show();
    return;
  }
  window.addEventListener('hashchange', show, { once: true }); // after the page itself is drawn
  location.hash = to;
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
  const from = (e) => [`from ${relDay(dayOf(e))}`, deadlineOf(e) && `due ${dueWords(deadlineOf(e))}`].filter(Boolean).join(', ');
  openDialog(`<div class="dh"><h1>${list.length} overdue</h1>${closeButton}</div><p class="sub">Cross off what’s done and pick a new day for the rest.</p>
    ${list.map((e) => `<div class="sort" data-id="${esc(e.id)}"><button type="button" class="box" data-do="check" aria-label="Cross off ${esc(e.title)}"></button><div class="what">${esc(e.title)} <span class="cue">${esc(from(e))}</span></div><div class="opts">${chip('Today', todayKey())}${chip('Next week', nextMonday())}${chip('No date', '')}<button type="button" class="chip" data-do="drop">Drop</button></div></div>`).join('')}
    <p class="end"><button type="button" class="stampbtn" data-do="fresh">Start fresh: clear all the dates</button></p>`, { onClose: () => { sorting = false; } });
  sorting = true;
}

Object.assign(actions, {
  check(el) {
    const e = itemOf(el);
    let next = null;
    const said = () => (isOpen(e) ? 'Back on the list' : next ? `Done. Next one ${relDay(dayOf(next))}` : 'Crossed off');
    act(said, () => { next = store.toggleComplete(e.id); });
    if (next && showsSubtasks(e.id)) { // the next one stays open too
      showSubtasks(next.id, true);
      actions.redraw();
    }
  },
  // One subtask, or one step of a goal.
  step(el) {
    const e = itemOf(el);
    const key = e.type === 'goal' ? 'milestones' : 'subtasks';
    const list = e.extra[key].map((s) => (s.id === el.dataset.step ? { ...s, done: !s.done } : s));
    act(el.getAttribute('aria-pressed') === 'true' ? 'Back on the list' : 'Crossed off', () => store.update(e.id, { extra: { ...e.extra, [key]: list } }));
  },
  subtasks(el) {
    showSubtasks(itemOf(el).id);
    actions.redraw();
  },
  open(el) {
    const e = itemOf(el);
    if (e) openEditor(e, el.closest('[data-drop]')?.dataset.drop);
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
  add: openAdd,
  fold(el) {
    toggleFold(el.dataset.k);
    actions.redraw();
  },
  goto(el) {
    const e = store.get(el.dataset.found);
    if (e && isPaper(e) && e.project) {
      closeDialog();
      showBlock(e);
      return;
    }
    if (e) {
      if (!isItem(e) && pageOf(e.type)) location.hash = `#/notebook/${pageOf(e.type)}`;
      if (e.type === 'habit') location.hash = '#/habits';
      openEditor(e);
      return;
    }
    closeDialog();
    if (el.dataset.day) {
      actions.day(el);
      location.hash = '#/calendar';
    } else location.hash = el.dataset.to;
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
  else if (el.dataset.save === 'note') savePad(el, ev);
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
  else if (ev.target.dataset.change) actions[ev.target.dataset.change](ev.target); // a number typed on the page
  else editorInput(ev.target, { leaving: true });
});

const FORMS = { habit: addHabit, github: connect, login: logIn, name: nameGiven, item: addItem, date: addDate, courses: saveCourses, lockmoney: lockMoney, unlock: unlockMoney, bankpicks: saveBankPicks };
document.addEventListener('submit', (ev) => {
  const { form } = ev.target.dataset;
  if (!form) return;
  ev.preventDefault();
  (FORMS[form] || addToPage)(ev.target);
  if (!['github', 'login', 'name', 'courses', 'lockmoney', 'unlock', 'bankpicks'].includes(form)) $('[data-first]', main)?.focus();
});

// ---- keys ----

const PLACES = { 1: 'today', 2: 'upcoming', 3: 'habits', 4: 'notebook' };

document.addEventListener('keydown', (ev) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) || ev.target.isContentEditable;
  if (ev.key === 'Enter' && ev.target.id === 'e-title') {
    ev.preventDefault();
    closeDialog();
  } else if (ev.key === 'Enter' && ev.target.dataset.change) {
    ev.target.blur(); // which saves it
  } else if (ev.key === 'Enter' && ev.target.id === 'q') {
    ev.preventDefault();
    $('#found .ttl')?.click();
  } else if (ev.key === 'Enter' && ev.target.dataset.col && ev.target.type !== 'checkbox') {
    ev.preventDefault();
    actions.addline($('[data-do=addline]', ev.target.closest('[data-list]')));
  } else if (ev.key === 'Escape' && !dialog.open && (escapeAdd() || closeMoneyAdd() || (!typing && stopEditing()))) {
    ev.preventDefault();
    actions.redraw();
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

// ---- dragging a task to another day, project or heading ----

let dragging = null;
const clearDrop = (except) => $$('.drop').forEach((el) => el !== except && el.classList.remove('drop'));

document.addEventListener('dragstart', (ev) => {
  const el = ev.target.closest?.('[data-id][draggable]');
  if (!el) return;
  dragging = el.dataset.id;
  ev.dataTransfer.effectAllowed = 'move';
  ev.dataTransfer.setData('text/plain', $('.ttl', el).textContent);
});
document.addEventListener('dragover', (ev) => {
  const place = ev.target.closest?.('[data-drop], [data-into]');
  clearDrop(place);
  if (!dragging || !place) return;
  ev.preventDefault();
  place.classList.add('drop');
});
document.addEventListener('drop', (ev) => {
  const place = ev.target.closest?.('[data-drop], [data-into]');
  const e = store.get(dragging);
  if (!e || !place) return;
  ev.preventDefault();
  if ('into' in place.dataset) moveInto(e, place.dataset.into, place.dataset.section);
  else if (dayOf(e) !== place.dataset.drop) moveItem(e, place.dataset.drop);
});
document.addEventListener('dragend', () => {
  dragging = null;
  clearDrop();
});

// ---- keeping up to date ----

const MESSAGE = {
  local: () => `Saved on this device only. ${loginReady() ? 'Sign in' : 'Connect GitHub'} to keep a copy.`,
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
  moveNow();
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
deviceHas().then((key) => key || remembering(draw)); // the browser may have thrown Money's key away
if (sync.configured()) sync.pull();
watchBank();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
