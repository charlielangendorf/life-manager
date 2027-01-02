// One editor for everything. Each kind of thing lists its fields below, and
// every change is saved as it's typed: there is no Save button, and closing
// never loses anything. A whole visit to the editor undoes as one step.
import { store, undoStep } from './store.js';
import { createEntity, repeatLabel } from './models.js';
import { esc, uid, todayKey, timeOf, addDays, weekend, nextMonday, startOfWeek, fmt, pad, toNumber, safeUrl } from './utils.js';
import { dayOf, whenOf, deadlineOf, moveTo, occurrenceOn, projectNames, matchProject, slug } from './plan.js';
import { $, $$, ICON, actions, act, remember, openDialog, closeDialog, closeButton, sectionsOf, tasksTitle, wake } from './ui.js';
import { startDay, leadFor } from './ahead.js';
import { tintPicker } from './tint.js';

// ---- ways to read and write a value ----

const own = (key, empty = '') => ({ get: (e) => e[key] ?? '', set: (e, v) => ({ [key]: v || empty }) });
const extra = (key) => ({ get: (e) => e.extra?.[key] ?? '', set: (e, v) => ({ extra: { ...e.extra, [key]: v } }) });
const dayIn = (key) => ({ get: (e) => (e[key] || '').slice(0, 10), set: (e, v) => ({ [key]: v || null }) });

// Set one of the extras, or take it away when there's nothing to keep.
const withExtra = (e, key, v) => {
  const { [key]: old, ...rest } = e.extra || {};
  return { extra: v ? { ...rest, [key]: v } : rest };
};

const TITLE = { id: 'title', type: 'title', ...own('title') };
const NOTES = { id: 'notes', type: 'area', label: 'Notes', ...own('notes') };

