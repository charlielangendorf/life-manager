// The add box: one line that understands dates, times, projects, repeats,
// deadlines and "!", with a button for each part. On a computer it opens right
// where the new task will land. On a phone, or on a page without a list, it floats.
import { store } from './store.js';
import { esc, cap, clock, relDay, timeOf, todayKey, addDays, weekend, nextMonday } from './utils.js';
import { repeatLabel } from './models.js';
import { parseLine } from './parse.js';
import { moveTo, projectNames, matchProject, slug } from './plan.js';
import { $, act, route, projectClass, currentProjects, ensureProject, sectionsOf } from './ui.js';
import { calendar } from './views/plan.js';

const main = $('#main');
const add = $('#add');
const line = $('#line');
const picks = $('#picks');
const choices = $('#choices');
const wide = matchMedia('(min-width: 861px)');

let base = {}; // what the place it was opened from stands for: { day, project, section }
let pick = {}; // chosen with the buttons, which wins over what's typed
let menu = ''; // whose choices are showing: 'day', 'due', 'project' or ''
let spot = ''; // where in the page it sits, or '' while it floats
const skip = new Set(); // typed parts the person said to leave in the name

const isOpen = () => add.classList.contains('open');

function read() {
  const found = parseLine(line.value, { skip });
  const names = projectNames(store.entities);
  const typed = found.project ? matchProject(names, cap(found.project.replace(/-+/g, ' '))) : null;
  const project = pick.project ?? typed ?? base.project ?? '';
  const start = found.repeat || found.time ? todayKey() : '';
  const day = pick.day ?? found.date ?? (base.day || start);
  const home = project && slug(project) === slug(base.project) ? base.section : '';
  const section = sectionsOf(project).some((s) => s.id === (pick.section ?? home)) ? pick.section ?? home : '';
  return {
    found, project, day, section,
    title: found.title,
    time: day ? found.time || '' : '',
    repeat: day ? found.repeat : null,
    due: pick.due ?? found.due ?? '',
    star: pick.star ?? Boolean(found.star),
    event: Boolean(pick.event),
  };
}

// ---- the buttons, always the same ones in the same places ----

const chip = (attrs, label, on) => `<button type="button" class="chip ${on ? 'on' : ''}" ${attrs} aria-pressed="${Boolean(on)}">${label}</button>`;

export function hint() {
  const it = read();
  const opener = (key, label, set) => `<button type="button" class="chip ${set ? 'got' : ''}" data-menu="${key}" aria-expanded="${menu === key}">${label}</button>`;
  const when = cap([it.day ? relDay(it.day) : 'no date', it.time && clock(it.time), it.repeat && repeatLabel(it.repeat)].filter(Boolean).join(', '));
  picks.innerHTML = opener('day', esc(when), it.day)
    + (it.event ? '' : opener('due', it.due ? `Due ${esc(dueWords(it.due))}` : 'Deadline', it.due))
    + opener('project', it.project ? `<span class="pdot ${projectClass(it.project)}"></span>${esc(it.project)}` : 'Project', it.project)
    + (it.event ? chip('data-event', 'Event', true) : chip('data-star', 'Important', it.star));
  choices.innerHTML = menu ? MENUS[menu](it) : '';
  choices.hidden = !menu;
}

export const dueWords = (due) => relDay(due.slice(0, 10)) + (timeOf(due) ? `, ${clock(timeOf(due))}` : '');

const days = (key, now, none) => {
  const today = todayKey();
  const list = [['Today', today], ['Tomorrow', addDays(today, 1)], ['Weekend', weekend(today)], ['Next week', nextMonday(today)], [none, '']]
    .filter(([, day], i, all) => all.findIndex((x) => x[1] === day) === i);
  return `${list.map(([label, day]) => chip(`data-pick="${key}" data-value="${day}"`, label, now === day)).join('')}<input type="date" id="add-${key}" data-pick="${key}" aria-label="Another day" value="${now}">`;
};
const notThat = (key, typed, label) => (typed ? `<button type="button" class="lnk" data-skip="${key}">${label}</button>` : '');

const MENUS = {
  day: (it) => days('day', it.day, 'No date') + (it.event ? '' : chip('data-event', 'Make it an event', false))
    + notThat('date time repeat', it.found.date || it.found.time, 'I didn’t mean a date'),
  due: (it) => days('due', it.due.slice(0, 10), 'No deadline') + notThat('due', it.found.due, 'I didn’t mean a deadline'),
  project(it) {
    const names = currentProjects();
    if (it.project && !names.some((n) => slug(n) === slug(it.project))) names.push(it.project);
    const heads = sectionsOf(it.project);
    return chip('data-pick="project" data-value=""', 'None', !it.project)
      + names.map((n) => chip(`data-pick="project" data-value="${esc(n)}"`, `<span class="pdot ${projectClass(n)}"></span>${esc(n)}`, slug(n) === slug(it.project))).join('')
      + `<input id="add-new" data-pick="project" placeholder="New project" aria-label="New project" enterkeyhint="done">${notThat('project', it.found.project, 'I didn’t mean a project')}`
      + (heads.length ? `<p class="sub">Under</p>${chip('data-pick="section" data-value=""', 'No heading', !it.section)}${heads.map((s) => chip(`data-pick="section" data-value="${esc(s.id)}"`, esc(s.title), s.id === it.section)).join('')}` : '');
  },
};

