// Tasks tab: smart order, "Up next", timeline, done list, and the add/edit sheet.
import { S, putTask, dropTask, rerender } from './store.js';
import { plan, PRI_LABEL, RULES, rulesOf, overloadFix, breakDown } from './planner.js';
import { parseTask } from './parse.js';
import {
  html, raw, icon, uid, sleep, debounce, fmtTime, fmtDay, fmtDate, fmtWhen, fmtWhenPhrase, fmtDur, fmtDurShort,
  greeting, startOfDay, toDateInput, toTimeInput, fromDateTimeInputs, dayDiff, playTone,
} from './util.js';
import { sheet, ask, toast, celebrate, pickFiles, autosize, lightbox, ringCard } from './ui.js';
import { native, listen, speechSupport } from './native.js';
import { addPhotos, deletePhotos, hydrate, photoURL } from './photos.js';
import { mascot, sparkles } from './art.js';

const PRI_CLASS = { high: 'pri-high', med: 'pri-med', low: 'pri-low' };
const CHIP_CLASS = { high: 'hi', med: 'med', low: 'low' };

/* ---------- deadline labels ---------- */
function dueBits(t, now = Date.now()) {
  if (t.due == null) return { cls: 'none', top: 'No date', sub: '' };
  const dd = dayDiff(now, t.due);
  const overdue = t.due < now;
  const cls = overdue ? 'over' : dd === 0 ? 'today' : '';
  if (overdue) {
    const days = Math.max(0, -dd);
    return { cls, top: 'Overdue', sub: days >= 1 ? `${days} day${days === 1 ? '' : 's'}` : (t.dueHasTime ? fmtTime(t.due) : 'today') };
  }
  return { cls, top: fmtDay(t.due, now), sub: t.dueHasTime ? fmtTime(t.due) : (dd > 1 && dd < 7 ? fmtDate(t.due, now).split(' ').slice(1).join(' ') : '') };
}

function dueChip(t, now = Date.now()) {
  if (t.due == null) return '';
  const dd = dayDiff(now, t.due);
  const cls = t.due < now ? 'over' : dd === 0 ? 'today' : dd === 1 ? 'soon' : 'later';
  return html`<span class="chip ${cls}">${icon('calendar', 14)}${t.due < now ? 'Overdue · ' : ''}${fmtWhen(t.due, t.dueHasTime !== false, now)}</span>`;
}

/* ---------- alarms ---------- */
export function alarmAt(t) {
  const a = t.alarm;
  if (!a || !a.on) return null;
  if (a.mode === 'custom' || t.due == null) return a.at ?? null;
  const due = t.due;
  if (t.dueHasTime === false) {
    const d = new Date(due);
    if (a.mode === 'eve') { d.setDate(d.getDate() - 1); d.setHours(20, 0, 0, 0); return d.getTime(); }
    const ds = S.settings.dayStart ?? 540;
    d.setHours(Math.floor(ds / 60), ds % 60, 0, 0);
    return d.getTime();
  }
  if (a.mode === 'b15') return due - 15 * 60000;
  if (a.mode === 'b60') return due - 60 * 60000;
  if (a.mode === 'start') return due - (t.duration || S.settings.defaultDuration || 30) * 60000;
  return due;
}

function alarmBody(t) {
  const bits = [];
  if (t.due != null) bits.push('Due ' + fmtWhenPhrase(t.due, t.dueHasTime !== false));
  if (t.duration) bits.push('needs ' + fmtDur(t.duration));
  if (t.priority === 'high') bits.push('high priority');
  return bits.join(' · ');
}

/** Puts the task's alarm on the phone (or removes it). Returns false if Android refused it. */
export function syncAlarm(t) {
  const at = t.done ? null : alarmAt(t);
  if (at && at > Date.now() + 1000) return native.scheduleAlarm(t.id, at, t.title, alarmBody(t));
  native.cancelAlarm(t.id);
  return true;
}

export function syncAllAlarms() {
  for (const t of S.tasks) syncAlarm(t);
}

/* ---------- completing ---------- */
export async function completeTask(id, fromEl = null) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t || t.done) return;
  const card = fromEl?.closest?.('.task, .upnext');
  native.haptic('confirm');
  playTone('pop', S.settings.sounds);
  celebrate(fromEl, !!card?.classList.contains('upnext'));
  if (card) {
    card.querySelector('.tick')?.classList.add('on');
    if (card.classList.contains('task')) { card.classList.add('completing'); await sleep(430); }
  }
  t.done = true;
  t.doneAt = Date.now();
  native.cancelAlarm(t.id);
  await putTask(t);
  const left = S.tasks.filter((x) => !x.done).length;
  if (left === 0) {
    setTimeout(() => { celebrate(null, true); playTone('yay', S.settings.sounds); }, 250);
    toast('Everything is done. Take a bow!');
  } else {
    toast('Done! Nice one.', { action: 'Undo', onAction: () => undoDone(t.id) });
  }
}

