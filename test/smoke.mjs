// Tests for everything that doesn't need a page. Run: node test/smoke.mjs
import assert from 'node:assert/strict';
import './stubs.mjs';

const u = await import('../src/utils.js');
const { createEntity, nextOccurrence, spawnNext, repeatLabel } = await import('../src/models.js');
const p = await import('../src/plan.js');
const { parseLine, parseBill } = await import('../src/parse.js');
const { progress, setMark, nextMark, markOf, yearRows, startOf } = await import('../src/habits.js');
const { store } = await import('../src/store.js');

const T = '2026-07-02'; // a Thursday
const every = (freq, interval = 1) => ({ recurrence: { freq, interval } });

// ---- days ----
assert.equal(u.addDays('2026-12-31', 1), '2027-01-01');
assert.equal(u.addMonths('2026-01-31', 1), '2026-02-28');
assert.equal(u.addMonths('2026-11-15', 2), '2027-01-15');
assert.equal(u.timeOf('2026-07-02T17:30'), '17:30');
assert.equal(u.timeOf('2026-07-02'), '');
assert.equal(u.startOfWeek(T), '2026-06-28');
assert.equal(u.weekend(T), '2026-07-04');
assert.equal(u.nextMonday(T), '2026-07-06');
assert.equal(u.nextMonday('2026-07-06'), '2026-07-13');
assert.equal(u.relDay('2026-07-03', T), 'tomorrow');
assert.equal(u.relDay('2026-07-06', T), 'Monday');
assert.equal(u.clock('15:00'), '3 pm');
assert.equal(u.clock('00:30'), '12:30 am');
assert.equal(u.ordinal(11), '11th');
assert.equal(u.money(27.5), '27.50');
assert.equal(u.money(1450), '1,450');
assert.equal(u.safeUrl('javascript:alert(1)'), null);
assert.equal(u.safeUrl('example.com'), 'https://example.com/');
assert.equal(u.esc('<b a="1">'), '&#60;b a=&#34;1&#34;&#62;');

// ---- repeats: the next one is always after today ----
const run = createEntity({ title: 'Run', dueDate: T, extra: every('weekly') });
assert.equal(nextOccurrence(run, T), '2026-07-09');
assert.equal(nextOccurrence(run, '2026-07-20'), '2026-07-23'); // finished weeks late
assert.equal(nextOccurrence(createEntity({ dueDate: `${T}T09:30`, extra: every('daily') }), T), '2026-07-03T09:30');
assert.equal(nextOccurrence(createEntity({ dueDate: '2026-01-31', extra: every('monthly') }), '2026-02-28'), '2026-03-31');
assert.equal(nextOccurrence(createEntity({ dueDate: T }), T), null);
const copy = spawnNext({ ...run, extra: { ...run.extra, subtasks: [{ id: 'a', title: 'Shoes', done: true }], completedAt: 'x' } }, T);
assert.notEqual(copy.id, run.id);
assert.equal(copy.extra.subtasks[0].done, false);
assert.equal(copy.extra.completedAt, undefined);
assert.equal(repeatLabel({ freq: 'weekly', interval: 2 }), 'every 2 weeks');

// ---- what's on a day ----
const on = (list, day, today = T) => p.itemsOn(list, day, today).map((x) => x.e.title + (x.ghost ? '*' : ''));
const seminar = createEntity({ type: 'event', title: 'Seminar', date: '2026-06-04T10:00', extra: every('weekly') });
const away = createEntity({ type: 'event', title: 'Away', date: '2026-07-01', dueDate: '2026-07-03' });
assert.deepEqual(on([seminar], T), ['Seminar']);             // a repeating event past its first date
assert.deepEqual(on([seminar], '2026-07-09'), ['Seminar']);
assert.deepEqual(on([seminar], '2026-07-08'), []);
assert.deepEqual(on([away], '2026-07-03'), ['Away']);
assert.deepEqual(on([away], '2026-07-04'), []);
assert.deepEqual(on([run], '2026-07-09'), ['Run*']);          // coming repeat of a task
assert.equal(p.isPast(away, '2026-07-04'), true);
assert.equal(p.isPast(seminar, '2026-07-04'), false);

const late = createEntity({ title: 'Old', dueDate: '2026-06-30' });
const lateDaily = createEntity({ title: 'Daily', dueDate: '2026-06-30', extra: every('daily') });
assert.deepEqual(p.lateItems([late, lateDaily, run], T).map((e) => e.title), ['Old']);
assert.deepEqual(on([late, lateDaily], T), ['Daily']);

// Finished at 11 pm local time still counts as that day.
const night = createEntity({ title: 'Night', status: 'done', extra: { completedAt: new Date(2026, 6, 2, 23, 0).toISOString() } });
assert.equal(p.doneDay(night), T);
assert.deepEqual(on([night], T), ['Night']);

