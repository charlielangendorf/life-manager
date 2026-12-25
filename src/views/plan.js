// Today, the three Tasks tabs, and a project's own page.
import { store } from '../store.js';
import { esc, cap, todayKey, addDays, addMonths, parseDay, fmt, fullDay, plural } from '../utils.js';
import { lateItems, undated, doneSince, dayOf, isOpen, isPast, inProject, projectNames, slug } from '../plan.js';
import { isDayDone, progress } from '../habits.js';
import {
  rows, onDay, dayRows, doneOn, doneFold, addRow, addPlus, addSpot, noteRow, linkRow, fold,
  projectClass, projectHref, currentProjects, sectionsOf,
} from '../ui.js';

// The calendar's month and chosen day, kept while moving between pages.
export const calendar = { day: todayKey(), month: todayKey().slice(0, 7) };

// ---- today ----

function habitsPanel(today) {
  const habits = store.all('habit');
  if (!habits.length) return '';
  const past = [6, 5, 4, 3, 2, 1].map((n) => addDays(today, -n));
  return `<section class="hab" aria-label="Habits">
    <h2><a href="#/habits">Habits</a></h2>${past.map((d) => `<small aria-hidden="true">${fmt(d, { weekday: 'narrow' })}</small>`).join('')}<small aria-hidden="true">Today</small>
    ${habits.map((h) => `<div class="hn"><b>${esc(h.title)}</b><span>${h.extra?.cue ? `${esc(cap(h.extra.cue))}, ` : ''}${progress(h, today)}</span></div>
      ${past.map((d) => `<i class="${isDayDone(h, d) ? 'y' : ''}"></i>`).join('')}
      <button type="button" class="tick" data-do="habit" data-id="${esc(h.id)}" data-day="${today}" aria-pressed="${isDayDone(h, today)}" aria-label="${esc(h.title)}, done today"></button>`).join('')}
  </section>`;
}

export const entryFor = (day) => store.all('journal')
  .filter((e) => e.extra?.kind !== 'weekly-review' && (e.date || '').slice(0, 10) === day)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

export function today() {
  const day = todayKey();
  const late = lateItems(store.entities).length;
  return `<h1>${fmt(day, { weekday: 'long' })}</h1><p class="sub">${fmt(day, { month: 'long', day: 'numeric' })}</p>
    ${habitsPanel(day)}
    <section data-drop="${day}">
      <div class="th"><h2>Tasks</h2>${late ? `<button type="button" class="lnk late" data-do="sort">${late} overdue</button>` : ''}</div>
      ${dayRows(day) || `<p class="note">${doneOn(day) ? 'All done for today.' : 'Nothing planned today.'}</p>`}${addRow({ at: day, day })}${doneOn(day)}
    </section>
    <section class="jot"><div class="th"><h2><label for="jot">Journal</label></h2><a class="lnk" href="#/notebook/journal">Past entries</a></div>
      <textarea id="jot" rows="2" data-save="journal" data-day="${day}" placeholder="How was today?">${esc(entryFor(day)?.notes)}</textarea></section>`;
}

// ---- tasks: the week, the month, or by project ----

