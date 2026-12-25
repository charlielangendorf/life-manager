// The Google Calendar job and how its events land on days, with made-up
// events. Run: node test/calendar.mjs
import assert from 'node:assert/strict';
import './stubs.mjs';

process.env.TZ = 'America/New_York';
const { readCalendar, between, build } = await import('../calendar-job/calendar.mjs');
const { googleOn, findGoogle, setGoogle } = await import('../src/google.js');
const { byTime } = await import('../src/plan.js');

const NY = ';TZID=America/New_York:';
const event = (...lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
const file = (...events) => ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Personal', 'X-WR-TIMEZONE:America/New_York',
  'BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE',
  ...events, 'END:VCALENDAR', ''].join('\r\n');
const day = (s) => Date.parse(s) / 86400000;
const list = (text, from = '2026-12-01', to = '2027-02-01') => between(readCalendar(text, 'me@example.com'), day(from), day(to)).events;
const starts = (...args) => list(...args).map((e) => e.start).sort();

// ---- one event, with everything Google adds around it ----
const [dentist] = list(file(event('DTSTART:20261228T200000Z', 'DTEND:20261228T210000Z', 'UID:a@google.com', 'SUMMARY:Dentist\\, with a very long na', ' me', 'LOCATION:Smith Dental\\, 12 Elm St\\, Springfield',
  'ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=ACCEPTED;CN="Me; myself: I";X-NUM-GUESTS=0:mailto:me@example.com', 'BEGIN:VALARM', 'SUMMARY:Alarm', 'DTSTART:20200101T000000Z', 'END:VALARM')));
assert.deepEqual(dentist, { title: 'Dentist, with a very long name', start: '2026-12-28T20:00Z', end: '2026-12-28T21:00Z', where: 'Smith Dental, 12 Elm St' });

// ---- a meeting link can hold a password: only the site is kept ----
assert.equal(list(file(event('DTSTART:20261228T200000Z', 'UID:b', 'LOCATION:https://us02web.zoom.us/j/123?pwd=secret')))[0].where, 'us02web.zoom.us');

// ---- invitations turned down and cancelled events stay away ----
assert.deepEqual(list(file(
  event('DTSTART:20261228T200000Z', 'UID:c', 'ATTENDEE;PARTSTAT=DECLINED:mailto:ME@example.com'),
  event('DTSTART:20261228T200000Z', 'UID:d', 'STATUS:CANCELLED'),
)), []);

// ---- a weekly class: clocks change, one is moved, one skipped, one called off ----
const lab = file(
  event(`DTSTART${NY}20261026T100000`, `DTEND${NY}20261026T110000`, 'RRULE:FREQ=WEEKLY;UNTIL=20261208T045959Z;BYDAY=MO', `EXDATE${NY}20261109T100000`, 'UID:lab', 'SUMMARY:Lab'),
  event(`DTSTART${NY}20261117T140000`, `DTEND${NY}20261117T150000`, `RECURRENCE-ID${NY}20261116T100000`, 'UID:lab', 'SUMMARY:Lab, moved'),
  event(`DTSTART${NY}20261123T100000`, `RECURRENCE-ID${NY}20261123T100000`, 'UID:lab', 'STATUS:CANCELLED'),
);
assert.deepEqual(starts(lab, '2026-10-01'), ['2026-10-26T14:00Z', '2026-11-02T15:00Z', '2026-11-17T19:00Z', '2026-11-30T15:00Z', '2026-12-07T15:00Z']);

// ---- whole days: the end date in the file is the day after ----
const [trip] = list(file(event('DTSTART;VALUE=DATE:20261230', 'DTEND;VALUE=DATE:20270103', 'UID:e', 'SUMMARY:Trip')));
assert.deepEqual([trip.start, trip.end], ['2026-12-30', '2027-01-02']);
assert.deepEqual(starts(file(event('DTSTART;VALUE=DATE:20000229', 'RRULE:FREQ=YEARLY', 'UID:f')), '2026-01-01', '2029-01-01'), ['2028-02-29']);

// ---- a rule it can't read shows once and is counted, never guessed ----
const odd = between(readCalendar(file(event('DTSTART:20261228T200000Z', 'RRULE:FREQ=YEARLY;BYWEEKNO=20', 'UID:g'))), day('2026-12-01'), day('2027-12-01'));
assert.deepEqual([odd.events.length, odd.unread], [1, 1]);

// ---- damaged lines don't stop it, or slow it down ----
assert.equal(list(file(`X;A=${'a,'.repeat(5000)}`, 'nonsense', event('DTSTART:soon', 'UID:h'), event('DTSTART:20261228T200000Z', 'UID:i'))).length, 1);

// ---- the file: the same until the calendar changes, and never too big ----
const calendar = { ...readCalendar(lab), google: true };
const early = build([calendar], new Date('2026-12-03T10:00:00Z'));
assert.equal(early.text, build([calendar], new Date('2026-12-30T10:00:00Z')).text);
assert.equal(JSON.parse(early.text).calendars[0].name, 'Personal');
const busy = Array.from({ length: 60 }, (_, i) => event(`DTSTART${NY}20261201T100000`, 'RRULE:FREQ=DAILY', `UID:${i}`, `SUMMARY:${'Long name '.repeat(9)}`));
assert.ok(build([readCalendar(file(...busy))], new Date('2026-12-03T10:00:00Z')).text.length <= 900000);

// ---- on the planner's days, in this device's time zone ----
setGoogle({ calendars: [{ name: 'Personal' }], events: [
  { title: 'Late show', start: '2026-12-29T03:00Z', end: '2026-12-29T05:00Z' }, // 10 pm to midnight
  { title: 'Night train', start: '2026-12-29T03:30Z', end: '2026-12-29T12:00Z' },
  { title: 'Trip', start: '2026-12-28', end: '2026-12-30' },
] });
const on = (d) => [...googleOn(d)].sort(byTime).map((p) => p.e.title);
assert.deepEqual(on('2026-12-28'), ['Late show', 'Night train', 'Trip']);
assert.deepEqual(on('2026-12-29'), ['Night train', 'Trip']);
assert.deepEqual(on('2026-12-31'), []);
assert.deepEqual(findGoogle('t', '2026-12-29').map((x) => [x.e.title, x.day]), [['Night train', '2026-12-29'], ['Trip', '2026-12-29']]);

console.log('All calendar tests passed.');
