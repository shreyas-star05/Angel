// Offline summary of a voice note or any text. Runs fully on the phone, no AI service.
// Key points: a small TextRank (Mihalcea & Tarau, 2004) picks the sentences most connected to the rest.
// To-dos: sentences with action words ("need to", "call", "send", "karna hai"...), turned into ready-to-add tasks.
// Dates: every date or time mentioned, with the sentence it came from.

import { findDates, parseTask } from './parse.js';

const STOP = new Set(`a about above after again against all also am an and any are aren't as at be because been before being below
between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further get got
had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in
into is isn't it it's its itself just let's like me more most mustn't my myself no nor not now of off on once only or other ought our ours
ourselves out over own really same shan't she she'd she'll she's should shouldn't so some such than that that's the their theirs them
themselves then there there's these they they'd they'll they're they've this those through to too under until up very was wasn't we we'd
we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's will with won't would wouldn't
you you'd you'll you're you've your yours yourself yourselves um uh hmm okay ok yeah yes yep actually basically literally maybe thing things
stuff kind sort know mean gonna wanna gotta going go went one two also lot lots much many well right said say says tell told see think want
need needs make made today tomorrow yesterday time day week haan han nahi nahin toh to matlab ki ka ke ko hai hain tha thi na yaar acha accha
achha bhai bas aur bhi kya kuch woh wo yeh ye mein main hum next last first remind reminder please every around almost sure`.split(/\s+/));

const FILLER_START = /^(?:(?:so|and|but|okay|ok|um+|uh+|hmm+|also|then|well|like|yeah|right|anyway|basically|actually|now)[\s,]+)+/i;
const CUES = /\b(?:need to|needs to|have to|has to|got to|gotta|must|should|remember to|don'?t forget|do not forget|make sure|to-?do|let['’]s|let us|we['’]ll|we will|i['’]ll|i will|i am going to|i['’]?m going to|gonna|plan(?:ning)? to|follow up|remind me|karna hai|karni hai|karne hai|lena hai|leni hai|dena hai|bhejna hai|jana hai|yaad se)\b/i;
const VERB_START = /^(?:please\s+)?(?:call|buy|send|email|mail|book|pay|submit|finish|complete|prepare|review|check|schedule|meet|pick up|drop|clean|fix|order|reply|text|message|bring|take|write|read|study|practi[cs]e|plan|update|share|print|renew|cancel|collect|visit|return|apply|register|confirm|ask|tell|remind|get|start|organi[sz]e|arrange|transfer|deposit|file|upload|install|clear|wash|cook|sell|contact|ping|follow up)\b/i;
const CUE_STRIP = [
  /^(?:i|we|you)?\s*(?:really\s+|also\s+|still\s+)?(?:need to|needs to|have to|has to|got to|gotta|must|should|will|'ll|am going to|'m going to|are going to|is going to|plan(?:ning)? to|want to|wanna)\s+/i,
  /^(?:remember to|don'?t forget to|do not forget to|make sure to|make sure (?:that )?(?:i|we|you)\s+|make sure|let['’]s|let us|please)\s+/i,
  /^(?:i|we)['’]ll\s+/i,
];

const stem = (w) => {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
};

export function tokens(s) {
  return (String(s).toLowerCase().match(/[\p{L}\p{N}']+/gu) || [])
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
    .map(stem);
}

const words = (s) => (String(s).trim().match(/\S+/g) || []).length;

function tidy(s) {
  let t = String(s).replace(/\s+/g, ' ').trim().replace(FILLER_START, '').trim();
  if (!t) return '';
  t = t[0].toUpperCase() + t.slice(1);
  if (!/[.!?…]$/.test(t)) t += '.';
  return t;
}

/** Sentences from punctuation; for unpunctuated speech, from the recogniser's pieces or natural breaks. */
export function splitSentences(text, segments) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const n = words(t);
  const marks = (t.match(/[.!?](?:\s|$)/g) || []).length;
  let parts;
  if (marks >= Math.max(1, n / 45)) {
    parts = t.split(/(?<=[.!?])\s+/);
  } else if (segments && segments.length > 1) {
    parts = segments.slice();
  } else {
    parts = t.split(/\s+(?=\b(?:and then|after that|also|so|but|because|then|next|okay|anyway|plus|finally|lastly|first|second)\b)/i);
  }
  // keep sentences readable: merge tiny bits, split very long ones
  const out = [];
  for (let p of parts) {
    p = p.trim();
    if (!p) continue;
    if (out.length && words(p) < 4 && !/[.!?]$/.test(out[out.length - 1])) { out[out.length - 1] += ' ' + p; continue; }
    if (words(p) > 40) {
      const w = p.split(/\s+/);
      for (let i = 0; i < w.length; i += 24) out.push(w.slice(i, i + 24).join(' '));
      continue;
    }
    out.push(p);
  }
  return out.filter((s) => words(s) >= 2);
}

function textRank(sents) {
  const toks = sents.map((s) => new Set(tokens(s)));
  const n = sents.length;
  const W = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let common = 0;
      for (const w of toks[i]) if (toks[j].has(w)) common++;
      if (!common) continue;
      const sim = common / (Math.log(toks[i].size + 1) + Math.log(toks[j].size + 1));
      W[i][j] = W[j][i] = sim;
    }
  }
  const out = W.map((row) => row.reduce((a, b) => a + b, 0));
  let score = new Array(n).fill(1);
  for (let it = 0; it < 40; it++) {
    const next = new Array(n).fill(0.15);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) if (W[j][i] && out[j]) next[i] += 0.85 * (W[j][i] / out[j]) * score[j];
    }
    score = next;
  }
  return { score, toks };
}

