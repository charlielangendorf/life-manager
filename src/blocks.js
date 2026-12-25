// The blocks on a project's page: which column each one sits in, and what the
// ones that fill themselves in show. Pure functions, so they can be tested alone.
//
// What's saved is only an order: { cols: [[key, …], [key, …]], off: [key, …] }.
// A key is the id of a heading, notepad or checklist, or one of these words:
//   tasks   what isn't under a heading; always there
//   links   the project's links; there once it has one, unless taken off
//   dates   its deadlines and events; there when it's asked for
//   more    its reading, trips and people; there when it has any, unless taken off
import { addDays, timeOf } from './utils.js';
import { dayOf, deadlineOf, isOpen, occurrenceOn, whenOf } from './plan.js';

// `heads` and `papers` are the ids that exist, and `auto` the words with
// something to show. Anything missing from the saved order goes at the end of
// its usual column, so nothing can get lost, whichever device saved it.
export function arrange(saved, { heads = [], papers = [], auto = [] } = {}) {
  const off = saved?.off || [];
  const usual = new Map([['tasks', 0], ...heads.map((k) => [k, 0]), ...papers.map((k) => [k, 1]),
    ...auto.filter((k) => !off.includes(k)).map((k) => [k, 1])]);
  const seen = new Set();
  const cols = [0, 1].map((n) => (saved?.cols?.[n] || []).filter((k) => {
    if (seen.has(k) || !(usual.has(k) || k === 'links' || k === 'dates')) return false;
    seen.add(k);
    return true;
  }));
  for (const [k, n] of usual) {
    if (seen.has(k)) continue;
    if (k === 'tasks') cols[0].unshift(k);
    else cols[n].push(k);
  }
  return cols;
}

// One place up or down the page as a phone shows it: the first column, then
// the second. Only the block that moves can change column.
export function shift(cols, key, step) {
  const flat = cols.flat();
  const past = flat[flat.indexOf(key) + step];
  if (!past) return cols;
  const next = cols.map((c) => c.filter((k) => k !== key));
  const col = next.find((c) => c.includes(past));
  col.splice(col.indexOf(past) + (step > 0 ? 1 : 0), 0, key);
  return next;
}

// Across to the other column, at about the same height.
export function across(cols, key, to) {
  const from = cols.findIndex((c) => c.includes(key));
  if (from === to) return cols;
  const next = cols.map((c) => c.filter((k) => k !== key));
  next[to].splice(cols[from].indexOf(key), 0, key);
  return next;
}

// Headings in the order they have on the page, for the places that list them.
export function inOrder(sections, cols) {
  const flat = cols.flat();
  const at = (s) => (flat.includes(s.id) ? flat.indexOf(s.id) : flat.length);
  return [...sections].sort((a, b) => at(a) - at(b));
}

// The day an event is on, or comes round again, as { start, day }: `day` is
// today for one that has already started. Repeats are looked for a year ahead.
function nextTime(e, today) {
  if (dayOf(e) >= today) return { start: dayOf(e), day: dayOf(e) };
  for (let n = 0; n <= 366; n += 1) {
    const day = addDays(today, n);
    const start = occurrenceOn(e, day);
    if (start) return { start, day };
  }
  return null;
}

// Everything with a fixed date: events to come, deadlines and goals, soonest
// first. The day a task is planned for isn't one, since it can be moved.
export function datesOf(list, today) {
  return list.filter(isOpen).flatMap((e) => {
    if (e.type === 'event' && dayOf(e)) {
      const next = nextTime(e, today);
      return next ? [{ e, ...next, time: next.start === next.day ? timeOf(whenOf(e)) : '' }] : [];
    }
    const due = e.type === 'goal' ? e.dueDate : deadlineOf(e);
    return due ? [{ e, day: due.slice(0, 10), start: due.slice(0, 10), time: timeOf(due), due: true }] : [];
  }).sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
}

// Take the lines the cursor or selection touches out of a notepad's text.
// Returns the names they make, without bullets, and the text that's left.
export function takeLines(text, from, to = from) {
  const start = from ? text.lastIndexOf('\n', from - 1) + 1 : 0;
  // A selection that ends at the very start of a line doesn't touch it.
  const last = to > from && text[to - 1] === '\n' ? to - 1 : to;
  const stop = text.indexOf('\n', last);
  const end = stop === -1 ? text.length : stop;
  const names = text.slice(start, end).split('\n')
    .map((s) => s.replace(/^\s*(?:[-*•–]|\[[ x]?\]|\d+[.)])\s+/i, '').trim()).filter(Boolean);
  const before = text.slice(0, start);
  const after = text.slice(end + 1);
  return { names, text: after ? before + after : before.replace(/\n$/, ''), at: start };
}
