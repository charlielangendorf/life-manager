// The bank job, run for real in a throwaway git repo against a pretend Plaid
// (plaid.mjs), and what the planner does with its answer. No network, no real
// bank. Run: node test/bank.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import './stubs.mjs';

const { makeLock, open } = await import('../src/lock.js');
const bank = await import('../src/bank.js');

// ---- a repo to run in ----
const top = mkdtempSync(join(tmpdir(), 'bank-'));
process.on('exit', () => rmSync(top, { recursive: true, force: true }));
const [origin, work, fake] = ['origin.git', 'work', 'fake.json'].map((n) => join(top, n));
// The job sets its own name in the repo; nothing here depends on this machine's settings.
const env = { PATH: process.env.PATH, HOME: top, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (...args) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' });
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
execFileSync('git', ['clone', '-q', origin, work], { env, stdio: 'ignore' });
git('checkout', '-q', '-B', 'main');

const at = (name) => join(work, name);
const read = (name) => JSON.parse(readFileSync(at(name), 'utf8'));
function saved(name, doc) { // as the planner would
  writeFileSync(at(name), JSON.stringify(doc));
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', `save ${name}`);
  git('push', '-q', '-u', 'origin', 'main');
}
const commits = () => Number(git('rev-list', '--count', 'HEAD'));
const all = [];
function run({ secret = 'plaid-secret', ...state } = {}) {
  writeFileSync(fake, JSON.stringify({ calls: [], ...state }));
  const done = spawnSync(process.execPath, ['--import', resolve('test/plaid.mjs'), resolve('bank-job/bank.mjs')], {
    cwd: work, encoding: 'utf8', env: { ...env, FAKE: fake, PLAID_CLIENT_ID: 'client', PLAID_SECRET: secret },
  });
  all.push(done.stdout, done.stderr);
  assert.equal(done.status, 0, done.stderr);
  return { log: done.stdout, ...JSON.parse(readFileSync(fake, 'utf8')) };
}
const ask = (want, link) => {
  const when = new Date().toISOString();
  saved('bank-ask.json', { at: when, want, link });
  return when;
};

// ---- nothing to do ----
saved('finance.json', {});
assert.match(run().log, /no passphrase/);
const { lock, key } = await makeLock('correct horse battery staple');
saved('money-lock.json', lock);
let n = commits();
assert.match(run().log, /No bank/);
assert.equal(commits(), n);
const answer = async () => open(key, 'bank', read('bank.json').box);

// ---- linking ----
let when = ask('link');
n = commits();
let did = run();
assert.deepEqual(did.created.products, ['identity']);
assert.deepEqual(did.created.additional_consented_products, ['liabilities']);
assert.ok(!did.calls.some((c) => /transactions|identity|auth/.test(c))); // never asked for
assert.equal(commits(), n + 3); // the page, the pass, the balances
assert.equal(git('status', '--porcelain'), '');
assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', 'origin/main'));
const page = await open(key, 'bank', JSON.parse(git('show', 'HEAD~2:bank.json')).box);
assert.deepEqual([page.page.ask, page.page.url, page.banks], [when, 'https://secure.plaid.com/hl/made-up-page', undefined]);
let got = await answer();
assert.deepEqual(got.said, { code: 'added', ask: when });
assert.deepEqual(got.banks.map((b) => [b.name, b.accounts]), [['Example Bank', [
  { id: 'acc-check', name: 'Everyday Checking', mask: '1111', kind: 'depository', owed: false, amount: 2210.46 },
  { id: 'acc-card', name: 'Travel Card', mask: '3333', kind: 'credit', owed: true, amount: 410.1, due: '2027-01-15' },
]]]);
const { id } = got.banks[0];

// ---- once a day after that; an old request isn't done twice ----
did = run();
assert.deepEqual(did.calls, ['/accounts/balance/get', '/liabilities/get']);
assert.equal((await answer()).said, null);

// ---- a bank that wants a new sign-in, or can't look right now ----
run({ broken: { '/accounts/balance/get': 'ITEM_LOGIN_REQUIRED' } });
const broken = (await answer()).banks;
assert.deepEqual(broken, [{ id, name: 'Example Bank', problem: 'ITEM_LOGIN_REQUIRED' }]);
did = run({ broken: { '/accounts/balance/get': 'INSTITUTION_DOWN', '/liabilities/get': 'NO_LIABILITY_ACCOUNTS' } });
assert.ok(did.calls.includes('/accounts/get'));
got = await answer();
assert.deepEqual(got.banks[0].accounts.map((a) => a.due), [undefined, undefined]);

when = ask('fix', id);
did = run();
assert.equal(did.created.access_token, 'access-production-secret-pass');
assert.equal(did.created.products, undefined);
assert.deepEqual((await answer()).said, { code: 'fixed', ask: when });
assert.equal(read('bank-links.json').links.length, 1);

// ---- a page that was closed, and keys that are wrong or missing ----
ask('link');
run({ closes: true });
assert.equal((await answer()).said.code, 'nothing');
assert.equal(read('bank-links.json').links.length, 1);

const links = read('bank-links.json').links;
ask('link');
run({ secret: 'wrong' });
got = await answer();
assert.deepEqual([got.said.code, got.said.problem], ['failed', 'INVALID_API_KEYS']);
assert.equal(got.banks[0].problem, 'SECRET_CHANGED');
assert.deepEqual(read('bank-links.json').links, links); // still good once the secret is back
ask('link');
run({ secret: '' });
assert.equal((await answer()).said.problem, 'NO_KEYS');
run();
assert.equal((await answer()).banks[0].accounts.length, 2);

// ---- nothing to read in the repo or the logs ----
const everything = [git('log', '-p', '--all'), ...all].join('\n');
assert.ok(!/access-production|public-1|secure\.plaid|Example Bank|Everyday|Travel Card|2210|410\.1|plaid-secret/.test(everything));

// ---- removing ----
ask('unlink', id);
did = run();
assert.ok(did.calls.includes('/item/remove'));
assert.deepEqual((await answer()).banks, []);
assert.ok(existsSync(at('bank-links.json')) && !read('bank-links.json').links.length);

// ---- how the planner fills its page in ----
const from = [{ id: 'b', name: 'Example Bank', accounts: [
  { id: '1', name: 'Everyday Checking', mask: '1111', owed: false, amount: 50 },
  { id: '2', name: 'Travel Card', mask: '3333', owed: true, amount: 9, due: '2027-01-15' }] }];
const typed = { id: 'x', name: 'Savings', amount: 5 };
const check = { id: 'y', name: 'Checking', amount: 1, bank: { link: 'b', account: '1' } };
let filled = bank.fillIn([typed, check], from);
assert.deepEqual(filled.list, [typed, { ...check, amount: 50 }]);
assert.deepEqual([filled.changed, filled.ask.map((x) => x.key)], [true, ['b 2']]);
assert.equal(bank.fillIn(filled.list, from, ['b 2']).changed, false);
assert.deepEqual(bank.fillIn(filled.list, from, ['b 2']).ask, []);
const card = { id: 'z', name: 'Visa', amount: 0, owed: true, dueDay: 3, bank: { link: 'b', account: '2' } };
assert.deepEqual(bank.fillIn([card], from).list, [{ ...card, amount: 9, dueDay: 15 }]);
assert.equal(bank.fillIn([check], broken.map((b) => ({ ...b, id: 'b' }))).changed, false); // stays as it was
assert.deepEqual(bank.fillIn([check], []).list, [{ id: 'y', name: 'Checking', amount: 1 }]); // typed by hand again

const like = (x, list) => bank.likeliest({ from: 'Example Bank', mask: '', ...x }, list)?.name;
assert.equal(like({ name: 'Everyday Checking', amount: 1 }, [typed, { name: 'Checking' }]), 'Checking');
assert.equal(like({ name: 'Online 4', amount: 5 }, [typed]), 'Savings'); // the same number
assert.equal(like({ name: 'Travel Card', owed: true, amount: 9 }, [{ name: 'Store card', owed: true }]), undefined);
assert.equal(like({ name: 'Savings', amount: 5 }, [{ ...typed, bank: {} }]), undefined);

// ---- where a request has got to ----
const now = Date.now();
bank.setAsk({ at: new Date(now).toISOString(), want: 'link' });
const mine = bank.bankState().ask.at;
assert.equal(bank.progress(now), 'asked');
assert.equal(bank.progress(now + 5 * 60000), 'silent');
assert.equal(bank.setBank({ page: { ask: mine, url: 'https://secure.plaid.com/hl/x' } }), null);
assert.equal(bank.progress(now + 5 * 60000), 'page');
assert.equal(bank.pageUrl(), 'https://secure.plaid.com/hl/x');
for (const url of ['https://plaid.com.example.org/x', 'http://secure.plaid.com/x', 'javascript:alert(1)']) {
  bank.setBank({ page: { ask: mine, url } });
  assert.equal(bank.pageUrl(), '');
}
assert.deepEqual(bank.setBank({ at: '2027-01-02T10:00:00Z', banks: from, page: null, said: { ask: mine, code: 'added' } }), { ask: mine, code: 'added', want: 'link' });
assert.equal(bank.progress(), '');
assert.equal(bank.setBank({ at: '2027-01-02T10:00:00Z', banks: [] }), null); // the same copy again

// ---- the workflow only runs the code it was written for ----
const code = readFileSync('bank-job/bank.mjs');
const flow = readFileSync('bank-job/bank.yml', 'utf8');
const sum = createHash('sha256').update(code).digest('hex');
assert.ok(flow.includes(`echo "${sum}  .github/bank.mjs" | sha256sum --check --strict`), `bank.mjs changed: put ${sum} in bank.yml`);
assert.ok(flow.indexOf('sha256sum') < flow.indexOf('secrets.PLAID'), 'the check comes before the keys');

console.log('All bank tests passed.');
process.exit(0);