const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let c = 0;
  for (const x of a) if (b.has(x)) c++;
  return c / (a.size + b.size - c);
};

function actionFrom(sentence, now) {
  let s = String(sentence).trim().replace(FILLER_START, '').replace(/[.!?…]+$/, '').trim();
  // "Riya will handle testing" -> "Riya: handle testing"
  const owner = /^([A-Z][a-z]+)\s+(?:will|is going to|has to|needs to|should|must)\s+(.+)$/.exec(s);
  if (owner && !/^(?:I|We|You|It|They|He|She|This|That|There|Overall|Everyone|Someone)$/.test(owner[1])) {
    const parsed = parseTask(owner[2], now);
    return { text: tidy(sentence), title: `${owner[1]}: ${parsed.title.charAt(0).toLowerCase()}${parsed.title.slice(1)}`, due: parsed.due ?? null, dueHasTime: !!parsed.dueHasTime, priority: parsed.priority || null, duration: parsed.duration ?? null };
  }
  if (!(CUES.test(s) || VERB_START.test(s))) return null;
  // Start at the cue if it sits mid-sentence: "tomorrow I need to call the bank" -> "call the bank tomorrow"
  const cue = /\b(?:need to|needs to|have to|has to|got to|gotta|must|should|remember to|don'?t forget to|do not forget to|make sure to|plan(?:ning)? to|going to|gonna|let['’]s|i['’]ll|i will|we['’]ll|we will)\s+/i.exec(s);
  if (cue && cue.index > 0) {
    const before = s.slice(0, cue.index).replace(/\b(?:i|we|you|also|really|so|and|then|but)\s*$/i, '').trim();
    const keepBefore = before && words(before) <= 6 && findDates(before, now).length > 0;
    s = s.slice(cue.index) + (keepBefore ? ' ' + before : '');
  }
  for (const re of CUE_STRIP) s = s.replace(re, '');
  s = s.replace(/\b(?:karna|karni|karne|lena|leni|dena|bhejna|jana) hai\b/i, '').trim();
  if (words(s) < 2 && !VERB_START.test(s)) return null;
  const parsed = parseTask(s, now);
  let title = parsed.title || s;
  if (title.length > 90) title = title.slice(0, 90).replace(/\s+\S*$/, '') + '…';
  return { text: tidy(sentence), title, due: parsed.due ?? null, dueHasTime: !!parsed.dueHasTime, priority: parsed.priority || null, duration: parsed.duration ?? null };
}