assert.deepEqual(p.moveTo(away, '2026-08-01'), { date: '2026-08-01', dueDate: '2026-08-03' });
assert.deepEqual(p.moveTo({ type: 'task', dueDate: `${T}T09:00` }, '2026-07-05'), { dueDate: '2026-07-05T09:00' });
assert.deepEqual(p.moveTo({ type: 'task', dueDate: T }, null), { dueDate: null });

const named = [createEntity({ project: 'job search', createdAt: '2' }), createEntity({ project: 'Job search', createdAt: '1' }), createEntity({ project: 'Home', createdAt: '3' })];
assert.deepEqual(p.projectNames(named), ['Job search', 'Home']);
assert.equal(p.matchProject(['Job search'], 'job-search'), 'Job search');
assert.equal(p.matchProject([], ''), null);

// ---- the add line ----
const read = (s, skip) => parseLine(s, { today: T, skip: new Set(skip) });
assert.deepEqual(read('call landlord mon 3pm #admin !'), { project: 'admin', star: true, time: '15:00', date: '2026-07-06', title: 'call landlord' });
assert.equal(read('call landlord mon', ['date']).title, 'call landlord mon');
assert.deepEqual(read('water plants every 2 days'), { repeat: { freq: 'daily', interval: 2 }, title: 'water plants' });
assert.deepEqual(read('stretch every tuesday at 7'), { repeat: { freq: 'weekly', interval: 1 }, date: '2026-07-07', time: '19:00', title: 'stretch' });
assert.equal(read('essay sept 3').date, '2026-09-03');
assert.equal(read('tax jan 5').date, '2027-01-05');
assert.equal(read('dinner on friday at noon').time, '12:00');
assert.equal(read('plan the next friday thing').title, 'plan the thing');
for (const plain of ['read 7 pages', 'march on', 'buy sunscreen', 'decide 5 things', 'monitor the build', 'marry 3 ideas', 'step 3/4 of 13/40']) {
  const got = read(plain);
  assert.ok(got.title === plain || plain.startsWith('step'), `${plain} → ${JSON.stringify(got)}`);
}
assert.deepEqual(parseBill('Rent 1,450 on the 1st'), { title: 'Rent', amount: 1450, dueDay: 1 });
assert.deepEqual(parseBill('Phone $35.50 due 21st'), { title: 'Phone', amount: 35.5, dueDay: 21 });

// ---- habits ----
const log = Object.fromEntries(['2026-06-28', '2026-06-30', '2026-07-01', '2026-06-25'].map((d) => [d, { done: true }]));
assert.equal(progress({ extra: { log } }, T), '3 of 7');
assert.equal(progress({ extra: { log, frequency: 'weekly', weeklyTarget: 3 } }, T), '3 of 3 this week');
assert.deepEqual(['', 'done', 'partly'].map(nextMark), ['done', 'partly', '']);
assert.deepEqual(setMark({}, T, 'partly')[T], { done: true, partly: true, note: '' });
assert.equal(setMark(setMark({}, T, 'done'), T, '')[T], undefined);
assert.deepEqual(setMark({ [T]: { done: true, note: 'windy' } }, T, '')[T], { done: false, note: 'windy' });
assert.equal(markOf({ extra: { log: setMark({}, T, 'partly') } }, T), 'partly');
assert.equal(markOf({ extra: { log: { [T]: { done: true, note: '' } } } }, T), 'done'); // ticked before there was a partly
assert.equal(progress({ extra: { log: setMark(log, T, 'partly') } }, T), '4 of 7');      // partly counts too
const year = yearRows(T);
assert.equal(year.flatMap((r) => r.days).length, 365);
assert.deepEqual([year.length, year[0].days[0], year.at(-1).days.at(-1)], [13, '2025-07-03', T]);
assert.equal(startOf({ createdAt: '2026-06-20T15:00:00.000Z', extra: { log: { '2026-06-11': { done: true, note: '' } } } }), '2026-06-11');

// ---- saving, undoing ----
const heard = [];
store.subscribe((changes) => heard.push(changes.map((c) => c.verb)));
const t = store.add({ title: 'Test task', extra: { note: 1 } });
const step = store.record(() => store.update(t.id, { title: 'Renamed', extra: { note: 1, more: 2 } }));
store.update(t.id, { notes: 'typed later' }); // must survive the undo
store.revert(step);
assert.deepEqual([store.get(t.id).title, store.get(t.id).notes, store.get(t.id).extra], ['Test task', 'typed later', { note: 1 }]);
const gone = store.record(() => store.remove(t.id));
assert.equal(store.get(t.id), undefined);
assert.ok(store.deleted[t.id]);
store.revert(gone);
assert.equal(store.get(t.id).title, 'Test task');
assert.equal(store.deleted[t.id], undefined);
heard.length = 0;
store.batch(() => { store.add({ title: 'a' }); store.add({ title: 'b' }); });
assert.deepEqual(heard, [['add', 'add']]);

