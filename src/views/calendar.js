// The calendar: a month or a week of tasks and events together, with the chosen
// day listed underneath. A phone always gets the month.
import { calendars, googleOn } from '../google.js';
import { layDay, hoursShown } from '../daygrid.js';
import { loadSettings, saveSettings } from '../store.js';
import { esc, todayKey, addDays, addMonths, startOfWeek, parseDay, fmt, fullDay, clock, plural, timeOf } from '../utils.js';
import { whenOf } from '../plan.js';
import {
  $, ICON, wide, route, actions, onDay, dayRows, doneOn, addPlus, addSpot, finished, projectClass, tintClass, googleTime, googleLink, googleDoes, openDialog, closeButton,
} from '../ui.js';
import { tintPicker } from '../tint.js';

const FITS = 4; // lines in one day of the month

// The month and day on show, kept while moving between pages. `ahead` is what
// it opens on: the next five weeks, starting with this one, instead of a month
// that may be nearly over.
export const calendar = { day: todayKey(), month: todayKey().slice(0, 7), ahead: true };
const AHEAD = 35;
const inAhead = (day) => day >= startOfWeek(todayKey()) && day < addDays(startOfWeek(todayKey()), AHEAD);
const show = (day) => Object.assign(calendar, { day, month: day.slice(0, 7), ahead: calendar.ahead && inAhead(day) });
const isWeek = () => wide.matches && loadSettings().calendar === 'week';
const left = (day) => onDay(day).filter((p) => !finished(p));

// Google's calendars each get a colour and the planner's own things have their
// project's, unless one was picked for the event itself.
const tone = (p) => {
  const { e } = p;
  if (tintClass(p)) return tintClass(p);
  if (e.google) return `g${Math.max(0, calendars().indexOf(e.google.cal)) % 4}`;
  return e.project ? projectClass(e.project) : '';
};

// One thing in the grid. Its full name and time are a click away.
function chip(p, { time = '', style = '', tall = false } = {}) {
  const { e, day, ghost, due } = p;
  const mine = !e.google;
  const pay = e.type === 'due';
  const does = pay ? `data-do="${e.due.card ? 'balances' : 'open'}" data-id="${esc(e.id)}"` : mine
    ? `data-do="open" data-id="${esc(e.id)}" ${ghost ? '' : 'draggable="true"'}`
    : googleDoes(e, day);
  const mark = pay ? ICON.card : due ? ICON.flag : (mine && e.type === 'task' && '<i></i>') || '';
  return `<button type="button" class="ev ${tone(p)} ${tintClass(p) && 'picked'} ${pay ? 'pay' : mine ? e.type : 'google'} ${ghost ? 'ghost' : ''} ${tall ? 'tall' : ''}" ${does} ${style ? `style="${style}"` : ''} title="${esc(e.title)}${pay ? ' due' : ''}">${mark}<span class="ttl">${esc(e.title)}</span>${time ? `<small>${time}</small>` : ''}</button>`;
}

const startTime = (p) => (p.start === p.day && !p.due ? timeOf(whenOf(p.e)) : '');
const short = (time) => (time ? clock(time).replace(/ ([ap])m$/, '$1') : '');

const dayButton = (day, label, count) => `<button type="button" class="num" data-do="day" data-day="${day}" aria-pressed="${day === calendar.day}" aria-label="${fullDay(day)}, ${plural(count, 'item')}">${label}</button>`;
const plus = (day) => addPlus({ day }, `Add on ${fullDay(day)}`, { does: 'addday' });
const cls = (day) => `${day === todayKey() ? 'now' : ''} ${day === calendar.day ? 'sel' : ''}`;

