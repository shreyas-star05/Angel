// Voice tab: record a voice note as live text, then summarise it offline.
import { S, putNote, dropNote, rerender, saveSettings } from './store.js';
import { html, icon, uid, fmtClock, fmtWhen, fmtWhenPhrase, fmtDurShort, firstWords, wordCount, joinSpeech, playTone } from './util.js';
import { sheet, ask, toast, autosize, celebrate, overlays } from './ui.js';
import { native, listen, speechSupport } from './native.js';
import { summarize } from './summary.js';
import { addTaskFromSuggestion } from './tasks.js';
import { PRI_LABEL } from './planner.js';
import { mascot } from './art.js';

export const LANGS = [
  ['en-IN', 'English (India)'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['hi-IN', 'Hindi'], ['mr-IN', 'Marathi'],
];
const langName = (c) => (LANGS.find((l) => l[0] === c) || LANGS[0])[1];

export function voiceView() {
  const q = S.query.trim().toLowerCase();
  const notes = S.notes.slice().sort((a, b) => b.createdAt - a.createdAt).filter((n) => !q || (n.title + ' ' + n.text).toLowerCase().includes(q));
  const support = speechSupport();
  return html`
    ${q ? '' : html`<section class="card rec-hero">
      <h2>Tap and talk</h2>
      <p>Angel writes down what you say, then sums it up for you.</p>
      <button class="mic-big" data-act="record" aria-label="Start a voice note">${icon('mic', 44)}</button>
      <div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap">
        <button class="chip lang-chip" data-act="lang">${icon('languages', 14)}${langName(S.settings.lang)}</button>
        <button class="chip lang-chip" data-act="typenote">${icon('pencil', 14)}Type or paste instead</button>
      </div>
      ${support === 'none' ? html`<p class="small" style="margin-top:12px">Voice typing isn't available on this device, but you can type or paste text and still get a summary.</p>` : ''}
    </section>`}
    ${notes.length ? html`<div class="section-h"><h3>${q ? 'Matching notes' : 'Your notes'}</h3><span class="muted small">${notes.length}</span></div>
      <div class="list">${notes.map((n, i) => html`<article class="card note enter" style="--n:${i}" data-act="opennote" data-id="${n.id}">
        <h4>${n.title || 'Voice note'}</h4>
        <div class="t-meta"><span class="m">${icon('clock', 14)}${fmtWhen(n.createdAt)}</span>${n.durationSec ? html`<span class="m">${icon('audio-lines', 14)}${fmtClock(n.durationSec)}</span>` : ''}<span class="m">${wordCount(n.text)} words</span></div>
        <p class="pv">${n.text || 'Empty note'}</p>
        ${n.summary ? html`<div class="chips"><span class="chip soon">${icon('sparkles', 13)}Summary</span>${n.summary.actions?.length ? html`<span class="chip later">${icon('list-todo', 13)}${n.summary.actions.length} to-do${n.summary.actions.length === 1 ? '' : 's'}</span>` : ''}</div>` : ''}
      </article>`)}</div>`
    : q ? html`<p class="muted" style="text-align:center;margin-top:30px;font-weight:700">No notes match "${S.query}".</p>`
      : html`<div class="empty">${mascot('wow')}<h3>No voice notes yet</h3><p>Record a thought, a meeting or a to-do list. Then tap Summarise for the key points, to-dos and dates.</p></div>`}`;
}

export async function onVoiceClick(e, el) {
  const act = el.dataset.act;
  if (act === 'record') startRecording();
  else if (act === 'opennote') { const n = S.notes.find((x) => x.id === el.dataset.id); if (n) openNote(n); }
  else if (act === 'lang') pickLanguage();
  else if (act === 'typenote') {
    const n = { id: uid('n'), title: '', text: '', segments: [], createdAt: Date.now(), durationSec: 0, lang: S.settings.lang, summary: null };
    openNote(n, { isNew: true, focus: true });
  }
}

export function pickLanguage() {
  const entry = sheet({
    title: 'Voice language',
    body: html`<p class="muted" style="font-weight:600;margin-bottom:14px">The language you speak in. Angel uses your phone's speech engine; download its offline pack in Settings to work without internet.</p>
      <div class="list">${LANGS.map(([c, l]) => html`<button class="btn wide ${S.settings.lang === c ? 'gold' : ''}" data-l="${c}">${l}</button>`)}</div>`,
    onMount: (el) => el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-l]'); if (!b) return;
      await saveSettings({ lang: b.dataset.l });
      entry.close();
    }),
  });
}

