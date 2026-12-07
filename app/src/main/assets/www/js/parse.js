// Understands a typed or spoken task, e.g.
//   "Submit report by Friday 5pm high priority takes 2 hours"
//   "remind me to call mom kal shaam 6 baje"
// Dates come from chrono-node (MIT, github.com/wanasit/chrono); the rest is simple rules.

import * as chrono from '../vendor/chrono.js';

const refOf = (ctx) => (ctx.refDate instanceof Date ? ctx.refDate : (ctx.reference && ctx.reference.instant) || new Date());

const parser = chrono.casual.clone();
parser.parsers.unshift({
  pattern: () => /\bday after tomorrow\b/i,
  extract: (ctx) => {
    const d = new Date(refOf(ctx).getTime());
    d.setDate(d.getDate() + 2);
    return { day: d.getDate(), month: d.getMonth() + 1, year: d.getFullYear() };
  },
});
parser.parsers.push({
  // "on the 12th", "12th" -> next 12th of a month (this month if still ahead)
  pattern: () => /\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i,
  extract: (ctx, m) => {
    const day = Number(m[1]);
    if (!(day >= 1 && day <= 31)) return null;
    const ref = refOf(ctx);
    let y = ref.getFullYear(), mo = ref.getMonth();
    if (day < ref.getDate()) { mo += 1; if (mo > 11) { mo = 0; y += 1; } }
    return { day, month: mo + 1, year: y };
  },
});

const WORDNUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, 'forty-five': 45, fortyfive: 45, ninety: 90 };
const NUM = '(\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty[- ]?five|forty|ninety)';
const toNum = (s) => (/^\d/.test(s) ? parseFloat(s) : WORDNUM[s.toLowerCase().replace(/\s+/g, ' ')] ?? NaN);

/** Hindi/Marathi words people often mix in, turned into English the date parser knows. */
export function normalise(text) {
  return String(text || '')
    .replace(/\bparso(n)?\b/gi, 'day after tomorrow')
    .replace(/\baaj\b/gi, 'today')
    .replace(/\bkal\b/gi, 'tomorrow')
    .replace(/\bsubah\b/gi, 'morning')
    .replace(/\bdopahar\b/gi, 'afternoon')
    .replace(/\bsha+m\b/gi, 'evening')
    .replace(/\braat\b/gi, 'night')
    .replace(/\b(\d{1,2})(?:[:.](\d{2}))?\s*baje\b/gi, (_, h, m) => `at ${h}${m ? ':' + m : ''}`)
    .replace(/\s+/g, ' ')
    .trim();
}

function findDurations(text) {
  const out = [];
  const add = (index, length, minutes) => { if (minutes > 0 && minutes <= 24 * 60) out.push({ index, length, minutes }); };
  let m;
  const words = [
    [/\b(?:an|one) hour and a half\b|\bone and a half hours?\b/gi, 90],
    [/\bhalf an? hour\b/gi, 30],
    [/\bquarter of an hour\b/gi, 15],
  ];
  for (const [re, v] of words) while ((m = re.exec(text))) add(m.index, m[0].length, v);
  const re = new RegExp(`\\b${NUM}\\s*(h|hrs?|hours?)\\b(?:\\s*(?:and\\s*)?(\\d+)\\s*(?:m|mins?|minutes?)\\b)?|\\b${NUM}\\s*(m|mins?|minutes?)\\b`, 'gi');
  while ((m = re.exec(text))) {
    if (out.some((o) => m.index >= o.index && m.index < o.index + o.length)) continue;
    let minutes;
    if (m[2]) minutes = toNum(m[1]) * 60 + (m[3] ? Number(m[3]) : 0);
    else minutes = toNum(m[4]);
    if (Number.isFinite(minutes)) add(m.index, m[0].length, Math.round(minutes));
  }
  return out.sort((a, b) => a.index - b.index);
}

const PART_OF_DAY = [[/\bmorning\b/i, 9, 0], [/\bnoon\b|\bmidday\b/i, 12, 0], [/\bafternoon\b/i, 14, 0], [/\bevening\b/i, 18, 0], [/\btonight\b|\bnight\b/i, 21, 0]];

/** All dates/times mentioned in a text. */
export function findDates(text, now = new Date()) {
  const norm = normalise(text);
  let results = [];
  try { results = parser.parse(norm, now, { forwardDate: true }); } catch (e) { results = []; }
  return results.map((r) => toDue(r)).filter(Boolean);
}

