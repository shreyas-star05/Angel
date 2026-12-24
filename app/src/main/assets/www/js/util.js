// Small shared helpers: safe HTML templates, ids, dates, durations, sounds.
import { ICONS } from './icons.js';

export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(fmt).join('');
  return esc(v);
}

/** Tagged template: every ${value} is escaped unless it is Raw (or another html`` result). */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += fmt(vals[i]); });
  return new Raw(out);
}

export function icon(name, size = 20, cls = '') {
  return raw(`<svg class="i ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`);
}

export const uid = (p = 'x') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ---------- dates ---------- */
const DAY = 86400000;
export const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const endOfDay = (ms) => { const d = new Date(ms); d.setHours(23, 59, 59, 0); return d.getTime(); };
export const dayDiff = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtTime(ms) {
  const d = new Date(ms);
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

/** "Today", "Tomorrow", "Yesterday", "Fri", or "11 Dec" (with year if not this year). */
export function fmtDay(ms, now = Date.now(), long = false) {
  const dd = dayDiff(now, ms);
  if (dd === 0) return 'Today';
  if (dd === 1) return 'Tomorrow';
  if (dd === -1) return 'Yesterday';
  const d = new Date(ms);
  if (dd > 1 && dd < 7) return long ? WDL[d.getDay()] : WD[d.getDay()];
  const y = d.getFullYear() !== new Date(now).getFullYear() ? ' ' + d.getFullYear() : '';
  return `${d.getDate()} ${MON[d.getMonth()]}${y}`;
}

export function fmtDate(ms, now = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear() !== new Date(now).getFullYear() ? ' ' + d.getFullYear() : '';
  return `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${y}`;
}

export function fmtLongDate(ms) {
  const d = new Date(ms);
  return `${WDL[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`;
}

export function fmtWhen(ms, hasTime = true, now = Date.now()) {
  const day = fmtDay(ms, now);
  return hasTime ? `${day}, ${fmtTime(ms)}` : day;
}

/** For sentences: "today at 6:00 PM", "Fri at 9:00 AM", "11 Dec". */
export function fmtWhenPhrase(ms, hasTime = true, now = Date.now()) {
  let day = fmtDay(ms, now);
  if (/^(Today|Tomorrow|Yesterday)$/.test(day)) day = day.toLowerCase();
  return hasTime ? `${day} at ${fmtTime(ms)}` : day;
}

export function fmtDur(min) {
  min = Math.round(min || 0);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtDurShort(min) {
  min = Math.round(min || 0);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "in 2 h", "in 3 days", "2 h ago" */
export function fmtRel(ms, now = Date.now()) {
  const diff = ms - now, a = Math.abs(diff), past = diff < 0;
  let s;
  if (a < 60000) return past ? 'just now' : 'now';
  if (a < 3600000) s = `${Math.round(a / 60000)} min`;
  else if (a < DAY) s = `${Math.round(a / 3600000)} h`;
  else s = `${Math.round(a / DAY)} day${Math.round(a / DAY) === 1 ? '' : 's'}`;
  return past ? `${s} ago` : `in ${s}`;
}

export function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** yyyy-mm-dd for <input type=date>, in local time. */
export function toDateInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function toTimeInput(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export function fromDateTimeInputs(dateStr, timeStr) {
  if (!dateStr) return null;
  const [y, mo, d] = dateStr.split('-').map(Number);
  let h = 23, mi = 59, s = 59;
  if (timeStr) { [h, mi] = timeStr.split(':').map(Number); s = 0; }
  return new Date(y, mo - 1, d, h, mi, s, 0).getTime();
}
export const minutesToInput = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const inputToMinutes = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };

export function greeting(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/* ---------- text ---------- */
export function sentenceCase(s) {
  s = String(s || '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
/* ---------- spoken pieces to sentences ----------
   The speech engine hands over a piece at every pause, and people pause in the middle of sentences.
   A piece that ends on "to" or starts with "and" belongs with its neighbour; the rest become sentences. */
const words = (s) => new Set(s.split(' '));
const HANGING = words('a an the to of for with from at in on by and or but because so than that my your his her our their this is are was were be will can should would could have has had not very i we you he she they ka ke ki ko se me mein aur ya का के की को से में और या');
const LINKING = words('and or but so because which that who whose to for with from at in on of by than until while aur ya lekin magar kyunki ki toh और या लेकिन मगर क्योंकि कि तो आणि किंवा पण');
const SMALL = words('and or but so because which that who whose to for with from at in on of by than until while the a an my your his her our their it this these those is are was were he she we you they not then');
const bare = (w) => String(w || '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');
export function joinSpeech(pieces) {
  const out = [];
  for (const raw of pieces) {
    const t = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!t) continue;
    const prev = out[out.length - 1];
    const ended = !prev || /[.!?…।]["')]*$/.test(prev);
    const first = bare(t.split(' ')[0]);
    const goesOn = !ended && (/,$/.test(prev) || HANGING.has(bare(prev.split(' ').pop())) || (LINKING.has(first) && prev.split(' ').length < 40));
    if (goesOn) out[out.length - 1] = `${prev} ${SMALL.has(first) ? t[0].toLowerCase() + t.slice(1) : t}`;
    else {
      if (prev && !ended) out[out.length - 1] = `${prev}.`;
      out.push(sentenceCase(t));
    }
  }
  const n = out.length - 1;
  if (n >= 0 && !/[.!?…।]["')]*$/.test(out[n])) out[n] = `${out[n].replace(/[,;:]+$/, '')}.`;
  return out;
}
export function firstWords(text, n = 6) {
  const w = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return w.slice(0, n).join(' ').replace(/[,.;:!?]+$/, '') + (w.length > n ? '…' : '');
}
export const wordCount = (t) => (String(t || '').trim().match(/\S+/g) || []).length;

/* ---------- base64 ---------- */
export function bufToB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBuf(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/* ---------- feedback: sound ---------- */
let actx = null;
export function playTone(kind = 'pop', enabled = true) {
  if (!enabled) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = actx.currentTime;
    const notes = kind === 'pop' ? [[660, 0], [990, 0.075]]
      : kind === 'yay' ? [[523, 0], [659, 0.08], [784, 0.16], [1047, 0.24]]
        : kind === 'bell' ? [[880, 0], [1175, 0.18]]
          : [[440, 0]];
    for (const [f, dt] of notes) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.16, t0 + dt + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.22);
      o.connect(g).connect(actx.destination);
      o.start(t0 + dt);
      o.stop(t0 + dt + 0.25);
    }
  } catch (e) { /* sound is optional */ }
}
