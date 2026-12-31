// A project's own page: blocks in two columns. They can only be moved, renamed
// or removed after pressing Edit, so nothing gets in the way the rest of the time.
import { store, loadSettings, saveSettings } from '../store.js';
import { esc, clock, todayKey, daysBetween, fullDay, shortDay } from '../utils.js';
import { dayOf, doneSince, isOpen, isPast, inProject, projectNames, slug } from '../plan.js';
import { datesOf } from '../blocks.js';
import { stepsOf, isStale } from '../ahead.js';
import {
  $, $$, ICON, actions, row, doneFold, addPlus, addSpot, noteRow, linkRow, projectClass, projectHere, sectionsOf, tasksTitle, entryOf, isAway,
} from '../ui.js';
import { MORE, colsOf, canCopy, moveBlock, sideways } from '../projects.js';
import { sortable } from '../drag.js';
import { padBox } from '../pad.js';
import { goalCard, laterFold, byDay } from './plan.js';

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

// One line for adding, made to look like the "Add project" line.
const slim = (id, attrs, hint, more = '') => `<form class="slim" ${attrs}><b aria-hidden="true">+</b><label class="sr" for="${id}">${hint}</label><input id="${id}" placeholder="${hint}" autocomplete="off" enterkeyhint="done">${more}</form>`;

// The day can be typed along with the name, or picked. The boxes for picking
// stay out of the way until someone is adding one.
const newDate = slim('newdate', 'data-form="date"', 'Add a date', `<input type="date" id="newday" min="${todayKey()}" aria-label="Day"><button class="lnk">Add</button>`);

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
  const heads = sectionsOf(name);
  const known = new Set(heads.map((s) => s.id));
  // With a Dates block on the page, that's where events go, unless they were
  // put under a heading.
  const dated = colsOf(name).flat().includes('dates');
  const later = items.filter((e) => isStale(e));
  const open = items.filter((e) => isOpen(e) && !isPast(e) && !later.includes(e)
    && !(dated && e.type === 'event' && dayOf(e) && !known.has(e.extra?.section))).sort(byDay);
  const under = (id) => open.filter((e) => (known.has(e.extra?.section) ? e.extra.section : '') === id);
  const into = `data-into="${esc(name)}"`;
  // With only one there's no need to say which is next.
  const steps = stepsOf(items, name);
  const lines = (list) => (list.length ? `<ul>${list.map((e) => row(e, { tag: false, next: steps.length > 1 && e === steps[0] })).join('')}</ul>` : '');
  const finished = doneSince(items, '');
  const over = finished.length > 0 && !later.length && !isAway(name);

  const paper = {
    note: (e) => ({
      title: e.title,
      name: true,
      side: `<button type="button" class="lnk line2" data-do="linetotask" data-k="${esc(e.id)}">Make this line a task</button>`,
      body: padBox(e),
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
    later,
    done: finished,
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
          body: lines(list) + addSpot(key),
        };
      }
      const e = store.get(key);
      if (e) return paper[e.type](e);
      if (key === 'tasks') {
        const list = under('');
        return {
          title: tasksTitle(name),
          name: true,
          count: list.length || '',
          attrs: into,
          side: addPlus({ at: 'here', project: name }, 'Add a task', { main: true }),
          body: (lines(list) || (open.length ? '' : none(`Nothing open.${over ? ` <button type="button" class="lnk" data-do="putaway" data-k="${esc(name)}">Put this project away</button>` : ''}`))) + addSpot('here'),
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
        return { title: 'Dates', count: list.length || '', body: `${list.length ? `<ul>${list.map(dateRow).join('')}</ul>` : none('Deadlines in this project show up here by themselves. Dates you add also go on your calendar.')}${newDate}` };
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
  // Folding the only thing there is would leave an empty page.
  if (alone) return `<section class="bk day" data-block="${esc(key)}" ${b.attrs || ''}><h2 class="head">${title}${b.side || ''}</h2>${b.body}</section>`;
  const folded = isFolded(name, key);
  return `<section class="bk day" data-block="${esc(key)}" ${b.attrs || ''}><h2 class="head"><button type="button" class="shut" data-do="foldblock" data-k="${esc(key)}" aria-expanded="${!folded}">${title}${ICON.chevron}</button>${folded ? `<span>${b.count || ''}</span>` : b.side || ''}</h2>${folded ? '' : b.body}</section>`;
}

const chip = (k, label) => `<button type="button" class="chip" data-do="addblock" data-k="${k}">${label}</button>`;

export function project(slugged) {
  const name = projectNames(store.entities).find((n) => slug(n) === slugged);
  if (!name) return '<h1>Projects</h1><p class="note">There’s no project with that name.</p>';
  const { mine, later, done, block } = read(name);
  const cols = colsOf(name);
  const flat = cols.flat();
  const alone = flat.length === 1;
  const two = editing || (cols[0].length > 0 && cols[1].length > 0);
  const column = (col, n) => (two || col.length ? `<div class="col" data-col-n="${n}">${col.map((key) => draw(name, key, block(key), { alone, first: key === flat[0], last: key === flat.at(-1) })).join('')}</div>` : '');
  const bar = `<div class="editbar"><span>Add</span>${chip('heading', 'Heading')}${chip('note', 'Notepad')}${chip('checklist', 'Checklist')}${flat.includes('links') ? '' : chip('links', 'Links')}${flat.includes('dates') ? '' : chip('dates', 'Dates')}
    <span class="btns">${canCopy(name) ? '<button type="button" class="lnk" data-do="copylayout">Copy a layout</button>' : ''}<button type="button" class="lnk" data-do="editproject" data-k="${esc(name)}">Name, color or delete</button></span></div>`;
  const { away } = entryOf(name)?.extra || {};
  return `<div class="ptop"><div class="named"><button type="button" data-do="recolor" data-k="${esc(name)}" aria-label="Change its color" title="Change its color"><span class="pdot ${projectClass(name)}"></span></button><h1>${esc(name)}</h1></div><button type="button" class="${editing ? 'stampbtn' : 'lnk'}" data-do="editpage">${editing ? 'Done' : 'Edit'}</button></div>
    ${editing ? bar : ''}${away ? none(`Put away ${esc(shortDay(away))}. <button type="button" class="lnk" data-do="wakeproject" data-k="${esc(name)}">Bring it back</button>`) : ''}
    ${editing ? '' : mine.filter((e) => e.type === 'goal').map((g) => goalCard(g, 'Goal: ')).join('')}
    <div class="cols ${two ? 'two' : ''} ${editing ? 'moving' : ''}">${cols.map(column).join('')}</div>
    ${alone && !editing ? none('<button type="button" class="lnk" data-do="editpage">Add headings, notes, links, dates or a checklist</button>') : ''}
    ${editing ? '' : laterFold(later, { tag: false }) + doneFold(done, { tag: false })}`;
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

sortable({
  grab: '.tools .grip',
  item: '.bk',
  lists: '.cols .col',
  done: (el) => moveBlock(el.dataset.block, $$('.cols .col').map((col) => $$('.bk', col).map((bk) => bk.dataset.block))),
});

document.addEventListener('keydown', (ev) => {
  const grip = ev.target.closest?.('.tools .grip');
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