/** Full-screen recorder. Calls onDone(text, pieces, seconds) when saved. */
export function recorder({ title = 'New voice note', onDone, existing = '' } = {}) {
  const el = document.createElement('div');
  el.className = 'recorder';
  el.setAttribute('role', 'dialog');
  el.innerHTML = String(html`
    <div class="rtop"><button class="icon-btn" data-x aria-label="Discard">${icon('x', 22)}</button><h3 style="flex:1;text-align:center;font-size:19px">${title}</h3><span class="chip lang-chip">${langName(S.settings.lang)}</span></div>
    <div class="clock" id="clk">0:00</div>
    <div class="state" id="stt"><i></i><span>Listening…</span></div>
    <div class="wave" id="wave">${Array.from({ length: 21 }, () => html`<b></b>`)}</div>
    <div class="transcript selectable" id="tx"><span class="ph">Start talking. Your words will appear here.</span></div>
    <div class="rbar">
      <button class="icon-btn" data-pause aria-label="Pause">${icon('pause', 26)}</button>
      <button class="btn ink" data-stop>${icon('check', 22)} Done</button>
    </div>`);
  document.body.appendChild(el);
  const tx = el.querySelector('#tx'), clk = el.querySelector('#clk'), stt = el.querySelector('#stt'), bars = [...el.querySelectorAll('.wave b')];
  const pieces = [];
  let partial = '';
  let seconds = 0;
  let running = false;
  let session = null;
  let turn = 0;
  let finishing = false;
  let level = 0;
  const timer = setInterval(() => { if (running) { seconds++; clk.textContent = fmtClock(seconds); } }, 1000);
  const anim = setInterval(() => {
    bars.forEach((b, i) => {
      const k = running ? level : 0;
      const wob = 0.55 + 0.45 * Math.sin(Date.now() / 140 + i * 0.9);
      b.style.height = `${8 + Math.round(k * 56 * wob * (1 - Math.abs(i - 10) / 14))}px`;
    });
    level *= 0.86;
  }, 70);

  const paint = () => {
    const done = [existing, ...joinSpeech(pieces)].filter(Boolean).join(' ');
    if (!done && !partial) { tx.innerHTML = String(html`<span class="ph">${running ? 'Start talking. Your words will appear here.' : 'Paused.'}</span>`); return; }
    tx.innerHTML = String(html`${done} ${partial ? html`<span class="partial">${partial}</span>` : ''}`);
    tx.scrollTop = tx.scrollHeight;
  };

  const say = (text, paused) => { stt.className = paused ? 'state paused' : 'state'; stt.querySelector('span').textContent = text; };
  /** The mic stopped without being asked to: say so, and make the button start it again. */
  function halted(text) {
    running = false;
    say(text, true);
    el.querySelector('[data-pause]').innerHTML = String(icon('play', 26));
    paint();
  }
  function start() {
    if (partial) { pieces.push(partial); partial = ''; } // words the last session never finished
    running = true;
    say('Listening…');
    el.querySelector('[data-pause]').innerHTML = String(icon('pause', 26));
    const mine = ++turn; // after pause and play, the first session's goodbye must not stop the second
    session = listen({
      lang: S.settings.lang,
      onPartial: (p) => { partial = p; level = Math.max(level, 0.55); if (running) say('Listening…'); paint(); },
      onPiece: (t) => { if (t) pieces.push(t); partial = ''; paint(); },
      onLevel: (v) => { level = Math.max(level * 0.6, v); },
      onHint: (m) => { if (mine === turn && running) say(m); },
      onState: (s) => { if (s !== 'stopped' || mine !== turn) return; if (finishing) finish(); else if (running) halted('Paused. Tap play to go on.'); },
      onError: (m) => { if (mine !== turn) return; toast(m); if (finishing) finish(); else halted('Stopped'); },
    });
  }
  function pause() {
    session?.stop();
    halted('Paused');
  }
  const entry = { tryClose: () => discard(), close: () => cleanup() };
  function cleanup() {
    clearInterval(timer); clearInterval(anim);
    session?.stop();
    const i = overlays.indexOf(entry); if (i >= 0) overlays.splice(i, 1);
    el.remove();
  }
  async function discard() {
    if ((pieces.length || partial) && !(await ask({ title: 'Discard this recording?', text: 'The words so far will be lost.', ok: 'Discard', danger: true }))) return;
    cleanup();
  }
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    if (partial) pieces.push(partial);
    cleanup();
    onDone?.(joinSpeech(pieces), seconds);
  }
  el.querySelector('[data-x]').addEventListener('click', discard);
  el.querySelector('[data-pause]').addEventListener('click', () => (running ? pause() : start()));
  el.querySelector('[data-stop]').addEventListener('click', () => {
    native.haptic('confirm');
    if (running) {
      finishing = true;
      session?.stop();
      stt.querySelector('span').textContent = 'Finishing…';
      setTimeout(finish, 2500); // the recogniser gets a moment to hand over the last words
    } else finish();
  });
  overlays.push(entry);
  native.haptic('tick');
  start();
  return entry;
}

