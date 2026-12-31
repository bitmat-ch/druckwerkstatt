import * as THREE from 'three';
import { OrbitControls } from './lib/examples/OrbitControls.js';
import { TransformControls } from './lib/examples/TransformControls.js';
import { ladeSTL, lade3MF, pruefe } from './laden.js';
import { Schichtansicht, ARTEN } from './viewer.js';
import { quelleSpeichern, metaSpeichern, entwurfLaden, entwurfLoeschen } from './entwurf.js';
import { farbwahl } from './farbwahl.js';
import { MAX_MALFARBEN, netz, fuellen, pinsel, aufraeumen, packen, entpacken } from './malen.js';

const [BX, BY, BZ] = window.DRUCK3D_BAURAUM || [256, 256, 256];
const PLATTE = { x: BX, y: BY, z: BZ };
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_ANFRAGE = 60 * 1024 * 1024;
const MAX_DREIECKE = 2000000;
const MB = b => (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0) + ' MB';
const ZAHL = n => Math.round(n).toLocaleString('de-CH');
const ABSTAND = 8;
const EPS = 0.01;
const MAX_PLATTEN = 6;
const MAX_FARBEN = 5;
const MAX_TEILE = 50;
const MAX_DATEIEN = 20;
const MAX_KOERPER = 32;
const TURM = { breit: 60, tief: 40, abstand: 6, rand: 5, mitte: 98 };
let filamente = [];

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const canvas = document.getElementById('zeichnung');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.screenSpacePanning = true;

function farben() {
  const dunkel = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light';
  return dunkel
    ? { platte: 0x20252d, raster: 0x3a4250, rand: 0x4c8dff, hg: 0x0f1216 }
    : { platte: 0xf7f8fa, raster: 0xc8ced8, rand: 0x1f6feb, hg: 0xe9ecf1 };
}
const plattenGruppe = new THREE.Group();
scene.add(plattenGruppe);
function baueBett() {
  plattenGruppe.clear();
  const f = farben();
  scene.background = new THREE.Color(f.hg);
  const flaeche = new THREE.Mesh(new THREE.PlaneGeometry(PLATTE.x, PLATTE.y),
    new THREE.MeshBasicMaterial({ color: f.platte, side: THREE.DoubleSide }));
  flaeche.position.set(PLATTE.x / 2, PLATTE.y / 2, -0.05);
  flaeche.userData.platte = true;
  const raster = new THREE.GridHelper(PLATTE.x, PLATTE.x / 16, f.raster, f.raster);
  raster.rotation.x = Math.PI / 2;
  raster.position.set(PLATTE.x / 2, PLATTE.y / 2, 0);
  const kasten = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(PLATTE.x, PLATTE.y, PLATTE.z)),
    new THREE.LineBasicMaterial({ color: f.rand, transparent: true, opacity: .35 }));
  kasten.position.set(PLATTE.x / 2, PLATTE.y / 2, PLATTE.z / 2);
  plattenGruppe.add(flaeche, raster, kasten);
}
baueBett();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', baueBett);

function ansichtZuruecksetzen() {
  camera.position.set(PLATTE.x / 2, -PLATTE.y * .75, PLATTE.z * 1.35);
  orbit.target.set(PLATTE.x / 2, PLATTE.y / 2 - 10, 0);
  orbit.update();
}
ansichtZuruecksetzen();

const VS = `attribute float mal; varying float vm; varying vec3 wp; void main(){ vm = mal; vec4 w = modelMatrix * vec4(position,1.0); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FS = `
precision highp float;
varying vec3 wp; varying float vm; uniform vec3 palette[5]; uniform vec3 farbe; uniform float ueberhang; uniform float gewaehlt;
void main(){
  vec3 n = normalize(cross(dFdx(wp), dFdy(wp)));
  float licht = 0.38 + 0.50 * max(dot(n, normalize(vec3(0.35,-0.55,0.76))), 0.0) + 0.18 * max(dot(n, normalize(vec3(-0.6,0.4,0.3))), 0.0);
  vec3 c = farbe;
  for (int i = 0; i < 5; i++) if (abs(vm - float(i + 1)) < 0.5) c = palette[i];
  if (ueberhang > 0.5 && n.z < -0.7071 && wp.z > 0.25) c = mix(c, vec3(0.92,0.18,0.14), 0.85);
  c *= licht;
  c += gewaehlt * vec3(0.04,0.09,0.18);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const GUT = new THREE.Color(0x6aa6e8), FALSCH = new THREE.Color(0xe0554a), GEWAEHLT = new THREE.Color(0x4c8dff);
function modellfarbe(hex) {
  GUT.set(/^#[0-9a-f]{6}$/i.test(hex || '') ? hex : 0x6aa6e8);
  if (/^#[0-9a-f]{6}$/i.test(hex || '')) GUT.lerp(new THREE.Color(0x808080), 0.07);
  aktualisiere(true);
}
function neuesMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide,
    uniforms: { farbe: { value: GUT.clone() }, ueberhang: { value: 0 }, gewaehlt: { value: 0 },
      palette: { value: Array.from({ length: MAX_MALFARBEN }, () => new THREE.Color()) } },
  });
}

let zaehlerUid = 0;
const alle = new Map();
let teile = [];
let gewaehlt = null;
let plattenZahl = 1;
let aktuell = 0;
let ueberhangAn = false;
let flaechenModus = false;
let malModus = false;
const hist = { stapel: [], pos: -1 };

const transform = new TransformControls(camera, canvas);
transform.setSize(.9);
scene.add(transform.getHelper());
transform.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });

function bboxVon(t, genau = true) {
  t.mesh.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(t.mesh, genau);
}
function aufPlatteSetzen(t) {
  const b = bboxVon(t);
  t.mesh.position.z -= b.min.z;
  t.mesh.updateMatrixWorld(true);
}
function neuesTeil(geom, name, datei, dateiNr, ursprung) {
  geom.computeBoundingBox();
  const mitte = geom.boundingBox.getCenter(new THREE.Vector3());
  geom.translate(-mitte.x, -mitte.y, -mitte.z);
  let koerper = geom.userData.koerper;
  const zuVieleKoerper = koerper?.length > MAX_KOERPER;
  if (!koerper?.length || zuVieleKoerper) koerper = [{ name: 'Teil', n: geom.attributes.position.count / 3, material: koerper?.[0]?.material ?? null }];
  let material = neuesMaterial();
  if (koerper.length > 1) {
    geom.clearGroups();
    let von = 0;
    koerper.forEach((k, i) => { geom.addGroup(von, k.n * 3, i); von += k.n * 3; });
    material = koerper.map(neuesMaterial);
  }
  const mesh = new THREE.Mesh(geom, material);
  mesh.matrixAutoUpdate = true;
  const t = { uid: ++zaehlerUid, name, datei, dateiNr, mesh, mitte, geom, ursprung, platte: aktuell, koerper, zuVieleKoerper, farben: null, bemalung: null };
  mesh.userData.teil = t;
  alle.set(t.uid, t);
  return t;
}
function fuegeHinzu(t) {
  if (!teile.includes(t)) teile.push(t);
  scene.add(t.mesh);
}
function entferneAusSzene(t) {
  teile = teile.filter(x => x !== t);
  if (gewaehlt === t) waehle(null);
  scene.remove(t.mesh);
}

const filamentVon = id => filamente.find(f => f.id === id);
function imMaterial(id) {
  const f = filamentVon(id), material = $('s-material').value;
  if (!f) return null;
  if ((f.material || 'PLA') === material) return f.id;
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const weit = h => rgb(h).reduce((s, v, i) => s + (v - rgb(f.farbe)[i]) ** 2, 0);
  return filamente.filter(x => (x.material || 'PLA') === material).sort((a, b) => weit(a.farbe) - weit(b.farbe))[0]?.id ?? null;
}
const farbenVon = t => t.koerper.map((_, i) => (t.farben?.[i] && imMaterial(t.farben[i])) || $('s-filament').value);
const codesSpeicher = new WeakMap();
function farbenGedruckt(t) {
  const grund = farbenVon(t), b = t.bemalung;
  if (!b) return grund;
  let werte = codesSpeicher.get(b);
  if (!werte) {
    let von = 0;
    werte = t.koerper.map(k => { const s = new Set(); for (let i = von; i < von + k.n; i++) s.add(b.dreiecke[i]); von += k.n; return [...s]; });
    codesSpeicher.set(b, werte);
  }
  return werte.flatMap((w, k) => w.map(c => c ? imMaterial(b.farben[c - 1]) : grund[k]));
}
const plattenFarben = (k, ohne = null) => new Set(teile.filter(t => t.platte === k && t !== ohne).flatMap(farbenGedruckt));
function malAttribut(t, dreiecke = t.bemalung?.dreiecke ?? null) {
  let a = t.geom.attributes.mal;
  if (!a) {
    if (!dreiecke) return;
    a = new THREE.BufferAttribute(new Uint8Array(t.geom.attributes.position.count), 1);
    t.geom.setAttribute('mal', a);
  }
  if (dreiecke) for (let i = 0; i < dreiecke.length; i++) a.array.fill(dreiecke[i], i * 3, i * 3 + 3);
  else a.array.fill(0);
  a.needsUpdate = true;
}
function turmPlatz(k) {
  const kisten = teile.filter(t => t.platte === k).map(t => t.box || bboxVon(t));
  const xAlle = [];
  for (let x = TURM.rand; x <= PLATTE.x - TURM.rand - TURM.breit; x += 4) xAlle.push(x);
  xAlle.push(TURM.mitte);
  xAlle.sort((a, b) => Math.abs(a - TURM.mitte) - Math.abs(b - TURM.mitte) || a - b);
  for (let y = PLATTE.y - TURM.rand - TURM.tief; y >= TURM.rand; y -= 4) for (const x of xAlle) {
    if (kisten.every(b => x + TURM.breit + TURM.abstand <= b.min.x || x >= b.max.x + TURM.abstand || y + TURM.tief + TURM.abstand <= b.min.y || y >= b.max.y + TURM.abstand)) return [x, y];
  }
  return null;
}
const turm = new THREE.Group();
turm.add(new THREE.Mesh(new THREE.PlaneGeometry(TURM.breit, TURM.tief), new THREE.MeshBasicMaterial({ color: 0x8a94a6, transparent: true, opacity: .45, side: THREE.DoubleSide })),
  new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(TURM.breit, TURM.tief, 0.1)), new THREE.LineBasicMaterial({ color: 0x6b7486 })));
let turmDa = false;
scene.add(turm);
function zeigeTurm() {
  const p = plattenFarben(aktuell).size > 1 ? turmPlatz(aktuell) : null;
  turmDa = !!p;
  if (p) turm.position.set(p[0] + TURM.breit / 2, p[1] + TURM.tief / 2, 0.15);
  turm.visible = turmDa && !vorschauAn;
}

function farbAbstand(a, b) {
  const [p, q] = [a, b].map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
  const rot = (p[0] + q[0]) / 2, d = p.map((v, i) => v - q[i]);
  return Math.sqrt((2 + rot / 256) * d[0] ** 2 + 4 * d[1] ** 2 + (2 + (255 - rot) / 256) * d[2] ** 2);
}
const naechstes = (farbe, material) => filamente.filter(f => (f.material || 'PLA') === material)
  .reduce((best, f) => !best || farbAbstand(farbe, f.farbe) < farbAbstand(farbe, best.farbe) ? f : best, null);
const habenWir = material => filamente.some(f => (f.material || 'PLA') === material);
function farbenAusDatei(neu) {
  const hinweise = [], koerper = neu.flatMap(t => t.koerper);
  const gemalt = neu.flatMap(t => [...new Set(t.geom.userData.malung ?? [])].filter(Boolean).map(n => t.geom.userData.dateiFarben[n - 1]));
  const bunt = new Set([...koerper.map(k => k.farbe), ...gemalt].filter(Boolean).map(f => f.toLowerCase())).size > 1;
  if (bunt) {
    const zu = new Map(), material = $('s-material').value;
    for (const t of neu) {
      const unsere = farbe => {
        const f = farbe && naechstes(farbe, material);
        if (f) zu.set(farbe.toUpperCase(), f);
        return f?.id ?? null;
      };
      if (t.koerper.some(k => k.farbe)) t.farben = t.koerper.map(k => unsere(k.farbe));
      const mal = t.geom.userData.malung;
      if (!mal) continue;
      const farben = [], wert = new Uint8Array(256);
      for (const n of new Set(mal)) {
        const id = n && unsere(t.geom.userData.dateiFarben[n - 1]);
        if (!id) continue;
        let i = farben.indexOf(id);
        if (i < 0 && farben.length < MAX_MALFARBEN) i = farben.push(id) - 1;
        wert[n] = i + 1;
      }
      t.bemalung = aufraeumen(farben, mal.map(n => wert[n]));
    }
    const paare = [...zu].map(([farbe, f]) => [farbe, f, farbAbstand(farbe.toLowerCase(), f.farbe) > 150]);
    if (paare.length) hinweise.push(['Farben aus deiner Datei auf die vorhandenen Filamente übertragen. Ändern kannst du sie per Rechtsklick auf das Teil.', 'info', paare]);
  }
  if (neu.some(t => t.zuVieleKoerper)) hinweise.push([`Ein Teil hat mehr als ${MAX_KOERPER} Körper und wird darum in einer Farbe gedruckt.`, 'warnung']);
  return hinweise;
}
const materialWunsch = t => [...new Set(t.koerper.map(k => k.material).filter(m => m && m !== $('s-material').value))].join(', ');
function materialMeldungen() {
  const je = new Map();
  for (const t of teile) { const m = materialWunsch(t); if (m) je.set(m, [...(je.get(m) ?? []), t.name]); }
  return [...je].map(([m, namen]) => {
    const wer = `«${namen[0]}»${namen.length > 1 ? ` und ${namen.length - 1} weitere` : ''}`;
    return [habenWir(m)
      ? `${wer}: laut Datei für ${m} gedacht, gewählt ist ${$('s-material').value}. Unten kannst du das Material umstellen.`
      : `${wer}: laut Datei für ${m} gedacht, das ist nicht vorhanden. Gedruckt wird in ${$('s-material').value}.`, 'warnung'];
  });
}

