// Shared helpers. Days are 'YYYY-MM-DD' in local time; a moment is
// 'YYYY-MM-DDTHH:mm'. Nothing here touches the page.

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function debounce(fn, ms) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const pad = (n) => String(n).padStart(2, '0');

// ---- days ----

export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayKey = () => dateKey(new Date());
export const nowKey = () => `${todayKey()}T${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;

export function parseDay(key) {
  const [y, m, d] = String(key).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const timeOf = (s) => (s && s.includes('T') ? s.slice(11, 16) : '');

export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

// Clamps to the end of a shorter month (Jan 31 + 1 month = Feb 28).
export function addMonths(key, n) {
  const [y, m, day] = key.slice(0, 10).split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(day, last))}`;
}

export const daysBetween = (from, to) => Math.round((parseDay(to) - parseDay(from)) / 86400000);
export const startOfWeek = (key) => addDays(key, -parseDay(key).getDay());

export function weekend(today = todayKey()) {
  const dow = parseDay(today).getDay();
  return dow ? addDays(today, 6 - dow) : today;
}

export const nextMonday = (today = todayKey()) => addDays(today, ((8 - parseDay(today).getDay()) % 7) || 7);

// ---- words ----

export const fmt = (key, options) => parseDay(key).toLocaleDateString('en-US', options);
export const fullDay = (key) => fmt(key, { weekday: 'short', month: 'short', day: 'numeric' });

export function shortDay(key, today = todayKey()) {
  // Jan 8 is clear enough in December; the year only matters further away.
  const near = key.slice(0, 4) === today.slice(0, 4) || Math.abs(daysBetween(today, key)) < 180;
  const year = near ? {} : { year: 'numeric' };
  return fmt(key, { month: 'short', day: 'numeric', ...year });
}

export function relDay(key, today = todayKey()) {
  const n = daysBetween(today, key);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n > 1 && n < 7) return fmt(key, { weekday: 'long' });
  return shortDay(key, today);
}

export function clock(time) {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${pad(m)}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

export function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

export function money(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0 });
}

export const dollars = (n) => `${n < 0 ? '−' : ''}$${money(Math.abs(n))}`;

export function toNumber(text) {
  const n = parseFloat(String(text ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

// ---- links ----

// A safe absolute http(s) address, or null. Bare domains get https://; any
// other scheme (javascript:, data:, …) is rejected.
export function safeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

export const hostOf = (url) => (url ? new URL(url).hostname.replace(/^www\./, '') : '');

export function download(filename, text, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
