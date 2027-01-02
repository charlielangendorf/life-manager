// Reads your balances from Plaid, once a day and when the planner asks. It never
// asks for purchases, and nothing here can move money.
//
// Files, all in the data repo:
//   money-lock.json  made by the planner. The open half of the key in it is used
//                    here to scramble; only your passphrase can unscramble.
//   bank-ask.json    what the planner wants: link, fix, unlink or refresh
//   bank-links.json  Plaid's pass for each bank, scrambled with your Plaid secret
//   bank.json        what this job found, scrambled for the planner
//
// The log only ever has counts and Plaid's error codes in it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { subtle } = globalThis.crypto;
const { PLAID_CLIENT_ID = '', PLAID_SECRET = '' } = process.env;
const HOST = `https://${process.env.PLAID_ENV || 'production'}.plaid.com`;
const DIR = process.env.BANK_DIR || '.';
const COUNTRY = process.env.PLAID_COUNTRY || 'US';
// Plaid wants one product besides balances. This one covers bank accounts and
// cards alike without handing over purchases, and its answer is never asked for.
const PRODUCT = process.env.PLAID_PRODUCT || 'identity';

const [LOCK, ASK, LINKS, OUT] = ['money-lock.json', 'bank-ask.json', 'bank-links.json', 'bank.json'].map((f) => join(DIR, f));
const PAGE_LASTS = 15 * 60; // seconds to start signing in
const GIVE_UP = 20 * 60000; // and until it has to be done
const ASK_LASTS = 30 * 60000;

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const pack = (bytes) => Buffer.from(bytes).toString('base64');
const unpack = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const toBytes = (s) => new TextEncoder().encode(s);
// A file that's there but unreadable stops everything, or it would be replaced.
const read = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);
const write = (path, doc) => writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);

// ---- scrambling ----

const hkdf = async (bits, salt, info) => subtle.deriveKey(
  { name: 'HKDF', hash: 'SHA-256', salt, info: toBytes(info) }, await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
);

// The same as seal() in the planner's src/lock.js, which has the other half.
async function seal(to, label, value) {
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = await subtle.generateKey(EC, false, ['deriveBits']);
  const once = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const bits = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', unpack(to.pub), EC, false, []) }, pair.privateKey, 256);
  const iv = random(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await hkdf(bits, once, `life-manager ${label}`), toBytes(JSON.stringify(value)));
  return { to: to.id, once: pack(once), iv: pack(iv), data: pack(data) };
}

const linksKey = (salt) => hkdf(toBytes(PLAID_SECRET), unpack(salt), 'life-manager bank links');

async function hide(salt, value) {
  const iv = random(12);
  return { iv: pack(iv), data: pack(await subtle.encrypt({ name: 'AES-GCM', iv }, await linksKey(salt), toBytes(JSON.stringify(value)))) };
}

async function show(salt, box) {
  try {
    return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: unpack(box.iv) }, await linksKey(salt), unpack(box.data))));
  } catch {
    return null; // the Plaid secret isn't the one this was made with
  }
}

// ---- Plaid ----

async function plaid(path, body) {
  const res = await fetch(HOST + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'PLAID-CLIENT-ID': PLAID_CLIENT_ID, 'PLAID-SECRET': PLAID_SECRET },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  const out = await res.json().catch(() => ({}));
  if (res.ok) return out;
  throw Object.assign(new Error(out.error_code || `HTTP_${res.status}`), { code: out.error_code || `HTTP_${res.status}`, text: out.error_message || '' });
}

const codeOf = (err) => (/^[A-Z]/.test(err.code) ? err.code : 'NO_ANSWER'); // timeouts have a number there

