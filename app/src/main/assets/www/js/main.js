// Angel: app start-up, tabs, header, theme, back button and links to the Android side.
import { S, load, setRenderer, rerender, saveSettings, putTask, putNote } from './store.js';
import { html, icon, uid, startOfDay } from './util.js';
import { closeTop, overlays, toast } from './ui.js';
import { native, on, inApp } from './native.js';
import { tasksView, bindTasks, onTasksClick, openTaskSheet, syncAllAlarms, applyNativeActions, ringInApp, clearRing } from './tasks.js';
import { voiceView, onVoiceClick, startRecording, openNote } from './voice.js';
import { journalView, bindJournal, onJournalClick, newEntry, maybeAutoLock, journalOpen, lockJournal } from './journal.js';
import { openSettings } from './settings.js';
import { brandMark, mascot } from './art.js';
import { summarize } from './summary.js';
import { addPhotos } from './photos.js';
import * as db from './db.js';
import { createVault, sealJSON } from './crypto.js';

const view = document.getElementById('view');
const top = document.getElementById('top');
const tabs = document.getElementById('tabs');
const fab = document.getElementById('fab');
let topSig = '';
let pausedAt = 0;

/* ---------- theme ---------- */
function applyTheme() {
  const t = S.settings.theme;
  const dark = t === 'dark' || (t === 'system' && (inApp ? S.night : matchMedia('(prefers-color-scheme: dark)').matches));
  const want = dark ? 'dark' : 'light';
  if (document.documentElement.dataset.theme !== want) document.documentElement.dataset.theme = want;
  native.setBars(dark ? '#1B1A49' : '#CBE5FF', !dark);
}

/* ---------- chrome ---------- */
const TABS = [['tasks', 'list-todo', 'Tasks'], ['voice', 'mic', 'Voice'], ['journal', 'book-heart', 'Journal']];
function buildTabs() {
  tabs.innerHTML = String(html`${TABS.map(([k, ic, label]) => html`<button class="tab" data-tab="${k}" aria-label="${label}"><span class="pill">${icon(ic, 22)}</span>${label}</button>`)}`);
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) switchTab(b.dataset.tab);
  });
}

function renderTop() {
  const canSearch = S.tab !== 'journal' || journalOpen();
  const sig = [S.tab, S.searchOpen, canSearch, journalOpen()].join('|');
  if (sig === topSig) return;
  topSig = sig;
  const place = S.tab === 'tasks' ? 'tasks' : S.tab === 'voice' ? 'notes' : 'journal';
  top.innerHTML = String(html`
    ${S.searchOpen && canSearch
      ? html`<input class="input" id="q" type="search" placeholder="Search ${place}" value="${S.query}" style="height:46px;padding:8px 14px" autocomplete="off">`
      : html`<div class="brand">${brandMark()}<span>Angel</span></div>`}
    ${canSearch ? html`<button class="icon-btn" data-top="search" aria-label="${S.searchOpen ? 'Close search' : 'Search'}">${icon(S.searchOpen ? 'x' : 'search', 21)}</button>` : ''}
    ${S.tab === 'journal' && journalOpen() && !S.searchOpen ? html`<button class="icon-btn" data-top="lock" aria-label="Lock journal">${icon('lock', 21)}</button>` : ''}
    ${S.searchOpen ? '' : html`<button class="icon-btn" data-top="settings" aria-label="Settings">${icon('settings', 21)}</button>`}`);
  const q = top.querySelector('#q');
  if (q) {
    q.addEventListener('input', () => { S.query = q.value; rerender(); });
    setTimeout(() => q.focus(), 30);
  }
}

top.addEventListener('click', (e) => {
  const b = e.target.closest('[data-top]');
  if (!b) return;
  const a = b.dataset.top;
  if (a === 'settings') openSettings();
  else if (a === 'search') { S.searchOpen = !S.searchOpen; if (!S.searchOpen) S.query = ''; rerender(); }
  else if (a === 'lock') { lockJournal(); native.haptic('tick'); toast('Journal locked.'); }
});

