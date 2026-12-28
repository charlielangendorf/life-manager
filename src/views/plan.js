// Today and the two Tasks tabs.
import { store } from '../store.js';
import { esc, cap, todayKey, addDays, fmt, fullDay, relDay } from '../utils.js';
import { lateItems, undated, nextUp, itemsOn, doneSince, dayOf, deadlineOf, moveTo, isOpen, inProject, slug } from '../plan.js';
import { markOf, pressed, progress } from '../habits.js';
import {
  $, $$, ICON, actions, act, rows, dayRows, doneOn, doneFold, addPlus, addSpot, fold, projectClass, projectHref, projectTag, currentProjects,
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

// Tasks without a date never come up by themselves, so Today offers a few. The
// list is open when there's nothing planned, and otherwise one line.
let picking = null; // opened or closed by hand
let page = 0;

function picks(day) {
  const names = currentProjects();
  const { list, count } = nextUp(store.entities, names, page);
  if (!count) return '';
  const open = picking ?? !itemsOn(store.entities, day).some((p) => p.e.type === 'task');
  return `<section class="picks"><button type="button" class="fold" data-do="picks" aria-expanded="${open}">${ICON.chevron}${names.length ? 'Pick from your projects' : 'Pick something without a date'}<span>${count}</span></button>
    ${open ? `<ul>${list.map((e) => `<li class="row" data-do="open" data-id="${esc(e.id)}" draggable="true"><button type="button" class="take" data-do="take" aria-label="Do ${esc(e.title)} today" title="Do it today">${ICON.plus}</button><div class="what"><button type="button" class="ttl" data-do="open">${esc(e.title)}</button>${deadlineOf(e) ? `<span class="when">Due ${esc(relDay(deadlineOf(e).slice(0, 10)))}</span>` : ''}</div>${projectTag(e)}</li>`).join('')}</ul>${count > list.length ? '<button type="button" class="lnk" data-do="otherpicks">Show others</button>' : ''}` : ''}</section>`;
}

// Today's list gets longer above the button that was pressed. Scrolling by as
// much keeps the next one under the pointer.
function inPlaceOf(change) {
  const top = () => $('.picks')?.getBoundingClientRect().top;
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
    const n = $$('.take').indexOf(el);
    picking = true;
    inPlaceOf(() => act('Added to today', () => store.update(e.id, moveTo(e, todayKey()))));
    $$('.take')[n]?.focus({ preventScroll: true });
  },
});

export function today() {
  const day = todayKey();
  const late = lateItems(store.entities).length;
  return `<h1>${fmt(day, { weekday: 'long' })}</h1><p class="sub">${fmt(day, { month: 'long', day: 'numeric' })}</p>
    ${habitsPanel(day)}
    <section data-drop="${day}">
      <div class="th"><h2>Tasks</h2>${late ? `<button type="button" class="lnk late" data-do="sort">${late} overdue</button>` : ''}${addPlus({ at: day, day }, 'Add a task for today', { main: true })}</div>
      ${dayRows(day, true) || `<p class="note">${doneOn(day, true) ? 'All done for today.' : 'Nothing planned today.'}</p>`}${addSpot(day)}${doneOn(day, true)}
    </section>
    ${picks(day)}
    <section class="jot"><div class="th"><h2><label for="jot">Journal</label></h2><a class="lnk" href="#/notebook/journal">Past entries</a></div>
      <textarea id="jot" rows="2" data-save="journal" data-day="${day}" placeholder="How was today?">${esc(entryFor(day)?.notes)}</textarea></section>`;
}

// ---- tasks: the week, or by project ----

const tabs = (now, more = '') => `<h1>Tasks</h1><nav class="seg" aria-label="Tasks">${[['upcoming', 'Next 7 days'], ['tasks', 'By project']]
  .map(([page, label]) => `<a href="#/${page}" ${page === now ? 'aria-current="page"' : ''}>${label}</a>`).join('')}${more}</nav>`;

// A heading with a + that adds under it.
const head = (name, where, label) => `<h2 class="head">${name}${addPlus(where, label)}</h2>`;

export function upcoming() {
  const start = todayKey();
  const pool = undated(store.entities);
  return `${tabs('upcoming')}${[1, 2, 3, 4, 5, 6, 7].map((n) => {
    const day = addDays(start, n);
    return `<section class="day" data-drop="${day}">${head(`${fmt(day, { month: 'short', day: 'numeric' })}<span>${n === 1 ? 'Tomorrow' : fmt(day, { weekday: 'long' })}</span>`, { at: day, day }, `Add on ${fullDay(day)}`)}${dayRows(day)}${addSpot(day)}</section>`;
  }).join('')}<section data-drop="">${fold('undated', 'No date yet', pool.length, rows(pool))}</section>`;
}

export const byDay = (a, b) => (dayOf(a) || '9').localeCompare(dayOf(b) || '9');

export function byProject() {
  const open = store.all('task').filter(isOpen).sort(byDay);
  const loose = open.filter((e) => !e.project);
  const done = doneSince(store.entities, addDays(todayKey(), -30)).slice(0, 12);
  const names = currentProjects();
  return `${tabs('tasks', names.length > 1 ? '<button type="button" data-do="orderprojects">Reorder</button>' : '')}
    ${names.map((name) => {
    const at = `project ${slug(name)}`;
    return `<section class="day" data-into="${esc(name)}">${head(`<a href="${esc(projectHref(name))}"><span class="pdot ${projectClass(name)}"></span>${esc(name)}</a>`, { at, project: name }, `Add to ${name}`)}${rows(open.filter((e) => inProject(e, name)), { tag: false })}${addSpot(at)}</section>`;
  }).join('')}
    <button type="button" class="addr" data-do="newproject"><b aria-hidden="true">+</b>Add project</button>
    <section class="day" data-into="">${head('No project', { at: 'no project' }, 'Add without a project')}${rows(loose)}${addSpot('no project')}</section>
    ${doneFold(done)}`;
}

// ---- goals, here and in the notebook ----

export const goalNext = (g) => {
  const list = g.extra?.milestones || [];
  const next = list.find((m) => !m.done);
  if (g.status === 'done') return 'Reached';
  return [g.dueDate ? `By ${fmt(g.dueDate, { month: 'short', day: 'numeric' })}` : '',
    next ? `next: ${next.title}` : '',
    list.length ? `${list.filter((m) => m.done).length} of ${list.length} steps` : ''].filter(Boolean).join(', ');
};
