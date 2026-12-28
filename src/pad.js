// The notepad's writing box: ⌘B, ⌘I and ⌘U, and copying between notepads.
import { store } from './store.js';
import { esc } from './utils.js';
import { padHtml, linesHtml, readPad, slicePad } from './marks.js';

const COMMAND = { b: 'bold', i: 'italic', u: 'underline' };
const OWN = 'application/x-life-manager'; // how a copied piece keeps its marks
const mac = /Mac|iP/.test(navigator.platform);

export const padBox = (e) => `<div class="pad" id="note-${esc(e.id)}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${esc(e.title)}" data-save="note" data-note="${esc(e.id)}" data-hint="Write anything. It saves as you go." ${e.notes ? '' : 'data-blank'}>${padHtml(e.notes || '', e.extra?.marks)}</div>`;

// What a change to a notepad's writing is, for store.update.
export function padPatch(id, { text, marks }) {
  const { marks: old, ...extra } = store.get(id)?.extra || {};
  return { notes: text, extra: marks.length ? { ...extra, marks } : extra };
}

export function savePad(pad, dropped) {
  const now = readSpots(pad);
  if (dropped) fillPad(pad, now, now.at[1]); // it may have come with looks of its own
  pad.toggleAttribute('data-blank', !now.text);
  store.update(pad.dataset.note, padPatch(pad.dataset.note, now), { quiet: true });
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
  let left = at;
  let line = pad.firstChild;
  while (line?.nextSibling && left > line.textContent.length) {
    left -= line.textContent.length + 1;
    line = line.nextSibling;
  }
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
  const command = COMMAND[ev.key.toLowerCase()];
  if (!command || !(mac ? ev.metaKey : ev.ctrlKey) || ev.altKey || ev.shiftKey || !padOf(ev)) return;
  ev.preventDefault();
  document.execCommand(command);
});

function copy(ev) {
  const pad = padOf(ev);
  if (!pad) return;
  const now = readSpots(pad);
  const piece = slicePad(now, ...now.at);
  if (!piece.text) return;
  ev.preventDefault();
  ev.clipboardData.setData('text/plain', piece.text);
  ev.clipboardData.setData('text/html', linesHtml(piece.text, piece.marks).join('<br>'));
  ev.clipboardData.setData(OWN, JSON.stringify(piece));
  if (ev.type === 'cut') document.execCommand('delete');
}
document.addEventListener('copy', copy);
document.addEventListener('cut', copy);

// Anything from elsewhere comes in as plain text.
document.addEventListener('paste', (ev) => {
  if (!padOf(ev)) return;
  ev.preventDefault();
  let own = null;
  try { own = JSON.parse(ev.clipboardData.getData(OWN)); } catch { /* not from a notepad */ }
  if (typeof own?.text === 'string' && own.marks?.length) {
    document.execCommand('insertHTML', false, linesHtml(own.text, own.marks).join('<br>'));
    return;
  }
  const text = ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
  if (text) document.execCommand('insertText', false, text);
});
