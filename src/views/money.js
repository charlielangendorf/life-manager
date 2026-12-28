// Money: what's in each account, what's owed on each card, bills and a budget.
// The amounts that change often can be typed right on the page.
//
// Accounts and cards are kept together as one entry for each day they changed
// (extra.accounts; a card has `owed`), which is what the line is drawn from.
import { store } from '../store.js';
import { esc, cap, uid, todayKey, addMonths, fmt, shortDay, relDay, daysBetween, ordinal, money, dollars, toNumber } from '../utils.js';
import { parseMoney, parseBill } from '../parse.js';
import { standing, comparable, perMonth, spending, matchLine } from '../money.js';
import { balanceDays as days, accountsNow as accounts, billDue, cardDue, nextUnpaid, isPaid, setPaid } from '../dues.js';
import { $, ICON, actions, act, toast, noteRow, fold } from '../ui.js';
import { openEditor, openNew } from '../editor.js';

const kind = (k) => store.all('finance').filter((e) => e.extra?.kind === k);
const budgets = () => kind('budget').filter((e) => e.extra.month).sort((a, b) => b.extra.month.localeCompare(a.extra.month));

let budgetMonth = null;
const monthShown = () => budgetMonth || todayKey().slice(0, 7);

// ---- adding: each + opens one line to type in ----

let adding = '';
const HINT = {
  account: 'Like “Savings 3,340”',
  card: 'Like “Visa 820 due the 15th”',
  bill: 'Like “Rent 1,450 on the 1st”',
  spend: 'Like “Groceries 42.50”',
};
const plus = (k, label) => `<button type="button" class="icon plus" data-do="moneyadd" data-k="${k}" aria-expanded="${adding === k}" aria-label="${label}" title="${label}">${ICON.plus}</button>`;
const form = (k) => (adding === k ? `<form class="mini" data-form="${k}"><label class="sr" for="mini">${HINT[k]}</label><input id="mini" placeholder="${HINT[k]}" autocomplete="off" data-first><button class="lnk">Add</button></form>` : '');
const none = (text) => `<p class="note">${text}</p>`;

export function closeMoneyAdd() {
  if (!adding) return false;
  adding = '';
  return true;
}

// ---- accounts and cards ----

// `of` keeps boxes in different months apart, or one could be left holding the
// other's number.
const amount = (does, n, value, label, of = '') => `<input class="sum" id="${does}${of}-${n}" data-change="${does}" data-n="${n}" inputmode="decimal" autocomplete="off" value="${money(value)}" aria-label="${esc(label)}">`;

function trend(list) {
  if (list.length < 2) return '';
  const values = list.map((d) => standing(d.extra.accounts).left);
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const points = values.map((v, i) => `${(4 + (i * 192) / (values.length - 1)).toFixed(1)},${(40 - ((v - low) / range) * 36).toFixed(1)}`);
  const [x, y] = points.at(-1).split(',');
  return `<div class="trend"><svg viewBox="0 0 200 44" role="img" aria-label="How it has changed"><polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${x}" cy="${y}" r="4" fill="currentColor"/></svg>Since ${shortDay(list[0].date.slice(0, 10))}</div>`;
}

function purse() {
  const all = accounts();
  if (!all.length) return '';
  const { have, owe, left } = standing(all);
  const cards = all.some((a) => a.owed);
  const banks = all.some((a) => !a.owed);
  const sum = (label, n) => `<div><dt>${label}</dt><dd>${dollars(n)}</dd></div>`;
  return `<section class="purse" aria-label="Where things stand"><dl>${banks ? sum('In your accounts', have) : ''}${cards ? sum('Owed on cards', owe) : ''}${banks && cards ? sum('Left after cards', left) : ''}</dl>${trend(comparable(days()))}</section>`;
}

function accountRow(a, n) {
  const due = a.owed && a.dueDay && Number(a.amount) > 0 ? nextUnpaid(cardDue(a)) : '';
  const soon = due && daysBetween(todayKey(), due) <= 3;
  return `<li class="row"><div class="what"><button type="button" class="ttl" data-do="balances">${esc(a.name)}</button>${due ? `<span class="when ${soon ? 'late' : ''}">Due ${esc(relDay(due))}</span>` : ''}</div>${amount('balance', n, a.amount, `${a.owed ? 'Owed on' : 'In'} ${a.name}`)}</li>`;
}

function accountList(owed) {
  const list = accounts().map((a, n) => [a, n]).filter(([a]) => Boolean(a.owed) === owed);
  return list.length ? `<ul>${list.map(([a, n]) => accountRow(a, n)).join('')}</ul>` : '';
}

// ---- bills ----

const yearly = (b) => b.extra.cadence === 'yearly';
const dueOf = (b) => (yearly(b) && !b.extra.dueMonth ? '' : nextUnpaid(billDue(b)));