// ---- crossing off a repeating task, and changing your mind ----
const daily = store.add({ title: 'Daily thing', dueDate: T, extra: every('daily', 2) });
const next = store.toggleComplete(daily.id, T);
assert.equal(store.get(next.id).dueDate, '2026-07-04');
store.toggleComplete(daily.id, T);
assert.equal(store.get(daily.id).status, 'todo');
assert.equal(store.get(next.id), undefined); // no duplicate left behind
const kept = store.toggleComplete(daily.id, T);
await new Promise((r) => setTimeout(r, 5));
store.update(kept.id, { notes: 'changed' });
store.toggleComplete(daily.id, T);
assert.ok(store.get(kept.id)); // edited copies are never thrown away

// ---- merging ----
const at = (ms) => new Date(Date.now() + ms).toISOString();
const mine = store.add({ title: 'Mine' });
assert.equal(store.mergeRemote({ entities: [{ ...mine, title: 'Theirs', updatedAt: at(1000) }] }), true);
assert.equal(store.get(mine.id).title, 'Theirs');
assert.equal(store.mergeRemote({ entities: [{ ...mine, title: 'Older', updatedAt: at(-1000) }] }), false);
assert.equal(store.get(mine.id).title, 'Theirs');
const dead = store.add({ title: 'Doomed' });
await new Promise((r) => setTimeout(r, 5));
store.remove(dead.id);
store.mergeRemote({ entities: [{ ...dead }] });
assert.equal(store.get(dead.id), undefined);
const doc = store.docForFile('tasks.json');
assert.ok(store.matchesFile('tasks.json', { ...doc, deleted: {} }));
store.add({ title: 'One more' });
assert.ok(!store.matchesFile('tasks.json', doc));

// ---- deadlines: separate from the day it's planned for ----
const due = (text) => { const { title, date, time, due: d } = parseLine(text, { today: T }); return [title, date, time, d]; };
assert.deepEqual(due('essay due fri'), ['essay', undefined, undefined, '2026-07-03']);
assert.deepEqual(due('essay mon due fri 5pm'), ['essay', '2026-07-06', undefined, '2026-07-03T17:00']);
assert.deepEqual(due('essay mon 3pm by jul 10'), ['essay', '2026-07-06', '15:00', '2026-07-10']);
assert.deepEqual(due('essay due tomorrow at 9:30'), ['essay', undefined, undefined, '2026-07-03T09:30']);
assert.deepEqual(due('stand by the door'), ['stand by the door', undefined, undefined, undefined]);
assert.deepEqual(due('call mon 3pm'), ['call', '2026-07-06', '15:00', undefined]);
const essay = createEntity({ title: 'Essay', dueDate: '2026-07-06', extra: { deadline: '2026-07-10' } });
const dueOn = (day, list = [essay]) => p.itemsOn(list, day, T).map((x) => Boolean(x.due));
assert.deepEqual([dueOn('2026-07-06'), dueOn('2026-07-08'), dueOn('2026-07-10')], [[false], [], [true]]);
assert.deepEqual(dueOn(T, [createEntity({ extra: { deadline: '2026-07-01' } })]), [true]); // missed, never planned
assert.deepEqual(dueOn('2026-07-10', [createEntity({ dueDate: '2026-07-10', extra: { deadline: '2026-07-10' } })]), [false]); // once, not twice
const report = spawnNext(createEntity({ dueDate: T, extra: { ...every('weekly'), deadline: '2026-07-04T17:00' } }), T);
assert.deepEqual([report.dueDate, report.extra.deadline], ['2026-07-09', '2026-07-11T17:00']);

// ---- a project exists as soon as it's added, and spells its own name ----
const projects = [createEntity({ project: 'job search', createdAt: '2026-01-01' }), createEntity({ type: 'project', title: 'Job search' }), createEntity({ type: 'project', title: 'Garden' })];
assert.deepEqual(p.projectNames(projects), ['Job search', 'Garden']);
assert.deepEqual(p.inPlace(['Job search', 'Garden']), ['Garden', 'Job search']);                                  // by name until they're moved
assert.deepEqual(p.inPlace(['Art', 'Garden', 'Job search', 'Zoo'], ['zoo', 'job-search', 'gone']), ['Zoo', 'Job search', 'Art', 'Garden']); // new ones last
assert.deepEqual(p.projectNames([...projects, createEntity({ id: 'project-order', type: 'order', title: 'Order' })]), ['Job search', 'Garden']);
assert.equal(store.fileForEntity({ type: 'order' }), 'projects.json');
assert.equal(p.inProject(createEntity(), ''), false);
assert.equal(u.shortDay('2027-01-08', '2026-12-25'), 'Jan 8');
assert.equal(u.shortDay('2027-11-08', '2026-12-25'), 'Nov 8, 2027');

