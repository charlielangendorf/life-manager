// The notebook: week in review, journal, goals, reading, links, money, people
// and trips. A page that has never been used stays out of the way.
import { store, loadSettings, saveSettings } from '../store.js';
import {
  esc, cap, uid, todayKey, addDays, addMonths, startOfWeek, fmt, shortDay, relDay, daysBetween,
  plural, ordinal, money, safeUrl, hostOf,
} from '../utils.js';
import { doneSince, lateItems, isOpen } from '../plan.js';
import { parseBill } from '../parse.js';
import { progress } from '../habits.js';
import { $, actions, act, toast, rows, noteRow, linkRow, fold, doneFold } from '../ui.js';
import { openEditor, openNew, READING } from '../editor.js';
import { goalNext, entryFor } from './plan.js';

// ---- which pages exist ----

const PAGES = {
  review: { name: 'Week in review', view: review, always: true },
  journal: { name: 'Journal', view: journal, type: 'journal' },
  goals: { name: 'Goals', view: goals, type: 'goal' },
  reading: { name: 'Reading', view: reading, type: 'reading' },
  links: { name: 'Links', view: links, type: 'bookmark' },
  money: { name: 'Money', view: finances, type: 'finance' },
  people: { name: 'People', view: people, type: 'contact', off: true },
  trips: { name: 'Trips', view: trips, type: 'trip', off: true },
};

const used = (key) => PAGES[key].type && store.all(PAGES[key].type).length > 0;

// Shown if it has anything in it, or if it was switched on by hand.
function shown(key) {
  const choice = loadSettings().pages?.[key];
  return Boolean(PAGES[key].always || used(key) || (choice ?? !PAGES[key].off));
}

export const pageList = () => Object.keys(PAGES).filter(shown).map((key) => ({ key, name: PAGES[key].name }));

export const pageOf = (type) => Object.keys(PAGES).find((key) => PAGES[key].type === type);

function choose(key, on) {
  saveSettings({ pages: { ...loadSettings().pages, [key]: on } });
}

export function notebook(key) {
  const page = PAGES[key];
  if (!page) return contents();
  const hide = !page.always && !used(key) ? `<p class="note"><button type="button" class="lnk" data-do="hidepage" data-k="${key}">Hide this page</button> until you need it.</p>` : '';
  return `<a class="lnk back" href="#/notebook">Notebook</a><h1>${page.name}</h1>${page.view()}${hide}`;
}

function contents() {
  const hidden = Object.keys(PAGES).filter((key) => !shown(key));
  const count = (key) => (key === 'review' ? `${doneSince(store.entities, addDays(todayKey(), -6)).length} done` : store.all(PAGES[key].type).length || '');
  return `<h1>Notebook</h1><ul class="toc">${pageList().map(({ key, name }) => `<li><a href="#/notebook/${key}">${name}<span>${count(key)}</span></a></li>`).join('')}
    <li class="phone"><a href="#/settings">Settings</a></li></ul>
    ${hidden.length ? `<p class="note">Pages you don’t use stay out of the way. Add: ${hidden.map((key) => `<button type="button" class="lnk" data-do="showpage" data-k="${key}">${PAGES[key].name}</button>`).join(', ')}</p>` : ''}`;
}

const addForm = (kind, hint) => `<form class="mini" data-form="${kind}"><label class="sr" for="mini">${hint}</label><input id="mini" placeholder="${hint}" autocomplete="off" data-first><button class="lnk">Add</button></form>`;
const none = (text) => `<p class="note">${text}</p>`;

// ---- week in review ----

const reviewFor = (day) => store.all('journal').find((e) => e.extra?.kind === 'weekly-review' && startOfWeek(e.date) === startOfWeek(day));

