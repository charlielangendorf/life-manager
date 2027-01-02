// A pretend Plaid for test/bank.mjs: loaded before the bank job, it answers
// instead of the internet, with made-up accounts. What it does next is in the
// JSON file named by FAKE, and every call is noted there.
import { readFileSync, writeFileSync } from 'node:fs';

const path = process.env.FAKE;
const load = () => JSON.parse(readFileSync(path, 'utf8'));
const store = (doc) => writeFileSync(path, JSON.stringify(doc));
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const no = (code, text = '') => reply(400, { error_type: 'ITEM_ERROR', error_code: code, error_message: text });

const ACCOUNTS = [
  { account_id: 'acc-check', name: 'Everyday Checking', official_name: null, mask: '1111', type: 'depository', subtype: 'checking', balances: { current: 2210.456, available: 2100, limit: null } },
  { account_id: 'acc-card', name: 'Travel Card', official_name: null, mask: '3333', type: 'credit', subtype: 'credit card', balances: { current: 410.1, available: 4589.9, limit: 5000 } },
];

globalThis.fetch = async (url, options) => {
  const { hostname, pathname } = new URL(url);
  if (hostname !== 'production.plaid.com') throw new Error('not allowed');
  const body = JSON.parse(options.body);
  const now = load();
  now.calls.push(pathname);
  const { 'PLAID-SECRET': secret } = options.headers;
  let answer;
  if (secret === 'wrong') answer = no('INVALID_API_KEYS', 'invalid client_id or secret provided');
  else if (now.broken?.[pathname]) answer = no(now.broken[pathname], 'made-up trouble');
  else if (pathname === '/link/token/create') {
    now.created = body;
    answer = reply(200, { link_token: 'link-1', hosted_link_url: 'https://secure.plaid.com/hl/made-up-page' });
  } else if (pathname === '/link/token/get') {
    now.looks = (now.looks || 0) + 1;
    const sessions = now.looks < 3 ? [] : [{
      started_at: '2027-01-02T10:00:00Z', finished_at: now.looks < 4 ? null : '2027-01-02T10:02:00Z', results: now.closes || now.looks < 4 || now.created.access_token ? null : { item_add_results: [{ public_token: 'public-1', institution: { institution_id: 'ins_1', name: 'Example Bank' } }] },
    }];
    answer = reply(200, { link_sessions: sessions });
  } else if (pathname === '/item/public_token/exchange') answer = reply(200, { access_token: 'access-production-secret-pass', item_id: 'item-1' });
  else if (pathname === '/accounts/balance/get' || pathname === '/accounts/get') answer = body.access_token === 'access-production-secret-pass' ? reply(200, { accounts: ACCOUNTS }) : no('INVALID_ACCESS_TOKEN');
  else if (pathname === '/liabilities/get') answer = reply(200, { liabilities: { credit: [{ account_id: 'acc-card', next_payment_due_date: '2027-01-15', last_statement_balance: 400 }] } });
  else if (pathname === '/item/remove') answer = reply(200, {});
  else answer = reply(404, {});
  store(now);
  return answer;
};
const real = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => real(fn, Math.min(ms, 5), ...rest);
