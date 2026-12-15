// Smart order: puts open tasks in the best sequence, the way a good personal assistant would.
// No AI and no internet: ten rules from time-management research, each one a switch in Settings
// (all on by default). See RULES below for what each one does.
//
// The core, in plain words:
//  1. Deadline pressure: never pick a task now if doing it would make another task (one that can still
//     be on time) miss its deadline. Time is counted only inside "my day" hours.
//  2. Among the tasks that pass rule 1, pick the highest score:
//       priority weight x urgency (rises as "start by" gets close) x the bonuses of the rules that are on.

import { fmtWhenPhrase, fmtTime, fmtDur, endOfDay } from './util.js';

const MIN = 60000;
export const WEIGHT = { high: 3, med: 2, low: 1 };
const WEIGHT_IMPORTANT = { high: 6, med: 2.5, low: 1 };
export const PRI_LABEL = { high: 'High', med: 'Medium', low: 'Low' };
const H = 240; // urgency scale in working minutes: urgency halves when "start by" is 4 working hours away
const UNDATED = 0.12; // urgency of a task with no deadline (about the same as one due in 2-3 days)

export const BUFFER = 1.2; // realistic time: +20%
export const TRAVEL = 10; // minutes kept free before and after a fixed appointment
export const BLOCK = 50; // focus block, then a break
export const BREAK = 10;
export const FOCUS_CAP = 240; // daily limit of focus work, in minutes
export const QUICK = 5; // a quick win takes this many minutes or less

/** The ten rules, in the order they appear in Settings. */
export const RULES = [
  { id: 'deadline', name: 'Deadline pressure', what: 'Works out a "start by" time for each task and never lets a task slip that could still be done on time.' },
  { id: 'importance', name: 'Importance first', what: 'High-priority tasks go ahead of tasks that are only urgent.' },
  { id: 'buffer', name: 'Realistic time', what: 'Adds 20% to every time estimate, because our own estimates run short.' },
  { id: 'fixed', name: 'Fixed appointments', what: 'Tasks marked "at a fixed time" stay at that time, with 10 minutes free before and after. Other tasks fill around them.' },
  { id: 'lunch', name: 'Protected lunch', what: 'Keeps your lunch time free of tasks.' },
  { id: 'energy', name: 'Energy match', what: 'Focus tasks go in your peak hours, light ones in the afternoon dip.' },
  { id: 'quick', name: 'Quick wins together', what: 'Tasks of 5 minutes or less go in one batch, best right after lunch.' },
  { id: 'blocks', name: 'Focus blocks with breaks', what: '50 minutes of work, then a 10-minute break.' },
  { id: 'limit', name: 'Daily limit', what: 'At most 4 hours of focus work a day. Extra focus work waits for the next day.' },
  { id: 'batch', name: 'Batch by type', what: 'Calls go together, errands become one trip, screen work is grouped.' },
];
export const DEFAULT_RULES = Object.fromEntries(RULES.map((r) => [r.id, true]));

export function rulesOf(opts = {}) {
  return { ...DEFAULT_RULES, ...(opts.rules || {}) };
}

// ---------------------------------------------------------------- what kind of task is it?

const FOCUS_WORDS = /\b(write|writing|draft|study|studies|learn|revise|revision|prepare|prep|design|plan|planning|analy[sz]e|analysis|report|code|coding|debug|review|presentation|deck|slides|assignment|exam|research|read|reading|essay|thesis|proposal|budget|accounts|config|build|practice|practise|homework|project)\b/i;
const LIGHT_WORDS = /\b(call|ring|phone|email|e-mail|mail|reply|message|text|whatsapp|pay|buy|book|order|clean|wash|tidy|send|pick ?up|drop|collect|water|feed|recharge|renew|print|post|courier|groceries|grocery|shop|shopping)\b/i;

