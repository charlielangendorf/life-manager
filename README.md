# Life Manager

A personal planner that runs entirely in the browser and keeps its data in a
**private GitHub repo** you own. There is no server, no database, no account and
nothing to pay for.

It is plain HTML, CSS and JavaScript modules with **no build step**: the folder
goes on GitHub Pages as it is.

## What's in it

- **Today**: habits to tick, the day's tasks and events, bills and cards due in the next
  few days, and a journal box that lists what you've done so far, so there's something to
  start from. **Coming up** has every deadline in the next seven days and anything it's
  time to start on, and says when a week ahead is getting crowded. **Pick from your
  projects** offers a few tasks that have no date. Press a **+** to do something today
- **Calendar**: a month or a week, with tasks, bills and Google Calendar events together.
  The month starts at this week, so there are always a few weeks ahead to see. On a
  phone it's a month with the chosen day listed underneath. Open an event to give it a
  color, just that once or every time it repeats
- **Tasks**: the next 7 days, or by project, where each shows its next step and the rest
  opens underneath. Drag something to another day, project or heading, or use the calendar
  button next to it. Tasks with no date that nobody has touched for a month wait under
  **Later**
- **Projects**: each has its own page, made of blocks: headings with tasks, notepads,
  checklists, links and dates (its deadlines, plus any you add; those are on the
  calendar too). **Edit** lets you add, drag, rename and remove blocks, or copy another
  project's layout. The rest of the time there's nothing in the way. Drag projects in
  the sidebar to reorder them, or press **Reorder** under Tasks. The dot by a project's
  name changes its color. A finished one can be put away and brought back
- **Habits**: five weeks of each habit, or a whole year as dots: green for done, yellow
  for partly, grey for not done. Any past day can be filled in, and a
  missed day never resets anything
- **Week in review**: what you crossed off, and a plan for the next seven days that's
  already drafted: what's due, a few things left over and a next step for each project, on
  the days with the most room. Change a day or take something off, then add the rest
- **Notebook**: journal, goals, reading, links, money, people and trips. Pages you don't
  use stay hidden. A goal that's part of a project moves along as its tasks get done
- **Money**: what's in your accounts, what you owe on credit cards and what that leaves,
  bills in the order they're due, and a budget. Type over an underlined number to change
  it, or press a **+** and type a line like `Visa 820 due the 15th` or `Groceries 42.50`.
  Tick a bill or card off on Today or the calendar and it moves on to its next date

A few things that work everywhere:

- **Add in one line.** `call landlord mon 3pm #admin !` becomes an important task
  on Monday at 3 pm in the Admin project. It also understands `tomorrow`,
  `weekend`, `next week`, `jan 5`, `in 3 days`, `every 2 weeks` and `every friday`.
  Each part shows as a button; press it to change it or have it ignored
- **Notepads in projects** take bold, italic and underline (⌘B, ⌘I and ⌘U, or Ctrl on
  Windows) and bullets: start a line with `- `. Tab moves a bullet in and Shift+Tab back
  out, and Enter on an empty one ends the list
- **Search looks inside tasks too**, so a subtask can be found by its own name
- **Subtasks.** Press the arrow by `1 of 3 subtasks` to see them under their task and cross
  them off there. Each task stays open or closed until you change it
- **A task has a day and, if you like, a deadline.** `essay mon due fri 5pm` plans it for
  Monday and still says when it has to be finished. It also shows up on the deadline.
  Without a day of its own it gets one to start by, a few days before, which you can change
- **Everything can be undone**, from the message at the bottom or with Cmd/Ctrl+Z
- **Changes save as you type.** There are no Save buttons
- **Overdue things are sorted once**: done, today, next week, no date or drop
- **Keys:** `n` add, `/` search, `1`–`4` switch pages, `Esc` close

It works offline and can be added to a phone's home screen.

## Setup

### 1. Two repos

GitHub Pages needs a public repo on the free plan, but your data must stay
private, so use two:

| Repo | Visibility | Contents |
|---|---|---|
| `life-manager` (this code) | public | the app, served by GitHub Pages |
| `life-data` | **private** | your data, written by the app |

Create the private one empty. The app makes its files the first time it connects.

### 2. Put the app online

Push this folder to the public repo, then choose **Settings → Pages → Deploy from
a branch → `main` / root**. It appears at `https://<you>.github.io/life-manager/`.

### 3. Token

GitHub → **Settings → Developer settings → Fine-grained personal access tokens →
Generate new token**:

- **Repository access:** *Only select repositories*, then your data repo and nothing else
- **Permissions:** Contents, **Read and write**

### 4. Connect

