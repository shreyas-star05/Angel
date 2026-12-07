// Smart order: puts open tasks in the best sequence using priority, deadline and time needed.
//
// Rule, in plain words:
//  1. Never pick a task now if doing it would make another task (one that can still be on time) miss its deadline.
//  2. Among the tasks that pass rule 1, pick the highest score:
//       score = priority weight (High 3, Medium 2, Low 1)
//             x urgency (rises as the time left before "start by" shrinks; a task with no deadline counts as mildly urgent)
//             x a small bonus for quick tasks.
// Time is counted only inside "my day" hours (default 9 AM to 9 PM), so nights are not treated as work time.

import { fmtWhenPhrase, fmtTime, fmtDur, endOfDay } from './util.js';

const MIN = 60000;
export const WEIGHT = { high: 3, med: 2, low: 1 };
export const PRI_LABEL = { high: 'High', med: 'Medium', low: 'Low' };
const H = 240; // urgency scale in working minutes: urgency halves when "start by" is 4 working hours away
const UNDATED = 0.12; // urgency of a task with no deadline (about the same as one due in 2-3 days)

export function calendar(dayStart = 540, dayEnd = 1260) {
  dayStart = Math.round(Number(dayStart));
  dayEnd = Math.round(Number(dayEnd));
  if (!(dayStart >= 0 && dayEnd <= 1439 && dayEnd - dayStart >= 60)) { dayStart = 540; dayEnd = 1260; }
  const dayLen = dayEnd - dayStart;

  const windowOf = (ms) => {
    const s = new Date(ms); s.setHours(Math.floor(dayStart / 60), dayStart % 60, 0, 0);
    const e = new Date(ms); e.setHours(Math.floor(dayEnd / 60), dayEnd % 60, 0, 0);
    return [s.getTime(), e.getTime()];
  };
  const shiftDay = (ms, n) => { const d = new Date(ms); d.setDate(d.getDate() + n); d.setHours(12, 0, 0, 0); return d.getTime(); };

  /** Earliest working moment at or after ms. */
  function nextWork(ms) {
    for (let i = 0; i < 800; i++) {
      const [s, e] = windowOf(ms);
      if (ms < s) return s;
      if (ms < e) return ms;
      ms = windowOf(shiftDay(ms, 1))[0];
    }
    return ms;
  }

  /** Latest working moment at or before ms. */
  function prevWork(ms) {
    for (let i = 0; i < 800; i++) {
      const [s, e] = windowOf(ms);
      if (ms > e) return e;
      if (ms > s) return ms;
      ms = windowOf(shiftDay(ms, -1))[1];
    }
    return ms;
  }

  function addWork(ms, minutes) {
    let t = nextWork(ms), left = minutes * MIN;
    for (let i = 0; i < 4000 && left > 0; i++) {
      const [, e] = windowOf(t);
      const room = e - t;
      if (left <= room) return t + left;
      left -= room;
      t = nextWork(e);
    }
    return t;
  }

  function subWork(ms, minutes) {
    let t = prevWork(ms), left = minutes * MIN;
    for (let i = 0; i < 4000 && left > 0; i++) {
      const [s] = windowOf(t);
      const room = t - s;
      if (left <= room) return t - left;
      left -= room;
      t = prevWork(s);
    }
    return t;
  }

  /** Working minutes between a and b (negative real minutes if b is before a). */
  function workBetween(a, b) {
    if (b <= a) return (b - a) / MIN;
    let total = 0, t = a;
    for (let i = 0; i < 1500 && t < b; i++) {
      const [s, e] = windowOf(t);
      const lo = Math.max(t, s), hi = Math.min(b, e);
      if (hi > lo) total += hi - lo;
      const d = new Date(t); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); t = d.getTime();
    }
    return total / MIN;
  }

  return { dayStart, dayEnd, dayLen, windowOf, nextWork, prevWork, addWork, subWork, workBetween };
}

function scoreOf(x, W) {
  const urgency = x.dated ? 1 / (1 + Math.max(x.D - x.p - W, 0) / H) : UNDATED;
  const quick = 1 + 0.25 * (1 - Math.min(x.p, 120) / 120);
  return x.w * urgency * quick;
}

function eddFits(list, W) {
  const sorted = [...list].sort((a, b) => a.D - b.D);
  let T = W;
  for (const x of sorted) { T += x.p; if (T > x.D + 0.01) return false; }
  return true;
}

/**
 * tasks: [{ id, title, done, priority: 'high'|'med'|'low', duration (min), due (ms|null), dueHasTime }]
 * Returns { items: ordered plan items, top, totals }
 */
