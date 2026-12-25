// A project's own page: blocks in two columns. They can only be moved, renamed
// or removed after pressing Edit, so nothing gets in the way the rest of the time.
import { store, loadSettings, saveSettings } from '../store.js';
import { esc, cap, clock, todayKey, daysBetween, fullDay } from '../utils.js';
import { doneSince, isOpen, isPast, inProject, projectNames, slug } from '../plan.js';
import { datesOf } from '../blocks.js';
import {
  $, $$, ICON, actions, rows, doneFold, addRow, addPlus, addSpot, noteRow, linkRow, projectClass, projectHere, sectionsOf,
} from '../ui.js';
import { MORE, colsOf, canCopy, moveBlock, sideways } from '../projects.js';
import { goalNext, byDay } from './plan.js';

let editing = false;

// Returns whether there was anything to stop.
export function stopEditing() {
  const was = editing;
  editing = false;
  return was;
}

// Folded blocks are remembered on this device only: what's in the way on a
// phone may not be on a computer.
const foldKey = (name, key) => `${slug(name)}/${key}`;
const isFolded = (name, key) => (loadSettings().folded || []).includes(foldKey(name, key));

// ---- what's in each block ----

const none = (text) => `<p class="note">${text}</p>`;

// One line for adding, made to look like the "Add task" line.
const slim = (id, attrs, hint, more = '') => `<form class="slim" ${attrs}><b aria-hidden="true">+</b><label class="sr" for="${id}">${hint}</label><input id="${id}" placeholder="${hint}" autocomplete="off" enterkeyhint="done">${more}</form>`;

function daysLeft({ day, start }) {
  const n = daysBetween(todayKey(), day);
  if (start < day) return 'Now';
  if (n < 0) return `${-n} ${n === -1 ? 'day' : 'days'} late`;
  return n < 2 ? ['Today', 'Tomorrow'][n] : `${n} days`;
}

function dateRow(d) {
  const late = d.due && d.day < todayKey();
  const when = `${fullDay(d.start)}${d.time ? `, ${clock(d.time)}` : ''}`;
  return noteRow(d.e, { tag: false, under: d.due ? `Due ${when}` : when, side: `<span class="aside ${late ? 'late' : ''}">${daysLeft(d)}</span>` });
}

// Each kind gives { title, body } and, where they apply: `count` for when it's
// folded, `side` for the end of its title line, `name` if it can be renamed,
// and the attributes that let tasks be dropped on it.
function read(name) {
  const mine = store.entities.filter((e) => inProject(e, name));
  const items = mine.filter((e) => e.type === 'task' || e.type === 'event');
  const open = items.filter((e) => isOpen(e) && !isPast(e)).sort(byDay);
  const heads = sectionsOf(name);
  const known = new Set(heads.map((s) => s.id));
  const under = (id) => open.filter((e) => (known.has(e.extra?.section) ? e.extra.section : '') === id);
  const into = `data-into="${esc(name)}"`;

  const paper = {
    note: (e) => ({
      title: e.title,
      name: true,
      side: `<button type="button" class="lnk line2" data-do="linetotask" data-k="${esc(e.id)}">Make this line a task</button>`,
      body: `<textarea class="pad" id="note-${esc(e.id)}" rows="4" data-save="note" data-note="${esc(e.id)}" aria-label="${esc(e.title)}" placeholder="Write anything. It saves as you go.">${esc(e.notes)}</textarea>`,
    }),
    checklist(e) {
      const list = e.extra?.items || [];
      const done = list.filter((i) => i.done).length;
      return {
        title: e.title,
        name: true,
        count: list.length ? `${done} of ${list.length}` : '',
        attrs: `data-id="${esc(e.id)}"`,
        body: `<ul>${list.map((i) => `<li class="row ${i.done ? 'done' : ''}"><button type="button" class="box" data-do="tickitem" data-step="${esc(i.id)}" aria-pressed="${Boolean(i.done)}" aria-label="Cross off ${esc(i.title)}"></button><div class="what"><button type="button" class="ttl" data-do="open">${esc(i.title)}</button></div></li>`).join('')}</ul>
          ${slim(`item-${esc(e.id)}`, 'data-form="item"', 'Add item', done ? '<button type="button" class="lnk edge" data-do="untick">Clear checks</button>' : '')}`,
      };
    },
  };

  return {
    mine,
    done: doneSince(items, ''),
    block(key) {
      const heading = heads.find((s) => s.id === key);
      if (heading) {
        const list = under(key);
        return {
          title: heading.title,
          name: true,
          count: list.length || '',
          attrs: `${into} data-section="${esc(key)}"`,
          side: addPlus({ at: key, project: name, section: key }, `Add under ${heading.title}`),
          body: rows(list, { tag: false }) + addSpot(key),
        };
      }
      const e = store.get(key);
      if (e) return paper[e.type](e);
      if (key === 'tasks') {
        const list = under('');
        return {
          title: 'Tasks',
          count: list.length || '',
          attrs: into,
          body: (rows(list, { tag: false }) || (open.length ? '' : none('Nothing open.'))) + (editing ? '' : addRow({ at: 'here', project: name })),
        };
      }
      if (key === 'links') {
        const list = mine.filter((x) => x.type === 'bookmark').sort((a, b) => a.title.localeCompare(b.title));
        return {
          title: 'Links',
          count: list.length || '',
          body: `<ul>${list.map((x) => linkRow(x, { tag: false })).join('')}</ul>${slim('newlink', `data-form="link" data-project="${esc(name)}"`, 'Paste a link, then a name')}`,
        };
      }
      if (key === 'dates') {
        const list = datesOf(mine, todayKey());
        return { title: 'Dates', count: list.length || '', body: list.length ? `<ul>${list.map(dateRow).join('')}</ul>` : none('Deadlines and events in this project show up here.') };
      }
      const list = mine.filter((x) => MORE[x.type]);
      return { title: 'From your notebook', count: list.length, body: `<ul>${list.map((x) => noteRow(x, { tag: false, under: MORE[x.type] })).join('')}</ul>` };
    },
  };
}