function bills() {
  const all = kind('bill').map((b) => ({ b, due: dueOf(b) })).sort((x, y) => (x.due || '9').localeCompare(y.due || '9'));
  const when = ({ b, due }) => (due ? `Due ${relDay(due)}${yearly(b) ? ', once a year' : ''}` : `Once a year, on the ${ordinal(b.extra.dueDay || 1)}`);
  return `<section><div class="th"><h2>Bills</h2>${plus('bill', 'Add a bill')}</div>
    ${all.length ? `<p class="sub">About ${dollars(Math.round(perMonth(all.map((x) => x.b))))} a month</p>` : ''}${form('bill')}
    ${all.length ? `<ul>${all.map((x) => noteRow(x.b, { under: when(x), side: `<span class="sum">${money(x.b.extra.amount)}</span>` })).join('')}</ul>` : none('Rent, phone and anything else that comes round.')}</section>`;
}

// ---- budget ----

// A month starts with the last budget's categories, and nothing spent.
function budgetFor(month) {
  const saved = budgets().find((b) => b.extra.month === month);
  if (saved) return { saved, lines: saved.extra.lines || [] };
  const earlier = budgets().find((b) => b.extra.month < month);
  return { saved: null, lines: (earlier?.extra.lines || []).map((l) => ({ ...l, actual: 0 })) };
}

function budgetSum(lines) {
  const { plan, spent, left } = spending(lines);
  if (!plan) return `${dollars(spent)} spent`;
  return left < 0 ? `<span class="late">${dollars(-left)} over</span> the ${dollars(plan)} planned` : `${dollars(left)} left of ${dollars(plan)}`;
}

function meter({ planned, actual }) {
  const plan = Number(planned) || 0;
  if (!plan) return '';
  const spent = Number(actual) || 0;
  const over = spent - plan;
  return `<span class="meter ${over > 0 ? 'over' : ''}"><i style="width:${Math.min(100, Math.max(0, (spent / plan) * 100)).toFixed(1)}%"></i></span>${over > 0 ? `<span class="when late">${money(over)} over</span>` : ''}`;
}

function budget() {
  const month = monthShown();
  const { lines } = budgetFor(month);
  return `<section><div class="th"><h2>Budget</h2><span class="turner"><button type="button" class="icon" data-do="budget" data-n="-1" aria-label="Previous month">‹</button><span>${fmt(`${month}-01`, { month: 'short', year: 'numeric' })}</span><button type="button" class="icon" data-do="budget" data-n="1" aria-label="Next month">›</button></span>${plus('spend', 'Add something you spent')}</div>
    ${lines.length ? `<p class="sub" id="budgetsum">${budgetSum(lines)}</p>` : ''}${form('spend')}
    ${lines.length ? `<ul>${lines.map((l, n) => `<li class="row bline"><span class="ttl">${esc(l.category)}</span><span class="of">${amount('spent', n, l.actual, `Spent on ${l.category}`, month)}${Number(l.planned) ? ` of ${money(l.planned)}` : ''}</span><div class="mt">${meter(l)}</div></li>`).join('')}</ul>` : none('Plan what to spend on each thing, then add what you spend as you go.')}
    <button type="button" class="lnk" data-do="editbudget">${lines.length ? 'Edit budget' : 'Set a budget'}</button></section>`;
}

// ---- the page ----

export function finances() {
  const past = days().slice(1);
  const history = `<ul>${past.map((d) => noteRow(d, { title: shortDay(d.date.slice(0, 10)), under: (d.extra.accounts || []).map((a) => a.name).filter(Boolean).join(', '), side: `<span class="sum">${money(standing(d.extra.accounts).left)}</span>` })).join('')}</ul>`;
  return `<div id="purse">${purse()}</div><div class="ledger"><div>
    <section><div class="th"><h2>Accounts</h2>${plus('account', 'Add an account')}</div>${form('account')}${accountList(false) || none('What’s in each account. Type over a number when it changes.')}</section>
    <section><div class="th"><h2>Credit cards</h2>${plus('card', 'Add a credit card')}</div>${form('card')}${accountList(true) || none('What you owe on each card, and when it’s due.')}</section>
    ${fold('balances', 'Earlier', past.length, history)}
    </div><div>${bills()}${budget()}</div></div>`;
}

// ---- saving ----

// Today's entry, made from the last one the first time something changes.
function saveAccounts(change, options) {
  const today = todayKey();
  const last = days()[0];
  const list = change(structuredClone(accounts()));
  if (last?.date.slice(0, 10) === today) store.update(last.id, { extra: { ...last.extra, accounts: list } }, options);
  else store.add({ type: 'finance', title: `Net worth ${today}`, date: today, extra: { kind: 'networth', accounts: list } }, options);
}