export function plan(tasks, now = Date.now(), opts = {}) {
  const cal = calendar(opts.dayStart, opts.dayEnd);
  const t0 = cal.nextWork(now);
  const pool = tasks.filter((t) => !t.done).map((t) => {
    const p = Math.max(5, Math.round(Number(t.duration) || opts.defaultDuration || 30));
    const dated = t.due != null && !Number.isNaN(Number(t.due));
    return { task: t, p, w: WEIGHT[t.priority] || 2, dated, D: dated ? cal.workBetween(t0, Number(t.due)) : Infinity };
  });

  const order = [];
  let W = 0;
  let R = pool.slice();
  while (R.length) {
    const byScore = R.map((x) => ({ x, s: scoreOf(x, W) }))
      .sort((a, b) => b.s - a.s || a.x.D - b.x.D || (a.x.task.createdAt || 0) - (b.x.task.createdAt || 0))
      .map((o) => o.x);
    const onTrack = R.filter((x) => x.dated && W + x.p <= x.D + 0.01);
    let chosen = null;
    let guarded = false;
    if (eddFits(onTrack, W)) {
      for (const c of byScore) {
        if (eddFits(onTrack.filter((x) => x !== c), W + c.p)) { chosen = c; break; }
        guarded = true;
      }
    }
    if (!chosen) chosen = byScore[0];
    chosen.slackAtPick = chosen.dated ? chosen.D - chosen.p - W : null;
    chosen.guarded = guarded && chosen !== byScore[0];
    chosen.W = W;
    order.push(chosen);
    W += chosen.p;
    R = R.filter((x) => x !== chosen);
  }

  const items = order.map((x, i) => {
    const t = x.task;
    const start = cal.addWork(t0, x.W);
    const end = cal.addWork(t0, x.W + x.p);
    const due = x.dated ? Number(t.due) : null;
    const overdue = x.dated && due < now;
    const late = x.dated && !overdue && end > due + MIN;
    const latestStart = x.dated ? cal.subWork(due, x.p) : null;
    const item = {
      id: t.id, task: t, rank: i + 1, start, end, minutes: x.p,
      due, overdue, late, lateBy: late ? Math.round((end - due) / MIN) : 0,
      latestStart, slack: x.slackAtPick, guarded: x.guarded,
    };
    item.status = overdue ? 'overdue' : late ? 'late' : !x.dated ? 'nodue'
      : (latestStart - start < 30 * MIN ? 'tight' : 'ok');
    item.reason = reasonFor(item, now);
    return item;
  });

  // Today's load: work due by the end of today vs working time left today.
  const [, todayEnd] = cal.windowOf(now);
  const haveToday = Math.max(0, cal.workBetween(Math.max(now, t0), todayEnd));
  const eod = endOfDay(now);
  const dueToday = items.filter((it) => it.due != null && it.due <= eod);
  const needToday = dueToday.reduce((s, it) => s + it.minutes, 0);
  const totals = {
    open: items.length,
    minutes: items.reduce((s, it) => s + it.minutes, 0),
    overdue: items.filter((it) => it.overdue).length,
    late: items.filter((it) => it.late).length,
    dueToday: dueToday.length,
    needToday,
    haveToday: Math.round(haveToday),
    overloaded: needToday > haveToday + 1 && dueToday.length > 0,
  };
  return { items, top: items[0] || null, totals, cal, t0 };
}

export function reasonFor(it, now = Date.now()) {
  const t = it.task;
  const when = it.due != null ? fmtWhenPhrase(it.due, t.dueHasTime !== false, now) : '';
  const dur = fmtDur(it.minutes);
  if (it.overdue) return 'Overdue tasks come first. Finish it now, or edit the deadline if plans changed.';
  if (it.late) return `Due ${when}. It needs ${dur}, so it will run ${fmtDur(it.lateBy)} late. Start as soon as you can.`;
  if (it.due != null && it.slack != null && it.slack <= 120) {
    const by = it.latestStart <= Math.max(now, it.start) ? 'now' : `by ${fmtTime(it.latestStart)}`;
    return `Due ${when} and needs ${dur}. Start ${by} to finish on time.`;
  }
  if (it.guarded && it.due != null) return `Due ${when}. Doing it now keeps every deadline on time.`;
  if (t.priority === 'high' && it.minutes <= 20) return `High priority and quick: just ${dur}.`;
  if (t.priority === 'high') return it.due != null ? `High priority, due ${when}.` : 'High priority, no deadline.';
  if (it.minutes <= 15) return `Quick win: just ${dur}.`;
  if (it.due != null) return `Next deadline: ${when}.`;
  return 'Next in line.';
}