// ---- the week view: side by side, past midnight, and which hours to show ----
const { layDay, hoursShown } = await import('../src/daygrid.js');
const timedOn = (day, date, end) => ({ day, start: date.slice(0, 10), e: { type: 'event', date, dueDate: null, google: { end } } });
const wed = '2026-12-23';
const laid = layDay([
  timedOn(wed, `${wed}T10:00`, `${wed}T11:00`), timedOn(wed, `${wed}T10:30`, `${wed}T11:30`), timedOn(wed, `${wed}T11:30`, `${wed}T12:00`),
  timedOn(wed, wed, wed), timedOn(wed, `${wed}T23:00`, '2026-12-24T01:00'), timedOn(wed, '2026-12-22T22:00', `${wed}T06:00`),
]);
assert.equal(laid.whole.length, 1);
assert.deepEqual(laid.timed.map((b) => [b.from, b.to, b.col, b.of]), [[0, 6, 0, 1], [10, 11, 0, 2], [10.5, 11.5, 1, 2], [11.5, 12, 0, 1], [23, 24, 0, 1]]);
assert.deepEqual(hoursShown([laid]), [8, 24]);
assert.deepEqual(hoursShown([layDay([])]), [8, 20]);
const lateOne = createEntity({ type: 'task', dueDate: `${wed}T23:50`, extra: { deadline: `${wed}T23:59` } });
assert.deepEqual(layDay([{ e: lateOne, day: wed, start: wed }]).timed.map((b) => [b.from, b.to]), [[23.5, 24]]);
assert.equal(layDay([{ e: lateOne, day: wed, start: wed, due: true }]).whole.length, 1);

// ---- the blocks on a project's page ----
const { arrange, shift, across, inOrder, datesOf, takeLines } = await import('../src/blocks.js');
const there = { heads: ['h1', 'h2'], papers: ['n1'], auto: ['links'] };
assert.deepEqual(arrange(undefined), [['tasks'], []]);                        // a project that's just a list
assert.deepEqual(arrange(null, there), [['tasks', 'h1', 'h2'], ['n1', 'links']]);
assert.deepEqual(arrange({ cols: [['h2'], ['tasks', 'dates']] }, there), [['h2', 'h1'], ['tasks', 'dates', 'n1', 'links']]); // new things go at the end
assert.deepEqual(arrange({ cols: [['tasks', 'h1', 'gone', 'h1'], ['h1']], off: ['links'] }, there), [['tasks', 'h1', 'h2'], ['n1']]);
const two = [['a', 'b'], ['c']];
assert.deepEqual(shift(two, 'a', 1), [['b', 'a'], ['c']]);
assert.deepEqual(shift(two, 'b', 1), [['a'], ['c', 'b']]);                    // past the end of the first column
assert.deepEqual(shift(two, 'c', -1), [['a', 'c', 'b'], []]);
assert.deepEqual(shift(two, 'a', -1), two);
assert.deepEqual(across(two, 'b', 1), [['a'], ['c', 'b']]);
assert.deepEqual(across(two, 'c', 0), [['c', 'a', 'b'], []]);
assert.deepEqual(inOrder([{ id: 'h1' }, { id: 'h2' }], [['h2'], ['h1']]).map((s) => s.id), ['h2', 'h1']);

const fixed = datesOf([
  createEntity({ title: 'Planned only', dueDate: '2026-07-04' }),
  createEntity({ title: 'Form', dueDate: '2026-07-04', extra: { deadline: '2026-07-10T17:00' } }),
  createEntity({ title: 'Overdue', extra: { deadline: '2026-06-30' } }),
  createEntity({ title: 'Finished', status: 'done', extra: { deadline: '2026-07-10' } }),
  createEntity({ type: 'goal', title: 'Goal', dueDate: '2026-08-01' }),
  createEntity({ type: 'event', title: 'Over', date: '2026-06-20' }),
  seminar, away,
], T);
assert.deepEqual(fixed.map((d) => `${d.e.title} ${d.day} ${d.time}`.trim()), ['Overdue 2026-06-30', 'Away 2026-07-02', 'Seminar 2026-07-02 10:00', 'Form 2026-07-10 17:00', 'Goal 2026-08-01']);

