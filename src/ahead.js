// Looking ahead: what's due soon and when to start on it, each project's next
// step, and a draft of the coming week. Pure functions over a list of
// entities, so they can be tested alone.
import { addDays, dateKey, daysBetween, startOfWeek, todayKey } from './utils.js';
import { dayOf, deadlineOf, inProject, isOpen, isStar, itemsOn, lateItems, repeats, undated } from './plan.js';

const WEEK = 7;
const dueOf = (e) => deadlineOf(e).slice(0, 10);
const isTodo = (e) => e.type === 'task' && isOpen(e);

// ---- when to start ----

// Days to leave before a deadline: what was chosen in the editor, or else a
// few, with more for something important or made of many parts. It's kept as a
// number of days so that it still fits when the deadline moves.
const leadOf = (e) => e.extra?.lead ?? Math.min(14, (isStar(e) ? 5 : 3) + (e.extra?.subtasks?.length || 0));

export const startDay = (e) => (dueOf(e) ? addDays(dueOf(e), -leadOf(e)) : '');
export const leadFor = (e, day) => Math.max(0, daysBetween(day, dueOf(e)));

// What Today warns about: everything due in the next seven days, and anything
// due later that it's already time to start on. Soonest first.
export function comingUp(entities, today = todayKey()) {
  const listed = new Set(itemsOn(entities, today, today).map((p) => p.e));
  return entities
    .filter((e) => isTodo(e) && dueOf(e) > today && !listed.has(e)
      && (dueOf(e) <= addDays(today, WEEK) || (!dayOf(e) && startDay(e) <= today)))
    .sort((a, b) => deadlineOf(a).localeCompare(deadlineOf(b)) || isStar(b) - isStar(a));
}

// The first of the next four weeks with a lot due, if part of it is still too
// far off for the list above: { day, week, count }, where `day` is its first deadline.
export function crowdedWeek(entities, today = todayKey(), many = 3) {
  const due = entities.filter((e) => isTodo(e) && dueOf(e) > today).map(dueOf).sort();
  for (let n = 1; n <= 4; n += 1) {
    const week = addDays(startOfWeek(today), WEEK * n);
    const inside = due.filter((d) => d >= week && d < addDays(week, WEEK));
    if (inside.length >= many && inside.at(-1) > addDays(today, WEEK)) return { day: inside[0], week, count: inside.length };
  }
  return null;
}

// ---- what comes next in a project ----

// Nothing says when it should happen and it hasn't been touched for a month.
// Such tasks are listed under Later, until they're changed in any way.
export const isStale = (e, today = todayKey()) => isTodo(e) && !dayOf(e) && !deadlineOf(e) && !isStar(e) && !e.extra?.next
  && dateKey(new Date(e.updatedAt)) < addDays(today, -30);

// Picked by hand first, then by date, then important ones, then the oldest. A
// day more than two weeks away can wait until after what has no date.
function byStep(today) {
  const far = addDays(today, 14);
  const at = (e) => {
    const day = dayOf(e) || startDay(e);
    return day ? `${day > far ? 2 : 0} ${day}` : '1';
  };
  return (a, b) => (b.extra?.next || '').localeCompare(a.extra?.next || '') || at(a).localeCompare(at(b))
    || isStar(b) - isStar(a) || (a.createdAt || '').localeCompare(b.createdAt || '');
}

// A project's open tasks, the next one first. '' stands for no project.
export const stepsOf = (entities, name, today = todayKey()) => entities
  .filter((e) => isTodo(e) && !isStale(e, today) && (name ? inProject(e, name) : !e.project))
  .sort(byStep(today));