function renderFab() {
  const cfg = S.tab === 'tasks' ? ['var(--halo)', 'plus', 'Add a task']
    : S.tab === 'voice' ? ['var(--pink)', 'mic', 'Record a voice note']
      : ['var(--violet)', 'feather', 'Write in your journal'];
  fab.style.setProperty('--fc', cfg[0]);
  if (fab.dataset.icon !== cfg[1]) { fab.innerHTML = String(icon(cfg[1], 30)); fab.dataset.icon = cfg[1]; }
  fab.setAttribute('aria-label', cfg[2]);
  fab.classList.toggle('hide', (S.tab === 'journal' && !journalOpen()) || S.searchOpen);
  if (S.tab === 'journal') fab.style.color = '#fff'; else fab.style.color = '';
}

fab.addEventListener('click', () => {
  native.haptic('tick');
  if (S.tab === 'tasks') openTaskSheet();
  else if (S.tab === 'voice') startRecording();
  else newEntry();
});

function render() {
  applyTheme();
  renderTop();
  renderFab();
  tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === S.tab));
  const same = view.dataset.tab === S.tab;
  const scroll = view.scrollTop;
  const banner = S.storageOk ? '' : html`<div class="banner">${icon('info', 20)}<span>This browser won't let Angel save. Changes last only until you close it.</span></div>`;
  const body = S.tab === 'tasks' ? tasksView() : S.tab === 'voice' ? voiceView() : journalView();
  view.classList.toggle('anim', !same);
  view.innerHTML = String(banner) + String(body);
  view.dataset.tab = S.tab;
  view.scrollTop = same ? scroll : 0;
  if (S.tab === 'tasks') bindTasks(view);
  else if (S.tab === 'journal') bindJournal(view);
}

view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (S.tab === 'tasks') onTasksClick(e, el);
  else if (S.tab === 'voice') onVoiceClick(e, el);
  else onJournalClick(e, el);
});

function switchTab(tab) {
  if (tab === S.tab) { view.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (S.tab === 'journal') S.journal.leftAt = Date.now();
  if (tab === 'journal' && S.journal.leftAt) maybeAutoLock(Date.now() - S.journal.leftAt, 120000);
  S.tab = tab;
  S.searchOpen = false;
  S.query = '';
  native.haptic('tick');
  rerender();
}
window.addEventListener('angel:tab', (e) => switchTab(e.detail));
window.addEventListener('angel:theme', () => applyTheme());

/* ---------- back button (Android) ---------- */
window.Angel.back = () => {
  if (closeTop()) return true;
  if (S.searchOpen) { S.searchOpen = false; S.query = ''; rerender(); return true; }
  if (S.tab !== 'tasks') { switchTab('tasks'); return true; }
  return false;
};

/* ---------- coming back to the app ---------- */
function resumed() {
  if (pausedAt) maybeAutoLock(Date.now() - pausedAt, 60000);
  pausedAt = 0;
  applyNativeActions(native.takeActions());
  if (!overlays.length) rerender();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pausedAt = Date.now(); else resumed();
});
on('pause', () => { pausedAt = Date.now(); });
on('resume', resumed);
on('alarm', (d) => ringInApp(d.id));
on('alarmclear', (d) => clearRing(d.id));
on('theme', (d) => { S.night = !!d.night; applyTheme(); rerender(); });
on('open', (d) => handleOpen(d));
setInterval(() => { if (!overlays.length && !document.hidden && S.tab === 'tasks') rerender(); }, 60000);

async function handleOpen(d = {}) {
  if (d.demo && !S.tasks.length) {
    const t0 = performance.now();
    await seedDemo();
    document.querySelector('.welcome')?.remove();
    console.info('[angel] sample data ' + Math.round(performance.now() - t0) + ' ms');
    rerender();
  }
  if (d.task) {
    const t = S.tasks.find((x) => x.id === d.task);
    switchTab('tasks');
    if (t) setTimeout(() => openTaskSheet(t), 250);
  }
  if (d.screen) goScreen(d.screen);
}