const aufPlatte = k => teile.filter(t => t.platte === k);
const zeigePlatte = () => { for (const t of teile) t.mesh.visible = !vorschauAn && t.platte === aktuell; turm.visible = turmDa && !vorschauAn; };
function geheZuPlatte(k) {
  k = Math.max(0, Math.min(plattenZahl - 1, k));
  if (gewaehlt && gewaehlt.platte !== k) waehle(null);
  aktuell = k; zeigePlatte(); aktualisiere();
}
function plattenAnpassen() {
  plattenZahl = Math.max(1, Math.min(MAX_PLATTEN, Math.max(plattenZahl, ...teile.map(t => t.platte + 1))));
  aktuell = Math.min(aktuell, plattenZahl - 1);
}
function plattenZeigen() {
  const leiste = $('platten');
  leiste.hidden = false;
  const knoepfe = [];
  for (let k = 0; k < plattenZahl; k++) {
    const b = document.createElement('button');
    const n = aufPlatte(k).length;
    b.type = 'button'; b.className = 'platte'; b.setAttribute('aria-pressed', k === aktuell);
    b.textContent = `Platte ${k + 1} (${n})` + (aufPlatte(k).some(t => t.draussen) ? ' !' : '');
    b.onclick = () => geheZuPlatte(k);
    knoepfe.push(b);
  }
  if (plattenZahl < MAX_PLATTEN) {
    const p = document.createElement('button');
    p.type = 'button'; p.className = 'neu'; p.textContent = '+'; p.title = 'Neue Platte';
    p.onclick = () => { plattenZahl++; aktuell = plattenZahl - 1; festhalten(); zeigePlatte(); waehle(null); };
    knoepfe.push(p);
  }
  if (plattenZahl > 1 && !aufPlatte(aktuell).length) {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'gefahr'; x.textContent = 'Leere Platte entfernen';
    x.onclick = () => {
      for (const t of teile) if (t.platte > aktuell) t.platte--;
      plattenZahl--; aktuell = Math.min(aktuell, plattenZahl - 1); festhalten(); zeigePlatte(); aktualisiere();
    };
    knoepfe.push(x);
  }
  leiste.replaceChildren(...knoepfe);
  const f = $('a-platte');
  if (gewaehlt && document.activeElement !== f) {
    const opt = (v, t) => Object.assign(document.createElement('option'), { value: v, textContent: t });
    f.replaceChildren(...Array.from({ length: plattenZahl }, (_, k) => opt(k, `Platte ${k + 1}`)), ...(plattenZahl < MAX_PLATTEN ? [opt('neu', 'Neue Platte')] : []));
    f.value = gewaehlt.platte;
  }
}
function platzFinden(t) {
  for (let k = t.platte; k < plattenZahl; k++) {
    t.platte = k;
    if (teile.some(o => o !== t && o.platte === k) && new Set([...plattenFarben(k, t), ...farbenGedruckt(t)]).size > MAX_FARBEN) continue;
    const pos = freiePosition(t);
    if (pos) { mitteSetzen(t, pos[0], pos[1]); return true; }
  }
  if (plattenZahl < MAX_PLATTEN) {
    plattenZahl++; t.platte = plattenZahl - 1;
    const pos = freiePosition(t);
    mitteSetzen(t, pos ? pos[0] : PLATTE.x / 2, pos ? pos[1] : PLATTE.y / 2);
    return true;
  }
  return false;
}
function aufPlatteVerschieben(t, wohin) {
  if (wohin === 'neu') { if (plattenZahl >= MAX_PLATTEN) return; plattenZahl++; wohin = plattenZahl - 1; }
  wohin = +wohin;
  if (!(wohin >= 0 && wohin < plattenZahl) || wohin === t.platte) return;
  const vorher = t.platte, c = bboxVon(t).getCenter(new THREE.Vector3());
  t.platte = wohin;
  const pos = freiePosition(t);
  if (pos) mitteSetzen(t, pos[0], pos[1]); else mitteSetzen(t, c.x, c.y);
  aktuell = wohin; zeigePlatte();
  festhalten(); aktualisiere();
  if (!pos) zeigeHinweise([[`Auf Platte ${wohin + 1} ist kein freier Platz. «Anordnen» ordnet die Teile dort neu.`, 'fehler'], ...pruefStatus().meldungen]);
  return vorher;
}
function aufPlattenVerteilen() {
  if (!teile.length) return;
  const vorher = schnappschuss();
  const reihe = [...teile].sort((a, b) => { const x = groesse(a), y = groesse(b); return y.x * y.y - x.x * x.y; });
  for (const t of teile) t.platte = -1;
  plattenZahl = 1;
  let ok = true;
  for (const t of reihe) {
    t.platte = 0;
    if (!platzFinden(t)) { ok = false; break; }
  }
  if (!ok) {
    wiederherstellen(vorher);
    zeigeHinweise([[`Die Teile passen auch auf ${MAX_PLATTEN} Platten nicht.`, 'fehler']]);
    return;
  }
  aktuell = 0; waehle(null); zeigePlatte(); festhalten(); aktualisiere();
}

function pruefStatus() {
  const meldungen = [];
  let ok = true;
  for (const t of teile) {
    const b = bboxVon(t);
    t.box = b;
    t.draussen = b.min.x < -EPS || b.min.y < -EPS || b.max.x > PLATTE.x + EPS || b.max.y > PLATTE.y + EPS || b.max.z > PLATTE.z + EPS;
    const eigene = farbenVon(t);
    if (t.gezeigt !== t.bemalung) { malAttribut(t); t.gezeigt = t.bemalung; }
    [].concat(t.mesh.material).forEach((m, i) => {
      const hex = t.farben?.[i] && filamentVon(eigene[i])?.farbe;
      if (t.draussen) m.uniforms.farbe.value.copy(FALSCH);
      else if (hex) m.uniforms.farbe.value.set(hex).lerp(new THREE.Color(0x808080), 0.07);
      else m.uniforms.farbe.value.copy(GUT);
      m.uniforms.gewaehlt.value = t === gewaehlt ? 1 : 0;
      m.uniforms.ueberhang.value = ueberhangAn ? 1 : 0;
      palette(t, m);
    });
    if (t.draussen) {
      ok = false;
      const gross = b.max.z - b.min.z > PLATTE.z + EPS || b.max.x - b.min.x > PLATTE.x + EPS || b.max.y - b.min.y > PLATTE.y + EPS;
      meldungen.push([`«${t.name}»${plattenZahl > 1 ? ` (Platte ${t.platte + 1})` : ''} ${gross ? `ist grösser als der Bauraum (${BX} × ${BY} × ${BZ} mm)` : 'liegt nicht ganz auf der Platte'}`, 'fehler']);
    }
  }
  let ueber = 0;
  for (let i = 0; i < teile.length; i++) for (let j = i + 1; j < teile.length; j++) {
    if (teile[i].platte !== teile[j].platte) continue;
    const a = teile[i].box, b = teile[j].box;
    if (a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS && a.min.y < b.max.y - EPS && a.max.y > b.min.y + EPS) ueber++;
  }
  if (ueber) meldungen.push([`${ueber} Paar${ueber > 1 ? 'e' : ''} von Teilen überschneiden sich in der Draufsicht. Bei ineinandergreifenden Formen ist das in Ordnung.`, '']);
  for (let k = 0; k < plattenZahl; k++) {
    const n = plattenFarben(k).size, wo = plattenZahl > 1 ? `Platte ${k + 1}` : 'Die Platte';
    if (n > MAX_FARBEN) { ok = false; meldungen.push([`${wo} hat ${n} Farben, möglich sind ${MAX_FARBEN}. ${aufPlatte(k).length > 1 ? 'Lege ein Teil auf eine andere Platte.' : 'Gib mehreren Körpern dieselbe Farbe.'}`, 'fehler']); }
    else if (n > 1 && !turmPlatz(k)) { ok = false; meldungen.push([`${wo}: Neben den Teilen fehlt der Platz für den Spülturm, den mehrere Farben brauchen. Schiebe die Teile zusammen oder verteile sie auf mehrere Platten.`, 'fehler']); }
  }
  meldungen.push(...materialMeldungen());
  zeigeTurm();
  return { ok, meldungen };
}

