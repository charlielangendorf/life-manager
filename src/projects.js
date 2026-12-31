// Adding, renaming and deleting projects, and the blocks on their pages. A
// project is mostly just a name its items share; its own entry (type
// 'project') keeps the headings and the layout, and keeps it listed while it's
// still empty. Notepads and checklists are entries of their own, so moving
// blocks around on one device can't undo what was written on another.
import { store } from './store.js';
import { esc, cap, uid, plural, todayKey } from './utils.js';
import { projectNames, inProject, isPaper, moveTo, slug } from './plan.js';
import { parseLine } from './parse.js';
import { sortable } from './drag.js';
import { arrange, shift, across, inOrder, takeLines } from './blocks.js';
import { cutMarks } from './marks.js';
import { readSpots, fillPad, padPatch } from './pad.js';
import {
  $, $$, ICON, actions, act, toast, openDialog, closeDialog, closeButton, projectClass, projectHref, projectHere, currentProjects,
  orderOf, ORDER, HUES, entryOf, ensureProject, sectionsOf, tasksTitle, isAway, awayProjects, wake,
} from './ui.js';

let naming = null; // what the open dialog does with the name: { was, save }

// One small dialog for every name. Renaming is also saved by closing it.
function askName({ title, was = '', button, save, more = '' }) {
  openDialog(`<div class="dh"><h1>${title}</h1>${closeButton}</div>
    <form data-form="name" class="ask"><label class="sr" for="name">Name</label><input class="big" id="name" value="${esc(was)}" placeholder="Name" autocomplete="off" enterkeyhint="done" data-first><button class="stampbtn">${button}</button></form>${more}`,
  { onClose: () => { if (was) useName(); naming = null; } });
  naming = { was, save };
  $('#name').select();
}

function useName() {
  const name = $('#name')?.value.replace(/\s+/g, ' ').trim();
  const { was, save } = naming || {};
  naming = null;
  if (save && name && name !== was) save(name);
}

export function nameGiven() {
  if (!$('#name').value.trim()) {
    $('#name').focus();
    return;
  }
  useName();
  closeDialog();
}

// ---- projects ----

function rename(from, to) {
  const other = projectNames(store.entities).find((n) => slug(n) === slug(to) && slug(n) !== slug(from));
  const old = entryOf(from);
  act(other ? `Moved into ${other}` : 'Renamed', () => {
    const into = other && ensureProject(other);
    if (into && old) {
      const courses = [...(into.extra.canvas || []), ...(old.extra?.canvas || [])];
      store.update(into.id, { extra: { ...into.extra, sections: [...sectionsOf(other), ...sectionsOf(from)], ...(courses.length && { canvas: courses }) } });
    }
    for (const e of store.entities.filter((x) => inProject(x, from))) store.update(e.id, { project: other || to });
    if (other && old) store.remove(old.id);
    else if (old) store.update(old.id, { title: to });
    else ensureProject(to);
    if (orderOf().includes(slug(from))) keepOrder(orderOf().map((s) => (s === slug(from) ? slug(other || to) : s)));
  });
  location.hash = projectHref(other || to);
}

const hues = (name) => `<div class="hues" role="group" aria-label="Color">${HUES.map((label, n) => `<button type="button" class="k${n}" data-do="paint" data-k="${esc(name)}" data-n="${n}" aria-label="${label}" title="${label}" aria-pressed="${projectClass(name) === `k${n}`}"><span class="pdot"></span></button>`).join('')}</div>`;

const withoutSection = (e) => {
  const { section, ...extra } = e.extra || {};
  return extra;
};