/** "focus" (needs a clear head), "light" (easy), or "normal". A guess from the words and the time needed. */
export function energyOf(t) {
  const text = `${t.title || ''} ${t.notes || ''}`;
  const d = Number(t.duration) || 30;
  if (FOCUS_WORDS.test(text) || d >= 60) return d <= 10 ? 'light' : 'focus';
  if (LIGHT_WORDS.test(text) || d <= 15) return 'light';
  return 'normal';
}

const TYPE_RULES = [
  ['call', /\b(call|ring|phone|talk to|speak to|video call|meet(ing)? with)\b/i],
  ['errand', /\b(buy|pick ?up|drop|collect|bank|atm|post office|courier|market|shop|shopping|groceries|grocery|pharmacy|chemist|petrol|tailor|repair|return)\b/i],
  ['message', /\b(email|e-mail|mail|reply|message|text|whatsapp|send)\b/i],
  ['screen', /\b(write|draft|code|design|slides|deck|report|excel|sheet|form|online|laptop|computer|pc|book (a|the)? ?(ticket|table|slot))\b/i],
];

/** call, errand, message, screen or other: tasks of one type go together when "Batch by type" is on. */
export function typeOf(t) {
  const text = `${t.title || ''} ${t.notes || ''}`;
  for (const [type, re] of TYPE_RULES) if (re.test(text)) return type;
  return 'other';
}

// ---------------------------------------------------------------- the working calendar

/**
 * Working time: "my day" hours, minus lunch (when protected) and minus blocked spans (fixed appointments
 * with travel time). blocks: [[startMs, endMs], ...].
 */
export function calendar(dayStart = 540, dayEnd = 1260, extra = {}) {
  dayStart = Math.round(Number(dayStart));
  dayEnd = Math.round(Number(dayEnd));
  if (!(dayStart >= 0 && dayEnd <= 1439 && dayEnd - dayStart >= 60)) { dayStart = 540; dayEnd = 1260; }
  const dayLen = dayEnd - dayStart;
  let lunch = Array.isArray(extra.lunch) ? extra.lunch.map(Number) : null;
  if (lunch && !(lunch[1] > lunch[0] && lunch[0] >= dayStart && lunch[1] <= dayEnd && lunch[1] - lunch[0] <= 180)) lunch = null;
  const blocks = (extra.blocks || []).filter((b) => b[1] > b[0]).sort((a, b) => a[0] - b[0]);

  const at = (ms, minute) => { const d = new Date(ms); d.setHours(Math.floor(minute / 60), minute % 60, 0, 0); return d.getTime(); };
  const windowOf = (ms) => [at(ms, dayStart), at(ms, dayEnd)];
  const shiftDay = (ms, n) => { const d = new Date(ms); d.setDate(d.getDate() + n); d.setHours(12, 0, 0, 0); return d.getTime(); };

  /** The working spans of the day holding ms, in order. */
  function segmentsOf(ms) {
    let segs = [windowOf(ms)];
    const cut = (s, e) => {
      const out = [];
      for (const [a, b] of segs) {
        if (e <= a || s >= b) { out.push([a, b]); continue; }
        if (s > a) out.push([a, s]);
        if (e < b) out.push([e, b]);
      }
      segs = out;
    };
    if (lunch) cut(at(ms, lunch[0]), at(ms, lunch[1]));
    const [ds, de] = windowOf(ms);
    for (const [s, e] of blocks) if (e > ds && s < de) cut(s, e);
    return segs.filter(([a, b]) => b > a);
  }

  /** Earliest working moment at or after ms. */
  function nextWork(ms) {
    for (let i = 0; i < 800; i++) {
      for (const [s, e] of segmentsOf(ms)) {
        if (ms < s) return s;
        if (ms < e) return ms;
      }
      ms = windowOf(shiftDay(ms, 1))[0];
    }
    return ms;
  }

  /** Latest working moment at or before ms. */
  function prevWork(ms) {
    for (let i = 0; i < 800; i++) {
      const segs = segmentsOf(ms);
      for (let k = segs.length - 1; k >= 0; k--) {
        const [s, e] = segs[k];
        if (ms > e) return e;
        if (ms > s) return ms;
      }
      ms = windowOf(shiftDay(ms, -1))[1];
    }
    return ms;
  }

  function segAt(t) { return segmentsOf(t).find(([s, e]) => t >= s && t < e) || null; }

  function addWork(ms, minutes) {
    let t = nextWork(ms), left = minutes * MIN;
    for (let i = 0; i < 6000 && left > 0; i++) {
      const seg = segAt(t);
      if (!seg) { t = nextWork(t + 1); continue; }
      const room = seg[1] - t;
      if (left <= room) return t + left;
      left -= room;
      t = nextWork(seg[1]);
    }
    return t;
  }

  function subWork(ms, minutes) {
    let t = prevWork(ms), left = minutes * MIN;
    for (let i = 0; i < 6000 && left > 0; i++) {
      const seg = segmentsOf(t).find(([s, e]) => t > s && t <= e);
      if (!seg) { t = prevWork(t - 1); continue; }
      const room = t - seg[0];
      if (left <= room) return t - left;
      left -= room;
      t = prevWork(seg[0]);
    }
    return t;
  }

  /** Working minutes between a and b (negative real minutes if b is before a). */
  function workBetween(a, b) {
    if (b <= a) return (b - a) / MIN;
    let total = 0, t = a;
    for (let i = 0; i < 1500 && t < b; i++) {
      for (const [s, e] of segmentsOf(t)) {
        const lo = Math.max(t, s), hi = Math.min(b, e);
        if (hi > lo) total += hi - lo;
      }
      const d = new Date(t); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); t = d.getTime();
    }
    return total / MIN;
  }

  return { dayStart, dayEnd, dayLen, lunch, windowOf, segmentsOf, nextWork, prevWork, addWork, subWork, workBetween };
}

