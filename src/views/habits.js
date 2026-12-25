// Each habit as five weeks of days, or as a year of dots. Any past day can be
// marked as done, partly done or not done.
import { store, loadSettings, saveSettings } from '../store.js';
import { esc, cap, todayKey, addDays, addMonths, parseDay, startOfWeek, fmt, fullDay } from '../utils.js';
import { markOf, pressed, progress, setMark, nextMark, yearRows, startOf, weeklyTarget } from '../habits.js';
import { $, wide, actions, act, openDialog, closeDialog, closeButton } from '../ui.js';

const MARKS = [['done', 'Done'], ['partly', 'Partly'], ['', 'Not done']];
const isYear = () => loadSettings().habits === 'year';
const editButton = (h) => `<button type="button" class="lnk" data-do="open" aria-label="Edit ${esc(h.title)}">Edit</button>`;

function count(h) {
  const text = progress(h);
  return weeklyTarget(h) ? text : `${text.replace('of', 'of the last')} days`;
}

function weeks(h) {
  const today = todayKey();
  const start = addDays(startOfWeek(today), -28);
  const days = Array.from({ length: 35 }, (_, n) => addDays(start, n));
  return `<section class="hcard" data-id="${esc(h.id)}"><div><h2>${esc(h.title)}</h2>${h.extra?.cue ? `<p>${esc(cap(h.extra.cue))}</p>` : ''}
    <p class="sub">${count(h)}</p>${h.notes ? `<p class="sub">${esc(h.notes)}</p>` : ''}
    ${editButton(h)}</div>
    <div class="hgrid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<small aria-hidden="true">${d}</small>`).join('')}
    ${days.map((d) => (d > today ? `<em aria-hidden="true">${Number(d.slice(8))}</em>`
    : `<button type="button" class="${d === today ? 't' : ''}" data-do="habit" data-day="${d}" aria-pressed="${pressed(h, d)}" aria-label="${esc(h.title)}, ${fullDay(d)}"><span>${Number(d.slice(8))}</span></button>`)).join('')}</div></section>`;
}

const nameOf = (mark) => MARKS.find(([m]) => m === mark)[1];

function year(h) {
  const today = todayKey();
  const start = startOf(h);
  const list = yearRows(today);
  const marks = list.flatMap((r) => r.days).map((d) => markOf(h, d));
  const n = (mark) => marks.filter((m) => m === mark).length;
  // Where each dot goes: on a wide screen a column for every week (--w) and a
  // row for every weekday (--r), on a phone a row for every month (--m).
  const before = parseDay(list[0].days[0]).getDay();
  let n365 = before;
  // Only today's dot is a stop for the Tab key; the arrow keys reach the rest.
  const dot = (d, m) => {
    const mark = markOf(h, d);
    const at = `--w:${Math.floor(n365 / 7) + 2};--r:${(n365 % 7) + 2};--m:${m + 1};--d:${Number(d.slice(8)) + 1}`;
    n365 += 1;
    return `<button type="button" class="${mark} ${d === today ? 't' : ''} ${!mark && d < start ? 'early' : ''}" style="${at}" data-do="markday" data-day="${d}" ${d === today ? '' : 'tabindex="-1"'} title="${fullDay(d)}" aria-label="${fullDay(d)}, ${nameOf(mark).toLowerCase()}"></button>`;
  };
  return `<section class="ycard" data-id="${esc(h.id)}"><div class="th"><h2>${esc(h.title)}</h2>${editButton(h)}</div>
    <p class="sub">${esc([h.extra?.cue && cap(h.extra.cue), count(h), `${n('done')} done and ${n('partly')} partly in a year`].filter(Boolean).join(', '))}</p>
    <div class="year" role="group" aria-label="${esc(h.title)}, the last 365 days">${['Mon', 'Wed', 'Fri'].map((d, i) => `<small class="wname" style="--r:${i * 2 + 3}" aria-hidden="true">${d}</small>`).join('')}
    ${list.map((r, m) => `<small class="${m || r.days.length > 20 ? '' : 'part'}" style="--w:${Math.floor(n365 / 7) + 2};--m:${m + 1}" aria-hidden="true">${fmt(`${r.month}-01`, { month: 'short' })}</small>${r.days.map((d) => dot(d, m)).join('')}`).join('')}</div></section>`;
}

export function habits() {
  const list = store.all('habit');
  const views = [['weeks', '5 weeks'], ['year', 'Year']].map(([k, label]) => `<button type="button" data-do="habitview" data-k="${k}" aria-pressed="${(k === 'year') === isYear()}">${label}</button>`).join('');
  const key = MARKS.map(([m, label]) => `<span><i class="mark ${m}"></i>${label}</span>`).join('');
  const how = isYear() ? `<p class="key">${key}</p>` : '<p class="sub">Tap a day for done, again for partly, and again to clear it.</p>';
  return `<div class="htop"><h1>Habits</h1>${list.length ? `<div class="seg" role="group" aria-label="Show">${views}</div>` : ''}</div>
    ${list.length ? how : '<p class="sub">Pick something small and tie it to a moment in your day.</p>'}
    ${list.map(isYear() ? year : weeks).join('')}
    <h2><label for="hname">Add a habit</label></h2>
    <form class="mini" data-form="habit"><input id="hname" placeholder="Stretch" autocomplete="off" data-first><label class="sr" for="hcue">When</label><input id="hcue" placeholder="after breakfast" autocomplete="off"><button class="lnk">Add</button></form>`;
}

const put = (h, day, mark, said = '') => act(said, () => store.update(h.id, { extra: { ...h.extra, log: setMark(h.extra?.log, day, mark) } }));

// ---- one day, chosen from the year: the dots are too small to press twice ----

let chosen = null; // { id, day }

function askDay(id, day) {
  const h = store.get(id);
  const turn = (n, label, sign) => `<button type="button" class="icon" data-do="turnday" data-n="${n}" aria-label="${label}" ${addDays(day, n) > todayKey() ? 'disabled hidden' : ''}>${sign}</button>`;
  openDialog(`<div class="dh"><div class="turn">${turn(-1, 'The day before', '‹')}<h1>${fullDay(day)}</h1>${turn(1, 'The day after', '›')}</div>${closeButton}</div><p class="sub">${esc(h.title)}</p>
    <div class="opts">${MARKS.map(([m, label]) => `<button type="button" class="chip ${markOf(h, day) === m ? 'on' : ''}" data-do="setmark" data-k="${m}" aria-pressed="${markOf(h, day) === m}"><i class="mark ${m}"></i>${label}</button>`).join('')}</div>`);
  chosen = { id, day };
}

Object.assign(actions, {
  habit(button) {
    const { day } = button.dataset;
    const h = store.get(button.closest('[data-id]').dataset.id);
    if (!h) return;
    const mark = nextMark(markOf(h, day));
    put(h, day, mark, mark === 'partly' ? 'Partly done. Tap again to clear it' : '');
  },
  habitview({ dataset }) {
    saveSettings({ habits: dataset.k });
    actions.redraw();
  },
  markday(dot) {
    askDay(dot.closest('[data-id]').dataset.id, dot.dataset.day);
  },
  turnday({ dataset }) {
    askDay(chosen.id, addDays(chosen.day, Number(dataset.n)));
  },
  setmark({ dataset }) {
    const h = store.get(chosen.id);
    const { day } = chosen;
    closeDialog();
    if (h && markOf(h, day) !== dataset.k) put(h, day, dataset.k);
  },
});

document.addEventListener('keydown', (ev) => {
  const dot = ev.target.closest?.('.year button');
  if (!dot || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const { day } = dot.dataset;
  const step = { ArrowLeft: [-7, -1], ArrowRight: [7, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[ev.key];
  if (!step) return;
  const to = wide.matches ? addDays(day, step[0]) : step[1] ? addDays(day, step[1]) : addMonths(day, step[0]);
  ev.preventDefault();
  $(`[data-day="${to}"]`, dot.parentNode)?.focus();
});

export function addHabit() {
  const title = $('#hname').value.trim();
  const cue = $('#hcue').value.trim();
  if (!title) return;
  $('#hname').value = '';
  $('#hcue').value = '';
  act('Habit added', () => store.add({ type: 'habit', title, extra: { frequency: 'daily', log: {}, cue } }));
}