const jotted = 'First\n- call Sam\n2. buy tape\n\nLast';
assert.deepEqual(takeLines(jotted, 9), { names: ['call Sam'], text: 'First\n2. buy tape\n\nLast', at: 6 });
assert.deepEqual(takeLines(jotted, 9, 20), { names: ['call Sam', 'buy tape'], text: 'First\n\nLast', at: 6 });
assert.deepEqual(takeLines(jotted, jotted.length), { names: ['Last'], text: 'First\n- call Sam\n2. buy tape\n', at: 30 });
assert.deepEqual(takeLines('\nx', 0), { names: [], text: 'x', at: 0 });
assert.deepEqual(takeLines('3 eggs', 2), { names: ['3 eggs'], text: '', at: 0 });

// ---- bold, italic and underline in notepads ----
const { padHtml, pieceHtml, hasBullets, readPad, cutMarks, slicePad } = await import('../src/marks.js');
// Just enough of a page to read back: tags, text and one style.
function tree(html) {
  const root = { nodeType: 1, nodeName: 'DIV', childNodes: [] };
  const inside = [root];
  for (const [, close, tag, weight, text] of html.matchAll(/<(\/?)(\w+)(?: style="font-weight: (\w+)")?>|([^<]+)/g)) {
    if (close) inside.pop();
    else {
      const node = tag ? { nodeType: 1, nodeName: tag.toUpperCase(), childNodes: [], style: { fontWeight: weight || '' } }
        : { nodeType: 3, nodeName: '#text', data: text.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)) };
      inside.at(-1).childNodes.push(node);
      if (tag && tag !== 'br') inside.push(node);
    }
  }
  return root;
}
const reads = (html) => readPad(tree(html)).text;
assert.equal(reads(''), '');
assert.equal(reads('<div><br></div>'), '');
assert.equal(reads('one<div>two</div>'), 'one\ntwo');                         // what Enter makes in a new notepad
assert.equal(reads('<div>one</div><div><br></div><div>two</div>'), 'one\n\ntwo');
assert.equal(reads('one<br>two<br><br>'), 'one\ntwo\n');
assert.equal(reads('<div>one<br></div><div>two\n\n</div>'), 'one\ntwo\n');
assert.equal(reads('<div>one</div><div><div>two</div></div>three'), 'one\ntwo\nthree');
for (const [text, marks] of [
  ['', []],
  ['plain', []],
  ['\n\nafter two empty lines\n', []],
  ['Buy <b>tape</b> & "glue"', [[4, 15, 'b']]],
  ['bold and both', [[0, 13, 'b'], [9, 13, 'u']]],
  ['one two three', [[0, 7, 'b'], [4, 13, 'i']]],
  ['To get\n- tape\n- \n- glue\nafter -5 - and', [[9, 13, 'b'], [19, 21, 'u']]],
  ['- one\n  - two\n  - three\n- four', [[10, 13, 'b']]],
]) assert.deepEqual(readPad(tree(padHtml(text, marks))), { text, marks, at: [] });
assert.equal(padHtml('a<script>', [[0, 1, 'script'], [0, 1, 'b'], 'x']), '<div><b>a</b>&#60;script&#62;</div>');
assert.equal(padHtml('ab\ncd', [[1, 4, 'u']]), '<div>a<u>b</u></div><div><u>c</u>d</div>'); // across two lines
assert.deepEqual(readPad(tree('<b>a<span style="font-weight: normal">b</span></b>c')).marks, [[0, 1, 'b']]);
const page = tree('<div>one</div><div><br></div><div>t<b>wo</b></div>');
const [, gap, end] = page.childNodes;
assert.deepEqual(readPad(page, [[gap, 0], [gap, 1], [end.childNodes[1].childNodes[0], 1], [page, 0], [page, 2]]).at, [4, 4, 7, 0, 5]);
assert.deepEqual(cutMarks([[0, 3, 'b'], [5, 9, 'u'], [2, 12, 'i']], 4, 10), [[0, 3, 'b'], [2, 6, 'i']]);
assert.deepEqual(slicePad({ text: 'one two', marks: [[0, 5, 'b'], [6, 7, 'u']] }, 4, 6), { text: 'tw', marks: [[0, 1, 'b']] });
assert.equal(padHtml('- a\n  - b\n- c\nd', []), '<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul><div>d</div>');
assert.equal(padHtml('      - a\n* b\n-c', []), '<ul><li>a</li><li>b</li></ul><div>-c</div>');
assert.equal(reads('<ul><li>a<ul><li>b</li></ul></li><li><div>c</div></li><li><br></li></ul>d'), '- a\n  - b\n- c\n- \nd');
assert.equal(reads('<div>x<ul><li>a<br></li></ul></div>'), 'x\n- a');
const items = tree('<ul><li>one</li><li>two</li></ul>');
assert.deepEqual(readPad(items, [[items.childNodes[0].childNodes[1], 0], [items.childNodes[0].childNodes[1].childNodes[0], 3]]).at, [8, 11]);
assert.deepEqual([pieceHtml('a & b', [[0, 1, 'b']]), pieceHtml('- a')], ['<b>a</b> &#38; b', '<ul><li>a</li></ul>']);
assert.deepEqual([hasBullets('x\n- y'), hasBullets('x-y\n-5')], [true, false]);

