import * as THREE from './lib/three.module.min.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { kernLaden, bauen, basis, inWelt, inEbene, umriss, kinder, kantenBeschreiben, kanteFinden, angleichen, bezugsKanten, externVon, plus, minus, mal, skalar, laenge, v3 } from './kern.js';
import { loesen, messen } from './loeser.js';
import { METRISCH, naechste, mass, gewindeSchneiden, zylinder, zylinderFinden } from './gewinde.js';

const $ = id => document.getElementById(id);
const BLAU = 0x1f6feb, ORANGE = 0xf08c00;
const rund = (x, s = 0.1) => +(Math.round(x / s) * s).toFixed(3);
const zahl = t => { const x = parseFloat(String(t).replace(',', '.')); return Number.isFinite(x) ? x : null; };
const kopie = o => structuredClone(o);
const NAMEN = { skizze: ['✎', 'Skizze'], extrusion: ['⬆', 'Extrusion'], rotation: ['⟳', 'Rotation'], bohrung: ['◎', 'Bohrung'], gewinde: ['⌇', 'Gewinde'], radius: ['◜', 'Radius'], fase: ['◿', 'Fase'] };

let doc = { schritte: [], nr: 0 };
let modell = { koerper: null, fehler: new Map(), ebenen: new Map(), skizzen: new Map(), gewinde: [] };
let befehl = null;
let skizze = null;
let gewaehlteFlaeche = null;
const hist = { stapel: [], pos: -1 };

const canvas = $('bild');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const szene = new THREE.Scene();
szene.background = new THREE.Color(0xeef0f4);
const kamera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
kamera.up.set(0, 0, 1);
kamera.position.set(140, -170, 130);
const orbit = new OrbitControls(kamera, canvas);
const flach = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
let blick = { hoehe: 120, x: 0, y: 0 };
szene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
const licht = new THREE.DirectionalLight(0xffffff, 1.4);
szene.add(licht);
const raster = new THREE.GridHelper(200, 20, 0xb6bdc9, 0xd9dde4);
raster.rotation.x = Math.PI / 2;
szene.add(raster);
const gKoerper = new THREE.Group(), gBasis = new THREE.Group(), gSkizze = new THREE.Group(), gHilfe = new THREE.Group();
gBasis.visible = true;
szene.add(gKoerper, gBasis, gSkizze, gHilfe);

const leeren = g => { for (const o of [...g.children]) { g.remove(o); o.geometry?.dispose(); o.material?.dispose(); } };
const vek = p => new THREE.Vector3(...p);
const linie = (punkte, farbe, oben = false) => {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(punkte.map(vek)), new THREE.LineBasicMaterial({ color: farbe, depthTest: !oben }));
  if (oben) l.renderOrder = 5;
  return l;
};
const kantenPunkte = e => Array.from({ length: e.geomType === 'LINE' ? 2 : 33 }, (_, i, ) => v3(e.pointAt(i / (e.geomType === 'LINE' ? 1 : 32))));

function flaechenNetze(koerper, material) {
  return (koerper?.faces ?? []).map(f => {
    const m = f.mesh({ tolerance: 0.03, angularTolerance: 0.15 });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.vertices, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3));
    g.setIndex(m.triangles);
    const netz = new THREE.Mesh(g, material());
    netz.userData = { eben: f.geomType === 'PLANE', zyl: zylinder(f) };
    if (netz.userData.eben) { netz.userData.normal = v3(f.normalAt()); netz.userData.mitte = v3(f.center); }
    return netz;
  });
}
function gewindeLinie(g) {
  const P = METRISCH[g.M], quer = Math.abs(g.dir[2]) < 0.9 ? [g.dir[1], -g.dir[0], 0] : [0, g.dir[2], -g.dir[1]];
  const u = mal(quer, 1 / laenge(quer)), v = [g.dir[1] * u[2] - g.dir[2] * u[1], g.dir[2] * u[0] - g.dir[0] * u[2], g.dir[0] * u[1] - g.dir[1] * u[0]];
  const r = g.r + (g.aussen ? 0.04 : -0.04), n = Math.ceil(g.laenge / P * 32);
  return linie(Array.from({ length: n + 1 }, (_, i) => {
    const z = i / n * g.laenge, w = z / P * 2 * Math.PI;
    return plus(plus(plus(g.o, mal(g.dir, z)), mal(u, r * Math.cos(w))), mal(v, r * Math.sin(w)));
  }), 0x1a2537);
}
function koerperZeigen(koerper, gewinde = []) {
  leeren(gKoerper);
  if (!koerper) return;
  for (const g of gewinde) gKoerper.add(gewindeLinie(g));
  for (const n of flaechenNetze(koerper, () => new THREE.MeshStandardMaterial({ color: 0x9db4d6, roughness: 0.55, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide }))) gKoerper.add(n);
  for (const e of koerper.edges) gKoerper.add(linie(kantenPunkte(e), 0x33415c));
}

function groesse() {
  const { clientWidth: w, clientHeight: h } = $('buehne');
  renderer.setSize(w, h, false);
  kamera.aspect = w / h; kamera.updateProjectionMatrix();
  flachStellen();
}
function flachStellen() {
  const { clientWidth: w, clientHeight: h } = $('buehne'), hoehe = blick.hoehe, breite = hoehe * w / h;
  Object.assign(flach, { left: -breite / 2, right: breite / 2, top: hoehe / 2, bottom: -hoehe / 2 });
  flach.updateProjectionMatrix();
  if (!skizze) return;
  const mitte = inWelt(skizze.b, [blick.x, blick.y]);
  flach.position.copy(vek(plus(mitte, mal(skizze.b.n, 1000))));
  flach.up.copy(vek(skizze.b.v));
  flach.lookAt(vek(mitte));
  flach.updateMatrixWorld();
}
new ResizeObserver(groesse).observe($('buehne'));
const aktiveKamera = () => skizze ? flach : kamera;
const proPixel = () => blick.hoehe / $('buehne').clientHeight;

function bildschirm(p) {
  const v = vek(p).project(aktiveKamera()), r = canvas.getBoundingClientRect();
  return [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height];
}
renderer.setAnimationLoop(() => {
  if (!skizze) orbit.update();
  licht.position.copy(aktiveKamera().position).add(new THREE.Vector3(30, 20, 60));
  renderer.render(szene, aktiveKamera());
  for (const m of $('marken').children) {
    const [x, y] = bildschirm(m.ort);
    m.style.left = `${x + (m.dx || 0)}px`; m.style.top = `${y + (m.dy || 0)}px`;
  }
});

function einpassen() {
  const kasten = new THREE.Box3().setFromObject(gKoerper);
  const mitte = kasten.isEmpty() ? new THREE.Vector3() : kasten.getCenter(new THREE.Vector3());
  const d = kasten.isEmpty() ? 200 : Math.max(60, kasten.getSize(new THREE.Vector3()).length() * 2.2);
  const richtung = kamera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(mitte);
  kamera.position.copy(mitte).addScaledVector(richtung, d);
}
function ansicht(welche) {
  if (skizze) { if (welche === 'passend') skizzeEinpassen(); return; }
  if (welche !== 'passend') {
    const d = kamera.position.distanceTo(orbit.target);
    const r = vek({ iso: [1, -1.2, 0.9], oben: [0, -0.001, 1], vorn: [0, -1, 0], rechts: [1, 0, 0] }[welche]).normalize();
    kamera.position.copy(orbit.target).addScaledVector(r, d);
  }
  einpassen();
}