// A few tasks without a date to choose from, taking the projects in turn.
// `page` moves on to the next few. What Today lists anyway is left out.
export function nextUp(entities, names, page = 0, size = 4, today = todayKey()) {
  const listed = new Set(comingUp(entities, today));
  const free = undated(entities).filter((e) => !listed.has(e) && !(dueOf(e) && dueOf(e) <= today));
  const lines = [...names, ''].map((name) => stepsOf(free, name, today));
  const all = [];
  for (let n = 0; lines.some((l) => l[n]); n += 1) for (const l of lines) if (l[n]) all.push(l[n]);
  const from = (page % Math.max(1, Math.ceil(all.length / size))) * size;
  return { list: all.slice(from, from + size), count: all.length };
}

// ---- goals ----

// How far along a goal is, counting the tasks of the project it's part of, any
// linked to it, and its own steps. Repeating tasks never end, so they don't count.
export function goalProgress(entities, goal, today = todayKey()) {
  const tasks = entities.filter((e) => e.type === 'task' && !repeats(e)
    && ((goal.project && inProject(e, goal.project)) || (e.linkedTo || []).includes(goal.id)));
  const steps = goal.extra?.milestones || [];
  const next = tasks.filter((e) => isOpen(e) && !isStale(e, today)).sort(byStep(today))[0] || null;
  return {
    next,
    step: steps.find((s) => !s.done) || null,
    done: tasks.filter((e) => !isOpen(e)).length + steps.filter((s) => s.done).length,
    total: tasks.length + steps.length,
    tasks: tasks.length,
  };
}

// ---- a draft of the week ----

const FULL = 3; // tasks that fit on a day with nothing else on it
const LEFTOVERS = 3; // more than this from before would push out everything else

// Suggests a day for what's due, a few things left over from before, and one
// next step for each project (`names`) that has nothing planned yet: a list of
// { id, day, why }, where why is 'due', 'late' or 'step'. `hours` says how much
// of a day is already taken; every three hours leaves room for one task less.
export function draftWeek(entities, names, hours = () => 0, today = todayKey()) {
  const days = Array.from({ length: WEEK }, (_, n) => addDays(today, n + 1));
  const last = days.at(-1);
  const room = new Map(days.map((d) => [d, FULL - Math.floor(hours(d) / 3)
    - itemsOn(entities, d, today).filter((p) => isTodo(p.e) && !p.due).length]));
  const roomiest = (some) => some.reduce((best, d) => (room.get(d) > room.get(best) ? d : best));
  const draft = [];
  const put = (e, why, day) => {
    room.set(day, room.get(day) - 1);
    draft.push({ id: e.id, day, why });
  };
  const has = (e) => draft.some((x) => x.id === e.id);
  const ours = (e) => !e.project || names.some((name) => inProject(e, name));
  const ahead = (e) => dayOf(e) >= today;

  // These have to go somewhere, even on a full day: after the day to start and
  // before the deadline, if there's any time in between.
  const due = entities.filter((e) => isTodo(e) && !ahead(e) && !repeats(e) && dueOf(e) > today && (dueOf(e) <= last || startDay(e) <= last))
    .sort((a, b) => deadlineOf(a).localeCompare(deadlineOf(b)));
  for (const e of due) {
    const end = [addDays(dueOf(e), -1), last].sort()[0];
    const fits = days.filter((d) => d <= end && d >= startDay(e));
    put(e, 'due', fits.length ? roomiest(fits) : days.findLast((d) => d <= end) || days[0]);
  }
  // The rest only go where there's room.
  const fit = (e, why) => {
    const day = roomiest(days);
    if (room.get(day) > 0) put(e, why, day);
  };
  lateItems(entities, today).filter((e) => !has(e) && ours(e)).slice(0, LEFTOVERS).forEach((e) => fit(e, 'late'));
  for (const name of names) {
    const steps = stepsOf(entities, name, today);
    if (steps.some((e) => has(e) || (ahead(e) && dayOf(e) <= last))) continue;
    const next = steps.find((e) => !dayOf(e));
    if (next) fit(next, 'step');
  }
  return draft.sort((a, b) => a.day.localeCompare(b.day));
}
