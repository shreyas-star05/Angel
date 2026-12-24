// Talks to the Android side (window.AngelNative) for alarms, the microphone, files and haptics.
// In a normal browser (used for testing) it falls back to web APIs where they exist.

import { bufToB64 } from './util.js';

const N = window.AngelNative || null;
export const inApp = !!N;
const listeners = new Map();

export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type)?.delete(fn);
}
function emit(type, data) {
  for (const fn of [...(listeners.get(type) || [])]) {
    try { fn(data || {}); } catch (e) { console.error(e); }
  }
}

// Native calls this: window.Angel.onNative('speech', '{"kind":"piece","text":"..."}')
window.Angel = window.Angel || {};
window.Angel.onNative = (type, json) => {
  let data = {};
  try { data = json ? JSON.parse(json) : {}; } catch (e) { data = {}; }
  emit(type, data);
};

function call(name, ...args) {
  try {
    if (N && typeof N[name] === 'function') return N[name](...args);
  } catch (e) { console.warn('native call failed', name, e); }
  return undefined;
}
function callJSON(name, ...args) {
  const r = call(name, ...args);
  if (r == null) return null;
  try { return JSON.parse(r); } catch (e) { return null; }
}

/* ---------- browser-only alarm stand-in (rings only while the page is open) ---------- */
const webTimers = new Map();
function webSchedule(id, at, title, body) {
  clearTimeout(webTimers.get(id));
  const ms = at - Date.now();
  if (ms <= 0 || ms > 2 ** 31 - 1) return false;
  webTimers.set(id, setTimeout(() => {
    webTimers.delete(id);
    emit('alarm', { id, title, body });
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body }); } catch (e) { /* optional */ }
  }, ms));
  return true;
}

export const native = {
  info: () => callJSON('ready') || { inApp: false },
  haptic(kind = 'tick') {
    if (N) call('haptic', kind);
    else try { navigator.vibrate?.(kind === 'confirm' ? [10, 30, 14] : kind === 'reject' ? [30, 40, 30] : 8); } catch (e) { /* optional */ }
  },
  setBars: (color, lightBackground) => call('setBars', color, !!lightBackground),
  scheduleAlarm: (id, at, title, body) => (N ? !!call('scheduleAlarm', id, Number(at), title, body || '') : webSchedule(id, at, title, body)),
  cancelAlarm(id) { if (N) call('cancelAlarm', id); else { clearTimeout(webTimers.get(id)); webTimers.delete(id); } },
  dismissAlarm: (id) => call('dismissAlarm', id),
  alarmStatus() {
    return callJSON('alarmStatus') || {
      web: true,
      notifications: 'Notification' in window && Notification.permission === 'granted',
      exact: true, fullScreen: true, battery: true,
    };
  },
  async requestAlarmPermissions() {
    if (N) { call('requestAlarmPermissions'); return; }
    try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch (e) { /* optional */ }
  },
  openSettings: (which) => call('openSettings', which),
  takeActions: () => callJSON('takeActions') || [],
  exit: () => call('exitApp'),
  downloadVoicePack: (lang) => call('downloadVoicePack', lang) || 'Not available here.',
};

/* ---------- speech to text ---------- */
export function speechSupport() {
  if (N) return call('speechAvailable') ? 'native' : 'none';
  return (window.SpeechRecognition || window.webkitSpeechRecognition) ? 'web' : 'none';
}

/**
 * Starts listening and keeps going until stop(). Callbacks:
 * onPartial(text) words still being heard, onPiece(text) a finished piece,
 * onLevel(0..1) loudness, onHint(message) when no words are coming, onState('listening'|'stopped'), onError(message)
 */
let sessions = 0;
export function listen({ lang = 'en-IN', onPartial, onPiece, onLevel, onHint, onState, onError }) {
  const kind = speechSupport();
  if (kind === 'native') {
    const id = ++sessions;
    const off = on('speech', (d) => {
      if (d.session !== id) return; // the end of an earlier session must not stop this one
      if (d.kind === 'partial') onPartial?.(d.text || '');
      else if (d.kind === 'piece') onPiece?.(d.text || '');
      else if (d.kind === 'level') onLevel?.(Math.max(0, Math.min(1, ((d.level ?? 0) + 2) / 12)));
      else if (d.kind === 'hint') onHint?.(d.message || '');
      else if (d.kind === 'state') { onState?.(d.state); if (d.state === 'stopped') off(); }
      else if (d.kind === 'error') onError?.(d.message || 'The mic stopped.');
    });
    call('startListening', lang, id);
    return { stop: () => call('stopListening'), kind };
  }
  if (kind === 'web') {
    const R = new (window.SpeechRecognition || window.webkitSpeechRecognition)();
    R.lang = lang; R.continuous = true; R.interimResults = true;
    let wanted = true;
    let pulse = null;
    R.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) onPiece?.(r[0].transcript.trim()); else interim += r[0].transcript;
      }
      onPartial?.(interim);
      onLevel?.(0.5 + Math.random() * 0.4);
    };
    R.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      wanted = false;
      onError?.(e.error === 'not-allowed' ? 'Microphone permission is off.' : e.error === 'network' ? 'Voice typing in the browser needs internet.' : 'The mic stopped.');
    };
    R.onend = () => {
      if (wanted) { try { R.start(); } catch (e) { /* restarting */ } return; }
      clearInterval(pulse);
      onState?.('stopped');
    };
    try { R.start(); } catch (e) { onError?.('The mic could not start.'); }
    onState?.('listening');
    pulse = setInterval(() => onLevel?.(Math.random() * 0.25), 160);
    return { stop: () => { wanted = false; try { R.stop(); } catch (e) { onState?.('stopped'); } }, kind };
  }
  setTimeout(() => onError?.('Voice typing is not available here. You can still type, or use the mic on your keyboard.'), 0);
  return { stop() {}, kind };
}

/* ---------- saving a file (backup) ---------- */
export function saveFile(name, mime, text) {
  if (N && typeof N.beginSave === 'function') {
    return new Promise((resolve) => {
      const off = on('saved', (d) => { off(); resolve(d); });
      const bytes = new TextEncoder().encode(text);
      call('beginSave', name, mime);
      const CH = 3 * 65536; // multiple of 3 so each base64 chunk decodes on its own
      for (let i = 0; i < bytes.length; i += CH) call('appendSave', bufToB64(bytes.subarray(i, i + CH)));
      call('finishSave');
    });
  }
  try {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return Promise.resolve({ ok: true, message: 'Backup downloaded.' });
  } catch (e) {
    return Promise.resolve({ ok: false, message: 'Could not save the file here.' });
  }
}