// ---- money ----
const m = await import('../src/money.js');
const { parseMoney } = await import('../src/parse.js');
assert.deepEqual(parseMoney('Visa 820 due the 15th'), { title: 'Visa', amount: 820, dueDay: 15 });
assert.deepEqual(parseMoney('Visa 820.55 due 5'), { title: 'Visa', amount: 820.55, dueDay: 5 });
assert.deepEqual(parseMoney('Groceries $42.50'), { title: 'Groceries', amount: 42.5, dueDay: null });
assert.equal(u.dollars(1234.5), '$1,234.50');
assert.equal(u.dollars(-20), '−$20');

const checking = { name: 'Checking', amount: 500 };
const visa = { name: 'Visa', amount: 120.5, owed: true, dueDay: 15 };
assert.deepEqual(m.standing([checking, visa]), { have: 500, owe: 120.5, left: 379.5 });
assert.deepEqual(m.standing(), { have: 0, owe: 0, left: 0 });
const onDays = (...lists) => lists.map((accounts, n) => ({ n, extra: { accounts } }));
assert.deepEqual(m.comparable(onDays([checking, visa], [checking, visa], [checking])).map((d) => d.n), [1, 0]); // not the day before cards
assert.deepEqual(m.comparable(onDays([checking], [checking])).map((d) => d.n), [1, 0]);
assert.deepEqual(m.comparable([]), []);

assert.equal(m.nextDue(15, '2026-12-15'), '2026-12-15');
assert.equal(m.nextDue(14, '2026-12-15'), '2027-01-14');
assert.equal(m.nextDue(31, '2027-02-10'), '2027-02-28');
assert.equal(m.nextDue(31, '2027-01-31'), '2027-01-31');
assert.equal(m.nextDue(9, '2026-12-25', 3), '2027-03-09'); // once a year
assert.equal(m.nextDue(9, '2026-03-09', 3), '2026-03-09');
assert.equal(m.nextDue(29, '2027-03-01', 2), '2028-02-29');
assert.equal(m.perMonth([{ extra: { amount: 100, cadence: 'monthly' } }, { extra: { amount: 120, cadence: 'yearly' } }]), 110);
const cats = [{ category: 'Eating out', planned: 100, actual: 130 }, { category: 'Eat', planned: 50, actual: 10 }, { category: 'Gifts' }];
assert.deepEqual(m.spending(cats), { plan: 150, spent: 140, left: 10 });
assert.deepEqual(['eat', 'eating', 'GIFTS', 'books'].map((n) => m.matchLine(cats, n)), [1, 0, 2, -1]);

// ---- colors picked for events ----
const { pickColor, colorOf, savePicks, picks } = await import('../src/colors.js');
const lecture = (at) => ({ start: at.slice(0, 10), e: { type: 'event', title: 'Lecture', google: { at, cal: { name: 'School' } } } });
const [mon, tue] = [lecture(`${u.addDays(T, 5)}T14:00Z`), lecture(`${u.addDays(T, 6)}T14:00Z`)];
const tinted = (list) => {
  savePicks(list);
  return [colorOf(mon), colorOf(tue)];
};
assert.deepEqual([colorOf(mon), picks()], [null, {}]);
assert.deepEqual(tinted(pickColor({}, mon, 3, true)), [3, 3]);                                // every time
assert.deepEqual(tinted(pickColor({}, mon, 0, false)), [0, null]);                            // only this one
assert.deepEqual(tinted(pickColor(pickColor({}, mon, 3, true), tue, 5, false)), [3, 5]);      // one that differs from the rest
assert.deepEqual(tinted(pickColor(pickColor({}, tue, 5, false), mon, 3, true)), [3, 3]);      // "every time" takes in that one too
assert.deepEqual(tinted(pickColor(pickColor(pickColor({}, mon, 3, true), tue, 5, false), tue, null, false)), [3, 3]);
assert.deepEqual(pickColor(pickColor({}, mon, 3, true), mon, null, true), {});                // the usual color again
assert.deepEqual(pickColor({}, { e: { id: 'e9' }, start: T }, 2, true), { e9: { all: 2 } });  // the planner's own go by id
assert.equal(store.fileForEntity(store.get('event-colors')), 'projects.json');