export function startRecording() {
  recorder({
    onDone: async (pieces, seconds) => {
      if (!pieces.length) { toast('Nothing was heard, so nothing was saved.'); return; }
      const text = pieces.join(' ');
      const n = { id: uid('n'), title: firstWords(text, 6), text, segments: pieces, createdAt: Date.now(), durationSec: seconds, lang: S.settings.lang, summary: null };
      await putNote(n);
      playTone('pop', S.settings.sounds);
      openNote(n, { autoSummary: wordCount(text) >= 25 });
    },
  });
}

function summaryHTML(n) {
  const s = n.summary;
  if (!s) return '';
  return html`<section class="card summary" id="sum">
    <h4>${icon('sparkles', 18)} In short</h4>
    <p class="gist">${s.gist || 'Too short to sum up.'}</p>
    ${s.points?.length ? html`<h4>${icon('list-ordered', 18)} Key points</h4><ul>${s.points.map((p) => html`<li>${p}</li>`)}</ul>` : ''}
    ${s.actions?.length ? html`<h4>${icon('list-todo', 18)} To-dos found</h4>
      ${s.actions.map((a, i) => html`<div class="act-row">
        <div class="grow"><b>${a.title}</b>
          <div class="t-meta" style="margin-top:4px">${a.due != null ? html`<span class="chip soon">${icon('calendar', 13)}${fmtWhen(a.due, a.dueHasTime)}</span>` : ''}${a.priority ? html`<span class="chip">${PRI_LABEL[a.priority]}</span>` : ''}${a.duration ? html`<span class="chip">${icon('timer', 13)}${fmtDurShort(a.duration)}</span>` : ''}</div>
        </div>
        ${a.added ? html`<span class="chip low">${icon('check', 13)}Added</span>` : html`<button class="btn sm gold" data-add="${i}">${icon('plus', 16)} Add</button>`}
      </div>`)}
      ${s.actions.some((a) => !a.added) && s.actions.length > 1 ? html`<button class="btn sm wide" data-addall style="margin-top:6px">${icon('plus', 16)} Add all to tasks</button>` : ''}` : ''}
    ${s.dates?.length ? html`<h4>${icon('calendar-clock', 18)} Dates mentioned</h4><ul>${s.dates.map((d) => html`<li><b>${fmtWhen(d.due, d.hasTime)}</b>: ${d.context}</li>`)}</ul>` : ''}
    ${s.keywords?.length ? html`<h4>${icon('zap', 18)} Topics</h4><div class="kw">${s.keywords.map((k) => html`<span class="chip ghost">${k}</span>`)}</div>` : ''}
    <p class="small muted" style="margin-top:14px;font-weight:700">Made on your phone, offline. ${s.stats?.words || 0} words.</p>
  </section>`;
}

