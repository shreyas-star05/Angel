// Checks Angel's rule-based planner with plain Node (no browser, no Android).
// Run: TZ=Asia/Kolkata node tests/planner.test.mjs
import { mkdtempSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', 'app', 'src', 'main', 'assets', 'www', 'js');
const dir = mkdtempSync(join(tmpdir(), 'angel-'));
for (const f of ['planner.js', 'util.js', 'icons.js']) copyFileSync(join(src, f), join(dir, f));
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
const P = await import(pathToFileURL(join(dir, 'planner.js')).href);

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; } catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
}
function eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)} but was ${JSON.stringify(a)}`); }
function yes(c, what) { if (!c) throw new Error(what); }

const MIN = 60000;
const at = (d, h, m = 0) => { const x = new Date(2027, 0, d, h, m, 0, 0); return x.getTime(); }; // Jan 2027; the 4th is a Monday
const hm = (ms) => { const x = new Date(ms); return `${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
let n = 0;
const task = (title, o = {}) => ({ id: 't' + (++n), title, done: false, priority: 'med', duration: 30, due: null, dueHasTime: false, createdAt: n, ...o });
const only = (...ids) => Object.fromEntries(P.RULES.map((r) => [r.id, ids.includes(r.id)]));
const order = (p) => p.items.map((it) => it.task.title);

check('all ten rules exist and are on by default', () => {
  eq(P.RULES.length, 10, 'ten rules');
  yes(Object.values(P.DEFAULT_RULES).every(Boolean), 'all on');
});

check('deadline pressure: a tight deadline goes before a bigger undated task', () => {
  const now = at(4, 9);
  const p = P.plan([task('Big undated', { priority: 'high', duration: 120 }), task('Form due at 10', { priority: 'low', duration: 40, due: at(4, 10), dueHasTime: true })], now, { rules: only('deadline', 'importance') });
  eq(order(p)[0], 'Form due at 10', 'deadline first');
  yes(p.items[0].reason.includes('Start'), 'says when to start');
});

check('importance first: high priority beats a merely urgent low one with slack', () => {
  const now = at(4, 9);
  const p = P.plan([task('Low due tonight', { priority: 'low', duration: 30, due: at(4, 18), dueHasTime: true }), task('High due tomorrow', { priority: 'high', duration: 30, due: at(5, 18), dueHasTime: true })], now, { rules: only('deadline', 'importance') });
  eq(order(p)[0], 'High due tomorrow', 'importance first');
});

check('realistic time adds 20%', () => {
  const now = at(4, 9);
  eq(P.plan([task('Thirty')], now, { rules: only('buffer') }).items[0].minutes, 36, 'with buffer');
  eq(P.plan([task('Thirty')], now, { rules: only() }).items[0].minutes, 30, 'without');
});

check('protected lunch is skipped', () => {
  const now = at(4, 12, 30);
  const p = P.plan([task('Hour of work', { duration: 60 })], now, { rules: only('lunch'), lunchStart: 780, lunchEnd: 825 });
  eq(hm(p.items[0].start), '4 12:30', 'starts now'); eq(hm(p.items[0].end), '4 14:15', 'resumes after lunch');
});

check('fixed appointments stay put, with travel time around them', () => {
  const now = at(4, 9);
  const p = P.plan([task('Doctor', { duration: 60, due: at(4, 11), dueHasTime: true, fixed: true }), task('Long work', { duration: 120 })], now, { rules: only('fixed') });
  const doc = p.items.find((it) => it.task.title === 'Doctor');
  const work = p.items.find((it) => it.task.title === 'Long work');
  yes(doc.fixed && doc.status === 'fixed', 'marked fixed'); eq(hm(doc.start), '4 11:00', 'at its time');
  eq(hm(work.start), '4 09:00', 'work starts now'); eq(hm(work.end), '4 12:20', 'pauses 10:50 to 12:10');
  eq(order(p), ['Long work', 'Doctor'], 'listed in time order');
  // Without the rule a "fixed" task is just a task.
  yes(!P.plan([task('Doctor', { duration: 60, due: at(4, 11), dueHasTime: true, fixed: true })], now, { rules: only() }).items[0].fixed, 'rule off');
});

check('energy match: focus work in the morning peak, light work in the afternoon dip', () => {
  const tasks = () => [task('Call the bank', { duration: 15 }), task('Write the report', { duration: 60 })];
  eq(order(P.plan(tasks(), at(4, 9), { rules: only('energy') }))[0], 'Write the report', 'morning: focus first');
  eq(order(P.plan(tasks(), at(4, 14), { rules: only('energy'), dayStart: 14 * 60, dayEnd: 21 * 60 }))[0], 'Call the bank', 'dip: light first');
  eq(order(P.plan(tasks(), at(4, 9), { rules: only('energy'), peak: 'evening' }))[0], 'Call the bank', 'evening person: no morning peak');
  eq(P.energyOf({ title: 'Study chapter 4', duration: 30 }), 'focus', 'study is focus'); eq(P.energyOf({ title: 'Pay electricity bill', duration: 10 }), 'light', 'pay is light');
});

check('quick wins come together', () => {
  const p = P.plan([task('Tiny one', { duration: 2 }), task('Normal', { duration: 30 }), task('Tiny two', { duration: 3, priority: 'low' }), task('Tiny three', { duration: 5, priority: 'low' })], at(4, 9), { rules: only('quick') });
  const ix = order(p).map((t, i) => (t.startsWith('Tiny') ? i : -1)).filter((i) => i >= 0);
  eq(ix[2] - ix[0], 2, 'three quick wins in a row');
});

check('focus blocks: a break after 50 minutes', () => {
  const p = P.plan([task('First', { duration: 40 }), task('Second', { duration: 40 })], at(4, 9), { rules: only('blocks') });
  eq(hm(p.items[0].start), '4 09:00', 'first'); eq(hm(p.items[1].start), '4 09:50', 'second after a 10-minute break');
  yes(p.items[1].breakBefore, 'marked');
});

check('daily limit: no more than 4 hours of focus work a day', () => {
  const list = [1, 2, 3, 4, 5].map((i) => task(`Write chapter ${i}`, { duration: 60 }));
  const p = P.plan(list, at(4, 9), { rules: only('limit') });
  const today = p.items.filter((it) => new Date(it.start).getDate() === 4).length;
  eq(today, 4, 'four hours today'); eq(new Date(p.items[4].start).getDate(), 5, 'the fifth waits for tomorrow');
  yes(p.items[4].reason.includes('tomorrow'), 'says why');
  eq(P.plan(list, at(4, 9), { rules: only() }).items.filter((it) => new Date(it.start).getDate() === 4).length, 5, 'off: all today');
});

check('batch by type: calls together, errands together', () => {
  const p = P.plan([task('Call Rahul', { duration: 20 }), task('Buy milk', { duration: 20 }), task('Call the bank', { duration: 20 }), task('Pick up parcel', { duration: 20 })], at(4, 9), { rules: only('batch') });
  const o = order(p);
  eq(Math.abs(o.indexOf('Call Rahul') - o.indexOf('Call the bank')), 1, 'calls adjacent');
  eq(Math.abs(o.indexOf('Buy milk') - o.indexOf('Pick up parcel')), 1, 'errands adjacent');
});

check('fix overloaded days: the least important work moves to tomorrow', () => {
  const now = at(4, 19);
  const list = [task('High one', { priority: 'high', duration: 60, due: at(4, 21), dueHasTime: true }), task('Medium one', { duration: 50, due: at(4, 21), dueHasTime: true }), task('Low one', { priority: 'low', duration: 60, due: at(4, 21), dueHasTime: true })];
  const p = P.plan(list, now, { rules: only('deadline') });
  yes(p.totals.overloaded, 'overloaded');
  const moves = P.overloadFix(list, now, { rules: only('deadline') });
  yes(moves.some((m) => m.task.title === 'Low one'), 'low moves'); yes(!moves.some((m) => m.task.title === 'High one'), 'high stays');
  eq(hm(moves[0].newDue), '5 21:00', 'same time tomorrow');
});

check('break big tasks down into focus-sized parts', () => {
  const parts = P.breakDown({ title: 'Prepare the deck', duration: 120, priority: 'high', due: at(6, 18), dueHasTime: true });
  eq(parts.map((x) => x.duration), [40, 40, 40], 'three parts'); eq(parts[0].title, 'Prepare the deck (part 1 of 3)', 'titles');
  yes(parts.every((x) => x.priority === 'high' && x.due === at(6, 18)), 'keeps priority and deadline');
  eq(P.breakDown({ title: 'Small', duration: 45 }).length, 0, 'small tasks stay whole');
  eq(P.breakDown({ title: 'Odd', duration: 95 }).map((x) => x.duration), [50, 45], 'remainder in the last part');
});

check('every rule on together still gives a full, sane plan', () => {
  const now = at(4, 9);
  const list = [
    task('Doctor', { duration: 30, due: at(4, 17), dueHasTime: true, fixed: true }),
    task('Write report', { priority: 'high', duration: 120, due: at(5, 18), dueHasTime: true }),
    task('Call mom', { duration: 10 }), task('Pay bill', { duration: 5 }), task('Reply to email', { duration: 3 }),
    task('Buy vegetables', { duration: 30 }), task('Study', { duration: 90 }),
  ];
  const p = P.plan(list, now, {});
  eq(p.items.length, 7, 'every task planned'); yes(p.items.every((it) => it.end > it.start && it.reason), 'times and reasons');
  const lunch = p.items.filter((it) => !it.fixed && new Date(it.start).getDate() === 4).every((it) => !(it.start < at(4, 13, 45) && it.end > at(4, 13)) || it.start < at(4, 13));
  yes(lunch, 'nothing starts inside lunch');
});

console.log(`passed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