const $ = id => document.getElementById(id);
const fmt = (v, n = 1) => (Math.round(v * 10 ** n) / 10 ** n).toString();
function palette(t, m, farben = t.bemalung?.farben) {
  farben?.forEach((id, i) => {
    const c = m.uniforms.palette.value[i];
    if (t.draussen) c.copy(FALSCH);
    else c.set(filamentVon(imMaterial(id))?.farbe ?? '#6aa6e8').lerp(new THREE.Color(0x808080), 0.07);
  });
}
function zeigeHinweise(meldungen) {
  const box = $('hinweis');
  box.replaceChildren(...meldungen.map(([text, art, farbpaare]) => {
    const d = Object.assign(document.createElement('div'), { textContent: text, className: art });
    const punkt = farbe => { const i = Object.assign(document.createElement('i'), { className: 'farbfeld' }); i.style.background = farbe; return i; };
    if (farbpaare) d.append(document.createElement('br'));
    for (const [aus, f, fern] of farbpaare ?? []) {
      const z = Object.assign(document.createElement('span'), { className: 'farbpaar' });
      z.append(punkt(aus), '→', punkt(f.farbe), f.name + (fern ? ' (ähnlichste vorhandene)' : ''));
      d.append(z);
    }
    return d;
  }));
}
function belegung() {
  const namen = [...new Set(teile.map(t => t.datei))];
  const dateien = namen.map(n => ({ name: n, bytes: quellen.get(n)?.byteLength ?? 0 })).sort((a, b) => b.bytes - a.bytes);
  const bytes = dateien.reduce((s, d) => s + d.bytes, 0);
  const dreiecke = teile.reduce((s, t) => s + t.geom.attributes.position.count / 3, 0);
  const anzahl = teile.length > MAX_TEILE || dateien.length > MAX_DATEIEN;
  return { bytes, dreiecke, dateien, anzahl, zuViel: bytes > MAX_ANFRAGE || dreiecke > MAX_DREIECKE || anzahl };
}
function grenzenZeigen(st) {
  const b = belegung();
  const z = $('grenzen');
  z.hidden = !teile.length;
  z.textContent = `Teile ${teile.length} von ${MAX_TEILE} · Dateien ${b.dateien.length} von ${MAX_DATEIEN}, ${MB(b.bytes)} von ${MB(MAX_ANFRAGE)} · Dreiecke ${ZAHL(b.dreiecke)} von ${ZAHL(MAX_DREIECKE)}`;
  z.className = 'klein grenzen' + (b.zuViel ? ' fehler' : (b.bytes > MAX_ANFRAGE * .8 || b.dreiecke > MAX_DREIECKE * .8 || teile.length > MAX_TEILE * .8 || b.dateien.length > MAX_DATEIEN * .8) ? ' knapp' : '');
  if (b.anzahl) st.meldungen.unshift([`Zu viel für einen Auftrag: höchstens ${MAX_TEILE} Teile aus ${MAX_DATEIEN} verschiedenen Dateien. Entferne Teile oder mache zwei Aufträge daraus.`, 'fehler']);
  if (b.bytes > MAX_ANFRAGE || b.dreiecke > MAX_DREIECKE) {
    const gross = b.dateien.slice(0, 3).map(d => `${d.name} (${MB(d.bytes)})`).join(', ');
    st.meldungen.unshift([`Zu gross für eine Berechnung: ${b.bytes > MAX_ANFRAGE ? `die Dateien sind zusammen ${MB(b.bytes)}, erlaubt sind ${MB(MAX_ANFRAGE)}` : `die Teile haben zusammen ${ZAHL(b.dreiecke)} Dreiecke, erlaubt sind ${ZAHL(MAX_DREIECKE)}`}. `
      + `Entferne Teile, die du nicht brauchst (zum Beispiel Varianten). Am grössten: ${gross}.`, 'fehler']);
  }
  return b;
}
function grundFelder() {
  $('l-material').hidden = $('s-material').options.length < 2;
  $('l-filament').hidden = !teile.some(t => t.koerper.some((_, i) => !t.farben?.[i]));
}
function aktualisiere(nurWerte = false) {
  const st = pruefStatus();
  const gr = grenzenZeigen(st);
  $('leer').classList.toggle('weg', teile.length > 0);
  $('zaehler').textContent = teile.length ? `(${teile.length})` : '';
  $('reiter-zahl').textContent = teile.length ? `(${teile.length})` : '';
  $('entwurf-info').hidden = !teile.length; $('entwurf-zahl').textContent = teile.length;
  zeigeQuellen();
  plattenAnpassen();
  $('auswahl').hidden = !gewaehlt;
  $('berechnen').disabled = !teile.length || !st.ok || gr.zuViel;
  $('w-undo').disabled = hist.pos <= 0;
  $('w-redo').disabled = hist.pos >= hist.stapel.length - 1;
  const nf = plattenFarben(aktuell).size;
  $('status').textContent = !teile.length ? '' : gr.zuViel ? 'Zu viele oder zu grosse Dateien für eine Berechnung.'
    : !st.ok ? 'Bitte behebe zuerst die Meldung in der Ansicht.' : nf > 1 ? `${nf} Farben auf dieser Platte. Die graue Fläche ist für den Spülturm reserviert.` : 'Alles liegt auf der Platte.';
  zeigeHinweise(st.meldungen);
  plattenZeigen();
  if (!nurWerte) {
    const reihe = [];
    for (let k = 0; k < plattenZahl; k++) {
      if (plattenZahl > 1) {
        const kopf = document.createElement('li'); kopf.className = 'gruppe'; kopf.textContent = `Platte ${k + 1}` + (k === aktuell ? ' (angezeigt)' : '');
        kopf.onclick = () => geheZuPlatte(k);
        reihe.push(kopf);
      }
      reihe.push(...aufPlatte(k).map(listenEintrag));
    }
    $('liste').replaceChildren(...reihe);
  }
  if (gewaehlt) { fuelleFelder(); farbFelder(); }
  grundFelder();
  if (einfach) einfachZeigen(st);
}
function listenEintrag(t) {
  const li = document.createElement('li');
  li.className = t === gewaehlt ? 'gewaehlt' : '';
  const s = t.box.getSize(new THREE.Vector3());
  li.innerHTML = '<span class="name"></span><span class="mass"></span><span class="marke fehler"></span>';
  li.children[0].textContent = t.name;
  li.children[1].textContent = `${fmt(s.x, 0)} × ${fmt(s.y, 0)} × ${fmt(s.z, 0)}`;
  li.children[2].textContent = t.draussen ? '!' : '';
  li.onclick = () => waehle(t);
  const mehr = Object.assign(document.createElement('button'), { type: 'button', className: 'mehr', textContent: '⋯' });
  mehr.setAttribute('aria-label', `Menü für ${t.name}`);
  mehr.onclick = e => { e.stopPropagation(); const r = mehr.getBoundingClientRect(); waehle(t); menueOeffnen(r.left, r.bottom + 4, t); };
  if (bauplaene.has(t.datei)) {
    const stift = Object.assign(document.createElement('button'), { type: 'button', className: 'mehr', textContent: '✎', title: 'Bearbeiten' });
    stift.setAttribute('aria-label', `${t.name} bearbeiten`);
    stift.onclick = e => { e.stopPropagation(); waehle(t); bearbeiten(t); };
    li.append(stift);
  }
  li.append(mehr);
  li.oncontextmenu = e => { e.preventDefault(); waehle(t); menueOeffnen(e.clientX, e.clientY, t); };
  return li;
}
const farbZeilen = [];
function farbFelder() {
  const t = gewaehlt, box = $('a-farben'), material = $('s-material').value;
  if (!farbZeilen.length) {
    for (let i = 0; i < MAX_KOERPER; i++) {
      const zeile = document.createElement('label'), titel = document.createElement('span'), feld = document.createElement('select');
      zeile.append(titel, feld); box.append(zeile);
      farbwahl(feld, id => filamentVon(id || $('s-filament').value)?.farbe);
      feld.addEventListener('change', () => {
        const x = gewaehlt; if (!x) return;
        x.farben ??= x.koerper.map(() => null);
        x.farben[i] = feld.value || null;
        if (x.farben.every(f => !f)) x.farben = null;
        festhalten(); aktualisiere();
      });
      farbZeilen.push({ zeile, titel, feld });
    }
  }
  const stand = material + '|' + $('s-filament').value;
  farbZeilen.forEach(({ zeile, titel, feld }, i) => {
    zeile.hidden = i >= t.koerper.length;
    if (zeile.hidden) return;
    titel.textContent = t.koerper.length > 1 ? t.koerper[i].name : 'Farbe dieses Teils';
    if (feld.dataset.stand !== stand) {
      feld.dataset.stand = stand;
      const s = filamentVon($('s-filament').value);
      feld.replaceChildren(new Option(`Grundfarbe (${s?.name ?? '–'})`, ''), ...filamente.filter(f => (f.material || 'PLA') === material).map(f => new Option(f.name, f.id)));
    }
    feld.value = (t.farben?.[i] && imMaterial(t.farben[i])) || '';
  });
}
function fuelleFelder() {
  const t = gewaehlt, b = t.box, s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
  const setze = (id, v) => { if (document.activeElement !== $(id)) $(id).value = fmt(v, 2); };
  setze('p-x', c.x); setze('p-y', c.y);
  setze('g-x', s.x); setze('g-y', s.y); setze('g-z', s.z);
  setze('g-pro', t.mesh.scale.x * 100);
}
function waehle(t) {
  gewaehlt = t;
  if (t && t.platte !== aktuell) { aktuell = t.platte; zeigePlatte(); }
  if (t && !malModus && !einfach) { transform.attach(t.mesh); setzeModus(modus); } else transform.detach();
  aktualisiere();
}
let modus = 'translate';
function setzeModus(m) {
  modus = m;
  transform.setMode(m);
  transform.showZ = m !== 'translate';
  transform.showX = transform.showY = true;
  transform.setSpace(m === 'scale' ? 'local' : 'world');
  for (const [id, mm] of [['w-move', 'translate'], ['w-rotate', 'rotate'], ['w-scale', 'scale']]) $(id).classList.toggle('aktiv', mm === m);
}

function schnappschuss() {
  return { platten: plattenZahl, aktuell, teile: teile.map(t => ({ uid: t.uid, platte: t.platte, pos: t.mesh.position.toArray(), quat: t.mesh.quaternion.toArray(), skala: t.mesh.scale.toArray(), name: t.name, farben: t.farben?.slice() ?? null, bemalung: t.bemalung })) };
}
function festhalten() {
  if (typeof markiereAlt === 'function') markiereAlt();
  hist.stapel.length = hist.pos + 1;
  hist.stapel.push(schnappschuss());
  if (hist.stapel.length > 100) hist.stapel.shift();
  hist.pos = hist.stapel.length - 1;
  merkeEntwurf();
}
function wiederherstellen(stand) {
  const s = stand.teile;
  plattenZahl = stand.platten; aktuell = stand.aktuell;
  const dabei = new Set(s.map(x => x.uid));
  for (const t of [...teile]) if (!dabei.has(t.uid)) entferneAusSzene(t);
  const reihe = [];
  for (const x of s) {
    const t = alle.get(x.uid);
    t.mesh.position.fromArray(x.pos); t.mesh.quaternion.fromArray(x.quat); t.mesh.scale.fromArray(x.skala); t.name = x.name; t.platte = x.platte; t.farben = x.farben?.slice() ?? null; t.bemalung = x.bemalung;
    t.mesh.updateMatrixWorld(true);
    scene.add(t.mesh); reihe.push(t);
  }
  teile = reihe;
  zeigePlatte();
  if (gewaehlt && !teile.includes(gewaehlt)) gewaehlt = null;
  if (gewaehlt && gewaehlt.platte !== aktuell) gewaehlt = null;
  if (gewaehlt && !malModus) transform.attach(gewaehlt.mesh); else transform.detach();
  if (typeof markiereAlt === 'function') markiereAlt();
  aktualisiere();
  merkeEntwurf();
}
function rueckgaengig() { if (hist.pos > 0) wiederherstellen(hist.stapel[--hist.pos]); }
function wiederholen() { if (hist.pos < hist.stapel.length - 1) wiederherstellen(hist.stapel[++hist.pos]); }

function groesse(t) { const s = bboxVon(t).getSize(new THREE.Vector3()); return s; }
function mitteSetzen(t, x, y) {
  const c = bboxVon(t).getCenter(new THREE.Vector3());
  t.mesh.position.x += x - c.x; t.mesh.position.y += y - c.y;
  t.mesh.updateMatrixWorld(true);
}
function reinSchieben(t) {
  const b = bboxVon(t), s = b.getSize(new THREE.Vector3());
  let dx = 0, dy = 0;
  if (s.x <= PLATTE.x) dx = b.min.x < 0 ? -b.min.x : b.max.x > PLATTE.x ? PLATTE.x - b.max.x : 0;
  if (s.y <= PLATTE.y) dy = b.min.y < 0 ? -b.min.y : b.max.y > PLATTE.y ? PLATTE.y - b.max.y : 0;
  t.mesh.position.x += dx; t.mesh.position.y += dy; t.mesh.updateMatrixWorld(true);
}
function freiePosition(t, ohne = []) {
  const s = groesse(t);
  const mehrfarbig = new Set([...plattenFarben(t.platte, t), ...farbenGedruckt(t)]).size > 1;
  if (!teile.some(o => o !== t && o.platte === t.platte)) {
    const nachVorne = mehrfarbig && PLATTE.y / 2 + s.y / 2 > PLATTE.y - TURM.rand - TURM.tief - TURM.abstand;
    return [PLATTE.x / 2, nachVorne ? TURM.rand + s.y / 2 : PLATTE.y / 2];
  }
  const andere = teile.filter(o => o !== t && o.platte === t.platte && !ohne.includes(o)).map(o => bboxVon(o));
  if (mehrfarbig) andere.push(new THREE.Box3(new THREE.Vector3(TURM.mitte, PLATTE.y - TURM.rand - TURM.tief, 0), new THREE.Vector3(TURM.mitte + TURM.breit, PLATTE.y - TURM.rand, 1)));
  const w = s.x + ABSTAND, h = s.y + ABSTAND;
  for (let y = 0; y + s.y <= PLATTE.y; y += 4) for (let x = 0; x + s.x <= PLATTE.x; x += 4) {
    const frei = andere.every(b => x + w <= b.min.x || x >= b.max.x + ABSTAND || y + h <= b.min.y || y >= b.max.y + ABSTAND);
    if (frei) return [x + s.x / 2, y + s.y / 2];
  }
  return null;
}
function anordnen(liste = aufPlatte(aktuell)) {
  const q = liste.map(t => ({ t, s: groesse(t) })).sort((a, b) => b.s.y - a.s.y);
  let x = 0, y = 0, zeile = 0, passt = true;
  const platz = [];
  for (const e of q) {
    if (x + e.s.x > PLATTE.x) { x = 0; y += zeile + ABSTAND; zeile = 0; }
    if (y + e.s.y > PLATTE.y) passt = false;
    platz.push([e, x, y]);
    x += e.s.x + ABSTAND; zeile = Math.max(zeile, e.s.y);
  }
  const maxX = Math.max(...platz.map(([e, px]) => px + e.s.x)), maxY = Math.max(...platz.map(([e, , py]) => py + e.s.y));
  const ox = (PLATTE.x - maxX) / 2;
  const mitte = (PLATTE.y - maxY) / 2;
  const oy = new Set(liste.flatMap(farbenGedruckt)).size > 1 ? Math.min(mitte, TURM.rand) : mitte;
  for (const [e, px, py] of platz) mitteSetzen(e.t, ox + px + e.s.x / 2, Math.max(oy, 0) + py + e.s.y / 2);
  return passt;
}

