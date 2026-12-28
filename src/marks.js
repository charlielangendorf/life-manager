// Bold, italic and underline in notepads. The writing itself stays plain text,
// and next to it goes a list of which parts are marked: [from, to, 'b'].
// So nothing that's stored is ever used as HTML, and search, exports and
// "Make this line a task" only ever see the text.
import { esc } from './utils.js';

const KINDS = ['b', 'i', 'u'];
const TAG = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u' };
const BLOCK = /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE)$/;

// The HTML of each line.
export function linesHtml(text, marks) {
  const on = (Array.isArray(marks) ? marks : []).filter((m) => Array.isArray(m) && KINDS.includes(m[2]));
  let next = 0;
  return text.split('\n').map((line) => {
    const from = next;
    const to = from + line.length;
    next = to + 1;
    const edges = [...new Set([from, to, ...on.flatMap(([a, b]) => [a, b]).filter((x) => x > from && x < to)])].sort((a, b) => a - b);
    return edges.slice(1).map((end, n) => KINDS
      .filter((k) => on.some(([a, b, kind]) => kind === k && a <= edges[n] && b >= end))
      .reduce((html, k) => `<${k}>${html}</${k}>`, esc(text.slice(edges[n], end)))).join('');
  });
}

export const padHtml = (text, marks) => (text ? linesHtml(text, marks).map((line) => `<div>${line || '<br>'}</div>`).join('') : '');

function kindsIn({ nodeName, style }, around) {
  const on = new Set(around);
  if (TAG[nodeName]) on.add(TAG[nodeName]);
  const set = (k, yes) => (yes ? on.add(k) : on.delete(k));
  if (style?.fontWeight) set('b', style.fontWeight === 'bold' || style.fontWeight >= 600);
  if (style?.fontStyle) set('i', style.fontStyle !== 'normal');
  if ((style?.textDecorationLine || style?.textDecoration || '').includes('underline')) on.add('u');
  return [...on];
}

// Read back what a browser has made of a notepad while someone typed in it:
// loose text, <div>s and <br>s. `spots` are places in it, as [node, offset];
// `at` says where in the text they are.
export function readPad(root, spots = []) {
  let text = '';
  let begun = false; // there's a line at all
  let due = false;   // whatever comes next starts a new line
  const marks = [];
  const last = {};
  const at = spots.map(() => 0);
  const spot = (node, offset, place) => spots.forEach(([n, o], i) => { if (n === node && (offset === null || o === offset)) at[i] = place(o); });
  const here = () => text.length + (due ? 1 : 0);
  const start = () => {
    if (due) text += '\n';
    due = false;
    begun = true;
  };
  const endLine = () => {
    start();
    due = true;
  };
  const add = (part, kinds) => {
    start();
    const from = text.length;
    text += part;
    for (const k of kinds) {
      if (last[k]?.[1] === from) last[k][1] = text.length;
      else marks.push(last[k] = [from, text.length, k]);
    }
  };
  const walk = (node, around) => {
    if (node.nodeType === 3) {
      const base = here();
      spot(node, null, (o) => base + o);
      node.data.replace(/\u00a0/g, ' ').split('\n').forEach((part, n) => {
        if (n) endLine();
        if (part) add(part, around);
      });
      return;
    }
    if (node.nodeName === 'BR') {
      endLine();
      return;
    }
    const block = node !== root && BLOCK.test(node.nodeName);
    if (block && begun) due = true;
    const kinds = kindsIn(node, around);
    const kids = [...node.childNodes];
    kids.forEach((kid, n) => {
      spot(node, n, here);
      walk(kid, kinds);
    });
    // A <br> at the very end only holds the line open; it doesn't start another.
    spot(node, kids.length, () => here() - (kids.at(-1)?.nodeName === 'BR' ? 1 : 0));
    if (block && begun) due = true;
  };
  walk(root, []);
  return { text, marks, at };
}

// The marks that are left, and where, once text[from, to) is taken out.
export const cutMarks = (marks, from, to) => marks
  .map(([a, b, k]) => [a, b].map((x) => (x <= from ? x : Math.max(from, x - (to - from)))).concat(k))
  .filter(([a, b]) => a < b);

// Just text[from, to) with its marks.
export const slicePad = ({ text, marks }, from, to) => ({
  text: text.slice(from, to),
  marks: marks.map(([a, b, k]) => [Math.max(a, from) - from, Math.min(b, to) - from, k]).filter(([a, b]) => a < b),
});