Object.assign(actions, {
  newproject() {
    const like = laidOut();
    askName({
      title: 'New project',
      button: 'Add',
      save(name) {
        const from = $('#like')?.value;
        const known = projectNames(store.entities).some((n) => slug(n) === slug(name));
        act(entryOf(name) ? '' : 'Project added', () => {
          ensureProject(name);
          if (from && !known) copyLayout(from, name);
        });
        location.hash = projectHref(name);
      },
      more: like.length ? `<div class="fld"><label for="like">Layout</label><select id="like"><option value="">Just a list</option>${like.map((n) => `<option value="${esc(n)}">Same as ${esc(n)}</option>`).join('')}</select></div>` : '',
    });
  },
  editproject({ dataset }) {
    const name = dataset.k;
    const mine = store.entities.filter((e) => inProject(e, name));
    const n = mine.filter((e) => !isPaper(e)).length;
    const lost = mine.some(isPaper) ? 'Its notepads and checklists will be deleted too.' : '';
    askName({
      title: 'Edit project',
      was: name,
      button: 'Done',
      save: (to) => rename(name, to),
      more: `${hues(name)}${isAway(name) ? '' : `<p class="end"><button type="button" class="lnk" data-do="putaway" data-k="${esc(name)}">Put away</button></p><p class="sub">For when it’s finished. It comes off your lists, and everything in it is kept.</p>`}
        <p class="end"><button type="button" class="lnk late" data-do="deleteproject" data-k="${esc(name)}">Delete project</button></p><p class="sub">${n ? `${plural(n, 'item')} in it will be kept, without a project. ` : ''}${lost}</p>`,
    });
  },
  recolor({ dataset }) {
    openDialog(`<div class="dh"><h1>Color</h1>${closeButton}</div>${hues(dataset.k)}`);
  },
  paint(button) {
    const { k, n } = button.dataset;
    act('', () => setExtra(k, { color: Number(n) }));
    if (naming) $$('.hues button').forEach((el) => el.setAttribute('aria-pressed', el === button)); // there's a name to edit too
    else closeDialog();
  },
  putaway({ dataset }) {
    const typed = $('#name')?.value;
    closeDialog(); // which saves a new name, if one was typed
    const name = projectNames(store.entities).find((n) => slug(n) === slug(typed)) || dataset.k;
    act(`${name} put away`, () => setExtra(name, { away: todayKey() }));
    location.hash = '#/tasks';
  },
  wakeproject({ dataset }) {
    act(`${dataset.k} is back`, () => wake(dataset.k));
  },
  deleteproject({ dataset }) {
    naming = null;
    closeDialog();
    act('Project deleted', () => {
      for (const e of store.entities.filter((x) => inProject(x, dataset.k))) {
        if (isPaper(e)) store.remove(e.id);
        else store.update(e.id, { project: null, extra: withoutSection(e) });
      }
      const entry = entryOf(dataset.k);
      if (entry) store.remove(entry.id);
    });
    location.hash = '#/tasks';
  },
});

// ---- the order projects are listed in ----

// It's one entry with the same id everywhere, so two devices can't end up with
// an order each, and moving a project doesn't touch the project itself.
function keepOrder(slugs) {
  const list = [...new Set(slugs)];
  if (store.get(ORDER)) store.update(ORDER, { extra: { list } });
  else store.add({ id: ORDER, type: 'order', title: 'Order of projects', extra: { list } });
}

// `names` is what's on the screen; projects that aren't listed now go after.
function reorder(names, said = '') {
  if (names.join('\n') === currentProjects().join('\n')) return;
  act(said, () => keepOrder([...names.map(slug), ...orderOf()]));
}

// In the sidebar a project is simply dragged up or down.
sortable({
  grab: '#projs > a',
  item: 'a',
  lists: '#projs',
  link: true,
  done: (el) => reorder($$('a', el.parentNode).map((a) => a.dataset.name), 'Project moved'),
});
// On a phone, or without a mouse, there's a list for it.
const inDialog = () => reorder($$('.order li').map((li) => li.dataset.name));
sortable({ grab: '.order .grip', item: 'li', lists: '.order', done: inDialog });
document.addEventListener('keydown', (ev) => {
  const li = ev.target.closest?.('.order .grip')?.closest('li');
  const other = li && { ArrowUp: li.previousElementSibling, ArrowDown: li.nextElementSibling }[ev.key];
  if (!li || !/^Arrow/.test(ev.key)) return;
  ev.preventDefault();
  if (!other) return;
  // Moving the other one keeps the focus where it is.
  if (ev.key === 'ArrowUp') li.after(other);
  else li.before(other);
  inDialog();
});

actions.orderprojects = () => openDialog(`<div class="dh"><h1>Reorder projects</h1>${closeButton}</div>
  <ul class="order">${currentProjects().map((n) => `<li class="row" data-name="${esc(n)}"><span class="pdot ${projectClass(n)}"></span><span class="pname">${esc(n)}</span><button type="button" class="icon grip" aria-label="${esc(`Move ${n}. Drag it, or use the arrow keys`)}">${ICON.grip}</button></li>`).join('')}</ul>`);

// ---- the blocks on a project's page ----

export const papersOf = (name) => store.entities.filter((e) => isPaper(e) && inProject(e, name));
export const MORE = { reading: 'Reading', trip: 'Trips', contact: 'People' };

// The keys in each of the two columns.
export function colsOf(name) {
  const has = (types) => store.entities.some((e) => types.includes(e.type) && inProject(e, name));
  return arrange(entryOf(name)?.extra?.layout, {
    heads: sectionsOf(name).map((s) => s.id),
    papers: papersOf(name).map((e) => e.id),
    auto: [has(['bookmark']) && 'links', has(Object.keys(MORE)) && 'more'].filter(Boolean),
  });
}