// ---------------------------------------------------------------- choosing the order

function eddFits(list, W) {
  const sorted = [...list].sort((a, b) => a.D - b.D);
  let T = W;
  for (const x of sorted) { T += x.p; if (T > x.D + 0.01) return false; }
  return true;
}

const minuteOfDay = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/**
 * tasks: [{ id, title, done, priority: 'high'|'med'|'low', duration (min), due (ms|null), dueHasTime, fixed }]
 * opts: { dayStart, dayEnd, defaultDuration, rules: {id: bool}, lunchStart, lunchEnd, peak: 'morning'|'evening' }
 * Returns { items: ordered plan items, top, totals, cal, t0 }
 */
export function plan(tasks, now = Date.now(), opts = {}) {
  const R = rulesOf(opts);
  const lunchStart = Number(opts.lunchStart ?? 780);
  const lunchEnd = Number(opts.lunchEnd ?? 825);
  const open = tasks.filter((t) => !t.done);
  const durOf = (t) => Math.max(5, Math.round(Number(t.duration) || opts.defaultDuration || 30));

  // Fixed appointments keep their own time; they become blocked spans for everything else.
  const isFixed = (t) => R.fixed && t.fixed && t.due != null && t.dueHasTime !== false && Number(t.due) + durOf(t) * MIN > now;
  const fixed = open.filter(isFixed);
  const blocks = fixed.map((t) => [Number(t.due) - TRAVEL * MIN, Number(t.due) + (durOf(t) + TRAVEL) * MIN]);
  const cal = calendar(opts.dayStart, opts.dayEnd, { lunch: R.lunch ? [lunchStart, lunchEnd] : null, blocks });
  const t0 = cal.nextWork(now);
  const weights = R.importance ? WEIGHT_IMPORTANT : WEIGHT;

  const pool = open.filter((t) => !isFixed(t)).map((t) => {
    const base = durOf(t);
    const p = R.buffer ? Math.round(base * BUFFER) : base;
    const dated = t.due != null && !Number.isNaN(Number(t.due));
    return {
      task: t, base, p, w: weights[t.priority] || weights.med, dated,
      D: dated ? cal.workBetween(t0, Number(t.due)) : Infinity,
      energy: energyOf(t), type: typeOf(t), quick: base <= QUICK,
    };
  });

  const peakFrom = opts.peak === 'evening' ? 16 * 60 : cal.dayStart;
  const peakTo = opts.peak === 'evening' ? cal.dayEnd : (R.lunch ? lunchStart : 13 * 60);
  const inPeak = (m) => m >= peakFrom && m < peakTo;
  const inDip = (m) => m >= 14 * 60 && m < 16 * 60;
  const afterLunch = (m) => R.lunch && m >= lunchEnd && m < lunchEnd + 45;

  // A start that lands exactly on the end of a working span begins at the next working moment.
  const startAt = (w) => cal.nextWork(cal.addWork(t0, w));
  const order = [];
  const focusByDay = {};
  let W = 0; // working minutes from t0, breaks included
  let sinceBreak = 0;
  let prev = null;
  let rest = pool.slice();

  while (rest.length) {
    let slot = startAt(W);
    const m = minuteOfDay(slot);
    const day = dayKey(slot);
    const focusToday = focusByDay[day] || 0;

    const scoreOf = (x) => {
      const urgency = !R.deadline ? (x.dated ? 0.5 : UNDATED) : x.dated ? 1 / (1 + Math.max(x.D - x.p - W, 0) / H) : UNDATED;
      let s = x.w * urgency * (1 + 0.25 * (1 - Math.min(x.p, 120) / 120));
      if (R.energy) {
        if (x.energy === 'focus' && inPeak(m)) s *= 1.35;
        if (x.energy === 'focus' && inDip(m)) s *= 0.75;
        if (x.energy === 'light' && inDip(m)) s *= 1.25;
      }
      if (R.quick && x.quick) {
        if (prev && prev.quick) s *= 3;
        if (afterLunch(m)) s *= 1.6;
      }
      if (R.batch && prev && x.type !== 'other' && x.type === prev.type) s *= 1.4;
      if (R.limit && x.energy === 'focus' && focusToday + x.p > FOCUS_CAP) s *= 0.15;
      return s;
    };

    const byScore = rest.map((x) => ({ x, s: scoreOf(x) }))
      .sort((a, b) => b.s - a.s || a.x.D - b.x.D || (a.x.task.createdAt || 0) - (b.x.task.createdAt || 0))
      .map((o) => o.x);
    const onTrack = R.deadline ? rest.filter((x) => x.dated && W + x.p <= x.D + 0.01) : [];
    let chosen = null;
    let guarded = false;
    if (R.deadline && eddFits(onTrack, W)) {
      for (const c of byScore) {
        if (eddFits(onTrack.filter((x) => x !== c), W + c.p)) { chosen = c; break; }
        guarded = true;
      }
    }
    if (!chosen) chosen = byScore[0];

    // Daily limit: if only over-the-limit focus work is left today, it starts tomorrow (unless a deadline needs it now).
    let movedToTomorrow = false;
    if (R.limit && chosen.energy === 'focus' && focusToday + chosen.p > FOCUS_CAP && focusToday > 0) {
      const tomorrow = cal.nextWork(cal.windowOf(slot)[1] + MIN);
      const wait = cal.workBetween(t0, tomorrow) - W;
      const slackOk = !chosen.dated || W + wait + chosen.p <= chosen.D + 0.01;
      if (slackOk && wait > 0) { W += wait; sinceBreak = 0; movedToTomorrow = true; slot = startAt(W); }
    }

    // Focus blocks: a 10-minute break before a task that would run past 50 minutes of work.
    let breakBefore = false;
    if (R.blocks && sinceBreak > 0 && sinceBreak + chosen.p > BLOCK) { W += BREAK; sinceBreak = 0; breakBefore = true; }

    chosen.slackAtPick = chosen.dated ? chosen.D - chosen.p - W : null;
    chosen.guarded = guarded && chosen !== byScore[0];
    chosen.W = W;
    chosen.breakBefore = breakBefore;
    chosen.movedToTomorrow = movedToTomorrow;
    const startDay = dayKey(startAt(W));
    if (chosen.energy === 'focus') focusByDay[startDay] = (focusByDay[startDay] || 0) + chosen.p;
    order.push(chosen);
    W += chosen.p;
    sinceBreak += chosen.p;
    if (R.blocks && sinceBreak >= BLOCK) { W += BREAK; sinceBreak = 0; }
    prev = chosen;
    rest = rest.filter((x) => x !== chosen);
  }

  let items = order.map((x) => {
    const t = x.task;
    const start = startAt(x.W);
    const end = cal.addWork(start, x.p);
    const due = x.dated ? Number(t.due) : null;
    const overdue = x.dated && due < now;
    const late = x.dated && !overdue && end > due + MIN;
    const latestStart = x.dated ? cal.subWork(due, x.p) : null;
    const item = {
      id: t.id, task: t, start, end, minutes: x.p, planned: x.base,
      due, overdue, late, lateBy: late ? Math.round((end - due) / MIN) : 0,
      latestStart, slack: x.slackAtPick, guarded: x.guarded, fixed: false,
      energy: x.energy, type: x.type, breakBefore: x.breakBefore, movedToTomorrow: x.movedToTomorrow,
    };
    item.status = overdue ? 'overdue' : late ? 'late' : !x.dated ? 'nodue'
      : (latestStart - start < 30 * MIN ? 'tight' : 'ok');
    item.reason = reasonFor(item, now, R);
    return item;
  });

  // Fixed appointments join the plan at their own time.
  for (const t of fixed) {
    const p = durOf(t);
    const start = Number(t.due);
    const it = {
      id: t.id, task: t, start, end: start + p * MIN, minutes: p, planned: p,
      due: start, overdue: false, late: false, lateBy: 0, latestStart: start, slack: null, guarded: false, fixed: true,
      energy: energyOf(t), type: typeOf(t), breakBefore: false, movedToTomorrow: false, status: 'fixed',
    };
    it.reason = reasonFor(it, now, R);
    items.push(it);
  }
  // Overdue tasks stay at the top; everything else in time order.
  items = items.filter((it) => it.overdue).concat(items.filter((it) => !it.overdue).sort((a, b) => a.start - b.start));
  items.forEach((it, i) => { it.rank = i + 1; });

  // Today's load: work due by the end of today vs working time left today, and focus work vs the daily limit.
  const [, todayEnd] = cal.windowOf(now);
  const haveToday = Math.max(0, cal.workBetween(Math.max(now, t0), todayEnd));
  const eod = endOfDay(now);
  const dueToday = items.filter((it) => !it.fixed && it.due != null && it.due <= eod);
  const needToday = dueToday.reduce((s, it) => s + it.minutes, 0);
  const focusDueToday = dueToday.filter((it) => it.energy === 'focus').reduce((s, it) => s + it.minutes, 0);
  const totals = {
    open: items.length,
    minutes: items.reduce((s, it) => s + it.minutes, 0),
    overdue: items.filter((it) => it.overdue).length,
    late: items.filter((it) => it.late).length,
    dueToday: dueToday.length,
    needToday,
    haveToday: Math.round(haveToday),
    focusDueToday,
    overloaded: dueToday.length > 0 && (needToday > haveToday + 1 || (R.limit && focusDueToday > FOCUS_CAP && dueToday.length > 1)),
  };
  return { items, top: items[0] || null, totals, cal, t0, rules: R };
}

