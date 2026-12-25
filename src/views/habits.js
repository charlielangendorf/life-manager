// Five weeks of each habit, where any past day can be filled in or cleared.
import { store } from '../store.js';
import { esc, cap, todayKey, addDays, startOfWeek, fullDay } from '../utils.js';
import { isDayDone, progress, toggleLog, weeklyTarget } from '../habits.js';
import { $, actions, act } from '../ui.js';

function card(h) {
  const today = todayKey();
  const start = addDays(startOfWeek(today), -28);
  const days = Array.from({ length: 35 }, (_, n) => addDays(start, n));
  const count = progress(h, today);
  return `<section class="hcard" data-id="${esc(h.id)}"><div><h2>${esc(h.title)}</h2>${h.extra?.cue ? `<p>${esc(cap(h.extra.cue))}</p>` : ''}
    <p class="sub">${weeklyTarget(h) ? count : `${count.replace('of', 'of the last')} days`}</p>${h.notes ? `<p class="sub">${esc(h.notes)}</p>` : ''}
    <button type="button" class="lnk" data-do="open" aria-label="Edit ${esc(h.title)}">Edit</button></div>
    <div class="hgrid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<small aria-hidden="true">${d}</small>`).join('')}
    ${days.map((d) => (d > today ? `<em aria-hidden="true">${Number(d.slice(8))}</em>`
    : `<button type="button" class="${d === today ? 't' : ''}" data-do="habit" data-day="${d}" aria-pressed="${isDayDone(h, d)}" aria-label="${esc(h.title)}, ${fullDay(d)}"><span>${Number(d.slice(8))}</span></button>`)).join('')}</div></section>`;
}

export function habits() {
  const list = store.all('habit');
  return `<h1>Habits</h1><p class="sub">${list.length ? 'Tap any day to fill it in or clear it.' : 'Pick something small and tie it to a moment in your day.'}</p>
    ${list.map(card).join('')}
    <h2><label for="hname">Add a habit</label></h2>
    <form class="mini" data-form="habit"><input id="hname" placeholder="Stretch" autocomplete="off" data-first><label class="sr" for="hcue">When</label><input id="hcue" placeholder="after breakfast" autocomplete="off"><button class="lnk">Add</button></form>`;
}

actions.habit = (button) => {
  const { id } = button.closest('[data-id]').dataset;
  const h = store.get(id);
  if (h) act('', () => store.update(id, { extra: { ...h.extra, log: toggleLog(h.extra?.log, button.dataset.day) } }));
};

export function addHabit() {
  const title = $('#hname').value.trim();
  const cue = $('#hcue').value.trim();
  if (!title) return;
  $('#hname').value = '';
  $('#hcue').value = '';
  act('Habit added', () => store.add({ type: 'habit', title, extra: { frequency: 'daily', log: {}, cue } }));
}
