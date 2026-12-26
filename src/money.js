// Sums and dates for the money page. Pure functions, so they can be tested alone.
import { addDays, addMonths, pad, parseDay, todayKey } from './utils.js';

const add = (list, key) => list.reduce((n, x) => n + (Number(x[key]) || 0), 0);

// What was in every account and owed on every card on one day.
export function standing(accounts = []) {
  const have = add(accounts.filter((a) => !a.owed), 'amount');
  const owe = add(accounts.filter((a) => a.owed), 'amount');
  return { have, owe, left: have - owe };
}

// The days worth comparing, oldest first, from a list with the newest first.
// Before cards were written down there was nothing to take off, so those days
// would look like a sudden drop.
export function comparable(days) {
  const cards = (d) => (d.extra.accounts || []).some((a) => a.owed);
  const stop = days[0] && cards(days[0]) ? days.findIndex((d) => !cards(d)) : -1;
  return (stop < 0 ? [...days] : days.slice(0, stop)).reverse();
}

// The next "15th" from today on; the 31st means the last day of a shorter
// month. With `month` (1 to 12) it comes once a year.
export function nextDue(day, today = todayKey(), month = 0) {
  const on = (first) => {
    const last = parseDay(addDays(addMonths(first, 1), -1)).getDate();
    return first.slice(0, 8) + pad(Math.min(day, last));
  };
  const first = month ? `${today.slice(0, 4)}-${pad(month)}-01` : `${today.slice(0, 7)}-01`;
  return on(first) >= today ? on(first) : on(addMonths(first, month ? 12 : 1));
}

export const perMonth = (bills) => bills.reduce((n, b) => n + (Number(b.extra.amount) || 0) / (b.extra.cadence === 'yearly' ? 12 : 1), 0);

export function spending(lines) {
  const [plan, spent] = [add(lines, 'planned'), add(lines, 'actual')];
  return { plan, spent, left: plan - spent };
}

// The category someone means by "food": the same name, or else the start of one.
export function matchLine(lines, name) {
  const want = name.toLowerCase();
  const names = lines.map((l) => String(l.category || '').toLowerCase());
  const same = names.indexOf(want);
  return same >= 0 ? same : names.findIndex((n) => n.startsWith(want));
}
