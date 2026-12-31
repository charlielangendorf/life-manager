// Assignments from Canvas, turned into tasks. The calendar job lists them as
// { key, title, course, due, url }, and `home` says which project a course goes
// to: a name, '' for one that's left out, or undefined when nobody has said yet.
// Pure functions, so they can be tested alone.
import { addDays, todayKey } from './utils.js';
import { isOpen, slug } from './plan.js';

// The same id on every device, so two of them can't add an assignment twice.
const PREFIX = 'canvas-';
export const taskId = (x) => PREFIX + x.key;
export const isAssignment = (e) => e.id.startsWith(PREFIX) && Boolean(e.extra?.canvas);

// A new one counts as very old, so that if another device has it already,
// whatever was done to it there wins.
const LONG_AGO = '2000-01-01T00:00:00.000Z';

// What Canvas said last, kept with the task: only what changes over there is
// changed here, and the rest stays as it was left.
const said = ({ course, title, due, url }) => ({ course, title, due, ...(url && { url }) });

export const newTask = (x, project, at) => ({
  id: taskId(x), type: 'task', title: x.title, project, updatedAt: LONG_AGO, extra: { deadline: at(x.due), canvas: said(x) },
});

function changeTo(e, x, at) {
  const was = e.extra.canvas;
  if (JSON.stringify(was) === JSON.stringify(said(x))) return null;
  const moved = x.due !== was.due;
  return {
    moved,
    patch: {
      ...(e.title === was.title && { title: x.title }),
      extra: { ...e.extra, canvas: said(x), ...(moved && { deadline: at(x.due) }) },
    },
  };
}

// Compares the list with the planner: { add, change, ask }. `add` has new
// tasks, `change` has { e, patch, moved } and `ask` says how many assignments
// are waiting for a home, by course. `at` turns a time into this device's own.
export function compare(list, entities, { home, at, deleted = {}, today = todayKey() }) {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const add = [];
  const change = [];
  const ask = new Map();
  for (const x of list) {
    const e = byId.get(taskId(x));
    if (e) {
      const c = isOpen(e) && isAssignment(e) && changeTo(e, x, at);
      if (c) change.push({ e, ...c });
      continue;
    }
    if (at(x.due).slice(0, 10) < today) continue; // over before it ever got here
    const to = home(x.course);
    if (to === undefined) ask.set(x.course, (ask.get(x.course) || 0) + 1);
    else if (to && !deleted[taskId(x)]) add.push(newTask(x, to, at));
  }
  // Canvas lists about a year ahead. One that should be there and isn't was
  // taken down, which is worth saying but not a reason to delete anything.
  const listed = new Set(list.map(taskId));
  for (const e of entities) {
    if (!isAssignment(e) || !isOpen(e) || listed.has(e.id) || e.extra.canvas.gone) continue;
    const day = at(e.extra.canvas.due).slice(0, 10);
    if (day > today && day < addDays(today, 330)) change.push({ e, moved: false, patch: { extra: { ...e.extra, canvas: { ...e.extra.canvas, gone: true } } } });
  }
  return { add, change, ask };
}

// Every course worth asking about, with how many assignments are still to come.
export function coursesIn(list, { home, at, today = todayKey() }) {
  const count = new Map();
  for (const x of list) count.set(x.course, (count.get(x.course) || 0) + (at(x.due).slice(0, 10) >= today ? 1 : 0));
  return [...count].filter(([course, n]) => n || home(course) !== undefined).map(([course, left]) => ({ course, left }))
    .sort((a, b) => a.course.localeCompare(b.course));
}

// A project that already sounds like the course, such as "Econ 101" for "ECON-101-02".
export function likely(course, names) {
  const code = slug(course);
  return names.find((n) => slug(n).length > 2 && (code.includes(slug(n)) || slug(n).includes(code))) || '';
}
