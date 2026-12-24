// Journal tab: password-locked, encrypted diary with moods and photos.
import { S, rerender } from './store.js';
import * as db from './db.js';
import { createVault, openVault, changePassword, sealJSON, openJSON, cryptoAvailable } from './crypto.js';
import { joinSpeech, html, icon, uid, fmtLongDate, firstWords, toDateInput, fromDateTimeInputs, startOfDay } from './util.js';
import { sheet, ask, toast, autosize, pickFiles, lightbox, celebrate } from './ui.js';
import { native, listen, speechSupport } from './native.js';
import { addPhotos, deletePhotos, hydrate, photoURL, forgetEncrypted } from './photos.js';
import { lockArt, moodFace, MOODS } from './art.js';

const J = () => S.journal;
let pendingDraft = null;
let wrongTries = 0;
let waitUntil = 0;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const journalOpen = () => J().state === 'open';

export function lockJournal() {
  if (J().state !== 'open') return;
  J().key = null;
  J().entries = [];
  J().state = 'locked';
  forgetEncrypted();
  rerender();
}

/** Locks after 2 minutes away from the Journal tab, or 1 minute with the app in the background. */
export function maybeAutoLock(awayMs, limit) {
  if (J().state === 'open' && awayMs >= limit) lockJournal();
}

async function loadEntries() {
  const rows = await db.all('journal');
  const out = [];
  for (const r of rows) {
    try { out.push({ ...(await openJSON(J().key, r)), id: r.id }); } catch (e) { console.warn('entry unreadable', r.id); }
  }
  J().entries = out.sort((a, b) => b.date - a.date || b.createdAt - a.createdAt);
}

async function saveEntry(e) {
  e.updatedAt = Date.now();
  const box = await sealJSON(J().key, { ...e });
  await db.put('journal', { id: e.id, iv: box.iv, ct: box.ct, updatedAt: e.updatedAt });
  const i = J().entries.findIndex((x) => x.id === e.id);
  if (i >= 0) J().entries[i] = e; else J().entries.push(e);
  J().entries.sort((a, b) => b.date - a.date || b.createdAt - a.createdAt);
  rerender();
}

async function deleteEntry(e) {
  await deletePhotos(e.photos || []);
  await db.del('journal', e.id);
  J().entries = J().entries.filter((x) => x.id !== e.id);
  rerender();
}

/* ---------- views ---------- */
function setupView() {
  if (!cryptoAvailable()) {
    return html`<section class="card lockcard">${lockArt()}<h2>Journal needs a secure page</h2><p>This browser blocks the encryption the journal uses. It works in the Angel app.</p></section>`;
  }
  return html`<section class="card lockcard">
    ${lockArt()}
    <h2>Your private journal</h2>
    <p>Pick a password. Every entry and photo is locked with it, right here on this phone.</p>
    <form id="jsetup" autocomplete="off" style="text-align:left">
      <div class="field rel"><input class="input" type="password" id="p1" placeholder="Password (4+ characters)" autocomplete="new-password"><button type="button" class="icon-btn in-btn flat" data-eye aria-label="Show password" style="color:var(--ink)">${icon('eye', 20)}</button></div>
      <div class="field"><input class="input" type="password" id="p2" placeholder="Type it again" autocomplete="new-password"></div>
      <div class="field"><input class="input" type="text" id="ph" placeholder="Hint for yourself (optional)" maxlength="60"></div>
      <button class="btn gold big wide" type="submit">${icon('lock', 20)} Create my journal</button>
    </form>
    <p class="hint">Forget it and the entries can't be opened by anyone, not even Angel. Choose something you'll remember.</p>
  </section>`;
}