export function reasonFor(it, now = Date.now(), R = DEFAULT_RULES) {
  const t = it.task;
  const when = it.due != null ? fmtWhenPhrase(it.due, t.dueHasTime !== false, now) : '';
  const dur = fmtDur(it.minutes);
  if (it.fixed) return `Fixed at ${fmtTime(it.start)}. Angel keeps 10 minutes free before and after it.`;
  if (it.overdue) return 'Overdue tasks come first. Finish it now, or edit the deadline if plans changed.';
  if (it.late) return `Due ${when}. It needs ${dur}, so it will run ${fmtDur(it.lateBy)} late. Start as soon as you can.`;
  if (it.due != null && it.slack != null && it.slack <= 120 && R.deadline) {
    const by = it.latestStart <= Math.max(now, it.start) ? 'now' : `by ${fmtTime(it.latestStart)}`;
    return `Due ${when} and needs ${dur}. Start ${by} to finish on time.`;
  }
  if (it.movedToTomorrow) return 'Today already has 4 hours of focus work, so this waits for tomorrow.';
  if (it.guarded && it.due != null) return `Due ${when}. Doing it now keeps every deadline on time.`;
  if (R.energy && it.energy === 'focus' && t.priority === 'high') return 'Your most important focus task, placed in your best hours.';
  if (t.priority === 'high' && it.minutes <= 20) return `High priority and quick: just ${dur}.`;
  if (t.priority === 'high') return it.due != null ? `High priority, due ${when}.` : 'High priority, no deadline.';
  if (R.quick && it.planned <= QUICK) return `Quick win: just ${fmtDur(it.planned)}, batched with the other small ones.`;
  if (R.batch && it.type === 'call') return 'Grouped with your other calls.';
  if (R.batch && it.type === 'errand') return 'Grouped with your other errands, so it\'s one trip.';
  if (it.minutes <= 15) return `Quick win: just ${dur}.`;
  if (it.due != null) return `Next deadline: ${when}.`;
  return 'Next in line.';
}