/* ---------- first run ---------- */
function welcome() {
  const el = document.createElement('div');
  el.className = 'welcome';
  el.innerHTML = String(html`${mascot('proud')}
    <h1>Hi, I'm Angel!</h1>
    <p>Your to-dos, alarms, voice notes and a private journal, all on this phone.</p>
    <div class="feats">
      <span class="chip soon">${icon('list-ordered', 14)}Smart order</span><span class="chip">${icon('alarm-clock', 14)}Alarms</span>
      <span class="chip" style="background:var(--pink2)">${icon('mic', 14)}Voice to text</span><span class="chip" style="background:var(--violet2)">${icon('lock', 14)}Locked journal</span>
      <span class="chip later">${icon('camera', 14)}Photos</span>
    </div>
    <form class="card" id="wf">
      <label class="field"><span>What should I call you?</span><input class="input" id="wn" placeholder="Your name" maxlength="30" autocomplete="given-name"></label>
      <button class="btn gold big wide" type="submit">Let's go ${icon('chevron-right', 22)}</button>
    </form>`);
  document.body.appendChild(el);
  el.querySelector('#wf').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveSettings({ name: el.querySelector('#wn').value.trim(), onboarded: true });
    native.haptic('confirm');
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'scale(1.04)';
    setTimeout(() => el.remove(), 320);
  });
}

/* ---------- sample data for screenshots and tests ---------- */
async function samplePhoto(colors) {
  const c = document.createElement('canvas');
  c.width = 900; c.height = 700;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 900, 700);
  grd.addColorStop(0, colors[0]); grd.addColorStop(1, colors[1]);
  g.fillStyle = grd; g.fillRect(0, 0, 900, 700);
  g.fillStyle = 'rgba(255,255,255,.85)';
  for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(80 + i * 95, 520 - (i % 3) * 90, 40 + (i % 4) * 12, 0, Math.PI * 2); g.fill(); }
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  return new File([blob], 'sample.jpg', { type: 'image/jpeg' });
}

async function seedDemo() {
  const now = new Date();
  const at = (days, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const eod = (days) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(23, 59, 59, 0); return d.getTime(); };
  const photo = await addPhotos([await samplePhoto(['#59B2FF', '#9273FF'])], 'task');
  const T = (o) => ({ id: uid('t'), notes: '', photos: [], done: false, createdAt: Date.now(), alarm: null, dueHasTime: true, ...o });
  const tasks = [
    T({ title: 'Submit project report', priority: 'high', duration: 120, due: at(0, 18), alarm: { on: true, mode: 'start' } }),
    T({ title: 'Pay electricity bill', priority: 'med', duration: 10, due: eod(1), dueHasTime: false }),
    T({ title: 'Call the plumber', priority: 'low', duration: 15, due: at(0, 13), alarm: { on: true, mode: 'b15' } }),
    T({ title: 'Buy groceries for the week', priority: 'med', duration: 45, due: null, dueHasTime: false, photos: photo, notes: 'List is in the photo.' }),
    T({ title: 'Book train tickets to Pune', priority: 'high', duration: 20, due: at(2, 20) }),
    T({ title: 'Read 20 pages', priority: 'low', duration: 30, due: null, dueHasTime: false }),
    T({ title: 'Send birthday wishes to Riya', priority: 'med', duration: 5, due: at(-1, 21) }),
    T({ title: 'Morning walk', priority: 'med', duration: 30, due: at(0, 8), done: true, doneAt: Date.now() - 3600e3 }),
    T({ title: 'Stretch break', priority: 'low', duration: 5, due: null, dueHasTime: false, alarm: { on: true, mode: 'custom', at: Date.now() + 4 * 60000 } }),
  ];
  for (const t of tasks) { if (t.alarm && t.alarm.mode !== 'custom') t.alarm.at = null; await putTask(t); }
  const text = 'Okay so today we had the project review with Riya and Aman. The client wants the dashboard ready by Friday 5 pm and they are worried about the data refresh. Aman said the refresh takes almost two hours every night, so we need to move it to an earlier slot. I need to send the updated deck to Riya tomorrow morning. Also remember to book the meeting room for Thursday at 3. The budget looks fine but we should check the vendor invoice before the 15th. Riya will handle the testing and I will call the vendor about the late delivery.';
  const n = { id: uid('n'), title: 'Project review with Riya and Aman', text, segments: [], createdAt: Date.now() - 2 * 3600e3, durationSec: 154, lang: 'en-IN', summary: summarize(text) };
  await putNote(n);
  await putNote({ id: uid('n'), title: 'Ideas for the weekend', text: 'Maybe try the new cafe near the lake. Call Sameer about cricket on Sunday morning. Clean the balcony and repot the plants.', segments: [], createdAt: Date.now() - 26 * 3600e3, durationSec: 31, lang: 'en-IN', summary: null });
  const { meta, key } = await createVault('angel123', 'the app name + 123');
  await db.kvSet('journalMeta', meta);
  Object.assign(S.journal, { meta, key, state: 'open', entries: [] });
  const jp = await addPhotos([await samplePhoto(['#FF7AB8', '#FFD23F'])], 'journal', key);
  const entries = [
    { id: uid('j'), date: startOfDay(Date.now()) + 12 * 3600e3 - 864e5, mood: 5, title: 'Best chai of the month', body: 'Finally finished the big presentation and the team loved it. Celebrated with cutting chai and bun maska at the corner stall. Feeling light.', photos: jp, createdAt: Date.now() - 864e5 },
    { id: uid('j'), date: startOfDay(Date.now()) + 12 * 3600e3 - 3 * 864e5, mood: 3, title: '', body: 'Slow day. Rain all afternoon, so I stayed in and read. Need to sleep earlier this week.', photos: [], createdAt: Date.now() - 3 * 864e5 },
  ];
  for (const e of entries) {
    const box = await sealJSON(key, e);
    await db.put('journal', { id: e.id, iv: box.iv, ct: box.ct, updatedAt: Date.now() });
  }
  S.journal.entries = entries;
  await saveSettings({ name: 'Riya', onboarded: true });
  syncAllAlarms();
}