function hinweis(text, fehler = false) { $('hinweis').hidden = !text; $('hinweis').textContent = text; $('hinweis').classList.toggle('fehler', fehler); }
function ruheHinweis() {
  if (modell.fehler.size) { const [id, t] = modell.fehler.entries().next().value; const s = doc.schritte.find(x => x.id === id); return hinweis(`${NAMEN[s.typ][1]}: ${t}`, true); }
  if (!doc.schritte.length) return hinweis('Beginne mit «Skizze» und wähle eine Ebene.');
  if (!modell.koerper) return hinweis('Skizze fertig? Wähle «Extrudieren», um daraus einen Körper zu machen.');
  hinweis(gewaehlteFlaeche ? 'Fläche gewählt: «Skizze» zeichnet darauf, «Bohrung» bohrt hinein.' : 'Ziehen dreht, rechte Maustaste verschiebt, Rad zoomt. Fläche anklicken, um darauf weiterzuarbeiten.');
}
function neuBauen() {
  modell = bauen(doc.schritte);
  koerperZeigen(modell.koerper, modell.gewinde);
  leeren(gBasis); gewaehlteFlaeche = null;
  skizzenZeigen(); verlaufZeigen(); knoepfe(); ruheHinweis();
  if (gewindeEcht && modell.gewinde.length) echtZeigen();
}
let gewindeEcht = false, gemerkt = { schluessel: '', koerper: null };
async function echterKoerper() {
  if (!modell.gewinde.length) return modell.koerper;
  const schluessel = JSON.stringify(doc.schritte);
  if (gemerkt.schluessel === schluessel) return gemerkt.koerper;
  document.body.classList.add('rechnet');
  try {
    const koerper = await gewindeSchneiden(modell.koerper, modell.gewinde, (nr, von) => {
      hinweis(`Gewinde wird berechnet: Gang ${nr} von ${von} …`);
      return new Promise(f => setTimeout(f, 20));
    });
    gemerkt = { schluessel, koerper };
    return koerper;
  } finally { document.body.classList.remove('rechnet'); }
}
async function echtZeigen() {
  const koerper = await echterKoerper();
  if (!befehl && !skizze && gewindeEcht) { koerperZeigen(koerper); ruheHinweis(); }
}
const SPEICHER = 'druck3d-cad';
let beiseite = null;
function merken(stand) { if (!beiseite) { try { localStorage.setItem(SPEICHER, stand); } catch {} } }
function festhalten() {
  const stand = JSON.stringify(doc);
  if (hist.stapel[hist.pos] === stand) return;
  hist.stapel.splice(hist.pos + 1);
  hist.stapel.push(stand);
  if (hist.stapel.length > 80) hist.stapel.shift();
  hist.pos = hist.stapel.length - 1;
  merken(stand);
}
function geheZu(pos) {
  if (befehl || skizze || pos < 0 || pos >= hist.stapel.length) return;
  hist.pos = pos; doc = JSON.parse(hist.stapel[pos]);
  merken(hist.stapel[pos]);
  neuBauen();
}
function verlaufZeigen() {
  const liste = doc.schritte.map((s, i) => {
    const li = document.createElement('li'), auf = document.createElement('button'), weg = document.createElement('button');
    const nr = doc.schritte.slice(0, i + 1).filter(x => x.typ === s.typ).length;
    auf.textContent = `${NAMEN[s.typ][0]} ${NAMEN[s.typ][1]} ${nr}`; auf.title = modell.fehler.get(s.id) || 'Anklicken zum Ändern';
    auf.onclick = () => bearbeiten(s.id);
    weg.textContent = '×'; weg.className = 'weg'; weg.title = 'Schritt löschen'; weg.onclick = () => loeschen(s.id);
    li.className = modell.fehler.has(s.id) ? 'fehler' : (befehl?.alt === s.id || skizze?.schritt.id === s.id) ? 'aktiv' : '';
    li.append(auf, weg);
    return li;
  });
  if (!liste.length) { const li = document.createElement('li'); li.className = 'leer'; li.textContent = 'Hier erscheinen deine Schritte. Ein Klick darauf ändert ihn nachträglich.'; liste.push(li); }
  $('verlauf').replaceChildren(...liste);
}
function loeschen(id) {
  if (befehl || skizze) return;
  const weg = new Set([id, ...doc.schritte.filter(s => s.skizze === id).map(s => s.id)]);
  if (weg.size > 1 && !confirm('Die Skizze wird verwendet. Mitsamt den Schritten daraus löschen?')) return;
  doc.schritte = doc.schritte.filter(s => !weg.has(s.id));
  festhalten(); neuBauen();
}
function knoepfe() {
  const k = !!modell.koerper, sk = doc.schritte.some(s => s.typ === 'skizze' && s.formen.length);
  for (const b of $('g-erstellen').children) {
    b.disabled = { extrusion: !sk, rotation: !sk, bohrung: !k, gewinde: !k, radius: !k, fase: !k }[b.dataset.befehl] ?? false;
    b.classList.toggle('aktiv', befehl?.typ === b.dataset.befehl);
  }
  $('g-erstellen').hidden = !!skizze; $('g-skizze').hidden = !skizze;
  $('fertig').hidden = !skizze; document.body.classList.toggle('skizziert', !!skizze);
  for (const b of $('g-skizze').querySelectorAll('[data-werkzeug]')) b.classList.toggle('aktiv', skizze?.werkzeug === b.dataset.werkzeug);
  $('g-zwang').hidden = !skizze;
  $('weg').disabled = !skizze || !(skizze.zwangGewaehlt || skizze.auswahl.some(e => !e.ext && !['O', 'X', 'Y'].includes(e.f)));
  for (const b of $('g-zwang').children) b.disabled = !vorschlag(b.dataset.zwang).length;
  $('rueck').disabled = !!befehl || (!skizze && hist.pos <= 0);
  $('vor').disabled = !!(befehl || skizze) || hist.pos >= hist.stapel.length - 1;
  $('step').disabled = $('zumslicer').disabled = !k || !!befehl || !!skizze;
}

function formLinie(b, f, farbe, oben) { const p = umriss(f); return linie([...p, p[0]].map(x => inWelt(b, x)), farbe, oben); }
function skizzenZeigen() {
  leeren(gSkizze);
  if (skizze || befehl) return;
  const benutzt = new Set(doc.schritte.map(s => s.skizze).filter(Boolean));
  for (const s of doc.schritte) if (s.typ === 'skizze' && !benutzt.has(s.id)) {
    const b = modell.ebenen.get(s.id);
    if (b) for (const f of modell.skizzen.get(s.id) ?? s.formen) gSkizze.add(formLinie(b, f, BLAU));
  }
}

const MITTE = f => f.typ === 'kreis' ? [[f.x, f.y]] : f.typ === 'langloch' ? [[f.x1, f.y1], [f.x2, f.y2]] : f.punkte;
const formVon = id => skizze.schritt.formen.find(f => f.id === id);
const EL = { punkt: (f, p) => ({ art: 'punkt', f, p }), linie: (f, k) => ({ art: 'linie', f, k }), kreis: f => ({ art: 'kreis', f }) };
const gleich = (a, b) => a.art === b.art && a.f === b.f && a.p === b.p && a.k === b.k && a.ext === b.ext;
const bezugVon = ref => skizze.bezug.find(z => z.ref === ref || JSON.stringify(z.ref) === JSON.stringify(ref));

function lage(e) {
  if (e.f === 'O') return [0, 0];
  if (e.f === 'X') return [[0, 0], [10, 0]];
  if (e.f === 'Y') return [[0, 0], [0, 10]];
  if (e.ext) return skizze.extern(e.ext);
  const f = formVon(e.f);
  if (e.art === 'punkt') return MITTE(f)[e.p];
  if (e.art === 'kreis') return { m: MITTE(f)[0], r: f.r };
  return f.typ === 'zug' ? [f.punkte[e.k], f.punkte[(e.k + 1) % f.punkte.length]] : MITTE(f);
}
const nahStrecke = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
let finger = matchMedia('(pointer: coarse)').matches;
const fangweite = px => px * proPixel() * (finger ? 2 : 1);
function elementBei(p) {
  const grenze = fangweite(8), F = skizze.schritt.formen;
  let bestes = null, d = grenze;
  const pruefe = (e, x) => { if (x < d) { d = x; bestes = e; } };
  pruefe(EL.punkt('O', 0), Math.hypot(...p));
  for (const f of F) MITTE(f).forEach((q, i) => pruefe(EL.punkt(f.id, i), Math.hypot(p[0] - q[0], p[1] - q[1])));
  if (bestes) return bestes;
  for (const f of F) {
    const u = umriss(f);
    if (f.typ === 'zug') u.forEach((a, k) => pruefe(EL.linie(f.id, k), nahStrecke(p, a, u[(k + 1) % u.length])));
    else {
      u.forEach((a, k) => pruefe(EL.kreis(f.id), nahStrecke(p, a, u[(k + 1) % u.length])));
      if (f.typ === 'langloch') pruefe(EL.linie(f.id, 0), nahStrecke(p, ...MITTE(f)));
    }
  }
  if (bestes) return bestes;
  for (const z of skizze.bezug) pruefe({ art: 'linie', ext: z.ref }, nahStrecke(p, ...z.p));
  return bestes;
}

function skizzeStarten(ebene, schritt) {
  const neu = !schritt;
  schritt = neu ? { id: ++doc.nr, typ: 'skizze', ebene, formen: [], zwang: [] } : kopie(schritt);
  const stelle = neu ? doc.schritte.length : doc.schritte.findIndex(s => s.id === schritt.id);
  const davor = bauen([...doc.schritte.slice(0, stelle), schritt]);
  const b = davor.ebenen.get(schritt.id);
  if (!b) return hinweis(davor.fehler.get(schritt.id), true);
  befehlZu();
  schritt.formen = davor.skizzen.get(schritt.id) ?? schritt.formen;
  skizze = { schritt, b, neu, werkzeug: neu || !schritt.formen.length ? 'rechteck' : 'wahl', punkte: [], fang: [], maus: [0, 0], auswahl: [], zwangGewaehlt: null, bem: [], hist: [], bestimmt: new Set(), bezug: bezugsKanten(davor.koerper, b), extern: externVon(davor.koerper, b) };
  orbit.enabled = false; raster.visible = false;
  koerperZeigen(davor.koerper);
  for (const o of gKoerper.children) if (o.isMesh) Object.assign(o.material, { transparent: true, opacity: 0.35, depthWrite: false });
  gewaehlteFlaeche = null;
  anwenden(schritt.zwang);
  knoepfe(); verlaufZeigen(); skizzeEinpassen(); skizzeZeigen();
}
function skizzeEinpassen() {
  const punkte = skizze.schritt.formen.flatMap(umriss);
  if (skizze.schritt.ebene.art === 'flaeche') punkte.push(inEbene(skizze.b, skizze.schritt.ebene.mitte));
  if (!punkte.length) punkte.push([0, 0]);
  const xs = punkte.map(p => p[0]), ys = punkte.map(p => p[1]);
  blick = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, hoehe: Math.max(100, (Math.max(...xs) - Math.min(...xs)) * 1.2, (Math.max(...ys) - Math.min(...ys)) * 1.6) };
  flachStellen();
}
function skizzeBeenden() {
  if (!skizze) return;
  if (skizze.werkzeug === 'linie' && skizze.punkte.length >= 3) zugSchliessen();
  const { schritt, neu } = skizze;
  if (schritt.formen.length) { if (neu) doc.schritte.push(schritt); else doc.schritte[doc.schritte.findIndex(s => s.id === schritt.id)] = schritt; }
  skizze = null; orbit.enabled = true; raster.visible = true;
  $('eingabe').hidden = true; $('marken').replaceChildren(); leeren(gHilfe);
  festhalten(); neuBauen();
  if (neu && schritt.formen.length) befehlStarten('extrusion');
}

