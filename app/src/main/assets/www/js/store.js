// App state and saving. Tasks and voice notes are kept as plain records;
// journal entries are kept only in encrypted form (see journal.js).
import * as db from './db.js';
import { DEFAULT_RULES } from './planner.js';

export const DEFAULT_SETTINGS = {
  name: '', theme: 'system', sounds: true, dayStart: 540, dayEnd: 1260, defaultDuration: 30,
  lang: 'en-IN', onboarded: false, lastBackup: null,
  // How Angel orders tasks: the ten rules (all on), lunch 1:00 to 1:45 PM, and a morning person by default.
  rules: { ...DEFAULT_RULES }, lunchStart: 780, lunchEnd: 825, peak: 'morning',
};

export const S = {
  tab: 'tasks',
  taskView: 'smart',
  tasks: [],
  notes: [],
  settings: { ...DEFAULT_SETTINGS },
  query: '',
  searchOpen: false,
  storageOk: true,
  night: false,
  journal: { state: 'locked', key: null, meta: null, entries: [], leftAt: 0 },
};

let renderer = () => {};
let queued = false;
export const setRenderer = (fn) => { renderer = fn; };
export function rerender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; renderer(); });
}

export async function load() {
  S.storageOk = await db.init();
  const [settings, tasks, notes, meta] = await Promise.all([
    db.kvGet('settings', null), db.all('tasks'), db.all('notes'), db.kvGet('journalMeta', null),
  ]);
  S.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  S.tasks = tasks || [];
  S.notes = notes || [];
  S.journal.meta = meta;
  S.journal.state = meta ? 'locked' : 'setup';
}

export async function saveSettings(patch) {
  Object.assign(S.settings, patch);
  await db.kvSet('settings', { ...S.settings });
  rerender();
}

export async function putTask(t) {
  t.updatedAt = Date.now();
  const i = S.tasks.findIndex((x) => x.id === t.id);
  if (i >= 0) S.tasks[i] = t; else S.tasks.push(t);
  await db.put('tasks', t);
  rerender();
}

export async function dropTask(id) {
  S.tasks = S.tasks.filter((x) => x.id !== id);
  await db.del('tasks', id);
  rerender();
}

export async function putNote(n) {
  n.updatedAt = Date.now();
  const i = S.notes.findIndex((x) => x.id === n.id);
  if (i >= 0) S.notes[i] = n; else S.notes.push(n);
  await db.put('notes', n);
  rerender();
}

export async function dropNote(id) {
  S.notes = S.notes.filter((x) => x.id !== id);
  await db.del('notes', id);
  rerender();
}
