// Today and the two Tasks tabs.
import { store } from '../store.js';
import { esc, cap, todayKey, nowKey, addDays, fmt, fullDay, relDay, shortDay, plural, timeOf } from '../utils.js';
import { lateItems, undated, itemsOn, doneSince, dayOf, whenOf, deadlineOf, moveTo, isOpen, slug } from '../plan.js';
import { comingUp, crowdedWeek, nextUp, stepsOf, isStale, goalProgress } from '../ahead.js';
import { waiting } from '../courses.js';
import { markOf, pressed, progress } from '../habits.js';
import {
  $, $$, ICON, actions, act, toast, row, rows, onDay, dayRows, doneOn, doneFold, addPlus, addSpot, fold, takeButton, projectClass, projectHref, projectTag, currentProjects, awayProjects, isAway,
} from '../ui.js';

// ---- today ----

function habitsPanel(today) {
  const habits = store.all('habit');
  if (!habits.length) return '';
  const past = [6, 5, 4, 3, 2, 1].map((n) => addDays(today, -n));
  return `<section class="hab" aria-label="Habits">
    <h2><a href="#/habits">Habits</a></h2>${past.map((d) => `<small aria-hidden="true">${fmt(d, { weekday: 'narrow' })}</small>`).join('')}<small aria-hidden="true">Today</small>
    ${habits.map((h) => `<div class="hn"><b>${esc(h.title)}</b><span>${h.extra?.cue ? `${esc(cap(h.extra.cue))}, ` : ''}${progress(h, today)}</span></div>
      ${past.map((d) => `<i class="${markOf(h, d)}"></i>`).join('')}
      <button type="button" class="tick" data-do="habit" data-id="${esc(h.id)}" data-day="${today}" aria-pressed="${pressed(h, today)}" aria-label="${esc(h.title)}, done today"></button>`).join('')}
  </section>`;
}

export const entryFor = (day) => store.all('journal')
  .filter((e) => e.extra?.kind !== 'weekly-review' && (e.date || '').slice(0, 10) === day)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

// ---- deadlines in the next week ----

const FEW = 5;
let allComing = false; // whether the ones further off are showing too

function coming(day) {
  const list = comingUp(store.entities, day);
  const crowd = crowdedWeek(store.entities, day);
  const classes = waiting();
  if (!list.length && !crowd && !classes) return '';
  // Whatever is due in the next three days always shows.
  const near = list.filter((e) => deadlineOf(e).slice(0, 10) <= addDays(day, 3)).length;
  const shown = allComing ? list : list.slice(0, Math.max(FEW, near));
  return `<section class="soon"><div class="th"><h2>Coming up</h2></div>
    ${classes ? `<p class="note">Canvas has assignments for ${classes === 1 ? 'a new class' : `${classes} classes`}. <button type="button" class="lnk" data-do="courses">Choose where they go</button></p>` : ''}
    ${shown.length ? `<ul>${shown.map((e) => row(e, { soon: true })).join('')}</ul>` : ''}
    ${shown.length < list.length ? `<button type="button" class="lnk" data-do="allcoming">Show ${list.length - shown.length} more</button>` : ''}
    ${crowd ? `<p class="note">The week of ${shortDay(crowd.week)} is crowded: ${crowd.count} things are due. <button type="button" class="lnk" data-do="seeday" data-day="${crowd.day}">See it</button></p>` : ''}</section>`;
}

Object.assign(actions, {
  allcoming() {
    allComing = true;
    actions.redraw();
  },
  seeday(el) {
    actions.day(el); // chooses it on the calendar
    window.location.hash = '#/calendar';
  },
});

// ---- something from the projects ----

// Tasks without a date never come up by themselves, so Today offers a few. The
// list is open when there's nothing planned, and otherwise one line.
let picking = null; // opened or closed by hand
let page = 0;

function picks(day) {
  const names = currentProjects();
  const { list, count } = nextUp(store.entities, names, page);
  if (!count) return '';
  const open = picking ?? !(itemsOn(store.entities, day).some((p) => p.e.type === 'task') || comingUp(store.entities, day).length);
  return `<section class="picks"><button type="button" class="fold" data-do="picks" aria-expanded="${open}">${ICON.chevron}${names.length ? 'Pick from your projects' : 'Pick something without a date'}<span>${count}</span></button>
    ${open ? `<ul>${list.map((e) => `<li class="row" data-do="open" data-id="${esc(e.id)}" draggable="true">${takeButton(e)}<div class="what"><button type="button" class="ttl" data-do="open">${esc(e.title)}</button>${deadlineOf(e) ? `<span class="when">Due ${esc(relDay(deadlineOf(e).slice(0, 10)))}</span>` : ''}</div>${projectTag(e)}</li>`).join('')}</ul>${count > list.length ? '<button type="button" class="lnk" data-do="otherpicks">Show others</button>' : ''}` : ''}</section>`;
}

