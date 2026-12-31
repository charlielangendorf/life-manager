// Which project each Canvas course goes to, and adding what's new. The choice is
// kept on the project's own entry, so renaming the project doesn't lose it.
import { store } from './store.js';
import { createEntity } from './models.js';
import { esc, plural, relDay, todayKey } from './utils.js';
import { deadlineOf, inProject, isOpen, slug } from './plan.js';
import { assignments, localTime } from './google.js';
import { compare, coursesIn, isAssignment, likely, newTask, taskId } from './canvas.js';
import { $$, $, actions, act, toast, openDialog, closeDialog, closeButton, currentProjects, ensureProject, wake } from './ui.js';

const SKIP = 'left-out-courses'; // the entry with the courses that aren't wanted
const skipped = () => store.get(SKIP)?.extra?.list || [];
const projectOf = (course) => store.all('project').find((p) => p.extra?.canvas?.includes(course));
const home = (course) => (skipped().includes(course) ? '' : projectOf(course)?.title);
const how = () => ({ home, at: localTime, deleted: store.deleted });

// ---- what's new ----

// Runs whenever a fresh copy arrives, after the planner itself is up to date.
export function takeAssignments() {
  if (!assignments()) return;
  const { add, change } = compare(assignments(), store.entities, how());
  if (!add.length && !change.length) return;
  store.batch(() => {
    add.forEach((task) => store.add(task));
    change.forEach(({ e, patch }) => store.update(e.id, patch));
  });
  const moved = change.filter((c) => c.moved).map((c) => c.e);
  const news = [
    add.length ? `${add.length} new from Canvas` : '',
    moved.length === 1 ? `${moved[0].title} is now due ${relDay(deadlineOf(moved[0]).slice(0, 10))}` : '',
    moved.length > 1 ? `${moved.length} due dates moved` : '',
  ].filter(Boolean).join('. ');
  if (news) toast(news);
}

// How many courses have something waiting and no project yet.
export const waiting = () => (assignments() ? compare(assignments(), store.entities, how()).ask.size : 0);

export const courseList = () => coursesIn(assignments() || [], how()).map((c) => ({ ...c, to: home(c.course) }));

// ---- choosing ----

const NEW = '+';
const NONE = '-';

function setHome(course, to) {
  const from = home(course);
  const old = projectOf(course);
  if (old) store.update(old.id, { extra: { ...old.extra, canvas: old.extra.canvas.filter((c) => c !== course) } });
  const others = skipped().filter((c) => c !== course);
  const list = to ? others : [...others, course];
  if (store.get(SKIP)) store.update(SKIP, { extra: { list } });
  else if (list.length) store.add({ id: SKIP, type: 'order', title: 'Courses left out', extra: { list } });

  const mine = store.entities.filter((e) => isAssignment(e) && e.extra.canvas.course === course && isOpen(e));
  if (!to) {
    mine.forEach((e) => store.remove(e.id));
    return;
  }
  const entry = ensureProject(to);
  store.update(entry.id, { extra: { ...entry.extra, canvas: [...(entry.extra.canvas || []), course] } });
  wake(to);
  // What's still where the course was moves along; what was put elsewhere stays.
  for (const e of mine.filter((x) => (from ? inProject(x, from) : !x.project))) {
    const { section, ...extra } = e.extra;
    store.update(e.id, { project: entry.title, extra });
  }
  // Adding a course asks for all of it, so that brings back deleted ones too.
  // Moving one doesn't.
  for (const x of assignments().filter((a) => a.course === course && !store.get(taskId(a)))) {
    if (localTime(x.due).slice(0, 10) < todayKey() || (from && store.deleted[taskId(x)])) continue;
    store.restore(createEntity(newTask(x, entry.title, localTime)));
  }
}

export function saveCourses(form) {
  const picks = $$('[data-course]', form).map((el) => {
    const choice = $('select', el).value;
    const typed = $('input', el).value.replace(/\s+/g, ' ').trim();
    return { course: el.dataset.course, to: choice === NONE ? '' : choice === NEW ? typed || el.dataset.course : choice };
  }).filter(({ course, to }) => (to ? slug(home(course) || '') !== slug(to) : home(course) !== ''));
  closeDialog();
  const count = () => store.entities.filter((e) => isAssignment(e)).length;
  const before = count();
  act(() => {
    const n = count() - before;
    return n > 0 ? `${plural(n, 'assignment')} added` : 'Saved';
  }, () => picks.forEach(({ course, to }) => setHome(course, to)));
}

Object.assign(actions, {
  courses() {
    const names = currentProjects();
    const options = (list, picked) => list.map(([v, label]) => `<option value="${esc(v)}" ${v === picked ? 'selected' : ''}>${esc(label)}</option>`).join('');
    openDialog(`<div class="dh"><h1>Your classes</h1>${closeButton}</div>
      <p class="sub">Assignments from Canvas become tasks in the project you pick. After this, new ones arrive by themselves.</p>
      <form data-form="courses">${courseList().map(({ course, left, to }, n) => {
        const all = to && !names.includes(to) ? [...names, to] : names; // it may be put away
        const picked = to === '' ? NONE : to || likely(course, names) || NEW;
        return `<div class="course" data-course="${esc(course)}"><label for="course${n}"><b>${esc(course)}</b> ${left ? `${plural(left, 'assignment')} to come` : 'Nothing due yet'}</label>
          <select id="course${n}" data-change="coursepick">${options([[NEW, 'New project'], ...all.map((name) => [name, name]), [NONE, 'Leave it out']], picked)}</select>
          <input type="text" value="${esc(course)}" aria-label="Name of the new project" autocomplete="off" ${picked === NEW ? '' : 'hidden'}></div>`;
      }).join('')}<p class="end"><button class="stampbtn">Done</button></p></form>`);
  },
  coursepick(select) {
    const box = $('input', select.closest('.course'));
    box.hidden = select.value !== NEW;
    if (!box.hidden) box.select();
  },
});