const merke = () => { skizze.hist.push(JSON.stringify([skizze.schritt.formen, skizze.schritt.zwang])); if (skizze.hist.length > 60) skizze.hist.shift(); };
function skizzeRueck() {
  const stand = skizze.hist.pop();
  if (!stand) return;
  [skizze.schritt.formen, skizze.schritt.zwang] = JSON.parse(stand);
  skizze.auswahl = []; skizze.zwangGewaehlt = null; skizze.punkte = []; skizze.bem = [];
  anwenden(skizze.schritt.zwang); eingabeFelder(); knoepfe(); skizzeZeigen();
}
function anwenden(zwang) {
  const r = loesen(skizze.schritt.formen, zwang, { extern: skizze.extern });
  if (!r.ok) return false;
  skizze.schritt.formen = r.formen; skizze.schritt.zwang = zwang; skizze.bestimmt = r.bestimmt;
  return true;
}
function dazu(c) { return anwenden([...skizze.schritt.zwang, { id: ++doc.nr, ...c, ...(c.wert === undefined ? { ...messen(skizze.schritt.formen, c, skizze.extern), ...c } : {}) }]); }
const ZWANG = {
  waagrecht: ['—', 'Waagrecht'], senkrecht: ['|', 'Senkrecht'], parallel: ['∥', 'Parallel'], rechtwinklig: ['⊥', 'Rechtwinklig'],
  gleich: ['=', 'Gleich lang / gross'], deckung: ['•', 'Deckungsgleich'], mittig: ['◇', 'Mittig'], tangential: ['⌒', 'Tangential'], fix: ['⚓', 'Festsetzen'],
};
function vorschlag(art) {
  const A = skizze?.auswahl ?? [], L = A.filter(e => e.art === 'linie'), P = A.filter(e => e.art === 'punkt'), K = A.filter(e => e.art === 'kreis');
  const eigen = e => !e.ext && !['O', 'X', 'Y'].includes(e.f);
  const n = [L.length, P.length, K.length].join();
  switch (art) {
    case 'waagrecht': case 'senkrecht':
      if (n === '0,2,0') return [{ art, a: P[0], b: P[1] }];
      return L.length && !P.length && !K.length && L.every(eigen) ? L.map(a => ({ art, a })) : [];
    case 'parallel': case 'rechtwinklig': return n === '2,0,0' ? [{ art, a: L[0], b: L[1] }] : [];
    case 'gleich': return n === '2,0,0' ? [{ art, a: L[0], b: L[1] }] : n === '0,0,2' ? [{ art, a: K[0], b: K[1] }] : [];
    case 'deckung':
      if (n === '0,2,0') return [{ art, a: P[0], b: P[1] }];
      if (n === '1,1,0') return [{ art, a: P[0], b: L[0] }];
      if (n === '0,0,2') return [{ art, a: EL.punkt(K[0].f, 0), b: EL.punkt(K[1].f, 0) }];
      if (n === '0,1,1') return [{ art, a: P[0], b: EL.punkt(K[0].f, 0) }];
      return [];
    case 'mittig': return n === '1,1,0' ? [{ art, a: P[0], b: L[0] }] : [];
    case 'tangential': return n === '1,0,1' ? [{ art, a: L[0], b: K[0] }] : [];
    case 'fix': return !L.length && !K.length && P.every(eigen) ? P.map(a => ({ art, a })) : [];
  }
  return [];
}
function zwangSetzen(art) {
  const neu = vorschlag(art);
  if (!neu.length) return;
  merke();
  const ok = neu.every(c => dazu(c));
  if (!ok) skizzeRueck(); else skizze.auswahl = [];
  knoepfe(); skizzeZeigen();
  if (!ok) hinweis('Das widerspricht den vorhandenen Massen oder Bedingungen.', true);
}
const bezieht = (c, id) => c.a?.f === id || c.b?.f === id;
function loeschenAuswahl() {
  const S = skizze.schritt;
  if (skizze.zwangGewaehlt) { merke(); anwenden(S.zwang.filter(c => c.id !== skizze.zwangGewaehlt)); skizze.zwangGewaehlt = null; }
  else {
    const weg = new Set(skizze.auswahl.filter(e => !e.ext && !['O', 'X', 'Y'].includes(e.f)).map(e => e.f));
    if (!weg.size) return;
    merke();
    S.formen = S.formen.filter(f => !weg.has(f.id));
    S.zwang = S.zwang.filter(c => ![...weg].some(id => bezieht(c, id)));
    skizze.auswahl = []; anwenden(S.zwang);
  }
  knoepfe(); skizzeZeigen();
}

function fangen(e) {
  const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const roh = [blick.x + (x - r.width / 2) * proPixel(), blick.y - (y - r.height / 2) * proPixel()];
  const ziele = [{ p: [0, 0], bezug: [EL.punkt('O', 0)] }, ...skizze.punkte.map(p => ({ p, bezug: [] }))];
  for (const f of skizze.schritt.formen) MITTE(f).forEach((p, i) => ziele.push({ p, bezug: [EL.punkt(f.id, i)] }));
  for (const z of skizze.bezug) for (const p of z.p) {
    const da = ziele.find(q => q.kante && Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) < 1e-4);
    if (da) da.bezug.push({ art: 'linie', ext: z.ref }); else ziele.push({ p, kante: true, bezug: [{ art: 'linie', ext: z.ref }] });
  }
  let bestes = null, d = fangweite(9);
  for (const z of ziele) { const a = Math.hypot(z.p[0] - roh[0], z.p[1] - roh[1]); if (a < d) { d = a; bestes = z; } }
  if (bestes) return { p: [...bestes.p], bezug: bestes.bezug, roh };
  const s = e.shiftKey ? 0.1 : 1;
  return { p: [rund(roh[0], s), rund(roh[1], s)], bezug: [], roh };
}
const FELDER = { rechteck: ['Breite', 'Höhe'], kreis: ['⌀'], langloch1: ['Länge'], langloch2: ['Breite'], linie: ['Länge', 'Winkel'] };
function stufe() { return skizze.werkzeug === 'langloch' ? `langloch${skizze.punkte.length}` : skizze.werkzeug; }
const getippt = () => [...$('eingabe').querySelectorAll('input')].map(i => i.dataset.fest ? zahl(i.value) : null);
function entstehend() {
  const { werkzeug: w, punkte: P, maus: m } = skizze;
  if (!P.length) return null;
  const fest = getippt(), a = P[0];
  if (w === 'rechteck') {
    const bx = fest[0] != null ? fest[0] * Math.sign(m[0] - a[0] || 1) : m[0] - a[0], by = fest[1] != null ? fest[1] * Math.sign(m[1] - a[1] || 1) : m[1] - a[1];
    const x = Math.min(a[0], a[0] + bx), y = Math.min(a[1], a[1] + by), bw = Math.abs(bx), bh = Math.abs(by);
    return { form: { typ: 'zug', punkte: [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]].map(p => p.map(v => rund(v, 0.001))) }, werte: [bw, bh] };
  }
  if (w === 'kreis') {
    const r = fest[0] != null ? fest[0] / 2 : rund(Math.hypot(m[0] - a[0], m[1] - a[1]), 0.5);
    return { form: { typ: 'kreis', x: a[0], y: a[1], r }, werte: [r * 2] };
  }
  if (w === 'linie') {
    const von = P[P.length - 1];
    let dx = m[0] - von[0], dy = m[1] - von[1];
    if (Math.abs(dy) < 8 * proPixel()) dy = 0; else if (Math.abs(dx) < 8 * proPixel()) dx = 0;
    const l = fest[0] ?? Math.hypot(dx, dy), wi = fest[1] != null ? fest[1] * Math.PI / 180 : Math.atan2(dy, dx);
    const ziel = fest[0] == null && fest[1] == null ? [von[0] + dx, von[1] + dy] : [rund(von[0] + l * Math.cos(wi), 0.001), rund(von[1] + l * Math.sin(wi), 0.001)];
    return { ziel, werte: [l, wi * 180 / Math.PI] };
  }
  if (P.length === 1) {
    let e = m;
    if (fest[0] != null) { const wi = Math.atan2(m[1] - a[1], m[0] - a[0]); e = [rund(a[0] + fest[0] * Math.cos(wi), 0.001), rund(a[1] + fest[0] * Math.sin(wi), 0.001)]; }
    return { ziel: e, werte: [Math.hypot(e[0] - a[0], e[1] - a[1])] };
  }
  const b = P[1], wi = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const r = fest[0] != null ? fest[0] / 2 : rund(Math.abs(-(m[0] - a[0]) * Math.sin(wi) + (m[1] - a[1]) * Math.cos(wi)), 0.5);
  return { form: { typ: 'langloch', x1: a[0], y1: a[1], x2: b[0], y2: b[1], r }, werte: [r * 2] };
}
function eingabeFelder() {
  const box = $('eingabe'), namen = skizze.punkte.length ? FELDER[stufe()] : null;
  box.hidden = !namen;
  box.replaceChildren(...(namen ?? []).map(n => {
    const l = document.createElement('label'), i = document.createElement('input');
    i.inputMode = 'decimal';
    i.onfocus = () => i.select();
    i.oninput = () => { i.dataset.fest = i.value.trim() ? '1' : ''; skizzeZeigen(); };
    l.append(n, i);
    return l;
  }));
  if (namen) {
    const ok = Object.assign(document.createElement('button'), { type: 'button', className: 'haupt nur-finger', textContent: 'OK' });
    ok.onclick = () => setzen();
    box.append(ok);
  }
}
function punktSetzen(p, bezug = skizze.fangBezug) { skizze.punkte.push(p); skizze.fang.push({ p, bezug: bezug ?? [] }); }
function setzen() {
  const P = skizze.punkte, e = entstehend(), w = skizze.werkzeug, fest = getippt();
  if (!P.length) { skizze.fang = []; skizze.masse = []; punktSetzen([...skizze.maus]); eingabeFelder(); return skizzeZeigen(); }
  if (w === 'linie') {
    const [x, y] = e.ziel;
    if (P.length >= 3 && Math.hypot(x - P[0][0], y - P[0][1]) < fangweite(9)) return zugSchliessen();
    if (Math.hypot(x - P.at(-1)[0], y - P.at(-1)[1]) < 0.05) return;
    if (fest[0] != null) skizze.masse.push([P.length - 1, fest[0]]);
    punktSetzen([x, y], fest[0] == null && fest[1] == null ? skizze.fangBezug : []); eingabeFelder(); return skizzeZeigen();
  }
  if (w === 'langloch' && P.length === 1) {
    if (Math.hypot(e.ziel[0] - P[0][0], e.ziel[1] - P[0][1]) < 0.5) return;
    if (fest[0] != null) skizze.masse.push([0, fest[0]]);
    punktSetzen(e.ziel, fest[0] == null ? skizze.fangBezug : []); eingabeFelder(); return skizzeZeigen();
  }
  const f = e.form;
  if ((f.typ === 'zug' && (e.werte[0] < 0.1 || e.werte[1] < 0.1)) || (f.r !== undefined && f.r < 0.1)) return;
  if (w === 'rechteck' && fest[0] == null && fest[1] == null) skizze.fang.push({ p: skizze.maus, bezug: skizze.fangBezug });
  formDazu(f, fest);
}
function formDazu(f, fest = []) {
  merke();
  f.id = ++doc.nr;
  skizze.schritt.formen.push(f);
  const w = skizze.werkzeug, id = f.id;
  if (f.typ === 'zug') f.punkte.forEach((p, k) => {
    const q = f.punkte[(k + 1) % f.punkte.length];
    if (Math.abs(p[1] - q[1]) < 1e-6) dazu({ art: 'waagrecht', a: EL.linie(id, k) });
    else if (Math.abs(p[0] - q[0]) < 1e-6) dazu({ art: 'senkrecht', a: EL.linie(id, k) });
  });
  for (const { p, bezug } of skizze.fang) {
    const i = MITTE(formVon(id)).findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-4);
    if (i >= 0) for (const ziel of bezug) if (ziel.f !== id) dazu({ art: 'deckung', a: EL.punkt(id, i), b: ziel });
  }
  if (w === 'rechteck') { if (fest[0] != null) dazu({ art: 'laenge', a: EL.linie(id, 0), wert: fest[0] }); if (fest[1] != null) dazu({ art: 'laenge', a: EL.linie(id, 1), wert: fest[1] }); }
  if ((w === 'kreis' || w === 'langloch') && fest[0] != null) dazu({ art: 'durchmesser', a: EL.kreis(id), wert: fest[0] });
  if (w === 'linie' || w === 'langloch') for (const [k, wert] of skizze.masse ?? []) dazu({ art: 'laenge', a: EL.linie(id, k), wert });
  skizze.punkte = []; skizze.fang = []; skizze.masse = [];
  eingabeFelder(); skizzeZeigen();
}
function zugSchliessen() { formDazu({ typ: 'zug', punkte: skizze.punkte }); }