// ---- drawing ----

const tool = (action, key, icon, label, cls = '', step = '') => `<button type="button" class="icon ${cls}" data-do="${action}" data-k="${esc(key)}" ${step && `data-step="${step}"`} aria-label="${esc(label)}">${icon}</button>`;

function draw(name, key, b, { alone, first, last }) {
  const title = esc(b.title);
  if (editing) {
    const label = b.name ? `<button type="button" class="nameit" data-do="nameblock" data-k="${esc(key)}" aria-label="Rename ${title}">${title}</button>` : title;
    return `<section class="bk day" data-block="${esc(key)}"><h2 class="head">${label}<span class="tools">
      ${key === 'tasks' ? '' : tool('cutblock', key, ICON.close, `Remove ${b.title}`)}
      ${first ? '' : tool('shiftblock', key, ICON.up, `Move ${b.title} up`, 'updown', '-1')}${last ? '' : tool('shiftblock', key, ICON.down, `Move ${b.title} down`, 'updown', '1')}
      ${tool('grip', key, ICON.grip, `Move ${b.title}. Drag it, or use the arrow keys`, 'grip')}</span></h2><div class="peek" inert>${b.body}</div></section>`;
  }
  // A project that's only a list doesn't need a title over it.
  if (alone) return `<section class="bk day" data-block="${esc(key)}" ${b.attrs || ''}>${b.body}</section>`;
  const folded = isFolded(name, key);
  return `<section class="bk day" data-block="${esc(key)}" ${b.attrs || ''}><h2 class="head"><button type="button" class="shut" data-do="foldblock" data-k="${esc(key)}" aria-expanded="${!folded}">${title}${ICON.chevron}</button>${folded ? `<span>${b.count || ''}</span>` : b.side || ''}</h2>${folded ? '' : b.body}</section>`;
}

const chip = (k, label) => `<button type="button" class="chip" data-do="addblock" data-k="${k}">${label}</button>`;

