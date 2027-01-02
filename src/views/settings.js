// GitHub connection, light or dark, and getting data in and out.
import { store, loadSettings, saveSettings } from '../store.js';
import { sync } from '../github.js';
import { calendars, setGoogle } from '../google.js';
import { loginReady, signedIn, signIn, signOut, sendReset, saveConnection, allSaved } from '../login.js';
import { esc, download, plural, todayKey } from '../utils.js';
import { dropKey, hasLock } from '../lock.js';
import { clearBank } from '../bank.js';
import { $, actions, toast, field } from '../ui.js';
import { courseList } from '../courses.js';
import { moneySettings } from './banks.js';

// index.html does the same before the first paint. With neither set, the
// colours follow the device by themselves.
function applyTheme() {
  const { theme } = loadSettings();
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

function connection() {
  if (!sync.configured()) return 'Not connected. Everything is saved on this device only.';
  if (sync.status === 'error' || sync.status === 'offline') return sync.statusDetail || 'Offline. Changes will go up later.';
  const at = sync.lastPullAt ? `, last checked at ${new Date(sync.lastPullAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : '';
  return `Connected${at}.`;
}

// A page of the data repo on GitHub.
const link = (path, label) => `<a href="${esc(sync.page(path))}" target="_blank" rel="noopener">${label}</a>`;

function canvasHelp() {
  if (!sync.configured()) return '';
  const on = calendars()?.some((c) => c.canvas);
  const list = courseList();
  const steps = `<ol class="steps">
      <li>On a computer, open Canvas, choose <b>Calendar</b>, press <b>Calendar Feed</b> on the right, and copy the link it shows.</li>
      <li>Open ${link('/settings/secrets/actions/new', 'a new secret')} in your data repo, name it <b>CANVAS_URL</b>, paste the link as the secret, and press <b>Add secret</b>.</li>
      <li>Come back here and press <b>Get assignments now</b>.</li></ol>
      <p><button type="button" class="lnk" data-do="askcalendar" data-k="assignments">Get assignments now</button></p>
      <p class="note">Anyone with that link can see your class calendar, so don’t paste it anywhere else, including here.</p>`;
  return `<h2>Canvas</h2>
    <p class="sub">${on ? 'Assignments become tasks, and a due date your teacher moves will move here too. Canvas doesn’t say what you’ve handed in, so cross those off yourself.' : 'Assignments from your classes can become tasks by themselves.'}</p>
    ${on ? `${list.map(({ course, to }) => `<p class="sub"><b>${esc(course)}</b> ${to ? `goes to ${esc(to)}` : to === '' ? 'is left out' : 'has no project yet'}</p>`).join('') || '<p class="sub">No assignments with a due date yet.</p>'}
    <p class="btns">${list.length ? '<button type="button" class="lnk" data-do="courses">Choose where classes go</button>' : ''}<button type="button" class="lnk" data-do="askcalendar" data-k="assignments">Get assignments now</button></p>` : `<details><summary>Set it up</summary>${steps}</details>`}`;
}

function googleHelp() {
  if (!sync.configured()) return '';
  const all = calendars()?.filter((c) => !c.canvas);
  const list = all?.length ? all : null;
  const names = list?.map((c) => c.name).filter(Boolean).join(', ');
  return `<h2>Google Calendar</h2>
    <p class="sub">${list ? `Showing ${names ? esc(names) : 'your events'}. New events are copied when you open the app, which takes a minute or two.` : 'Your events can show up next to your tasks. They stay read-only here.'}</p>
    ${list ? '<p><button type="button" class="lnk" data-do="askcalendar">Get new events now</button></p>' : ''}
    <details><summary>${list ? 'Change or add a calendar' : 'Set it up'}</summary><ol class="steps">
      <li>On a computer, open <a href="https://calendar.google.com/calendar/r/settings" target="_blank" rel="noopener">Google Calendar settings</a>, choose your calendar on the left, and copy its <b>Secret address in iCal format</b>.</li>
      <li>Open ${link('/settings/secrets/actions', 'your data repo’s secrets')} and save it as <b>CALENDAR_URLS</b>. For more than one calendar, put each address on its own line.</li>
      <li>Open ${link('/actions/workflows/calendar.yml', 'the calendar job')} and press <b>Run workflow</b>, or wait for its next turn. If that page is missing, the README says which two files to add.</li></ol>
      <p class="note">Anyone with that address can read your calendar, so don’t paste it anywhere else, including here.</p></details>`;
}

function login() {
  if (!loginReady()) return '';
  const email = signedIn();
  if (email) {
    return `<h2>Login</h2><p class="sub">Signed in as ${esc(email)}. ${sync.configured()
      ? 'Your other devices only need the same email and password.'
      : 'Connect to GitHub once, below. After that your email and password are enough on any device.'}</p>
    <p class="btns"><button type="button" class="chip" data-do="signout">Sign out</button></p>`;
  }
  return `<h2>Login</h2><p class="sub">${sync.configured()
    ? 'Sign in here once, and your other devices will only need your email and password.'
    : 'Sign in to get your planner on this device.'}</p>
    <form data-form="login" class="setup">
      ${field('s-email', 'Email', '', '', 'email', 'username')}
      ${field('s-pass', 'Password', '', '', 'password', 'current-password')}
      <p class="btns"><button class="stampbtn">Sign in</button><button type="button" class="lnk" data-do="forgot">Forgot your password?</button></p>
    </form>`;
}

export async function logIn() {
  const [email, password] = [$('#s-email').value.trim(), $('#s-pass').value];
  if (!email || !password) {
    toast('Fill in your email and password');
    return;
  }
  const button = $('[data-form=login] .stampbtn');
  button.disabled = true;
  try {
    const now = await signIn(email, password);
    if (now === 'empty') toast('Signed in. Now connect to GitHub, just this once');
    else if (now === 'kept') toast('Signed in. Your other devices can sign in too now');
    else toast(await sync.pull() ? 'Signed in' : sync.statusDetail || 'Signed in, but GitHub didn’t answer');
    actions.redraw();
  } catch (err) {
    toast(err.message);
    button.disabled = false;
  }
}

export function settings() {
  const s = { ...loadSettings(), ...sync.config() };
  // With a login, the GitHub form is only for the first time or a new token.
  const [open, close] = loginReady() ? [`<details ${signedIn() && !sync.configured() ? 'open' : ''}><summary>${sync.configured() ? 'Change the connection' : 'Connect with a GitHub token'}</summary>`, '</details>'] : ['', ''];
  return `<h1>Settings</h1>
    ${login()}
    <h2>GitHub</h2><p class="sub" id="s-state" role="status">${esc(connection())}</p>
    ${open}<form data-form="github" class="setup">
      ${field('s-owner', 'Username', s.owner || '', 'your GitHub username')}
      ${field('s-repo', 'Private repo', s.repo || '', 'life-data')}
      ${field('s-token', 'Token', '', s.token ? 'Saved on this device. Paste a new one to replace it.' : 'github_pat_…', 'password')}
      <details ${s.branch || s.dir ? 'open' : ''}><summary>Branch and folder</summary>
      ${field('s-branch', 'Branch', s.branch || '', 'the usual one if blank')}
      ${field('s-dir', 'Folder', s.dir || '', 'the top of the repo if blank')}</details>
      <p class="btns"><button class="stampbtn">${sync.configured() ? 'Save and reconnect' : 'Connect'}</button>${sync.configured() && !signedIn() ? '<button type="button" class="lnk" data-do="disconnect">Disconnect</button>' : ''}</p>
    </form>${close}
    <details><summary>How this works</summary><p class="note">Your items are kept as files in a private GitHub repo, and each change is saved there as a commit. Make a fine-grained token on GitHub (Settings, Developer settings, Fine-grained tokens) that can reach only that repo, with Contents set to read and write. ${loginReady() ? 'The token is kept in this browser and, if you sign in, with your login at Google Firebase, where only you can read it. Your items never go there.' : 'The token stays in this browser and is only ever sent to api.github.com.'}</p></details>
    ${googleHelp()}
    ${canvasHelp()}
    ${moneySettings()}
    <h2>Look</h2><div class="opts" role="group" aria-label="Look">${[['system', 'Same as device'], ['light', 'Light'], ['dark', 'Dark']].map(([k, label]) => `<button type="button" class="chip ${(s.theme || 'system') === k ? 'on' : ''}" data-do="theme" data-k="${k}" aria-pressed="${(s.theme || 'system') === k}">${label}</button>`).join('')}</div>
    <h2>Your data</h2><p class="sub">${plural(store.entities.length, 'item')} on this device.${hasLock() ? ' A saved copy isn’t locked, so anyone who has it can read Money.' : ''}</p>
    <p class="btns"><button type="button" class="chip" data-do="exportjson">Save a copy</button><button type="button" class="chip" data-do="exportcsv">Save as a spreadsheet</button><label class="chip file">Add from a copy<input type="file" id="s-import" class="sr" accept=".json,application/json"></label></p>
    <p><button type="button" class="lnk late" data-do="clearlocal">Clear this device</button></p>`;
}

export async function connect() {
  const value = (id) => $(id).value.trim();
  const token = value('#s-token');
  const before = sync.page('');
  saveSettings({
    owner: value('#s-owner'),
    repo: value('#s-repo'),
    branch: value('#s-branch'),
    dir: value('#s-dir').replace(/^\/+|\/+$/g, ''),
    ...(token && { token }),
  });
  $('#s-token').value = '';
  if (sync.page('') !== before) { // another repo has its own lock
    await dropKey({ all: true });
    clearBank();
  }
  sync.resetConnection();
  if (!sync.configured()) {
    toast('Fill in the username, repo and token to connect');
    return;
  }
  if (!await sync.pull()) toast(sync.statusDetail || 'That didn’t work');
  else if (!signedIn()) toast('Connected');
  else await saveConnection().then(() => toast('Connected. Your other devices can sign in now'), (err) => toast(`Connected, but not saved to your login. ${err.message}`));
  actions.redraw();
}

function toCsv(entities) {
  const cols = ['id', 'type', 'title', 'notes', 'project', 'tags', 'priority', 'status', 'date', 'dueDate', 'createdAt', 'updatedAt', 'extra'];
  const cell = (v) => {
    const s = v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
    // A leading = + - or @ would be run as a formula by spreadsheet apps.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const line = (e) => cols.map((c) => cell(c === 'tags' ? (e.tags || []).join('; ') : e[c])).join(',');
  return [cols.join(','), ...entities.map(line)].join('\n');
}

export async function importFile(input) {
  const [file] = input.files;
  input.value = '';
  if (!file) return;
  try {
    const doc = JSON.parse(await file.text());
    if (!Array.isArray(doc.entities)) throw new Error('not a planner copy');
    const before = store.entities.length;
    store.mergeRemote(doc);
    sync.markAllDirty('Add items from a saved copy');
    toast(`${plural(Math.max(0, store.entities.length - before), 'new item')} added`);
  } catch {
    toast('That file isn’t a copy saved from this planner');
  }
}

Object.assign(actions, {
  async askcalendar({ dataset }) {
    toast(await sync.askCalendar(60000) ? `New ${dataset.k || 'events'} will show up in a minute or two` : 'That didn’t work. Try again in a moment');
  },
  theme({ dataset }) {
    saveSettings({ theme: dataset.k });
    applyTheme();
    actions.redraw();
  },
  exportjson: () => download(`life-manager-${todayKey()}.json`, JSON.stringify(store.exportDoc(), null, 2)),
  exportcsv: () => download(`life-manager-${todayKey()}.csv`, toCsv(store.entities), 'text/csv'),
  async forgot() {
    const email = $('#s-email').value.trim();
    if (!email) {
      toast('Fill in your email first');
      $('#s-email').focus();
      return;
    }
    await sendReset(email).then(() => toast('If that’s your login, an email with a link is on its way'), (err) => toast(err.message));
  },
  async signout() {
    const saved = await allSaved();
    if (!window.confirm(saved
      ? 'Sign out? Your planner is taken off this device and stays on GitHub.'
      : 'Some changes haven’t reached GitHub yet and would be lost. Sign out anyway?')) return;
    signOut();
    actions.redraw();
    toast('Signed out');
  },
  async disconnect() {
    if (sync.dirty) await sync.flush();
    if (sync.dirty && !window.confirm('Some changes haven’t reached GitHub yet. Disconnect anyway? They stay on this device.')) return;
    saveSettings({ token: '' });
    sync.resetConnection();
    actions.redraw();
  },
  async clearlocal() {
    if (sync.dirty) await sync.flush();
    const connected = sync.configured();
    const warning = sync.dirty ? 'Some changes haven’t reached GitHub yet and would be lost. ' : '';
    if (!window.confirm(connected
      ? `${warning}Clear everything on this device and fetch it again from GitHub?`
      : 'Clear everything on this device? You aren’t connected to GitHub, so this can’t be undone.')) return;
    sync.resetConnection();
    store.clearLocal();
    setGoogle(null);
    clearBank();
    if (connected) await sync.pull();
  },
});
