# Life Manager

A personal planner that runs entirely in the browser and keeps its data in a
**private GitHub repo** you own. There is no server, no database, no account and
nothing to pay for.

It is plain HTML, CSS and JavaScript modules with **no build step**: the folder
goes on GitHub Pages as it is.

## What's in it

- **Today**: habits to tick, the day's tasks and events, and a journal box
- **Tasks**: the next 7 days, a month calendar, or everything by project. Drag
  something to another day, or use the calendar button next to it
- **Habits**: five weeks of each habit. Any past day can be filled in, and a
  missed day never resets anything
- **Notebook**: week in review, journal, goals with steps, reading, links, money
  (bills, what you have, budget), people and trips. Pages you don't use stay hidden

A few things that work everywhere:

- **Add in one line.** `call landlord mon 3pm #admin !` becomes an important task
  on Monday at 3 pm in the Admin project. It also understands `tomorrow`,
  `weekend`, `next week`, `jan 5`, `in 3 days`, `every 2 weeks` and `every friday`.
  Each part shows as a button; press it to have that part ignored
- **Everything can be undone**, from the message at the bottom or with Cmd/Ctrl+Z
- **Changes save as you type.** There are no Save buttons
- **Overdue things are sorted once**: today, next week, no date or drop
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
token, and press **Connect**. Do this once on each device. The token is kept in that
browser's storage. It is never committed, never shown again and only ever sent to
`api.github.com`.

## How sync works

- Every change is saved in the browser at once, then sent to GitHub after a few
  quiet seconds, or straight away when you leave the page. Commit messages say what
  changed, so the data repo's history is also a changelog.
- Each kind of thing has its own file (`tasks.json`, `habits.json`, …), so a commit
  touches only what changed.
- Coming back to the page fetches what other devices have done.
- If two devices changed the same file, the app fetches the other version, merges
  item by item (the newest edit of each item wins, and deletions are remembered for
  60 days) and tries again.
- Offline changes wait in the browser and go up later. A line at the top of the page
  says so; when everything is fine there is no line.

## Data

Everything is one flexible shape:

```js
{
  id, type,          // task, event, habit, goal, journal, reading, bookmark,
                     // finance, contact or trip
  title, notes,
  date, dueDate,     // events use date (dueDate is their last day), tasks use dueDate
  project, priority, // priority 'high' means important
  status, tags, linkedTo,
  createdAt, updatedAt,
  extra: {}          // whatever else that kind needs: recurrence, subtasks, log, …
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
```

```
index.html       the page itself
css/app.css      all styling, light and dark
src/
  app.js         pages, the add box, search, clicks, keys, drags
  ui.js          dialog, undo, rows
  editor.js      one editor for every kind of thing
  views/         what each page shows
  store.js       the data: saving, undoing, merging
  github.js      sync
  plan.js        what's on a day, what's late, projects
  parse.js       reading the add line
  models.js      the shape above, and repeats
  habits.js, utils.js
sw.js            keeps a copy so the app opens offline
test/            Node tests
```

`docs/` holds the briefs from earlier versions.