async function dateiLaden(file) {
  if (file.size > MAX_BYTES) throw new Error(`${file.name}: grösser als 50 MB`);
  const buf = await file.arrayBuffer();
  const endung = file.name.toLowerCase().split('.').pop();
  let liste;
  if (endung === 'stl') liste = ladeSTL(buf);
  else if (endung === '3mf') liste = lade3MF(buf);
  else throw new Error(`${file.name}: nur STL und 3MF`);
  const neu = [];
  liste.forEach((e, i) => {
    pruefe(e.geom, file.name);
    const basis = file.name.replace(/\.[^.]+$/, '');
    const name = e.name || (liste.length > 1 ? `${basis} (${i + 1})` : basis);
    const t = neuesTeil(e.geom, name, file.name, i, null);
    t.mesh.position.set(PLATTE.x / 2, PLATTE.y / 2, 0);
    aufPlatteSetzen(t);
    neu.push(t);
  });
  return { neu, buf };
}
const quellen = new Map();
async function dateienLaden(files, vorgabe = null) {
  await filamenteBereit;
  if (vorgabe?.material && !teile.length && [...$('s-material').options].some(o => o.value === vorgabe.material)) {
    $('s-material').value = vorgabe.material; $('s-material').dispatchEvent(new Event('change'));
  }
  const meldungen = [];
  for (const f of files) {
    try {
      if (new Set(teile.map(t => t.datei)).size >= MAX_DATEIEN) throw new Error(`${f.name}: Mehr als ${MAX_DATEIEN} verschiedene Dateien gehen nicht in einen Auftrag.`);
      if (teile.length >= MAX_TEILE) throw new Error(`${f.name}: Mehr als ${MAX_TEILE} Teile gehen nicht in einen Auftrag.`);
      const { neu, buf } = await dateiLaden(f);
      if (teile.length + neu.length > MAX_TEILE) throw new Error(`${f.name}: hat ${neu.length} Teile, damit wären es mehr als ${MAX_TEILE} in einem Auftrag.`);
      quellen.set(f.name, buf);
      if (!vorgabe) {
        const gedacht = [...new Set(neu.flatMap(t => t.koerper.map(k => k.material)).filter(Boolean))];
        if (!teile.length && gedacht.length === 1 && gedacht[0] !== $('s-material').value && habenWir(gedacht[0])) {
          $('s-material').value = gedacht[0]; $('s-material').dispatchEvent(new Event('change'));
        }
        meldungen.push(...farbenAusDatei(neu));
      }
      for (const t of neu) {
        if (vorgabe?.farben?.length === t.koerper.length) t.farben = [...vorgabe.farben];
        fuegeHinzu(t);
        if (!platzFinden(t)) meldungen.push([`«${t.name}» findet auf keiner Platte Platz.`, 'fehler']);
      }
      waehle(neu[neu.length - 1]);
    } catch (e) { meldungen.push([e.message, 'fehler']); }
  }
  festhalten();
  aktualisiere();
  if (meldungen.length) zeigeHinweise([...meldungen, ...pruefStatus().meldungen]);
  return meldungen.filter(m => m[1] === 'fehler').map(m => m[0]);
}
async function ladeUndZeige(files, vorgabe = null) {
  const liste = [...files];
  if (!liste.length) return;
  const fehler = await dateienLaden(liste, vorgabe);
  if (teile.length) { $('hochladen-fehler').hidden = true; geheZu('slicer'); }
  else if (fehler.length) { $('hochladen-fehler').textContent = fehler.join(' '); $('hochladen-fehler').hidden = false; geheZu('hochladen'); }
}
$('datei').onchange = e => { ladeUndZeige(e.target.files); e.target.value = ''; };
$('datei2').onchange = e => { dateienLaden([...e.target.files]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('zieht'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('zieht'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('zieht'); ladeUndZeige(e.dataTransfer.files); });

const quellenInfo = new Map();
function eindeutigerName(name) {
  if (!quellen.has(name)) return name;
  const m = name.match(/^(.*?)(\.[^.]*)?$/);
  for (let i = 2;; i++) { const n = `${m[1]} (${i})${m[2] || ''}`; if (!quellen.has(n)) return n; }
}
async function importiere(items) {
  const dateien = [];
  for (const { file, quelle } of items) {
    const name = eindeutigerName(file.name);
    quellenInfo.set(name, quelle);
    dateien.push(name === file.name ? file : new File([file], name));
  }
  await ladeUndZeige(dateien);
}
function zeigeQuellen() {
  const benutzt = new Set(teile.map(t => t.datei));
  const einzeln = new Map();
  for (const [n, q] of quellenInfo) if (benutzt.has(n)) einzeln.set(q.url, q);
  $('quellen-box').hidden = !einzeln.size;
  $('quellen-liste').replaceChildren(...[...einzeln.values()].map(q => {
    const li = document.createElement('li');
    const a = document.createElement('a'); a.href = q.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = q.name;
    li.append(a, ` von ${q.urheber} · ${q.lizenz}`);
    return li;
  }));
}

const ANSICHTEN = ['hochladen', 'thingiverse', 'gestalten', 'schriftzug', 'schilder', 'ausbild', 'cad', 'slicer'];
let ansichtName = 'hochladen';
const mitThingiverse = !!window.DRUCK3D_THINGIVERSE;
function zeigeAnsicht(name) {
  if (!ANSICHTEN.includes(name) || (name === 'thingiverse' && !mitThingiverse)) name = teile.length ? 'slicer' : 'hochladen';
  ansichtName = name;
  if (bearbeitet && name !== bearbeitet.gen) bearbeitenEnde();
  $('ansicht-hochladen').hidden = name !== 'hochladen';
  $('ansicht-thingiverse').hidden = name !== 'thingiverse';
  $('ansicht-gestalten').hidden = name !== 'gestalten';
  $('ansicht-schriftzug').hidden = name !== 'schriftzug';
  $('ansicht-schilder').hidden = name !== 'schilder';
  $('ansicht-ausbild').hidden = name !== 'ausbild';
  $('ansicht-cad').hidden = name !== 'cad';
  $('app').hidden = name !== 'slicer';
  const gruppe = name === 'slicer' ? 'slicer' : name === 'hochladen' || name === 'thingiverse' ? 'fertig' : 'gestalten';
  for (const b of document.querySelectorAll('#reiter button')) b.setAttribute('aria-current', b.dataset.gruppe === gruppe ? 'page' : 'false');
  for (const b of document.querySelectorAll('#unterreiter button')) b.setAttribute('aria-current', b.dataset.ansicht === name ? 'page' : 'false');
  for (const d of document.querySelectorAll('#unterreiter [data-gruppe]')) d.hidden = d.dataset.gruppe !== gruppe;
  $('unterreiter').hidden = gruppe === 'slicer' || (gruppe === 'fertig' && !mitThingiverse);
  if (name === 'slicer') anpassen();
  if (name === 'thingiverse') starteThingiverse();
  if (name === 'schriftzug') starteSchriftzug();
  if (name === 'schilder') starteSchilder();
  if (name === 'ausbild') starteAusBild();
  if (name === 'cad') { starteCad(); document.querySelector('#unterreiter [data-ansicht=cad]').scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
const bauplaene = new Map();
const gestartet = new Map();
let bearbeitet = null;
const KNOPF = { schriftzug: 'sz-los', schilder: 'sl-los', ausbild: 'ab-los' };
const felderVon = gen => [...$('ansicht-' + gen).querySelectorAll('input[id], select[id], textarea[id]')].filter(f => f.type !== 'file' && f.type !== 'search');

async function uebernehmen(f, vorgabe) {
  const gen = ansichtName, modul = await gestartet.get(gen);
  const plan = { gen, felder: Object.fromEntries(felderVon(gen).map(x => [x.id, x.value])), ...(gen === 'ausbild' ? { bild: modul.quelle() } : {}) };
  const datei = eindeutigerName(f.name);
  bauplaene.set(datei, plan);
  const neu = new File([f], datei, { type: f.type });
  const alt = bearbeitet?.gen === gen ? teile.find(t => t.uid === bearbeitet.uid) : null;
  if (!alt) return ladeUndZeige([neu], vorgabe);
  await ersetze(alt, neu, f.name.replace(/\.[^.]+$/, ''), vorgabe);
}
async function ersetze(alt, file, name, vorgabe) {
  const { neu, buf } = await dateiLaden(file);
  quellen.set(file.name, buf);
  const t = neu[0];
  t.name = name; t.platte = alt.platte;
  t.mesh.quaternion.copy(alt.mesh.quaternion); t.mesh.scale.copy(alt.mesh.scale);
  t.mesh.updateMatrixWorld(true);
  if (vorgabe?.farben?.length === t.koerper.length) t.farben = [...vorgabe.farben];
  const c = bboxVon(alt).getCenter(new THREE.Vector3());
  aufPlatteSetzen(t); mitteSetzen(t, c.x, c.y); reinSchieben(t);
  const stelle = teile.indexOf(alt), bemalt = !!alt.bemalung;
  bearbeitenEnde();
  entferneAusSzene(alt); fuegeHinzu(t);
  teile.splice(stelle, 0, teile.pop());
  const k = bboxVon(t);
  if (teile.some(o => { if (o === t || o.platte !== t.platte) return false; const b = bboxVon(o);
    return k.min.x < b.max.x - EPS && k.max.x > b.min.x + EPS && k.min.y < b.max.y - EPS && k.max.y > b.min.y + EPS; })) platzFinden(t);
  geheZu('slicer'); zeigePlatte(); waehle(t); festhalten(); aktualisiere();
  if (bemalt) zeigeHinweise([['Die Bemalung von vorhin passt nicht auf die neue Form und wurde entfernt.', 'warnung'], ...pruefStatus().meldungen]);
}
let cadWartet = null, cadFertig = null;
const cadBereit = new Promise(f => { cadFertig = f; });
function starteCad() {
  if (cadWartet) return;
  cadWartet = true;
  $('cad-rahmen').src = 'cad/index.html?v=' + (window.DRUCK3D_V || '');
}
window.cadGastgeber = {
  bereit: steuerung => cadFertig(steuerung),
  abbrechen: () => { bearbeitenEnde(); geheZu('slicer'); },
  async uebernehmen(blob, zeichnung) {
    const alt = bearbeitet?.gen === 'cad' ? teile.find(t => t.uid === bearbeitet.uid) : null;
    const datei = eindeutigerName('Zeichnung.stl');
    bauplaene.set(datei, { gen: 'cad', felder: {}, cad: zeichnung });
    const neu = new File([blob], datei);
    if (alt) await ersetze(alt, neu, alt.name);
    else await ladeUndZeige([neu]);
  },
};
async function bearbeiten(t) {
  const plan = bauplaene.get(t.datei);
  if (!plan || !(KNOPF[plan.gen] || plan.gen === 'cad')) return;
  modellZeigen(); malen(false);
  if (plan.gen === 'cad') {
    bearbeitet = { uid: t.uid, gen: 'cad' };
    geheZu('cad'); starteCad();
    const steuerung = await cadBereit;
    if (bearbeitet?.uid === t.uid) steuerung.laden(plan.cad);
    return;
  }
  bearbeitet = { uid: t.uid, gen: plan.gen };
  geheZu(plan.gen);
  starteGenerator(plan.gen);
  const modul = await gestartet.get(plan.gen), knopf = $(KNOPF[plan.gen]);
  if (!modul) return;
  if (plan.bild) await modul.lade(plan.bild);
  knopf.disabled = true;
  const felder = felderVon(plan.gen).filter(f => typeof plan.felder[f.id] === 'string');
  for (const ereignis of ['change', 'input']) {
    for (const f of felder) f.value = plan.felder[f.id];
    for (const f of felder) { if (f.id === 'sl-symbol') f.dispatchEvent(new Event('setzen')); f.dispatchEvent(new Event(ereignis)); }
  }
  knopf.textContent = 'Änderung übernehmen';
  $('abbrechen-' + plan.gen).hidden = false;
}
function bearbeitenEnde() {
  if (!bearbeitet) return;
  if (bearbeitet.gen === 'cad') { bearbeitet = null; cadBereit.then(s => s.ende()); return; }
  $(KNOPF[bearbeitet.gen]).textContent = 'In den Slicer übernehmen';
  $('abbrechen-' + bearbeitet.gen).hidden = true;
  bearbeitet = null;
}
for (const [gen, id] of Object.entries(KNOPF)) {
  const x = Object.assign(document.createElement('button'), { type: 'button', id: 'abbrechen-' + gen, textContent: 'Abbrechen', hidden: true });
  x.onclick = () => { bearbeitenEnde(); geheZu('slicer'); };
  $(id).after(x);
}
function starteGenerator(datei) {
  if (gestartet.has(datei)) return;
  const info = { ausbild: 'ab-info', schilder: 'sl-info', schriftzug: 'sz-info' }[datei];
  gestartet.set(datei, import(`./${datei}.js?v=${window.DRUCK3D_V || ''}`).then(m => m.start({ uebernehmen }))
    .catch(e => { console.error(e); gestartet.delete(datei); $(info).textContent = 'Der Generator konnte nicht geladen werden.'; return null; }));
}
const starteAusBild = () => starteGenerator('ausbild');
const starteSchilder = () => starteGenerator('schilder');
const starteSchriftzug = () => starteGenerator('schriftzug');
let thingiverseGestartet = false;
function starteThingiverse() {
  if (thingiverseGestartet) return;
  thingiverseGestartet = true;
  import('./thingiverse.js?v=' + (window.DRUCK3D_V || '')).then(m => m.start({ importieren: importiere, belegt: () => belegung().bytes, grenze: MAX_ANFRAGE }))
    .catch(() => { thingiverseGestartet = false; $('tv-meldung').textContent = 'Die Suche konnte nicht geladen werden.'; $('tv-meldung').hidden = false; });
}
function geheZu(name) {
  if (location.hash.slice(1) === name) zeigeAnsicht(name); else location.hash = name;
}
addEventListener('hashchange', () => zeigeAnsicht(location.hash.slice(1)));
for (const b of document.querySelectorAll('[data-ansicht]')) {
  if (b.dataset.ansicht === 'thingiverse') b.hidden = !mitThingiverse;
  b.addEventListener('click', () => geheZu(b.dataset.ansicht));
}
$('thingiverse-hinweis').hidden = !mitThingiverse;
$('a-neu').onclick = () => {
  if (!teile.length || !confirm('Alle Teile aus dem Slicer entfernen?')) return;
  for (const t of [...teile]) entferneAusSzene(t);
  plattenZahl = 1; aktuell = 0;
  vorschauZeigen(false); $('vorschau').hidden = true; letzteId = null; vorschauGueltig = false; sendenSperren(true);
  festhalten(); aktualisiere(); geheZu('hochladen');
};

let bereit = false, merkeTimer = null;
const gesichert = new Set();
function merkeEntwurf() {
  if (!bereit) return;
  clearTimeout(merkeTimer);
  merkeTimer = setTimeout(async () => {
    try {
      if (!teile.length) { gesichert.clear(); await entwurfLoeschen(); return; }
      const namen = [...new Set(teile.map(t => t.datei))];
      for (const n of namen) if (!gesichert.has(n) && quellen.get(n)) { await quelleSpeichern(n, quellen.get(n)); gesichert.add(n); }
      await metaSpeichern(entwurfMeta(namen), namen);
    } catch { /* kein Speicher frei oder gesperrt: der Entwurf bleibt dann nur in dieser Sitzung */ }
  }, 700);
}
const entwurfMeta = namen => ({
  v: 2, zeit: Date.now(), dateien: namen, platten: plattenZahl,
  teile: teile.map(t => ({ platte: t.platte, datei: t.datei, dateiNr: t.dateiNr, name: t.name, farben: t.farben, bemalung: t.bemalung, pos: t.mesh.position.toArray(), quat: t.mesh.quaternion.toArray(), skala: t.mesh.scale.toArray() })),
  einstellungen: { ...einstellungen(), material: $('s-material').value },
  bauplaene: Object.fromEntries(namen.filter(n => bauplaene.has(n)).map(n => [n, bauplaene.get(n)])),
  quellenInfo: Object.fromEntries(namen.filter(n => quellenInfo.has(n)).map(n => [n, quellenInfo.get(n)])),
});
function einstellungenSetzen(e) {
  const setze = (id, v) => { const f = $(id); if (v == null || !f) return; if (f.tagName === 'SELECT' && ![...f.options].some(o => o.value === String(v))) return; f.value = String(v); };
  setze('s-material', e.material); $('s-material').dispatchEvent(new Event('change'));
  setze('s-filament', e.filament); $('s-filament').dispatchEvent(new Event('change'));
  setze('s-qualitaet', e.qualitaet); setze('s-fuellung', e.fuellung); setze('s-waende', e.waende); setze('s-stuetzen', e.stuetzen); setze('s-rand', e.rand);
  if (typeof e.stuetzen_nur_platte === 'boolean') $('s-platte').checked = e.stuetzen_nur_platte;
  if (Number.isInteger(e.menge)) $('s-menge').value = Math.max(1, Math.min(20, e.menge));
  $('s-stuetzen').onchange();
}
const farbenPruefen = (a, t) => Array.isArray(a) && a.length === t.koerper.length && a.every(f => f === null || (typeof f === 'string' && f.length < 100)) ? [...a] : null;
function bemalungPruefen(farben, dreiecke, t) {
  if (!Array.isArray(farben) || !farben.length || farben.length > MAX_MALFARBEN || !farben.every(f => typeof f === 'string' && f.length < 100)) return null;
  if (!(dreiecke instanceof Uint8Array) || dreiecke.length !== t.geom.attributes.position.count / 3 || dreiecke.some(c => c > farben.length)) return null;
  return aufraeumen(farben, dreiecke);
}
const zahlen = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
async function entwurfWiederherstellen({ meta, quellen: q }) {
  const roh = new Map();
  for (const [name, buf] of q) {
    const endung = name.toLowerCase().split('.').pop();
    roh.set(name, endung === 'stl' ? ladeSTL(buf) : lade3MF(buf));
    quellen.set(name, buf); gesichert.add(name);
  }
  for (const x of meta.teile.slice(0, 500)) {
    const e = roh.get(x.datei)?.[x.dateiNr];
    if (!e || !zahlen(x.pos, 3) || !zahlen(x.quat, 4) || !zahlen(x.skala, 3)) continue;
    const t = neuesTeil(e.geom.clone(), String(x.name).slice(0, 200), x.datei, x.dateiNr, null);
    t.platte = Number.isInteger(x.platte) && x.platte >= 0 && x.platte < MAX_PLATTEN ? x.platte : 0;
    t.mesh.position.fromArray(x.pos); t.mesh.quaternion.fromArray(x.quat); t.mesh.scale.fromArray(x.skala);
    t.mesh.updateMatrixWorld(true);
    t.farben = farbenPruefen(x.farben, t);
    let dreiecke = x.bemalung?.dreiecke;
    if (!dreiecke && typeof x.bemalung?.daten === 'string') { try { dreiecke = entpacken(x.bemalung.daten, t.geom.attributes.position.count / 3); } catch {} }
    t.bemalung = bemalungPruefen(x.bemalung?.farben, dreiecke, t);
    fuegeHinzu(t);
  }
  plattenZahl = Number.isInteger(meta.platten) && meta.platten >= 1 && meta.platten <= MAX_PLATTEN ? meta.platten : 1;
  plattenAnpassen(); aktuell = 0; zeigePlatte();
  for (const [n, p] of Object.entries(meta.bauplaene || {})) if (q.has(n) && p?.felder && (KNOPF[p.gen] || (p.gen === 'cad' && Array.isArray(p.cad?.schritte)))) bauplaene.set(n, p);
  const text = v => typeof v === 'string' ? v.slice(0, 500) : '';
  for (const [n, k] of Object.entries(meta.quellenInfo || {})) {
    if (q.has(n) && k && typeof k.token === 'string' && /^https:\/\/www\.thingiverse\.com\//.test(k.url)) {
      quellenInfo.set(n, { token: k.token.slice(0, 2000), name: text(k.name), urheber: text(k.urheber), lizenz: text(k.lizenz), url: k.url.slice(0, 200), datei: text(k.datei) });
    }
  }
  einstellungenSetzen(meta.einstellungen || {});
}


const vorlage = t => ({ geom: t.geom, name: t.name, datei: t.datei, dateiNr: t.dateiNr, ursprung: t.ursprung, mitte: t.mitte, farben: t.farben?.slice() ?? null, bemalung: t.bemalung,
  pos: t.mesh.position.clone(), quat: t.mesh.quaternion.clone(), skala: t.mesh.scale.clone() });
let ablage = null;
function klonen(v, n, platte) {
  const frei = MAX_TEILE - teile.length, meldungen = [];
  if (n > frei) { meldungen.push([`Mehr als ${MAX_TEILE} Teile gehen nicht in einen Auftrag.`, 'fehler']); n = frei; }
  if (n > 0 && !teile.some(t => t.datei === v.datei) && new Set(teile.map(t => t.datei)).size >= MAX_DATEIEN) { meldungen.push([`Mehr als ${MAX_DATEIEN} verschiedene Dateien gehen nicht in einen Auftrag.`, 'fehler']); n = 0; }
  let letzte = null, fehlt = false;
  for (let i = 0; i < n; i++) {
    const k = neuesTeil(v.geom.clone(), v.name, v.datei, v.dateiNr, v.ursprung);
    k.mesh.position.copy(v.pos); k.mesh.quaternion.copy(v.quat); k.mesh.scale.copy(v.skala);
    k.mitte = v.mitte; k.platte = platte; k.farben = v.farben?.slice() ?? null; k.bemalung = v.bemalung;
    fuegeHinzu(k);
    if (!platzFinden(k)) fehlt = true;
    letzte = k;
  }
  if (fehlt) meldungen.push([`Nicht alle Kopien finden auf ${MAX_PLATTEN} Platten Platz.`, 'fehler']);
  if (letzte) { waehle(letzte); festhalten(); aktualisiere(); }
  if (meldungen.length) zeigeHinweise(meldungen);
}
function kopieren(n) { if (gewaehlt) klonen(vorlage(gewaehlt), n, gewaehlt.platte); }
function merken() { if (gewaehlt) ablage = vorlage(gewaehlt); }
function einfuegen() { if (ablage) klonen(ablage, 1, aktuell); }
function entfernen() {
  const t = gewaehlt; if (!t) return;
  entferneAusSzene(t); festhalten(); aktualisiere();
}
function drehen90(achse) {
  const t = gewaehlt; if (!t) return;
  const c = bboxVon(t).getCenter(new THREE.Vector3());
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(+(achse === 'x'), +(achse === 'y'), +(achse === 'z')), Math.PI / 2);
  t.mesh.quaternion.premultiply(q); t.mesh.updateMatrixWorld(true);
  aufPlatteSetzen(t); mitteSetzen(t, c.x, c.y); reinSchieben(t);
  festhalten(); aktualisiere();
}
function ausrichtenNachGroesse(achseWelt, wert) {
  const t = gewaehlt; if (!t || !(wert > 0)) return;
  const s = bboxVon(t).getSize(new THREE.Vector3()), c = bboxVon(t).getCenter(new THREE.Vector3());
  const faktor = wert / s.getComponent(achseWelt);
  if ($('g-prop').checked) t.mesh.scale.multiplyScalar(faktor);
  else {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(t.mesh.quaternion).elements;
    let best = 0, bw = 0;
    for (let i = 0; i < 3; i++) { const v = Math.abs(m[i * 4 + achseWelt]); if (v > bw) { bw = v; best = i; } }
    if (bw < 0.999) { zeigeHinweise([['Nicht proportional geht nur bei geraden Teilen (in 90°-Schritten gedreht).', '']]); return; }
    const sk = t.mesh.scale.toArray(); sk[best] *= faktor; t.mesh.scale.fromArray(sk);
  }
  t.mesh.updateMatrixWorld(true); aufPlatteSetzen(t); mitteSetzen(t, c.x, c.y); reinSchieben(t);
  festhalten(); aktualisiere();
}
$('w-move').onclick = () => setzeModus('translate');
$('w-rotate').onclick = () => setzeModus('rotate');
$('w-scale').onclick = () => setzeModus('scale');
$('w-undo').onclick = rueckgaengig; $('w-redo').onclick = wiederholen;
$('w-ansicht').onclick = ansichtZuruecksetzen;
$('w-verteilen').onclick = aufPlattenVerteilen;
$('a-platte').onchange = () => { if (gewaehlt) aufPlatteVerschieben(gewaehlt, $('a-platte').value); };
$('w-anordnen').onclick = () => { if (!teile.length) return; if (!anordnen()) zeigeHinweise([['Nicht alles passt auf die Platte.', 'fehler']]); festhalten(); aktualisiere(); };
$('w-ueberhang').onclick = e => { ueberhangAn = !ueberhangAn; e.currentTarget.setAttribute('aria-pressed', ueberhangAn); aktualisiere(true); };
$('w-flaeche').onclick = e => {
  malen(false);
  flaechenModus = !flaechenModus; e.currentTarget.setAttribute('aria-pressed', flaechenModus);
  canvas.style.cursor = flaechenModus ? 'crosshair' : '';
  if (flaechenModus) zeigeHinweise([['Klicke die Fläche an, die unten liegen soll.', 'ok']]); else aktualisiere(true);
};
$('a-kopie').onclick = () => kopieren(Math.max(1, Math.min(50, +$('a-anzahl').value || 1)));
$('a-weg').onclick = entfernen;
$('a-boden').onclick = () => { if (gewaehlt) { aufPlatteSetzen(gewaehlt); festhalten(); aktualisiere(); } };
document.querySelectorAll('[data-dreh]').forEach(b => b.onclick = () => drehen90(b.dataset.dreh));
$('d-los').onclick = () => {
  const t = gewaehlt, w = +$('d-z').value; if (!t || !w) return;
  const c = bboxVon(t).getCenter(new THREE.Vector3());
  t.mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), w * Math.PI / 180));
  t.mesh.updateMatrixWorld(true); mitteSetzen(t, c.x, c.y); reinSchieben(t); festhalten(); aktualisiere();
};
for (const [id, achse] of [['g-x', 0], ['g-y', 1], ['g-z', 2]]) $(id).onchange = () => ausrichtenNachGroesse(achse, +$(id).value);
$('g-pro').onchange = () => {
  const t = gewaehlt, p = +$('g-pro').value; if (!t || !(p > 0)) return;
  const c = bboxVon(t).getCenter(new THREE.Vector3());
  t.mesh.scale.setScalar(p / 100); t.mesh.updateMatrixWorld(true); aufPlatteSetzen(t); mitteSetzen(t, c.x, c.y); reinSchieben(t);
  festhalten(); aktualisiere();
};
for (const [id, achse] of [['p-x', 'x'], ['p-y', 'y']]) $(id).onchange = () => {
  const t = gewaehlt; if (!t) return;
  const c = bboxVon(t).getCenter(new THREE.Vector3());
  mitteSetzen(t, achse === 'x' ? +$(id).value : c.x, achse === 'y' ? +$(id).value : c.y);
  festhalten(); aktualisiere();
};
$('s-stuetzen').onchange = () => { $('s-platte-zeile').style.display = $('s-stuetzen').value === 'aus' ? 'none' : ''; };
$('s-stuetzen').onchange();

