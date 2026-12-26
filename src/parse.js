// Turns "call landlord mon 3pm #admin due fri" into a title, day, time, project,
// deadline, repeat and importance. `skip` holds the parts the person said to ignore.
import { addDays, nextMonday, pad, parseDay, dateKey, todayKey, weekend, toNumber } from './utils.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = '(mon|tue|wed|thu|fri|sat|sun)(?:day|s|sday|nesday|r|rs|rsday|urday)?';
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CLOCK = '\u0001'; // left where a time was, to see what it was next to
const FREQ = { day: 'daily', week: 'weekly', month: 'monthly' };

export function parseLine(raw, { today = todayKey(), skip = new Set() } = {}) {
  let text = ` ${raw} `;
  const found = {};

  // Take the first match for `key` out of the text, unless it was skipped,
  // already found, or `read` rejects it.
  const take = (key, pattern, read) => {
    if (skip.has(key) || found[key] !== undefined) return;
    const m = text.match(pattern);
    const value = m && read(m);
    if (value === null || value === undefined) return;
    found[key] = value;
    text = text.replace(m[0], key === 'time' ? ` ${CLOCK} ` : ' ');
  };

  const coming = (name) => {
    const ahead = (DAYS.indexOf(name.toLowerCase()) - parseDay(today).getDay() + 7) % 7;
    return addDays(today, ahead || 7);
  };
  const monthDay = (month, day) => {
    const year = parseDay(today).getFullYear();
    const d = new Date(year, month, day);
    if (d.getMonth() !== month) return null;
    return dateKey(d) < today ? dateKey(new Date(year + 1, month, day)) : dateKey(d);
  };

  take('project', /\s#([\p{L}\p{N}_-]+)(?=\s)/u, (m) => m[1]);
  take('star', /\s!+(?=\s)/, () => true);

  take('repeat', new RegExp(`\\severy\\s+${DAY}(?=\\s)`, 'i'), (m) => {
    found.date = coming(m[1]);
    return { freq: 'weekly', interval: 1 };
  });
  take('repeat', /\severy\s+(?:(other|\d{1,2})\s+)?(day|week|month)s?(?=\s)/i, (m) => {
    const interval = /other/i.test(m[1] || '') ? 2 : Number(m[1] || 1);
    return interval ? { freq: FREQ[m[2].toLowerCase()], interval } : null;
  });

  take('time', /\s(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)(?=\s)/i, (m) => {
    const h = Number(m[1]);
    if (h < 1 || h > 12) return null;
    return `${pad((h % 12) + (/p/i.test(m[3]) ? 12 : 0))}:${m[2] || '00'}`;
  });
  take('time', /\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/, (m) => `${pad(m[1])}:${m[2]}`);
  take('time', /\s(?:at\s+)?noon(?=\s)/i, () => '12:00');
  // "at 5" is the afternoon, "at 9" the morning.
  take('time', /\sat\s+(\d{1,2})(?=\s)/i, (m) => {
    const h = Number(m[1]);
    if (h < 1 || h > 12) return null;
    return `${pad(h === 12 || h > 7 ? h : h + 12)}:00`;
  });

  // Every way of saying a day, tried first after "due" or "by" for a deadline.
  const spoken = [
    ['(?:today|tonight)', () => today],
    ['(?:tomorrow|tmrw?)', () => addDays(today, 1)],
    ['(?:this\\s+)?weekend', () => weekend(today)],
    ['next week', () => nextMonday(today)],
    ['in (\\d{1,2}) (day|week)s?', (m) => addDays(today, m[1] * (/w/i.test(m[2]) ? 7 : 1))],
    [`(next\\s+)?${DAY}`, (m) => {
      const day = coming(m[2]);
      const sameWeek = parseDay(day).getDay() > parseDay(today).getDay();
      return m[1] && sameWeek ? addDays(day, 7) : day;
    }],
    [`${MONTH}\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?`, (m) => monthDay(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2]))],
    ['(\\d{1,2})/(\\d{1,2})', (m) => (m[1] >= 1 && m[1] <= 12 ? monthDay(m[1] - 1, Number(m[2])) : null)],
  ];
  let dueTime = false;
  for (const [words, read] of spoken) {
    take('due', new RegExp(`\\s(?:due|by|deadline)\\s+(?:on\\s+)?${words}(?:\\s+(?<clock>${CLOCK}))?(?=\\s)`, 'i'), (m) => {
      const day = read(m);
      if (day && m.groups.clock) dueTime = true;
      return day;
    });
  }
  for (const [words, read] of spoken) take('date', new RegExp(`\\s(?:on\\s+)?${words}(?=\\s)`, 'i'), read);

  // "essay mon due fri 5pm": the time belongs to the deadline.
  if (found.due && found.time && (dueTime || !found.date)) {
    found.due += `T${found.time}`;
    delete found.time;
  }

  found.title = text.replaceAll(CLOCK, ' ').replace(/\s+/g, ' ').trim();
  return found;
}

// "Visa 820 due the 15th" → { title, amount, dueDay }; dueDay is null if it
// doesn't say.
export function parseMoney(raw) {
  let text = ` ${raw} `;
  let dueDay = null;
  const due = text.match(/\s(?:due\s+)?(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?=\s)/i)
    || text.match(/\sdue\s+(?:on\s+)?(?:the\s+)?(\d{1,2})(?=\s)/i);
  if (due && due[1] >= 1 && due[1] <= 31) {
    dueDay = Number(due[1]);
    text = text.replace(due[0], ' ');
  }
  const cost = text.match(/\s\$?(\d[\d,]*(?:\.\d+)?)(?=\s)/);
  if (cost) text = text.replace(cost[0], ' ');
  return { title: text.replace(/\s+/g, ' ').trim(), amount: cost ? toNumber(cost[1]) : 0, dueDay };
}

// "Rent 1,450 on the 1st"; a bill is due on the 1st unless it says.
export function parseBill(raw) {
  const found = parseMoney(raw);
  return { ...found, dueDay: found.dueDay || 1 };
}
