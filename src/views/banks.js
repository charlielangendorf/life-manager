// The passphrase on Money and the banks that fill it in: the part of Settings
// for both, the box that unlocks a device, and where each account goes.
import { store, loadSettings } from '../store.js';
import { sync, LOCK_FILE } from '../github.js';
import { allSaved } from '../login.js';
import { SHORTEST, hasLock, isLocked, makeLock, useLock, keepKey, dropKey } from '../lock.js';
import {
  bankState, setBank, setAsk, clearBank, progress, pageUrl, fillIn, everyAccount, follows, likeliest, nameFor, needsSignIn, troubleWith, reasonFor,
} from '../bank.js';
import { accountsNow, saveAccounts } from '../dues.js';
import { cap, dateKey, dollars, esc, clock, pad, plural, relDay, uid } from '../utils.js';
import { $, $$, actions, act, toast, field, openDialog, closeDialog, closeButton } from '../ui.js';

const LEFT = 'left-out-accounts'; // the entry with the accounts that aren't wanted; it only has Plaid's numbers for them
const leftOut = () => store.get(LEFT)?.extra?.list || [];
const banks = () => bankState().banks || [];
const waiting = () => fillIn(accountsNow(), banks(), leftOut()).ask;
const out = (href, label) => `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;

// ---- the passphrase ----

// Runs a form's work with its button off, and says what went wrong.
async function busy(form, work) {
  const button = $('.stampbtn', form);
  button.disabled = true;
  try {
    await work();
  } catch (err) {
    toast(err.message);
  }
  button.disabled = false;
}

const TRY_AGAIN = 'GitHub didn’t answer, so nothing was changed. Try again in a moment';

// Makes a new pair of keys, also when there was one: whoever knew the old
// passphrase can't open what's saved from now on.
export const lockMoney = (form) => busy(form, async () => {
  const [phrase, again] = $$('input', form).map((el) => el.value);
  if (phrase.trim().length < SHORTEST) throw new Error(`Make it at least ${SHORTEST} characters. Four or five words work well`);
  if (phrase !== again) throw new Error('Those two aren’t the same');
  if (!await allSaved() || await sync.readLock() === false) throw new Error(TRY_AGAIN);
  if (isLocked()) throw new Error('Money already has a passphrase. Unlock it on the Money page first');
  const had = hasLock();
  const { lock, key } = await makeLock(phrase);
  if (!await sync.putSmall(LOCK_FILE, lock, 'Lock money')) throw new Error(TRY_AGAIN);
  await keepKey(lock, key);
  form.reset();
  sync.markDirty('finance.json', 'Lock money');
  await sync.flush();
  toast(sync.dirty ? 'Locked. It will reach GitHub as soon as there’s a connection' : had ? 'Changed. Your other devices will ask for the new one' : 'Money is locked');
  if (had && banks().length) askFor('refresh'); // what the job saved can't be opened any more
  actions.redraw();
});

export const unlockMoney = (form) => busy(form, async () => {
  const { lock } = loadSettings();
  const key = await useLock(lock, $('input', form).value);
  await keepKey(lock, key);
  form.reset();
  sync.bankAt = 0;
  await sync.pull();
  toast(sync.status === 'error' || sync.status === 'offline' ? 'Unlocked. Money will show up once GitHub answers' : 'Unlocked on this device');
  actions.redraw();
});

// Shown on the Money page until this device has been given the passphrase.
export function unlockBox() {
  if (!isLocked()) return '';
  return `<section class="unlock"><h2>Money is locked on this device</h2>
    <p class="sub">Type your passphrase to open it. This device will remember.</p>
    <form data-form="unlock" class="setup">${field('m-open', 'Passphrase', '', '', 'password', 'current-password')}<p class="btns"><button class="stampbtn">Unlock</button></p></form></section>`;
}

// Takes the key, and everything about money, off this device.
async function lockDevice() {
  const saved = await allSaved();
  if (!saved && !window.confirm('Some changes haven’t reached GitHub yet and would be lost. Lock this device anyway?')) return;
  await dropKey();
  clearBank();
  store.forget('finance');
  actions.redraw();
  toast('Money is locked on this device');
}

// ---- asking the bank job ----

let timer = null;

// Nothing says when the job is done, so look every few seconds while waiting.
export function watchBank() {
  clearTimeout(timer);
  const { ask } = bankState();
  if (!ask || Date.now() - Date.parse(ask.at) > 25 * 60000) return;
  timer = setTimeout(async () => {
    const before = progress();
    if (document.visibilityState === 'visible') await sync.pullBank(0).catch(() => {});
    if (progress() !== before) actions.redraw();
    watchBank();
  }, 7000);
}

async function askFor(want, link) {
  const at = await sync.askBank(want, link);
  if (!at) {
    toast('GitHub didn’t answer. Try again in a moment');
    return false;
  }
  setAsk({ at, want, link });
  watchBank();
  return true;
}

const SAID = {
  added: () => 'Linked. Choose where its accounts go',
  fixed: () => 'Signed in again',
  refreshed() {
    const [bank] = banks().filter((b) => b.problem);
    return bank ? `${bank.name} ${troubleWith(bank)}` : 'Your balances are up to date';
  },
  removed: () => 'Removed',
  nothing: () => 'Nothing was linked',
  failed: reasonFor,
};

// Runs whenever a fresh copy arrives, after the planner itself is up to date.
export function takeBalances(copy) {
  const answer = setBank(copy);
  if (copy.banks) {
    const { list, changed } = fillIn(accountsNow(), copy.banks, leftOut());
    if (changed) saveAccounts(() => list);
  }
  if (answer) toast(SAID[answer.code]?.(answer) || 'Done');
}

// ---- on the Money page ----

function when(stamp) {
  const at = new Date(stamp);
  return `${relDay(dateKey(at))} at ${clock(`${pad(at.getHours())}:${pad(at.getMinutes())}`)}`;
}

export function bankNotes() {
  if (!bankState().at || !banks().length || isLocked()) return '';
  const left = waiting().length;
  const trouble = banks().filter((b) => b.problem);
  const { ask, at } = bankState();
  const signing = progress() && (ask.want === 'fix' || ask.want === 'link');
  const asking = progress() === 'asked' && !signing;
  const good = trouble.length < banks().length ? `Balances from ${when(at)}. ` : '';
  return `<div class="banknotes">${left ? `<p><b>${plural(left, 'account')} from your bank</b> ${left === 1 ? 'isn’t' : 'aren’t'} here yet. <button type="button" class="lnk" data-do="bankpicks">Choose where ${left === 1 ? 'it goes' : 'they go'}</button></p>` : ''}
    ${trouble.map((b) => `<p><b>${esc(b.name)}</b> ${troubleWith(b)}.${b.seen ? ` Its numbers are from ${when(b.seen)}.` : ''} ${needsSignIn(b) && !signing ? `<button type="button" class="lnk" data-do="bankfix" data-k="${esc(b.id)}">Sign in again</button>` : ''}</p>`).join('')}
    ${signing ? linking() : `<p class="sub">${asking ? 'Getting new balances. This takes about a minute.' : `${good}<button type="button" class="lnk" data-do="bankrefresh">Update now</button>`}</p>`}</div>`;
}

// ---- in Settings ----

const twice = (id) => `${field(`${id}1`, 'Passphrase', '', '', 'password', 'new-password')}${field(`${id}2`, 'Again', '', '', 'password', 'new-password')}`;

function linking() {
  const { ask, page } = bankState();
  const at = progress();
  if (!at) return '<p class="btns"><button type="button" class="chip" data-do="banklink">Link a bank</button></p>';
  if (at === 'silent') {
    return `<p class="sub">Nothing came back. ${out(sync.page('/actions/workflows/bank.yml'), 'The bank job’s page')} on GitHub may say why.</p><p class="btns"><button type="button" class="chip" data-do="banklink">Link a bank</button></p>`;
  }
  if (at === 'page' && Date.parse(page.until) > Date.now() && pageUrl()) {
    return `<p class="sub">Your sign-in page is ready. Come back here when you’re done; the accounts take about a minute to arrive.</p><p class="btns"><a class="stampbtn" href="${esc(pageUrl())}" target="_blank" rel="noopener noreferrer">Open Plaid’s page</a></p>`;
  }
  return `<p class="sub" role="status">${ask.want === 'link' || ask.want === 'fix' ? at === 'page' ? 'That page has closed. Waiting for the last of it.' : 'Getting a sign-in page from Plaid. This takes about a minute.' : 'Working on it. This takes about a minute.'}</p>`;
}

function bankSettings() {
  const { said } = bankState();
  const list = banks();
  const left = waiting().length;
  const secrets = sync.page('/settings/secrets/actions/new');
  const row = (b) => `<li class="bankrow"><div><b>${esc(b.name)}</b> <span class="sub">${b.problem ? `${troubleWith(b)}.` : plural(b.accounts.length, 'account')}</span></div>
      ${needsSignIn(b) ? `<button type="button" class="lnk" data-do="bankfix" data-k="${esc(b.id)}">Sign in again</button>` : ''}<button type="button" class="lnk late" data-do="bankremove" data-k="${esc(b.id)}" aria-label="Remove ${esc(b.name)}">Remove</button></li>`;
  return `<h3>Your banks</h3>
    <p class="sub">${list.length ? 'Balances are fetched once a day.' : 'Accounts and cards can keep themselves up to date, through a free service called Plaid.'}</p>
    ${list.length ? `<ul class="banklist">${list.map(row).join('')}</ul>` : ''}
    ${said?.code === 'failed' && !progress() ? `<p class="sub late">${esc(reasonFor(said))}.</p>` : ''}
    ${list.length ? linking() : ''}
    ${list.length ? `<p class="btns"><button type="button" class="lnk" data-do="bankpicks">${left ? `Choose where ${plural(left, 'account')} ${left === 1 ? 'goes' : 'go'}` : 'Choose what shows in Money'}</button><button type="button" class="lnk" data-do="bankrefresh">Get new balances now</button></p>` : ''}
    <details><summary>${list.length ? 'How it was set up' : 'Set it up first'}</summary><ol class="steps">
      <li>Make an account at ${out('https://dashboard.plaid.com/signup', 'Plaid')}, then ask for its ${out('https://dashboard.plaid.com/trial-plan', 'free Trial plan')} and wait for their answer.</li>
      <li>In Plaid, open ${out('https://dashboard.plaid.com/link/data-transparency-v5', 'the use cases')}, pick one, such as tracking your finances, and publish it.</li>
      <li>In Plaid, open ${out('https://dashboard.plaid.com/developers/keys', 'Keys')}. Save two ${out(secrets, 'new secrets')} in your data repo: <b>PLAID_CLIENT_ID</b> with the client ID, and <b>PLAID_SECRET</b> with the Production secret.</li>
      <li>Come back here and press <b>Link a bank</b>.</li></ol>
      <p class="note">You sign in to your bank on Plaid’s page, never here. Plaid can see your bank login, your contact details there and your balances. This never asks it for purchases, and can’t move money. The free plan is good for 10 links in all, and removing a bank doesn’t give its place back, so use Sign in again when a bank is already listed.</p></details>
    ${list.length ? '' : linking()}`;
}

export function moneySettings() {
  if (!sync.configured()) return '';
  if (isLocked()) return '<h2>Money</h2><p class="sub">Locked on this device. <a class="lnk" href="#/notebook/money">Unlock it on the Money page</a></p>';
  const warning = '<p class="note">Nobody can look this passphrase up or reset it, so keep it in your password manager. If you forget it, you can set a new one from a device that’s still unlocked. Otherwise what’s in Money is lost.</p>';
  if (!hasLock()) {
    return `<h2>Money</h2><p class="sub">Lock Money with a passphrase, and its file on GitHub can’t be read without it. Once it’s locked you can link your banks too.</p>
      <details><summary>Lock Money</summary><form data-form="lockmoney" class="setup">${twice('m-new')}
      ${warning}<p class="note">Reload Life Manager on your other devices first. Each one asks for the passphrase once.</p>
      <p class="btns"><button class="stampbtn">Lock Money</button></p></form></details>`;
  }
  return `<h2>Money</h2><p class="sub">Locked with your passphrase on GitHub, and open on this device.</p>
    <p class="btns"><button type="button" class="lnk" data-do="lockdevice">Lock this device</button></p>
    <details><summary>Change the passphrase</summary><form data-form="lockmoney" class="setup">${twice('m-new')}${warning}
      <p class="btns"><button class="stampbtn">Change it</button></p></form></details>
    ${bankSettings()}`;
}

// ---- where each account goes ----

const NEW = '+';
const NONE = '-';
const nameOf = (a) => a.id || a.name; // the oldest ones have no id

function place(list, x, to, name) {
  const at = list.findIndex((a) => follows(a) === x.key);
  if (to === NEW && at >= 0) return list;
  if (to === NONE) return at >= 0 ? list.filter((a, n) => n !== at) : list;
  const freed = list.map((a, n) => {
    if (n !== at || nameOf(a) === to) return a;
    const { bank, ...rest } = a;
    return rest;
  });
  const bank = { link: x.link, account: x.id };
  if (to === NEW) return [...freed, { id: uid(), name: cap(name), amount: x.amount ?? 0, ...(x.owed && { owed: true, dueDay: null }), bank }];
  return freed.map((a) => (nameOf(a) === to ? { ...a, bank } : a));
}

export function saveBankPicks(form) {
  const all = new Map(everyAccount(banks()).map((x) => [x.key, x]));
  const picks = $$('[data-account]', form).map((el) => ({
    x: all.get(el.dataset.account), to: $('select', el).value, name: $('input', el).value.replace(/\s+/g, ' ').trim(),
  })).filter(({ x }) => x); // the bank may have been removed meanwhile
  closeDialog();
  act('Saved', () => {
    const placed = picks.reduce((list, { x, to, name }) => place(list, x, to, name || nameFor(x)), structuredClone(accountsNow()));
    const { list } = fillIn(placed, banks());
    if (JSON.stringify(list) !== JSON.stringify(accountsNow())) saveAccounts(() => list);
    const skip = picks.filter(({ to }) => to === NONE).map(({ x }) => x.key);
    const others = leftOut().filter((key) => !picks.some(({ x }) => x.key === key));
    const next = [...others, ...skip];
    if (store.get(LEFT)) store.update(LEFT, { extra: { list: next } });
    else if (next.length) store.add({ id: LEFT, type: 'order', title: 'Accounts left out', extra: { list: next } });
  });
}

function picksDialog() {
  const list = accountsNow();
  const options = (all, picked) => all.map(([v, label]) => `<option value="${esc(v)}" ${v === picked ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const taken = new Set(); // two accounts are never guessed to be the same one
  const line = (x, n) => {
    const now = list.find((a) => follows(a) === x.key);
    const guess = now || leftOut().includes(x.key) ? null : likeliest(x, list.filter((a) => !taken.has(nameOf(a))));
    if (guess) taken.add(nameOf(guess));
    const fits = list.filter((a) => Boolean(a.owed) === x.owed && (!a.bank || a === now));
    // Money's two lists are accounts and cards, so a loan is left out unless it's asked for.
    const picked = now ? nameOf(now) : leftOut().includes(x.key) || (x.kind === 'loan' && !guess) ? NONE : guess ? nameOf(guess) : NEW;
    return `<div class="course" data-account="${esc(x.key)}"><label for="bank${n}"><b>${esc(nameFor(x))}</b> ${esc([x.from, x.mask && `ending ${x.mask}`, x.amount === null ? '' : `${dollars(x.amount)}${x.owed ? ' owed' : ''}`].filter(Boolean).join(', '))}</label>
      <select id="bank${n}" data-change="bankpick">${options([...(now ? [] : [[NEW, x.owed ? 'Add as a new card' : 'Add as a new account']]), ...fits.map((a) => [nameOf(a), now === a ? `Shows as ${a.name}` : `It’s the one called ${a.name}`]), [NONE, 'Leave it out']], picked)}</select>
      <input type="text" value="${esc(nameFor(x))}" aria-label="What to call it" autocomplete="off" ${picked === NEW ? '' : 'hidden'}></div>`;
  };
  return `<div class="dh"><h1>Your bank’s accounts</h1>${closeButton}</div>
    <p class="sub">Pick where each one goes. After this the numbers keep themselves up to date.</p>
    <form data-form="bankpicks">${everyAccount(banks()).map(line).join('')}<p class="end"><button class="stampbtn">Done</button></p></form>`;
}

Object.assign(actions, {
  lockdevice: lockDevice,
  banklink: () => askFor('link'),
  async bankfix({ dataset }) {
    if (progress() && progress() !== 'silent') toast('Wait for the last request to finish first');
    else await askFor('fix', dataset.k);
  },
  async bankrefresh() {
    if (progress() && progress() !== 'silent') toast('Already on it');
    else await askFor('refresh');
  },
  async bankremove({ dataset }) {
    const bank = banks().find((b) => b.id === dataset.k);
    if (window.confirm(`Stop following ${bank.name}? Its accounts stay in Money for you to type in. Linking it again later uses up another of Plaid’s 10 places.`)) await askFor('unlink', bank.id);
  },
  bankpicks: () => openDialog(picksDialog()),
  bankpick(select) {
    const box = $('input', select.closest('.course'));
    box.hidden = select.value !== NEW;
    if (!box.hidden) box.select();
  },
});