addEventListener('keydown', e => {
  if (ansichtName !== 'slicer' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? wiederholen() : rueckgaengig(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); entfernen(); }
  else if (e.key === 'w') setzeModus('translate');
  else if (e.key === 'e') setzeModus('rotate');
  else if (e.key === 'r') setzeModus('scale');
  else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); kopieren(1); }
  else if (mod && e.key.toLowerCase() === 'c' && gewaehlt && !String(getSelection())) { e.preventDefault(); merken(); }
  else if (mod && e.key.toLowerCase() === 'v' && ablage) { e.preventDefault(); einfuegen(); }
  else if (e.key === 'f' && !mod) malen(!malModus);
  else if (e.key === 'Escape') { if (malModus) malen(false); else if (flaechenModus) $('w-flaeche').click(); else waehle(null); }
});

const menue = document.createElement('div');
menue.id = 'kontext'; menue.hidden = true; menue.setAttribute('role', 'menu');
document.body.append(menue);
let menueOrt = [0, 0];
function menueSchliessen() { menue.hidden = true; }
addEventListener('pointerdown', e => { if (!menue.hidden && !menue.contains(e.target)) menueSchliessen(); }, true);
addEventListener('keydown', e => { if (!menue.hidden && e.key === 'Escape') { e.stopPropagation(); menueSchliessen(); } }, true);
addEventListener('hashchange', menueSchliessen);
addEventListener('resize', menueSchliessen);
menue.addEventListener('contextmenu', e => e.preventDefault());
function menueZeigen(eintraege) {
  menue.replaceChildren(...eintraege.map(x => {
    if (!x) return document.createElement('hr');
    const b = Object.assign(document.createElement('button'), { type: 'button', disabled: !!x.aus, className: (x.gefahr ? 'gefahr ' : '') + (x.aktiv ? 'aktiv' : '') });
    b.setAttribute('role', 'menuitem');
    if (x.farbe) { const i = document.createElement('i'); i.className = 'farbfeld'; i.style.background = x.farbe; b.append(i); }
    b.append(Object.assign(document.createElement('span'), { textContent: x.text }));
    if (x.zurueck) x.weiter = true;
    else if (x.taste || x.weiter) b.append(Object.assign(document.createElement('small'), { textContent: x.weiter ? '›' : x.taste }));
    b.onclick = () => { if (!x.weiter) menueSchliessen(); x.los(); };
    return b;
  }));
  menue.hidden = false;
  const [x, y] = menueOrt;
  menue.style.left = Math.max(8, Math.min(x, innerWidth - menue.offsetWidth - 8)) + 'px';
  menue.style.top = Math.max(8, Math.min(y, innerHeight - menue.offsetHeight - 8)) + 'px';
}
const zurueck = los => [{ text: '‹ Zurück', zurueck: true, los }, null];
function menueOeffnen(x, y, t) { menueOrt = [x, y]; t ? menueTeil(t) : menueLeer(); }
function menueLeer() {
  menueZeigen([
    { text: 'Einfügen', taste: MOD + 'V', aus: !ablage, los: einfuegen },
    { text: 'Platte anordnen', aus: !aufPlatte(aktuell).length, los: () => $('w-anordnen').click() },
  ]);
}
function menueTeil(t) {
  menueZeigen([
    ...(bauplaene.has(t.datei) ? [{ text: 'Bearbeiten', los: () => bearbeiten(t) }, null] : []),
    { text: 'Duplizieren', taste: MOD + 'D', los: () => kopieren(1) },
    { text: 'Kopieren', taste: MOD + 'C', los: merken },
    { text: 'Einfügen', taste: MOD + 'V', aus: !ablage, los: einfuegen },
    null,
    { text: 'Filament ändern', weiter: true, los: () => t.koerper.length > 1 ? menueKoerper(t) : menueFilament(t, 0, () => menueTeil(t)) },
    { text: 'Flächen bemalen', taste: 'F', los: () => malen(true) },
    ...(t.bemalung ? [{ text: 'Bemalung entfernen', los: () => { t.bemalung = null; festhalten(); aktualisiere(); } }] : []),
    { text: 'Auf andere Platte', weiter: true, los: () => menuePlatte(t) },
    { text: 'Auf die Platte setzen', los: () => $('a-boden').click() },
    null,
    { text: 'Löschen', taste: 'Entf', gefahr: true, los: entfernen },
  ]);
}
function menueKoerper(t) {
  const farben = farbenVon(t);
  menueZeigen([...zurueck(() => menueTeil(t)),
    ...t.koerper.map((k, i) => ({ text: k.name, farbe: filamentVon(farben[i])?.farbe, weiter: true, los: () => menueFilament(t, i, () => menueKoerper(t)) })),
    null, { text: 'Alle zusammen', weiter: true, los: () => menueFilament(t, null, () => menueKoerper(t)) }]);
}
function menueFilament(t, i, davor) {
  const setze = id => {
    const farben = t.farben ?? t.koerper.map(() => null);
    farben.forEach((_, k) => { if (i === null || i === k) farben[k] = id; });
    t.farben = farben.every(f => !f) ? null : farben;
    festhalten(); aktualisiere();
  };
  const jetzt = i === null ? undefined : (t.farben?.[i] ? imMaterial(t.farben[i]) : null);
  const standard = filamentVon($('s-filament').value);
  menueZeigen([...zurueck(davor),
    { text: `Grundfarbe (${standard?.name ?? '–'})`, farbe: standard?.farbe, aktiv: jetzt === null, los: () => setze(null) },
    ...filamente.filter(f => (f.material || 'PLA') === $('s-material').value).map(f => ({ text: f.name, farbe: f.farbe, aktiv: jetzt === f.id, los: () => setze(f.id) }))]);
}
function menuePlatte(t) {
  menueZeigen([...zurueck(() => menueTeil(t)),
    ...Array.from({ length: plattenZahl }, (_, k) => ({ text: `Platte ${k + 1}`, aktiv: k === t.platte, aus: k === t.platte, los: () => aufPlatteVerschieben(t, k) })),
    ...(plattenZahl < MAX_PLATTEN ? [{ text: 'Neue Platte', los: () => aufPlatteVerschieben(t, 'neu') }] : [])]);
}
const MOD = /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘' : 'Strg+';

let malFarbeId = null, strich = null;
function malFarbenZeigen() {
  const liste = filamente.filter(f => (f.material || 'PLA') === $('s-material').value);
  if (malFarbeId !== null) malFarbeId = imMaterial(malFarbeId);
  const knopf = (id, name, farbe) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', title: name });
    if (farbe) { const i = Object.assign(document.createElement('i'), { className: 'farbfeld' }); i.style.background = farbe; b.append(i); }
    b.append(Object.assign(document.createElement('span'), { textContent: name, className: farbe ? 'm-name' : '' }));
    b.setAttribute('aria-label', name);
    b.setAttribute('aria-pressed', id === malFarbeId);
    b.onclick = () => { malFarbeId = id; malFarbenZeigen(); };
    return b;
  };
  $('m-farben').replaceChildren(...liste.map(f => knopf(f.id, f.name, f.farbe)), knopf(null, 'Radiergummi'));
}
function malen(an) {
  if (an === malModus || (an && (vorschauAn || einfach))) return;
  if (an && flaechenModus) $('w-flaeche').click();
  strichEnde();
  malModus = an;
  $('malen').hidden = !an;
  $('w-malen').setAttribute('aria-pressed', an);
  canvas.style.cursor = an ? 'crosshair' : '';
  if (an) {
    transform.detach();
    const standard = $('s-filament').value;
    malFarbeId ??= filamente.find(f => (f.material || 'PLA') === $('s-material').value && f.id !== standard)?.id ?? null;
    malFarbenZeigen();
  } else if (gewaehlt) waehle(gewaehlt);
}
$('w-malen').onclick = () => malen(!malModus);
$('m-fertig').onclick = () => malen(false);
for (const [id, pinselAn] of [['m-flaeche', false], ['m-pinsel', true]]) $(id).onclick = () => {
  $('m-flaeche').setAttribute('aria-pressed', !pinselAn); $('m-pinsel').setAttribute('aria-pressed', pinselAn);
  $('m-kante-box').hidden = pinselAn; $('m-groesse-box').hidden = !pinselAn;
};
$('m-kante').oninput = e => { $('m-kante-wert').textContent = e.target.value + '°'; };
$('m-groesse').oninput = e => { $('m-groesse-wert').textContent = e.target.value + ' mm'; };
$('s-material').addEventListener('change', () => { if (malModus) malFarbenZeigen(); });
addEventListener('hashchange', () => malen(false));
function strichAnfangen(t) {
  if (gewaehlt !== t) waehle(t);
  let farben = t.bemalung?.farben.slice() ?? [], dreiecke = t.bemalung?.dreiecke.slice() ?? new Uint8Array(t.geom.attributes.position.count / 3);
  let wert = 0;
  if (malFarbeId !== null) {
    wert = farben.findIndex(f => imMaterial(f) === malFarbeId) + 1;
    if (!wert) {
      if (farben.length >= MAX_MALFARBEN) { zeigeHinweise([[`Ein Teil kann mit höchstens ${MAX_MALFARBEN} Farben bemalt werden.`, 'fehler']]); return false; }
      wert = farben.push(malFarbeId);
    }
  }
  malAttribut(t, dreiecke);
  [].concat(t.mesh.material).forEach(m => palette(t, m, farben));
  strich = { teil: t, farben, dreiecke, wert, geaendert: false };
  return true;
}
function malenAuf(liste) {
  const a = strich.teil.geom.attributes.mal;
  for (const i of liste) {
    if (strich.dreiecke[i] === strich.wert) continue;
    strich.dreiecke[i] = strich.wert; strich.geaendert = true;
    a.array.fill(strich.wert, i * 3, i * 3 + 3);
  }
  a.needsUpdate = true;
}
function pinselAuf(treffer) {
  const t = strich.teil;
  if (treffer?.object !== t.mesh) return;
  malenAuf(pinsel(netz(t.geom, t.koerper), t.geom, treffer.faceIndex, treffer.point, t.mesh.matrixWorld.elements, +$('m-groesse').value));
}
function strichBeginnen(e) {
  strahlAuf(e);
  const treffer = modellUnter();
  if (!treffer || !strichAnfangen(treffer.object.userData.teil)) return;
  orbit.enabled = false;
  strich.pinsel = true; strich.x = e.clientX; strich.y = e.clientY;
  pinselAuf(treffer);
}
function strichEnde() {
  if (!strich) return false;
  const s = strich;
  strich = null; orbit.enabled = true;
  if (s.geaendert) s.teil.bemalung = aufraeumen(s.farben, s.dreiecke);
  s.teil.gezeigt = undefined;
  if (s.geaendert) festhalten();
  aktualisiere();
  return true;
}
canvas.addEventListener('pointermove', e => {
  if (!strich?.pinsel || !e.isPrimary) return;
  const dreiecke = aufPlatte(aktuell).reduce((s, t) => s + t.geom.attributes.position.count / 3, 0);
  const dx = e.clientX - strich.x, dy = e.clientY - strich.y;
  const n = Math.max(1, Math.min(12, Math.floor(600_000 / dreiecke), Math.ceil(Math.hypot(dx, dy) / 5)));
  for (let i = 1; i <= n; i++) {
    strahlAuf({ clientX: strich.x + dx * i / n, clientY: strich.y + dy * i / n });
    pinselAuf(modellUnter());
  }
  strich.x = e.clientX; strich.y = e.clientY;
});