// ---- bills and cards on the days they're due ----
const { duesOn, setPaid, nextUnpaid, billDue } = await import('../src/dues.js');
const today = u.todayKey(); // bills start on the day they're added, so this needs the real one
const payday = u.addDays(today, 2);
const dueDay = Number(payday.slice(8));
const later = m.nextDue(dueDay, u.addDays(payday, 1));
const phone = store.add({ type: 'finance', title: 'Phone', extra: { kind: 'bill', amount: 35, cadence: 'monthly', dueDay } });
store.add({ type: 'finance', title: 'Domain', extra: { kind: 'bill', amount: 12, cadence: 'yearly', dueDay } }); // no month given, so no date
store.add({ type: 'finance', title: 'Balances', date: today, extra: { kind: 'networth', accounts: [
  { id: 'c1', name: 'Visa', amount: 200, owed: true, dueDay }, { id: 'c2', name: 'Empty', amount: 0, owed: true, dueDay }, { id: 'c3', name: 'Checking', amount: 5 },
] } });
const dues = (day, soon) => duesOn(day, soon).map((i) => `${i.e.title} ${i.e.status}`);
assert.deepEqual([dues(today), dues(today, true)], [[], ['Phone todo', 'Visa todo']]); // Today mentions them a few days ahead
assert.deepEqual([dues(payday), dues(later)], [['Phone todo', 'Visa todo'], ['Phone todo']]); // a card only for its next date
assert.deepEqual(dues(u.addMonths(payday, -2)), []); // not from before it was added
for (const id of [phone.id, 'c1']) setPaid(`${id} ${payday}`, true);
assert.deepEqual([dues(payday), dues(later)], [['Phone done', 'Visa done'], ['Phone todo', 'Visa todo']]);
assert.deepEqual(dues(today, true), ['Phone done', 'Visa done']); // crossed off for the rest of today
assert.equal(nextUnpaid(billDue(phone)), later);
setPaid(`${phone.id} ${payday}`, false);
assert.equal(nextUnpaid(billDue(phone)), payday);
assert.equal(store.fileForEntity(store.get('paid-dues')), 'projects.json');

// ---- what Today offers from the projects ----
const a = await import('../src/ahead.js');
const wish = (title, project, extra = {}, o = {}) => createEntity({ type: 'task', title, project, extra, ...o });
const wishes = [
  wish('a1', 'A'), wish('a2', 'A', { deadline: u.addDays(T, 9) }), wish('a3', 'A'), wish('b1', 'B'), wish('loose', null),
  wish('dated', 'B', {}, { dueDate: T }), wish('done', 'B', {}, { status: 'done' }), wish('due now', 'B', { deadline: T }),
];
const offer = (page, size) => a.nextUp(wishes, ['A', 'B'], page, size, T).list.map((e) => e.title);
assert.deepEqual([offer(0, 3), offer(1, 3), offer(2, 3)], [['a2', 'b1', 'loose'], ['a1', 'a3'], ['a2', 'b1', 'loose']]);
assert.equal(a.nextUp(wishes, ['A', 'B'], 0, 3, T).count, 5);
assert.deepEqual(a.nextUp([], []), { list: [], count: 0 });

// ---- coming up, and when to start ----
const titles = (list) => list.map((e) => e.title);
const inDays = (n) => u.addDays(T, n);
const dueIn = (title, n, extra = {}, o = {}) => wish(title, 'A', { deadline: inDays(n), ...extra }, o);
assert.equal(a.startDay(dueIn('x', 9)), inDays(6));                                              // three days before
assert.equal(a.startDay(dueIn('x', 9, { subtasks: [{}, {}] })), inDays(4));                      // and one for each part
assert.equal(a.startDay(dueIn('x', 9, {}, { priority: 'high' })), inDays(4));
assert.equal(a.startDay(dueIn('x', 9, { lead: 0 })), inDays(9));
assert.equal(a.startDay(wish('x', 'A')), '');
assert.equal(a.leadFor(dueIn('x', 9), inDays(2)), 7);
assert.equal(a.leadFor(dueIn('x', 9), inDays(12)), 0);
const soonList = [
  dueIn('today', 0), dueIn('far', 20), dueIn('far but big', 20, { lead: 20 }), dueIn('week', 7), dueIn('tomorrow', 1),
  dueIn('on today', 3, {}, { dueDate: T }), dueIn('planned', 3, {}, { dueDate: inDays(2) }), dueIn('done', 2, {}, { status: 'done' }),
  dueIn('planned far', 20, { lead: 20 }, { dueDate: inDays(9) }), wish('no date', 'A'),
];
assert.deepEqual(titles(a.comingUp(soonList, T)), ['tomorrow', 'planned', 'week', 'far but big']);
assert.deepEqual(titles(a.nextUp(soonList, ['A'], 0, 9, T).list), ['no date', 'far']); // nothing is offered twice
// T is a Thursday, so the next weeks start in 3 and 10 days.
assert.equal(a.crowdedWeek([3, 4, 5].map((n) => dueIn('x', n)), T), null);               // all of it is in the list already
assert.deepEqual(a.crowdedWeek([4, 5, 9].map((n) => dueIn('x', n)), T), { day: inDays(4), week: inDays(3), count: 3 });
assert.deepEqual(a.crowdedWeek([4, 5, 12, 13, 16].map((n) => dueIn('x', n)), T), { day: inDays(12), week: inDays(10), count: 3 });
assert.equal(a.crowdedWeek([40, 41, 42].map((n) => dueIn('x', n)), T), null);