function setExtra(name, patch) {
  const entry = ensureProject(name);
  store.update(entry.id, { extra: { ...entry.extra, ...patch } });
}

const offOf = (name) => entryOf(name)?.extra?.layout?.off || [];

export function setCols(name, cols, off = offOf(name)) {
  if (JSON.stringify([cols, off]) === JSON.stringify([colsOf(name), offOf(name)])) return;
  setExtra(name, { layout: { cols, off }, sections: inOrder(sectionsOf(name), cols) });
}

const addHeading = (name, title) => {
  const id = uid();
  setExtra(name, { sections: [...sectionsOf(name), { id, title }] });
  return id;
};

// Other projects with something more than a list to copy.
const laidOut = (but = '') => [...currentProjects(), ...awayProjects()].filter((n) => slug(n) !== slug(but) && colsOf(n).flat().length > 1);

// The same blocks in the same places, but none of the work: headings without
// tasks, blank notepads, checklists with nothing ticked.
function copyLayout(from, to) {
  const had = colsOf(to);
  const plain = had.flat().length === 1;
  const papers = new Map(papersOf(from).map((e) => [e.id, e]));
  const heads = new Map(sectionsOf(from).map((s) => [s.id, s.title]));
  const copies = colsOf(from).map((col) => col.map((k) => {
    if (heads.has(k)) return addHeading(to, heads.get(k));
    const e = papers.get(k);
    if (!e) return k;
    const extra = e.type === 'checklist' ? { items: (e.extra.items || []).map((i) => ({ ...i, id: uid(), done: false })) } : {};
    return store.add({ type: e.type, title: e.title, project: to, extra }).id;
  }).filter((k) => k !== 'more' && (plain || !had.flat().includes(k))));
  setCols(to, plain ? copies : had.map((col, n) => [...col, ...copies[n]]), []);
  if (plain && tasksTitle(from) !== 'Tasks') setExtra(to, { tasksTitle: tasksTitle(from) });
}

