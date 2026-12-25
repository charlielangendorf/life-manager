// Habit check-ins. A habit's log is { 'YYYY-MM-DD': { done, partly, note } }.
// A day that went partly well still counts as done: showing up is the point.
import { addDays, dateKey, startOfWeek, todayKey } from './utils.js';

export const isDayDone = (habit, day) => Boolean(habit.extra?.log?.[day]?.done);

// 'done', 'partly' or ''.
export function markOf(habit, day) {
  const entry = habit.extra?.log?.[day];
  if (!entry?.done) return '';
  return entry.partly ? 'partly' : 'done';
}
// The same for a button that can be on, half on or off.
export const pressed = (habit, day) => ({ done: 'true', partly: 'mixed' }[markOf(habit, day)] || 'false');

const countFrom = (habit, start) => [0, 1, 2, 3, 4, 5, 6].filter((n) => isDayDone(habit, addDays(start, n))).length;

export function weeklyTarget(habit) {
  if (habit.extra?.frequency !== 'weekly') return 0;
  return Math.min(7, Math.max(1, Math.round(Number(habit.extra.weeklyTarget)) || 1));
}

// "5 of 7" for a daily habit, "2 of 3 this week" for a weekly one. There is
// no streak on purpose: one missed day shouldn't wipe out the rest.
export function progress(habit, today = todayKey()) {
  const target = weeklyTarget(habit);
  if (target) return `${countFrom(habit, startOfWeek(today))} of ${target} this week`;
  return `${countFrom(habit, addDays(today, -6))} of 7`;
}

export function setMark(log, day, mark) {
  const next = { ...log };
  const note = next[day]?.note || '';
  if (mark || note) next[day] = { done: Boolean(mark), ...(mark === 'partly' && { partly: true }), note }; // a written note outlives the mark
  else delete next[day];
  return next;
}

// What pressing a day does: done, then partly, then clear.
export const nextMark = (mark) => ({ '': 'done', done: 'partly', partly: '' }[mark]);

// The last 365 days as rows, one for each month: { month, days }.
export function yearRows(today = todayKey()) {
  const rows = [];
  for (let n = -364; n <= 0; n += 1) {
    const day = addDays(today, n);
    const month = day.slice(0, 7);
    if (rows.at(-1)?.month !== month) rows.push({ month, days: [] });
    rows.at(-1).days.push(day);
  }
  return rows;
}

// The first day that says anything about a habit: when it was added, or an
// earlier day filled in since.
export function startOf(habit) {
  const logged = Object.keys(habit.extra?.log || {}).filter((day) => isDayDone(habit, day));
  return [dateKey(new Date(habit.createdAt || 0)), ...logged].sort()[0];
}