const benachbart = (a, b) => { const f = formVon(a.f); return a.f === b.f && f?.typ === 'zug' && [1, f.punkte.length - 1].includes(Math.abs(a.k - b.k)); };
function massAus(E, q) {
  const art = E.map(e => e.art).join();
  if (art === 'kreis') return { art: 'durchmesser', a: E[0] };
  if (art === 'linie') return E[0].ext || ['X', 'Y'].includes(E[0].f) ? null : { art: 'laenge', a: E[0] };
  if (art === 'punkt,punkt') {
    const [a, b] = E.map(lage), in_ = i => q[i] >= Math.min(a[i], b[i]) - 1e-6 && q[i] <= Math.max(a[i], b[i]) + 1e-6;
    return { art: in_(0) && !in_(1) ? 'abstandX' : in_(1) && !in_(0) ? 'abstandY' : 'abstand', a: E[0], b: E[1] };
  }
  if (art === 'punkt,linie') return { art: 'abstandPL', a: E[0], b: E[1] };
  if (art === 'linie,punkt') return { art: 'abstandPL', a: E[1], b: E[0] };
  if (art === 'linie,linie') {
    let [a, b] = E;
    if (a.ext || ['X', 'Y'].includes(a.f)) [a, b] = [b, a];
    const [u, v] = [a, b].map(e => { const [p, r] = lage(e), l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1; return [(r[0] - p[0]) / l, (r[1] - p[1]) / l]; });
    return { art: Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.01 ? 'abstandLL' : 'winkel', a, b };
  }
  return null;
}
function bemassen(p) {
  let e = elementBei(p), E = skizze.bem;
  if (e && E.length === 1 && e.art === 'kreis') e = EL.punkt(e.f, 0);
  if (e && E.length < 2 && !E.some(x => gleich(x, e))) {
    if (E.length === 1 && E[0].art === 'kreis') E[0] = EL.punkt(E[0].f, 0);
    E.push(e); return skizzeZeigen();
  }
  const c = massAus(E, p);
  skizze.bem = [];
  if (!c) return skizzeZeigen();
  const m = messen(skizze.schritt.formen, c, skizze.extern);
  const neu = { ...c, wert: rund(m.wert, 0.01), vz: m.vz, ort: p };
  if (c.art === 'winkel') neu.kehr = benachbart(c.a, c.b) || m.wert > 90;
  merke();
  if (!dazu(neu)) { skizze.hist.pop(); skizzeZeigen(); return hinweis('Dieses Mass ist schon durch andere festgelegt und widerspricht ihnen.', true); }
  skizzeZeigen();
  $('marken').querySelector(`[data-zwang="${skizze.schritt.zwang.at(-1).id}"]`)?.click();
}
function massAendern(id, x) {
  const neu = skizze.schritt.zwang.map(c => c.id !== id ? c : { ...c, wert: c.kehr ? 180 - x : x });
  merke();
  if (x === null) return anwenden(skizze.schritt.zwang.filter(c => c.id !== id));
  if (x <= 0 || !anwenden(neu)) { skizze.hist.pop(); hinweisDanach = 'Dieser Wert widerspricht den anderen Massen oder Bedingungen.'; }
}
let hinweisDanach = '';