Open the app, go to **Settings**, fill in your username, the private repo and the
token, and press **Connect**. Do this once on each device, or set up a login (next). The
token is kept in that browser's storage. It is never committed and never shown again, and
without a login it's only ever sent to `api.github.com`.

### 5. Login (optional)

With a login, a new device needs only your email and password instead of the token. GitHub
Pages can't check passwords, so a free [Firebase](https://console.firebase.google.com)
project does. It keeps one small record, the name of your data repo and the token, and
hands it to a device that signs in. Your tasks, notes and the rest never go there.

1. Create a project. It doesn't need Google Analytics.
2. **Authentication → Sign-in method**: turn on **Email/Password**. Under **Users**, add
   yourself with a long password you don't use anywhere else: it guards the token. Under
   **Settings → User actions**, turn off creating accounts, as yours is the only one.
3. **Firestore Database**: create one in production mode, then publish these **Rules**,
   which let each person read only their own record:

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /connections/{user} {
         allow read, write: if request.auth != null && request.auth.uid == user;
       }
     }
   }
   ```

4. **Project settings → Your apps**: add a web app and copy its `apiKey` and `projectId`
   into [`src/config.js`](src/config.js). They only say which project to ask, and
   [Google says](https://firebase.google.com/docs/projects/api-keys) they're fine in public
   code. The password and the token are what must stay out of it.
5. In the app's **Settings**, sign in on a device that's connected already. From then on
   the others only need to sign in.

When the token runs out, put the new one in on any one device and the rest pick it up.
**Sign out** also takes the planner off that device. If a device is lost, delete the token
on GitHub and make a new one: changing the password alone doesn't cut that device off.

### 6. Google Calendar (optional)

Your Google events can appear next to your tasks, read-only. A small job in the
**private** data repo copies them, so the app needs no Google sign-in. The app asks for a
new copy when you use it and the last one is over half an hour old, and it's there a
minute or two later. (GitHub also runs the job by itself, but often hours late.)

1. Copy [`calendar-job/calendar.mjs`](calendar-job/calendar.mjs) to `.github/calendar.mjs`
   and [`calendar-job/calendar.yml`](calendar-job/calendar.yml) to
   `.github/workflows/calendar.yml` in the data repo. Never put them in a public one:
   the events are saved next to them.
2. In Google Calendar on a computer: **Settings → your calendar → Integrate calendar →
   Secret address in iCal format**. Copy it. Work and school accounts may not offer one.
3. In the data repo: **Settings → Secrets and variables → Actions → New repository
   secret**, named `CALENDAR_URLS`. Put several addresses on separate lines. Other
   `https` iCal addresses, such as a course calendar, work too.
4. **Actions → Google Calendar → Run workflow**, or wait for its next turn.

It keeps titles, times and a short place name, from last month to a year ahead.
Descriptions, guests and meeting links are left out, and so are invitations you turned
down. If an address stops working, GitHub emails you and the last copy stays. To stop,
delete the secret; the job then removes its file.

The job uses GitHub's smallest runner for about a minute each time: roughly $3 of the
$12 of private-repo use that GitHub Free included each month in December 2026.

### 7. Canvas (optional)

If your school uses Canvas, assignments with a due date can become tasks by themselves,
each with its deadline, in the project you pick for that class. It uses the same job as
Google Calendar, so do steps 1 and 4 above if you haven't.

1. In Canvas on a computer: **Calendar → Calendar Feed**. Copy the link.
2. In the data repo: **Settings → Secrets and variables → Actions → New repository
   secret**, named `CANVAS_URL`. The link works like a password, so keep it nowhere else.
3. In the app: **Settings → Canvas → Get assignments now**. A few minutes later Today asks
   which project each class goes to. You can leave a class out, or change it later.

When a teacher moves a due date or renames an assignment, the task follows. Anything you
change yourself stays, and a task you delete doesn't come back. If an assignment is taken
down, its task says so instead of vanishing. Canvas's feed doesn't include assignments
with no due date, or say what you've handed in, so cross those off yourself.

### 8. A passphrase on Money, and your banks (optional)

**The passphrase.** In the app: **Settings → Money → Lock Money**. From then on
`finance.json` is scrambled before it leaves your device, and can't be read on GitHub
without the passphrase. Each device asks for it once. It isn't saved anywhere, and nobody
can reset it, so keep it in a password manager. A device that's still unlocked can set a
new one. Versions of `finance.json` from before you locked it stay readable in the data
repo's history.

**Your banks.** Accounts and cards can fill themselves in through [Plaid](https://plaid.com),
whose free Trial plan covers 10 bank logins. Lock Money first.

1. Put two files in your data repo, by hand on github.com: copy `bank-job/bank.mjs` to
   `.github/bank.mjs`, and `bank-job/bank.yml` to `.github/workflows/bank.yml`. If the
   planner uses a folder, change `BANK_DIR` in the second one.
2. Make a Plaid account and ask for the Trial plan. In its dashboard, pick a use case under
   **Link → Link customization → Data transparency** and publish it.
3. In the data repo: **Settings → Secrets and variables → Actions**. Save Plaid's client ID
   as `PLAID_CLIENT_ID` and its Production secret as `PLAID_SECRET`.
4. In the app: **Settings → Money → Link a bank**. A minute later there's a button to
   Plaid's own page, where you sign in to your bank. Then pick where each account goes.

Balances are read once a day, and when you press **Update now**. To try it first with
Plaid's made-up banks, set `PLAID_ENV` to `sandbox` and use the Sandbox secret.

Who sees what:

- **Plaid** handles your bank login, and sees your balances, card due dates and contact
  details. The job never asks it for purchases, and nothing here can move money.
- **GitHub** runs the job, so the numbers pass through its computer for a few seconds. What
  the job saves is scrambled for your passphrase, and its log only has counts in it.
  Plaid's pass for each bank is saved scrambled with your Plaid secret.
- **The app's own token** can change files in the data repo, but not the workflow, and the
  workflow stops if `bank.mjs` isn't the version it was written for. So always update the
  two files together. Someone with your GitHub login could still change both.
- **Your own devices** keep an open copy while they're unlocked. **Lock this device** in
  Settings takes it off.

Removing a bank doesn't give its place in the Trial plan back. When a bank asks for a new
sign-in, use **Sign in again** instead of linking it a second time.

## How sync works

- Every change is saved in the browser at once, then sent to GitHub after a few
  quiet seconds, or straight away when you leave the page. Commit messages say what
  changed, so the data repo's history is also a changelog.
- Each kind of thing has its own file (`tasks.json`, `habits.json`, …), so a commit
  touches only what changed.
- Coming back to the page fetches what other devices have done.
- If two devices changed the same file, the app fetches the other version, merges
  item by item (the newest edit of each item wins, and deletions are remembered for
  60 days, or 400 for an assignment from Canvas) and tries again.
- Offline changes wait in the browser and go up later. A line at the top of the page
  says so; when everything is fine there is no line.

## Data

Everything is one flexible shape:

```js
{
  id, type,          // task, event, habit, goal, journal, reading, bookmark,
                     // finance, contact, trip, project, note or checklist
  title, notes,
  date, dueDate,     // events use date (dueDate is their last day), tasks use
                     // dueDate for the day they're planned for
  project, priority, // priority 'high' means important
  status, tags, linkedTo,
  createdAt, updatedAt,
  extra: {}          // whatever else that kind needs: recurrence, subtasks,
                     // deadline, section (the heading it's under), log, …
}
```

## Working on it

Serve the folder and open it:

```sh
python3 -m http.server 8000
```

Run the tests, which need only Node and never touch the network:

```sh
node test/smoke.mjs
node test/sync.mjs
node test/calendar.mjs
node test/canvas.mjs
node test/login.mjs
node test/lock.mjs
node test/bank.mjs
```

```
index.html       the page itself
css/app.css      all styling, light and dark
src/
  app.js         pages, search, clicks, keys, drags
  addbox.js      the add box
  projects.js    adding and renaming projects, and changing the blocks on their pages
  blocks.js      which column each block sits in, and what the Dates block lists
  drag.js        dragging things into another order
  ui.js          dialog, undo, rows
  editor.js      one editor for every kind of thing
  views/         what each page shows
  store.js       the data: saving, undoing, merging
  github.js      sync
  login.js       signing in with an email and password; config.js says where
  google.js      events copied from Google Calendar
  canvas.js      assignments from Canvas as tasks; courses.js picks a project for each class
  lock.js        the passphrase on Money
  bank.js        balances from the bank job; views/banks.js has the settings and dialogs
  daygrid.js     where things go in the calendar's week
  colors.js      colors picked for events; tint.js is what they're picked from
  money.js       sums and due dates for the money page
  dues.js        bills and cards on the days they're due, and which are paid
  marks.js       bold, italic, underline and bullets as text; pad.js is the box you type in
  plan.js        what's on a day, what's late, projects
  ahead.js       what's coming up, next steps, goals' progress and the drafted week
  parse.js       reading the add line
  models.js      the shape above, and repeats
  habits.js, utils.js
sw.js            keeps a copy so the app opens offline
calendar-job/    the optional Google Calendar and Canvas job, for the data repo
bank-job/        the optional job that reads balances from Plaid, for the data repo
test/            Node tests
```

`docs/` holds the briefs from earlier versions.