function toDue(r) {
  const d = r.start.date();
  if (Number.isNaN(d.getTime())) return null;
  let hasTime = r.start.isCertain('hour');
  // "at 4" with no am/pm almost always means the afternoon for a to-do.
  if (hasTime && !r.start.isCertain('meridiem') && d.getHours() >= 1 && d.getHours() <= 7 && !/\bmorning\b|\bam\b|a\.m\./i.test(r.text)) {
    d.setHours(d.getHours() + 12);
  }
  if (!hasTime) {
    const part = PART_OF_DAY.find(([re]) => re.test(r.text));
    if (part) { d.setHours(part[1], part[2], 0, 0); hasTime = true; }
    else d.setHours(23, 59, 59, 0);
  }
  return { text: r.text, index: r.index, length: r.text.length, due: d.getTime(), hasTime };
}

const PRIORITY = [
  ['high', /\b(?:high|top|highest)\s+priority\b|\bpriority\s+(?:is\s+)?high\b|\bp1\b|!!!|\b(?:urgent(?:ly)?|asap|very important)\b|\bimportant\s*[.!]*$/i],
  ['low', /\blow\s+priority\b|\bpriority\s+(?:is\s+)?low\b|\bp3\b|\bnot urgent\b|\bwhenever\b|\bsomeday\b/i],
  ['med', /\b(?:medium|normal|mid)\s+priority\b|\bpriority\s+(?:is\s+)?(?:medium|normal)\b|\bp2\b/i],
];
const ALARM = /\b(?:remind me(?:\s+to)?|set (?:an? )?(?:alarm|reminder)(?:\s+(?:to|for))?|alarm(?:\s+(?:to|for))?|wake me(?:\s+up)?)\b/i;
const LEAD = /(?:\b(?:by|before|due|on|at|until|till|deadline|for|from)\s+)+$/i;
const DUR_LEAD = /(?:\b(?:it\s+)?(?:will\s+)?(?:takes?|taking|needs?|for|about|around|approx(?:imately)?|duration(?:\s+of)?|roughly|~)\s*)+$/i;

/**
 * Returns { title, priority?, duration?, due?, dueHasTime?, alarm?, tokens: [{type,label}] }.
 * Anything not mentioned is left undefined, so the form keeps its own values.
 */
export function parseTask(input, now = new Date()) {
  let text = normalise(input);
  const cut = []; // [start, end] spans to remove from the title
  const res = { tokens: [] };

  for (const [level, re] of PRIORITY) {
    const m = re.exec(text);
    if (m) { res.priority = level; cut.push([m.index, m.index + m[0].length]); break; }
  }

  const am = ALARM.exec(text);
  if (am) { res.alarm = true; cut.push([am.index, am.index + am[0].length]); }

  for (const d of findDurations(text)) {
    const before = text.slice(0, d.index);
    if (/\b(?:in|within|after)\s+$/i.test(before)) continue; // "in 2 hours" is a time, not a duration
    if (res.duration == null) {
      res.duration = d.minutes;
      const lead = DUR_LEAD.exec(before);
      cut.push([lead ? lead.index : d.index, d.index + d.length]);
    }
  }

  // Blank out what we already used so the date parser does not read "2 hours" as a time.
  let masked = text;
  for (const [a, b] of cut) masked = masked.slice(0, a) + ' '.repeat(b - a) + masked.slice(b);
  let found = [];
  try { found = parser.parse(masked, now, { forwardDate: true }); } catch (e) { found = []; }
  const first = found.map(toDue).find(Boolean);
  if (first) {
    res.due = first.due;
    res.dueHasTime = first.hasTime;
    const lead = LEAD.exec(masked.slice(0, first.index));
    cut.push([lead ? lead.index : first.index, first.index + first.length]);
  }

  // Title = what is left.
  const keep = new Array(text.length).fill(true);
  for (const [a, b] of cut) for (let i = a; i < b; i++) keep[i] = false;
  let title = [...text].filter((_, i) => keep[i]).join('');
  title = title.replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[\s,.;:!?\-–]+|[\s,;:\-–]+$/g, '')
    .replace(/^(?:to|and|that|please)\s+/i, '')
    .replace(/\s+(?:and|to|at|by|on|for|with|the)$/i, '')
    .trim();
  if (!title) title = String(input || '').trim();
  res.title = title ? title[0].toUpperCase() + title.slice(1) : '';

  if (res.due != null) res.tokens.push({ type: 'due', value: res.due, hasTime: res.dueHasTime });
  if (res.priority) res.tokens.push({ type: 'priority', value: res.priority });
  if (res.duration != null) res.tokens.push({ type: 'duration', value: res.duration });
  if (res.alarm) res.tokens.push({ type: 'alarm', value: true });
  return res;
}
