// IndexedDB storage. Everything stays on the phone, inside the app's private data.
// Falls back to memory (with a warning banner) if the browser blocks storage.

const NAME = 'angel';
const VERSION = 1;
const STORES = ['tasks', 'notes', 'journal', 'photos'];

let dbp = null;
export let memoryOnly = false;
const mem = { tasks: new Map(), notes: new Map(), journal: new Map(), photos: new Map(), kv: new Map() };

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(NAME, VERSION);
    } catch (e) {
      memoryOnly = true; resolve(null); return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { memoryOnly = true; resolve(null); };
    req.onblocked = () => { memoryOnly = true; resolve(null); };
  });
  return dbp;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

export async function all(store) {
  const db = await open();
  if (!db) return [...mem[store].values()];
  return (await tx(db, store, 'readonly', (s) => s.getAll())) || [];
}

export async function get(store, id) {
  const db = await open();
  if (!db) return mem[store].get(id);
  return tx(db, store, 'readonly', (s) => s.get(id));
}

export async function put(store, obj) {
  const db = await open();
  if (!db) { mem[store].set(obj.id ?? obj.k, obj); return; }
  await tx(db, store, 'readwrite', (s) => s.put(obj));
}

export async function putMany(store, list) {
  const db = await open();
  if (!db) { for (const o of list) mem[store].set(o.id ?? o.k, o); return; }
  await tx(db, store, 'readwrite', (s) => { for (const o of list) s.put(o); return null; });
}

export async function del(store, id) {
  const db = await open();
  if (!db) { mem[store].delete(id); return; }
  await tx(db, store, 'readwrite', (s) => s.delete(id));
}

export async function clear(store) {
  const db = await open();
  if (!db) { mem[store].clear(); return; }
  await tx(db, store, 'readwrite', (s) => s.clear());
}

export async function kvGet(k, fallback = null) {
  const row = await get('kv', k);
  return row ? row.v : fallback;
}

export async function kvSet(k, v) {
  await put('kv', { k, v });
}

export async function kvDel(k) {
  await del('kv', k);
}

export async function init() {
  await open();
  try { navigator.storage?.persist?.().catch(() => {}); } catch (e) { /* optional */ }
  return !memoryOnly;
}