function lockedView() {
  const hint = J().meta?.hint;
  return html`<section class="card lockcard">
    ${lockArt()}
    <h2>Journal locked</h2>
    <p>Enter your password to read and write.</p>
    <form id="junlock" autocomplete="off" style="text-align:left">
      <div class="field rel" id="pwf"><input class="input" type="password" id="pw" placeholder="Password" autocomplete="current-password" enterkeyhint="go"><button type="button" class="icon-btn in-btn flat" data-eye aria-label="Show password" style="color:var(--ink)">${icon('eye', 20)}</button></div>
      <button class="btn gold big wide" type="submit" id="ub">${icon('lock-open', 20)} Unlock</button>
    </form>
    ${hint ? html`<p class="hint">Hint: ${hint}</p>` : ''}
    <button class="btn ghost" style="color:#fff;margin-top:6px" data-act="forgot">Forgot password?</button>
  </section>`;
}

function entryCard(e, i) {
  const d = new Date(e.date);
  return html`<article class="card entry enter" style="--n:${i}" data-act="openentry" data-id="${e.id}">
    <div class="date"><b>${d.getDate()}</b><span>${WD[d.getDay()]}</span></div>
    <div class="body">
      <h4>${moodFace(e.mood || 3)}<span>${e.title || firstWords(e.body, 6) || 'Untitled'}</span></h4>
      ${e.body ? html`<p class="pv">${e.body}</p>` : ''}
      ${e.photos?.length ? html`<div class="strip">${e.photos.slice(0, 4).map((p) => html`<img alt="" data-photo="${p}">`)}</div>` : ''}
    </div>
  </article>`;
}

function openView() {
  const q = S.query.trim().toLowerCase();
  const list = J().entries.filter((e) => !q || ((e.title || '') + ' ' + (e.body || '')).toLowerCase().includes(q));
  const today = startOfDay(Date.now());
  const wroteToday = J().entries.some((e) => startOfDay(e.date) === today);
  const groups = [];
  for (const e of list) {
    const d = new Date(e.date);
    const key = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, items: [] }));
    g.items.push(e);
  }
  let n = 0;
  return html`
    ${!q && !wroteToday ? html`<section class="card today-card">
      <h3>How was today?</h3>
      <div class="moods">${MOODS.map((m) => html`<button class="mood" data-act="quickmood" data-m="${m.v}" aria-label="${m.label}">${moodFace(m.v)}<span>${m.label}</span></button>`)}</div>
    </section>` : ''}
    ${groups.map((g) => html`<h4 class="month-h">${g.key}</h4><div class="list">${g.items.map((e) => entryCard(e, n++))}</div>`)}
    ${!list.length && q ? html`<p class="muted" style="text-align:center;margin-top:30px;font-weight:700">No entries match "${S.query}".</p>` : ''}
    ${!J().entries.length ? html`<p class="muted" style="text-align:center;margin-top:26px;font-weight:700">Your first entry is one tap away. Pick a mood above or tap the purple pen.</p>` : ''}`;
}

export function journalView() {
  const st = J().state;
  if (st === 'setup') return setupView();
  if (st === 'locked') return lockedView();
  return openView();
}

