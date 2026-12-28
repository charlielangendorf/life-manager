// The notepad's writing box: ⌘B, ⌘I and ⌘U, bullets, and copying between notepads.
import { store } from './store.js';
import { esc } from './utils.js';
import { padHtml, pieceHtml, hasBullets, readPad, slicePad } from './marks.js';

const COMMAND = { b: 'bold', i: 'italic', u: 'underline' };
const OWN = 'application/x-life-manager'; // how a copied piece keeps its marks
const mac = /Mac|iP/.test(navigator.platform);

export const padBox = (e) => `<div class="pad" id="note-${esc(e.id)}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${esc(e.title)}" data-save="note" data-note="${esc(e.id)}" data-hint="Write anything. It saves as you go." ${e.notes ? '' : 'data-blank'}>${padHtml(e.notes || '', e.extra?.marks)}</div>`;

// What a change to a notepad's writing is, for store.update.
export function padPatch(id, { text, marks }) {
  const { marks: old, ...extra } = store.get(id)?.extra || {};
  return { notes: text, extra: marks.length ? { ...extra, marks } : extra };
}

export function savePad(pad, { inputType, data } = {}) {
  if (inputType === 'insertText' && data?.includes(' ')) startList(pad);
  const now = readSpots(pad);
  if (inputType === 'insertFromDrop') fillPad(pad, now, now.at[1]); // it may have come with looks of its own
  pad.toggleAttribute('data-blank', !now.text);
  store.update(pad.dataset.note, padPatch(pad.dataset.note, now), { quiet: true });
}

// The line up to the cursor, if there's a cursor and nothing selected.
function lineSoFar(pad) {
  const { text, at: [from, to] } = readSpots(pad);
  return from === to ? text.slice(from && text.lastIndexOf('\n', from - 1) + 1, from) : null;
}

// Typing "- " at the start of a line makes it a bullet.
function startList(pad) {
  const chosen = getSelection();
  const { anchorNode: node, anchorOffset: at } = chosen;
  const line = lineSoFar(pad) || '';
  const from = at - line.length;
  if (node?.nodeType !== 3 || from < 0 || !/^[-*•] /.test(line)) return;
  if (node.parentElement.closest('.pad li')) return;
  chosen.setBaseAndExtent(node, from, node, from + 2);
  if (!document.execCommand('delete')) {
    chosen.collapse(node, at);
    return;
  }
  document.execCommand('insertUnorderedList');
  // Dictation can bring the whole line at once: carry on after it, not before.
  const { anchorNode: now } = chosen;
  if (now?.nodeType === 3) chosen.collapse(now, Math.min(now.length, line.length - 2));
}

// The writing, and in `at` where the selection starts and ends in it.
export function readSpots(pad) {
  const chosen = getSelection();
  const range = chosen.rangeCount ? chosen.getRangeAt(0) : null;
  return readPad(pad, range && pad.contains(range.commonAncestorContainer)
    ? [[range.startContainer, range.startOffset], [range.endContainer, range.endOffset]] : [[pad, 0], [pad, 0]]);
}

// Replace what's in the box and put the cursor back.
export function fillPad(pad, { text, marks }, at) {
  pad.innerHTML = padHtml(text, marks);
  pad.toggleAttribute('data-blank', !text);
  // padHtml makes one <div> or <li> for each line, in order.
  const above = text.slice(0, at).split('\n').length - 1;
  const line = pad.querySelectorAll('div, li')[above];
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const hidden = line ? text.split('\n')[above].length - line.textContent.length : 0; // a bullet's "- "
  let left = Math.max(0, at - (at ? start : 0) - hidden);
  const texts = document.createTreeWalker(line || pad, NodeFilter.SHOW_TEXT);
  let node = texts.nextNode();
  while (node && left > node.length) {
    left -= node.length;
    node = texts.nextNode();
  }
  getSelection().collapse(node || line || pad, node ? left : 0);
}

// Redrawing the page would throw away the box someone is writing in, so it's
// kept and put in place of the new one. Returns what to do after the redraw.
export function keepPad(pad) {
  if (!pad?.matches('.pad')) return () => {};
  const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
  return () => {
    const fresh = document.getElementById(pad.id);
    if (!fresh) return;
    fresh.replaceWith(pad);
    pad.focus({ preventScroll: true });
    if (pad.contains(anchorNode) && pad.contains(focusNode)) getSelection().setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  };
}

const padOf = (ev) => ev.target.closest?.('.pad[contenteditable]');

document.addEventListener('keydown', (ev) => {
  const pad = padOf(ev);
  if (!pad || ev.altKey || ev.isComposing) return;
  const held = mac ? ev.metaKey : ev.ctrlKey;
  let command = held && !ev.shiftKey && COMMAND[ev.key.toLowerCase()];
  const { anchorNode: node } = getSelection();
  const li = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.pad li');
  if (li && !ev.metaKey && !ev.ctrlKey) {
    const nested = li.parentElement.parentElement.closest('.pad ul');
    // Tab moves a bullet in, under the one above it, and Shift+Tab back out.
    if (ev.key === 'Tab' && (ev.shiftKey ? nested : li.previousElementSibling)) command = ev.shiftKey ? 'outdent' : 'indent';
    // Backspace at the start takes the bullet away, not the line break.
    if (ev.key === 'Backspace' && /^\s*- $/.test(lineSoFar(pad) || '')) command = 'outdent';
  }
  if (!command) return;
  ev.preventDefault();
  document.execCommand(command);
});

function copy(ev) {
  const pad = padOf(ev);
  if (!pad) return;
  const now = readSpots(pad);
  let [from, to] = now.at;
  if (from === to) return;
  // Copying from the start of a bullet to a later line takes that bullet along.
  const start = from && now.text.lastIndexOf('\n', from - 1) + 1;
  if (now.text.slice(from, to).includes('\n') && /^\s*- $/.test(now.text.slice(start, from))) from = start;
  const piece = slicePad(now, from, to);
  ev.preventDefault();
  ev.clipboardData.setData('text/plain', piece.text);
  ev.clipboardData.setData('text/html', pieceHtml(piece.text, piece.marks));
  ev.clipboardData.setData(OWN, JSON.stringify(piece));
  if (ev.type === 'cut') document.execCommand('delete');
}
document.addEventListener('copy', copy);
document.addEventListener('cut', copy);

// Anything from elsewhere comes in as plain text, but a list stays one.
document.addEventListener('paste', (ev) => {
  if (!padOf(ev)) return;
  ev.preventDefault();
  let own = null;
  try { own = JSON.parse(ev.clipboardData.getData(OWN)); } catch { /* not from a notepad */ }
  const piece = typeof own?.text === 'string' ? own : { text: ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n') };
  if (!piece.text) return;
  if (piece.marks?.length || hasBullets(piece.text)) document.execCommand('insertHTML', false, pieceHtml(piece.text, piece.marks));
  else document.execCommand('insertText', false, piece.text);
});