function marke(ort, text, { dx = 0, dy = 0, klasse = '', klick, id, titel } = {}) {
  const m = document.createElement('span');
  m.className = `marke ${klasse}`; m.ort = inWelt(skizze.b, ort); m.dx = dx; m.dy = dy; m.textContent = text;
  if (id) m.dataset.zwang = id;
  if (titel) m.title = titel;
  m.onclick = () => klick?.(m);
  $('marken').append(m);
}
function wertEingeben(m, c) {
  if (m.querySelector('input')) return;
  const i = document.createElement('input');
  i.value = rund(c.kehr ? 180 - c.wert : c.wert, 0.001); i.inputMode = 'decimal'; i.title = 'Leer lassen und Enter löscht das Mass';
  const fertig = ok => {
    i.onblur = null;
    const x = zahl(i.value), leer = !i.value.trim();
    i.remove();
    if (ok && (leer || (x != null && x !== rund(c.kehr ? 180 - c.wert : c.wert, 0.001)))) massAendern(c.id, leer ? null : x);
    skizzeZeigen();
    if (hinweisDanach) { hinweis(hinweisDanach, true); hinweisDanach = ''; }
  };
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); fertig(true); } if (e.key === 'Escape') fertig(false); };
  i.onblur = () => fertig(true);
  m.replaceChildren(i); i.focus(); i.select();
}
const MASSE = new Set(['laenge', 'abstand', 'abstandX', 'abstandY', 'abstandPL', 'abstandLL', 'winkel', 'durchmesser']);
function bedingungZeigen(c, zaehler) {
  const { b } = skizze, linien = (pts, farbe = 0x6b7280) => gSkizze.add(linie(pts.map(p => inWelt(b, p)), farbe, true));
  const zahlText = x => `${rund(x, 0.01)}`;
  if (!MASSE.has(c.art)) {
    const e = c.a.art === 'linie' && !c.a.ext ? c.a : c.a;
    let p = lage(e);
    if (e.art === 'linie') p = [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
    if (e.art === 'kreis') p = p.m;
    const key = p.join(), n = zaehler.get(key) ?? 0; zaehler.set(key, n + 1);
    return marke(p, ZWANG[c.art][0], { dx: 12 + n * 17, dy: -12, klasse: `zeichen${skizze.zwangGewaehlt === c.id ? ' an' : ''}`, titel: `${ZWANG[c.art][1]} (anklicken, dann Löschen)`, klick: () => { skizze.zwangGewaehlt = c.id; skizze.auswahl = []; knoepfe(); skizzeZeigen(); } });
  }
  let ort = c.ort, text = zahlText(c.wert);
  const mass_ = () => marke(ort, text, { id: c.id, klick: m => wertEingeben(m, c) });
  if (c.art === 'durchmesser') {
    const f = formVon(c.a.f), m = MITTE(f)[0];
    ort ??= [m[0] + f.r + 6 * proPixel(), m[1] + f.r + 6 * proPixel()];
    linien([m, ort]); text = f.typ === 'langloch' ? `Breite ${text}` : `⌀ ${text}`;
    return mass_();
  }
  if (c.art === 'winkel') {
    const l = lage(c.a), m = lage(c.b);
    ort ??= [(l[0][0] + l[1][0] + m[0][0] + m[1][0]) / 4, (l[0][1] + l[1][1] + m[0][1] + m[1][1]) / 4];
    text = `${zahlText(c.kehr ? 180 - c.wert : c.wert)}°`;
    return mass_();
  }
  let A, B;
  const lot = (p, [u, v]) => { const dx = v[0] - u[0], dy = v[1] - u[1], t = ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / (dx * dx + dy * dy || 1); return [u[0] + t * dx, u[1] + t * dy]; };
  if (c.art === 'laenge') [A, B] = lage(c.a);
  else if (c.art === 'abstandPL') { A = lage(c.a); B = lot(A, lage(c.b)); }
  else if (c.art === 'abstandLL') { A = lage(c.a)[0]; B = lot(A, lage(c.b)); }
  else { A = lage(c.a); B = lage(c.b); }
  let d = c.art === 'abstandX' ? [1, 0] : c.art === 'abstandY' ? [0, 1] : [B[0] - A[0], B[1] - A[1]];
  const l = Math.hypot(...d) || 1; d = [d[0] / l, d[1] / l];
  let n = [-d[1], d[0]];
  if (!ort) {
    const f = formVon(c.a.f), mitte = f ? MITTE(f).reduce((s, p) => [s[0] + p[0] / MITTE(f).length, s[1] + p[1] / MITTE(f).length], [0, 0]) : [0, 0];
    const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    if ((M[0] - mitte[0]) * n[0] + (M[1] - mitte[1]) * n[1] < 0) n = [-n[0], -n[1]];
    ort = [M[0] + n[0] * 18 * proPixel(), M[1] + n[1] * 18 * proPixel()];
  }
  const auf = p => { const t = (ort[0] - p[0]) * n[0] + (ort[1] - p[1]) * n[1]; return [p[0] + n[0] * t, p[1] + n[1] * t]; };
  linien([A, auf(A), auf(B), B]);
  mass_();
}
function verschieben(formen, id, teil, dx, dy) {
  const f = formen.find(x => x.id === id);
  const alle = f.typ === 'zug' ? f.punkte.flatMap((p, k) => [[2 * k, p[0], 0], [2 * k + 1, p[1], 1]]) : f.typ === 'kreis' ? [[0, f.x, 0], [1, f.y, 1]] : [[0, f.x1, 0], [1, f.y1, 1], [2, f.x2, 0], [3, f.y2, 1]];
  const nur = teil.art === 'punkt' ? [teil.p] : teil.art === 'linie' && f.typ === 'zug' ? [teil.k, (teil.k + 1) % f.punkte.length] : null;
  return alle.filter(([i]) => !nur || nur.includes(Math.floor(i / 2))).map(([i, wert, achse]) => ({ f: id, i, wert: wert + (achse ? dy : dx) }));
}
function ziehen(p) {
  const z = skizze.zieht, dx = p[0] - z.von[0], dy = p[1] - z.von[1];
  if (!z.bewegt && Math.hypot(dx, dy) < 3 * proPixel()) return;
  if (!z.bewegt) { merke(); z.bewegt = true; }
  let ziele;
  if (z.teil.art === 'kreis') {
    const f = z.formen.find(x => x.id === z.teil.f), m = MITTE(f);
    ziele = [{ f: f.id, i: f.typ === 'kreis' ? 2 : 4, wert: f.typ === 'kreis' ? Math.hypot(p[0] - m[0][0], p[1] - m[0][1]) : nahStrecke(p, ...m) }];
  } else ziele = verschieben(z.formen, z.teil.f, z.teil, dx, dy);
  const r = loesen(z.formen, skizze.schritt.zwang, { extern: skizze.extern, ziele });
  if (r.ok) { skizze.schritt.formen = r.formen; skizze.bestimmt = r.bestimmt; }
}

const HILFE = {
  wahl: 'Anklicken wählt aus (mehrere nacheinander), dann oben eine Bedingung. Ziehen verschiebt, Entf oder «Löschen» entfernt.',
  mass: ['Linie, Kreis oder Punkt anklicken.', 'Ins Leere klicken legt das Mass ab, oder ein zweites Element anklicken (Abstand, Winkel).', 'Jetzt ins Leere klicken, um das Mass abzulegen.'],
  rechteck: ['Erste Ecke anklicken, oder das Rechteck aufziehen.', 'Gegenecke anklicken oder Masse eintippen.'],
  kreis: ['Mittelpunkt anklicken.', 'Grösse ziehen oder Durchmesser tippen und Enter.'],
  langloch: ['Erste Mitte anklicken.', 'Zweite Mitte anklicken oder Länge tippen.', 'Breite ziehen oder tippen.'],
  linie: ['Startpunkt anklicken.', 'Nächsten Punkt anklicken. Zum Schliessen auf den Startpunkt klicken.'],
};
function skizzeZeigen() {
  if (!skizze) return;
  const { b, schritt, punkte: P, werkzeug: w } = skizze;
  leeren(gSkizze); leeren(gHilfe);
  const tippt = $('marken').querySelector('input');
  if (!tippt) $('marken').replaceChildren();
  const h = blick.hoehe * 2, schritte = blick.hoehe > 300 ? 50 : 10;
  for (let x = Math.ceil((blick.x - h) / schritte) * schritte; x < blick.x + h; x += schritte) gHilfe.add(linie([inWelt(b, [x, blick.y - h]), inWelt(b, [x, blick.y + h])], x === 0 ? 0x2f9e44 : 0xd3d8e0));
  for (let y = Math.ceil((blick.y - h) / schritte) * schritte; y < blick.y + h; y += schritte) gHilfe.add(linie([inWelt(b, [blick.x - h, y]), inWelt(b, [blick.x + h, y])], y === 0 ? 0xe03131 : 0xd3d8e0));
  for (const z of skizze.bezug) gSkizze.add(linie(z.p.map(p => inWelt(b, p)), 0x8b95a7, true));
  for (const f of schritt.formen) {
    gSkizze.add(formLinie(b, f, skizze.bestimmt.has(f.id) ? 0x111827 : BLAU, true));
    if (f.typ === 'langloch') gSkizze.add(linie(MITTE(f).map(p => inWelt(b, p)), 0x9aa4b5, true));
    for (const p of MITTE(f)) punktZeigen(p, skizze.bestimmt.has(f.id) ? 0x111827 : BLAU, 2.2);
  }
  punktZeigen([0, 0], 0x111827, 3);
  for (const e of [...skizze.auswahl, ...skizze.bem]) {
    const l = lage(e);
    if (!l) continue;
    if (e.art === 'punkt') punktZeigen(l, ORANGE, 4.5);
    else if (e.art === 'linie') gSkizze.add(linie(l.map(p => inWelt(b, p)), ORANGE, true));
    else gSkizze.add(formLinie(b, formVon(e.f), ORANGE, true));
  }
  if (!tippt) { const zaehler = new Map(); for (const c of schritt.zwang) { try { bedingungZeigen(c, zaehler); } catch { /* Bezug fehlt */ } } }
  const e = P.length ? entstehend() : null;
  if (e?.form) gSkizze.add(formLinie(b, e.form, ORANGE, true));
  if (w === 'linie' && P.length) gSkizze.add(linie([...P, e.ziel].map(p => inWelt(b, p)), ORANGE, true));
  if (w === 'langloch' && P.length === 1) gSkizze.add(linie([P[0], e.ziel].map(p => inWelt(b, p)), ORANGE, true));
  const k = 4 * proPixel(), [mx, my] = skizze.maus;
  if (w !== 'wahl' && w !== 'mass') for (const d of [[[mx - k, my], [mx + k, my]], [[mx, my - k], [mx, my + k]]]) gSkizze.add(linie(d.map(p => inWelt(b, p)), ORANGE, true));
  if (e) [...$('eingabe').querySelectorAll('input')].forEach((i, n) => { if (!i.dataset.fest) i.value = rund(e.werte[n], 0.01); });
  const fertig = schritt.formen.length && schritt.formen.every(f => skizze.bestimmt.has(f.id));
  hinweis(w === 'wahl' ? (fertig ? 'Vollständig bestimmt. ' : '') + HILFE.wahl : w === 'mass' ? HILFE.mass[skizze.bem.length] : HILFE[w][Math.min(P.length, HILFE[w].length - 1)]);
}
function punktZeigen(p, farbe, pixel) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(pixel * proPixel(), 12), new THREE.MeshBasicMaterial({ color: farbe, depthTest: false, side: THREE.DoubleSide }));
  m.setRotationFromMatrix(new THREE.Matrix4().makeBasis(vek(skizze.b.u), vek(skizze.b.v), vek(skizze.b.n)));
  m.position.copy(vek(inWelt(skizze.b, p))); m.renderOrder = 7;
  gSkizze.add(m);
}
function werkzeug(w) {
  if (!skizze) return;
  if (skizze.werkzeug === 'linie' && skizze.punkte.length >= 3) zugSchliessen();
  skizze.werkzeug = w; skizze.punkte = []; skizze.fang = []; skizze.bem = [];
  if (w !== 'wahl') { skizze.auswahl = []; skizze.zwangGewaehlt = null; }
  eingabeFelder(); knoepfe(); skizzeZeigen();
}
function formBei(p) {
  let bester = null, flaeche = Infinity;
  for (const f of skizze.schritt.formen) {
    const u = umriss(f), xs = u.map(q => q[0]), ys = u.map(q => q[1]);
    if (p[0] < Math.min(...xs) || p[0] > Math.max(...xs) || p[1] < Math.min(...ys) || p[1] > Math.max(...ys)) continue;
    const a = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    if (a < flaeche) { flaeche = a; bester = f; }
  }
  return bester;
}

const vorgabe = typ => ({
  extrusion: { abstand: 10, symmetrisch: false, wahlWirkung: 'auto', profile: [] },
  rotation: { winkel: 360, achse: 'y', wahlWirkung: 'auto', profile: [] },
  bohrung: { ebene: null, punkt: null, d: 5, tiefe: 0, art: 'einfach', d2: 10, t2: 3, gewinde: '', spiel: 0.2, glaenge: 0 },
  gewinde: { zyl: null, M: 'M6', spiel: 0.2, laenge: 0, ende: 'oben' },
  radius: { kanten: [], r: 2 },
  fase: { kanten: [], r: 1 },
}[typ]);
const aussen = formen => formen.map((_, i) => i).filter(i => !formen.some((_, j) => kinder(formen, j).includes(i)));
const skizzeVon = s => { const sk = doc.schritte.find(x => x.id === s.skizze); return { ...sk, formen: befehl?.basis?.skizzen.get(sk.id) ?? modell.skizzen.get(sk.id) ?? sk.formen }; };