async function balancesOf(token) {
  try {
    return (await plaid('/accounts/balance/get', { access_token: token })).accounts;
  } catch (err) {
    if (err.code === 'INVALID_FIELD') {
      // Some card companies can't look right now, and want to be told how old is fine.
      const since = new Date(Date.now() - 7 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
      return (await plaid('/accounts/balance/get', { access_token: token, options: { min_last_updated_datetime: since } })).accounts;
    }
    if (/^(PRODUCTS?_|INSTITUTION_|INTERNAL_|PLANNED_|HTTP_5)/.test(codeOf(err))) return (await plaid('/accounts/get', { access_token: token })).accounts;
    throw err;
  }
}

// Due dates are an extra: not every bank gives them.
async function dueDates(token) {
  const { liabilities } = await plaid('/liabilities/get', { access_token: token }).catch(() => ({}));
  return new Map((liabilities?.credit || []).filter((c) => c.next_payment_due_date).map((c) => [c.account_id, c.next_payment_due_date]));
}

const cents = (n) => Math.round(Number(n) * 100) / 100;

async function readBank({ id, token, name }) {
  if (!token) return { id, name, problem: 'SECRET_CHANGED' };
  try {
    const all = await balancesOf(token);
    const owes = (a) => a.type === 'credit' || a.type === 'loan';
    const due = all.some((a) => a.type === 'credit') ? await dueDates(token) : new Map();
    return {
      id,
      name,
      accounts: all.map((a) => {
        const amount = a.balances.current ?? (owes(a) ? null : a.balances.available);
        return {
          id: a.account_id,
          name: a.name || a.official_name || '',
          mask: a.mask || '',
          kind: a.type,
          owed: owes(a),
          amount: amount === null || amount === undefined ? null : cents(amount),
          ...(due.has(a.account_id) && { due: due.get(a.account_id) }),
        };
      }),
    };
  } catch (err) {
    return { id, name, problem: codeOf(err) };
  }
}

// ---- the repo ----

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// The planner may have saved something meanwhile: go on top of it.
async function save(message) {
  git('add', '--', ...[LINKS, OUT].filter(existsSync));
  if (!git('diff', '--cached', '--name-only').trim()) return;
  git('commit', '-qm', message);
  for (let attempt = 1; ; attempt += 1) {
    try {
      git('pull', '-q', '--rebase');
      git('push', '-q');
      return;
    } catch {
      if (attempt === 5) throw new Error('GitHub wouldn’t take the new file');
      await wait(4000);
    }
  }
}

// ---- linking ----

const newest = (sessions) => [...sessions].sort((a, b) => String(a.started_at || '').localeCompare(String(b.started_at || ''))).at(-1);

// Plaid's own page does the signing in, so no password ever comes near this.
// Returns what was linked; nothing if the page was closed or left alone.
async function waitFor(page) {
  const until = Date.now() + GIVE_UP;
  while (Date.now() < until) {
    await wait(5000);
    let all;
    try {
      all = (await plaid('/link/token/get', { link_token: page })).link_sessions || [];
    } catch (err) {
      if (/^(NO_ANSWER|INTERNAL_|RATE_|HTTP_5)/.test(codeOf(err))) continue;
      throw err;
    }
    const added = all.flatMap((s) => s.results?.item_add_results || []);
    if (added.length) return { done: true, added };
    if (newest(all)?.finished_at) return { done: true, added: [] };
    if (!all.length && Date.now() > until - GIVE_UP + PAGE_LASTS * 1000) break;
  }
  return { done: false, added: [] };
}

async function link(ask, state) {
  const old = ask.want === 'fix' ? state.links.find((l) => l.id === ask.link) : null;
  if (ask.want === 'fix' && !old?.token) return { code: 'failed', text: 'That bank isn’t linked any more' };
  const page = await plaid('/link/token/create', {
    client_name: 'Life Manager',
    language: 'en',
    country_codes: COUNTRY.split(','),
    user: { client_user_id: 'planner' },
    hosted_link: { url_lifetime_seconds: PAGE_LASTS },
    ...(old ? { access_token: old.token } : { products: [PRODUCT], additional_consented_products: ['liabilities'] }),
  });
  const until = new Date(Date.now() + PAGE_LASTS * 1000).toISOString();
  write(OUT, { v: 1, box: await seal(read(LOCK), 'bank', { page: { ask: ask.at, url: page.hosted_link_url, until } }) });
  await save('Open a bank’s sign-in page');
  const { done, added } = await waitFor(page.link_token);
  if (old) return { code: done ? 'fixed' : 'nothing' };
  for (const { public_token: pub, institution } of added) {
    const { access_token: token } = await plaid('/item/public_token/exchange', { public_token: pub });
    state.links.push({ id: pack(random(6)).replace(/\W/g, 'x'), token, name: institution?.name || 'Your bank' });
    // Saved at once: a pass that's lost uses up one of Plaid's ten for good.
    await keepLinks(state);
    await save('Link a bank');
  }
  return { code: added.length ? 'added' : 'nothing' };
}

async function unlink(ask, state) {
  const old = state.links.find((l) => l.id === ask.link);
  if (old?.token) {
    await plaid('/item/remove', { access_token: old.token }).catch((err) => {
      if (!/^(ITEM_NOT_FOUND|INVALID_ACCESS_TOKEN)$/.test(codeOf(err))) throw err;
    });
  }
  state.links = state.links.filter((l) => l !== old);
  await keepLinks(state);
  return { code: 'removed' };
}

// A pass that couldn't be read goes back as it was.
async function keepLinks(state) {
  write(LINKS, {
    v: 1, salt: state.salt, done: state.done, links: await Promise.all(state.links.map(async ({ id, token, name, box }) => ({ id, box: token ? await hide(state.salt, { token, name }) : box }))),
  });
}

async function openLinks() {
  const kept = read(LINKS) || { salt: pack(random(16)), done: '', links: [] };
  return {
    ...kept, links: await Promise.all(kept.links.map(async ({ id, box }) => ({ id, box, name: 'A bank', ...(await show(kept.salt, box)) }))),
  };
}

// ---- a run ----

const DO = { link, fix: link, unlink, refresh: async () => ({ code: 'refreshed' }) };

async function run() {
  if (!read(LOCK)) {
    console.log('Money has no passphrase yet, so there’s nothing to do.');
    return;
  }
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  const state = await openLinks();
  const last = read(ASK);
  const ask = last && last.at !== state.done && DO[last.want] && Date.now() - Date.parse(last.at) < ASK_LASTS ? last : null;
  if (!ask && !state.links.length) {
    console.log('No bank is linked yet.');
    return;
  }

  let said = null;
  if (ask) {
    try {
      if (!PLAID_CLIENT_ID || !PLAID_SECRET) throw Object.assign(new Error(), { code: 'NO_KEYS' });
      said = await DO[ask.want](ask, state);
    } catch (err) {
      said = { code: 'failed', problem: codeOf(err), text: err.text || '' };
    }
    said.ask = ask.at;
    state.done = ask.at;
    await keepLinks(state);
    console.log(`Asked to ${ask.want}: ${said.code}${said.problem ? ` (${said.problem})` : ''}`);
  }

  const banks = await Promise.all(state.links.map(readBank));
  git('pull', '-q', '--rebase', '--autostash'); // the passphrase may have been changed while this was waiting
  write(OUT, { v: 1, box: await seal(read(LOCK), 'bank', { at: new Date().toISOString(), banks, page: null, said }) });
  await save('Update balances');
  const problems = banks.filter((b) => b.problem).map((b) => b.problem);
  console.log(`Banks: ${banks.length}. Accounts: ${banks.reduce((n, b) => n + (b.accounts?.length || 0), 0)}.${problems.length ? ` Problems: ${problems.join(', ')}` : ''}`);
}

// Never print an error whole: it could have an address or a file's contents in it.
run().catch((err) => {
  console.error(`The balances weren’t updated (${err.code || err.name}).`);
  process.exit(1);
});