async function undoDone(id) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t) return;
  t.done = false;
  t.doneAt = null;
  await putTask(t);
  syncAlarm(t);
}

/** From the notification buttons (Done / Snooze) while the app was closed. */
export async function applyNativeActions(list) {
  for (const a of list || []) {
    const t = S.tasks.find((x) => x.id === a.id);
    if (!t) continue;
    if (a.type === 'done' && !t.done) {
      t.done = true;
      t.doneAt = a.at || Date.now();
      await putTask(t);
      toast(`"${t.title}" marked done from the alarm.`);
    } else if (a.type === 'snooze' && a.until) {
      t.alarm = { ...(t.alarm || {}), on: true, mode: 'custom', at: a.until };
      await putTask(t);
    }
  }
}

let ringing = null;
/** The alarm was handled from the notification or the lock screen: close the in-app card. */
export function clearRing(id) {
  if (ringing && ringing.id === id) { const e = ringing.entry; ringing = null; e.close(); }
}

/** An alarm went off while Angel is open. */
export function ringInApp(id) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t || t.done) { native.dismissAlarm(id); return; }
  if (ringing) clearRing(ringing.id);
  playTone('bell', true);
  native.haptic('reject');
  const entry = ringCard({
    title: t.title,
    body: alarmBody(t),
    onDone: () => { native.dismissAlarm(id); completeTask(id); },
    onSnooze: async () => {
      native.dismissAlarm(id);
      t.alarm = { ...(t.alarm || {}), on: true, mode: 'custom', at: Date.now() + 10 * 60000 };
      await putTask(t);
      syncAlarm(t);
      toast('Snoozed for 10 minutes.');
    },
    onStop: async () => {
      native.dismissAlarm(id);
      if (t.alarm) { t.alarm.on = false; await putTask(t); }
    },
  });
  ringing = { id, entry };
}

/* ---------- views ---------- */
function photoThumbs(t) {
  if (!t.photos?.length) return '';
  return html`<span class="thumbs">${t.photos.slice(0, 3).map((p) => html`<img alt="" data-photo="${p}">`)}</span>`;
}

function taskRow(it, n, { showRank = true } = {}) {
  const t = it.task;
  const due = dueBits(t);
  const aAt = alarmAt(t);
  let warn = '';
  if (it.status === 'late') warn = html`<div class="t-warn">${icon('hourglass', 14)} Will run ${fmtDur(it.lateBy)} late</div>`;
  else if (it.status === 'tight' && it.latestStart) warn = html`<div class="t-warn" style="color:var(--tang)">${icon('hourglass', 14)} Start by ${fmtTime(it.latestStart)}</div>`;
  return html`<article class="task enter ${PRI_CLASS[t.priority] || 'pri-med'}" style="--n:${n}" data-act="open" data-id="${t.id}">
    ${showRank ? html`<span class="rank">${it.rank}</span>` : ''}
    <button class="tick" data-act="tick" data-id="${t.id}" aria-label="Mark done">${icon('check', 18)}</button>
    <div class="t-main">
      <div class="t-title">${t.title}</div>
      <div class="t-meta">
        <span class="m"><i class="dot"></i>${PRI_LABEL[t.priority] || 'Medium'}</span>
        <span class="m">${icon('timer', 14)}${fmtDurShort(it.planned ?? it.minutes)}</span>
        ${aAt && aAt > Date.now() ? html`<span class="m">${icon('alarm-clock', 14)}${fmtTime(aAt)}</span>` : ''}
        ${photoThumbs(t)}
      </div>
      ${warn}
    </div>
    <div class="t-due ${due.cls}"><b>${due.top}</b>${due.sub ? html`<span>${due.sub}</span>` : ''}</div>
  </article>`;
}

function upNextCard(it) {
  const t = it.task;
  const dueText = t.due == null ? 'No deadline'
    : it.overdue ? `Overdue since ${fmtWhenPhrase(t.due, t.dueHasTime !== false)}`
      : `Due ${fmtWhenPhrase(t.due, t.dueHasTime !== false)}`;
  const aAt = alarmAt(t);
  return html`<section class="card upnext" data-id="${t.id}">
    ${sparkles()}
    <span class="lbl">${icon('zap', 15)} Up next</span>
    <h2>${t.title}</h2>
    <div class="due ${it.overdue ? 'over' : ''}">${icon('calendar-clock', 20)}${dueText}</div>
    <div class="meta">
      <span class="chip ${PRI_CLASS[t.priority]}"><i class="dot"></i>${PRI_LABEL[t.priority] || 'Medium'} priority</span>
      <span class="chip">${icon('timer', 14)}${fmtDur(it.planned ?? it.minutes)}</span>
      ${it.latestStart && !it.overdue ? html`<span class="chip">${icon('hourglass', 14)}Start by ${fmtWhenPhrase(it.latestStart, true)}</span>` : ''}
      ${aAt && aAt > Date.now() ? html`<span class="chip">${icon('alarm-clock', 14)}${fmtTime(aAt)}</span>` : ''}
    </div>
    <p class="why">${it.reason}</p>
    <div class="acts">
      <button class="btn ink" data-act="tick" data-id="${t.id}">${icon('check', 20)} Done</button>
      <button class="btn" data-act="open" data-id="${t.id}">${icon('pencil', 18)} Edit</button>
    </div>
  </section>`;
}