// Show a block that has just been added or moved.
const reveal = (key) => $(`[data-block="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });

// 'Notepad', then 'Notepad 2', …
function freshTitle(name, word) {
  const taken = papersOf(name).map((e) => e.title);
  let n = 1;
  while (taken.includes(n > 1 ? `${word} ${n}` : word)) n += 1;
  return n > 1 ? `${word} ${n}` : word;
}

const addPaper = (name, partial) => {
  ensureProject(name);
  return store.add({ project: name, ...partial }).id;
};

const ADD = {
  heading: (name) => askName({ title: 'New heading', button: 'Add', save: (title) => put(() => addHeading(name, title)) }),
  checklist: (name) => askName({ title: 'New checklist', button: 'Add', save: (title) => put(() => addPaper(name, { type: 'checklist', title, extra: { items: [] } })) }),
  note: (name) => put(() => addPaper(name, { type: 'note', title: freshTitle(name, 'Notepad') })),
  links: (name) => put(() => bringBack(name, 'links')),
  dates: (name) => put(() => bringBack(name, 'dates')),
};

function put(make) {
  let key;
  act('', () => { key = make(); });
  reveal(key);
}

function bringBack(name, word) {
  const [first, second] = colsOf(name);
  setCols(name, [first, [...second, word]], offOf(name).filter((k) => k !== word));
  return word;
}

Object.assign(actions, {
  addblock: ({ dataset }) => ADD[dataset.k](projectHere()),

  nameblock({ dataset: { k } }) {
    const name = projectHere();
    const heading = k === 'tasks' ? { title: tasksTitle(name) } : sectionsOf(name).find((s) => s.id === k);
    askName({
      title: heading ? 'Rename heading' : `Rename ${store.get(k).type === 'note' ? 'notepad' : 'checklist'}`,
      was: heading?.title || store.get(k).title,
      button: 'Done',
      save: (title) => act('', () => (heading
        ? setExtra(name, k === 'tasks' ? { tasksTitle: title } : { sections: sectionsOf(name).map((s) => (s.id === k ? { ...s, title } : s)) })
        : store.update(k, { title }))),
    });
  },

  // A removed heading or paper keeps its place in the saved order, so that
  // Undo puts it back where it was.
  cutblock({ dataset: { k } }) {
    const name = projectHere();
    const heading = sectionsOf(name).find((s) => s.id === k);
    if (heading) {
      const under = store.entities.filter((e) => e.extra?.section === k);
      act(under.length ? `Heading removed. Its tasks are under ${tasksTitle(name)}` : 'Heading removed', () => {
        setExtra(name, { sections: sectionsOf(name).filter((s) => s.id !== k) });
        for (const e of under) store.update(e.id, { extra: withoutSection(e) });
      });
    } else if (store.get(k)) {
      act(`${store.get(k).title} removed`, () => store.remove(k));
    } else {
      const said = { links: 'Removed. The links are still on the Links page', dates: 'Dates removed', more: 'Removed. It’s all still in your notebook' }[k];
      act(said, () => setCols(name, colsOf(name).map((col) => col.filter((x) => x !== k)), [...new Set([...offOf(name), k])]));
    }
  },

  shiftblock({ dataset: { k, step } }) {
    moveBlock(k, shift(colsOf(projectHere()), k, Number(step)));
  },

  copylayout() {
    openDialog(`<div class="dh"><h1>Copy a layout</h1>${closeButton}</div><p class="sub">Adds the same headings, notepads and checklists here, without what’s in them. Checklists keep their items.</p>
      <div class="opts">${laidOut(projectHere()).map((n) => `<button type="button" class="chip" data-do="copyfrom" data-k="${esc(n)}">${esc(n)}</button>`).join('')}</div>`);
  },
  copyfrom({ dataset }) {
    const name = projectHere();
    closeDialog();
    act('Layout copied', () => copyLayout(dataset.k, name));
  },

  // ---- inside a block ----

  tickitem(button) {
    const e = store.get(button.closest('[data-id]').dataset.id);
    const { step } = button.dataset;
    act('', () => store.update(e.id, { extra: { ...e.extra, items: e.extra.items.map((i) => (i.id === step ? { ...i, done: !i.done } : i)) } }));
  },
  untick(button) {
    const e = store.get(button.closest('[data-id]').dataset.id);
    act('Ready to use again', () => store.update(e.id, { extra: { ...e.extra, items: e.extra.items.map((i) => ({ ...i, done: false })) } }));
  },
  linetotask({ dataset: { k } }) {
    const box = $(`#note-${CSS.escape(k)}`);
    const now = readSpots(box);
    const { names, text, at } = takeLines(now.text, ...now.at);
    if (!names.length) {
      toast('Put the cursor on a line first');
      return;
    }
    const name = projectHere();
    const from = Math.min(at, text.length);
    const left = { text, marks: cutMarks(now.marks, from, from + now.text.length - text.length) };
    fillPad(box, left, from); // before the page is redrawn, which keeps what's in the box
    act(names.length > 1 ? `${names.length} tasks added` : `Added to ${tasksTitle(name)}`, () => {
      for (const title of names) store.add({ type: 'task', title: cap(title), project: name });
      store.update(k, padPatch(k, left));
    });
  },
});

export const canCopy = (name) => laidOut(name).length > 0;

// Used by the arrows and by dragging.
export const moveBlock = (key, cols) => {
  act('', () => setCols(projectHere(), cols));
  reveal(key);
};
export const sideways = (key, to) => moveBlock(key, across(colsOf(projectHere()), key, to));

export function addItem(form) {
  const input = $('input', form);
  const title = input.value.trim();
  if (!title) return;
  const e = store.get(form.closest('[data-id]').dataset.id);
  input.value = '';
  act('', () => store.update(e.id, { extra: { ...e.extra, items: [...(e.extra.items || []), { id: uid(), title, done: false }] } }));
}

// A date of the project's own is an event in it, so it's on the calendar too.
export function addDate() {
  const [name, picked] = [$('#newdate'), $('#newday')];
  const skip = new Set(['due', 'star', 'project', ...(picked.value ? ['date'] : [])]);
  const found = parseLine(name.value, { skip });
  const day = picked.value || found.date;
  if (!found.title || !day) {
    if (name.value.trim()) toast(found.title ? 'Pick a day for it too' : 'Give it a name too');
    (found.title ? picked : name).focus();
    return;
  }
  name.value = '';
  picked.value = '';
  act('', () => store.add({
    type: 'event', title: cap(found.title), project: projectHere(), extra: found.repeat ? { recurrence: found.repeat } : {}, ...moveTo({ type: 'event' }, day, found.time),
  }));
  name.focus({ preventScroll: true });
}

// Put a task under a heading, or in a project: used when it's dropped there.
export function moveInto(e, project, section) {
  const heading = sectionsOf(project).find((s) => s.id === section);
  if (inProject(e, project) && (e.extra?.section || '') === (heading?.id || '')) return;
  if (!project && !e.project) return;
  act(`Moved to ${heading?.title || project || 'No project'}`, () => {
    store.update(e.id, {
      project: project || null,
      extra: { ...withoutSection(e), ...(heading && { section: heading.id }) },
    });
    wake(project);
  });
}