/** Splits "A and I will B" into clauses so each action stands on its own. */
function clauses(sentence) {
  return String(sentence).split(/,?\s+(?:and|but|so|and then|also)\s+(?=(?:i|we|you|[A-Z][a-z]+)\s+(?:will|'ll|need|needs|have|has|should|must|am going|are going|is going|got)\b)/i)
    .map((c) => c.trim()).filter(Boolean);
}

const TRIVIAL_DATE = /^(?:now|today|tonight|night|morning|evening|afternoon|noon|this morning|this evening)$/i;
const DURATION_ONLY = /^\s*(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty[- ]?five)\s+(?:hours?|hrs?|minutes?|mins?|days?|weeks?)\s*$/i;

export function summarize(text, { segments = null, now = new Date() } = {}) {
  const sents = splitSentences(text, segments);
  const total = words(text);
  const res = { gist: '', points: [], actions: [], dates: [], keywords: [], stats: { words: total, sentences: sents.length }, at: Date.now(), v: 1 };
  if (!sents.length) return res;

  // Key points: TextRank blended with how many of the note's repeated words a sentence covers
  const { score, toks } = textRank(sents);
  const tf = new Map();
  for (const set of toks) for (const w of set) tf.set(w, (tf.get(w) || 0) + 1);
  const cover = toks.map((set) => {
    let c = 0;
    for (const w of set) c += (tf.get(w) || 1) - 1;
    return set.size ? c / Math.sqrt(set.size) : 0;
  });
  const maxS = Math.max(...score) || 1, maxC = Math.max(...cover) || 1;
  const ranked = sents.map((s, i) => {
    let f = 0.6 * (score[i] / maxS) + 0.4 * (cover[i] / maxC);
    if (i === 0) f *= 1.1;
    const wc = words(s);
    if (wc < 6) f *= 0.7;
    if (wc > 35) f *= 0.85;
    if (CUES.test(s) || /\d/.test(s) || findDates(s, now).some((d) => !TRIVIAL_DATE.test(d.text.trim()))) f *= 1.15;
    return { i, s, f };
  }).sort((a, b) => b.f - a.f);
  const k = sents.length <= 3 ? sents.length : Math.max(3, Math.min(6, Math.ceil(sents.length * 0.45)));
  const picked = [];
  for (const r of ranked) {
    if (picked.length >= k) break;
    if (picked.some((p) => jaccard(toks[p.i], toks[r.i]) > 0.6)) continue;
    picked.push(r);
  }
  res.gist = tidy(picked[0].s);
  res.points = picked.slice(1).sort((a, b) => a.i - b.i).map((p) => tidy(p.s));

  // To-dos
  const seen = new Set();
  outer: for (const sent of sents) {
    for (const c of clauses(sent)) {
      const a = actionFrom(c, now);
      if (!a) continue;
      const key = a.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      res.actions.push(a);
      if (res.actions.length >= 8) break outer;
    }
  }

  // Dates and times (skipping plain "now"/"today" and durations like "two hours")
  const dseen = new Set();
  for (const s of sents) {
    for (const d of findDates(s, now)) {
      const phrase = d.text.trim();
      if (TRIVIAL_DATE.test(phrase) || DURATION_ONLY.test(phrase)) continue;
      const key = d.due + '|' + d.hasTime;
      if (dseen.has(key)) continue;
      dseen.add(key);
      res.dates.push({ due: d.due, hasTime: d.hasTime, phrase, context: tidy(s) });
    }
  }
  res.dates.sort((a, b) => a.due - b.due);

  // Keywords: most repeated meaningful words, shown in their spoken form
  const freq = new Map(), surface = new Map(), firstAt = new Map(), proper = new Set();
  let pos = 0;
  const wordRe = /[\p{L}\p{N}']+/gu;
  let wm;
  while ((wm = wordRe.exec(String(text)))) {
    const w = wm[0];
    const low = w.toLowerCase();
    if (low.length <= 2 || STOP.has(low) || /^\d+$/.test(low)) continue;
    const st = stem(low);
    freq.set(st, (freq.get(st) || 0) + 1);
    if (!surface.has(st)) { surface.set(st, low); firstAt.set(st, pos++); }
    const before = String(text).slice(Math.max(0, wm.index - 3), wm.index);
    if (/^\p{Lu}/u.test(w) && wm.index > 0 && !/[.!?]\s*$/.test(before)) proper.add(st);
  }
  const minFreq = total > 80 ? 2 : 1;
  res.keywords = [...freq.entries()]
    .filter(([, f]) => f >= minFreq)
    .sort((a, b) => b[1] - a[1] || firstAt.get(a[0]) - firstAt.get(b[0]))
    .slice(0, 6)
    .map(([st]) => (proper.has(st) ? surface.get(st)[0].toUpperCase() + surface.get(st).slice(1) : surface.get(st)));
  return res;
}
