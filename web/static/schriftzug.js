import * as THREE from 'three';
import { OrbitControls } from './lib/examples/OrbitControls.js';
import opentype from './lib/opentype.module.js';

export const SCHRIFTEN = [
  ['Pacifico-Regular', 'Pacifico'], ['Lobster-Regular', 'Lobster'], ['Courgette-Regular', 'Courgette'],
  ['GreatVibes-Regular', 'Great Vibes'], ['DancingScript', 'Dancing Script'],
];
const S = 1000;
const MAX_BREITE = 252;
const STEG = 2.6;
const UEBERLAPP = 1.0;

let C;
export function ladeClipper() {
  if (window.ClipperLib) return Promise.resolve(C = window.ClipperLib);
  return new Promise((ok, nein) => {
    const s = document.createElement('script');
    s.src = new URL('./lib/clipper.js', import.meta.url).href;
    s.onload = () => ok(C = window.ClipperLib);
    s.onerror = () => nein(new Error('Clipper nicht geladen'));
    document.head.appendChild(s);
  });
}
const geladen = new Map();
export async function ladeSchrift(name) {
  if (!geladen.has(name)) {
    geladen.set(name, fetch(new URL(`./lib/schriften/${name}.ttf`, import.meta.url))
      .then(r => { if (!r.ok) throw new Error('Schrift nicht geladen'); return r.arrayBuffer(); })
      .then(b => opentype.parse(b))
      .catch(e => { geladen.delete(name); throw e; }));
  }
  return geladen.get(name);
}

export function zuege(glyph, x, groesse) {
  const aus = [];
  let zug = [], px = 0, py = 0;
  const punkt = (a, b) => zug.push({ X: Math.round(a * S), Y: Math.round(-b * S) });
  const fertig = () => { if (zug.length > 2) aus.push(zug); zug = []; };
  for (const c of glyph.getPath(x, 0, groesse).commands) {
    if (c.type === 'M') { fertig(); punkt(c.x, c.y); }
    else if (c.type === 'L') punkt(c.x, c.y);
    else if (c.type === 'Q' || c.type === 'C') {
      const n = 12;
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t;
        if (c.type === 'Q') punkt(u * u * px + 2 * u * t * c.x1 + t * t * c.x, u * u * py + 2 * u * t * c.y1 + t * t * c.y);
        else punkt(u * u * u * px + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
                   u * u * u * py + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y);
      }
    } else if (c.type === 'Z') fertig();
    if (c.x !== undefined) { px = c.x; py = c.y; }
  }
  fertig();
  return aus;
}
export function verknuepfe(art, a, b, baum = false) {
  C ||= window.ClipperLib;
  const c = new C.Clipper();
  if (a.length) c.AddPaths(a, C.PolyType.ptSubject, true);
  if (b && b.length) c.AddPaths(b, C.PolyType.ptClip, true);
  const aus = baum ? new C.PolyTree() : new C.Paths();
  c.Execute(art, aus, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return aus;
}
export const vereine = (a, b) => verknuepfe((C ||= window.ClipperLib).ClipType.ctUnion, a, b);
export function versetze(pfade, mm) {
  C ||= window.ClipperLib;
  const o = new C.ClipperOffset(2, 0.02 * S);
  o.AddPaths(pfade, C.JoinType.jtRound, C.EndType.etClosedPolygon);
  const aus = new C.Paths();
  o.Execute(aus, mm * S);
  return aus;
}
const verschiebe = (pfade, dx) => pfade.map(p => p.map(q => ({ X: q.X + Math.round(dx * S), Y: q.Y })));
const beruehrt = (a, b) => a.length > 0 && b.length > 0 && verknuepfe(C.ClipType.ctIntersection, a, b).length > 0;
export function grenzen(pfade) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pfade) for (const q of p) { x0 = Math.min(x0, q.X); x1 = Math.max(x1, q.X); y0 = Math.min(y0, q.Y); y1 = Math.max(y1, q.Y); }
  return { x0: x0 / S, y0: y0 / S, x1: x1 / S, y1: y1 / S };
}
const rechteck = (x0, y0, x1, y1) => [{ X: Math.round(x0 * S), Y: Math.round(y0 * S) }, { X: Math.round(x1 * S), Y: Math.round(y0 * S) },
  { X: Math.round(x1 * S), Y: Math.round(y1 * S) }, { X: Math.round(x0 * S), Y: Math.round(y1 * S) }];

