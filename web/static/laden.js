import * as THREE from 'three';
import { STLLoader } from './lib/examples/STLLoader.js';
import { unzipSync } from './lib/fflate.js';

export const MAX_DREIECKE = 1_000_000;

function geometrieAusPositionen(pos) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return g;
}
export function pruefe(geom, name) {
  const n = geom.attributes.position.count / 3;
  if (n < 4) throw new Error(`${name}: keine Dreiecke gefunden`);
  if (n > MAX_DREIECKE) throw new Error(`${name}: ${n.toLocaleString('de-CH')} Dreiecke, erlaubt sind ${MAX_DREIECKE.toLocaleString('de-CH')}`);
  const p = geom.attributes.position.array;
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) throw new Error(`${name}: ungültige Zahlen in der Datei`);
}
export function ladeSTL(buf) {
  const g = new STLLoader().parse(buf);
  g.deleteAttribute('normal');
  return [{ name: null, geom: geometrieAusPositionen(g.attributes.position.array) }];
}
const EINHEIT = { micron: .001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
function malFarbe(code) {
  if (code.length > 4000) return 0;
  const anteil = new Map();
  let i = code.length;
  const naechste = () => i > 0 ? parseInt(code[--i], 16) || 0 : 0;
  const lies = (gewicht, tiefe) => {
    const n = naechste(), teile = n & 3;
    if (teile && tiefe < 24) { for (let k = 0; k <= teile && i > 0; k++) lies(gewicht / (teile + 1), tiefe + 1); return; }
    const farbe = (n & 12) === 12 ? naechste() + 3 : n >> 2;
    anteil.set(farbe, (anteil.get(farbe) ?? 0) + gewicht);
  };
  lies(1, 0);
  let beste = 0, wert = 0;
  for (const [f, w] of anteil) if (w > wert) { beste = f; wert = w; }
  return beste < 32 ? beste : 0;
}
export function lade3MF(buf) {
  let dateien;
  try { dateien = unzipSync(new Uint8Array(buf), { filter: f => f.originalSize < 200 * 1024 * 1024 }); }
  catch { throw new Error('3MF: Datei lässt sich nicht öffnen'); }
  if (Object.keys(dateien).length > 2000) throw new Error('3MF: zu viele Einträge');
  const dec = new TextDecoder();
  const xml = {};
  const lies = p => {
    p = p.replace(/^\//, '');
    if (!dateien[p]) throw new Error('3MF: Teil fehlt: ' + p);
    return xml[p] ??= new DOMParser().parseFromString(dec.decode(dateien[p]), 'application/xml');
  };
  let haupt = '3D/3dmodel.model';
  if (dateien['_rels/.rels']) {
    const rels = new DOMParser().parseFromString(dec.decode(dateien['_rels/.rels']), 'application/xml');
    for (const r of rels.getElementsByTagName('Relationship'))
      if ((r.getAttribute('Type') || '').includes('3dmodel')) { haupt = r.getAttribute('Target'); break; }
  }
  const matrix = s => {
    const m = new THREE.Matrix4();
    if (!s) return m;
    const v = s.trim().split(/\s+/).map(Number);
    if (v.length !== 12 || v.some(x => !Number.isFinite(x))) return m;
    return m.set(v[0], v[3], v[6], v[9], v[1], v[4], v[7], v[10], v[2], v[5], v[8], v[11], 0, 0, 0, 1);
  };
  const einstellung = new Map();
  let farben = [], typen = [];
  const werte = el => Object.fromEntries([...el.children].filter(c => c.tagName === 'metadata').map(c => [c.getAttribute('key'), c.getAttribute('value')]));
  if (dateien['Metadata/model_settings.config']) {
    const doc = new DOMParser().parseFromString(dec.decode(dateien['Metadata/model_settings.config']), 'application/xml');
    for (const o of doc.getElementsByTagName('object')) einstellung.set(o.getAttribute('id'), { ...werte(o),
      teile: new Map([...o.getElementsByTagName('part')].map(t => [t.getAttribute('id'), { art: t.getAttribute('subtype') || 'normal_part', ...werte(t) }])) });
  }
  try {
    const j = JSON.parse(dec.decode(dateien['Metadata/project_settings.config'] ?? new Uint8Array()));
    if (Array.isArray(j.filament_colour)) farben = j.filament_colour.map(f => /^#[0-9a-f]{6}/i.test(f) ? f.slice(0, 7) : null);
    if (Array.isArray(j.filament_type)) typen = j.filament_type.map(t => String(t).slice(0, 20));
  } catch {}
  const objekte = (pfad) => {
    const doc = lies(pfad), karte = new Map();
    for (const o of doc.getElementsByTagName('object')) karte.set(o.getAttribute('id'), o);
    return karte;
  };
  const sammle = (pfad, id, m, ausgabe, tiefe = 0, teil = null) => {
    if (tiefe > 8) throw new Error('3MF: zu tief verschachtelt');
    const o = objekte(pfad).get(id);
    if (!o) return;
    const mesh = o.getElementsByTagName('mesh')[0];
    if (mesh) {
      const vs = [...mesh.getElementsByTagName('vertex')].map(v => [+v.getAttribute('x'), +v.getAttribute('y'), +v.getAttribute('z')]);
      const dr = mesh.getElementsByTagName('triangle');
      const pos = new Float32Array(dr.length * 9), t = new THREE.Vector3();
      for (let i = 0; i < dr.length; i++) for (let k = 0; k < 3; k++) {
        const v = vs[+dr[i].getAttribute('v' + (k + 1))];
        if (!v) throw new Error('3MF: ungültiger Dreiecksverweis');
        t.set(v[0], v[1], v[2]).applyMatrix4(m);
        pos.set([t.x, t.y, t.z], i * 9 + k * 3);
      }
      let mal = null;
      for (let i = 0; i < dr.length; i++) {
        const c = dr[i].getAttribute('paint_color');
        if (c) (mal ??= new Uint8Array(dr.length))[i] = malFarbe(c);
      }
      if (dr.length) ausgabe.push({ pos, mal, name: o.getAttribute('name') || null });
    }
    for (const c of o.getElementsByTagName('component')) {
      const sub = c.getAttribute('p:path') || c.getAttribute('path') || pfad;
      const info = tiefe === 0 ? einstellung.get(id)?.teile.get(c.getAttribute('objectid')) ?? null : teil;
      if (info?.art === 'negative_part') throw new Error('3MF: Das Modell zieht mit «Negativteilen» Formen ab, das wird noch nicht unterstützt.');
      if (info && info.art !== 'normal_part') continue;
      const vorher = ausgabe.length;
      sammle(sub.replace(/^\//, ''), c.getAttribute('objectid'), m.clone().multiply(matrix(c.getAttribute('transform'))), ausgabe, tiefe + 1, info);
      if (tiefe === 0) for (const a of ausgabe.slice(vorher)) { a.extruder = +info?.extruder || 0; if (info?.name) a.name = info.name; }
    }
  };
  const modell = lies(haupt);
  const einheit = EINHEIT[modell.documentElement.getAttribute('unit') || 'millimeter'] ?? 1;
  const skala = new THREE.Matrix4().makeScale(einheit, einheit, einheit);
  const karte = objekte(haupt);
  const ergebnis = [];
  const items = [...modell.getElementsByTagName('item')];
  for (const it of items) {
    const teile3 = [];
    const o = karte.get(it.getAttribute('objectid'));
    const m = skala.clone().multiply(matrix(it.getAttribute('transform')));
    sammle(haupt, it.getAttribute('objectid'), m, teile3);
    if (!teile3.length) continue;
    const gesamt = new Float32Array(teile3.reduce((s, a) => s + a.pos.length, 0));
    let off = 0; for (const a of teile3) { gesamt.set(a.pos, off); off += a.pos.length; }
    const geom = geometrieAusPositionen(gesamt);
    const info = einstellung.get(it.getAttribute('objectid'));
    geom.userData.koerper = teile3.map((a, i) => {
      const e = a.extruder || +info?.extruder || 1;
      return { name: (a.name || `Körper ${i + 1}`).slice(0, 60), n: a.pos.length / 9, farbe: farben[e - 1] ?? null, material: typen[e - 1] ?? null };
    });
    if (teile3.some(a => a.mal)) {
      const mal = new Uint8Array(gesamt.length / 9);
      let von = 0; for (const a of teile3) { if (a.mal) mal.set(a.mal, von); von += a.pos.length / 9; }
      geom.userData.malung = mal;
      geom.userData.dateiFarben = farben;
    }
    ergebnis.push({ name: o?.getAttribute('name') || info?.name?.replace(/\.(stl|3mf|obj|step|stp)$/i, '') || null, geom });
  }
  if (!ergebnis.length) throw new Error('3MF: kein Modell gefunden');
  return ergebnis;
}

