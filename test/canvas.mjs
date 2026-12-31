// Assignments from a Canvas feed: reading them, and turning them into tasks.
// Run with: node test/canvas.mjs
process.env.TZ = 'America/New_York';
import assert from 'node:assert/strict';
import './stubs.mjs';

const { readCalendar, build } = await import('../calendar-job/calendar.mjs');
const { compare, coursesIn, likely, taskId } = await import('../src/canvas.js');
const { localTime } = await import('../src/google.js');
const { createEntity } = await import('../src/models.js');
const { store } = await import('../src/store.js');

// ---- the feed, as Canvas writes it ----
const item = (uid, summary, start, id, more = []) => ['BEGIN:VEVENT', 'DTSTAMP:20261230T120000Z', `UID:${uid}`, start, 'CLASS:PUBLIC', `SUMMARY:${summary}`,
  ...(id ? [`URL:https://school.example.edu/calendar?include_contexts=course_77&month=01&year=2027#${id}`] : []), ...more, 'END:VEVENT'].join('\r\n');
const feed = (...items) => ({ ...readCalendar(['BEGIN:VCALENDAR', 'METHOD:PUBLISH', 'X-WR-CALNAME:Sam Doe Calendar (Canvas)', ...items, 'END:VCALENDAR', ''].join('\r\n')), google: false, canvas: true });
const now = new Date('2026-12-30T12:00:00Z');
const read = (...calendars) => JSON.parse(build(calendars, now).text);

const doc = read(feed(
  item('event-assignment-11', 'Essay 1 [ENGL 101]', 'DTSTART;VALUE=DATE;VALUE=DATE:20270115', 'assignment_11'), // due at 11:59 pm
  item('event-assignment-12', 'Quiz [chapter 2] [ENGL 101]', 'DTSTART;TZID=UTC:20270120T220000', 'assignment_12', ['DTEND;TZID=UTC:20270120T220000']),
  item('event-assignment-override-900', 'Lab 1 (Section 2) [BIO-5]', 'DTSTART:20270118T170000Z', 'assignment_13'),
  item('event-sub-assignment-14', 'Discussion Required Replies (2) [BIO-5]', 'DTSTART;VALUE=DATE:20270119', 'assignment_15'),
  item('event-calendar-event-16', 'Guest speaker [BIO-5]', 'DTSTART:20270121T170000Z', 'calendar_event_16'),
));
const link = (id) => `https://school.example.edu/courses/77/assignments/${id}`;
assert.deepEqual(doc.due, [
  { key: '11', title: 'Essay 1', course: 'ENGL 101', due: '2027-01-15', url: link(11) },
  { key: '13', title: 'Lab 1', course: 'BIO-5', due: '2027-01-18T17:00Z', url: link(13) },
  { key: 's14', title: 'Discussion Required Replies (2)', course: 'BIO-5', due: '2027-01-19', url: link(15) },
  { key: '12', title: 'Quiz [chapter 2]', course: 'ENGL 101', due: '2027-01-20T22:00Z', url: link(12) },
]);
assert.deepEqual(doc.events.map((e) => e.title), ['Guest speaker [BIO-5]']); // the rest are tasks, not events
assert.deepEqual(doc.calendars, [{ name: 'Canvas', google: false, canvas: true }]);

// ---- other calendars are left as they were, whatever is in them ----
const plain = { ...readCalendar(['BEGIN:VCALENDAR', item('event-assignment-11', 'Essay 1 [ENGL 101]', 'DTSTART;VALUE=DATE:20270115'), 'END:VCALENDAR'].join('\n')), google: true };
assert.deepEqual([read(plain).due, read(plain).events.length], [undefined, 1]);
assert.deepEqual(read(feed()).due, []);