function review() {
  const today = todayKey();
  const done = doneSince(store.entities, addDays(today, -6));
  const late = lateItems(store.entities).length;
  const habits = store.all('habit');
  const past = store.all('journal').filter((e) => e.extra?.kind === 'weekly-review' && e !== reviewFor(today))
    .sort((a, b) => b.date.localeCompare(a.date));
  return `<p>You crossed off <mark>${plural(done.length, 'thing')}</mark> in the last 7 days${late ? `, and ${late} carried over` : ''}.</p>
    ${late ? '<button type="button" class="lnk" data-do="sort">Sort what carried over</button>' : ''}
    ${doneFold(done)}
    ${habits.length ? `<h2>Habits</h2><ul>${habits.map((h) => noteRow(h, { under: progress(h) })).join('')}</ul>` : ''}
    <h2><label for="review">What should next week be about?</label></h2>
    <textarea id="review" rows="3" data-save="review" data-day="${today}">${esc(reviewFor(today)?.extra.review?.nextFocus)}</textarea>
    ${past.length ? `<h2>Earlier weeks</h2><ul>${past.map((e) => {
    const r = e.extra.review || {};
    return noteRow(e, { title: [r.nextFocus, r.wentWell, r.slipping, e.notes].filter(Boolean).join(' ') || 'Nothing written', under: `Week of ${shortDay(startOfWeek(e.date))}`, cls: 'long' });
  }).join('')}</ul>` : ''}`;
}

// ---- journal ----

function journal() {
  const today = todayKey();
  const now = entryFor(today);
  const past = store.all('journal').filter((e) => e.extra?.kind !== 'weekly-review' && e !== now && (e.notes || '').trim())
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return `<label class="sr" for="jr">Today’s entry</label><textarea id="jr" rows="6" data-save="journal" data-day="${today}" placeholder="Start writing. It saves as you go.">${esc(now?.notes)}</textarea>
    <ul>${past.map((e) => noteRow(e, { title: e.notes, under: e.date ? cap(relDay(e.date)) : '', cls: 'long' })).join('')}</ul>`;
}

// Text typed straight into a page. Saved on every key, without redrawing.
export function saveText(el) {
  const { save, day, note } = el.dataset;
  const text = el.value;
  const quiet = { quiet: true };
  const short = (d) => fmt(d, { month: 'short', day: 'numeric' });
  if (save === 'note') {
    store.update(note, { notes: text }, quiet);
    return;
  }
  if (save === 'journal') {
    const e = entryFor(day);
    if (e) store.update(e.id, { notes: text }, quiet);
    else if (text.trim()) store.add({ type: 'journal', title: `Journal — ${short(day)}`, date: day, notes: text, extra: { kind: 'daily' } }, quiet);
    return;
  }
  const e = reviewFor(day);
  if (e) store.update(e.id, { extra: { ...e.extra, review: { ...e.extra.review, nextFocus: text } } }, quiet);
  else if (text.trim()) store.add({ type: 'journal', title: `Weekly review — week of ${short(startOfWeek(day))}`, date: day, extra: { kind: 'weekly-review', review: { wentWell: '', slipping: '', nextFocus: text } } }, quiet);
}

// ---- goals ----

function goals() {
  const all = store.all('goal');
  const open = all.filter(isOpen).sort((a, b) => (a.dueDate || '9').localeCompare(b.dueDate || '9'));
  const reached = all.filter((g) => !isOpen(g));
  return `${addForm('goal', 'Add a goal')}
    ${open.map((g) => {
    const steps = g.extra?.milestones || [];
    const linked = store.entities.filter((e) => (e.linkedTo || []).includes(g.id) && isOpen(e));
    return `<section class="goalset" data-id="${esc(g.id)}"><button type="button" class="goal" data-do="open"><b>${esc(g.title)}</b><span>${esc(cap(goalNext(g)) || 'Tap to add steps or a date')}</span></button>
      ${steps.length ? `<ul>${steps.map((m) => `<li class="row ${m.done ? 'done' : ''}"><button type="button" class="box" data-do="step" data-step="${esc(m.id)}" aria-pressed="${Boolean(m.done)}" aria-label="Cross off ${esc(m.title)}"></button><div class="what"><span class="ttl">${esc(m.title)}</span>${m.targetDate ? `<span class="when">By ${shortDay(m.targetDate)}</span>` : ''}</div></li>`).join('')}</ul>` : ''}
      ${linked.length ? none(`Working on it: ${linked.map((e) => esc(e.title)).join(', ')}`) : ''}</section>`;
  }).join('')}
    ${fold('reached', 'Reached', reached.length, `<ul>${reached.map((g) => noteRow(g)).join('')}</ul>`)}`;
}