export function bindJournal(view) {
  view.querySelectorAll('[data-eye]').forEach((b) => b.addEventListener('click', () => {
    const inputs = b.closest('form').querySelectorAll('input[type=password], input[data-shown]');
    inputs.forEach((i) => { if (i.type === 'password') { i.type = 'text'; i.dataset.shown = '1'; } else { i.type = 'password'; delete i.dataset.shown; } });
  }));
  view.querySelector('#jsetup')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = view.querySelector('#p1').value, p2 = view.querySelector('#p2').value, hint = view.querySelector('#ph').value.trim();
    if (p1.length < 4) { toast('Use at least 4 characters.'); return; }
    if (p1 !== p2) { toast("The two passwords don't match."); return; }
    if (hint && p1.toLowerCase().includes(hint.toLowerCase())) { toast("The hint gives the password away. Try a different hint."); return; }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Locking it up…';
    try {
      const { meta, key } = await createVault(p1, hint);
      await db.kvSet('journalMeta', meta);
      Object.assign(J(), { meta, key, entries: [], state: 'open' });
      native.haptic('confirm');
      celebrate(btn);
      toast('Journal ready. Only your password opens it.');
      rerender();
      if (pendingDraft) { const d = pendingDraft; pendingDraft = null; setTimeout(() => openEditor(null, d), 400); }
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Create my journal';
      toast('Could not set up the journal here.');
    }
  });
  view.querySelector('#junlock')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = view.querySelector('#pw');
    if (Date.now() < waitUntil) { toast(`Too many tries. Wait ${Math.ceil((waitUntil - Date.now()) / 1000)} s.`); return; }
    if (!pw.value) { pw.focus(); return; }
    const btn = view.querySelector('#ub');
    btn.disabled = true; btn.textContent = 'Unlocking…';
    try {
      J().key = await openVault(pw.value, J().meta);
      wrongTries = 0;
      await loadEntries();
      J().state = 'open';
      native.haptic('confirm');
      rerender();
      if (pendingDraft) { const d = pendingDraft; pendingDraft = null; setTimeout(() => openEditor(null, d), 300); }
    } catch (err) {
      btn.disabled = false; btn.innerHTML = String(html`${icon('lock-open', 20)} Unlock`);
      wrongTries++;
      if (wrongTries >= 5) { waitUntil = Date.now() + 30000; wrongTries = 0; }
      native.haptic('reject');
      const f = view.querySelector('#pwf');
      f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
      pw.value = '';
      toast(err.code === 'wrong-password' ? "That's not the password. Try again." : 'Could not open the journal.');
    }
  });
  if (J().state === 'open') hydrate(view, J().key);
}

export async function onJournalClick(e, el) {
  const act = el.dataset.act;
  if (act === 'forgot') { forgotFlow(); return; }
  if (!journalOpen()) return;
  if (act === 'quickmood') { native.haptic('tick'); openEditor(null, { mood: Number(el.dataset.m) }); }
  else if (act === 'openentry') { const en = J().entries.find((x) => x.id === el.dataset.id); if (en) openEditor(en); }
}

export function newEntry() {
  if (journalOpen()) openEditor(null, {});
}

/** From a voice note: opens a new entry with the text (asks to unlock first if needed). */
export function journalFromText(text, date = Date.now()) {
  const draft = { body: text, date: startOfDay(date) + 12 * 3600000 };
  window.dispatchEvent(new CustomEvent('angel:tab', { detail: 'journal' }));
  if (journalOpen()) setTimeout(() => openEditor(null, draft), 350);
  else { pendingDraft = draft; toast(J().state === 'setup' ? 'Set up your journal first. The note will be waiting.' : 'Unlock your journal and the note will be waiting.'); }
}