const PROJECT = {
  id: 'project',
  label: 'Project',
  type: 'project', // read when leaving the box, so half-typed names never become projects
  get: (e) => e.project || '',
  set(e, v) {
    const project = matchProject(projectNames(store.entities.filter((x) => x.id !== e.id)), v.replace(/^#/, ''));
    const { section, ...rest } = e.extra || {}; // headings belong to one project
    return { project, ...(section && slug(project) !== slug(e.project) && { extra: rest }) };
  },
};

const SECTION = {
  id: 'section',
  label: 'Heading',
  type: 'select',
  when: (e) => sectionsOf(e.project).length > 0,
  options: (e) => [['', tasksTitle(e.project)], ...sectionsOf(e.project).map((s) => [s.id, s.title])],
  get: (e) => (sectionsOf(e.project).some((s) => s.id === e.extra?.section) ? e.extra.section : ''),
  set: (e, v) => withExtra(e, 'section', v),
};

const goalOf = (e) => (e.linkedTo || []).find((id) => store.get(id)?.type === 'goal') || '';
const GOAL = {
  id: 'goal',
  label: 'Goal',
  type: 'select',
  when: () => store.all('goal').length > 0,
  options: (e) => [['', 'None'], ...store.all('goal')
    .filter((g) => g.status !== 'done' || g.id === goalOf(e)).map((g) => [g.id, g.title])],
  get: goalOf,
  set: (e, v) => ({ linkedTo: [...(e.linkedTo || []).filter((id) => store.get(id)?.type !== 'goal'), ...(v ? [v] : [])] }),
};

const repeatValue = (e) => {
  const rec = e.extra?.recurrence;
  return rec?.freq ? `${rec.freq}:${Math.max(1, rec.interval || 1)}` : '';
};
const REPEAT = {
  id: 'repeat',
  label: 'Repeats',
  type: 'select',
  options(e) {
    const choices = ['daily:1', 'weekly:1', 'weekly:2', 'monthly:1'];
    if (repeatValue(e) && !choices.includes(repeatValue(e))) choices.push(repeatValue(e));
    return [['', 'Never'], ...choices.map((c) => {
      const [freq, interval] = c.split(':');
      return [c, repeatLabel({ freq, interval: Number(interval) }).replace(/^e/, 'E')];
    })];
  },
  get: repeatValue,
  set(e, v) {
    const { recurrence, ...rest } = e.extra || {};
    if (!v) return { extra: rest };
    const [freq, interval] = v.split(':');
    // A repeat has to start somewhere.
    return { ...(dayOf(e) ? {} : moveTo(e, todayKey())), extra: { ...rest, recurrence: { freq, interval: Number(interval) } } };
  },
};

const KIND = {
  id: 'kind',
  label: 'Kind',
  type: 'select',
  redraw: true,
  options: () => [['task', 'Task'], ['event', 'Event']],
  get: (e) => e.type,
  set: (e, v) => (v === 'event'
    ? { type: 'event', date: e.dueDate, dueDate: null, status: 'todo' }
    : { type: 'task', dueDate: e.date, date: null }),
};

const WHEN = [
  { id: 'date', label: 'Date', type: 'date', get: dayOf, set: (e, v) => moveTo(e, v || null) },
  { id: 'time', label: 'Time', type: 'time', joined: true, get: (e) => timeOf(whenOf(e)), set: (e, v) => (v || dayOf(e) ? moveTo(e, dayOf(e) || todayKey(), v) : {}) },
];

const DEADLINE = [
  {
    id: 'deadline',
    label: 'Deadline',
    type: 'date',
    get: (e) => deadlineOf(e).slice(0, 10),
    set(e, v) {
      if (v) return withExtra(e, 'deadline', v + deadlineOf(e).slice(10));
      const { deadline, lead, ...rest } = e.extra || {}; // with nothing due there's no day to start by
      return { extra: rest };
    },
  },
  {
    id: 'by',
    label: 'Deadline time',
    type: 'time',
    joined: true,
    get: (e) => timeOf(deadlineOf(e)),
    set: (e, v) => (v || deadlineOf(e) ? withExtra(e, 'deadline', (deadlineOf(e).slice(0, 10) || dayOf(e) || todayKey()) + (v && `T${v}`)) : {}),
  },
];

// Worked out from the deadline until another day is chosen. A task with a day of
// its own starts then, so there's nothing to ask. (`shown` hides a field without
// drawing the others again, which `when` can't.)
const START = {
  id: 'start',
  label: 'Start by',
  type: 'date',
  shown: (e) => Boolean(deadlineOf(e) && !dayOf(e)),
  get: startDay,
  set: (e, v) => (v ? { extra: { ...e.extra, lead: leadFor(e, v) } } : withExtra(e, 'lead', null)),
};

// The latest one picked goes first.
const NEXT = {
  id: 'next',
  label: 'Do next',
  type: 'checkbox',
  shown: (e) => Boolean(e.project),
  get: (e) => Boolean(e.extra?.next),
  set: (e, v) => withExtra(e, 'next', v && new Date().toISOString()),
};

const list = (key, label, add, cols) => ({
  id: key, type: 'list', label, add, cols, get: (e) => e.extra?.[key] || [], set: (e, v) => ({ extra: { ...e.extra, [key]: v } }),
});
const steps = (key, label, add, more = []) => list(key, label, add, [
  { key: 'done', type: 'checkbox', name: 'Done' }, { key: 'title', type: 'text', name: label }, ...more,
]);

const dayNumber = (v) => Math.min(31, Math.max(1, Math.round(v) || 1));

// Accounts and credit cards are one list; each gets its own part of the panel.
const balances = (id, label, add, owed, more = []) => ({
  ...list(id, label, add, [{ key: 'name', type: 'text', name: 'Name' }, { key: 'amount', type: 'number', name: owed ? 'Owed' : 'Amount' }, ...more]),
  get: (e) => (e.extra?.accounts || []).filter((a) => Boolean(a.owed) === owed),
  set(e, v) {
    const others = (e.extra?.accounts || []).filter((a) => Boolean(a.owed) !== owed);
    const cards = () => v.map((a) => ({ ...a, owed: true, dueDay: a.dueDay ? dayNumber(a.dueDay) : null }));
    return { extra: { ...e.extra, accounts: owed ? [...others, ...cards()] : [...v, ...others] } };
  },
});

const weekTitle = (day) => `Weekly review — week of ${fmt(startOfWeek(day), { month: 'short', day: 'numeric' })}`;
const dayTitle = (day) => `Journal — ${fmt(day, { month: 'short', day: 'numeric' })}`;
const review = (key, label) => ({
  id: key,
  type: 'area',
  label,
  get: (e) => e.extra?.review?.[key] || '',
  set: (e, v) => ({ extra: { ...e.extra, review: { ...e.extra?.review, [key]: v } } }),
});

// ---- the fields of each kind ----

const FIELDS = {
  task: () => [TITLE, { type: 'canvas', when: (e) => safeUrl(e.extra?.canvas?.url) }, { type: 'moves' }, ...WHEN, ...DEADLINE, START, PROJECT, SECTION, NEXT, REPEAT,
    { id: 'star', label: 'Important', type: 'checkbox', get: (e) => e.priority === 'high', set: (e, v) => ({ priority: v ? 'high' : null }) },
    GOAL, steps('subtasks', 'Subtasks', 'Add a subtask'), NOTES, KIND],
  event: () => [TITLE, { type: 'moves' }, ...WHEN,
    { id: 'end', label: 'Last day', type: 'date', get: (e) => (e.dueDate || '').slice(0, 10), set: (e, v) => ({ dueDate: v && dayOf(e) && v > dayOf(e) ? v : null }) },
    PROJECT, SECTION, REPEAT, { type: 'tint', when: dayOf }, NOTES, KIND],
  habit: () => [TITLE,
    { id: 'cue', label: 'When', type: 'text', hint: 'after breakfast', ...extra('cue') },
    {
      id: 'often',
      label: 'How often',
      type: 'select',
      options: () => [['', 'Every day'], ...[1, 2, 3, 4, 5, 6].map((n) => [String(n), n === 1 ? 'Once a week' : `${n} times a week`])],
      get: (e) => (e.extra?.frequency === 'weekly' ? String(e.extra.weeklyTarget || 1) : ''),
      set(e, v) {
        const { weeklyTarget, ...rest } = e.extra || {};
        return { extra: v ? { ...rest, frequency: 'weekly', weeklyTarget: Number(v) } : { ...rest, frequency: 'daily' } };
      },
    },
    GOAL, NOTES],
  goal: () => [TITLE,
    { id: 'due', label: 'By', type: 'date', ...dayIn('dueDate') }, PROJECT,
    { id: 'done', label: 'Reached', type: 'checkbox', get: (e) => e.status === 'done', set: (e, v) => ({ status: v ? 'done' : 'todo' }) },
    steps('milestones', 'Steps', 'Add a step', [{ key: 'targetDate', type: 'date', name: 'By' }]), NOTES],
  journal: (e) => (e.extra?.kind === 'weekly-review'
    ? [{ id: 'day', label: 'Week of', type: 'date', get: (x) => x.date, set: (x, v) => (v ? { date: v, title: weekTitle(v) } : {}) },
      review('wentWell', 'What went well'), review('slipping', 'What’s slipping'), review('nextFocus', 'What next week is about'), NOTES]
    : [{ id: 'day', label: 'Date', type: 'date', get: (x) => x.date, set: (x, v) => (v ? { date: v, title: dayTitle(v) } : {}) },
      { ...NOTES, label: 'Entry', tall: true }]),
  reading: () => [TITLE,
    { id: 'author', label: 'By', type: 'text', ...extra('author') },
    { id: 'source', label: 'Source', type: 'text', hint: 'book, paper, article', ...extra('source') },
    { id: 'status', label: 'Status', type: 'select', options: () => Object.entries(READING), ...own('status') },
    PROJECT, { id: 'takeaway', label: 'Takeaway', type: 'text', hint: 'one line worth keeping', ...extra('takeaway') }, NOTES],
  bookmark: () => [TITLE, { id: 'url', label: 'Address', type: 'text', hint: 'https://', ...extra('url') }, PROJECT, NOTES],
  contact: () => [TITLE,
    { id: 'email', label: 'Email', type: 'text', ...extra('email') },
    { id: 'phone', label: 'Phone', type: 'text', ...extra('phone') },
    { id: 'last', label: 'Last spoke', type: 'date', ...extra('lastContacted') },
    { id: 'follow', label: 'Follow up', type: 'date', ...extra('nextFollowUp') }, NOTES],
  trip: () => [TITLE,
    { id: 'from', label: 'From', type: 'date', ...dayIn('date') },
    { id: 'to', label: 'To', type: 'date', get: (e) => (e.dueDate || '').slice(0, 10), set: (e, v) => ({ dueDate: v && e.date && v < e.date ? e.date : v || null }) },
    steps('checklist', 'To pack and book', 'Add to the list'), NOTES],
  note: () => [TITLE, { ...NOTES, label: 'Text', tall: true }],
  checklist: () => [TITLE, steps('items', 'Items', 'Add an item')],
  bill: () => [TITLE,
    { id: 'amount', label: 'Amount', type: 'number', ...extra('amount') },
    { id: 'cadence', label: 'Paid', type: 'select', options: () => [['monthly', 'Every month'], ['yearly', 'Every year']], redraw: true, ...extra('cadence') },
    {
      id: 'dueMonth',
      label: 'Due month',
      type: 'select',
      when: (e) => e.extra?.cadence === 'yearly',
      options: () => [['', 'Not set'], ...Array.from({ length: 12 }, (_, n) => [String(n + 1), fmt(`2026-${pad(n + 1)}-01`, { month: 'long' })])],
      get: (e) => String(e.extra?.dueMonth || ''),
      set: (e, v) => withExtra(e, 'dueMonth', Number(v)),
    },
    { id: 'dueDay', label: 'Due day', type: 'number', get: (e) => e.extra?.dueDay || 1, set: (e, v) => ({ extra: { ...e.extra, dueDay: dayNumber(v) } }) }],
  networth: () => [{ id: 'day', label: 'Date', type: 'date', get: (e) => e.date, set: (e, v) => (v ? { date: v, title: `Net worth ${v}` } : {}) },
    balances('accounts', 'Accounts', 'Add an account', false),
    balances('cards', 'Credit cards', 'Add a credit card', true, [{ key: 'dueDay', type: 'number', name: 'Due day' }])],
  budget: () => [list('lines', 'Categories', 'Add a category', [
    { key: 'category', type: 'text', name: 'Category' }, { key: 'planned', type: 'number', name: 'Planned' }, { key: 'actual', type: 'number', name: 'Spent' }])],
};

export const READING = { todo: 'To read', 'in-progress': 'Reading', done: 'Finished' };

const NAMES = {
  networth: () => 'Accounts and cards',
  budget: (e) => `Budget for ${fmt(`${e.extra.month}-01`, { month: 'long', year: 'numeric' })}`,
  journal: (e) => (e.extra?.kind === 'weekly-review' ? 'Week in review' : 'Journal'),
};

const kindOf = (e) => (e.type === 'finance' ? e.extra?.kind : e.type);
const fieldsOf = (e) => (FIELDS[kindOf(e)] || (() => [TITLE, NOTES]))(e).filter((f) => !f.when || f.when(e));

// ---- drawing ----

export function moveChips(e) {
  const today = todayKey();
  const choices = [['Today', today], ['Tomorrow', addDays(today, 1)], ['Weekend', weekend(today)], ['Next week', nextMonday(today)], ['No date', '']]
    .filter(([, day], i, all) => all.findIndex((x) => x[1] === day) === i); // tomorrow can be the weekend
  return `<div class="opts">${choices.map(([label, day]) => `<button type="button" class="chip ${dayOf(e) === day ? 'on' : ''}" data-do="setday" data-day="${day}">${label}</button>`).join('')}</div>`;
}

const cell = (col, item) => {
  const v = item[col.key];
  if (col.type === 'checkbox') return `<input type="checkbox" data-col="${col.key}" aria-label="${esc(col.name)}" ${v ? 'checked' : ''}>`;
  const kind = col.type === 'date' ? 'type="date"' : col.type === 'number' ? 'inputmode="decimal"' : '';
  return `<input ${kind} data-col="${col.key}" class="c-${col.type}" ${item.bank && col.key === 'amount' ? 'readonly title="Comes from your bank"' : ''} aria-label="${esc(col.name)}" placeholder="${col.type === 'number' ? '0' : esc(col.name)}" value="${esc(col.type === 'number' && !v ? '' : v)}">`;
};
const lineRow = (f, item) => `<div class="line" data-line="${esc(item.id || uid())}">${f.cols.map((c) => cell(c, item)).join('')}<button type="button" class="icon" data-do="cutline" aria-label="Remove">${ICON.close}</button></div>`;

// With two numbers in a line, it has to say which is which.
const caps = (f) => (f.cols.filter((c) => c.type === 'number').length > 1 ? `<div class="line caps" aria-hidden="true">${f.cols.map((c) => `<span class="c-${c.type}">${c.name}</span>`).join('')}<span class="icon"></span></div>` : '');

function fieldHtml(f, e) {
  const id = `e-${f.id}`;
  const value = f.get?.(e);
  if (f.type === 'moves') return moveChips(e);
  if (f.type === 'canvas') return `<p class="sub">${esc(e.extra.canvas.course)}. <a class="lnk" href="${esc(safeUrl(e.extra.canvas.url))}" target="_blank" rel="noopener">Open on Canvas</a></p>`;
  if (f.type === 'tint') return tintPicker({ e, start: occurrenceOn(e, openedFrom) || dayOf(e) });
  if (f.type === 'title') return `<label class="sr" for="${id}">Name</label><textarea class="big" id="${id}" data-field="title" rows="1">${esc(value)}</textarea>`;
  if (f.type === 'area') return `<div class="stack"><label for="${id}">${f.label}</label><textarea id="${id}" data-field="${f.id}" rows="${f.tall ? 9 : 4}">${esc(value)}</textarea></div>`;
  if (f.type === 'list') return `<fieldset class="stack" data-list="${f.id}"><legend>${f.label}</legend>${caps(f)}<div class="lines">${value.map((x) => lineRow(f, x)).join('')}</div><button type="button" class="lnk" data-do="addline">${f.add}</button></fieldset>`;
  let input = `<input id="${id}" data-field="${f.id}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} type="${['date', 'time', 'checkbox'].includes(f.type) ? f.type : 'text'}" placeholder="${esc(f.hint || '')}" ${f.type === 'project' ? 'list="projects"' : ''} ${f.type === 'checkbox' ? (value ? 'checked' : '') : `value="${esc(value)}"`}>`;
  if (f.type === 'select') input = `<select id="${id}" data-field="${f.id}">${f.options(e).map(([v, label]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  // A time sits on the same line as its date.
  if (f.joined) return `<input id="${id}" data-field="${f.id}" type="time" aria-label="${f.label}" value="${esc(value)}">`;
  const next = fieldsOf(e)[fieldsOf(e).indexOf(f) + 1];
  return `<div class="fld ${next?.joined ? 'two' : ''}" ${f.shown && !f.shown(e) ? 'hidden' : ''}><label for="${id}">${f.label}</label>${input}${next?.joined ? fieldHtml(next, e) : ''}</div>`;
}

// ---- an open editor ----

let now = null; // { id } once saved, or { draft } until there's something to keep
const touched = new Set(); // fields typed in since it opened
const current = () => (now?.draft || store.get(now?.id));

let openedFrom = ''; // the day it was opened from, for one that repeats

export function openEditor(entity, day = '') {
  openedFrom = day;
  start({ id: entity.id, before: structuredClone(entity) }, entity);
}

// Something new, kept only once it has been given some content.
export function openNew(partial) {
  const draft = createEntity(partial);
  start({ draft }, draft);
}

function start(state, e) {
  const name = NAMES[kindOf(e)]?.(e);
  openDialog(`<div class="dh">${name ? `<h1>${esc(name)}</h1>` : '<p class="sub">Changes save as you type.</p>'}${closeButton}</div>
    <div id="editor">${body(e)}</div>
    <datalist id="projects">${projectNames(store.entities).map((p) => `<option value="${esc(p)}">`).join('')}</datalist>`,
  { side: true, onClose: finish });
  now = state;
  touched.clear();
}

const body = (e) => `${fieldsOf(e).filter((f) => !f.joined).map((f) => fieldHtml(f, e)).join('')}<p class="end"><button type="button" class="lnk late" data-do="delete">${kindOf(e) === 'networth' ? 'Delete this day’s numbers' : 'Delete'}</button></p>`;

function finish() {
  if (!now) return;
  saveAll();
  const { id, before } = now;
  now = null;
  const after = id && store.get(id);
  if (!after) return;
  if (!before) {
    remember([{ id, added: true }]);
    return;
  }
  const step = undoStep(before, after);
  if (Object.keys(step.was).length || Object.keys(step.extra).length) remember([step]);
}

// ---- saving ----

function readField(f) {
  if (f.type === 'list') {
    const old = new Map(f.get(current()).map((x) => [x.id, x]));
    return $$(`[data-list="${f.id}"] .lines .line`).map((line) => {
      const item = { ...old.get(line.dataset.line), id: line.dataset.line };
      for (const col of f.cols) {
        const el = $(`[data-col="${col.key}"]`, line);
        if (col.type === 'checkbox') item[col.key] = el.checked;
        else if (col.type === 'number') item[col.key] = toNumber(el.value);
        else if (col.type === 'date') item[col.key] = realDate(el.value) || null;
        else item[col.key] = el.value.trim();
      }
      return item;
    }).filter((item) => f.cols.some((c) => c.type === 'text' && item[c.key]));
  }
  const el = $(`#e-${f.id}`);
  if (f.type === 'checkbox') return el.checked;
  if (f.type === 'number') return toNumber(el.value);
  if (f.type === 'title') return el.value.replace(/\s+/g, ' ').trim();
  return el.value;
}

// Typing a year passes through 0002, 0020 and 0202 on the way to 2026.
const realDate = (v) => (v >= '1900' ? v : '');

function save(f) {
  const e = current();
  if (!e || f.type === 'moves') return;
  const value = readField(f);
  if (f.type === 'title' && !value) return; // keep the old name rather than have none
  if (f.type === 'date' && value && !realDate(value)) return;
  if (JSON.stringify(value) === JSON.stringify(f.get(e))) return;
  const patch = f.set(e, value);
  if (now.draft) {
    Object.assign(now.draft, patch);
    if (!worthKeeping(now.draft)) return;
    now.id = store.add(now.draft).id;
    delete now.draft;
  } else {
    store.update(e.id, patch);
  }
  if (f.type === 'project') wake(patch.project);
}

const worthKeeping = (e) => {
  if (e.type === 'finance' && e.extra.kind !== 'bill') return true;
  return Boolean(e.title.trim());
};

function saveAll() {
  const e = current();
  if (e) fieldsOf(e).filter((f) => touched.has(f.id)).forEach(save);
}

// Changing one field can change others (a repeat sets a date), so show them.
function showOthers(except) {
  const e = current();
  if (!e) return;
  for (const f of fieldsOf(e)) {
    const el = f.id && $(`#e-${f.id}`);
    if (f.shown && el) el.closest('.fld').hidden = !f.shown(e);
    if (!el || el === except) continue;
    if (f.type === 'checkbox') el.checked = f.get(e);
    else if (['date', 'time', 'select'].includes(f.type)) el.value = f.get(e);
  }
  const chips = $('#editor > .opts');
  if (chips) chips.outerHTML = moveChips(e);
  const tint = $('#editor .tint');
  if (tint && (!except || except.matches('#e-date, #e-repeat'))) tint.outerHTML = fieldHtml({ type: 'tint' }, e);
}

export function editorInput(el, { leaving = false } = {}) {
  const e = current();
  if (!e || !el.closest('#editor')) return;
  const listId = el.closest('[data-list]')?.dataset.list;
  const f = fieldsOf(e).find((x) => x.id === (listId || el.dataset.field));
  if (!f) return;
  touched.add(f.id);
  if (f.type === 'project' && !leaving) return;
  const heads = SECTION.when(e);
  save(f);
  // Moving to or from a project with headings changes which boxes there are.
  if (f.redraw || (f.type === 'project' && (heads || SECTION.when(current())))) {
    $('#editor').innerHTML = body(current());
    $(`#e-${f.id}`)?.focus();
  } else if (f.type !== 'list' && f.type !== 'title' && f.type !== 'area') {
    showOthers(el);
  }
}

// The open item was removed, by Undo or by another device.
export const editorLost = () => Boolean(now?.id && !store.get(now.id));

// The page is being left: keep whatever is still in a box.
export const editorLeaving = () => now && saveAll();

Object.assign(actions, {
  delete() {
    const { id } = now;
    now = null;
    closeDialog();
    if (id) act('Deleted', () => store.remove(id));
  },
  addline(button) {
    const f = fieldsOf(current()).find((x) => x.id === button.closest('[data-list]').dataset.list);
    const lines = $('.lines', button.closest('[data-list]'));
    lines.insertAdjacentHTML('beforeend', lineRow(f, {}));
    $('input:not([type=checkbox])', lines.lastElementChild).focus();
  },
  cutline(button) {
    const holder = button.closest('[data-list]');
    button.closest('.line').remove();
    save(fieldsOf(current()).find((x) => x.id === holder.dataset.list));
    $('[data-do=addline]', holder).focus();
  },
});

export function setDayInEditor(day) {
  if (!now) return false;
  const e = current();
  const patch = moveTo(e, day || null);
  if (now.draft) Object.assign(now.draft, patch);
  else store.update(e.id, patch);
  showOthers(null);
  return true;
}