actions.step = (button) => {
  const g = store.get(button.closest('[data-id]').dataset.id);
  const { step } = button.dataset;
  const list = g.extra.milestones.map((m) => (m.id === step ? { ...m, done: !m.done } : m));
  act(button.getAttribute('aria-pressed') === 'true' ? 'Back on the list' : 'Crossed off', () => store.update(g.id, { extra: { ...g.extra, milestones: list } }));
};

// ---- reading ----

function reading() {
  const all = store.all('reading').sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return `${addForm('reading', 'Add a book or article')}${['in-progress', 'todo', 'done'].map((status) => {
    const list = all.filter((e) => (e.status || 'todo') === status);
    return list.length ? `<h2>${READING[status]}</h2><ul>${list.map((e) => noteRow(e, {
      under: status === 'done' && e.extra?.takeaway ? e.extra.takeaway : [e.extra?.author, e.extra?.source].filter(Boolean).join(', '),
      side: status === 'done' ? '' : `<button type="button" class="lnk edge" data-do="read" aria-label="${status === 'todo' ? 'Start' : 'Finish'} ${esc(e.title)}">${status === 'todo' ? 'Start' : 'Finish'}</button>`,
    })).join('')}</ul>` : '';
  }).join('')}`;
}

actions.read = (button) => {
  const e = store.get(button.closest('[data-id]').dataset.id);
  const next = e.status === 'in-progress' ? 'done' : 'in-progress';
  act(next === 'done' ? 'Finished' : 'Moved to Reading', () => store.update(e.id, { status: next }));
};

// ---- links ----

function links() {
  const all = store.all('bookmark').sort((a, b) => a.title.localeCompare(b.title));
  return `${addForm('link', 'Paste a link, then a name for it')}<ul>${all.map((e) => linkRow(e)).join('')}</ul>`;
}

// ---- money ----

const total = (e) => (e.extra?.accounts || []).reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
const kind = (k) => store.all('finance').filter((e) => e.extra?.kind === k);
const snapshots = () => kind('networth').filter((e) => e.date).sort((a, b) => b.date.localeCompare(a.date));
const budgets = () => kind('budget').filter((e) => e.extra.month).sort((a, b) => b.extra.month.localeCompare(a.extra.month));
let budgetMonth = null;
const monthShown = () => budgetMonth || todayKey().slice(0, 7);

function trend(list) {
  if (list.length < 2) return '';
  const values = [...list].reverse().map(total);
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const points = values.map((v, i) => `${(4 + (i * 192) / (values.length - 1)).toFixed(1)},${(40 - ((v - low) / range) * 36).toFixed(1)}`);
  const [x, y] = points.at(-1).split(',');
  return `<svg class="trend" viewBox="0 0 200 44" role="img" aria-label="How the total has changed"><polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${x}" cy="${y}" r="4" fill="currentColor"/></svg>`;
}

