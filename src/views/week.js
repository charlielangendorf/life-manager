// The plan for the next seven days on the Week in review page. It arrives
// already drafted: change a day or take something off, then add the rest.
import { store, loadSettings, saveSettings } from '../store.js';
import { esc, addDays, fmt, plural, relDay, todayKey } from '../utils.js';
import { dayOf, deadlineOf, isOpen, moveTo } from '../plan.js';
import { draftWeek } from '../ahead.js';
import { layDay } from '../daygrid.js';
import { $, ICON, actions, act, onDay, projectTag, currentProjects } from '../ui.js';

let kept = null; // the draft once it's been changed by hand, so the rest of it stays put

export const forgetDraft = () => { kept = null; };

// Hours that day's events take up, leaving out the ones that last all day.
const hours = (day) => layDay(onDay(day).filter((p) => p.e.type === 'event')).timed.reduce((sum, b) => sum + b.to - b.from, 0);

// What's still there to plan, in case something was done or moved elsewhere.
function draft() {
  if (!kept) return draftWeek(store.entities, currentProjects(), hours);
  return kept.filter(({ id }) => {
    const e = store.get(id);
    return e && isOpen(e) && !(dayOf(e) >= todayKey());
  });
}

const WHY = {
  due: (e) => `Due ${relDay(deadlineOf(e).slice(0, 10))}`,
  late: (e) => `Left over from ${relDay(dayOf(e))}`,
  step: () => 'Next step',
};

function line(x) {
  const e = store.get(x.id);
  const days = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(todayKey(), n));
  return `<li class="row plan" data-id="${esc(e.id)}"><div class="what"><button type="button" class="ttl" data-do="open">${esc(e.title)}</button><span class="when">${esc(WHY[x.why](e))}</span></div>${projectTag(e)}
    <select data-change="draftday" aria-label="Day for ${esc(e.title)}">${days.map((d) => `<option value="${d}" ${d === x.day ? 'selected' : ''}>${fmt(d, { weekday: 'short' })}</option>`).join('')}</select>
    <button type="button" class="icon" data-do="undraft" aria-label="Not this week: ${esc(e.title)}" title="Not this week">${ICON.close}</button></li>`;
}

// What's on that day already, in a few words.
function taken(day) {
  const h = Math.round(hours(day) * 2) / 2;
  const tasks = onDay(day).filter((p) => p.e.type === 'task' && isOpen(p.e) && !p.due).length; // a deadline isn't a plan
  return [h && `${h} ${h === 1 ? 'hour' : 'hours'} of events`, tasks && plural(tasks, 'task')].filter(Boolean).join(', ');
}

// Whether today's draft has been added, and not undone since.
function isPlanned() {
  const { day, ids = [] } = loadSettings().drafted || {};
  return day === todayKey() && ids.some((id) => store.get(id) && dayOf(store.get(id)) >= day);
}

export function weekPlan() {
  const list = draft();
  const title = '<h2>A plan for your next 7 days</h2>';
  if (isPlanned() && !kept) {
    return `${title}<p class="note">It’s on your list. <a class="lnk" href="#/upcoming">See the week</a> or <button type="button" class="lnk" data-do="redraft">look for more</button>.</p>`;
  }
  if (!list.length) return `${title}<p class="note">Nothing to plan. What’s due soon and the next step of each project show up here.</p>`;
  const days = [...new Set(list.map((x) => x.day))].sort();
  return `${title}<p class="sub">Change a day or take something off, then add the rest.</p>
    ${days.map((day) => `<section class="day"><h2 class="head">${fmt(day, { weekday: 'long' })}<span>${taken(day)}</span></h2><ul>${list.filter((x) => x.day === day).map(line).join('')}</ul></section>`).join('')}
    <p class="end"><button type="button" class="stampbtn" data-do="takeweek">Add ${list.length === 1 ? 'it' : `these ${list.length}`} to my week</button></p>`;
}

const idOf = (el) => el.closest('[data-id]').dataset.id;

Object.assign(actions, {
  draftday(select) {
    const id = idOf(select);
    kept = draft().map((x) => (x.id === id ? { ...x, day: select.value } : x));
    actions.redraw();
    $(`.plan[data-id="${CSS.escape(id)}"] select`)?.focus({ preventScroll: true });
  },
  undraft(button) {
    const id = idOf(button);
    kept = draft().filter((x) => x.id !== id);
    actions.redraw();
  },
  takeweek() {
    const list = draft();
    kept = null;
    saveSettings({ drafted: { day: todayKey(), ids: list.map((x) => x.id) } });
    act(`${plural(list.length, 'task')} planned`, () => list.forEach((x) => store.update(x.id, moveTo(store.get(x.id), x.day))));
  },
  redraft() {
    saveSettings({ drafted: null });
    actions.redraw();
  },
  planweek() {
    window.location.hash = '#/notebook/review';
  },
});