function verbinde(flaeche) {
  let stege = 0;
  for (let runde = 0; runde < 80; runde++) {
    const baum = verknuepfe(C.ClipType.ctUnion, flaeche, null, true);
    const inseln = baum.Childs().map(n => n.Contour());
    if (inseln.length <= 1) return { flaeche, stege, teile: inseln.length };
    const dicht = inseln.map(k => {
      const aus = [];
      for (let i = 0; i < k.length; i++) {
        const a = k[i], b = k[(i + 1) % k.length], n = Math.max(1, Math.ceil(Math.hypot(b.X - a.X, b.Y - a.Y) / (0.8 * S)));
        for (let j = 0; j < n; j++) aus.push([a.X + (b.X - a.X) * j / n, a.Y + (b.Y - a.Y) * j / n]);
      }
      return aus;
    });
    let klein = 0;
    const flaecheVon = k => Math.abs(C.Clipper.Area(k));
    for (let i = 1; i < inseln.length; i++) if (flaecheVon(inseln[i]) < flaecheVon(inseln[klein])) klein = i;
    let best = null;
    for (let i = 0; i < dicht.length; i++) {
      if (i === klein) continue;
      for (const a of dicht[klein]) for (const b of dicht[i]) {
        const d = (a[0] - b[0]) ** 2 + 6 * (a[1] - b[1]) ** 2;
        if (!best || d < best.d) best = { d, a, b };
      }
    }
    const { a, b } = best;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ex = (b[0] - a[0]) / l, ey = (b[1] - a[1]) / l;
    const h = STEG / 2 * S, t = 1.2 * S;
    const p = (x, y) => ({ X: Math.round(x), Y: Math.round(y) });
    const steg = [p(a[0] - ex * t - ey * h, a[1] - ey * t + ex * h), p(a[0] - ex * t + ey * h, a[1] - ey * t - ex * h),
                  p(b[0] + ex * t + ey * h, b[1] + ey * t - ex * h), p(b[0] + ex * t - ey * h, b[1] + ey * t + ex * h)];
    if (!C.Clipper.Orientation(steg)) steg.reverse();
    flaeche = vereine(flaeche, [steg]);
    stege++;
  }
  throw new Error('Der Schriftzug liess sich nicht verbinden.');
}

export function setze(font, { text, hoehe, enger, staerke, sockel }) {
  C ||= window.ClipperLib;
  const gross = font.charToGlyph('H').getBoundingBox();
  const groesse = hoehe * font.unitsPerEm / (gross.y2 - gross.y1);
  const zeichen = font.stringToGlyphs(text);
  const fehlend = [...text].filter(z => z !== ' ' && font.charToGlyphIndex(z) === 0);
  let x = 0, alles = [], kern = [], luecke = false;
  zeichen.forEach((g, i) => {
    const roh = zuege(g, x, groesse);
    let vor = (g.advanceWidth || 0) * groesse / font.unitsPerEm;
    if (i + 1 < zeichen.length) vor += font.getKerningValue(g, zeichen[i + 1]) * groesse / font.unitsPerEm;
    if (!roh.length) { x += vor * 0.55; luecke = true; return; }
    let form = vereine(roh, null);
    if (staerke > 0) form = versetze(form, staerke);
    let rueck = 0;
    if (kern.length && !luecke) {
      const innen = versetze(form, -UEBERLAPP / 2);
      const grenze = Math.min(vor * 0.45, hoehe * 0.4);
      while (rueck < grenze && !beruehrt(kern, verschiebe(innen, -rueck))) rueck += 0.4;
      if (!beruehrt(kern, verschiebe(innen, -rueck))) rueck = 0;
    }
    if (kern.length && !luecke) rueck += enger;
    form = verschiebe(form, -rueck);
    alles = vereine(alles, form);
    kern = versetze(form, -UEBERLAPP / 2);
    x += vor - rueck;
    luecke = false;
  });
  if (!alles.length) return null;
  if (sockel) {
    const b = grenzen(alles);
    const unten = Math.min(b.y0, -hoehe * 0.06);
    alles = vereine(alles, [rechteck(b.x0, unten, b.x1, Math.max(1.8, unten + 4))]);
  }
  const { flaeche, stege, teile } = verbinde(alles);
  const rein = versetze(versetze(flaeche, 0.07), -0.03);
  return { flaeche: rein, stege, teile: teile && verknuepfe(C.ClipType.ctUnion, rein, null, true).Childs().length, fehlend };
}