// Today's list gets longer above the button that was pressed. Scrolling by as
// much keeps the next one under the pointer.
function inPlaceOf(section, change) {
  const top = () => $(section)?.getBoundingClientRect().top;
  const before = top();
  change();
  const after = top();
  if (after !== undefined) scrollBy(0, after - before);
}

Object.assign(actions, {
  picks(el) {
    picking = el.getAttribute('aria-expanded') !== 'true';
    actions.redraw();
  },
  otherpicks() {
    picking = true;
    page += 1;
    actions.redraw();
  },
  take(el) {
    const e = store.get(el.closest('[data-id]').dataset.id);
    const section = el.closest('.picks') ? '.picks' : '.soon';
    const n = $$(`${section} .take`).indexOf(el);
    if (section === '.picks') picking = true;
    inPlaceOf(section, () => act('Added to today', () => store.update(e.id, moveTo(e, todayKey()))));
    $$(`${section} .take`)[n]?.focus({ preventScroll: true });
  },
});

// What has happened today, above the journal box: something to start from.
export function soFar(day) {
  const done = doneSince(store.entities, day).reverse().map((e) => e.title);
  const habits = store.all('habit').filter((h) => markOf(h, day)).map((h) => h.title);
  const over = ({ e }) => (e.google ? e.google.end <= nowKey() : timeOf(whenOf(e)) < timeOf(nowKey()));
  const events = onDay(day).filter((p) => p.e.type === 'event' && timeOf(whenOf(p.e)) && over(p)).map((p) => p.e.title);
  const all = [...new Set([...done, ...habits, ...events])];
  if (!all.length) return '';
  const more = all.length - 8;
  return `<p class="sofar">Today so far: ${esc((more > 1 ? all.slice(0, 8) : all).join(', '))}${more > 1 ? ` and ${more} more` : ''}</p>`;
}

export function today() {
  const day = todayKey();
  const late = lateItems(store.entities).length;
  return `<h1>${fmt(day, { weekday: 'long' })}</h1><p class="sub">${fmt(day, { month: 'long', day: 'numeric' })}</p>
    ${habitsPanel(day)}
    <section data-drop="${day}">
      <div class="th"><h2>Tasks</h2>${late ? `<button type="button" class="lnk late" data-do="sort">${late} overdue</button>` : ''}${addPlus({ at: day, day }, 'Add a task for today', { main: true })}</div>
      ${dayRows(day, true) || `<p class="note">${doneOn(day, true) ? 'All done for today.' : 'Nothing planned today.'}</p>`}${addSpot(day)}${doneOn(day, true)}
    </section>
    ${coming(day)}
    ${picks(day)}
    <section class="jot"><div class="th"><h2><label for="jot">Journal</label></h2><a class="lnk" href="#/notebook/journal">Past entries</a></div>
      ${soFar(day)}<textarea id="jot" rows="2" data-save="journal" data-day="${day}" placeholder="How was today?">${esc(entryFor(day)?.notes)}</textarea></section>`;
}

// ---- tasks: the week, or by project ----

const tabs = (now, more = '') => `<h1>Tasks</h1><nav class="seg" aria-label="Tasks">${[['upcoming', 'Next 7 days'], ['tasks', 'By project']]
  .map(([page, label]) => `<a href="#/${page}" ${page === now ? 'aria-current="page"' : ''}>${label}</a>`).join('')}${more}</nav>`;

// A heading with a + that adds under it.
const head = (name, where, label) => `<h2 class="head">${name}${addPlus(where, label)}</h2>`;

export function upcoming() {
  const start = todayKey();
  const pool = undated(store.entities).filter((e) => !isStale(e) && !(e.project && isAway(e.project)));
  return `${tabs('upcoming', '<button type="button" data-do="planweek">Plan my week</button>')}${[1, 2, 3, 4, 5, 6, 7].map((n) => {
    const day = addDays(start, n);
    return `<section class="day" data-drop="${day}">${head(`${fmt(day, { month: 'short', day: 'numeric' })}<span>${n === 1 ? 'Tomorrow' : fmt(day, { weekday: 'long' })}</span>`, { at: day, day }, `Add on ${fullDay(day)}`)}${dayRows(day)}${addSpot(day)}</section>`;
  }).join('')}<section data-drop="">${fold('undated', 'No date yet', pool.length, rows(pool))}</section>`;
}