function befehlStarten(typ, alt) {
  if (skizze) return;
  const flaeche = gewaehlteFlaeche;
  befehlZu();
  if (typ === 'skizze') {
    if (flaeche) return skizzeStarten(flaeche);
    befehl = { typ };
    for (const [art, farbe, mitte] of [['XY', 0x1f6feb, [30, -30]], ['XZ', 0x2f9e44, [30, 30]], ['YZ', 0xe03131, [-30, 30]]]) {
      const b = basis({ art }), netz = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }));
      netz.setRotationFromMatrix(new THREE.Matrix4().makeBasis(vek(b.u), vek(b.v), vek(b.n)));
      netz.position.copy(vek(inWelt(b, mitte)));
      netz.userData.ebene = { art };
      gHilfe.add(netz);
    }
    knoepfe();
    return hinweis('Wähle eine Ebene (blau = Boden) oder eine ebene Fläche.');
  }
  const stelle = alt ? doc.schritte.findIndex(s => s.id === alt.id) : doc.schritte.length;
  const entwurf = alt ? kopie(alt) : { id: ++doc.nr, typ, ...vorgabe(typ) };
  if (!alt && (typ === 'extrusion' || typ === 'rotation')) {
    const benutzt = new Set(doc.schritte.map(s => s.skizze));
    const alle = doc.schritte.filter(s => s.typ === 'skizze' && s.formen.length);
    const sk = alle.filter(s => !benutzt.has(s.id)).at(-1) ?? alle.at(-1);
    if (!sk) return hinweis('Zeichne zuerst eine Skizze.', true);
    entwurf.skizze = sk.id; entwurf.profile = aussen(sk.formen);
  }
  befehl = { typ, entwurf, alt: alt?.id, basis: bauen(doc.schritte.slice(0, stelle)) };
  leeren(gSkizze);
  if (typ === 'bohrung' || typ === 'gewinde') {
    for (const n of flaechenNetze(befehl.basis.koerper, () => new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))) { n.visible = false; gBasis.add(n); }
    if (typ === 'bohrung' && !alt && flaeche) bohrungAuf(flaeche.mitte, flaeche);
  }
  panel(); knoepfe(); verlaufZeigen(); vorschau();
}
function befehlZu() {
  if (!befehl) return;
  befehl = null; $('panel').hidden = true; leeren(gHilfe); leeren(gBasis);
}
function abbrechen() { befehlZu(); neuBauen(); }
function uebernehmen() {
  if (!befehl?.entwurf || $('panel').querySelector('.haupt').disabled) return;
  const e = befehl.entwurf, i = doc.schritte.findIndex(s => s.id === e.id);
  if (i < 0) doc.schritte.push(e); else doc.schritte[i] = e;
  const erster = !modell.koerper;
  befehlZu(); festhalten(); neuBauen();
  if (erster) einpassen();
}
function panel() {
  const e = befehl.entwurf, f = [];
  const zahlFeld = (id, label, wert = e[id]) => f.push([label, Object.assign(document.createElement('input'), { value: wert, inputMode: 'decimal', name: id })]);
  const wahlFeld = (id, label, optionen, wert = e[id]) => {
    const s = document.createElement('select'); s.name = id;
    s.append(...optionen.map(([v, t]) => new Option(t, v)));
    s.value = String(wert);
    f.push([label, s]);
  };
  const wirkung = () => wahlFeld('wahlWirkung', 'Wirkung', [['auto', 'Automatisch'], ['verbinden', 'Hinzufügen'], ['ausschneiden', 'Wegschneiden']]);
  if (e.typ === 'extrusion') { zahlFeld('abstand', 'Abstand (mm)'); wahlFeld('symmetrisch', 'Richtung', [[false, 'Eine Seite'], [true, 'Beide, mittig']]); wirkung(); }
  if (e.typ === 'rotation') { wahlFeld('achse', 'Drehachse', [['y', 'Grün, senkrecht'], ['x', 'Rot, waagrecht']]); zahlFeld('winkel', 'Winkel (°)'); wirkung(); }
  const groessen = Object.keys(METRISCH).map(m => [m, `${m} × ${METRISCH[m]}`]);
  if (e.typ === 'gewinde') {
    wahlFeld('M', 'Grösse', groessen);
    zahlFeld('laenge', 'Länge (0 = ganz)');
    wahlFeld('ende', 'Beginnt', [['oben', 'Am Ende oben / hinten'], ['unten', 'Am Ende unten / vorne']]);
    zahlFeld('spiel', 'Spiel im ⌀');
  }
  if (e.typ === 'bohrung') {
    wahlFeld('gewinde', 'Gewinde', [['', 'Ohne'], ...groessen], e.gewinde ?? '');
    if (e.gewinde) { zahlFeld('spiel', 'Spiel im ⌀', e.spiel ?? 0.2); zahlFeld('glaenge', 'Gewinde (0 = ganz)', e.glaenge ?? 0); }
    else zahlFeld('d', '⌀ Bohrung');
    wahlFeld('durch', 'Tiefe', [['ja', 'Durchgehend'], ['nein', 'Bis Mass']], e.tiefe > 0 ? 'nein' : 'ja');
    if (e.tiefe > 0) zahlFeld('tiefe', 'Tiefe (mm)');
    wahlFeld('art', 'Kopf', [['einfach', 'Ohne'], ['zylinder', 'Zylindersenkung'], ['kegel', 'Kegelsenkung']]);
    if (e.art !== 'einfach') zahlFeld('d2', '⌀ Senkung');
    if (e.art === 'zylinder') zahlFeld('t2', 'Senktiefe');
    if (e.punkt) { zahlFeld('px', 'Position X', rund(e.punkt[0], 0.001)); zahlFeld('py', 'Position Y', rund(e.punkt[1], 0.001)); }
  }
  if (e.typ === 'radius') zahlFeld('r', 'Radius (mm)');
  if (e.typ === 'fase') zahlFeld('r', 'Fase (mm)');
  $('panel').hidden = false;
  $('panel').querySelector('h2').textContent = `${NAMEN[e.typ][0]} ${NAMEN[e.typ][1]}`;
  $('felder').replaceChildren(...f.map(([text, el]) => { const l = document.createElement('label'); l.append(text, el); return l; }));
}
$('felder').addEventListener('input', ev => {
  const e = befehl.entwurf, el = ev.target, n = el.name, x = zahl(el.value);
  if (el.tagName === 'SELECT') {
    if (n === 'symmetrisch') e[n] = el.value === 'true';
    else if (n === 'durch') e.tiefe = el.value === 'ja' ? 0 : 5;
    else e[n] = el.value;
    if (n === 'durch' || n === 'art' || n === 'gewinde') panel();
  } else if (x != null) {
    if (n === 'px') e.punkt[0] = x; else if (n === 'py') e.punkt[1] = x; else e[n] = x;
  } else return;
  vorschau();
});
$('panel').onsubmit = ev => { ev.preventDefault(); uebernehmen(); };
$('abbrechen').onclick = abbrechen;