// ---------------------------------------------------------------- fixing overloaded days

/**
 * When today's deadlines don't fit: which tasks to move to tomorrow. Keeps the most important ones today
 * and moves the lowest priority, then the longest, until the rest fits (and, with the daily limit on,
 * until focus work is under 4 hours). Returns [{ task, newDue }].
 */
export function overloadFix(tasks, now = Date.now(), opts = {}) {
  const p = plan(tasks, now, opts);
  if (!p.totals.overloaded) return [];
  const R = p.rules;
  let have = p.totals.haveToday;
  const dueToday = p.items.filter((it) => !it.fixed && !it.overdue && it.due != null && it.due <= endOfDay(now));
  const keepFirst = [...dueToday].sort((a, b) => (WEIGHT[b.task.priority] || 2) - (WEIGHT[a.task.priority] || 2) || a.minutes - b.minutes);
  const keep = [];
  const move = [];
  let focus = 0;
  for (const it of keepFirst) {
    const fits = it.minutes <= have && (!R.limit || it.energy !== 'focus' || focus + it.minutes <= FOCUS_CAP);
    if (fits || keep.length === 0) {
      keep.push(it);
      have -= it.minutes;
      if (it.energy === 'focus') focus += it.minutes;
    } else {
      move.push(it);
    }
  }
  return move.map((it) => {
    const d = new Date(it.due);
    d.setDate(d.getDate() + 1);
    return { task: it.task, newDue: d.getTime() };
  });
}

// ---------------------------------------------------------------- breaking big tasks down

/**
 * Splits a big task into parts of about 50 minutes (a focus block each), keeping its priority and deadline.
 * Returns the new parts (without ids), or [] when the task is too small to split.
 */
export function breakDown(task) {
  const d = Math.round(Number(task.duration) || 0);
  if (d < 60) return [];
  const n = Math.min(8, Math.ceil(d / BLOCK));
  const each = Math.max(5, Math.round(d / n / 5) * 5);
  return Array.from({ length: n }, (_, i) => ({
    title: `${task.title} (part ${i + 1} of ${n})`,
    notes: task.notes || '',
    priority: task.priority || 'med',
    duration: i === n - 1 ? Math.max(5, d - each * (n - 1)) : each,
    due: task.due ?? null,
    dueHasTime: task.due != null ? task.dueHasTime !== false : false,
  }));
}
