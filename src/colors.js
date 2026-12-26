// Colors picked for events on the calendar, both Google's and the planner's own.
// Google's feed doesn't say what color anything is there, and its events are only
// ever a copy, so the picks are kept apart, in one entry that reaches every device:
//   extra.list = { <event>: { all: 4, days: { '2026-12-23': 7 } } }
// Numbers are places in HUES (ui.js). A day's own color beats the one for all.
import { store } from './store.js';
import { addDays, todayKey } from './utils.js';

const ID = 'event-colors';

export const picks = () => store.get(ID)?.extra?.list || {};

// A repeating event from Google is a separate copy each time, with only its name
// in common. (That also takes in the ones that were typed in week by week.)
const nameOf = ({ e }) => (e.google ? `${e.google.cal.name || ''}: ${e.title}` : e.id);
const timeOf = ({ e, start }) => (e.google ? e.google.at : start);

export function colorOf(p) {
  const pick = picks()[nameOf(p)];
  return pick?.days?.[timeOf(p)] ?? pick?.all ?? null;
}

// `list` with one event's color changed: every time it happens, or just this
// once. null goes back to the usual color.
export function pickColor(list, p, color, every) {
  const name = nameOf(p);
  const { [name]: old = {}, ...rest } = list;
  let pick = color === null ? {} : { all: color };
  if (!every) {
    const { [timeOf(p)]: was, ...others } = old.days || {};
    const recent = addDays(todayKey(), -90);
    const days = Object.fromEntries(Object.entries(others).filter(([at]) => at >= recent));
    if (color !== null) days[timeOf(p)] = color;
    pick = { ...('all' in old && { all: old.all }), ...(Object.keys(days).length && { days }) };
  }
  return Object.keys(pick).length ? { ...rest, [name]: pick } : rest;
}

export function savePicks(list) {
  if (store.get(ID)) store.update(ID, { extra: { list } });
  else store.add({ id: ID, type: 'order', title: 'Event colors', extra: { list } }); // sits in projects.json, next to their order
}
