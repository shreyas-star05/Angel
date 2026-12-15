// Settings sheet, alarm health checks, and backup / restore.
import { S, saveSettings, load, rerender } from './store.js';
import * as db from './db.js';
import { html, icon, bufToB64, b64ToBuf, fmtWhen, minutesToInput, inputToMinutes, fmtDur } from './util.js';
import { sheet, ask, toast, pickFiles } from './ui.js';
import { native, inApp, saveFile } from './native.js';
import { LANGS, pickLanguage } from './voice.js';
import { changePasswordFlow, forgotFlow, lockJournal } from './journal.js';
import { syncAllAlarms } from './tasks.js';
import { RULES, rulesOf } from './planner.js';

export function openSettings() {
  const st = S.settings;
  const a = native.alarmStatus();
  const mark = (ok) => (ok ? html`<span class="ok">${icon('circle-check', 22)}</span>` : html`<span class="bad">${icon('info', 22)}</span>`);
  const langName = (LANGS.find((l) => l[0] === st.lang) || LANGS[0])[1];
  const entry = sheet({
    title: 'Settings',
    full: true,
    body: html`
      <section class="card set-card">
        <h3>${icon('heart', 18)} You</h3>
        <div class="set-row"><div class="grow"><b>Your name</b><small>Angel greets you with it.</small></div></div>
        <input class="input" id="sname" value="${st.name || ''}" placeholder="Your name" maxlength="30" style="margin-bottom:14px">
      </section>

      <section class="card set-card">
        <h3>${icon('sun', 18)} Look and sound</h3>
        <div class="set-row"><div class="grow"><b>Theme</b></div></div>
        <div class="seg" id="stheme" style="margin-bottom:12px">
          <button data-t="system" class="${st.theme === 'system' ? 'on' : ''}">${icon('monitor', 16)} Auto</button>
          <button data-t="light" class="${st.theme === 'light' ? 'on' : ''}">${icon('sun', 16)} Light</button>
          <button data-t="dark" class="${st.theme === 'dark' ? 'on' : ''}">${icon('moon', 16)} Dark</button>
        </div>
        <div class="set-row"><div class="grow"><b>Happy sounds</b><small>A little pop when you finish a task.</small></div><label class="switch"><input type="checkbox" id="ssound" ${st.sounds ? 'checked' : ''} aria-label="Happy sounds"><span></span></label></div>
      </section>

      <section class="card set-card">
        <h3>${icon('gantt-chart', 18)} Planner</h3>
        <div class="set-row"><div class="grow"><b>My day</b><small>Smart order and the timeline only plan work inside these hours.</small></div></div>
        <div class="row" style="margin-bottom:12px"><input type="time" class="input grow" id="sds" value="${minutesToInput(st.dayStart)}" aria-label="Day starts"><span class="muted" style="font-weight:800">to</span><input type="time" class="input grow" id="sde" value="${minutesToInput(st.dayEnd)}" aria-label="Day ends"></div>
        <div class="set-row"><div class="grow"><b>Usual time needed</b><small>Used when you don't set one.</small></div>
          <select class="input" id="sdur" style="width:auto">${[15, 30, 45, 60, 90].map((m) => html`<option value="${m}" ${st.defaultDuration === m ? 'selected' : ''}>${fmtDur(m)}</option>`)}</select></div>
      </section>

      <section class="card set-card" id="srules">
        <h3>${icon('list-ordered', 18)} How Angel orders tasks</h3>
        <p class="muted small" style="margin-bottom:10px">Ten rules a good personal assistant would weigh. No AI and no internet: switch off any you don't want.</p>
        ${RULES.map((r) => html`<div class="set-row"><div class="grow"><b>${r.name}</b><small>${r.what}</small></div><label class="switch"><input type="checkbox" data-rule="${r.id}" ${rulesOf(st)[r.id] ? 'checked' : ''} aria-label="${r.name}"><span></span></label></div>`)}
        <div class="set-row"><div class="grow"><b>Lunch</b><small>Kept free when Protected lunch is on.</small></div></div>
        <div class="row" style="margin-bottom:12px"><input type="time" class="input grow" id="sls" value="${minutesToInput(st.lunchStart ?? 780)}" aria-label="Lunch starts"><span class="muted" style="font-weight:800">to</span><input type="time" class="input grow" id="sle" value="${minutesToInput(st.lunchEnd ?? 825)}" aria-label="Lunch ends"></div>
        <div class="set-row"><div class="grow"><b>Best hours</b><small>Energy match puts focus work here.</small></div></div>
        <div class="seg" id="speak" style="margin-bottom:6px">
          <button data-p="morning" class="${(st.peak || 'morning') === 'morning' ? 'on' : ''}">${icon('sun', 16)} Morning person</button>
          <button data-p="evening" class="${st.peak === 'evening' ? 'on' : ''}">${icon('moon', 16)} Evening person</button>
        </div>
      </section>

      <section class="card set-card">
        <h3>${icon('mic', 18)} Voice</h3>
        <div class="set-row"><div class="grow"><b>Language you speak</b><small>${langName}</small></div><button class="btn sm" id="slang">Change</button></div>
        ${inApp ? html`<div class="set-row"><div class="grow"><b>Work offline</b><small>Download your phone's offline speech pack for this language, so voice notes never need internet.</small></div><button class="btn sm" id="spack">${icon('download', 16)} Get</button></div>` : ''}
      </section>

      <section class="card set-card">
        <h3>${icon('alarm-clock', 18)} Alarms</h3>
        ${a.web ? html`<div class="set-row"><div class="grow"><b>Browser preview</b><small>Here alarms only ring while this page is open. In the Angel app they ring even when it's closed.</small></div></div>` : html`
        <div class="set-row"><div class="grow"><b>Notifications</b><small>${a.notifications ? 'Allowed' : 'Off: alarms cannot ring'}</small></div>${a.notifications ? mark(true) : html`<button class="btn sm gold" data-fix="notifications">Allow</button>`}</div>
        <div class="set-row"><div class="grow"><b>Exact alarms</b><small>${a.exact ? 'Allowed: they ring on the minute' : 'Off: they may ring late'}</small></div>${a.exact ? mark(true) : html`<button class="btn sm gold" data-fix="exact">Allow</button>`}</div>
        <div class="set-row"><div class="grow"><b>Full-screen alarm</b><small>${a.fullScreen ? 'Allowed: shows over the lock screen' : 'Off: shows as a notification only'}</small></div>${a.fullScreen ? mark(true) : html`<button class="btn sm gold" data-fix="fullscreen">Allow</button>`}</div>
        <div class="set-row"><div class="grow"><b>Battery</b><small>${a.battery ? 'Not restricted' : 'Some phones (Xiaomi, Realme, Oppo, Vivo, OnePlus) stop apps to save battery. Set Angel to "No restrictions" and allow Autostart.'}</small></div>${a.battery ? mark(true) : html`<button class="btn sm gold" data-fix="battery">Fix</button>`}</div>`}
        <div class="set-row"><div class="grow"><b>Try it</b><small>Rings in 10 seconds. Lock your phone to see the full-screen alarm.</small></div><button class="btn sm pink" id="stest">${icon('bell-ring', 16)} Test</button></div>
      </section>

      <section class="card set-card">
        <h3>${icon('book-heart', 18)} Journal</h3>
        <div class="set-row"><div class="grow"><b>Locks itself</b><small>When you leave the app for a minute, or the Journal tab for two.</small></div><button class="btn sm" id="slock">${icon('lock', 16)} Lock now</button></div>
        <div class="set-row"><div class="grow"><b>Password</b><small>Change it any time. Entries stay as they are.</small></div><button class="btn sm" id="spw">Change</button></div>
        <div class="set-row"><div class="grow"><b>Forgot it?</b><small>Start a new empty journal. Old entries are deleted.</small></div><button class="btn sm danger" id="sforgot">Start over</button></div>
      </section>

      <section class="card set-card">
        <h3>${icon('download', 18)} Backup</h3>
        <div class="set-row"><div class="grow"><b>Save a backup file</b><small>${st.lastBackup ? `Last saved ${fmtWhen(st.lastBackup)}.` : 'Never saved yet.'} Includes tasks, notes, photos and the journal (still locked with your password).</small></div><button class="btn sm gold" id="sbak">Save</button></div>
        <div class="set-row"><div class="grow"><b>Restore</b><small>Replaces everything in Angel with a backup file.</small></div><button class="btn sm" id="sres">${icon('upload', 16)} Open</button></div>
      </section>

      <p class="credit">Angel 1.0 · Everything stays on this phone.<br>No account, no ads, no internet access.<br><br>Made with ${icon('heart', 16)} by Shreyas</p>`,
    onMount: (el) => {
      const $ = (s) => el.querySelector(s);
      $('#sname').addEventListener('change', (e) => saveSettings({ name: e.target.value.trim() }));
      $('#stheme').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        $('#stheme').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        await saveSettings({ theme: b.dataset.t });
        window.dispatchEvent(new Event('angel:theme'));
      });
      $('#ssound').addEventListener('change', (e) => saveSettings({ sounds: e.target.checked }));
      const day = () => {
        const s = inputToMinutes($('#sds').value), en = inputToMinutes($('#sde').value);
        if (en - s < 60) { toast('Your day needs at least an hour.'); $('#sds').value = minutesToInput(S.settings.dayStart); $('#sde').value = minutesToInput(S.settings.dayEnd); return; }
        saveSettings({ dayStart: s, dayEnd: Math.min(en, 1439) });
      };
      $('#sds').addEventListener('change', day);
      $('#sde').addEventListener('change', day);
      $('#sdur').addEventListener('change', (e) => saveSettings({ defaultDuration: Number(e.target.value) }));
      document.querySelectorAll('#srules [data-rule]').forEach((box) => box.addEventListener('change', (e) => {
        saveSettings({ rules: { ...rulesOf(S.settings), [e.target.dataset.rule]: e.target.checked } });
      }));
      const lunch = () => {
        const s = inputToMinutes($('#sls').value), en = inputToMinutes($('#sle').value);
        if (en <= s || en - s > 180) { toast('Lunch needs an end after its start, up to 3 hours.'); $('#sls').value = minutesToInput(S.settings.lunchStart ?? 780); $('#sle').value = minutesToInput(S.settings.lunchEnd ?? 825); return; }
        saveSettings({ lunchStart: s, lunchEnd: en });
      };
      $('#sls').addEventListener('change', lunch);
      $('#sle').addEventListener('change', lunch);
      document.querySelectorAll('#speak button').forEach((b) => b.addEventListener('click', () => {
        document.querySelectorAll('#speak button').forEach((x) => x.classList.toggle('on', x === b));
        saveSettings({ peak: b.dataset.p });
      }));
      $('#slang').addEventListener('click', () => { entry.close(); pickLanguage(); });
      $('#spack')?.addEventListener('click', () => toast(native.downloadVoicePack(S.settings.lang)));
      el.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', async () => {
        if (b.dataset.fix === 'notifications') await native.requestAlarmPermissions();
        else native.openSettings(b.dataset.fix);
        entry.close();
      }));
      $('#stest').addEventListener('click', async () => {
        await native.requestAlarmPermissions();
        const ok = native.scheduleAlarm('test', Date.now() + 10000, 'Test alarm', "This is how Angel's alarms ring.");
        toast(ok ? 'Test alarm set for 10 seconds from now.' : 'Android blocked the alarm. Check the items above.');
      });
      $('#slock').addEventListener('click', () => { lockJournal(); toast('Journal locked.'); });
      $('#spw').addEventListener('click', () => changePasswordFlow());
      $('#sforgot').addEventListener('click', () => forgotFlow());
      $('#sbak').addEventListener('click', async () => {
        const btn = $('#sbak');
        btn.disabled = true; btn.textContent = 'Packing…';
        try {
          const r = await backup();
          if (r.ok) { await saveSettings({ lastBackup: Date.now() }); toast(r.message || 'Backup saved.'); entry.close(); }
          else if (r.message) toast(r.message);
        } catch (e) {
          toast('Could not make the backup.');
        }
        btn.disabled = false; btn.textContent = 'Save';
      });
      $('#sres').addEventListener('click', async () => {
        const files = await pickFiles({ accept: '.json,application/json,text/plain,*/*', multiple: false });
        if (!files.length) return;
        await restore(files[0]);
        entry.close();
      });
    },
  });
}

/* ---------- backup ---------- */
const enc64 = (v) => (v == null ? null : bufToB64(v instanceof Uint8Array ? v : new Uint8Array(v)));
const dec64 = (s) => (s == null ? null : b64ToBuf(s));

async function backup() {
  const photos = await db.all('photos');
  const out = {
    app: 'Angel', kind: 'backup', v: 1, exportedAt: Date.now(),
    settings: S.settings,
    tasks: await db.all('tasks'),
    notes: await db.all('notes'),
    journal: null,
    photos: [],
  };
  const meta = await db.kvGet('journalMeta', null);
  if (meta) {
    const rows = await db.all('journal');
    out.journal = {
      meta: { ...meta, salt: enc64(meta.salt), iv: enc64(meta.iv), wrapped: enc64(meta.wrapped) },
      entries: rows.map((r) => ({ id: r.id, iv: enc64(r.iv), ct: enc64(r.ct), updatedAt: r.updatedAt })),
    };
  }
  for (const p of photos) {
    const o = { id: p.id, owner: p.owner, mime: p.mime, w: p.w, h: p.h, createdAt: p.createdAt, enc: !!p.enc };
    if (p.enc) Object.assign(o, { iv: enc64(p.iv), data: enc64(p.data), tiv: enc64(p.tiv), thumb: enc64(p.thumb) });
    else Object.assign(o, { data: enc64(await p.data.arrayBuffer()), thumb: enc64(await p.thumb.arrayBuffer()) });
    out.photos.push(o);
  }
  const d = new Date();
  const name = `Angel backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  return saveFile(name, 'application/json', JSON.stringify(out));
}

async function restore(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { toast("That file isn't an Angel backup."); return; }
  if (!data || data.app !== 'Angel' || data.kind !== 'backup') { toast("That file isn't an Angel backup."); return; }
  const ok = await ask({
    title: 'Replace everything?',
    text: `This backup is from ${fmtWhen(data.exportedAt)}. Everything now in Angel will be replaced by it. The journal will need that backup's password.`,
    ok: 'Restore', danger: true,
  });
  if (!ok) return;
  for (const s of ['tasks', 'notes', 'journal', 'photos']) await db.clear(s);
  await db.putMany('tasks', data.tasks || []);
  await db.putMany('notes', data.notes || []);
  const photos = (data.photos || []).map((p) => {
    const o = { id: p.id, owner: p.owner, mime: p.mime || 'image/jpeg', w: p.w, h: p.h, createdAt: p.createdAt, enc: !!p.enc };
    if (p.enc) Object.assign(o, { iv: dec64(p.iv), data: dec64(p.data), tiv: dec64(p.tiv), thumb: dec64(p.thumb) });
    else Object.assign(o, { data: new Blob([dec64(p.data)], { type: o.mime }), thumb: new Blob([dec64(p.thumb)], { type: o.mime }) });
    return o;
  });
  await db.putMany('photos', photos);
  if (data.journal?.meta) {
    const m = data.journal.meta;
    await db.kvSet('journalMeta', { ...m, salt: dec64(m.salt), iv: dec64(m.iv), wrapped: dec64(m.wrapped) });
    await db.putMany('journal', (data.journal.entries || []).map((r) => ({ id: r.id, iv: dec64(r.iv), ct: dec64(r.ct), updatedAt: r.updatedAt })));
  } else {
    await db.kvDel('journalMeta');
  }
  if (data.settings) await db.kvSet('settings', { ...data.settings, onboarded: true });
  S.journal.key = null;
  S.journal.entries = [];
  await load();
  syncAllAlarms();
  window.dispatchEvent(new Event('angel:theme'));
  rerender();
  toast('Backup restored.');
}
