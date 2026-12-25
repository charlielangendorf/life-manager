// Habit check-ins. A habit's log is { 'YYYY-MM-DD': { done, note } }.
import { addDays, startOfWeek, todayKey } from './utils.js';

export const isDayDone = (habit, day) => Boolean(habit.extra?.log?.[day]?.done);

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

export function toggleLog(log, day) {
  const next = { ...log };
  const note = next[day]?.note || '';
  if (!next[day]?.done) next[day] = { done: true, note };
  else if (note) next[day] = { done: false, note }; // a written note outlives the tick
  else delete next[day];
  return next;
}