// ---- as tasks ----
const T = '2027-01-10';
const homes = { 'ENGL 101': 'English', 'BIO-5': '' };
const look = (list, entities = [], more = {}) => compare(list, entities, { home: (c) => homes[c], at: localTime, today: T, ...more });
const first = look(doc.due);
assert.deepEqual(first.add.map((t) => [t.id, t.title, t.project, t.extra.deadline]), [
  ['canvas-11', 'Essay 1', 'English', '2027-01-15'], ['canvas-12', 'Quiz [chapter 2]', 'English', '2027-01-20T17:00'],
]);
assert.deepEqual([first.change, first.ask.size], [[], 0]);
const tasks = () => first.add.map((t) => createEntity(structuredClone(t)));
assert.deepEqual(look(doc.due, tasks()).add, []);                                  // only once
assert.deepEqual(look(doc.due, tasks()).change, []);
assert.deepEqual(look(doc.due, [], { deleted: { 'canvas-11': 'x' } }).add.length, 1); // deleted ones stay away
assert.deepEqual(look(doc.due, [], { today: '2027-01-16' }).add.map((t) => t.title), ['Quiz [chapter 2]']); // nothing that's over
assert.deepEqual([...look(doc.due, [], { home: () => undefined }).ask], [['ENGL 101', 2], ['BIO-5', 2]]);

// ---- the teacher changes something ----
const later = doc.due.map((x) => (x.key === '11' ? { ...x, title: 'Essay one', due: '2027-01-17' } : x));
const [essay] = look(later, tasks()).change;
assert.deepEqual([essay.moved, essay.patch.title, essay.patch.extra.deadline], [true, 'Essay one', '2027-01-17']);
const mine = tasks().map((t) => ({ ...t, title: `My ${t.title}`, extra: { ...t.extra, lead: 6, subtasks: [{ id: 'a' }] } }));
const [kept] = look(later, mine).change;
assert.deepEqual([kept.patch.title, kept.patch.extra.lead, kept.patch.extra.subtasks.length], [undefined, 6, 1]); // what was typed here stays
const renamed = doc.due.map((x) => (x.key === '11' ? { ...x, title: 'Essay one' } : x));
const early = tasks().map((t) => ({ ...t, extra: { ...t.extra, deadline: '2027-01-14' } }));
assert.equal(look(renamed, early).change[0].patch.extra.deadline, '2027-01-14');     // so does a date set by hand
assert.deepEqual(look(later, tasks().map((t) => ({ ...t, status: 'done' }))).change, []);

// ---- taken down, and put back ----
const without = doc.due.filter((x) => x.key !== '11');
const [gone] = look(without, tasks()).change;
assert.equal(gone.patch.extra.canvas.gone, true);
const marked = tasks().map((t) => (t.id === 'canvas-11' ? { ...t, ...gone.patch } : t));
assert.deepEqual(look(without, marked).change, []);
assert.equal(look(doc.due, marked).change[0].patch.extra.canvas.gone, undefined);
assert.deepEqual(look(without, tasks(), { today: '2027-01-15' }).change, []);         // old ones just drop off the list
assert.deepEqual(look([], [createEntity({ title: 'Mine', extra: { deadline: '2027-01-15' } })]).change, []);

// ---- courses ----
const where = { home: (c) => homes[c], at: localTime };
assert.deepEqual(coursesIn(doc.due, { ...where, today: '2027-01-20' }), [{ course: 'BIO-5', left: 0 }, { course: 'ENGL 101', left: 1 }]);
assert.deepEqual(coursesIn(doc.due, { ...where, home: () => undefined, today: '2027-01-20' }), [{ course: 'ENGL 101', left: 1 }]);
assert.deepEqual([likely('ENGL-101-02', ['Garden', 'Engl 101']), likely('BIO-5', ['Garden', 'B'])], ['Engl 101', '']);

// ---- two devices: what was done to a task beats adding it again ----
store.add(structuredClone(first.add[0]));
store.mergeRemote({ entities: [{ ...createEntity(structuredClone(first.add[0])), status: 'done', updatedAt: '2027-01-11T00:00:00.000Z' }] });
assert.equal(store.get('canvas-11').status, 'done');
store.remove('canvas-11');
store.add(structuredClone(first.add[0]));
store.mergeRemote({ deleted: { 'canvas-11': '2027-01-12T00:00:00.000Z' } });
assert.equal(store.get('canvas-11'), undefined);

// ---- deletions are remembered until the assignment is over ----
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
store.deleted = { [taskId({ key: 1 })]: ago(200), [taskId({ key: 2 })]: ago(500), other: ago(200), recent: ago(20) };
store.pruneTombstones();
assert.deepEqual(Object.keys(store.deleted), ['canvas-1', 'recent']);

console.log('All Canvas tests passed.');