function choose(key, value) {
  pick[key] = value;
  if (key === 'project') delete pick.section;
  // Stay for the headings if the project has any.
  menu = key === 'project' && value && sectionsOf(value).length ? 'project' : '';
  hint();
  line.focus({ preventScroll: true });
}

add.addEventListener('pointerdown', (ev) => { // keep the keyboard up
  if (!ev.target.closest('input')) ev.preventDefault();
});
add.addEventListener('click', (ev) => {
  const el = ev.target.closest('button[type=button]');
  if (!el) return;
  const { dataset } = el;
  if (dataset.menu) menu = menu === dataset.menu ? '' : dataset.menu;
  else if (dataset.pick) return void choose(dataset.pick, dataset.value);
  else if (dataset.skip) {
    dataset.skip.split(' ').forEach((k) => skip.add(k));
    menu = '';
  } else if ('star' in dataset) pick.star = !read().star;
  else if ('event' in dataset) {
    pick.event = !pick.event;
    menu = '';
  } else {
    clear();
    return void shutAdd();
  }
  hint();
  line.focus({ preventScroll: true });
});
choices.addEventListener('change', ({ target }) => {
  const value = target.value.trim();
  if (target.type === 'date' ? value < '2000' : !value) return; // still typing the year
  const names = projectNames(store.entities);
  choose(target.dataset.pick, target.type === 'date' ? value : matchProject(names, value));
});
choices.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.target.tagName !== 'INPUT') return;
  ev.preventDefault(); // choose it, don't add the task yet
  ev.target.dispatchEvent(new Event('change', { bubbles: true }));
});
line.addEventListener('input', () => {
  if (!line.value) skip.clear();
  hint();
});

// ---- opening, closing and staying put ----

const usualDay = () => {
  const [page] = route();
  if (page === 'calendar') return calendar.day;
  return page === 'tasks' || page === 'project' ? '' : todayKey();
};

// `from` is the button that was pressed; its data says what it stands for.
export function openAdd(from = null) {
  const at = from?.dataset.at ? from : wide.matches && $('.addr[data-at]', main);
  const { day, project, section } = at?.dataset || {};
  base = { day: day ?? usualDay(), project: project || projectHere(), section: section || '' };
  spot = wide.matches && at ? at.dataset.at : '';
  pick = {};
  menu = '';
  add.classList.add('open');
  add.classList.toggle('here', Boolean(spot));
  settleAdd();
  hint();
  line.focus({ preventScroll: true });
  if (spot) add.scrollIntoView({ block: 'nearest' });
}

function projectHere() {
  const [page, arg] = route();
  return page === 'project' ? projectNames(store.entities).find((n) => slug(n) === arg) || '' : '';
}

export function shutAdd() {
  add.classList.remove('open', 'here');
  spot = '';
  menu = '';
  $('#dialog').before(add);
}

// Redrawing the page empties it, so the box steps out first and then goes back
// to its place, or closes if that place is gone.
export const liftAdd = () => main.contains(add) && $('#dialog').before(add);
export function settleAdd() {
  if (!isOpen() || !spot) return;
  const place = $(`[data-spot="${CSS.escape(spot)}"]`, main);
  if (place) place.append(add);
  else shutAdd();
}

export function escapeAdd() {
  if (!isOpen()) return false;
  if (menu) {
    menu = '';
    hint();
    line.focus({ preventScroll: true });
  } else {
    shutAdd();
    line.blur();
  }
  return true;
}

function clear() {
  line.value = '';
  skip.clear();
  pick = {};
  menu = '';
}

document.addEventListener('pointerdown', (ev) => {
  // Closing keeps whatever was typed, ready for next time.
  if (isOpen() && !spot && !ev.target.closest('#add, #plus, #toast, [data-do="add"]')) shutAdd();
});
document.addEventListener('click', (ev) => {
  // In the page it waits for the whole click, so nothing moves under the pointer.
  if (isOpen() && spot && !line.value && !ev.composedPath().includes(add) && !ev.target.closest('#plus, [data-do="add"]')) shutAdd();
});

// ---- adding ----

add.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const it = read();
  if (!it.title) return line.focus({ preventScroll: true });
  const type = it.event ? 'event' : 'task';
  let e;
  const seen = () => wide.matches && $(`[data-id="${CSS.escape(e.id)}"]`, main);
  act(() => (seen() ? '' : `Added to ${it.day ? relDay(it.day) : it.project || 'No date yet'}`), () => {
    if (it.project) ensureProject(it.project, { onlyNew: true });
    e = store.add({
      type,
      title: cap(it.title),
      project: it.project || null,
      priority: it.star && !it.event ? 'high' : null,
      extra: {
        ...(it.repeat && { recurrence: it.repeat }), ...(it.due && !it.event && { deadline: it.due }), ...(it.section && { section: it.section }),
      },
      ...moveTo({ type }, it.day || null, it.time),
    });
  });
  clear(); // ready for the next one
  if (!spot && wide.matches) return shutAdd();
  hint();
  line.focus({ preventScroll: true });
  if (spot) add.scrollIntoView({ block: 'nearest' });
  return undefined;
});