const ray = new THREE.Raycaster(), zeiger = new THREE.Vector2();
let runter = null;
let zug = null;
function strahlAuf(e) {
  const r = canvas.getBoundingClientRect();
  zeiger.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(zeiger, camera);
}
const modellUnter = () => ray.intersectObjects(aufPlatte(aktuell).map(t => t.mesh), false)[0];
function zugEnde() {
  if (!zug) return false;
  const bewegt = zug.bewegt;
  zug = null; orbit.enabled = true; canvas.style.cursor = flaechenModus ? 'crosshair' : '';
  if (bewegt) { festhalten(); aktualisiere(); }
  return bewegt;
}
let langDruck = 0;
const langDruckAus = () => { clearTimeout(langDruck); langDruck = 0; };
function menueBei(x, y) {
  if (flaechenModus || malModus || vorschauAn) return;
  strahlAuf({ clientX: x, clientY: y });
  const t = modellUnter()?.object.userData.teil ?? null;
  if (t) waehle(t);
  menueOeffnen(x, y, t);
}
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointermove', e => { if (langDruck && runter && Math.hypot(e.clientX - runter.x, e.clientY - runter.y) > 8) langDruckAus(); });
canvas.addEventListener('pointerdown', e => {
  runter = { x: e.clientX, y: e.clientY, achse: transform.axis };
  langDruckAus();
  if (e.pointerType === 'touch' && e.isPrimary) {
    const x = e.clientX, y = e.clientY;
    langDruck = setTimeout(() => { langDruck = 0; zugEnde(); runter = null; menueBei(x, y); }, 550);
  }
  if (!e.isPrimary) { zugEnde(); strichEnde(); return; }
  if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || flaechenModus || vorschauAn || transform.dragging || transform.axis) return;
  if (malModus) { if ($('m-pinsel').getAttribute('aria-pressed') === 'true') strichBeginnen(e); return; }
  strahlAuf(e);
  const treffer = modellUnter();
  if (!treffer) return;
  const ebene = new THREE.Plane(new THREE.Vector3(0, 0, 1), -treffer.point.z);
  zug = { teil: treffer.object.userData.teil, ebene, start: treffer.point.clone(), pos: treffer.object.position.clone(), x: e.clientX, y: e.clientY, bewegt: false };
  orbit.enabled = false;
});
canvas.addEventListener('pointermove', e => {
  if (!zug || !e.isPrimary) return;
  if (!zug.bewegt) {
    if (Math.hypot(e.clientX - zug.x, e.clientY - zug.y) <= 4) return;
    zug.bewegt = true; canvas.style.cursor = 'grabbing';
    if (gewaehlt !== zug.teil) waehle(zug.teil);
  }
  strahlAuf(e);
  const p = ray.ray.intersectPlane(zug.ebene, new THREE.Vector3());
  if (!p) return;
  zug.teil.mesh.position.set(zug.pos.x + p.x - zug.start.x, zug.pos.y + p.y - zug.start.y, zug.pos.z);
  zug.teil.mesh.updateMatrixWorld(true);
  aktualisiere(true);
});
canvas.addEventListener('pointercancel', () => { langDruckAus(); zugEnde(); strichEnde(); runter = null; });
canvas.addEventListener('pointerup', e => {
  langDruckAus();
  if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
    const still = runter && Math.hypot(e.clientX - runter.x, e.clientY - runter.y) <= 5;
    zugEnde(); runter = null;
    if (still) menueBei(e.clientX, e.clientY);
    return;
  }
  if (strichEnde() || zugEnde()) { runter = null; return; }
  if (!runter || transform.dragging || runter.achse) { runter = null; return; }
  if (Math.hypot(e.clientX - runter.x, e.clientY - runter.y) > 5) { runter = null; return; }
  runter = null;
  strahlAuf(e);
  const treffer = modellUnter();
  if (malModus) {
    if (treffer && e.button === 0 && $('m-flaeche').getAttribute('aria-pressed') === 'true' && strichAnfangen(treffer.object.userData.teil)) {
      const t = strich.teil;
      malenAuf(fuellen(netz(t.geom, t.koerper), treffer.faceIndex, +$('m-kante').value));
      strichEnde();
    }
    return;
  }
  if (flaechenModus) {
    if (!treffer) return;
    const t = treffer.object.userData.teil, g = t.geom.attributes.position, i = treffer.faceIndex * 3;
    const a = new THREE.Vector3().fromBufferAttribute(g, i), b = new THREE.Vector3().fromBufferAttribute(g, i + 1), c = new THREE.Vector3().fromBufferAttribute(g, i + 2);
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize()
      .transformDirection(t.mesh.matrixWorld);
    if (n.dot(ray.ray.direction) > 0) n.negate();
    const c0 = bboxVon(t).getCenter(new THREE.Vector3());
    t.mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, -1)));
    t.mesh.updateMatrixWorld(true); aufPlatteSetzen(t); mitteSetzen(t, c0.x, c0.y); reinSchieben(t);
    waehle(t); festhalten();
    $('w-flaeche').click();
    return;
  }
  waehle(treffer ? treffer.object.userData.teil : null);
});
let skalaStart = null;
transform.addEventListener('mouseDown', () => { if (gewaehlt) skalaStart = gewaehlt.mesh.scale.clone(); });
transform.addEventListener('objectChange', () => {
  const t = gewaehlt; if (!t) return;
  if (modus === 'scale' && skalaStart && $('g-prop').checked) {
    const gezogen = ['x', 'y', 'z'].filter(a => (transform.axis || '').includes(a.toUpperCase()));
    if (gezogen.length) {
      const f = Math.max(0.02, Math.abs(gezogen.reduce((s, a) => s + t.mesh.scale[a] / skalaStart[a], 0) / gezogen.length));
      t.mesh.scale.copy(skalaStart).multiplyScalar(f);
      t.mesh.updateMatrixWorld(true);
    }
  }
  if (modus !== 'translate') aufPlatteSetzen(t); else { t.mesh.position.z += 0; aufPlatteSetzen(t); }
  aktualisiere(true);
});
transform.addEventListener('mouseUp', () => { if (gewaehlt) { if (modus !== 'translate') reinSchieben(gewaehlt); festhalten(); aktualisiere(); } });

const QUALITAET = { entwurf: { schicht: 0.20, profil: '0.20mm Standard' }, standard: { schicht: 0.16, profil: '0.16mm Standard' }, fein: { schicht: 0.12, profil: '0.12mm High Quality' } };
function einstellungen() {
  return {
    qualitaet: $('s-qualitaet').value,
    filament: $('s-filament').value,
    fuellung: +$('s-fuellung').value,
    waende: +$('s-waende').value,
    stuetzen: $('s-stuetzen').value,
    stuetzen_nur_platte: $('s-stuetzen').value === 'aus' ? null : $('s-platte').checked,
    rand: $('s-rand').value,
    menge: Math.max(1, Math.min(20, +$('s-menge').value || 1)),
  };
}
export function auftrag() {
  const belegt = [...new Set(teile.map(t => t.platte))].sort((a, b) => a - b);
  const nr = p => belegt.indexOf(p);
  return {
    version: belegt.length > 1 ? 2 : 1,
    ...(belegt.length > 1 ? { platten: belegt.length } : {}),
    bauraum: [PLATTE.x, PLATTE.y, PLATTE.z],
    teile: teile.map(t => {
      t.mesh.updateMatrixWorld(true);
      const m = t.mesh.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(-t.mitte.x, -t.mitte.y, -t.mitte.z));
      return { datei: t.datei, teil_in_datei: t.dateiNr, name: t.name, ...(belegt.length > 1 ? { platte: nr(t.platte) } : {}), ...(t.farben ? { filamente: farbenVon(t) } : {}), ...(materialWunsch(t) ? { datei_material: materialWunsch(t) } : {}), ...(t.bemalung ? { bemalung: { filamente: t.bemalung.farben.map(imMaterial), daten: packen(t.bemalung.dreiecke) } } : {}), matrix: m.elements.map(v => Math.round(v * 1e6) / 1e6) };
    }),
    dateien: [...new Set(teile.map(t => t.datei))].map(n => ({ name: n, bytes: quellen.get(n)?.byteLength ?? 0 })),
    einstellungen: einstellungen(),
  };
}
const EIGENE = ['s-qualitaet', 's-fuellung', 's-waende', 's-stuetzen', 's-platte', 's-rand'];
let einfach = false, profiWerte = null;
const wert = id => id === 's-platte' ? $(id).checked : $(id).value;
const setzeWert = (id, v) => { if (id === 's-platte') $(id).checked = v; else $(id).value = v; };

function vorgabenEinfach() {
  const stabil = $('e-stabil').value === 'stabil';
  const wackelig = teile.some(t => { const s = groesse(t); return s.z > 3 * Math.min(s.x, s.y); });
  for (const [id, v] of [['s-qualitaet', 'standard'], ['s-fuellung', stabil ? '30' : '15'], ['s-waende', stabil ? '4' : '3'], ['s-stuetzen', 'baum'], ['s-platte', false], ['s-rand', wackelig ? 'brim5' : 'keiner']]) setzeWert(id, v);
  $('s-stuetzen').onchange();
}
function modusSetzen(neu, merken = true) {
  $('mo-einfach').setAttribute('aria-pressed', String(neu));
  $('mo-profi').setAttribute('aria-pressed', String(!neu));
  if (neu === einfach) return;
  einfach = neu;
  document.body.classList.toggle('modus-einfach', einfach);
  $('berechnen').textContent = einfach ? 'Berechnen' : 'Berechnen';
  if (einfach) {
    profiWerte = EIGENE.map(wert);
    $('e-stabil').value = +$('s-fuellung').value >= 30 ? 'stabil' : 'normal';
    malen(false); transform.detach(); vorgabenEinfach();
  } else {
    profiWerte?.forEach((v, i) => setzeWert(EIGENE[i], v));
    $('s-stuetzen').onchange();
    if (gewaehlt && !vorschauAn) waehle(gewaehlt);
  }
  if (merken) { try { localStorage.setItem('druck3d-modus', einfach ? 'einfach' : 'profi'); } catch {} merkeEntwurf(); }
  if (teile.length) markiereAlt();
  aktualisiere();
}
function modellZeigen() {
  if (!vorschauAn) return;
  vorschauZeigen(false);
  if (gespeicherteKamera) { camera.position.copy(gespeicherteKamera.p); orbit.target.copy(gespeicherteKamera.t); orbit.update(); }
}
function einfachZeigen(st) {
  $('auswahl').classList.toggle('einfarbig', !gewaehlt || gewaehlt.koerper.length < 2);
  const liste = teile.map(t => groesse(t)), gross = liste.reduce((a, s) => Math.max(s.x, s.y, s.z) > Math.max(a.x, a.y, a.z) ? s : a, liste[0]);
  const prozent = teile.length ? Math.round(teile[0].mesh.scale.x * 100) : 100;
  if (document.activeElement !== $('e-groesse')) $('e-groesse').value = prozent;
  $('e-groesse').disabled = !teile.length;
  $('e-groesse-wert').textContent = `${prozent} %`;
  $('e-masse').textContent = gross ? `${teile.length > 1 ? 'Grösstes Teil' : 'Grösse'}: ${fmt(gross.x, 0)} × ${fmt(gross.y, 0)} × ${fmt(gross.z, 0)} mm` : '';
  const zuGross = teile.some(t => { const s = groesse(t); return s.x > PLATTE.x || s.y > PLATTE.y || s.z > PLATTE.z; });
  const winzig = gross && Math.max(gross.x, gross.y, gross.z) < 5;
  $('e-rat').hidden = !zuGross && !winzig;
  $('e-rat-text').textContent = zuGross ? 'So gross kann der Drucker nicht drucken.' : 'Das Modell ist nur wenige Millimeter gross, vermutlich ist es in Zoll gezeichnet.';
  $('e-rat-knopf').textContent = zuGross ? 'Verkleinern, damit es passt' : 'Auf Millimeter umrechnen';
  $('e-rat-knopf').onclick = () => skaliere(zuGross ? Math.min(...teile.map(t => { const s = groesse(t); return Math.min(PLATTE.x / s.x, PLATTE.y / s.y, PLATTE.z / s.z); })) * 0.98 : 25.4);
  $('e-ansehen').hidden = !vorschauGueltig || vorschauAn;
}
function skaliere(faktor) {
  if (!teile.length || !(faktor > 0)) return;
  modellZeigen();
  for (const t of teile) { t.mesh.scale.multiplyScalar(faktor); t.mesh.updateMatrixWorld(true); aufPlatteSetzen(t); }
  if (teile.length > 1) return aufPlattenVerteilen();
  mitteSetzen(teile[0], PLATTE.x / 2, PLATTE.y / 2); waehle(teile[0]);
  festhalten(); aktualisiere();
}
$('mo-einfach').onclick = () => modusSetzen(true);
$('mo-profi').onclick = () => modusSetzen(false);
$('e-stabil').onchange = () => { modellZeigen(); vorgabenEinfach(); markiereAlt(); merkeEntwurf(); aktualisiere(); };
$('e-groesse').oninput = e => { $('e-groesse-wert').textContent = `${e.target.value} %`; };
$('e-groesse').onchange = e => { if (teile.length) skaliere(+e.target.value / 100 / teile[0].mesh.scale.x); };
$('e-legen').onclick = () => { modellZeigen(); if (!flaechenModus) $('w-flaeche').click(); };
$('e-ansehen').onclick = () => { if (!vorschauGueltig) return; gespeicherteKamera = { p: camera.position.clone(), t: orbit.target.clone() }; vorschauZeigen(true); vorschauKamera(letzteDaten); $('e-ansehen').hidden = true; };

const API = (window.DRUCK3D_API ?? new URLSearchParams(location.search).get('api') ?? '/api/druck3d').replace(/\/$/, '');
const ansicht = new Schichtansicht(scene);
const worker = new Worker('gcode-worker.js');
let letzteDaten = null, letzteId = null, vorschauAn = false, vorschauGueltig = false, rechnet = false, abspielen = null, gespeicherteKamera = null;

const dauer = s => { const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? `${h} h ${m} min` : `${m} min`; };
$('legende').replaceChildren(...ARTEN.map(([n, f]) => {
  const li = document.createElement('li'); const i = document.createElement('i');
  i.style.background = '#' + f.toString(16).padStart(6, '0'); li.append(i, n); return li;
}));