function wirkungSetzen(e) {
  const aufFlaeche = skizzeVon(e)?.ebene.art === 'flaeche';
  e.wirkung = e.wahlWirkung !== 'auto' ? e.wahlWirkung : e.typ === 'extrusion' && aufFlaeche && e.abstand < 0 ? 'ausschneiden' : 'verbinden';
}
let geplant = 0;
function vorschau() { cancelAnimationFrame(geplant); geplant = requestAnimationFrame(vorschauJetzt); }
function vorschauJetzt() {
  if (!befehl?.entwurf) return;
  const e = befehl.entwurf, ok = $('panel').querySelector('.haupt');
  if (e.skizze) wirkungSetzen(e);
  const fehlt = e.typ === 'gewinde' ? (e.zyl ? '' : 'Klicke auf eine runde Fläche: einen Bolzen oder eine Bohrung.')
    : e.typ === 'bohrung' ? (e.punkt ? '' : 'Klicke auf die Fläche, in die gebohrt werden soll.')
    : e.kanten ? (e.kanten.length ? '' : 'Klicke die Kanten an.') : (e.profile.length ? '' : 'Klicke die Fläche in der Skizze an.');
  const i = doc.schritte.findIndex(s => s.id === e.id);
  const liste = i < 0 ? [...doc.schritte, e] : doc.schritte.map((s, k) => k === i ? e : s);
  const r = fehlt ? befehl.basis : bauen(liste);
  koerperZeigen(r.koerper, r.gewinde);
  const fehler = fehlt ? '' : r.fehler.get(e.id) || '';
  ok.disabled = !!(fehlt || fehler);
  const M = e.typ === 'gewinde' ? e.zyl && e.M : e.typ === 'bohrung' && e.gewinde;
  const gewindeText = M ? `${e.zyl?.aussen ? 'Aussengewinde' : 'Innengewinde'}, ${e.zyl?.aussen ? 'Bolzen' : 'Kernloch'} ⌀ ${+mass(M, !!e.zyl?.aussen, e.spiel).toFixed(2)}.${parseFloat(M.slice(1)) < 5 ? ' Unter M5 druckt ein Gewinde meist schlecht.' : ''}` : '';
  $('panel-info').textContent = M ? gewindeText : e.kanten ? `${e.kanten.length} Kante(n) gewählt` : e.skizze ? (e.wirkung === 'ausschneiden' ? 'Wird weggeschnitten.' : 'Wird hinzugefügt.') : '';
  const text = { extrusion: 'Abstand tippen oder am Pfeil ziehen. Profile anklicken zum An- und Abwählen. Enter = OK', rotation: 'Profile anklicken, Achse wählen. Enter = OK', bohrung: 'Klick versetzt die Bohrung. Enter = OK', gewinde: 'Eine andere runde Fläche anklicken wechselt. Enter = OK', radius: 'Kanten anklicken (nochmals = abwählen). Enter = OK', fase: 'Kanten anklicken (nochmals = abwählen). Enter = OK' }[e.typ];
  hinweis(fehler || fehlt || text, !!fehler);
  hilfenZeigen();
}
function hilfenZeigen() {
  leeren(gHilfe);
  const e = befehl.entwurf;
  if (e.skizze) {
    const sk = skizzeVon(e), b = befehl.basis.ebenen.get(sk.id);
    if (!b) return;
    sk.formen.forEach((f, i) => {
      const form = new THREE.Shape(umriss(f).map(p => new THREE.Vector2(...p)));
      form.holes = kinder(sk.formen, i).map(j => new THREE.Path(umriss(sk.formen[j]).map(p => new THREE.Vector2(...p))));
      const an = e.profile.includes(i);
      const netz = new THREE.Mesh(new THREE.ShapeGeometry(form), new THREE.MeshBasicMaterial({ color: an ? BLAU : 0x8b95a7, transparent: true, opacity: an ? 0.3 : 0.15, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
      netz.setRotationFromMatrix(new THREE.Matrix4().makeBasis(vek(b.u), vek(b.v), vek(b.n)));
      netz.position.copy(vek(b.o));
      netz.userData.profil = i; netz.renderOrder = 3;
      gHilfe.add(netz, formLinie(b, f, an ? BLAU : 0x8b95a7, true));
    });
    if (e.typ === 'rotation') gHilfe.add(linie([mal(e.achse === 'x' ? b.u : b.v, -150), mal(e.achse === 'x' ? b.u : b.v, 150)].map(p => plus(b.o, p)), e.achse === 'x' ? 0xe03131 : 0x2f9e44, true));
    if (e.typ === 'extrusion' && e.profile.length) {
      const u = umriss(sk.formen[e.profile[0]] ?? sk.formen[0]);
      const mitte = [u.reduce((s, p) => s + p[0], 0) / u.length, u.reduce((s, p) => s + p[1], 0) / u.length];
      const spitze = inWelt(b, mitte, e.symmetrisch ? Math.abs(e.abstand) / 2 : e.abstand);
      const pfeil = new THREE.Mesh(new THREE.ConeGeometry(3, 9, 20), new THREE.MeshBasicMaterial({ color: ORANGE, depthTest: false }));
      pfeil.position.copy(vek(spitze));
      pfeil.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vek(mal(b.n, e.symmetrisch || e.abstand >= 0 ? 1 : -1)));
      pfeil.userData.pfeil = { von: inWelt(b, mitte), n: b.n }; pfeil.renderOrder = 6;
      gHilfe.add(pfeil, linie([inWelt(b, mitte), spitze], ORANGE, true));
    }
  }
  const alle = e.kanten ? kantenBeschreiben(befehl.basis.koerper) : [], an_ = new Set((e.kanten ?? []).map(x => kanteFinden(alle, x)));
  if (e.kanten) for (const [nr, k] of (befehl.basis.koerper?.edges ?? []).entries()) {
    const an = an_.has(nr);
    const l = linie(kantenPunkte(k), an ? ORANGE : 0x5c6b85, true);
    l.userData.kante = nr;
    l.material.transparent = !an; l.material.opacity = an ? 1 : 0.45;
    gHilfe.add(l);
  }
}
function bohrungAuf(punktWelt, flaeche) {
  const e = befehl.entwurf;
  e.ebene = { art: 'flaeche', mitte: flaeche.mitte, normal: flaeche.normal };
  e.punkt = inEbene(basis(e.ebene), punktWelt).map(x => rund(x, 0.5));
}
function bearbeiten(id) {
  if (befehl || skizze) return;
  const s = doc.schritte.find(x => x.id === id);
  if (s.typ === 'skizze') skizzeStarten(s.ebene, s); else befehlStarten(s.typ, s);
}

const strahl = new THREE.Raycaster();
function treffer(ev, objekte) {
  const r = canvas.getBoundingClientRect();
  strahl.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, 1 - (ev.clientY - r.top) / r.height * 2), aktiveKamera());
  strahl.params.Line.threshold = kamera.position.distanceTo(orbit.target) / 120;
  return strahl.intersectObjects(objekte, false);
}
let gedrueckt = null, zieht = null;
const zeiger = new Map();
let geste = null, ersterPunkt = false;
const zweiFinger = () => { const [p, q] = [...zeiger.values()]; return { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, d: Math.hypot(p[0] - q[0], p[1] - q[1]) || 1 }; };
function gesteBeginnen() {
  if (ersterPunkt) { skizze.punkte = []; skizze.fang = []; ersterPunkt = false; eingabeFelder(); }
  if (skizze.zieht?.bewegt) skizzeRueck();
  skizze.zieht = null; zieht = null; gedrueckt = null;
  geste = zweiFinger(); skizzeZeigen();
}
function gesteBewegen() {
  const neu = zweiFinger();
  const vorher = fangen({ clientX: geste.x, clientY: geste.y }).roh;
  blick.hoehe = Math.max(5, Math.min(2000, blick.hoehe * geste.d / neu.d));
  const nachher = fangen({ clientX: neu.x, clientY: neu.y }).roh;
  blick.x += vorher[0] - nachher[0]; blick.y += vorher[1] - nachher[1];
  geste = neu; flachStellen(); skizzeZeigen();
}
function zeigerWeg(ev) {
  if (!zeiger.delete(ev.pointerId) || !geste) return false;
  if (!zeiger.size) geste = null;
  return true;
}
canvas.addEventListener('pointercancel', ev => { zeigerWeg(ev); if (skizze) skizze.zieht = null; zieht = null; gedrueckt = null; });
canvas.addEventListener('pointerdown', ev => {
  finger = ev.pointerType === 'touch';
  if (finger) { if (ev.isPrimary) { zeiger.clear(); geste = null; } zeiger.set(ev.pointerId, [ev.clientX, ev.clientY]); }
  if (skizze && geste) return;
  if (skizze && zeiger.size === 2) return gesteBeginnen();
  if (!skizze && zeiger.size > 1) { gedrueckt = null; return; }
  gedrueckt = [ev.clientX, ev.clientY];
  ersterPunkt = false;
  if (skizze) {
    canvas.setPointerCapture(ev.pointerId);
    if (finger && !skizze.punkte.length && !['wahl', 'mass'].includes(skizze.werkzeug)) {
      const f = fangen(ev); skizze.maus = f.p; skizze.fangBezug = f.bezug; setzen(); ersterPunkt = true; return;
    }
    if (ev.button !== 0) { zieht = { art: 'schieben', x: ev.clientX, y: ev.clientY }; return; }
    if (skizze.werkzeug === 'wahl') {
      const { roh } = fangen(ev), el = elementBei(roh), eigen = el && !el.ext && !['O', 'X', 'Y'].includes(el.f);
      const form = eigen ? null : formBei(roh);
      const teil = eigen ? el : form && { art: 'form', f: form.id };
      skizze.zieht = { el, teil, von: roh, formen: kopie(skizze.schritt.formen), bewegt: false };
    }
    return;
  }
  const pfeil = befehl && treffer(ev, gHilfe.children.filter(o => o.userData.pfeil))[0];
  if (pfeil) { orbit.enabled = false; zieht = { art: 'pfeil', ...pfeil.object.userData.pfeil }; canvas.setPointerCapture(ev.pointerId); }
});
canvas.addEventListener('pointermove', ev => {
  if (zeiger.has(ev.pointerId)) zeiger.set(ev.pointerId, [ev.clientX, ev.clientY]);
  if (skizze) {
    if (geste) { if (zeiger.size >= 2) gesteBewegen(); return; }
    if (zieht?.art === 'schieben') {
      blick.x -= (ev.clientX - zieht.x) * proPixel(); blick.y += (ev.clientY - zieht.y) * proPixel();
      zieht.x = ev.clientX; zieht.y = ev.clientY;
      flachStellen(); return skizzeZeigen();
    }
    const f = fangen(ev);
    skizze.maus = f.p; skizze.fangBezug = f.bezug;
    if (skizze.zieht?.teil) ziehen(f.roh);
    const r = canvas.getBoundingClientRect();
    Object.assign($('eingabe').style, { left: `${ev.clientX - r.left + 18}px`, top: `${ev.clientY - r.top + 18}px` });
    return skizzeZeigen();
  }
  if (zieht?.art === 'pfeil') {
    treffer(ev, []);
    const aufStrahl = new THREE.Vector3(), aufAchse = new THREE.Vector3();
    strahl.ray.distanceSqToSegment(vek(plus(zieht.von, mal(zieht.n, -1000))), vek(plus(zieht.von, mal(zieht.n, 1000))), aufStrahl, aufAchse);
    const h = skalar(minus(aufAchse.toArray(), zieht.von), zieht.n), e = befehl.entwurf;
    const wert = rund(e.symmetrisch ? Math.abs(h) * 2 : h, 0.5);
    if (wert) { e.abstand = wert; $('felder').querySelector('[name=abstand]').value = wert; vorschau(); }
  }
});
canvas.addEventListener('pointerup', ev => {
  if (zeigerWeg(ev)) return;
  const klick = gedrueckt && Math.hypot(ev.clientX - gedrueckt[0], ev.clientY - gedrueckt[1]) < (finger ? 12 : 5);
  const war = zieht; zieht = null; gedrueckt = null;
  if (skizze) {
    const z = skizze.zieht; skizze.zieht = null;
    if (ev.button !== 0) return;
    const f = fangen(ev);
    if (ersterPunkt) { ersterPunkt = false; if (klick) return; }
    if (skizze.werkzeug === 'mass') return bemassen(f.roh);
    if (skizze.werkzeug !== 'wahl') { skizze.maus = f.p; skizze.fangBezug = f.bezug; return setzen(); }
    if (z && !z.bewegt) {
      const i = z.el ? skizze.auswahl.findIndex(x => gleich(x, z.el)) : -1;
      if (!z.el) skizze.auswahl = [];
      else if (i >= 0) skizze.auswahl.splice(i, 1);
      else skizze.auswahl.push(z.el);
      skizze.zwangGewaehlt = null;
    }
    knoepfe(); return skizzeZeigen();
  }
  if (war?.art === 'pfeil') { orbit.enabled = true; return; }
  if (!klick || ev.button !== 0) return;
  const flaechen = () => treffer(ev, gKoerper.children.filter(o => o.isMesh));
  if (befehl?.typ === 'skizze') {
    const t = treffer(ev, [...gHilfe.children, ...gKoerper.children.filter(o => o.isMesh)])[0];
    if (!t) return;
    if (t.object.userData.ebene) return skizzeStarten(t.object.userData.ebene);
    if (t.object.userData.eben) return skizzeStarten({ art: 'flaeche', mitte: t.object.userData.mitte, normal: t.object.userData.normal });
    return hinweis('Skizzieren geht nur auf ebenen Flächen.', true);
  }
  if (befehl) {
    const e = befehl.entwurf;
    if (e.skizze) {
      const t = treffer(ev, gHilfe.children.filter(o => o.userData.profil !== undefined));
      if (!t.length) return;
      const i = t.at(-1).object.userData.profil;
      e.profile = e.profile.includes(i) ? e.profile.filter(x => x !== i) : [...e.profile, i];
    } else if (e.kanten) {
      const t = treffer(ev, gHilfe.children.filter(o => o.userData.kante !== undefined))[0];
      if (!t) return;
      const alle = kantenBeschreiben(befehl.basis.koerper), nr = t.object.userData.kante;
      const da = e.kanten.findIndex(x => kanteFinden(alle, x) === nr);
      if (da < 0) e.kanten.push(alle[nr]); else e.kanten.splice(da, 1);
    } else if (e.typ === 'gewinde') {
      const z = treffer(ev, gBasis.children)[0]?.object.userData.zyl;
      if (!z) return hinweis('Ein Gewinde geht nur auf eine runde Fläche.', true);
      e.zyl = zylinderFinden(befehl.basis.koerper, z); e.M = naechste(2 * z.r, z.aussen); panel();
    } else {
      const t = treffer(ev, gBasis.children)[0];
      if (!t) return;
      if (!t.object.userData.eben) return hinweis('Bohren geht nur in ebene Flächen.', true);
      bohrungAuf(t.point.toArray(), t.object.userData); panel();
    }
    return vorschau();
  }
  const t = flaechen()[0];
  for (const o of gKoerper.children) if (o.isMesh) o.material.emissive.setHex(0);
  gewaehlteFlaeche = null;
  if (t?.object.userData.eben) {
    gewaehlteFlaeche = { art: 'flaeche', mitte: t.object.userData.mitte, normal: t.object.userData.normal };
    t.object.material.emissive.setHex(0x3a2a00);
  }
  ruheHinweis();
});
canvas.addEventListener('wheel', ev => {
  if (!skizze) return;
  ev.preventDefault();
  const vorher = fangen(ev).roh;
  blick.hoehe = Math.max(5, Math.min(2000, blick.hoehe * Math.exp(ev.deltaY * 0.0015)));
  const nachher = fangen(ev).roh;
  blick.x += vorher[0] - nachher[0]; blick.y += vorher[1] - nachher[1];
  flachStellen(); skizzeZeigen();
}, { passive: false });
canvas.addEventListener('contextmenu', ev => ev.preventDefault());