export function project(slugged) {
  const name = projectNames(store.entities).find((n) => slug(n) === slugged);
  if (!name) return '<h1>Projects</h1><p class="note">There’s no project with that name.</p>';
  const { mine, done, block } = read(name);
  const cols = colsOf(name);
  const flat = cols.flat();
  const alone = flat.length === 1;
  const two = editing || (cols[0].length > 0 && cols[1].length > 0);
  const column = (col, n) => (two || col.length ? `<div class="col" data-col-n="${n}">${col.map((key) => draw(name, key, block(key), { alone, first: key === flat[0], last: key === flat.at(-1) })).join('')}</div>` : '');
  const bar = `<div class="editbar"><span>Add</span>${chip('heading', 'Heading')}${chip('note', 'Notepad')}${chip('checklist', 'Checklist')}${flat.includes('links') ? '' : chip('links', 'Links')}${flat.includes('dates') ? '' : chip('dates', 'Dates')}
    <span class="btns">${canCopy(name) ? '<button type="button" class="lnk" data-do="copylayout">Copy a layout</button>' : ''}<button type="button" class="lnk" data-do="editproject" data-k="${esc(name)}">Rename or delete project</button></span></div>`;
  return `<div class="ptop"><h1><span class="pdot ${projectClass(name)}"></span>${esc(name)}</h1><button type="button" class="${editing ? 'stampbtn' : 'lnk'}" data-do="editpage">${editing ? 'Done' : 'Edit'}</button></div>
    ${editing ? bar : ''}
    ${editing ? '' : mine.filter((e) => e.type === 'goal').map((g) => `<button type="button" class="goal" data-do="open" data-id="${esc(g.id)}"><b>Goal: ${esc(g.title)}</b><span>${esc(cap(goalNext(g)))}</span></button>`).join('')}
    <div class="cols ${two ? 'two' : ''} ${editing ? 'moving' : ''}">${cols.map(column).join('')}</div>
    ${alone && !editing ? none('<button type="button" class="lnk" data-do="editpage">Add headings, notes, links, dates or a checklist</button>') : ''}
    ${editing ? '' : doneFold(done, { tag: false })}`;
}

Object.assign(actions, {
  editpage() {
    editing = !editing;
    actions.redraw();
    $('[data-do=editpage]')?.focus({ preventScroll: true });
  },
  foldblock({ dataset }) {
    const key = foldKey(projectHere(), dataset.k);
    const folded = loadSettings().folded || [];
    saveSettings({ folded: folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key] });
    actions.redraw();
  },
});

// ---- moving a block by its handle, with a mouse, finger or the arrow keys ----

let held = null; // { el, y, timer }

const colsNow = () => $$('.cols .col').map((col) => $$('.bk', col).map((el) => el.dataset.block));

document.addEventListener('pointerdown', (ev) => {
  const grip = ev.target.closest?.('.grip');
  if (!grip || ev.button) return;
  ev.preventDefault(); // or it would start selecting text
  grip.focus({ preventScroll: true });
  const el = grip.closest('.bk');
  el.classList.add('held');
  document.documentElement.setPointerCapture(ev.pointerId);
  // Near the top or bottom of the window, the page moves along.
  const timer = setInterval(() => {
    const edge = 70;
    if (held.y < edge) scrollBy(0, -9);
    else if (held.y > innerHeight - edge) scrollBy(0, 9);
  }, 16);
  held = { el, y: ev.clientY, timer };
});

document.addEventListener('pointermove', (ev) => {
  if (!held) return;
  held.y = ev.clientY;
  const away = (el) => {
    const r = el.getBoundingClientRect();
    return Math.max(r.left - ev.clientX, 0, ev.clientX - r.right) + Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom);
  };
  const [col] = $$('.cols .col').sort((a, b) => away(a) - away(b));
  if (!col || !held.el.isConnected) return;
  const next = $$('.bk', col).find((el) => {
    if (el === held.el) return false;
    const r = el.getBoundingClientRect();
    return ev.clientY < r.top + r.height / 2;
  }) || null;
  if (held.el.parentNode !== col || held.el.nextElementSibling !== next) col.insertBefore(held.el, next);
});

function letGo(keep) {
  if (!held) return;
  const { el, timer } = held;
  clearInterval(timer);
  held = null;
  el.classList.remove('held');
  // The page may have been redrawn meanwhile, by another device's changes.
  if (keep && el.isConnected) moveBlock(el.dataset.block, colsNow());
  else actions.redraw();
}
document.addEventListener('pointerup', () => letGo(true));
document.addEventListener('pointercancel', () => letGo(false));

document.addEventListener('keydown', (ev) => {
  const grip = ev.target.closest?.('.grip');
  if (!grip) return;
  if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') actions.shiftblock({ dataset: { k: grip.dataset.k, step: ev.key === 'ArrowUp' ? '-1' : '1' } });
  else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') sideways(grip.dataset.k, ev.key === 'ArrowLeft' ? 0 : 1);
  else return;
  ev.preventDefault();
});

// Pressing "Make this line a task" must not take the cursor out of the notepad.
document.addEventListener('pointerdown', (ev) => {
  if (ev.target.closest?.('.line2')) ev.preventDefault();
});
