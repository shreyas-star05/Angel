// Journal encryption with the browser's built-in Web Crypto (no libraries).
// The password is stretched with PBKDF2-SHA256 into a key that unlocks one random
// 256-bit journal key. Entries and journal photos are sealed with AES-GCM using that key.
// Changing the password only re-wraps the journal key, so it is instant.
// Nobody, including the app, can open the journal without the password.

const te = new TextEncoder();
const td = new TextDecoder();
export const ITERATIONS = 310000;

const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

async function passwordKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const importDataKey = (raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

export function cryptoAvailable() {
  return !!(window.crypto && crypto.subtle && window.isSecureContext !== false);
}

/** First-time setup. Returns { meta, key }: meta is safe to store, key stays in memory. */
export async function createVault(password, hint = '') {
  const salt = rand(16);
  const kek = await passwordKey(password, salt, ITERATIONS);
  const raw = rand(32);
  const iv = rand(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw));
  const key = await importDataKey(raw);
  raw.fill(0);
  return { meta: { v: 1, salt, iterations: ITERATIONS, iv, wrapped, hint: hint || '', createdAt: Date.now() }, key };
}

async function unwrapRaw(password, meta) {
  const kek = await passwordKey(password, meta.salt, meta.iterations || ITERATIONS);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: meta.iv }, kek, meta.wrapped));
  } catch (e) {
    const err = new Error('wrong-password');
    err.code = 'wrong-password';
    throw err;
  }
}

/** Throws an error with code 'wrong-password' if the password does not match. */
export async function openVault(password, meta) {
  const raw = await unwrapRaw(password, meta);
  const key = await importDataKey(raw);
  raw.fill(0);
  return key;
}

export async function changePassword(oldPassword, newPassword, meta, hint) {
  const raw = await unwrapRaw(oldPassword, meta);
  const salt = rand(16);
  const kek = await passwordKey(newPassword, salt, ITERATIONS);
  const iv = rand(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw));
  raw.fill(0);
  return { ...meta, salt, iv, wrapped, iterations: ITERATIONS, hint: hint ?? meta.hint, changedAt: Date.now() };
}

export async function sealJSON(key, obj) {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj))));
  return { iv, ct };
}

export async function openJSON(key, box) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.ct);
  return JSON.parse(td.decode(plain));
}

export async function sealBytes(key, buf) {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buf));
  return { iv, ct };
}

export async function openBytes(key, box) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.ct);
}