addEventListener('keydown', ev => {
  const feld = ev.target.matches('input, select');
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); if (skizze) return skizzeRueck(); return geheZu(hist.pos + (ev.shiftKey ? 1 : -1)); }
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (skizze) {
    if (ev.key === 'Escape') {
      if (skizze.punkte.length || skizze.bem.length) { skizze.punkte = []; skizze.bem = []; eingabeFelder(); skizzeZeigen(); }
      else { skizze.auswahl = []; skizze.zwangGewaehlt = null; werkzeug('wahl'); }
      return;
    }
    if (ev.key === 'Enter') { ev.preventDefault(); if (skizze.punkte.length) { if (skizze.werkzeug === 'linie' && !feld && skizze.punkte.length >= 3) zugSchliessen(); else setzen(); } else skizzeBeenden(); return; }
    if (feld) return;
    if (ev.key === 'Tab' && skizze.punkte.length) { ev.preventDefault(); $('eingabe').querySelector('input').select(); return; }
    if (/^[0-9.,-]$/.test(ev.key) && skizze.punkte.length) { const i = $('eingabe').querySelector('input'); i.value = ''; i.focus(); return; }
    if (ev.key === 'Delete' || ev.key === 'Backspace') return loeschenAuswahl();
    const w = { r: 'rechteck', c: 'kreis', s: 'langloch', l: 'linie', d: 'mass' }[ev.key.toLowerCase()];
    if (w) werkzeug(w);
    return;
  }
  if (ev.key === 'Escape') return befehl ? abbrechen() : undefined;
  if (ev.key === 'Enter' && befehl && !feld) return uebernehmen();
  if (feld || befehl) return;
  const b = { k: 'skizze', e: 'extrusion', o: 'rotation', h: 'bohrung', t: 'gewinde', f: 'radius', g: 'fase' }[ev.key.toLowerCase()];
  if (b && !document.querySelector(`[data-befehl=${b}]`).disabled) befehlStarten(b);
});
for (const b of document.querySelectorAll('[data-befehl]')) b.onclick = () => { if (befehl?.typ === b.dataset.befehl) abbrechen(); else befehlStarten(b.dataset.befehl); b.blur(); };
for (const b of document.querySelectorAll('[data-werkzeug]')) b.onclick = () => { werkzeug(b.dataset.werkzeug); b.blur(); };
for (const b of document.querySelectorAll('[data-ansicht]')) b.onclick = () => ansicht(b.dataset.ansicht);
$('fertig').onclick = skizzeBeenden;
for (const b of document.querySelectorAll('[data-zwang]')) b.onclick = () => { zwangSetzen(b.dataset.zwang); b.blur(); };
$('echt').onclick = () => { gewindeEcht = !gewindeEcht; $('echt').classList.toggle('aktiv', gewindeEcht); $('echt').blur(); if (!befehl && !skizze) neuBauen(); };
$('rueck').onclick = () => {
  if (!skizze) return geheZu(hist.pos - 1);
  if (skizze.punkte.length || skizze.bem.length) { skizze.punkte = []; skizze.fang = []; skizze.masse = []; skizze.bem = []; eingabeFelder(); skizzeZeigen(); }
  else skizzeRueck();
};
$('weg').onclick = () => { loeschenAuswahl(); $('weg').blur(); };
$('vor').onclick = () => geheZu(hist.pos + 1);
$('neu').onclick = () => {
  if (doc.schritte.length && !confirm('Alles leeren? Mit «Rückgängig» holst du es zurück.')) return;
  befehlZu(); if (skizze) { skizze.schritt.formen = []; skizzeBeenden(); }
  doc = { schritte: [], nr: 0 }; festhalten(); neuBauen();
};
function laden(blob, name) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
async function exportieren(tun) {
  if (!modell.koerper || befehl || skizze) return;
  try { await tun(await echterKoerper()); ruheHinweis(); }
  catch (e) { console.error(e); hinweis('Das hat nicht geklappt: ' + e.message, true); }
}
$('step').onclick = () => exportieren(k => laden(k.blobSTEP(), 'zeichnung.step'));

const gastgeber = window.parent !== window ? window.parent.cadGastgeber : null;
$('zumslicer').hidden = !gastgeber;
$('zumslicer').onclick = () => exportieren(k => gastgeber.uebernehmen(k.blobSTL({ tolerance: 0.01, angularTolerance: 0.1, binary: true }), JSON.parse(JSON.stringify(doc))));
$('abbruch').onclick = () => gastgeber.abbrechen();
function leerRaeumen() { if (befehl) befehlZu(); if (skizze) skizzeBeenden(); }
function zeigen(neu) { doc = neu; befehlZu(); neuBauen(); einpassen(); }
const steuerung = {
  laden(zeichnung) {
    if (!Array.isArray(zeichnung?.schritte)) return;
    leerRaeumen();
    beiseite ??= { doc: JSON.stringify(doc), stapel: [...hist.stapel], pos: hist.pos };
    hist.stapel.length = 0; hist.pos = -1;
    doc = angleichen(JSON.parse(JSON.stringify(zeichnung))); festhalten(); zeigen(doc);
    $('abbruch').hidden = false; $('zumslicer').textContent = 'Änderung übernehmen';
  },
  ende() {
    if (!beiseite) return;
    leerRaeumen();
    hist.stapel.length = 0; hist.stapel.push(...beiseite.stapel); hist.pos = beiseite.pos;
    const alt = JSON.parse(beiseite.doc); beiseite = null; zeigen(alt);
    $('abbruch').hidden = true; $('zumslicer').textContent = 'In den Slicer übernehmen';
  },
};

const schmal = matchMedia('(max-width: 760px)');
function panelPlatz() {
  if (schmal.matches) { document.body.insertBefore($('panel'), document.querySelector('footer')); $('g-datei').append($('fertig')); }
  else { $('buehne').insertBefore($('panel'), $('eingabe')); $('g-skizze').append($('fertig')); }
}
schmal.addEventListener('change', panelPlatz); panelPlatz();

window.cad = { get doc() { return doc; }, get modell() { return modell; }, get befehl() { return befehl; }, get skizze() { return skizze; }, bildschirm };
(async () => {
  const t0 = performance.now();
  try { await kernLaden(); } catch (e) { return hinweis('Der CAD-Kern konnte nicht geladen werden: ' + e.message, true); }
  window.cad.ladezeit = Math.round(performance.now() - t0);
  try { const d = JSON.parse(localStorage.getItem(SPEICHER)); if (Array.isArray(d?.schritte)) doc = angleichen(d); } catch {}
  festhalten(); neuBauen(); einpassen();
  gastgeber?.bereit(steuerung);
})();