export function koerper(flaeche, dicke) {
  const baum = verknuepfe(C.ClipType.ctUnion, flaeche, null, true);
  const b = grenzen(flaeche);
  const vektoren = k => k.map(q => new THREE.Vector2(q.X / S - b.x0, q.Y / S - b.y0));
  const formen = [];
  const besuche = knoten => {
    for (const n of knoten) {
      const f = new THREE.Shape(vektoren(n.Contour()));
      for (const loch of n.Childs()) { f.holes.push(new THREE.Path(vektoren(loch.Contour()))); besuche(loch.Childs()); }
      formen.push(f);
    }
  };
  besuche(baum.Childs());
  const g = new THREE.ExtrudeGeometry(formen, { depth: dicke, bevelEnabled: false, curveSegments: 1 });
  return { geom: g, breite: b.x1 - b.x0, tiefe: b.y1 - b.y0 };
}
export function winkelFuerPlatte(w, h) {
  for (let grad = 0; grad <= 45; grad++) {
    const r = grad * Math.PI / 180;
    if (w * Math.cos(r) + h * Math.sin(r) <= MAX_BREITE && w * Math.sin(r) + h * Math.cos(r) <= MAX_BREITE) return grad;
  }
  return null;
}
export function alsSTL(geom) {
  const g = geom.index ? geom.toNonIndexed() : geom;
  const p = g.attributes.position.array, n = p.length / 9;
  const buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
  v.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    let o = 84 + i * 50 + 12;
    for (let j = 0; j < 9; j++, o += 4) v.setFloat32(o, p[i * 9 + j], true);
  }
  return buf;
}