function monthGrid() {
  const { ahead } = calendar;
  const first = ahead ? startOfWeek(todayKey()) : `${calendar.month}-01`;
  const lead = parseDay(first).getDay();
  const length = ahead ? AHEAD : parseDay(addDays(addMonths(first, 1), -1)).getDate();
  const cells = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, n) => addDays(first, n - lead));
  const number = (day) => (day.endsWith('-01') ? `<b class="first">${fmt(day, { month: 'short' })} 1</b>` : `<b>${Number(day.slice(8))}</b>`);
  const names = (list) => {
    const fit = list.length > FITS ? list.slice(0, FITS - 1) : list;
    const more = list.length - fit.length;
    return fit.map((p) => chip(p, { time: short(startTime(p)) })).join('') + (more ? `<span class="more">${more} more</span>` : '');
  };
  const dots = (list) => `<span class="dots">${list.slice(0, 3).map((p) => `<i class="${tone(p)}"></i>`).join('')}</span>`;
  return `<div class="month">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<small aria-hidden="true">${d}</small>`).join('')}
    ${cells.map((day) => {
    const list = left(day);
    return `<div class="cell ${ahead || day.startsWith(calendar.month) ? '' : 'out'} ${cls(day)}" data-drop="${day}">${dayButton(day, number(day), list.length)}${wide.matches ? plus(day) + names(list) : dots(list)}</div>`;
  }).join('')}</div>`;
}

function weekGrid() {
  const first = startOfWeek(calendar.day);
  const days = [0, 1, 2, 3, 4, 5, 6].map((n) => {
    const day = addDays(first, n);
    const list = left(day);
    return { day, count: list.length, ...layDay(list) };
  });
  const [from, to] = hoursShown(days);
  const block = (b) => {
    if (b.to <= from) return ''; // the small hours of something from last night
    const top = Math.max(b.from, from);
    const time = b.p.e.google && b.of === 1 ? googleTime(b.p.e, b.p) : clock(timeOf(whenOf(b.p.e)));
    const tall = b.to - top >= 0.95; // room for the time under the name
    const lines = Math.max(1, Math.floor((b.to - top) * 2.3 - 1.1));
    return chip(b.p, { tall, time: tall ? time : '', style: `--s:${top - from};--d:${b.to - top};--c:${b.col};--of:${b.of};--lines:${lines}` });
  };
  const heads = days.map(({ day, count }) => `<div class="wd ${cls(day)}">${dayButton(day, `${fmt(day, { weekday: 'short' })}<b>${Number(day.slice(8))}</b>`, count)}${plus(day)}</div>`).join('');
  const whole = days.map((d) => `<div class="wa" data-drop="${d.day}">${d.whole.map((p) => chip(p)).join('')}</div>`).join('');
  const labels = Array.from({ length: to - from }, (_, n) => `<small>${n ? clock(`${from + n}:00`) : ''}</small>`).join('');
  const columns = days.map(({ day, timed }) => `<div class="wc" data-drop="${day}">${timed.map(block).join('')}${day === todayKey() ? `<hr data-from="${from}" data-to="${to}">` : ''}</div>`).join('');
  return `<div class="week" style="--rows:${to - from}"><span></span>${heads}
    ${days.some((d) => d.whole.length) ? `<small class="wl">All day</small>${whole}` : ''}
    <div class="hrs" aria-hidden="true">${labels}</div>${columns}</div>`;
}

// The line for the time it is now.
export function moveNow() {
  const line = $('.week hr');
  if (!line) return;
  const now = new Date();
  const at = now.getHours() + now.getMinutes() / 60;
  line.hidden = at < Number(line.dataset.from) || at > Number(line.dataset.to);
  line.style.setProperty('--s', at - Number(line.dataset.from));
}

function weekName() {
  const first = startOfWeek(calendar.day);
  const last = addDays(first, 6);
  const long = (day) => fmt(day, { month: 'long', day: 'numeric' });
  return `${long(first)} to ${first.slice(0, 7) === last.slice(0, 7) ? Number(last.slice(8)) : long(last)}`;
}

function monthName() {
  if (!calendar.ahead) return fmt(`${calendar.month}-01`, { month: 'long', year: 'numeric' });
  const first = startOfWeek(todayKey());
  const day = (d) => fmt(d, { month: 'short', day: 'numeric' });
  return `${day(first)} to ${day(addDays(first, AHEAD - 1))}`;
}

export function calendarPage() {
  const week = isWeek();
  const today = todayKey();
  const unit = week ? 'week' : 'month';
  const here = week ? startOfWeek(calendar.day) === startOfWeek(today) : calendar.ahead;
  const names = calendars() || [];
  const views = ['month', 'week'].map((v) => `<button type="button" data-do="calview" data-k="${v}" aria-pressed="${v === unit}">${v === 'week' ? 'Week' : 'Month'}</button>`).join('');
  return `<h1>Calendar</h1>
    <div class="mhead"><h2>${week ? weekName() : monthName()}</h2><span><button type="button" class="icon" data-do="turn" data-n="-1" aria-label="Previous ${unit}">‹</button><button type="button" class="icon" data-do="turn" data-n="1" aria-label="Next ${unit}">›</button></span>${here ? '' : '<button type="button" class="lnk" data-do="nowday">Today</button>'}${wide.matches ? `<div class="seg" role="group" aria-label="Show">${views}</div>` : ''}</div>
    ${week ? weekGrid() : monthGrid()}
    ${names.length > 1 ? `<p class="key">${names.map((c, i) => `<span><i class="g${i % 4}"></i>${esc(c.name || 'Google Calendar')}</span>`).join('')}</p>` : ''}
    <section id="theday" data-drop="${calendar.day}"><div class="th gap"><h2>${fullDay(calendar.day)}</h2>${addPlus({ at: calendar.day, day: calendar.day }, `Add on ${fullDay(calendar.day)}`, { main: true })}</div>${dayRows(calendar.day) || '<p class="note">Nothing planned.</p>'}${addSpot(calendar.day)}${doneOn(calendar.day)}</section>`;
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');

Object.assign(actions, {
  day(el) {
    show(el.dataset.day);
    actions.redraw();
    if (wide.matches) $('#theday')?.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  },
  // The + on a day in the grid. That day gets chosen too, so it's easy to see
  // where the task is going, but the month stays put.
  addday(el) {
    calendar.day = el.dataset.day;
    actions.redraw();
    actions.add(el);
  },
  turn(el) {
    const n = Number(el.dataset.n);
    if (isWeek()) show(addDays(calendar.day, 7 * n));
    else if (calendar.ahead) {
      // Back to the whole of this month, or on to the first one that's mostly new.
      calendar.ahead = false;
      calendar.month = (n < 0 ? todayKey() : addDays(startOfWeek(todayKey()), AHEAD + 6)).slice(0, 7);
    } else calendar.month = addMonths(`${calendar.month}-01`, n).slice(0, 7);
    actions.redraw();
  },
  nowday() {
    calendar.ahead = true;
    show(todayKey());
    actions.redraw();
  },
  calview(el) {
    // The week to open is the chosen day's, unless another month is showing.
    if (el.dataset.k === 'month') calendar.ahead = inAhead(calendar.day);
    else if (!calendar.ahead && !calendar.day.startsWith(calendar.month)) show(`${calendar.month}-01`);
    saveSettings({ calendar: el.dataset.k });
    actions.redraw();
  },
  // A Google event in full. Only its color can be changed here.
  gevent(el) {
    const p = googleOn(el.dataset.day)[el.dataset.k];
    if (!p) return;
    const { where, cal } = p.e.google;
    openDialog(`<div class="dh"><h1>${esc(p.e.title)}</h1>${closeButton}</div>
      <p>${fmt(p.day, { weekday: 'long', month: 'long', day: 'numeric' })}<br>${esc(googleTime(p.e, p))}</p>${where ? `<p>${esc(where)}</p>` : ''}
      ${cal.name ? `<p class="sub">${esc(cal.name)}</p>` : ''}${tintPicker(p)}${cal.google ? `<a class="lnk" href="${googleLink(p.day)}" target="_blank" rel="noopener">Open in Google Calendar</a>` : ''}`);
  },
});

wide.addEventListener('change', () => route()[0] === 'calendar' && actions.redraw());
