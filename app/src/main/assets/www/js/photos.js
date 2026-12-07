// Photos for tasks and journal entries: shrunk on the phone, stored in the app's database.
// Journal photos are encrypted with the journal key before they are stored.
import * as db from './db.js';
import { uid } from './util.js';
import { sealBytes, openBytes } from './crypto.js';

const urls = new Map(); // `${id}:${thumb}` -> object URL

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

function toBlob(src, max, quality) {
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res({ blob: b, w, h }) : rej(new Error('encode failed'))), 'image/jpeg', quality));
}

/** Saves picked files; returns their ids. key = journal CryptoKey to encrypt, or null. */
export async function addPhotos(files, owner, key = null) {
  const ids = [];
  for (const f of files) {
    if (!f || !/^image\//.test(f.type || 'image/')) continue;
    try {
      const src = await decode(f);
      const big = await toBlob(src, 1600, 0.82);
      const small = await toBlob(src, 360, 0.72);
      if (src.close) src.close();
      const id = uid('p');
      const rec = { id, owner, mime: 'image/jpeg', w: big.w, h: big.h, createdAt: Date.now() };
      if (key) {
        const a = await sealBytes(key, await big.blob.arrayBuffer());
        const b = await sealBytes(key, await small.blob.arrayBuffer());
        Object.assign(rec, { enc: true, iv: a.iv, data: a.ct, tiv: b.iv, thumb: b.ct });
      } else {
        Object.assign(rec, { enc: false, data: big.blob, thumb: small.blob });
      }
      await db.put('photos', rec);
      ids.push(id);
    } catch (e) {
      console.warn('photo skipped', e);
    }
  }
  return ids;
}

export async function photoURL(id, { thumb = true, key = null } = {}) {
  const k = `${id}:${thumb ? 1 : 0}`;
  if (urls.has(k)) return urls.get(k);
  const rec = await db.get('photos', id);
  if (!rec) return '';
  let blob;
  if (rec.enc) {
    if (!key) return '';
    const buf = await openBytes(key, thumb ? { iv: rec.tiv, ct: rec.thumb } : { iv: rec.iv, ct: rec.data });
    blob = new Blob([buf], { type: rec.mime || 'image/jpeg' });
  } else {
    blob = thumb ? rec.thumb : rec.data;
  }
  const u = URL.createObjectURL(blob);
  urls.set(k, u);
  return u;
}

/** Fills <img data-photo="id"> elements inside root. */
export async function hydrate(root, key = null) {
  const imgs = root.querySelectorAll('img[data-photo]');
  await Promise.all([...imgs].map(async (img) => {
    const u = await photoURL(img.dataset.photo, { thumb: img.dataset.full !== '1', key }).catch(() => '');
    if (u) img.src = u;
  }));
}

export async function deletePhotos(ids = []) {
  for (const id of ids) {
    for (const t of [0, 1]) { const k = `${id}:${t}`; if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); } }
    await db.del('photos', id);
  }
}

/** Forget decrypted journal pictures (called when the journal locks). */
export async function forgetEncrypted() {
  const all = await db.all('photos');
  for (const rec of all) {
    if (!rec.enc) continue;
    for (const t of [0, 1]) { const k = `${rec.id}:${t}`; if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); } }
  }
}
