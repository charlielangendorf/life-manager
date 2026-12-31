// Copies events from Google Calendar (or any iCal address) into calendar.json,
// which the planner shows but never changes. Assignments from a Canvas feed are
// listed apart, for the planner to turn into tasks. Runs on GitHub, inside the
// private data repo: see calendar.yml. It needs nothing but Node.
//
// The addresses come from the repo secret CALENDAR_URLS, one per line. They are
// as good as a password, so they are never printed, and neither are events.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

const DAY = 86400000;
const MAX_BYTES = 900000; // GitHub won't hand the planner a file over 1 MB
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// ---- days are counted from 1970, so they can be added up ----

const dayNumber = (y, m, d) => Date.UTC(y, m - 1, d) / DAY;
const dayText = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const weekday = (n) => (((n + 4) % 7) + 7) % 7; // 1970 began on a Thursday
const split = (n) => dayText(n).split('-').map(Number);

// ---- time zones ----

const clocks = new Map();
function clockIn(zone) {
  if (!clocks.has(zone)) {
    let clock = null;
    try {
      clock = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
      });
    } catch { /* not a zone this computer knows */ }
    clocks.set(zone, clock);
  }
  return clocks.get(zone);
}

function offsetAt(ms, zone) {
  const p = Object.fromEntries(clockIn(zone).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// The moment a clock in `zone` shows this day and time. An hour that happens
// twice means the first one; an hour that is skipped moves forward.
export function moment(day, seconds, zone) {
  const wall = day * DAY + seconds * 1000;
  const before = wall - offsetAt(wall - DAY, zone);
  const after = wall - offsetAt(wall + DAY, zone);
  if (before + offsetAt(before, zone) === wall) return before;
  return after + offsetAt(after, zone) === wall ? after : before;
}

// ---- reading the file ----

const plain = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

// 'DTSTART;TZID="America/New_York":2026…' -> { name, params, value }. The value
// starts at the first colon that isn't inside quotes.
function property(line) {
  const head = line.match(/^(?:[^:"]|"[^"]*")+/)?.[0];
  if (!head || line[head.length] !== ':') return null;
  const [name, ...rest] = head.match(/(?:[^;"]|"[^"]*")+/g) || [];
  const params = Object.fromEntries(rest.map((s) => {
    const i = s.indexOf('=');
    return [s.slice(0, i).toUpperCase(), s.slice(i + 1).replace(/^"|"$/g, '')];
  }));
  return { name: (name || '').toUpperCase(), params, value: line.slice(head.length + 1) };
}

// A date, or a time in a zone: { day, seconds, zone }. Whole days have neither
// seconds nor a zone.
function stamp({ value, params }, home) {
  const m = value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/);
  if (!m) return null;
  const day = dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
  if (m[4] === undefined) return { day, seconds: null, zone: null };
  const zone = m[7] ? 'UTC' : [params.TZID, home, 'UTC'].find((z) => z && clockIn(z));
  return { day, seconds: Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6] || 0), zone };
}

const at = (s) => (s.seconds === null ? s.day * DAY : moment(s.day, s.seconds, s.zone));

function duration(text) {
  const m = text.match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const [w, d, h, min, s] = m.slice(1).map((n) => Number(n || 0));
  return (w * 7 + d) * DAY + ((h * 60 + min) * 60 + s) * 1000;
}

// Enough of an address to recognise. Meeting links can hold a password, so
// only the site's name is kept.
function place(text) {
  const url = text.match(/^https?:\/\/([^/\s?#]+)/i);
  if (url) return url[1].replace(/^www\./, '');
  return text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 2).join(', ').slice(0, 80);
}

function readEvent(props, home, me) {
  const first = (name) => props.find((p) => p.name === name);
  const every = (name) => props.filter((p) => p.name === name)
    .flatMap((p) => p.value.split(',').map((value) => stamp({ value: value.split('/')[0], params: p.params }, home))).filter(Boolean);
  const start = first('DTSTART') && stamp(first('DTSTART'), home);
  if (!start) return null;
  const end = first('DTEND') && stamp(first('DTEND'), home);
  const wholeDay = start.seconds === null;
  let length = 0;
  if (end) length = at(end) - at(start);
  else if (first('DURATION')) length = duration(first('DURATION').value);
  const mine = props.find((p) => p.name === 'ATTENDEE' && me && p.value.toLowerCase() === `mailto:${me}`);
  return {
    uid: first('UID')?.value || '',
    title: plain(first('SUMMARY')?.value || '').replace(/\s+/g, ' ') || '(No title)',
    where: place(plain(first('LOCATION')?.value || '')),
    url: first('URL')?.value.trim() || '',
    start,
    length: wholeDay ? Math.max(DAY, length) : Math.max(0, length),
    rule: first('RRULE')?.value || '',
    also: every('RDATE'),
    except: every('EXDATE'),
    replaces: first('RECURRENCE-ID') ? stamp(first('RECURRENCE-ID'), home) : null,
    off: first('STATUS')?.value.toUpperCase() === 'CANCELLED' || mine?.params.PARTSTAT?.toUpperCase() === 'DECLINED',
  };
}

export function readCalendar(text, me = '') {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  const raw = [];
  let name = '';
  let home = '';
  let inside = []; // which BEGIN blocks we are in
  let props = [];
  for (const line of lines) {
    const p = property(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      inside.push(p.value.toUpperCase());
      if (p.value.toUpperCase() === 'VEVENT') props = [];
    } else if (p.name === 'END') {
      if (p.value.toUpperCase() === 'VEVENT') raw.push(props);
      inside = inside.slice(0, -1);
    } else if (inside.at(-1) === 'VEVENT') props.push(p);
    else if (p.name === 'X-WR-CALNAME') name = plain(p.value);
    else if (p.name === 'X-WR-TIMEZONE') home = p.value.trim();
  }
  for (const list of raw) {
    const e = readEvent(list, home, me.toLowerCase());
    if (e) events.push(e);
  }
  return { name, events };
}

// ---- repeats ----

const KNOWN = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS'];

// The days a rule lands on, in order, up to and including `last`. COUNT and
// UNTIL are left to the caller. Throws on rules it doesn't know.
function* ruleDays(rule, first, last) {
  const unknown = Object.keys(rule).find((k) => !KNOWN.includes(k) && !k.startsWith('X-'));
  if (unknown) throw new Error(`can't read ${unknown}`);
  const step = Math.max(1, Number(rule.INTERVAL) || 1);
  const numbers = (key) => (rule[key] ? rule[key].split(',').map(Number) : null);
  const byMonth = numbers('BYMONTH');
  const byDate = numbers('BYMONTHDAY');
  const byPlace = numbers('BYSETPOS');
  const byDay = rule.BYDAY?.split(',').map((s) => {
    const m = s.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
    if (!m) throw new Error('can\'t read BYDAY');
    return { nth: Number(m[1] || 0), dow: WEEKDAYS.indexOf(m[2]) };
  });
  const [y1, m1, d1] = split(first);

  const inMonth = (y, m, dates) => {
    const start = dayNumber(y, m, 1);
    const size = dayNumber(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - start;
    const wanted = dates || (byDay ? null : [d1]);
    const days = [];
    for (let i = 0; i < size; i += 1) {
      if (wanted && !wanted.includes(i + 1) && !wanted.includes(i - size)) continue;
      const fits = ({ nth, dow }) => weekday(start + i) === dow
        && (!nth || nth === Math.floor(i / 7) + 1 || nth === -(Math.floor((size - 1 - i) / 7) + 1));
      if (byDay && !byDay.some(fits)) continue;
      days.push(start + i);
    }
    return days;
  };

  const weekStart = WEEKDAYS.indexOf(rule.WKST || 'MO');
  const week = first - ((weekday(first) - weekStart + 7) % 7);
  const plainDays = byDay ? byDay.map((d) => d.dow) : null;
  const okMonth = (n) => !byMonth || byMonth.includes(split(n)[1]);

  const period = {
    DAILY: (k) => {
      const n = first + k * step;
      const [y, m, d] = split(n);
      const size = dayNumber(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - dayNumber(y, m, 1);
      const ok = okMonth(n) && (!plainDays || plainDays.includes(weekday(n))) && (!byDate || byDate.includes(d) || byDate.includes(d - 1 - size));
      return [n, ok ? [n] : []];
    },
    WEEKLY: (k) => {
      const start = week + k * step * 7;
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => start + i)
        .filter((n) => (plainDays || [weekday(first)]).includes(weekday(n)) && okMonth(n));
      return [start, days];
    },
    MONTHLY: (k) => {
      const index = y1 * 12 + m1 - 1 + k * step;
      const [y, m] = [Math.floor(index / 12), (index % 12) + 1];
      return [dayNumber(y, m, 1), !byMonth || byMonth.includes(m) ? inMonth(y, m, byDate) : []];
    },
    YEARLY: (k) => {
      if (byDay && !byMonth) throw new Error('can\'t read BYDAY for a year');
      const y = y1 + k * step;
      const months = byMonth || (byDate ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [m1]);
      return [dayNumber(y, 1, 1), [...months].sort((a, b) => a - b).flatMap((m) => inMonth(y, m, byDate))];
    },
  }[rule.FREQ];
  if (!period) throw new Error('can\'t read FREQ');

  for (let k = 0; ; k += 1) {
    const [start, all] = period(k);
    if (start > last) return;
    const days = byPlace ? all.filter((_, i) => byPlace.includes(i + 1) || byPlace.includes(i - all.length)) : all;
    for (const n of days) if (n >= first && n <= last) yield n;
  }
}

// Every start of a repeating event up to the day `last`, as { day, seconds, zone }.
export function repeatsOf(e, last) {
  const rule = Object.fromEntries(e.rule.toUpperCase().split(';').filter(Boolean).map((s) => s.split('=')));
  const until = rule.UNTIL ? stamp({ value: rule.UNTIL, params: { TZID: e.start.zone } }, 'UTC') : null;
  const left = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const out = [];
  for (const day of ruleDays(rule, e.start.day, last)) {
    const s = { ...e.start, day };
    if (out.length >= left) break;
    if (until && (until.seconds === null || s.seconds === null ? s.day > until.day : at(s) > at(until))) break;
    out.push(s);
  }
  return out;
}

// ---- what happens between two days ----

const keyOf = (uid, s) => `${uid} ${s.seconds === null ? s.day : at(s)}`;
const isoMinute = (ms) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

// Returns { events, unread }: unread counts repeats this script can't follow,
// which are shown on their first day only.
export function between({ events }, from, to) {
  const out = [];
  let unread = 0;
  const changed = new Set(events.filter((e) => e.replaces).map((e) => keyOf(e.uid, e.replaces)));
  const put = (e, s) => {
    const start = at(s);
    const end = start + e.length;
    if (start >= to * DAY || Math.max(end, start + 1) <= from * DAY) return;
    const when = s.seconds === null
      ? { start: dayText(s.day), end: dayText(s.day + Math.round(e.length / DAY) - 1) }
      : { start: isoMinute(start), end: isoMinute(end) };
    out.push({ title: e.title, ...when, ...(e.where && { where: e.where }) });
  };
  for (const e of events) {
    if (e.off) continue;
    if (e.replaces) {
      put(e, e.start);
      continue;
    }
    let starts = [e.start];
    if (e.rule) {
      try {
        starts = repeatsOf(e, to);
      } catch {
        unread += 1;
      }
    }
    const skip = new Set(e.except.map((s) => keyOf(e.uid, s)));
    const seen = new Set();
    for (const s of [...starts, ...e.also]) {
      const key = keyOf(e.uid, s);
      if (seen.has(key) || skip.has(key) || changed.has(key)) continue;
      seen.add(key);
      put(e, s);
    }
  }
  return { events: out, unread };
}

// ---- assignments from Canvas ----

const ASSIGNMENT = /^event-(assignment|assignment-override|sub-assignment)-(\d+)$/;
const isDue = (e) => ASSIGNMENT.test(e.uid) && !e.off;

// Canvas writes 'Essay 1 [ENGL 101]', or 'Essay 1 (Section 2) [ENGL 101]' for a
// date that's only for some. The id in such a one is the exception's, but the
// link has the assignment's own, which stays the same whatever the date does.
function assignment(e) {
  const [, kind, id] = e.uid.match(ASSIGNMENT);
  const [, title, course] = e.title.match(/^(.*\S)\s*\[([^\]]*)\]$/) || [null, e.title, ''];
  const own = kind !== 'sub-assignment' && e.url.match(/#assignment_(\d+)$/)?.[1];
  const link = e.url.match(/^(https:\/\/[^/]+)\/calendar\?.*\bcourse_(\d+)\b.*#assignment_(\d+)$/);
  return {
    key: own || { assignment: '', 'assignment-override': 'o', 'sub-assignment': 's' }[kind] + id,
    title: kind === 'assignment-override' ? title.replace(/(\S)\s*\([^()]*\)$/, '$1') : title,
    course: course || 'Canvas',
    due: e.start.seconds === null ? dayText(e.start.day) : isoMinute(at(e.start)),
    ...(link && { url: `${link[1]}/courses/${link[2]}/assignments/${link[3]}` }),
  };
}

// ---- the job itself ----

const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

async function download(url, n) {
  let problem = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await wait(5000);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const text = res.ok ? await res.text() : '';
      if (text.includes('BEGIN:VCALENDAR')) return text;
      problem = res.ok ? 'that address isn\'t a calendar' : `the calendar answered with error ${res.status}`;
      if (res.status === 404 || res.status === 403) problem += '. Its secret address may have been reset';
    } catch {
      problem = 'couldn\'t reach it';
    }
  }
  throw new Error(`Calendar ${n}: ${problem}.`);
}

// Google puts the calendar's own address in the link, which tells us whose
// answer to an invitation counts.
function ownerOf(url) {
  const m = url.pathname.match(/\/calendar\/ical\/([^/]+)\//);
  return url.hostname === 'calendar.google.com' && m ? decodeURIComponent(m[1]) : '';
}

export function build(calendars, now = new Date()) {
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth() + 1];
  // Whole months, so the file only changes when the calendar does.
  const from = dayNumber(y, m - 1, 1);
  const to = dayNumber(y + 1, m + 1, 1);
  let unread = 0;
  const canvas = calendars.filter((c) => c.canvas);
  const due = [...new Map(canvas.flatMap((c) => c.events.filter(isDue).map(assignment)).map((x) => [x.key, x])).values()]
    .sort((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
  let events = calendars.flatMap((calendar, i) => {
    const found = between(calendar.canvas ? { events: calendar.events.filter((e) => !isDue(e)) } : calendar, from, to);
    unread += found.unread;
    return found.events.map((e) => ({ ...e, ...(calendars.length > 1 && { in: i }) }));
  }).sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  const head = JSON.stringify(calendars.map((c) => (c.canvas ? { name: 'Canvas', google: false, canvas: true } : { name: c.name, google: c.google })));
  const lines = (list) => `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
  const write = () => `{"version":1,"calendars":${head},${canvas.length ? `"due":${lines(due)},` : ''}"events":${lines(events)}}\n`;
  let text = write();
  while (Buffer.byteLength(text) > MAX_BYTES && events.length) {
    events = events.slice(0, Math.floor(events.length * 0.8)); // the furthest off go first
    text = write();
  }
  return { text, count: events.length, due: due.length, unread };
}

async function main() {
  const file = process.env.CALENDAR_FILE || 'calendar.json';
  const urls = (process.env.CALENDAR_URLS || '').split(/\s+/).filter(Boolean);
  if (!urls.length) {
    rmSync(file, { force: true });
    console.log('No calendar address yet. Add one as the repo secret CALENDAR_URLS.');
    return;
  }
  const calendars = [];
  for (const [i, raw] of urls.entries()) {
    const url = URL.parse(raw.replace(/^webcal:/i, 'https:'));
    if (url?.protocol !== 'https:') throw new Error(`Calendar ${i + 1}: that isn't an https address.`);
    const owner = ownerOf(url);
    calendars.push({ ...readCalendar(await download(url, i + 1), owner), google: url.hostname === 'calendar.google.com', canvas: url.pathname.startsWith('/feeds/calendars/') });
  }
  const { text, count, due, unread } = build(calendars);
  let old = '';
  try { old = readFileSync(file, 'utf8'); } catch { /* the first time */ }
  if (text !== old) writeFileSync(file, text);
  console.log(`Events: ${count}. Assignments: ${due}. Calendars: ${urls.length}.${text === old ? ' Nothing new.' : ''}`);
  if (unread) console.log(`Repeating events with a rule this can't read, shown on their first day only: ${unread}.`);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
