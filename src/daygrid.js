// Where a day's things go in the week view: whole-day ones along the top, timed
// ones in the grid by the hour. Works on what onDay() gives.
import { timeOf } from './utils.js';
import { whenOf, spanOf } from './plan.js';

const hours = (time) => Number(time.slice(0, 2)) + Number(time.slice(3)) / 60;
const SHORTEST = 0.5; // enough room for one line; also used when there's no end time

export function layDay(list) {
  const whole = [];
  const timed = [];
  for (const p of list) {
    const { e, day, start } = p;
    const time = timeOf(whenOf(e));
    const end = e.google?.end;
    const long = end ? new Date(end) - new Date(e.date) >= 864e5 : spanOf(e) > 0;
    // A deadline goes along the top too: it's a limit, not a time to be somewhere.
    if (!time || long || p.due) {
      whole.push(p);
      continue;
    }
    const carried = start < day; // began last night
    let from = carried ? 0 : hours(time);
    let to = from + SHORTEST;
    if (end) to = end.slice(0, 10) > day ? 24 : hours(timeOf(end));
    to = Math.min(24, Math.max(to, from + SHORTEST));
    from = Math.min(from, to - SHORTEST);
    timed.push({ p, from, to, carried });
  }
  return { whole, timed: sideBySide(timed) };
}

// Things at the same time share the width: `col` is the place, `of` how many.
function sideBySide(blocks) {
  let group = [];
  let until = 0;
  const settle = () => {
    const of = Math.max(0, ...group.map((b) => b.col + 1));
    for (const b of group) b.of = of;
  };
  blocks.sort((a, b) => a.from - b.from || b.to - a.to);
  for (const b of blocks) {
    if (b.from >= until) {
      settle();
      group = [];
      until = 0;
    }
    const taken = group.filter((g) => g.to > b.from).map((g) => g.col);
    b.col = 0;
    while (taken.includes(b.col)) b.col += 1;
    group.push(b);
    until = Math.max(until, b.to);
  }
  settle();
  return blocks;
}

// The hours worth showing: the usual day, stretched to fit what's planned.
export function hoursShown(days) {
  const all = days.flatMap((d) => d.timed);
  return [
    Math.min(8, ...all.filter((b) => !b.carried).map((b) => Math.floor(b.from))),
    Math.max(20, ...all.map((b) => Math.ceil(b.to))),
  ];
}