/* ---------- editor ---------- */
function openEditor(existing, preset = {}) {
  const isNew = !existing;
  const e = existing ? JSON.parse(JSON.stringify(existing)) : {
    id: uid('j'), date: startOfDay(Date.now()) + 12 * 3600000, mood: 3, title: '', body: '', photos: [], createdAt: Date.now(), ...preset,
  };
  const added = [], removed = [];
  let dirty = isNew && !!(preset.body);
  let mic = null;
  const entry = sheet({
    title: isNew ? 'New entry' : fmtLongDate(e.date),
    full: true,
    body: html`
      <div class="row" style="margin-bottom:14px"><span class="label grow" style="margin:0">${icon('calendar', 17)} Day</span><input type="date" class="input" id="jd" style="width:auto" value="${toDateInput(e.date)}" aria-label="Day"></div>
      <div class="moods" id="jm" style="margin-bottom:18px">${MOODS.map((m) => html`<button class="mood ${e.mood === m.v ? 'on' : ''}" data-m="${m.v}" aria-label="${m.label}">${moodFace(m.v)}<span>${m.label}</span></button>`)}</div>
      <div class="field"><input class="input title" id="jt" placeholder="Title (optional)" value="${e.title || ''}" style="padding-right:14px"></div>
      <div class="field rel">
        <textarea class="textarea selectable" id="jb" placeholder="Write about your day… what happened, how you felt, what you're grateful for." style="min-height:200px;padding-bottom:56px">${e.body || ''}</textarea>
        ${speechSupport() !== 'none' ? html`<button class="icon-btn" id="jmic" style="position:absolute;right:10px;bottom:10px;background:var(--violet2)" aria-label="Speak">${icon('mic', 22)}</button>` : ''}
      </div>
      <div class="field"><span class="label">${icon('image', 17)} Photos</span>
        <div class="photo-add"><button class="btn sm" id="jcam">${icon('camera', 18)} Camera</button><button class="btn sm" id="jgal">${icon('image', 18)} Gallery</button></div>
        <div class="photos" id="jph"></div>
      </div>
      <p class="small muted" style="font-weight:700;display:flex;gap:6px;align-items:center">${icon('lock', 15)} Saved encrypted on this phone.</p>`,
    foot: isNew
      ? html`<button class="btn violet big" id="jsave">${icon('check', 22)} Save entry</button>`
      : html`<button class="btn big icon-only" id="jdel" aria-label="Delete entry">${icon('trash-2', 22)}</button><button class="btn violet big" id="jsave">${icon('check', 22)} Save</button>`,
    beforeClose: async () => !dirty || ask({ title: 'Discard changes?', text: 'What you wrote here will be lost.', ok: 'Discard', danger: true }),
    onClose: (saved) => { mic?.stop(); if (!saved && added.length) deletePhotos(added); },
    onMount: (el) => {
      const $ = (s) => el.querySelector(s);
      const jb = $('#jb'), jt = $('#jt');
      autosize(jb);
      const mark = () => { dirty = true; };
      jb.addEventListener('input', mark);
      jt.addEventListener('input', mark);
      $('#jd').addEventListener('change', (ev) => { const v = fromDateTimeInputs(ev.target.value, '12:00'); if (v) { e.date = v; mark(); } });
      $('#jm').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-m]'); if (!b) return;
        e.mood = Number(b.dataset.m); mark(); native.haptic('tick');
        $('#jm').querySelectorAll('.mood').forEach((m) => m.classList.toggle('on', m === b));
      });
      const paintPhotos = () => {
        const ph = $('#jph');
        ph.innerHTML = String(html`${e.photos.map((p, i) => html`<div class="polaroid" style="--r:${i % 2 ? 2.5 : -2}deg"><img alt="Journal photo" data-photo="${p}" data-view="${p}"><button class="x" data-rm="${p}" aria-label="Remove photo">${icon('x', 16)}</button></div>`)}`);
        hydrate(ph, J().key);
      };
      const addFrom = async (camera) => {
        const files = await pickFiles({ camera });
        if (!files.length || !J().key) return;
        const ids = await addPhotos(files, 'journal', J().key);
        added.push(...ids); e.photos.push(...ids); mark(); paintPhotos();
      };
      $('#jcam').addEventListener('click', () => addFrom(true));
      $('#jgal').addEventListener('click', () => addFrom(false));
      $('#jph').addEventListener('click', async (ev) => {
        const rm = ev.target.closest('[data-rm]');
        if (rm) { e.photos = e.photos.filter((x) => x !== rm.dataset.rm); removed.push(rm.dataset.rm); mark(); paintPhotos(); return; }
        const v = ev.target.closest('[data-view]');
        if (v) lightbox(await photoURL(v.dataset.view, { thumb: false, key: J().key }));
      });
      const micBtn = $('#jmic');
      micBtn?.addEventListener('click', () => {
        if (mic) { mic.stop(); return; }
        micBtn.style.background = 'var(--pink)';
        native.haptic('tick');
        // What's said goes after what's already there. If you type meanwhile, your typing stays and speech goes on after it.
        let before = jb.value.trim(), said = [], shown = null;
        mic = listen({
          lang: S.settings.lang,
          onHint: (m) => toast(m),
          onPiece: (t) => {
            if (!t.trim()) return;
            if (shown !== null && jb.value !== shown) { before = jb.value.trim(); said = []; }
            said.push(t);
            shown = jb.value = [before, ...joinSpeech(said)].filter(Boolean).join(' ');
            jb.dispatchEvent(new Event('input'));
          },
          onState: (st) => { if (st === 'stopped') { mic = null; micBtn.style.background = 'var(--violet2)'; } },
          onError: (m) => toast(m),
        });
        toast('Listening… tap the mic again to stop.');
      });
      $('#jsave').addEventListener('click', async () => {
        e.title = jt.value.trim();
        e.body = jb.value.trim();
        if (!e.body && !e.title && !e.photos.length) { toast('Write something first.'); return; }
        if (!J().key) { toast('The journal locked. Unlock it and try again.'); return; }
        await deletePhotos(removed);
        await saveEntry(e);
        dirty = false;
        entry.close(true);
        native.haptic('confirm');
        toast(isNew ? 'Entry saved.' : 'Saved.');
      });
      $('#jdel')?.addEventListener('click', async () => {
        if (!(await ask({ title: 'Delete this entry?', text: 'It will be gone for good, with its photos.', ok: 'Delete', danger: true }))) return;
        await deleteEntry(existing);
        await deletePhotos(added);
        dirty = false;
        entry.close(true);
        toast('Entry deleted.');
      });
      paintPhotos();
      if (isNew && !preset.body) setTimeout(() => jb.focus(), 400);
    },
  });
}

