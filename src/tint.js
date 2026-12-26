// The colors to choose from when an event is open.
import { $, HUES, actions, act } from './ui.js';
import { esc, shortDay } from './utils.js';
import { repeats } from './plan.js';
import { googleTimes } from './google.js';
import { colorOf, picks, pickColor, savePicks } from './colors.js';

let open = null; // { p, again, every, before, picked }

// `p` is one time an event happens: { e, start }.
export function tintPicker(p) {
  const again = p.e.google ? googleTimes(p.e) > 1 : repeats(p.e);
  open = { p, again, every: true, before: picks() };
  return `<div class="tint">${inside()}</div>`;
}

function inside() {
  const { p, again, every } = open;
  const now = colorOf(p);
  const scope = (on, label) => `<button type="button" class="chip ${every === on ? 'on' : ''}" data-do="tintscope" data-n="${Number(on)}" aria-pressed="${every === on}">${label}</button>`;
  return `<p class="sub">Color</p>
    <div class="hues" role="group" aria-label="Color">${HUES.map((label, n) => `<button type="button" class="k${n}" data-do="tint" data-n="${n}" aria-label="${label}" title="${label}" aria-pressed="${now === n}"><span class="pdot"></span></button>`).join('')}</div>
    <div class="opts">${again ? scope(true, 'Every time') + scope(false, `Only ${esc(shortDay(p.start))}`) : ''}<button type="button" class="lnk" data-do="untint" ${now === null ? 'hidden' : ''}>Usual color</button></div>`;
}

function redraw(button) {
  const { do: does, n } = button.dataset;
  $('.tint').innerHTML = inside();
  const same = $(n === undefined ? '.tint .chip, .tint .hues button' : `.tint [data-do="${does}"][data-n="${n}"]`);
  same?.focus();
}

// Always worked out from how things were when this opened, so that switching
// between "every time" and "only this one" leaves nothing behind.
function save() {
  act('', () => savePicks(pickColor(open.before, open.p, open.picked, open.every)));
}

Object.assign(actions, {
  tint(button) {
    open.picked = Number(button.dataset.n);
    save();
    redraw(button);
  },
  untint(button) {
    open.picked = null;
    save();
    redraw(button);
  },
  tintscope(button) {
    open.every = button.dataset.n === '1';
    if (open.picked !== undefined) save();
    redraw(button);
  },
});