function finances() {
  const bills = kind('bill').sort((a, b) => (a.extra.dueDay || 0) - (b.extra.dueDay || 0));
  const monthly = bills.reduce((sum, b) => sum + (Number(b.extra.amount) || 0) / (b.extra.cadence === 'yearly' ? 12 : 1), 0);
  const have = snapshots();
  const month = monthShown();
  const budget = budgets().find((b) => b.extra.month === month);
  const lines = budget?.extra.lines || [];
  const sum = (key) => lines.reduce((n, l) => n + (Number(l[key]) || 0), 0);
  const line = (name, plan, spent, cls = '') => `<tr class="${cls}"><th scope="row">${esc(name)}</th><td>${money(plan)}</td><td class="${spent > plan ? 'late' : ''}">${money(spent)}${spent > plan ? '<span class="sr"> over</span>' : ''}</td></tr>`;
  const amount = (n) => `<span class="aside">${money(n)}</span>`;
  return `<h2>Bills</h2>${bills.length ? `<p class="sub">About ${money(Math.round(monthly))} a month</p>` : ''}${addForm('bill', 'Add a bill, like “Rent 1,450 on the 1st”')}
    <ul>${bills.map((b) => noteRow(b, { under: `${b.extra.cadence === 'yearly' ? 'Yearly' : 'Monthly'}, due the ${ordinal(b.extra.dueDay || 1)}`, side: amount(b.extra.amount) })).join('')}</ul>
    <div class="th gap"><h2>What you have</h2><button type="button" class="lnk" data-do="snapshot">${have.length ? 'Update' : 'Add'}</button></div>
    ${have.length ? `<div class="have"><b>${money(total(have[0]))}</b>${trend(have)}</div>
    <ul>${have.map((e) => noteRow(e, { title: shortDay(e.date), under: (e.extra.accounts || []).map((a) => a.name).filter(Boolean).join(', '), side: amount(total(e)) })).join('')}</ul>` : none('Write down what’s in each account now and then, and the line shows how it changes.')}
    <div class="mhead gap"><h2>Budget</h2><span><button type="button" class="icon" data-do="budget" data-n="-1" aria-label="Previous month">‹</button><span class="mname">${fmt(`${month}-01`, { month: 'long', year: 'numeric' })}</span><button type="button" class="icon" data-do="budget" data-n="1" aria-label="Next month">›</button></span></div>
    ${lines.length ? `<table class="sums"><thead><tr><td></td><th scope="col">Planned</th><th scope="col">Spent</th></tr></thead><tbody>${lines.map((l) => line(l.category, l.planned, l.actual)).join('')}${line('Total', sum('planned'), sum('actual'), 'total')}</tbody></table>` : none('No budget for this month.')}
    <button type="button" class="lnk" data-do="editbudget">${lines.length ? 'Edit budget' : 'Set a budget'}</button>`;
}

// Start from last time's accounts or categories, so only the numbers change.
function addThenEdit(partial) {
  let e;
  act('', () => { e = store.add(partial); });
  openEditor(e);
}

Object.assign(actions, {
  snapshot() {
    const today = todayKey();
    const last = snapshots()[0];
    if (last?.date.slice(0, 10) === today) openEditor(last);
    else if (last) addThenEdit({ type: 'finance', title: `Net worth ${today}`, date: today, extra: { kind: 'networth', accounts: structuredClone(last.extra.accounts || []) } });
    else openNew({ type: 'finance', title: `Net worth ${today}`, date: today, extra: { kind: 'networth', accounts: [{ id: uid(), name: '', amount: 0 }] } });
  },
  budget(button) {
    budgetMonth = addMonths(`${monthShown()}-01`, Number(button.dataset.n)).slice(0, 7);
    actions.redraw();
  },
  editbudget() {
    const month = monthShown();
    const e = budgets().find((b) => b.extra.month === month);
    if (e) return openEditor(e);
    const earlier = budgets().find((b) => b.extra.month < month);
    const lines = (earlier?.extra.lines || []).map((l) => ({ ...l, id: uid(), actual: 0 }));
    const partial = { type: 'finance', title: `Budget ${month}`, extra: { kind: 'budget', month, lines } };
    if (lines.length) return addThenEdit(partial);
    partial.extra.lines = [{ id: uid(), category: '', planned: 0, actual: 0 }];
    return openNew(partial);
  },
});

// ---- people ----

function people() {
  const today = todayKey();
  const due = (e) => Boolean(e.extra?.nextFollowUp && e.extra.nextFollowUp <= today);
  const all = store.all('contact').sort((a, b) => due(b) - due(a) || a.title.localeCompare(b.title));
  const spoke = (e) => {
    const n = e.extra?.lastContacted ? daysBetween(e.extra.lastContacted, today) : null;
    if (n === null) return '';
    return n < 2 ? `Last spoke ${relDay(e.extra.lastContacted)}` : `Last spoke ${n} days ago`;
  };
  return `${addForm('contact', 'Add someone')}<ul>${all.map((e) => noteRow(e, {
    under: [due(e) ? `Follow up, from ${relDay(e.extra.nextFollowUp)}` : '', spoke(e), e.extra?.phone, e.extra?.email].filter(Boolean).join(', '),
    side: '<button type="button" class="lnk edge" data-do="spoke">Spoke today</button>',
    cls: due(e) ? 'due' : '',
  })).join('')}</ul>`;
}