const tabs = (now) => `<h1>Tasks</h1><nav class="seg" aria-label="Tasks">${[['upcoming', 'Next 7 days'], ['calendar', 'Month'], ['tasks', 'By project']]
  .map(([page, label]) => `<a href="#/${page}" ${page === now ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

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

export function month() {
  const first = `${calendar.month}-01`;
  const lead = parseDay(first).getDay();
  const length = parseDay(addDays(addMonths(first, 1), -1)).getDate();
  const cells = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, n) => addDays(first, n - lead));
  const today = todayKey();
  return `${tabs('calendar')}
    <div class="mhead"><h2>${fmt(first, { month: 'long', year: 'numeric' })}</h2>${calendar.month === today.slice(0, 7) ? '' : '<button type="button" class="lnk" data-do="thismonth">This month</button>'}<span><button type="button" class="icon" data-do="month" data-n="-1" aria-label="Previous month">‹</button><button type="button" class="icon" data-do="month" data-n="1" aria-label="Next month">›</button></span></div>
    <div class="month">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<small aria-hidden="true">${d}</small>`).join('')}
    ${cells.map((day) => {
    const list = onDay(day);
    return `<button type="button" class="cell ${day.startsWith(calendar.month) ? '' : 'out'} ${day === today ? 'now' : ''}" data-do="day" data-day="${day}" data-drop="${day}" aria-pressed="${day === calendar.day}" aria-label="${fullDay(day)}, ${plural(list.length, 'item')}"><b>${Number(day.slice(8))}</b><span class="dots">${list.slice(0, 3).map((p) => `<i class="${p.e.project ? projectClass(p.e.project) : ''}"></i>`).join('')}</span></button>`;
  }).join('')}</div>
    <h2>${fullDay(calendar.day)}</h2>${dayRows(calendar.day) || '<p class="note">Nothing planned.</p>'}${addRow({ at: calendar.day, day: calendar.day })}${doneOn(calendar.day)}`;
}

const byDay = (a, b) => (dayOf(a) || '9').localeCompare(dayOf(b) || '9');

export function byProject() {
  const open = store.all('task').filter(isOpen).sort(byDay);
  const loose = open.filter((e) => !e.project);
  const done = doneSince(store.entities, addDays(todayKey(), -30)).slice(0, 12);
  const names = currentProjects();
  return `${tabs('tasks')}
    ${names.map((name) => {
    const at = `project ${slug(name)}`;
    return `<section class="day" data-into="${esc(name)}">${head(`<a href="${esc(projectHref(name))}"><span class="pdot ${projectClass(name)}"></span>${esc(name)}</a>`, { at, project: name }, `Add to ${name}`)}${rows(open.filter((e) => inProject(e, name)), { tag: false })}${addSpot(at)}</section>`;
  }).join('')}
    <button type="button" class="addr" data-do="newproject"><b aria-hidden="true">+</b>Add project</button>
    <section class="day" data-into="">${head('No project', { at: 'no project' }, 'Add without a project')}${rows(loose)}${addSpot('no project')}</section>
    ${doneFold(done)}`;
}

// ---- one project ----

export const goalNext = (g) => {
  const list = g.extra?.milestones || [];
  const next = list.find((m) => !m.done);
  if (g.status === 'done') return 'Reached';
  return [g.dueDate ? `By ${fmt(g.dueDate, { month: 'short', day: 'numeric' })}` : '',
    next ? `next: ${next.title}` : '',
    list.length ? `${list.filter((m) => m.done).length} of ${list.length} steps` : ''].filter(Boolean).join(', ');
};

export function project(key) {
  const name = projectNames(store.entities).find((n) => slug(n) === key);
  if (!name) return '<h1>Projects</h1><p class="note">There’s no project with that name.</p>';
  const mine = store.entities.filter((e) => inProject(e, name));
  const items = mine.filter((e) => e.type === 'task' || e.type === 'event');
  const open = items.filter((e) => isOpen(e) && !isPast(e)).sort(byDay);
  const heads = sectionsOf(name);
  const under = (id) => open.filter((e) => (heads.some((s) => s.id === e.extra?.section) ? e.extra.section : '') === id);
  const done = doneSince(items, '');
  const notes = mine.filter((e) => ['bookmark', 'reading', 'trip', 'contact'].includes(e.type));
  const where = { reading: 'Reading', trip: 'Trips', contact: 'People' };
  return `<h1><span class="pdot ${projectClass(name)}"></span>${esc(name)}</h1><button type="button" class="lnk" data-do="editproject" data-k="${esc(name)}">Edit project</button>
    ${mine.filter((e) => e.type === 'goal').map((g) => `<button type="button" class="goal" data-do="open" data-id="${esc(g.id)}"><b>Goal: ${esc(g.title)}</b><span>${esc(cap(goalNext(g)))}</span></button>`).join('')}
    <section data-into="${esc(name)}">${rows(under(''), { tag: false }) || (open.length ? '' : '<p class="note">Nothing open.</p>')}${addRow({ at: 'here', project: name })}</section>
    ${heads.map((s) => `<section class="day" data-into="${esc(name)}" data-section="${esc(s.id)}">${head(`<button type="button" data-do="editheading" data-k="${esc(name)}" data-section="${esc(s.id)}" aria-label="Edit heading ${esc(s.title)}">${esc(s.title)}</button>`, { at: s.id, project: name, section: s.id }, `Add under ${s.title}`)}${rows(under(s.id), { tag: false })}${addSpot(s.id)}</section>`).join('')}
    <button type="button" class="addr" data-do="newheading" data-k="${esc(name)}"><b aria-hidden="true">+</b>Add heading</button>
    ${notes.length ? `<h2>From your notebook</h2><ul>${notes.map((e) => (e.type === 'bookmark' ? linkRow(e, { tag: false }) : noteRow(e, { tag: false, under: where[e.type] }))).join('')}</ul>` : ''}
    ${doneFold(done, { tag: false })}`;
}
