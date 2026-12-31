
const DB = 'druck3d-entwurf';
const MAX_ALTER_MS = 14 * 24 * 3600 * 1000;

function oeffne() {
  return new Promise((ok, nein) => {
    if (!('indexedDB' in window)) return nein(new Error('kein IndexedDB'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('quellen'); r.result.createObjectStore('meta'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => nein(r.error);
  });
}
const fertig = tx => new Promise((ok, nein) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => nein(tx.error); });
const lies = req => new Promise((ok, nein) => { req.onsuccess = () => ok(req.result); req.onerror = () => nein(req.error); });

export async function quelleSpeichern(name, buf) {
  const db = await oeffne();
  try { const tx = db.transaction('quellen', 'readwrite'); tx.objectStore('quellen').put(buf, name); await fertig(tx); }
  finally { db.close(); }
}

export async function metaSpeichern(meta, behalten) {
  const db = await oeffne();
  try {
    const tx = db.transaction(['quellen', 'meta'], 'readwrite');
    tx.objectStore('meta').put(meta, 'entwurf');
    const q = tx.objectStore('quellen');
    const schluessel = await lies(q.getAllKeys());
    for (const k of schluessel) if (!behalten.includes(k)) q.delete(k);
    await fertig(tx);
  } finally { db.close(); }
}

export async function entwurfLaden() {
  const db = await oeffne();
  try {
    const tx = db.transaction(['quellen', 'meta'], 'readonly');
    const meta = await lies(tx.objectStore('meta').get('entwurf'));
    if (!meta || (meta.v !== 1 && meta.v !== 2) || !Array.isArray(meta.teile) || !Array.isArray(meta.dateien)) return null;
    if (!(Date.now() - meta.zeit < MAX_ALTER_MS)) return null;
    const quellen = new Map();
    for (const n of meta.dateien) {
      const b = await lies(tx.objectStore('quellen').get(n));
      if (!(b instanceof ArrayBuffer)) return null;
      quellen.set(n, b);
    }
    return { meta, quellen };
  } finally { db.close(); }
}

export async function entwurfLoeschen() {
  const db = await oeffne();
  try {
    const tx = db.transaction(['quellen', 'meta'], 'readwrite');
    tx.objectStore('quellen').clear(); tx.objectStore('meta').clear();
    await fertig(tx);
  } finally { db.close(); }
}

export async function entwurfTeile() {
  const db = await oeffne();
  try {
    const meta = await lies(db.transaction('meta', 'readonly').objectStore('meta').get('entwurf'));
    return meta && Array.isArray(meta.teile) && Date.now() - meta.zeit < MAX_ALTER_MS ? meta.teile.length : 0;
  } finally { db.close(); }
}