actions.spoke = (button) => {
  const e = store.get(button.closest('[data-id]').dataset.id);
  const today = todayKey();
  const { nextFollowUp } = e.extra || {};
  act('Noted', () => store.update(e.id, { extra: { ...e.extra, lastContacted: today, nextFollowUp: nextFollowUp && nextFollowUp <= today ? null : nextFollowUp || null } }));
};

// ---- trips ----

function trips() {
  const today = todayKey();
  const last = (t) => (t.dueDate || t.date || '').slice(0, 10);
  const all = store.all('trip').sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
  const past = all.filter((t) => last(t) && last(t) < today).reverse();
  const card = (t) => {
    const items = t.extra?.checklist || [];
    const dates = [t.date, t.dueDate !== t.date && t.dueDate].filter(Boolean).map((d) => shortDay(d)).join(' to ');
    const away = t.date && t.date > today ? `in ${plural(daysBetween(today, t.date), 'day')}` : '';
    return `<section class="goalset" data-id="${esc(t.id)}"><button type="button" class="goal" data-do="open"><b>${esc(t.title)}</b><span>${[dates, away].filter(Boolean).join(', ') || 'Tap to add dates and a packing list'}</span></button>
      ${items.length ? `<ul>${items.map((i) => `<li class="row ${i.done ? 'done' : ''}"><button type="button" class="box" data-do="pack" data-step="${esc(i.id)}" aria-pressed="${Boolean(i.done)}" aria-label="Cross off ${esc(i.title)}"></button><div class="what"><span class="ttl">${esc(i.title)}</span></div></li>`).join('')}</ul>` : ''}</section>`;
  };
  return `${addForm('trip', 'Add a trip')}${all.filter((t) => !past.includes(t)).map(card).join('')}${fold('trips', 'Past trips', past.length, past.map(card).join(''))}`;
}

actions.pack = (button) => {
  const t = store.get(button.closest('[data-id]').dataset.id);
  const { step } = button.dataset;
  act('', () => store.update(t.id, { extra: { ...t.extra, checklist: t.extra.checklist.map((i) => (i.id === step ? { ...i, done: !i.done } : i)) } }));
};

// ---- adding and choosing pages ----

const upper = (s) => cap(s.trim());

// What each page's one-line form makes. Returns null when it can't tell.
const MAKE = {
  goal: (text) => ({ type: 'goal', title: upper(text), extra: { milestones: [] } }),
  reading: (text) => ({ type: 'reading', title: upper(text) }),
  contact: (text) => ({ type: 'contact', title: upper(text) }),
  trip: (text) => ({ type: 'trip', title: upper(text), extra: { checklist: [] } }),
  bill(text) {
    const { title, amount, dueDay } = parseBill(text);
    return title ? { type: 'finance', title: upper(title), extra: { kind: 'bill', amount, cadence: 'monthly', dueDay } } : null;
  },
  link(text) {
    const words = text.split(/\s+/);
    const at = words.findIndex((w) => /^https?:\/\//i.test(w) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(w));
    const url = safeUrl(words[at]);
    if (!url) return null;
    return { type: 'bookmark', title: words.filter((_, i) => i !== at).join(' ') || hostOf(url), extra: { url } };
  },
};

export function addToPage(form) {
  const input = $('input', form);
  const text = input.value.trim();
  if (!text) return;
  const made = MAKE[form.dataset.form](text);
  if (!made) {
    toast(form.dataset.form === 'link' ? 'That doesn’t look like a web address' : 'Give it a name too');
    return;
  }
  input.value = '';
  const { project } = form.dataset; // on a project's own page
  act('Added', () => store.add({ ...made, ...(project && { project }) }));
}

actions.showpage = ({ dataset }) => {
  choose(dataset.k, true);
  window.location.hash = `#/notebook/${dataset.k}`;
};
actions.hidepage = ({ dataset }) => {
  choose(dataset.k, false);
  window.location.hash = '#/notebook';
};