function goScreen(screen) {
  const [name, arg] = String(screen).split(':');
  if (name === 'tasks' || name === 'voice' || name === 'journal') switchTab(name);
  if (name === 'timeline') { switchTab('tasks'); S.taskView = 'timeline'; rerender(); }
  if (name === 'done') { switchTab('tasks'); S.taskView = 'done'; rerender(); }
  if (name === 'newtask') { switchTab('tasks'); setTimeout(() => openTaskSheet(null, { title: arg || 'Submit report by Friday 5pm high priority takes 2 hours' }), 200); }
  if (name === 'note') { switchTab('voice'); const n = S.notes.slice().sort((a, b) => b.createdAt - a.createdAt)[0]; if (n) setTimeout(() => openNote(n), 200); }
  if (name === 'settings') setTimeout(openSettings, 150);
  if (name === 'locked') { lockJournal(); switchTab('journal'); }
  if (name === 'dark') { saveSettings({ theme: 'dark' }); }
  if (name === 'light') { saveSettings({ theme: 'light' }); }
}

/* ---------- start ---------- */
async function boot() {
  const info = native.info();
  S.night = !!info.night;
  const params = new URLSearchParams(location.search);
  const demo = !!info.demo || params.has('demo');
  await load();
  setRenderer(render);
  buildTabs();
  applyTheme();
  await applyNativeActions(native.takeActions());
  if (demo && !S.tasks.length) { const t0 = performance.now(); await seedDemo(); console.info('[angel] sample data ' + Math.round(performance.now() - t0) + ' ms'); }
  render();
  syncAllAlarms();
  if (!S.settings.onboarded) welcome();
  const screen = info.screen || params.get('screen');
  if (screen) goScreen(screen);
  if (info.task) handleOpen({ task: info.task });
  const sp = document.getElementById('splash');
  if (sp) { sp.style.opacity = '0'; setTimeout(() => sp.remove(), 320); }
  console.info('[angel] boot ' + Math.round(performance.now()) + ' ms');
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('splash')?.remove();
  view.innerHTML = String(html`<div class="empty">${mascot('worried')}<h3>Something went wrong</h3><p>${String(e && e.message || e)}</p></div>`);
});