function vorschauZeigen(an) {
  if (an) malen(false);
  vorschauAn = an;
  document.body.classList.toggle('vorschau', an);
  ansicht.zeigen(an);
  zeigePlatte();
  transform.enabled = !an; transform.getHelper().visible = !an && !!gewaehlt;
  if (an) { transform.detach(); } else { stoppeAbspielen(); if (gewaehlt) waehle(gewaehlt); }
}
function markiereAlt() {
  if (!vorschauGueltig) return;
  vorschauGueltig = false; sendenSperren(true); $('e-ansehen').hidden = true;
  $('v-alt').hidden = false; $('v-kenn').classList.add('alt');
}
function stoppeAbspielen() { if (abspielen) { clearInterval(abspielen); abspielen = null; $('v-play').textContent = '▶ Abspielen'; } }
function schichtSetzen(nr) {
  const z = ansicht.setzeSchicht(nr);
  $('v-regler').value = ansicht.aktuell; $('v-nr').textContent = `${ansicht.aktuell} von ${ansicht.schichten}  (${fmt(z, 2)} mm)`;
}
$('v-regler').oninput = e => { stoppeAbspielen(); schichtSetzen(+e.target.value); };
$('v-play').onclick = () => {
  if (abspielen) return stoppeAbspielen();
  if (ansicht.aktuell >= ansicht.schichten) schichtSetzen(1);
  $('v-play').textContent = '❚❚ Anhalten';
  const schritt = Math.max(1, Math.round(ansicht.schichten / 150));
  abspielen = setInterval(() => { if (ansicht.aktuell >= ansicht.schichten) return stoppeAbspielen(); schichtSetzen(ansicht.aktuell + schritt); }, 40);
};
$('v-edit').onclick = () => { modellZeigen(); if (einfach) $('e-ansehen').hidden = !vorschauGueltig; };
for (const id of ['s-qualitaet', 's-filament', 's-fuellung', 's-waende', 's-stuetzen', 's-platte', 's-rand', 's-menge']) {
  $(id).addEventListener('change', markiereAlt); $(id).addEventListener('input', markiereAlt);
  $(id).addEventListener('change', merkeEntwurf);
  $(id).addEventListener('change', () => { if (einfach) { modellZeigen(); aktualisiere(); } });
}
$('s-material').addEventListener('change', () => { merkeEntwurf(); if (einfach) { modellZeigen(); markiereAlt(); aktualisiere(); } });

async function anfrage(url, opt = {}) {
  let r;
  if (opt.method === 'POST') opt.headers = { ...opt.headers, 'X-Werkstatt': '1' };
  try { r = await fetch(url, opt); } catch { throw new Error('Keine Verbindung zum Berechnungsdienst. Bitte versuche es gleich noch einmal.'); }
  if (!r.ok) {
    let t = ''; try { t = (await r.json()).fehler; } catch {}
    throw new Error(t || `Der Berechnungsdienst meldet einen Fehler (${r.status}).`);
  }
  return r;
}
function liesGcode(buf) {
  return new Promise((ok, nein) => {
    worker.onmessage = e => e.data.ok ? ok(e.data) : nein(new Error(e.data.fehler));
    worker.onerror = () => nein(new Error('Die Vorschau konnte nicht gelesen werden.'));
    worker.postMessage({ buf }, [buf]);
  });
}
async function gcodeLaden(id, k, mehrere) {
  const buf = await (await anfrage(`${API}/vorschau/${id}/gcode${mehrere ? `?platte=${k}` : ''}`)).arrayBuffer();
  return liesGcode(buf);
}
function vorschauKamera(d) {
  const m = ansicht.mitte();
  const b = d.bbox, gr = Math.max(b[3] - b[0], b[4] - b[1], b[5]), dist = Math.max(90, gr * 2.4);
  orbit.target.copy(m); camera.position.set(m.x, m.y - dist * .8, m.z + dist * .65); orbit.update();
}
function plattenAuswahl(erg, mehrere) {
  const wahl = $('v-platte');
  $('v-platten').hidden = !mehrere;
  if (!mehrere) { wahl.replaceChildren(); $('k-platten').replaceChildren(); return; }
  wahl.replaceChildren(...erg.platten.map((p, i) => Object.assign(document.createElement('option'), { value: i + 1, textContent: `Platte ${i + 1} von ${erg.platten.length}` })));
  $('k-platten').replaceChildren(...erg.platten.map((p, i) => Object.assign(document.createElement('li'),
    { textContent: `Platte ${i + 1}: ${dauer(p.druckzeit_s)} · ${fmt(p.filament_g, 1)} g · ${p.teile} Teil${p.teile === 1 ? '' : 'e'}` })));
}
$('v-platte').onchange = async () => {
  if (!letzteId) return;
  stoppeAbspielen(); $('status').textContent = 'Vorschau wird geladen …';
  try {
    const d = await gcodeLaden(letzteId, +$('v-platte').value, true);
    ansicht.laden(d); vorschauKamera(d); $('v-regler').max = ansicht.schichten; schichtSetzen(ansicht.schichten);
    $('status').textContent = '';
  } catch (err) { $('status').textContent = err.message; }
};
async function berechnen() {
  if (rechnet) return;
  rechnet = true; $('berechnen').disabled = true; stoppeAbspielen();
  let fehler = '';
  if (!$('s-filament').value) {
    $('status').textContent = ''; zeigeHinweise([['Im Moment ist kein Filament verfügbar. Bitte versuche es später noch einmal.', 'fehler']]);
    rechnet = false; $('berechnen').disabled = false; return;
  }
  if (einfach) vorgabenEinfach();
  const a = auftrag(), stand = JSON.stringify(a);
  const form = new FormData();
  form.append('auftrag', new Blob([JSON.stringify(a)], { type: 'application/json' }), 'auftrag.json');
  a.dateien.forEach((d, i) => form.append('datei' + i, new Blob([quellen.get(d.name)]), 'x'));
  const tokens = {};
  a.dateien.forEach((d, i) => { const t = quellenInfo.get(d.name)?.token; if (t) tokens[i] = t; });
  if (Object.keys(tokens).length) form.append('quellen', JSON.stringify(tokens));
  try {
    $('status').textContent = 'Wird übermittelt …';
    const { id } = await (await anfrage(API + '/vorschau', { method: 'POST', body: form })).json();
    letzteId = null;
    const t0 = Date.now();
    for (;;) {
      const s = await (await anfrage(`${API}/vorschau/${id}`)).json();
      if (s.status === 'fehler') throw new Error(s.fehler || 'Die Berechnung ist fehlgeschlagen.');
      if (s.status === 'fertig') { var erg = s.ergebnis; break; }
      const platteText = s.platten > 1 ? `Platte ${s.platte} von ${s.platten}, ` : '';
      $('status').textContent = s.status === 'wartend' ? `Wartet auf freie Berechnung${s.position ? ` (Platz ${s.position})` : ''} …` : `Wird berechnet … ${platteText}${Math.round((Date.now() - t0) / 1000)} s`;
      if (Date.now() - t0 > 900000) throw new Error('Die Berechnung dauert zu lange. Bitte versuche es mit weniger oder kleineren Teilen.');
      await new Promise(r => setTimeout(r, 600));
    }
    $('status').textContent = 'Vorschau wird aufgebaut …';
    const mehrere = Array.isArray(erg.platten) && erg.platten.length > 1;
    const d = await gcodeLaden(id, 1, mehrere);
    gespeicherteKamera = { p: camera.position.clone(), t: orbit.target.clone() };
    ansicht.laden(d);
    plattenAuswahl(erg, mehrere);
    $('k-zeit').textContent = dauer(erg.druckzeit_s);
    $('k-gramm').textContent = `${fmt(erg.filament_g, 1)} g`;
    $('k-schichten').textContent = erg.schichten;
    $('k-hinweis').textContent = (erg.menge > 1 ? `Zeit und Filament gelten für ${mehrere ? 'alle Platten' : 'die ganze Platte'} einmal, bei Menge ${erg.menge} ergibt es das Mehrfache. ` : '') ;
    $('vorschau').hidden = false; $('v-alt').hidden = true; $('v-kenn').classList.remove('alt');
    vorschauGueltig = true; letzteId = id; letzteDaten = d; sendenSperren(false);
    if (!einfach) vorschauKamera(d);
    $('v-regler').max = ansicht.schichten;
    schichtSetzen(ansicht.schichten);
    if (!einfach) vorschauZeigen(true);
    if (JSON.stringify(auftrag()) !== stand) markiereAlt();
    $('status').textContent = '';
    if (!einfach) $('vorschau').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (err) {
    fehler = err.message;
  } finally {
    rechnet = false; aktualisiere();
    if (fehler) $('status').textContent = fehler;
  }
}
$('berechnen').onclick = berechnen;

const mitBambuddy = !!window.DRUCK3D_BAMBUDDY;
$('senden').hidden = !mitBambuddy;
function sendenSperren(zu) { $('senden').disabled = zu; $('laden').disabled = zu; }
$('senden').onclick = async () => {
  if (!vorschauGueltig || !letzteId) return;
  $('senden').disabled = true; $('senden-status').textContent = 'Wird gesendet …';
  try {
    const r = await (await anfrage(API + '/senden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: letzteId }) })).json();
    $('senden-status').textContent = `In der Warteschlange von Bambuddy (Nummer ${r.nummern.join(', ')}). Dort startest du den Druck.`;
  } catch (e) { $('senden-status').textContent = e.message; }
  finally { $('senden').disabled = !vorschauGueltig; }
};
$('laden').onclick = async () => {
  if (!vorschauGueltig || !letzteId) return;
  const platte = $('v-platten').hidden ? 1 : +$('v-platte').value;
  $('laden').disabled = true; $('senden-status').textContent = 'Druckdatei wird erzeugt …';
  try {
    const blob = await (await anfrage(`${API}/vorschau/${letzteId}/datei?platte=${platte}`)).blob();
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `werkstatt-platte${platte}.gcode.3mf` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    $('senden-status').textContent = '';
  } catch (e) { $('senden-status').textContent = e.message; }
  finally { $('laden').disabled = !vorschauGueltig; }
};
const filamenteBereit = (window.DRUCK3D_FILAMENTE ? Promise.resolve(window.DRUCK3D_FILAMENTE) : fetch('filamente.json').then(r => r.json())).then(j => {
  const feld = $('s-filament'), mat = $('s-material');
  const liste = filamente = j.filamente;
  const reihenfolge = ['PLA', 'PETG', 'ABS', 'ASA'];
  const materialien = [...new Set(liste.map(f => f.material || 'PLA'))].sort((x, y) => reihenfolge.indexOf(x) - reihenfolge.indexOf(y));
  const opt = (value, text, title = '') => Object.assign(document.createElement('option'), { value, textContent: text, title });
  const farben = Object.fromEntries(liste.map(f => [f.id, f.farbe]));
  farbwahl(feld, id => farben[id]);
  const zeigeFarbe = () => {
    modellfarbe(farben[feld.value]);
  };
  const fuelle = () => {
    const sorten = liste.filter(f => (f.material || 'PLA') === mat.value);
    feld.replaceChildren(...sorten.map(f => opt(f.id, (f.name.startsWith(f.material || '') ? f.name.slice((f.material || '').length).replace(/^[\s·]+/, '') : f.name) || f.name)));
    if (!sorten.length) feld.append(opt('', '(zurzeit nichts verfügbar)'));
    zeigeFarbe();
    feld.dispatchEvent(new Event('change'));
  };
  mat.replaceChildren(...materialien.map(m => opt(m, m)));
  if (!materialien.length) mat.append(opt('', '–'));
  mat.addEventListener('change', fuelle);
  feld.addEventListener('change', zeigeFarbe);
  fuelle();
}).catch(() => {});

function anpassen() {
  const r = canvas.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(r.height, 1); camera.updateProjectionMatrix();
}
new ResizeObserver(anpassen).observe(canvas);
anpassen();
renderer.setAnimationLoop(() => { if ($('app').hidden) return; orbit.update(); renderer.render(scene, camera); });

window.druck3d = { camera, orbit, ansicht, berechnen, schichtSetzen, auftrag, teile: () => teile, dateienLaden, anordnen: () => { anordnen(); festhalten(); aktualisiere(); }, waehle,
  drehen90, kopieren, entfernen, rueckgaengig, wiederholen, PLATTE, ladeUndZeige, geheZu, importiere };
const bsp = new URLSearchParams(location.search).get('beispiel');
if (bsp) fetch('beispiele/' + bsp.replace(/[^\w.\-]/g, '')).then(r => r.blob()).then(b => ladeUndZeige([new File([b], bsp)]));
festhalten();
aktualisiere();
zeigeAnsicht(location.hash.slice(1));
(async () => {
  await filamenteBereit;
  let d = null, wieder = false;
  if (!bsp) { try { d = await entwurfLaden(); } catch { d = null; } }
  if (d) {
    try {
      await entwurfWiederherstellen(d);
      hist.stapel.length = 0; hist.pos = -1; festhalten();
      aktualisiere(); markiereAlt();
      wieder = teile.length > 0;
    } catch (e) { console.warn('Entwurf nicht wiederhergestellt:', e); for (const t of [...teile]) entferneAusSzene(t); entwurfLoeschen().catch(() => {}); }
  }
  bereit = true;
  let gemerkt = null; try { gemerkt = localStorage.getItem('druck3d-modus'); } catch {}
  modusSetzen(gemerkt !== 'profi', false);
  if (wieder) { zeigeHinweise([['Dein Entwurf von vorhin ist wieder da. Die Vorschau musst du neu berechnen.', 'ok']]); }
  zeigeAnsicht(location.hash.slice(1) || (wieder ? 'slicer' : 'hochladen'));
})();