function endLabel(it) {
  const d = dayDiff(it.start, it.end);
  if (d === 0) return fmtTime(it.end);
  if (d === 1) return `${fmtTime(it.end)} next day`;
  return `${fmtDate(it.end)}, ${fmtTime(it.end)}`;
}

function timeline(items) {
  if (!items.length) return '';
  const groups = [];
  for (const it of items) {
    const key = startOfDay(it.start);
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, items: [] }));
    g.items.push(it);
  }
  const ds = S.settings.dayStart ?? 540, de = S.settings.dayEnd ?? 1260;
  const t = (m) => fmtTime(new Date(2000, 0, 1, Math.floor(m / 60), m % 60).getTime());
  return html`<p class="small muted" style="margin:0 2px 12px;font-weight:700">Planned inside your day (${t(ds)} to ${t(de)}), one task after another. Change your day in Settings.</p>
  ${groups.map((g) => {
    const mins = g.items.reduce((s, x) => s + x.minutes, 0);
    return html`<div class="tl-day">
      <h4>${icon('calendar', 16)}${fmtDay(g.key)} · ${g.items.length} task${g.items.length === 1 ? '' : 's'} · ${fmtDur(mins)}</h4>
      ${g.items.map((it) => {
        const st = it.status === 'late' ? html`<span class="chip over">Late by ${fmtDur(it.lateBy)}</span>`
          : it.status === 'overdue' ? ''
            : it.status === 'nodue' ? html`<span class="chip ghost">No deadline</span>`
              : html`<span class="chip low">${icon('check', 14)}On time</span>`;
        return html`<div class="tl-item ${PRI_CLASS[it.task.priority]}">
          <div class="tl-time">${fmtTime(it.start)}</div>
          <div class="tl-rail"><i></i></div>
          <div class="tl-block" style="--h:${Math.round(Math.min(it.minutes, 240) / 240 * 70)}px" data-act="open" data-id="${it.id}">
            <b>${it.task.title}</b>
            <div class="t-meta"><span class="m">${icon('clock', 14)}${fmtTime(it.start)} to ${endLabel(it)}</span>${dueChip(it.task)}${st}</div>
          </div>
        </div>`;
      })}
    </div>`;
  })}`;
}

