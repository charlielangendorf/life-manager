// Adding, renaming and deleting projects, and the headings inside them. A
// project is mostly just a name its items share; its own entry (type
// 'project') keeps the headings, and keeps it listed while it's still empty.
import { store } from './store.js';
import { esc, uid, plural } from './utils.js';
import { projectNames, inProject, slug } from './plan.js';
import { $, actions, act, openDialog, closeDialog, closeButton, projectHref, entryOf, ensureProject, sectionsOf } from './ui.js';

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
    if (into && old) store.update(into.id, { extra: { ...into.extra, sections: [...sectionsOf(other), ...sectionsOf(from)] } });
    for (const e of store.entities.filter((x) => inProject(x, from))) store.update(e.id, { project: other || to });
    if (other && old) store.remove(old.id);
    else if (old) store.update(old.id, { title: to });
    else ensureProject(to);
  });
  location.hash = projectHref(other || to);
}

const withoutSection = (e) => {
  const { section, ...extra } = e.extra || {};
  return extra;
};

Object.assign(actions, {
  newproject() {
    askName({
      title: 'New project',
      button: 'Add',
      save(name) {
        act(entryOf(name) ? '' : 'Project added', () => ensureProject(name));
        location.hash = projectHref(name);
      },
    });
  },
  editproject({ dataset }) {
    const name = dataset.k;
    const n = store.entities.filter((e) => inProject(e, name)).length;
    askName({
      title: 'Edit project',
      was: name,
      button: 'Done',
      save: (to) => rename(name, to),
      more: `<p class="end"><button type="button" class="lnk late" data-do="deleteproject" data-k="${esc(name)}">Delete project</button></p>${n ? `<p class="sub">${plural(n, 'item')} in it will be kept, without a project.</p>` : ''}`,
    });
  },
  deleteproject({ dataset }) {
    naming = null;
    closeDialog();
    act('Project deleted', () => {
      for (const e of store.entities.filter((x) => inProject(x, dataset.k))) store.update(e.id, { project: null, extra: withoutSection(e) });
      const entry = entryOf(dataset.k);
      if (entry) store.remove(entry.id);
    });
    location.hash = '#/tasks';
  },

  // ---- headings ----

  newheading({ dataset }) {
    askName({
      title: 'New heading',
      button: 'Add',
      save(title) {
        act('', () => {
          const entry = ensureProject(dataset.k);
          store.update(entry.id, { extra: { ...entry.extra, sections: [...sectionsOf(dataset.k), { id: uid(), title }] } });
        });
      },
    });
  },
  editheading({ dataset: { k: project, section } }) {
    const at = sectionsOf(project).findIndex((s) => s.id === section);
    const data = `data-k="${esc(project)}" data-section="${esc(section)}"`;
    askName({
      title: 'Edit heading',
      was: sectionsOf(project)[at].title,
      button: 'Done',
      save: (title) => act('', () => setSections(project, (list) => list.map((s) => (s.id === section ? { ...s, title } : s)))),
      more: `<p class="btns">${at ? `<button type="button" class="chip" data-do="moveheading" data-n="-1" ${data}>Move up</button>` : ''}${at < sectionsOf(project).length - 1 ? `<button type="button" class="chip" data-do="moveheading" data-n="1" ${data}>Move down</button>` : ''}</p>
        <p class="end"><button type="button" class="lnk late" data-do="deleteheading" ${data}>Delete heading</button></p><p class="sub">Its tasks stay in the project.</p>`,
    });
  },
  moveheading({ dataset: { k: project, section, n } }) {
    closeDialog();
    act('', () => setSections(project, (list) => {
      const from = list.findIndex((s) => s.id === section);
      const next = [...list];
      next.splice(from + Number(n), 0, ...next.splice(from, 1));
      return next;
    }));
  },
  deleteheading({ dataset: { k: project, section } }) {
    naming = null;
    closeDialog();
    act('Heading deleted', () => {
      setSections(project, (list) => list.filter((s) => s.id !== section));
      for (const e of store.entities.filter((x) => x.extra?.section === section)) store.update(e.id, { extra: withoutSection(e) });
    });
  },
});

function setSections(project, change) {
  const entry = entryOf(project);
  store.update(entry.id, { extra: { ...entry.extra, sections: change(sectionsOf(project)) } });
}

// Put a task under a heading, or in a project: used when it's dropped there.
export function moveInto(e, project, section) {
  const heading = sectionsOf(project).find((s) => s.id === section);
  if (inProject(e, project) && (e.extra?.section || '') === (heading?.id || '')) return;
  if (!project && !e.project) return;
  act(`Moved to ${heading?.title || project || 'No project'}`, () => store.update(e.id, {
    project: project || null,
    extra: { ...withoutSection(e), ...(heading && { section: heading.id }) },
  }));
}
