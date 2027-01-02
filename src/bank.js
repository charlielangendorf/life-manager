// Balances from the bank job (bank-job/), and how they fill in the Money page.
// An account on that page that follows a bank has `bank: { link, account }`.
export const BANK_FILE = 'bank.json';
export const BANK_ASK = 'bank-ask.json'; // saving this one makes the job run
const KEY = 'lifeman.bank.v1';
const PAGE_WAIT = 4 * 60000;  // the job should have answered by then
const WHOLE_WAIT = 25 * 60000; // and be done by then

// { at, banks, page, said } from the job, and { ask } for what this device
// asked and hasn't heard about yet.
let state = {};
const listeners = new Set();
try { state = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start without */ }

export const onBank = (fn) => listeners.add(fn);
export const bankState = () => state;

function keep(next) {
  state = next;
  try {
    if (Object.keys(state).length) localStorage.setItem(KEY, JSON.stringify(state));
    else localStorage.removeItem(KEY);
  } catch { /* no room: it still shows until the page is closed */ }
  for (const fn of listeners) fn();
}

export const clearBank = () => keep({});
export const setAsk = (ask) => keep({ ...state, ask, page: null });

// Takes in what the job wrote. While a bank is being linked that's only the
// sign-in page, and the balances from before stay. Returns what it said about
// this device's own request, once.
export function setBank(copy) {
  if (!copy || (copy.at && copy.at === state.at)) return null;
  const mine = state.ask && copy.said?.ask === state.ask.at ? { ...copy.said, want: state.ask.want } : null;
  const { ask, ...rest } = state;
  const next = { ...rest, ...copy, ...(ask && !mine && { ask }) };
  // `seen` is when a bank last gave its numbers, which may be before this copy.
  if (copy.banks) next.banks = copy.banks.map((b) => ({ ...b, seen: b.problem ? state.banks?.find((o) => o.id === b.id)?.seen || '' : copy.at }));
  if (JSON.stringify(next) !== JSON.stringify(state)) keep(next);
  return mine;
}

// Where this device's request has got to: '', 'asked', 'page' or 'silent'.
export function progress(now = Date.now()) {
  const { ask, page } = state;
  const age = now - Date.parse(ask?.at);
  if (!ask || age > 24 * 3600000) return '';
  if (age > WHOLE_WAIT) return 'silent';
  if (page?.ask === ask.at) return 'page';
  return age > PAGE_WAIT ? 'silent' : 'asked';
}

// Only ever a page of Plaid's own.
export function pageUrl() {
  try {
    const url = new URL(state.page?.url);
    return url.protocol === 'https:' && /(^|\.)plaid\.com$/.test(url.hostname) ? url.href : '';
  } catch {
    return '';
  }
}

// ---- filling in ----

const keyOf = (link, account) => `${link} ${account}`;
export const everyAccount = (banks = []) => banks.flatMap((b) => (b.accounts || []).map((a) => ({ ...a, link: b.id, from: b.name, key: keyOf(b.id, a.id) })));
export const follows = (a) => (a.bank ? keyOf(a.bank.link, a.bank.account) : '');

// Brings the page's accounts up to date. One whose bank couldn't be read stays as
// it is; one the bank no longer has goes back to being typed by hand. `ask` is
// what hasn't been given a place yet.
export function fillIn(list, banks, leftOut = []) {
  const found = new Map(everyAccount(banks).map((x) => [x.key, x]));
  const next = list.map((a) => {
    if (!a.bank) return a;
    const x = found.get(follows(a));
    if (!x) {
      if (banks.find((b) => b.id === a.bank.link)?.problem) return a;
      const { bank, ...rest } = a;
      return rest;
    }
    return { ...a, amount: x.amount ?? a.amount, ...(a.owed && x.due && { dueDay: Number(x.due.slice(8, 10)) }) };
  });
  const placed = new Set([...next.map(follows), ...leftOut]);
  return { list: next, changed: JSON.stringify(next) !== JSON.stringify(list), ask: [...found.values()].filter((x) => !placed.has(x.key)) };
}

export const nameFor = (x) => x.name || x.from;
const words = (s) => String(s).toLowerCase().match(/[a-z]{4,}|\d{4}/g) || [];
const PLAIN = new Set(['card', 'credit', 'account', 'bank', 'total', 'plus']);

// The account already on the page that this most likely is, if any.
export function likeliest(x, list) {
  const free = list.filter((a) => !a.bank && Boolean(a.owed) === Boolean(x.owed));
  const own = new Set(words(`${x.from} ${x.name} ${x.mask}`).filter((w) => !PLAIN.has(w)));
  const score = (a) => words(a.name).filter((w) => own.has(w)).length + (x.amount && Number(a.amount) === x.amount ? 2 : 0);
  const best = free.map((a) => [score(a), a]).sort((p, q) => q[0] - p[0])[0];
  return best?.[0] ? best[1] : null;
}

// ---- what went wrong, in plain words ----

const SIGN_IN = ['ITEM_LOGIN_REQUIRED', 'INVALID_CREDENTIALS', 'INVALID_MFA', 'INVALID_UPDATED_USERNAME', 'ITEM_LOCKED', 'USER_SETUP_REQUIRED', 'INSUFFICIENT_CREDENTIALS', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'ACCESS_NOT_GRANTED', 'ADDITIONAL_CONSENT_REQUIRED', 'NO_ACCOUNTS'];
const GONE = ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'USER_PERMISSION_REVOKED'];

export const needsSignIn = (bank) => SIGN_IN.includes(bank.problem);
export function troubleWith(bank) {
  if (!bank.problem) return '';
  if (needsSignIn(bank)) return 'needs you to sign in again';
  if (GONE.includes(bank.problem)) return 'isn’t linked any more. Remove it, then link it again';
  if (bank.problem === 'SECRET_CHANGED') return 'can’t be read, because the Plaid secret was changed. Put the old one back, or remove the bank and link it again';
  return 'didn’t answer last time. It will be tried again tomorrow';
}

const REASONS = {
  NO_KEYS: 'The two Plaid secrets aren’t in your data repo yet',
  INVALID_API_KEYS: 'Plaid didn’t accept the two secrets. Check that they’re the Production ones',
  INVALID_LINK_CUSTOMIZATION: 'Plaid wants you to pick a use case first. See step 2 in Settings',
  ITEM_LIMIT: 'Plaid’s free plan has no places left',
};
export const reasonFor = ({ problem, text }) => REASONS[problem] || (text ? `Plaid said: ${text}` : 'That didn’t work. Try again in a moment');