export const byDay = (a, b) => (dayOf(a) || '9').localeCompare(dayOf(b) || '9');

// Tasks nobody has touched for a month, out of the way until they're wanted.
export const laterFold = (list, options = {}) => fold('later', 'Later', list.length, `<p class="note">Not touched for a month. Bring back the ones that still matter.</p><ul>${list
  .map((e) => row(e, { ...options, side: `<button type="button" class="lnk edge" data-do="notlater" aria-label="Bring back ${esc(e.title)}">Bring back</button>` })).join('')}</ul>`);

actions.notlater = (el) => {
  const e = store.get(el.closest('[data-id]').dataset.id);
  store.update(e.id, {}); // any change makes it fresh again
  toast(`Back in ${e.project || 'your tasks'}`);
};

// Each project shows its next step, and the rest opens underneath.
export function byProject() {
  const loose = stepsOf(store.entities, '').sort(byDay);
  const done = doneSince(store.entities, addDays(todayKey(), -30)).slice(0, 12);
  const names = currentProjects();
  const later = store.all('task').filter((e) => isStale(e) && !(e.project && isAway(e.project)));
  const away = awayProjects();
  return `${tabs('tasks', names.length > 1 ? '<button type="button" data-do="orderprojects">Reorder</button>' : '')}
    ${names.map((name) => {
    const at = `project ${slug(name)}`;
    const [next, ...rest] = stepsOf(store.entities, name);
    return `<section class="day" data-into="${esc(name)}">${head(`<a href="${esc(projectHref(name))}"><span class="pdot ${projectClass(name)}"></span>${esc(name)}</a>`, { at, project: name }, `Add to ${name}`)}${next ? rows([next], { tag: false }) : ''}${addSpot(at)}${fold(`more ${slug(name)}`, 'More', rest.length, rows(rest.sort(byDay), { tag: false }))}</section>`;
  }).join('')}
    <button type="button" class="addr" data-do="newproject"><b aria-hidden="true">+</b>Add project</button>
    <section class="day" data-into="">${head('No project', { at: 'no project' }, 'Add without a project')}${rows(loose)}${addSpot('no project')}</section>
    ${laterFold(later)}
    ${doneFold(done)}
    ${fold('away', 'Put away', away.length, `<ul>${away.map((name) => `<li class="row"><a class="ttl" href="${esc(projectHref(name))}">${esc(name)}</a><button type="button" class="lnk edge" data-do="wakeproject" data-k="${esc(name)}" aria-label="Bring back ${esc(name)}">Bring back</button></li>`).join('')}</ul>`)}`;
}

// ---- goals, here and in the notebook ----

// A goal's name with how far along it is. Finishing tasks in its project, or
// ones linked to it, moves it on.
export function goalCard(g, before = '') {
  const { next, step, done, total, tasks } = goalProgress(store.entities, g);
  const todo = next || step;
  const said = !isOpen(g) ? 'Reached' : [
    g.dueDate ? `by ${fmt(g.dueDate, { month: 'short', day: 'numeric' })}` : '',
    todo ? `next: ${todo.title}` : '',
    total ? `${done} of ${tasks ? `${total} done` : plural(total, 'step')}` : '',
  ].filter(Boolean).join(', ');
  return `<button type="button" class="goal" data-do="open" data-id="${esc(g.id)}"><b>${before}${esc(g.title)}</b><span>${esc(cap(said)) || 'Tap to add steps or a date'}</span>
    ${total ? `<span class="meter"><i style="width:${Math.round((done / total) * 100)}%"></i></span>` : ''}</button>`;
}

// For a goal that isn't part of a project yet.
export const goalHome = (g) => {
  const names = currentProjects();
  if (g.project || !names.length) return '';
  return `<div class="home"><label for="home-${esc(g.id)}">Part of</label><select id="home-${esc(g.id)}" data-change="goalhome"><option value="">No project</option>${names.map((n) => `<option>${esc(n)}</option>`).join('')}</select></div>`;
};
actions.goalhome = (select) => {
  const { value } = select;
  if (value) act(`Finishing tasks in ${value} moves this along now`, () => store.update(select.closest('[data-id]').dataset.id, { project: value }));
};