export function openNote(note, { isNew = false, autoSummary = false, focus = false } = {}) {
  const n = JSON.parse(JSON.stringify(note));
  let dirty = isNew;
  const right = html`<button class="icon-btn" data-menu aria-label="Copy text">${icon('copy', 20)}</button>`;
  const entry = sheet({
    title: isNew ? 'New note' : 'Voice note',
    full: true,
    right,
    body: html`
      <input class="input title" id="nt" placeholder="Title" value="${n.title || ''}" style="padding-right:14px;margin-bottom:6px">
      <p class="small muted" style="font-weight:700;margin:0 2px 14px">${fmtWhenPhrase(n.createdAt)}${n.durationSec ? ` · ${fmtClock(n.durationSec)} recorded` : ''}</p>
      <div class="row" style="flex-wrap:wrap;margin-bottom:14px">
        <button class="btn gold" id="sumbtn">${icon('sparkles', 18)} Summarise</button>
        ${speechSupport() !== 'none' ? html`<button class="btn pink" id="more">${icon('mic', 18)} Add more</button>` : ''}
        <button class="btn" id="tojr">${icon('book-heart', 18)} To journal</button>
      </div>
      <textarea class="textarea selectable" id="tx" placeholder="Type or paste text here, then tap Summarise.">${n.text || ''}</textarea>
      <div id="sumwrap">${summaryHTML(n)}</div>`,
    foot: html`<button class="btn big icon-only" id="del" aria-label="Delete note">${icon('trash-2', 22)}</button><button class="btn big gold" id="save">${icon('check', 22)} Save</button>`,
    beforeClose: async () => {
      if (!dirty) return true;
      if (!n.text.trim() && isNew) return true;
      await save(true);
      return true;
    },
    onMount: (el) => {
      const $ = (s) => el.querySelector(s);
      const tx = $('#tx'), nt = $('#nt');
      autosize(tx);
      tx.addEventListener('input', () => { n.text = tx.value; dirty = true; });
      nt.addEventListener('input', () => { n.title = nt.value; dirty = true; });
      const repaint = () => { $('#sumwrap').innerHTML = String(summaryHTML(n)); };

      function runSummary(scroll = true) {
        n.text = tx.value;
        if (!n.text.trim()) { toast('Add some text first.'); return; }
        const sameText = n.segments && n.segments.join(' ') === n.text;
        n.summary = summarize(n.text, { segments: sameText ? n.segments : null });
        if (!n.title) { n.title = firstWords(n.summary.gist || n.text, 6); nt.value = n.title; }
        dirty = true;
        repaint();
        native.haptic('confirm');
        celebrate($('#sumbtn'));
        save(false);
        if (scroll) setTimeout(() => $('#sum')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
      $('#sumbtn').addEventListener('click', () => runSummary());
      $('#sumwrap').addEventListener('click', async (e) => {
        const add = e.target.closest('[data-add]');
        const all = e.target.closest('[data-addall]');
        const list = add ? [n.summary.actions[Number(add.dataset.add)]] : all ? n.summary.actions.filter((a) => !a.added) : [];
        if (!list.length) return;
        for (const a of list) { await addTaskFromSuggestion(a, n.title); a.added = true; }
        dirty = true;
        await save(false);
        repaint();
        toast(list.length === 1 ? `Added "${list[0].title}" to tasks.` : `Added ${list.length} tasks.`);
      });
      $('#more')?.addEventListener('click', () => {
        recorder({
          title: 'Adding to note',
          existing: '',
          onDone: (pieces, secs) => {
            if (!pieces.length) return;
            n.text = [tx.value.trim(), pieces.join(' ')].filter(Boolean).join(' ');
            n.segments = [...(n.segments || []), ...pieces];
            n.durationSec = (n.durationSec || 0) + secs;
            tx.value = n.text;
            tx.dispatchEvent(new Event('input'));
            dirty = true;
            save(false);
          },
        });
      });
      $('#tojr').addEventListener('click', async () => {
        n.text = tx.value;
        if (!n.text.trim()) { toast('Nothing to send yet.'); return; }
        await save(false);
        const { journalFromText } = await import('./journal.js');
        entry.close(true);
        journalFromText(n.text, n.createdAt);
      });
      $('#del').addEventListener('click', async () => {
        if (!(await ask({ title: 'Delete this note?', text: 'The text and its summary will be gone for good.', ok: 'Delete', danger: true }))) return;
        await dropNote(n.id);
        dirty = false;
        entry.close(true);
        toast('Note deleted.');
      });
      $('#save').addEventListener('click', async () => { await save(true); entry.close(true); });
      el.querySelector('[data-menu]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(tx.value); toast('Text copied.'); } catch (err) { tx.select(); toast('Select and copy the text.'); }
      });
      if (autoSummary) setTimeout(() => runSummary(false), 450);
      if (focus) setTimeout(() => tx.focus(), 400);
    },
  });

  async function save(announce) {
    n.text = (n.text || '').trim();
    if (!n.text && isNew) return;
    if (!n.title) n.title = firstWords(n.text, 6) || 'Note';
    await putNote(n);
    isNew = false;
    dirty = false;
    if (announce) toast('Note saved.');
    rerender();
  }
}
