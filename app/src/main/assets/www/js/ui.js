// Reusable pieces: bottom sheets, dialogs, toasts, photo viewer, confetti, pickers.
import { html, raw, icon } from './util.js';
import confetti from '../vendor/confetti.js';

const layer = () => document.getElementById('layer');
export const overlays = [];

/** Back button: closes the top overlay. Returns true if something closed. */
export function closeTop() {
  const top = overlays[overlays.length - 1];
  if (!top) return false;
  top.tryClose();
  return true;
}

function track(entry) {
  overlays.push(entry);
  return entry;
}
function untrack(entry) {
  const i = overlays.indexOf(entry);
  if (i >= 0) overlays.splice(i, 1);
}

export function sheet({ title, body = '', foot = '', full = false, cls = '', right = '', onMount, beforeClose, onClose }) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = String(html`<div class="scrim"></div>
  <section class="sheet ${full ? 'full' : ''} ${cls}" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="grab"></div>
    <header class="sheet-h">
      <button class="icon-btn" data-x aria-label="Close">${icon(full ? 'arrow-left' : 'x', 22)}</button>
      <h2>${title}</h2>
      ${right ? raw(String(right)) : raw('<span class="spacer"></span>')}
    </header>
    <div class="sheet-b">${raw(String(body))}</div>
    ${foot ? html`<footer class="sheet-f">${raw(String(foot))}</footer>` : ''}
  </section>`);
  layer().appendChild(wrap);
  const el = wrap.querySelector('.sheet');
  let closed = false;
  const entry = {
    el,
    wrap,
    async tryClose() {
      if (closed) return;
      if (beforeClose && !(await beforeClose())) return;
      entry.close();
    },
    close(result) {
      if (closed) return;
      closed = true;
      untrack(entry);
      wrap.classList.add('closing');
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 280);
      onClose?.(result);
    },
  };
  track(entry);
  wrap.querySelector('.scrim').addEventListener('click', () => entry.tryClose());
  wrap.querySelector('[data-x]').addEventListener('click', () => entry.tryClose());
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  onMount?.(el, entry);
  return entry;
}

/** Confirm / alert / prompt in one. Resolves true/false, or the typed text for prompts (null if cancelled). */
export function ask({ title, text = '', ok = 'OK', cancel = 'Cancel', danger = false, input = null }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog-wrap';
    wrap.innerHTML = String(html`<div class="scrim" style="opacity:1"></div>
      <div class="dialog card" role="alertdialog" aria-label="${title}">
        <h3>${title}</h3>
        ${text ? html`<p>${text}</p>` : ''}
        ${input ? html`<input class="input" style="margin-bottom:16px" type="${input.type || 'text'}" placeholder="${input.placeholder || ''}" value="${input.value || ''}">` : ''}
        <div class="row">
          ${cancel ? html`<button class="btn" data-no>${cancel}</button>` : ''}
          <button class="btn ${danger ? 'danger' : 'gold'}" data-yes>${ok}</button>
        </div>
      </div>`);
    layer().appendChild(wrap);
    const field = wrap.querySelector('input');
    const entry = {
      tryClose: () => done(false),
      close: () => done(false),
    };
    function done(v) {
      untrack(entry);
      wrap.remove();
      resolve(input ? (v ? field.value : null) : v);
    }
    track(entry);
    wrap.querySelector('[data-yes]').addEventListener('click', () => done(true));
    wrap.querySelector('[data-no]')?.addEventListener('click', () => done(false));
    wrap.querySelector('.scrim').addEventListener('click', () => done(false));
    if (field) { setTimeout(() => field.focus(), 50); field.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); }); }
  });
}

let toastEl = null;
let toastTimer = null;
export function toast(msg, { action = '', onAction = null, ms = 3600 } = {}) {
  if (toastEl) toastEl.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = String(html`<span>${msg}</span>${action ? html`<button class="btn sm">${action}</button>` : ''}`);
  document.body.appendChild(el);
  toastEl = el;
  const hide = () => {
    if (!el.isConnected) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
    if (toastEl === el) toastEl = null;
  };
  el.querySelector('button')?.addEventListener('click', () => { hide(); onAction?.(); });
  toastTimer = setTimeout(hide, ms);
}

export function celebrate(fromEl, big = false) {
  try {
    const r = fromEl?.getBoundingClientRect?.();
    const x = r ? (r.left + r.width / 2) / innerWidth : 0.5;
    const y = r ? (r.top + r.height / 2) / innerHeight : 0.55;
    confetti({
      particleCount: big ? 150 : 55, spread: big ? 110 : 70, startVelocity: big ? 46 : 30, gravity: 1.1, ticks: 170,
      origin: { x, y }, scalar: 0.95, zIndex: 120, disableForReducedMotion: true,
      colors: ['#FFD23F', '#FF7AB8', '#9273FF', '#2FCF8B', '#59B2FF', '#FF5E4D'],
    });
  } catch (e) { /* confetti is decoration only */ }
}

export function lightbox(src) {
  const el = document.createElement('div');
  el.className = 'lightbox';
  el.innerHTML = String(html`<img alt="Photo"><button class="icon-btn" aria-label="Close">${icon('x', 22)}</button>`);
  const img = el.querySelector('img');
  img.src = src;
  let last = 0;
  img.addEventListener('click', () => {
    const t = Date.now();
    if (t - last < 320) img.classList.toggle('zoom');
    last = t;
  });
  const entry = { tryClose: () => entry.close(), close: () => { untrack(entry); el.remove(); } };
  el.querySelector('button').addEventListener('click', () => entry.close());
  el.addEventListener('click', (e) => { if (e.target === el) entry.close(); });
  document.body.appendChild(el);
  track(entry);
}

/** Opens the phone's camera or gallery. Resolves with the picked File objects (maybe none). */
export function pickFiles({ accept = 'image/*', camera = false, multiple = true } = {}) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    if (camera) inp.setAttribute('capture', 'environment');
    else if (multiple) inp.multiple = true;
    inp.style.display = 'none';
    let settled = false;
    const finish = (files) => { if (settled) return; settled = true; inp.remove(); resolve(files); };
    inp.addEventListener('change', () => finish([...(inp.files || [])]));
    inp.addEventListener('cancel', () => finish([]));
    document.body.appendChild(inp);
    inp.click();
  });
}

export function autosize(ta) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 4, 2000) + 'px'; };
  ta.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return fit;
}

/** Full-screen "alarm ringing" card shown when an alarm goes off while the app is open. */
export function ringCard({ title, body, onDone, onSnooze, onStop }) {
  const el = document.createElement('div');
  el.className = 'ring-card';
  el.setAttribute('role', 'alertdialog');
  el.innerHTML = String(html`<div class="bell">${icon('bell-ring', 56)}</div>
    <h2>${title}</h2>${body ? html`<p>${body}</p>` : ''}
    <div class="row"><button class="btn big" data-snooze>${icon('clock')} Snooze 10 min</button></div>
    <div class="row"><button class="btn big ink" data-done>${icon('check')} Mark done</button></div>
    <button class="btn ghost" data-stop>Stop ringing</button>`);
  document.body.appendChild(el);
  const entry = { tryClose: () => finish(onStop), close: () => finish(null) };
  function finish(fn) { if (!el.isConnected) return; untrack(entry); el.remove(); fn?.(); }
  el.querySelector('[data-done]').addEventListener('click', () => finish(onDone));
  el.querySelector('[data-snooze]').addEventListener('click', () => finish(onSnooze));
  el.querySelector('[data-stop]').addEventListener('click', () => finish(onStop));
  track(entry);
  return entry;
}