/* ---------- password management (used by Settings) ---------- */
export async function changePasswordFlow() {
  if (J().state === 'setup') { toast('Set up the journal first, on the Journal tab.'); return; }
  const oldPw = await ask({ title: 'Current password', ok: 'Next', input: { type: 'password', placeholder: 'Current password' } });
  if (!oldPw) return;
  const newPw = await ask({ title: 'New password', text: 'At least 4 characters.', ok: 'Next', input: { type: 'password', placeholder: 'New password' } });
  if (!newPw) return;
  if (newPw.length < 4) { toast('Use at least 4 characters.'); return; }
  const again = await ask({ title: 'Type the new password again', ok: 'Change', input: { type: 'password', placeholder: 'New password again' } });
  if (again !== newPw) { toast("The passwords didn't match. Nothing changed."); return; }
  const hint = await ask({ title: 'New hint (optional)', ok: 'Save', cancel: 'No hint', input: { placeholder: 'Hint for yourself' } });
  try {
    const meta = await changePassword(oldPw, newPw, J().meta, hint || '');
    await db.kvSet('journalMeta', meta);
    J().meta = meta;
    toast('Password changed.');
  } catch (err) {
    toast(err.code === 'wrong-password' ? 'The current password was wrong. Nothing changed.' : 'Could not change the password.');
  }
}

export async function forgotFlow() {
  const typed = await ask({
    title: 'Start a new journal?',
    text: "Without the password, nobody can open the old entries, not even Angel. Starting over deletes every journal entry and journal photo. Tasks and voice notes stay. Type DELETE to confirm.",
    ok: 'Delete journal', danger: true, input: { placeholder: 'DELETE' },
  });
  if (typed == null) return;
  if (typed.trim().toUpperCase() !== 'DELETE') { toast('Not deleted. You need to type DELETE.'); return; }
  await resetJournal();
  toast('Journal cleared. Set a new password.');
}

export async function resetJournal() {
  const photos = (await db.all('photos')).filter((p) => p.owner === 'journal').map((p) => p.id);
  await deletePhotos(photos);
  await db.clear('journal');
  await db.kvDel('journalMeta');
  Object.assign(J(), { key: null, meta: null, entries: [], state: 'setup' });
  rerender();
}