// ---- next steps, Later and goals ----
const old = { updatedAt: '2026-05-20T12:00:00.000Z' };
const fresh = { updatedAt: '2026-06-20T12:00:00.000Z' };
const step1 = [
  wish('second', 'A', {}, { ...fresh, createdAt: '2' }), wish('first', 'A', {}, { ...fresh, createdAt: '1' }), wish('forgotten', 'A', {}, old),
  wish('far off', 'A', {}, { dueDate: inDays(30) }), wish('monday', 'A', {}, { dueDate: inDays(4) }), wish('other', 'B', {}, fresh),
];
assert.deepEqual(titles(a.stepsOf(step1, 'a', T)), ['monday', 'first', 'second', 'far off']);
const chosen = [...step1, wish('chosen', 'A', { next: '2026-07-01' }, old), wish('chosen later', 'A', { next: '2026-07-02' }, old)];
assert.deepEqual(titles(a.stepsOf(chosen, 'A', T)).slice(0, 3), ['chosen later', 'chosen', 'monday']);
assert.equal(spawnNext({ ...run, extra: { ...run.extra, next: 'x' } }, T).extra.next, undefined);
const stale = (extra, o) => a.isStale(wish('x', 'A', extra, { ...old, ...o }), T);
assert.deepEqual([stale(), stale({}, fresh), stale({ deadline: inDays(50) }), stale({}, { dueDate: '2026-01-01' }), stale({}, { priority: 'high' }), stale({}, { status: 'done' })], [true, false, false, false, false, false]);
const goal = createEntity({ type: 'goal', title: 'Goal', project: 'A', extra: { milestones: [{ title: 'One', done: true }, { title: 'Two' }] } });
const toward = a.goalProgress([...step1, wish('finished', 'A', {}, { status: 'done' }), wish('weekly', 'A', every('weekly'), { status: 'done' }), wish('linked', 'B', {}, { linkedTo: [goal.id] })], goal, T);
assert.deepEqual([toward.next.title, toward.step.title, toward.done, toward.total], ['monday', 'Two', 2, 9]);
assert.deepEqual(a.goalProgress([], { ...goal, project: null }, T), { next: null, step: { title: 'Two' }, done: 1, total: 2, tasks: 0 });

// ---- a draft of the week ----
const plan = (list, names = ['A', 'B'], hours) => a.draftWeek(list, names, hours, T).map((x) => `${list.find((e) => e.id === x.id).title} ${u.daysBetween(T, x.day)} ${x.why}`);
assert.deepEqual(plan([]), []);
assert.deepEqual(plan([dueIn('tomorrow', 1), dueIn('friday week', 8), dueIn('far', 30)]), ['tomorrow 1 due', 'friday week 5 due']);
assert.deepEqual(plan([dueIn('planned', 5, {}, { dueDate: inDays(2) }), wish('step', 'A')]), []);           // the project has something already
assert.deepEqual(plan([wish('step', 'A'), wish('more', 'A'), wish('b', 'B'), wish('loose', null)]), ['step 1 step', 'b 2 step']); // spread out
assert.deepEqual(plan([wish('step', 'A')], ['B']), []);                                                    // not from a project that's been put away
assert.deepEqual(plan([wish('left', 'B', {}, { dueDate: inDays(-3) }), wish('step', 'A')]), ['left 1 late', 'step 2 step']);
assert.deepEqual(plan([wish('step', 'A')], ['A'], (d) => (d === inDays(6) ? 1 : 5)), ['step 6 step']);       // the day with the most room
assert.deepEqual(plan([wish('step', 'A'), dueIn('due', 5)], ['A', 'B'], () => 12), ['due 2 due']);         // full days only take what's due
assert.equal(plan(Array.from({ length: 9 }, (_, n) => wish(`l${n}`, null, {}, { dueDate: inDays(-1 - n) }))).length, 3);

console.log('All smoke tests passed.');