export function tasksView() {
  const now = Date.now();
  const st = S.settings;
  const p = plan(S.tasks, now, st);
  const items = p.items;
  const done = S.tasks.filter((t) => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const doneToday = done.filter((t) => (t.doneAt || 0) >= startOfDay(now)).length;
  const q = S.query.trim().toLowerCase();
  const match = (t) => !q || (t.title + ' ' + (t.notes || '')).toLowerCase().includes(q);
  const h = new Date(now).getHours();
  const mood = !items.length && doneToday ? 'proud' : p.totals.overdue ? 'worried' : (h >= 23 || h < 5) ? 'sleepy' : 'happy';
  const pct = doneToday + items.length ? Math.round(doneToday / (doneToday + items.length) * 100) : 0;
  const name = st.name ? `, ${st.name}` : '';
  const sub = items.length ? `${items.length} to do · ${doneToday} done today` : doneToday ? `${doneToday} done today. All clear!` : 'Nothing on your list yet.';

  let body = '';
  if (S.taskView === 'smart') {
    const list = q ? items.filter((it) => match(it.task)) : items.slice(1);
    body = html`
      ${!q && p.top ? upNextCard(p.top) : ''}
      ${!q && p.totals.overloaded ? html`<div class="load">${icon('battery-warning', 20)}<span class="grow">${p.totals.needToday > p.totals.haveToday
        ? `Today's deadlines need ${fmtDur(p.totals.needToday)} of work, but your day has ${fmtDur(p.totals.haveToday)} left.`
        : `Today has ${fmtDur(p.totals.focusDueToday)} of focus work, more than the 4-hour daily limit.`}</span><button class="btn sm" data-act="fixload">${icon('wand-sparkles', 16)} Fix it</button></div>` : ''}
      ${!items.length && !q ? emptyTasks(doneToday) : ''}
      ${list.length ? html`<div class="section-h"><h3>${q ? 'Matching tasks' : 'Coming up'}</h3>${q ? '' : html`<span class="row" style="gap:6px"><button class="btn sm ghost" data-act="replan" aria-label="Plan again">${icon('refresh-cw', 16)} Refresh</button><button class="btn sm ghost" data-act="howto">${icon('info', 16)} How</button></span>`}</div>
        <div class="list">${list.map((it, i) => taskRow(it, i))}</div>` : ''}
      ${q && !list.length ? html`<p class="muted" style="text-align:center;margin-top:30px;font-weight:700">No tasks match "${S.query}".</p>` : ''}`;
  } else if (S.taskView === 'timeline') {
    const list = items.filter((it) => match(it.task));
    body = list.length ? timeline(list) : emptyTasks(doneToday);
  } else {
    const list = done.filter(match).slice(0, 150);
    body = list.length
      ? html`<div class="section-h"><h3>Finished</h3><button class="btn sm" data-act="cleardone">${icon('trash-2', 16)} Clear all</button></div>
        <div class="list">${list.map((t, i) => html`<article class="task done enter ${PRI_CLASS[t.priority]}" style="--n:${i}" data-act="open" data-id="${t.id}">
          <button class="tick on" data-act="untick" data-id="${t.id}" aria-label="Mark not done">${icon('check', 18)}</button>
          <div class="t-main"><div class="t-title">${t.title}</div><div class="t-meta"><span class="m">${icon('circle-check', 14)}${fmtWhen(t.doneAt || t.updatedAt, true)}</span></div></div>
        </article>`)}</div>`
      : html`<div class="empty">${mascot('sleepy')}<h3>Nothing finished yet</h3><p>Tick a task and it lands here, with a little party.</p></div>`;
  }

  return html`
    <section class="hello">
      <div>
        <h1>${greeting(now)}${name}!</h1>
        <p>${sub}</p>
        ${items.length || doneToday ? html`<div class="progress" aria-label="${pct}% done"><i style="width:${pct}%"></i></div>` : ''}
      </div>
      ${mascot(mood)}
    </section>
    <div class="seg icons-wide" role="tablist" style="margin-bottom:16px">
      <button class="${S.taskView === 'smart' ? 'on' : ''}" data-act="view" data-v="smart">${icon('list-ordered', 17)} Smart order</button>
      <button class="${S.taskView === 'timeline' ? 'on' : ''}" data-act="view" data-v="timeline">${icon('gantt-chart', 17)} Timeline</button>
      <button class="${S.taskView === 'done' ? 'on' : ''}" data-act="view" data-v="done">${icon('circle-check', 17)} Done</button>
    </div>
    ${body}`;
}

function emptyTasks(doneToday) {
  return html`<div class="empty">
    ${mascot(doneToday ? 'proud' : 'happy')}
    <h3>${doneToday ? 'All clear!' : 'Your list is empty'}</h3>
    <p>${doneToday ? 'You finished everything. Add the next thing whenever you like.' : 'Tap the yellow + to add a task. Give it a deadline, priority and time needed, and Angel puts your tasks in the best order.'}</p>
    <div class="tip">${icon('wand-sparkles', 16)} Try typing <b>"Submit report Friday 5pm high 2h"</b> and Angel fills in the details.</div>
  </div>`;
}

export function bindTasks(view) {
  view.querySelectorAll('img[data-photo]').length && hydrate(view);
}

export async function onTasksClick(e, el) {
  const act = el.dataset.act;
  const id = el.dataset.id;
  if (act === 'tick') { e.stopPropagation(); await completeTask(id, el); return; }
  if (act === 'untick') { e.stopPropagation(); await undoDone(id); return; }
  if (act === 'open') { const t = S.tasks.find((x) => x.id === id); if (t) openTaskSheet(t); return; }
  if (act === 'view') { S.taskView = el.dataset.v; native.haptic('tick'); rerender(); return; }
  if (act === 'howto') { howItsOrdered(); return; }
  if (act === 'replan') {
    native.haptic('tick');
    rerender();
    toast(`Planned again at ${fmtTime(Date.now())}.`);
    return;
  }
  if (act === 'fixload') {
    const moves = overloadFix(S.tasks, Date.now(), S.settings);
    if (!moves.length) { toast('Nothing needs to move.'); return; }
    const names = moves.map((m) => `"${m.task.title}"`).join(', ');
    if (!(await ask({ title: `Move ${moves.length === 1 ? 'a task' : `${moves.length} tasks`} to tomorrow?`, text: `${names} ${moves.length === 1 ? 'moves' : 'move'} to the same time tomorrow, so today's most important work fits.`, ok: 'Move' }))) return;
    for (const m of moves) {
      const t = S.tasks.find((x) => x.id === m.task.id);
      if (!t) continue;
      t.due = m.newDue;
      if (t.alarm && t.alarm.on && t.alarm.mode !== 'custom') t.alarm.at = null;
      t.updatedAt = Date.now();
      await putTask(t);
      syncAlarm(t);
    }
    native.haptic('confirm');
    toast(moves.length === 1 ? 'Moved to tomorrow.' : `Moved ${moves.length} tasks to tomorrow.`);
    return;
  }
  if (act === 'cleardone') {
    if (await ask({ title: 'Clear finished tasks?', text: 'They will be deleted for good, with their photos.', ok: 'Clear', danger: true })) {
      for (const t of S.tasks.filter((x) => x.done)) { await deletePhotos(t.photos || []); await dropTask(t.id); }
      toast('Cleared.');
    }
  }
}

function howItsOrdered() {
  const R = rulesOf(S.settings);
  sheet({
    title: 'How Angel orders tasks',
    body: html`<div style="font-weight:600">
      <p style="margin-bottom:12px">Angel looks at each task's <b>priority</b>, <b>deadline</b> and <b>time needed</b>, then builds a plan inside your day with these rules. No AI and no internet. Switch any off in Settings.</p>
      ${RULES.map((r, i) => html`<div class="card" style="padding:12px 14px;margin-bottom:10px;${R[r.id] ? '' : 'opacity:.55'}"><b style="font-family:var(--f-head)">${i + 1}. ${r.name}${R[r.id] ? '' : ' (off)'}</b><p class="muted">${r.what}</p></div>`)}
      <p class="muted small">Refresh plans again from this minute. When today's work doesn't fit, Fix it moves the least important tasks to tomorrow. Tasks of an hour or more can be broken into steps from the task itself.</p>
    </div>`,
  });
}

/* ---------- add / edit sheet ---------- */
export async function addTaskFromSuggestion(a, sourceTitle = '') {
  const t = {
    id: uid('t'), title: a.title, notes: sourceTitle ? `From voice note: ${sourceTitle}` : '', priority: a.priority || 'med',
    duration: a.duration || S.settings.defaultDuration || 30, due: a.due ?? null, dueHasTime: a.due != null ? !!a.dueHasTime : false,
    alarm: null, photos: [], done: false, createdAt: Date.now(),
  };
  await putTask(t);
  native.haptic('confirm');
  return t;
}

export function openTaskSheet(existing = null, preset = {}) {
  const isNew = !existing;
  const st = S.settings;
  const f = existing ? JSON.parse(JSON.stringify(existing)) : {
    id: uid('t'), title: '', notes: '', priority: 'med', duration: st.defaultDuration || 30, due: null, dueHasTime: false,
    alarm: null, photos: [], done: false, createdAt: Date.now(), ...preset,
  };
  f.alarm = f.alarm || { on: false, mode: 'due', at: null };
  const touched = new Set();
  const added = [];
  const removed = [];
  let parsed = null;
  let dirty = false;
  let mic = null;

  const body = html`
    <div class="field">
      <div class="rel">
        <input class="input title" id="tt" placeholder="What needs doing?" value="${f.title}" autocomplete="off" enterkeyhint="done">
        ${speechSupport() !== 'none' ? html`<button class="icon-btn in-btn flat" id="tmic" aria-label="Say the task">${icon('mic', 22)}</button>` : ''}
      </div>
      <div class="understood" id="und"></div>
    </div>
    <div class="field"><span class="label">${icon('flag', 17)} Priority</span>
      <div class="chips" id="pri">
        <button class="pick hi" data-p="high">${icon('flag', 16)} High</button>
        <button class="pick med" data-p="med">Medium</button>
        <button class="pick low" data-p="low">Low</button>
      </div>
    </div>
    <div class="field"><span class="label">${icon('calendar', 17)} Deadline</span>
      <div class="chips" id="dueq">
        <button class="pick" data-d="none">None</button>
        <button class="pick" data-d="today">Today</button>
        <button class="pick" data-d="tomorrow">Tomorrow</button>
        <button class="pick" data-d="week">In a week</button>
      </div>
      <div class="row" style="margin-top:10px">
        <input type="date" class="input grow" id="dd" aria-label="Deadline date">
        <input type="time" class="input" id="dt" style="width:156px" aria-label="Deadline time">
      </div>
    </div>
    <div class="field"><span class="label">${icon('timer', 17)} Time needed</span>
      <div class="chips" id="durq">${[15, 30, 45, 60, 90, 120, 180].map((m) => html`<button class="pick" data-m="${m}">${fmtDurShort(m)}</button>`)}</div>
      <div class="row" style="margin-top:10px">
        <button class="icon-btn" data-step="-15" aria-label="Less time">${icon('chevron-left', 20)}</button>
        <b class="grow" id="durv" style="text-align:center;font:600 18px var(--f-head)"></b>
        <button class="icon-btn" data-step="15" aria-label="More time">${icon('chevron-right', 20)}</button>
      </div>
    </div>
    <div class="field">
      <div class="row"><span class="label grow" style="margin:0">${icon('alarm-clock', 17)} Ring an alarm</span><label class="switch"><input type="checkbox" id="aon" aria-label="Ring an alarm"><span></span></label></div>
      <div id="abox" style="margin-top:10px" hidden>
        <div class="chips" id="amode"></div>
        <input type="datetime-local" class="input" id="acustom" style="margin-top:10px" hidden aria-label="Alarm time">
        <p class="small" id="atxt" style="margin-top:8px;font-weight:800"></p>
      </div>
    </div>
    <div class="field">
      <div class="row"><span class="label grow" style="margin:0">${icon('calendar-clock', 17)} At a fixed time</span><label class="switch"><input type="checkbox" id="tfixed" ${f.fixed ? 'checked' : ''} aria-label="At a fixed time"><span></span></label></div>
      <small class="muted">For appointments: it stays at its deadline time and Angel plans other tasks around it.</small>
    </div>
    <div class="field"><span class="label">${icon('image', 17)} Photos</span>
      <div class="photo-add"><button class="btn sm" id="pcam">${icon('camera', 18)} Camera</button><button class="btn sm" id="pgal">${icon('image', 18)} Gallery</button></div>
      <div class="photos" id="ph"></div>
    </div>
    <div class="field"><span class="label">${icon('pencil', 17)} Notes</span>
      <textarea class="textarea" id="nt" placeholder="Anything to remember?">${f.notes || ''}</textarea>
    </div>`;
  const foot = isNew
    ? html`<button class="btn gold big" id="save">${icon('plus', 22)} Add task</button>`
    : html`<button class="btn big icon-only" id="del" aria-label="Delete task">${icon('trash-2', 22)}</button>${Number(f.duration) >= 60 ? html`<button class="btn big icon-only" id="split" aria-label="Break into steps">${icon('scissors', 22)}</button>` : ''}<button class="btn gold big" id="save">${icon('check', 22)} Save</button>`;

  const entry = sheet({
    title: isNew ? 'New task' : 'Edit task',
    body, foot, full: true,
    beforeClose: async () => !dirty || ask({ title: 'Discard changes?', text: 'What you changed here will be lost.', ok: 'Discard', danger: true }),
    onClose: (saved) => {
      mic?.stop();
      if (!saved && added.length) deletePhotos(added);
    },
    onMount: (el) => {
      const $ = (s) => el.querySelector(s);
      const tt = $('#tt'), dd = $('#dd'), dt = $('#dt'), aon = $('#aon'), acustom = $('#acustom'), nt = $('#nt');
      autosize(nt);
      const mark = () => { dirty = true; };

      function paint() {
        el.querySelectorAll('#pri .pick').forEach((b) => b.classList.toggle('on', b.dataset.p === f.priority));
        dd.value = f.due != null ? toDateInput(f.due) : '';
        dt.value = f.due != null && f.dueHasTime ? toTimeInput(f.due) : '';
        dt.disabled = f.due == null;
        const today = toDateInput(Date.now()), tom = toDateInput(Date.now() + 864e5), wk = toDateInput(Date.now() + 7 * 864e5);
        el.querySelectorAll('#dueq .pick').forEach((b) => {
          const v = b.dataset.d;
          const on = v === 'none' ? f.due == null : f.due != null && dd.value === (v === 'today' ? today : v === 'tomorrow' ? tom : wk);
          b.classList.toggle('on', on);
        });
        el.querySelectorAll('#durq .pick').forEach((b) => b.classList.toggle('on', Number(b.dataset.m) === f.duration));
        $('#durv').textContent = fmtDur(f.duration);
        aon.checked = !!f.alarm.on;
        $('#abox').hidden = !f.alarm.on;
        paintAlarm();
      }

      function alarmModes() {
        if (f.due == null) return [['custom', 'Pick a time']];
        if (!f.dueHasTime) return [['morning', 'Morning of that day'], ['eve', 'Evening before'], ['custom', 'Pick a time']];
        return [['due', 'At deadline'], ['b15', '15 min before'], ['b60', '1 h before'], ['start', 'When to start'], ['custom', 'Pick a time']];
      }

      function paintAlarm() {
        if (!f.alarm.on) return;
        const modes = alarmModes();
        if (!modes.some(([m]) => m === f.alarm.mode)) f.alarm.mode = modes[0][0];
        $('#amode').innerHTML = String(html`${modes.map(([m, l]) => html`<button class="pick ${f.alarm.mode === m ? 'on' : ''}" data-am="${m}">${l}</button>`)}`);
        acustom.hidden = f.alarm.mode !== 'custom';
        if (f.alarm.mode === 'custom') {
          if (!f.alarm.at) f.alarm.at = f.due != null && f.dueHasTime ? f.due - 15 * 60000 : Date.now() + 60 * 60000;
          acustom.value = `${toDateInput(f.alarm.at)}T${toTimeInput(f.alarm.at)}`;
        }
        const at = alarmAt(f);
        const txt = $('#atxt');
        if (!at) { txt.textContent = 'Pick when it should ring.'; txt.style.color = 'var(--ink2)'; }
        else if (at <= Date.now()) { txt.textContent = `That time (${fmtWhenPhrase(at)}) has passed. Pick a later one.`; txt.style.color = 'var(--tomato)'; }
        else { txt.textContent = `Rings ${fmtWhenPhrase(at)}`; txt.style.color = 'var(--ink)'; }
      }

      function paintUnderstood() {
        const box = $('#und');
        if (!parsed || !parsed.tokens.length) { box.innerHTML = ''; return; }
        box.innerHTML = String(html`${icon('wand-sparkles', 15)} Got it:
          ${parsed.tokens.map((tk) => tk.type === 'due' ? html`<span class="chip soon">${icon('calendar', 13)}${fmtWhen(tk.value, tk.hasTime)}</span>`
            : tk.type === 'priority' ? html`<span class="chip ${CHIP_CLASS[tk.value]}">${PRI_LABEL[tk.value]}</span>`
              : tk.type === 'duration' ? html`<span class="chip">${icon('timer', 13)}${fmtDurShort(tk.value)}</span>`
                : html`<span class="chip">${icon('alarm-clock', 13)}Alarm</span>`)}
          ${parsed.title && parsed.title !== tt.value.trim() ? html`<span>saves as "${parsed.title}"</span>` : ''}`);
      }

      const reparse = debounce(() => {
        const text = tt.value;
        parsed = text.trim() ? parseTask(text) : null;
        if (parsed) {
          if (parsed.priority && !touched.has('priority')) f.priority = parsed.priority;
          if (parsed.due != null && !touched.has('due')) { f.due = parsed.due; f.dueHasTime = parsed.dueHasTime; }
          if (parsed.duration != null && !touched.has('duration')) f.duration = parsed.duration;
          if (parsed.alarm && !touched.has('alarm')) {
            f.alarm.on = true;
            f.alarm.mode = f.due != null ? (f.dueHasTime ? 'due' : 'morning') : 'custom';
          }
        }
        paint();
        paintUnderstood();
      }, 220);

      tt.addEventListener('input', () => { mark(); reparse(); });
      tt.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tt.blur(); } });
      $('#pri').addEventListener('click', (e) => {
        const b = e.target.closest('[data-p]'); if (!b) return;
        f.priority = b.dataset.p; touched.add('priority'); mark(); native.haptic('tick'); paint();
      });
      $('#dueq').addEventListener('click', (e) => {
        const b = e.target.closest('[data-d]'); if (!b) return;
        touched.add('due'); mark(); native.haptic('tick');
        const v = b.dataset.d;
        if (v === 'none') { f.due = null; f.dueHasTime = false; }
        else {
          const base = new Date(Date.now() + (v === 'tomorrow' ? 1 : v === 'week' ? 7 : 0) * 864e5);
          const keep = f.due != null && f.dueHasTime ? new Date(f.due) : null;
          if (keep) base.setHours(keep.getHours(), keep.getMinutes(), 0, 0); else base.setHours(23, 59, 59, 0);
          f.due = base.getTime(); f.dueHasTime = !!keep;
        }
        paint();
      });
      dd.addEventListener('change', () => {
        touched.add('due'); mark();
        f.due = fromDateTimeInputs(dd.value, f.dueHasTime ? dt.value : '');
        if (f.due == null) f.dueHasTime = false;
        paint();
      });
      dt.addEventListener('change', () => {
        touched.add('due'); mark();
        if (!dd.value) return;
        f.dueHasTime = !!dt.value;
        f.due = fromDateTimeInputs(dd.value, dt.value);
        paint();
      });
      $('#durq').addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]'); if (!b) return;
        f.duration = Number(b.dataset.m); touched.add('duration'); mark(); native.haptic('tick'); paint();
      });
      el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
        f.duration = Math.max(5, Math.min(24 * 60, (f.duration || 30) + Number(b.dataset.step)));
        if (f.duration % 15 && Number(b.dataset.step) < 0) f.duration = Math.max(5, Math.floor(f.duration / 15) * 15);
        touched.add('duration'); mark(); native.haptic('tick'); paint();
      }));
      aon.addEventListener('change', async () => {
        f.alarm.on = aon.checked; touched.add('alarm'); mark();
        if (f.alarm.on) await native.requestAlarmPermissions();
        paint();
      });
      $('#amode').addEventListener('click', (e) => {
        const b = e.target.closest('[data-am]'); if (!b) return;
        f.alarm.mode = b.dataset.am; touched.add('alarm'); mark(); native.haptic('tick'); paint();
      });
      acustom.addEventListener('change', () => {
        const [d, t] = acustom.value.split('T');
        f.alarm.at = fromDateTimeInputs(d, t || '09:00'); mark(); paintAlarm();
      });
      nt.addEventListener('input', mark);

      async function addFrom(camera) {
        const files = await pickFiles({ camera });
        if (!files.length) return;
        const ids = await addPhotos(files, 'task');
        added.push(...ids);
        f.photos.push(...ids);
        mark();
        paintPhotos();
      }
      $('#pcam').addEventListener('click', () => addFrom(true));
      $('#pgal').addEventListener('click', () => addFrom(false));
      function paintPhotos() {
        const ph = $('#ph');
        ph.innerHTML = String(html`${f.photos.map((p, i) => html`<div class="polaroid" style="--r:${i % 2 ? 2.5 : -2}deg"><img alt="Task photo" data-photo="${p}" data-view="${p}"><button class="x" data-rm="${p}" aria-label="Remove photo">${icon('x', 16)}</button></div>`)}`);
        hydrate(ph);
      }
      $('#ph').addEventListener('click', async (e) => {
        const rm = e.target.closest('[data-rm]');
        if (rm) { f.photos = f.photos.filter((x) => x !== rm.dataset.rm); removed.push(rm.dataset.rm); mark(); paintPhotos(); return; }
        const v = e.target.closest('[data-view]');
        if (v) lightbox(await photoURL(v.dataset.view, { thumb: false }));
      });

      const micBtn = $('#tmic');
      micBtn?.addEventListener('click', () => {
        if (mic) { mic.stop(); return; }
        micBtn.style.background = 'var(--pink)';
        micBtn.classList.remove('flat');
        native.haptic('tick');
        // A short pause ("submit the report… by Friday") doesn't end it; two quiet seconds do.
        let quiet = 0;
        mic = listen({
          lang: S.settings.lang,
          onHint: (m) => toast(m),
          onPartial: (p) => { clearTimeout(quiet); if (p) tt.placeholder = p + '…'; },
          onPiece: (text) => {
            tt.value = (tt.value.trim() + ' ' + text.replace(/[.।]+$/, '')).trim(); mark(); reparse();
            clearTimeout(quiet); quiet = setTimeout(() => mic?.stop(), 2000);
          },
          onState: (s) => { if (s === 'stopped') { clearTimeout(quiet); mic = null; micBtn.style.background = ''; micBtn.classList.add('flat'); tt.placeholder = 'What needs doing?'; } },
          onError: (m) => { toast(m); },
        });
      });

      $('#save').addEventListener('click', async () => {
        let title = tt.value.trim();
        if (parsed && parsed.tokens.length && parsed.title) title = parsed.title;
        if (!title) { tt.classList.add('shake'); tt.focus(); setTimeout(() => tt.classList.remove('shake'), 450); return; }
        f.title = title;
        f.notes = nt.value.trim();
        f.fixed = !!$('#tfixed')?.checked;
        if (f.fixed && (f.due == null || !f.dueHasTime)) { toast('A fixed-time task needs a deadline with a time.'); return; }
        if (f.alarm.on && f.alarm.mode !== 'custom') f.alarm.at = alarmAt(f);
        const at = alarmAt(f);
        if (f.alarm.on && (!at || at <= Date.now())) { toast('The alarm time has passed. Pick a later time or switch the alarm off.'); return; }
        await deletePhotos(removed);
        await putTask(f);
        const ok = syncAlarm(f);
        dirty = false;
        entry.close(true);
        native.haptic('confirm');
        if (f.alarm.on && !ok) toast('Android blocked the alarm. Open Settings > Alarms to allow it.');
        else toast(isNew ? `Added "${f.title}"` : 'Saved.');
      });
      $('#split')?.addEventListener('click', async () => {
        const parts = breakDown({ ...f, title: tt.value.trim() || f.title });
        if (!parts.length) { toast('Only tasks of an hour or more can be broken down.'); return; }
        if (!(await ask({ title: `Break into ${parts.length} steps?`, text: `${parts.map((x) => fmtDurShort(x.duration)).join(' + ')}, each with the same priority and deadline. The original task is replaced.`, ok: 'Break it' }))) return;
        native.cancelAlarm(f.id);
        const base = Date.now();
        for (const [i, part] of parts.entries()) {
          await putTask({ ...part, id: uid('t'), alarm: null, photos: i === 0 ? [...(f.photos || [])] : [], done: false, createdAt: base + i, updatedAt: base + i });
        }
        await dropTask(f.id);
        dirty = false;
        entry.close(true);
        native.haptic('confirm');
        toast(`Broken into ${parts.length} steps.`);
      });
      $('#del')?.addEventListener('click', async () => {
        if (!(await ask({ title: 'Delete this task?', text: `"${f.title}" and its photos will be gone for good.`, ok: 'Delete', danger: true }))) return;
        native.cancelAlarm(f.id);
        await deletePhotos([...(existing?.photos || []), ...added]);
        await dropTask(f.id);
        dirty = false;
        entry.close(true);
        toast('Task deleted.');
      });

      paint();
      paintPhotos();
      if (isNew && !preset.title) setTimeout(() => tt.focus(), 380);
      if (preset.title) reparse();
    },
  });
}

