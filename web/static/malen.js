import { zlibSync, unzlibSync } from './lib/fflate.js';

export const MAX_MALFARBEN = 5;
const speicher = new WeakMap();

export function netz(geom, koerper) {
  let n = speicher.get(geom);
  if (n) return n;
  const p = geom.attributes.position.array, anzahl = p.length / 9;
  const ecke = new Int32Array(anzahl * 3), nummer = new Map();
  for (let i = 0; i < anzahl * 3; i++) {
    const s = `${Math.round(p[i * 3] * 1000)} ${Math.round(p[i * 3 + 1] * 1000)} ${Math.round(p[i * 3 + 2] * 1000)}`;
    let v = nummer.get(s);
    if (v === undefined) nummer.set(s, v = nummer.size);
    ecke[i] = v;
  }
  const teil = new Int32Array(anzahl);
  for (let k = 0, von = 0; k < koerper.length; von += koerper[k++].n) teil.fill(k, von, von + koerper[k].n);
  const nachbar = new Int32Array(anzahl * 3).fill(-1), offen = new Map(), viele = nummer.size;
  for (let i = 0; i < anzahl * 3; i++) {
    const t = (i / 3) | 0, a = ecke[i], b = ecke[i % 3 === 2 ? i - 2 : i + 1];
    if (a === b) continue;
    const kante = a < b ? a * viele + b : b * viele + a;
    const j = offen.get(kante);
    if (j === undefined) offen.set(kante, i);
    else if (teil[(j / 3) | 0] === teil[t]) { nachbar[i] = (j / 3) | 0; nachbar[j] = t; offen.delete(kante); }
  }
  const normale = new Float32Array(anzahl * 3);
  for (let t = 0, o = 0; t < anzahl; t++, o += 9) {
    const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
    const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z);
    if (l > 1e-12) normale.set([x / l, y / l, z / l], t * 3);
  }
  speicher.set(geom, n = { nachbar, normale, anzahl });
  return n;
}

function ausbreiten(n, start, darf) {
  const besucht = new Uint8Array(n.anzahl), liste = [start];
  besucht[start] = 1;
  for (let k = 0; k < liste.length; k++) {
    const t = liste[k];
    for (let e = 0; e < 3; e++) {
      const u = n.nachbar[t * 3 + e];
      if (u >= 0 && !besucht[u] && darf(t, u)) { besucht[u] = 1; liste.push(u); }
    }
  }
  return liste;
}

export function fuellen(n, start, grad) {
  const grenze = Math.cos(grad * Math.PI / 180) - 1e-6, m = n.normale;
  const leer = t => !m[t * 3] && !m[t * 3 + 1] && !m[t * 3 + 2];
  return ausbreiten(n, start, (t, u) => leer(t) || leer(u) || m[t * 3] * m[u * 3] + m[t * 3 + 1] * m[u * 3 + 1] + m[t * 3 + 2] * m[u * 3 + 2] >= grenze);
}

export function pinsel(n, geom, start, punkt, matrix, radius) {
  const p = geom.attributes.position.array, e = matrix, r2 = radius * radius;
  return ausbreiten(n, start, (_, u) => {
    const o = u * 9;
    const x = (p[o] + p[o + 3] + p[o + 6]) / 3, y = (p[o + 1] + p[o + 4] + p[o + 7]) / 3, z = (p[o + 2] + p[o + 5] + p[o + 8]) / 3;
    const dx = e[0] * x + e[4] * y + e[8] * z + e[12] - punkt.x, dy = e[1] * x + e[5] * y + e[9] * z + e[13] - punkt.y, dz = e[2] * x + e[6] * y + e[10] * z + e[14] - punkt.z;
    return dx * dx + dy * dy + dz * dz <= r2;
  });
}

export function aufraeumen(farben, dreiecke) {
  const benutzt = new Set();
  for (let i = 0; i < dreiecke.length; i++) benutzt.add(dreiecke[i]);
  benutzt.delete(0);
  if (!benutzt.size) return null;
  const neu = new Uint8Array(256), liste = [];
  farben.forEach((f, i) => {
    if (!benutzt.has(i + 1)) return;
    const schon = liste.indexOf(f);
    if (schon >= 0) neu[i + 1] = schon + 1; else neu[i + 1] = liste.push(f);
  });
  return { farben: liste, dreiecke: dreiecke.map(c => neu[c]) };
}

export function packen(dreiecke) {
  const z = zlibSync(dreiecke, { level: 6 });
  let s = '';
  for (let i = 0; i < z.length; i += 0x8000) s += String.fromCharCode(...z.subarray(i, i + 0x8000));
  return btoa(s);
}
export function entpacken(daten, anzahl) {
  try {
    const z = Uint8Array.from(atob(String(daten)), c => c.charCodeAt(0));
    const aus = unzlibSync(z, { out: new Uint8Array(anzahl + 1) });
    return aus.length === anzahl ? aus.slice() : null;
  } catch { return null; }
}