export async function start({ uebernehmen }) {
  C = await ladeClipper();
  const $ = id => document.getElementById(id);
  const auswahl = $('sz-schrift');
  auswahl.replaceChildren(...SCHRIFTEN.map(([datei, name]) => new Option(name, datei)));

  const leinwand = $('sz-vorschau');
  const renderer = new THREE.WebGLRenderer({ canvas: leinwand, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const szene = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(30, 2, 1, 5000);
  const licht = new THREE.DirectionalLight(0xffffff, 1.6);
  licht.position.set(-0.4, -0.7, 1);
  szene.add(new THREE.HemisphereLight(0xffffff, 0x606878, 1.6), licht);
  const stoff = new THREE.MeshLambertMaterial({ color: 0x3b82f6 });
  const netz = new THREE.Mesh(new THREE.BufferGeometry(), stoff);
  szene.add(netz);
  kamera.up.set(0, 1, 0);
  const orbit = new OrbitControls(kamera, leinwand);
  const zeichne = () => renderer.render(szene, kamera);
  orbit.addEventListener('change', zeichne);
  function passeAn() {
    const w = leinwand.clientWidth, h = leinwand.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    kamera.aspect = w / h;
    kamera.updateProjectionMatrix();
    zeichne();
  }
  new ResizeObserver(passeAn).observe(leinwand);

  let aktuell = null, lauf = 0, breiteZuletzt = 0;
  const werte = () => ({
    text: $('sz-text').value.replace(/\s+/g, ' ').trim(), hoehe: +$('sz-hoehe').value, enger: +$('sz-enger').value,
    staerke: +$('sz-staerke').value, sockel: $('sz-art').value === 'stehen',
  });
  async function neu() {
    const meins = ++lauf, w = werte(), dicke = +$('sz-dicke').value;
    for (const [id, einheit] of [['sz-hoehe', ' mm'], ['sz-dicke', ' mm'], ['sz-enger', ' mm'], ['sz-staerke', ' mm']]) $(id + '-wert').textContent = $(id).value + einheit;
    const meldung = (t, fehler) => { $('sz-info').textContent = t; $('sz-info').classList.toggle('fehler', !!fehler); };
    aktuell = null;
    $('sz-los').disabled = true;
    if (!w.text) { netz.geometry.dispose(); netz.geometry = new THREE.BufferGeometry(); zeichne(); return meldung('Gib oben deinen Text ein.'); }
    try {
      const font = await ladeSchrift(auswahl.value);
      if (meins !== lauf) return;
      const satz = setze(font, w);
      if (!satz) return meldung('Diese Zeichen gibt es in der Schrift nicht.', true);
      const { geom, breite, tiefe } = koerper(satz.flaeche, dicke);
      netz.geometry.dispose();
      netz.geometry = geom;
      netz.position.set(-breite / 2, -tiefe / 2, -dicke / 2);
      if (Math.abs(breite - breiteZuletzt) > breiteZuletzt * 0.12) {
        breiteZuletzt = breite;
        const abstandK = Math.max(breite / (kamera.aspect || 2), tiefe) * 2.1 + dicke * 2;
        kamera.position.set(abstandK * 0.1, -abstandK * 0.3, abstandK * 0.95);
        orbit.target.set(0, 0, 0);
        orbit.update();
      }
      zeichne();
      const grad = winkelFuerPlatte(breite, tiefe);
      const masse = `${Math.round(breite)} × ${Math.round(tiefe)} × ${dicke} mm`;
      if (satz.fehlend.length) return meldung(`${masse}. Diese Zeichen kennt die Schrift nicht: ${[...new Set(satz.fehlend)].join(' ')}`, true);
      if (satz.teile !== 1) return meldung('Der Schriftzug hängt noch nicht zusammen. Bitte ändere Schrift oder Abstand.', true);
      if (grad === null) return meldung(`${masse}: zu gross für die Druckplatte. Mach die Höhe kleiner oder den Text kürzer.`, true);
      aktuell = { geom, grad, text: w.text };
      $('sz-los').disabled = false;
      meldung(`${masse}, ein Stück` + (satz.stege ? `, ${satz.stege} Steg${satz.stege > 1 ? 'e' : ''} ergänzt` : '') + (grad ? ' (wird schräg auf die Platte gelegt)' : ''));
    } catch (e) {
      console.error(e);
      meldung('Der Schriftzug konnte nicht berechnet werden.', true);
    }
  }
  let warte = 0;
  const bald = () => { clearTimeout(warte); warte = setTimeout(neu, 180); };
  for (const id of ['sz-text', 'sz-hoehe', 'sz-dicke', 'sz-enger', 'sz-staerke']) $(id).addEventListener('input', bald);
  auswahl.addEventListener('change', () => { breiteZuletzt = 0; neu(); });
  $('sz-art').addEventListener('change', () => { $('sz-dicke').value = $('sz-art').value === 'stehen' ? 15 : 5; neu(); });
  $('sz-los').addEventListener('click', async () => {
    if (!aktuell) return;
    $('sz-los').disabled = true;
    const g = aktuell.geom.clone().rotateZ(aktuell.grad * Math.PI / 180);
    const name = 'Schriftzug ' + (aktuell.text.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 24) || '3D') + '.stl';
    await uebernehmen(new File([alsSTL(g)], name, { type: 'model/stl' }));
    g.dispose();
    $('sz-los').disabled = false;
  });
  await neu();
  return {};
}