function saveBudget(change, options) {
  const month = monthShown();
  const { saved, lines } = budgetFor(month);
  const next = change(structuredClone(lines));
  if (saved) store.update(saved.id, { extra: { ...saved.extra, lines: next } }, options);
  else store.add({ type: 'finance', title: `Budget ${month}`, extra: { kind: 'budget', month, lines: next } }, options);
}

// A number typed over on the page. Only the sums around it are redrawn, so the
// next box or button is still there to be clicked.
function typed(el, old, save) {
  const n = toNumber(el.value);
  if (n !== Number(old || 0)) act('', () => save(n, { quiet: true }));
  el.value = money(n);
  el.defaultValue = el.value;
}

const upper = (s) => cap(s.trim());
const NAMELESS = 'Give it a name too';

// What each add line makes. Returns what to say if it can't tell.
const MAKE = {
  account(text) {
    const { title, amount: n } = parseMoney(text);
    if (!title) return NAMELESS;
    act('Added', () => saveAccounts((list) => [...list, { id: uid(), name: upper(title), amount: n }]));
    return '';
  },
  card(text) {
    const { title, amount: n, dueDay } = parseMoney(text);
    if (!title) return NAMELESS;
    act('Added', () => saveAccounts((list) => [...list, { id: uid(), name: upper(title), amount: n, owed: true, dueDay }]));
    return '';
  },
  bill(text) {
    const { title, amount: n, dueDay } = parseBill(text);
    if (!title) return NAMELESS;
    act('Added', () => store.add({ type: 'finance', title: upper(title), extra: { kind: 'bill', amount: n, cadence: 'monthly', dueDay } }));
    return '';
  },
  spend(text) {
    const { title, amount: n } = parseMoney(text);
    if (!title || !n) return 'Say what it was for and how much';
    let said = '';
    act(() => said, () => saveBudget((lines) => {
      const at = matchLine(lines, title);
      const line = lines[at] || { id: uid(), category: upper(title), planned: 0, actual: 0 };
      line.actual = Math.round((Number(line.actual || 0) + n) * 100) / 100;
      said = at < 0 ? `Added ${line.category} as a new category` : `${line.category}: ${money(line.actual)} spent`;
      return at < 0 ? [...lines, line] : lines;
    }));
    return '';
  },
};

// Takes the add line's form; false if it belongs to another page.
export function addMoney(form) {
  const make = MAKE[form.dataset.form];
  if (!make) return false;
  const input = $('input', form);
  const text = input.value.trim();
  if (!text) return true;
  input.value = ''; // first, or the redraw would put it back
  const problem = make(text);
  if (problem) {
    input.value = text;
    toast(problem);
  }
  return true;
}

Object.assign(actions, {
  moneyadd({ dataset }) {
    adding = adding === dataset.k ? '' : dataset.k;
    const box = $('#mini');
    if (box) box.value = '';
    actions.redraw();
    $('#mini')?.focus();
  },
  balance(el) {
    const n = Number(el.dataset.n);
    typed(el, accounts()[n]?.amount, (value, options) => saveAccounts((list) => list.map((a, i) => (i === n ? { ...a, amount: value } : a)), options));
    $('#purse').innerHTML = purse();
  },
  spent(el) {
    const n = Number(el.dataset.n);
    typed(el, budgetFor(monthShown()).lines[n]?.actual, (value, options) => saveBudget((lines) => lines.map((l, i) => (i === n ? { ...l, actual: value } : l)), options));
    const { lines } = budgetFor(monthShown());
    $('#budgetsum').innerHTML = budgetSum(lines);
    $('.mt', el.closest('li')).innerHTML = meter(lines[n]);
  },
  // Names, due days and taking one away. A new day's entry is only kept if
  // something is changed in it.
  balances() {
    const today = todayKey();
    const last = days()[0];
    if (last?.date.slice(0, 10) === today) openEditor(last);
    else openNew({ type: 'finance', title: `Net worth ${today}`, date: today, extra: { kind: 'networth', accounts: structuredClone(accounts()) } });
  },
  // Crossing off a bill or a card on Today or the calendar.
  paid({ dataset: { k } }) {
    const was = isPaid(k);
    act(was ? 'Back on the list' : 'Marked as paid', () => setPaid(k, !was));
  },
  budget({ dataset }) {
    budgetMonth = addMonths(`${monthShown()}-01`, Number(dataset.n)).slice(0, 7);
    actions.redraw();
  },
  editbudget() {
    const month = monthShown();
    const { saved, lines } = budgetFor(month);
    if (saved) openEditor(saved);
    else openNew({ type: 'finance', title: `Budget ${month}`, extra: { kind: 'budget', month, lines: lines.length ? lines : [{ id: uid(), category: '', planned: 0, actual: 0 }] } });
  },
});
