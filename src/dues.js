// Bills and credit cards on the days they're due, for Today and the calendar.
// They're worked out from the Money page each time. Only what has been paid is
// kept, in one entry of its own: extra.list = { '<id> 2027-01-15': <paid on> }
import { store } from './store.js';
import { addDays, dateKey, todayKey } from './utils.js';
import { nextDue } from './money.js';

const ID = 'paid-dues';
const SOON = 3; // days ahead that Today starts to mention them

const kind = (k) => store.all('finance').filter((e) => e.extra?.kind === k);
export const balanceDays = () => kind('networth').filter((e) => e.date).sort((a, b) => b.date.localeCompare(a.date));
export const accountsNow = () => balanceDays()[0]?.extra.accounts || [];

// Today's entry, made from the last one the first time something changes. Its id
// comes from the day, so two devices filling it in make one entry, not two.
export function saveAccounts(change, options) {
  const today = todayKey();
  const last = balanceDays()[0];
  const list = change(structuredClone(accountsNow()));
  if (last?.date.slice(0, 10) === today) store.update(last.id, { extra: { ...last.extra, accounts: list } }, options);
  else store.add({ ...(!store.get(`networth-${today}`) && { id: `networth-${today}` }), type: 'finance', title: `Net worth ${today}`, date: today, extra: { kind: 'networth', accounts: list } }, options);
}

const paid = () => store.get(ID)?.extra?.list || {};
const keyOf = (id, day) => `${id} ${day}`;
export const isPaid = (key) => Boolean(paid()[key]);

export function setPaid(key, on) {
  const { [key]: was, ...rest } = paid();
  const recent = addDays(todayKey(), -90);
  const list = Object.fromEntries(Object.entries(rest).filter(([k]) => k.slice(-10) >= recent));
  if (on) list[key] = todayKey();
  if (store.get(ID)) store.update(ID, { extra: { list } });
  else store.add({ id: ID, type: 'order', title: 'Paid bills', extra: { list } });
}

export const billDue = (b) => ({
  id: b.id, name: b.title, amount: b.extra.amount, day: b.extra.dueDay || 1, month: b.extra.cadence === 'yearly' ? b.extra.dueMonth : 0, since: dateKey(new Date(b.createdAt)),
});
export const cardDue = (a) => ({ id: a.id, name: a.name, amount: a.amount, day: a.dueDay, month: 0, card: true });

function payable() {
  return [
    ...kind('bill').filter((b) => b.extra.cadence !== 'yearly' || b.extra.dueMonth).map(billDue),
    ...accountsNow().filter((a) => a.owed && a.dueDay && Number(a.amount) > 0).map(cardDue),
  ];
}

// The next date it's due that hasn't been paid yet.
export function nextUnpaid({ id, day, month }, today = todayKey()) {
  let due = nextDue(day, today, month);
  while (isPaid(keyOf(id, due))) due = nextDue(day, addDays(due, 1), month);
  return due;
}

// What's due on a day, in the same shape as everything else on it. With `soon`
// that's also what is due in the days right after.
export function duesOn(day, soon = false) {
  const dates = Array.from({ length: soon ? SOON + 1 : 1 }, (_, n) => addDays(day, n));
  return payable().flatMap((x) => dates.flatMap((date) => {
    if (nextDue(x.day, date, x.month) !== date || date < x.since) return [];
    const key = keyOf(x.id, date);
    const on = paid()[key];
    // What's owed on a card now is for its next date, not for the ones after.
    if (x.card && !on && date !== nextUnpaid(x)) return [];
    if (on && date !== day && on !== day) return []; // done with on an earlier day
    return [{ e: { id: x.id, type: 'due', title: x.name, status: on ? 'done' : 'todo', due: { ...x, date, key } }, day, start: day, ghost: false }];
  }));
}
