// Today, the three Tasks tabs, and a project's own page.
import { store } from '../store.js';
import { esc, cap, todayKey, addDays, addMonths, parseDay, fmt, fullDay, plural } from '../utils.js';
import { itemsOn, lateItems, undated, doneSince, dayOf, isOpen, isPast, inProject, projectNames, slug } from '../plan.js';
import { isDayDone, progress } from '../habits.js';
import { rows, dayRows, addRow, noteRow, linkRow, fold, projectClass, projectHref, currentProjects } from '../ui.js';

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
      <div class="th"><h2>Tasks</h2>${late ? `<button type="button" class="lnk late" data-do="sort">Reschedule ${late} overdue</button>` : ''}</div>
      ${dayRows(itemsOn(store.entities, day)) || '<p class="note">Nothing planned today.</p>'}${addRow(day)}
    </section>
    <section class="jot"><div class="th"><h2><label for="jot">Journal</label></h2><a class="lnk" href="#/notebook/journal">Past entries</a></div>
      <textarea id="jot" rows="2" data-save="journal" data-day="${day}" placeholder="How was today?">${esc(entryFor(day)?.notes)}</textarea></section>`;
}

// ---- tasks: the week, the month, or by project ----

const tabs = (now) => `<h1>Tasks</h1><nav class="seg" aria-label="Tasks">${[['upcoming', 'Next 7 days'], ['calendar', 'Month'], ['tasks', 'By project']]
  .map(([page, label]) => `<a href="#/${page}" ${page === now ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

export function upcoming() {
  const start = todayKey();
  const pool = undated(store.entities);
  return `${tabs('upcoming')}${[1, 2, 3, 4, 5, 6, 7].map((n) => {
    const day = addDays(start, n);
    return `<section class="day" data-drop="${day}"><h2><button type="button" data-do="add" data-day="${day}" aria-label="Add on ${fullDay(day)}">${fmt(day, { month: 'short', day: 'numeric' })}<span>${n === 1 ? 'Tomorrow' : fmt(day, { weekday: 'long' })}</span><i aria-hidden="true">+</i></button></h2>${dayRows(itemsOn(store.entities, day))}</section>`;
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
    const list = itemsOn(store.entities, day);
    return `<button type="button" class="cell ${day.startsWith(calendar.month) ? '' : 'out'} ${day === today ? 'now' : ''}" data-do="day" data-day="${day}" data-drop="${day}" aria-pressed="${day === calendar.day}" aria-label="${fullDay(day)}, ${plural(list.length, 'item')}"><b>${Number(day.slice(8))}</b><span class="dots">${list.slice(0, 3).map((p) => `<i class="${p.e.project ? projectClass(p.e.project) : ''}"></i>`).join('')}</span></button>`;
  }).join('')}</div>
    <h2>${fullDay(calendar.day)}</h2>${dayRows(itemsOn(store.entities, calendar.day)) || '<p class="note">Nothing planned.</p>'}${addRow(calendar.day)}`;
}

const byDay = (a, b) => (dayOf(a) || '9').localeCompare(dayOf(b) || '9');

export function byProject() {
  const dated = store.all('task').filter((e) => isOpen(e) && dayOf(e)).sort(byDay);
  const loose = dated.filter((e) => !e.project);
  const done = doneSince(store.entities, addDays(todayKey(), -30)).slice(0, 12);
  return `${tabs('tasks')}
    ${currentProjects().map((name) => [name, dated.filter((e) => inProject(e, name))]).filter(([, list]) => list.length)
    .map(([name, list]) => `<h2><a href="${esc(projectHref(name))}"><span class="pdot ${projectClass(name)}"></span>${esc(name)}</a></h2>${rows(list, { tag: false })}`).join('')}
    ${loose.length ? `<h2>No project</h2>${rows(loose)}` : ''}
    <section data-drop=""><h2>No date yet</h2>${rows(undated(store.entities)) || '<p class="note">Nothing waiting.</p>'}</section>
    ${fold('done', 'Crossed off lately', done.length, rows(done))}`;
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
  const done = doneSince(items, '');
  const notes = mine.filter((e) => ['bookmark', 'reading', 'trip', 'contact'].includes(e.type));
  const where = { reading: 'Reading', trip: 'Trips', contact: 'People' };
  return `<h1><span class="pdot ${projectClass(name)}"></span>${esc(name)}</h1>
    ${mine.filter((e) => e.type === 'goal').map((g) => `<button type="button" class="goal" data-do="open" data-id="${esc(g.id)}"><b>Goal: ${esc(g.title)}</b><span>${esc(cap(goalNext(g)))}</span></button>`).join('')}
    ${rows(open, { tag: false }) || '<p class="note">Nothing open.</p>'}${addRow('')}
    ${notes.length ? `<h2>From your notebook</h2><ul>${notes.map((e) => (e.type === 'bookmark' ? linkRow(e, { tag: false }) : noteRow(e, { tag: false, under: where[e.type] }))).join('')}</ul>` : ''}
    ${done.length ? `<h2>Crossed off</h2>${rows(done, { tag: false })}` : ''}`;
}
