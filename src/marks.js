// Bold, italic and underline in notepads. The writing itself stays plain text,
// and next to it goes a list of which parts are marked: [from, to, 'b'].
// So nothing that's stored is ever used as HTML, and search, exports and
// "Make this line a task" only ever see the text. A bullet is a line that starts
// with "- ", with two more spaces in front for each step further in.
import { esc } from './utils.js';

const KINDS = ['b', 'i', 'u'];
const TAG = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u' };
const BLOCK = /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE)$/;
const BULLET = /^(\s*)[-*•](?:\s+|$)/;
export const hasBullets = (text) => text.split('\n').some((line) => BULLET.test(line));

// Each line's HTML, and how far in it is if it's a bullet (-1 if it isn't).
function linesOf(text, marks) {
  const on = (Array.isArray(marks) ? marks : []).filter((m) => Array.isArray(m) && KINDS.includes(m[2]));
  let next = 0;
  return text.split('\n').map((line) => {
    const [start, spaces] = BULLET.exec(line) || ['', null];
    const from = next + start.length;
    const to = next + line.length;
    next = to + 1;
    const edges = [...new Set([from, to, ...on.flatMap(([a, b]) => [a, b]).filter((x) => x > from && x < to)])].sort((a, b) => a - b);
    const html = edges.slice(1).map((end, n) => KINDS
      .filter((k) => on.some(([a, b, kind]) => kind === k && a <= edges[n] && b >= end))
      .reduce((inner, k) => `<${k}>${inner}</${k}>`, esc(text.slice(edges[n], end)))).join('');
    return { html, depth: spaces === null ? -1 : Math.floor(spaces.length / 2) };
  });
}

export function padHtml(text, marks) {
  if (!text) return '';
  let out = '';
  let open = 0; // lists we're inside
  const go = (n) => {
    for (; open > n; open -= 1) out += '</ul>';
    for (; open < n; open += 1) out += '<ul>';
  };
  for (const { html, depth } of linesOf(text, marks)) {
    go(depth < 0 ? 0 : Math.min(depth, open) + 1);
    out += depth < 0 ? `<div>${html || '<br>'}</div>` : `<li>${html || '<br>'}</li>`;
  }
  go(0);
  return out;
}

// The same for putting into a line that's there already.
export const pieceHtml = (text, marks) => (text.includes('\n') || hasBullets(text) ? padHtml(text, marks) : linesOf(text, marks)[0].html);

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
// loose text, <div>s, <br>s and lists. `spots` are places in it, as [node, offset];
// `at` says where in the text they are.
export function readPad(root, spots = []) {
  let text = '';
  let begun = false; // there's a line at all
  let due = false;   // whatever comes next starts a new line
  let fresh = false; // a bullet has just begun, with nothing in it yet
  const marks = [];
  const last = {};
  const at = spots.map(() => 0);
  const spot = (node, offset, place) => spots.forEach(([n, o], i) => { if (n === node && (offset === null || o === offset)) at[i] = place(o); });
  const here = () => text.length + (due ? 1 : 0);
  const start = () => {
    if (due) text += '\n';
    due = false;
    fresh = false;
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
  const walk = (node, around, depth) => {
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
    if (block && begun && !fresh) due = true;
    if (node.nodeName === 'LI') {
      start();
      text += `${'  '.repeat(Math.max(0, depth - 1))}- `;
      fresh = true;
    }
    const inner = depth + (/^[UO]L$/.test(node.nodeName) ? 1 : 0);
    const kinds = kindsIn(node, around);
    const kids = [...node.childNodes];
    kids.forEach((kid, n) => {
      spot(node, n, here);
      walk(kid, kinds, inner);
    });
    // A <br> at the very end only holds the line open; it doesn't start another.
    spot(node, kids.length, () => here() - (kids.at(-1)?.nodeName === 'BR' ? 1 : 0));
    if (block && begun) due = true;
  };
  walk(root, [], 0);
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
