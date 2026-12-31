import * as THREE from 'three';
import { OrbitControls } from './lib/examples/OrbitControls.js';
import { SCHRIFTEN, alsSTL, ladeClipper, ladeSchrift, zuege, vereine, verknuepfe, versetze, grenzen } from './schriftzug.js';
import { KATEGORIEN, symbolName, symbolPfade, ladeSymbole, suche } from './symbole.js';
import { farbwahl } from './farbwahl.js';
import { dreimf } from './dreimf.js';

const S = 1000;
export const FORMEN = [['rund', 'Rechteck, abgerundet'], ['eckig', 'Rechteck'], ['oval', 'Oval'], ['kreis', 'Kreis'], ['sechseck', 'Sechseck']];
const punkt = (x, y) => ({ X: Math.round(x * S), Y: Math.round(y * S) });
const kreis = (cx, cy, r, n = 72) => Array.from({ length: n }, (_, i) => punkt(cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n)));
const minus = (a, b) => verknuepfe(window.ClipperLib.ClipType.ctDifference, a, b);
const schnitt = (a, b) => verknuepfe(window.ClipperLib.ClipType.ctIntersection, a, b);

export function umriss(form, b, h) {
  const x = b / 2, y = h / 2;
  if (form === 'eckig') return [[punkt(-x, -y), punkt(x, -y), punkt(x, y), punkt(-x, y)]];
  if (form === 'oval' || form === 'kreis') {
    const rx = form === 'kreis' ? Math.min(x, y) : x, ry = form === 'kreis' ? rx : y;
    return [Array.from({ length: 160 }, (_, i) => punkt(rx * Math.cos(2 * Math.PI * i / 160), ry * Math.sin(2 * Math.PI * i / 160)))];
  }
  if (form === 'sechseck') { const e = Math.min(y * 0.7, x * 0.35); return [[punkt(-x, 0), punkt(-x + e, -y), punkt(x - e, -y), punkt(x, 0), punkt(x - e, y), punkt(-x + e, y)]]; }
  const r = Math.min(x, y) * 0.28;
  return versetze([[punkt(-x + r, -y + r), punkt(x - r, -y + r), punkt(x - r, y - r), punkt(-x + r, y - r)]], r);
}
const ring = (form, innen, breite) => minus(versetze(form, -innen), versetze(form, -(innen + breite)));

function textFlaeche(font, zeilen) {
  const gross = font.charToGlyph('H').getBoundingBox();
  const groesse = 10 * font.unitsPerEm / (gross.y2 - gross.y1);
  let alles = [];
  zeilen.forEach((zeile, z) => {
    const zeichen = font.stringToGlyphs(zeile);
    let x = 0, pfade = [];
    zeichen.forEach((g, i) => {
      pfade.push(...zuege(g, x, groesse));
      let vor = (g.advanceWidth || 0) * groesse / font.unitsPerEm;
      if (i + 1 < zeichen.length) vor += font.getKerningValue(g, zeichen[i + 1]) * groesse / font.unitsPerEm;
      x += vor;
    });
    if (!pfade.length) return;
    const flaeche = vereine(pfade, null), m = grenzen(flaeche);
    alles.push(...verschiebe(flaeche, -(m.x0 + m.x1) / 2, -z * 15.5));
  });
  if (!alles.length) return [];
  const m = grenzen(alles);
  return verschiebe(alles, -(m.x0 + m.x1) / 2, -(m.y0 + m.y1) / 2);
}
const verschiebe = (pfade, dx, dy) => pfade.map(p => p.map(q => ({ X: q.X + Math.round(dx * S), Y: q.Y + Math.round(dy * S) })));
const skaliere = (pfade, k) => pfade.map(p => p.map(q => ({ X: Math.round(q.X * k), Y: Math.round(q.Y * k) })));

function passend(inhalt, frei) {
  if (!inhalt.length || !frei.length) return 0;
  const f = grenzen(frei), m = grenzen(inhalt);
  let lo = 0, hi = Math.min((f.x1 - f.x0) / (m.x1 - m.x0), (f.y1 - f.y0) / (m.y1 - m.y0));
  const drin = k => minus(skaliere(inhalt, k), frei).every(p => Math.abs(window.ClipperLib.Clipper.Area(p)) < 0.01 * S * S);
  if (drin(hi)) return hi;
  for (let i = 0; i < 14; i++) { const k = (lo + hi) / 2; if (drin(k)) lo = k; else hi = k; }
  return lo;
}

const MIN_LINIE = 0.46;
const flaeche = pfade => Math.abs(pfade.reduce((s, p) => s + window.ClipperLib.Clipper.Area(p), 0)) / (S * S);
export function verstaerke(pfade) {
  if (!pfade.length) return { pfade, anteil: 0, noetig: false };
  const dick = versetze(versetze(pfade, -MIN_LINIE / 2), MIN_LINIE / 2 + 0.005);
  const duenn = minus(pfade, dick).filter(p => Math.abs(window.ClipperLib.Clipper.Area(p)) > 0.15 * S * S);
  if (!duenn.length) return { pfade, anteil: 0, noetig: false };
  return { pfade: versetze(versetze(vereine(pfade, versetze(duenn, 0.2)), 0.08), -0.03), anteil: flaeche(duenn) / flaeche(pfade), noetig: true };
}

export function schild(font, { form, breite, hoehe, rahmen, zeilen, textAnteil, symbol, symbolOrt, loecher }) {
  const aussen = umriss(form, breite, hoehe);
  const k = Math.max(1, Math.min(breite, hoehe) / 60);
  let rahmenFl = [], rand = 2.5 * k;
  if (rahmen === 'einfach') { rahmenFl = ring(aussen, 1.8 * k, 2 * k); rand = 6 * k; }
  if (rahmen === 'doppelt') { rahmenFl = [...ring(aussen, 1.8 * k, 1.6 * k), ...ring(aussen, 4.6 * k, 0.9 * k)]; rand = 7.6 * k; }
  let platte = aussen, frei = versetze(aussen, -rand);
  if (loecher) {
    const a = grenzen(aussen), x = (a.x1 - a.x0) / 2 - rand - 3;
    const bohrungen = [kreis(-x, 0, 2.25), kreis(x, 0, 2.25)], freiraum = [kreis(-x, 0, 5), kreis(x, 0, 5)];
    platte = minus(platte, bohrungen);
    rahmenFl = minus(rahmenFl, freiraum);
    frei = minus(frei, [[punkt(-breite, -5.5), punkt(-x + 5.5, -5.5), punkt(-x + 5.5, 5.5), punkt(-breite, 5.5)],
                        [punkt(x - 5.5, -5.5), punkt(breite, -5.5), punkt(breite, 5.5), punkt(x - 5.5, 5.5)]]);
  }
  let textFl = textFlaeche(font, zeilen), symbolFl = symbol ? symbolPfade(symbol) : [];
  if (textFl.length && symbolFl.length) {
    const t = grenzen(textFl), s = grenzen(symbolFl), th = t.y1 - t.y0, tb = t.x1 - t.x0;
    if (symbolOrt === 'oben') {
      const f = Math.max(0.6, Math.min(1.4, tb / 45));
      symbolFl = skaliere(symbolFl, f);
      const sh = (s.y1 - s.y0) * f, ges = sh + 3 + th;
      symbolFl = verschiebe(symbolFl, 0, ges / 2 - sh / 2);
      textFl = verschiebe(textFl, 0, -ges / 2 + th / 2);
    } else {
      const f = Math.max(0.6, Math.min(2.2, th * 1.15 / (s.y1 - s.y0)));
      symbolFl = skaliere(symbolFl, f);
      const sb = (s.x1 - s.x0) * f, ges = sb + 5 + tb;
      symbolFl = verschiebe(symbolFl, -ges / 2 + sb / 2, 0);
      textFl = verschiebe(textFl, ges / 2 - tb / 2, 0);
    }
  }
  const faktor = passend([...textFl, ...symbolFl], frei) * textAnteil;
  textFl = skaliere(textFl, faktor);
  symbolFl = skaliere(symbolFl, faktor);
  const t = verstaerke(textFl), s = verstaerke(symbolFl);
  const fein = { verstaerkt: [t.noetig && 'der Schrift', s.noetig && 'des Symbols'].filter(Boolean), zuFein: [t.anteil > 0.35 && 'die Schrift', s.anteil > 0.35 && 'das Symbol'].filter(Boolean) };
  return { platte, rahmen: schnitt(rahmenFl, platte), text: t.pfade, symbol: s.pfade, schriftMm: textFl.length ? 10 * faktor : null, rand, fein };
}

function dicht(g) {
  const a = g.attributes.position.array, kanten = new Map();
  const ecke = i => `${a[i].toFixed(4)} ${a[i + 1].toFixed(4)} ${a[i + 2].toFixed(4)}`;
  for (let t = 0; t < a.length; t += 9) {
    const e = [ecke(t), ecke(t + 3), ecke(t + 6)];
    if (e[0] === e[1] || e[1] === e[2] || e[0] === e[2]) continue;
    for (let i = 0; i < 3; i++) {
      const x = e[i], y = e[(i + 1) % 3], k = x < y ? x + '|' + y : y + '|' + x;
      kanten.set(k, (kanten.get(k) ?? 0) + (x < y ? 1 : -1));
    }
  }
  return ![...kanten.values()].some(Boolean);
}
export function koerper(pfade, dicke, z0) {
  let g = stanze(pfade, dicke, z0);
  for (const mm of [0.012, 0.027, 0.045]) {
    if (dicht(g)) break;
    g.dispose();
    g = stanze(versetze(pfade, mm), dicke, z0);
  }
  return g;
}
function stanze(pfade, dicke, z0) {
  const formen = [];
  if (pfade.length) {
    const baum = verknuepfe(window.ClipperLib.ClipType.ctUnion, pfade, null, true);
    const vektoren = k => window.ClipperLib.Clipper.CleanPolygon(k, 2).map(q => new THREE.Vector2(q.X / S, q.Y / S));
    const besuche = knoten => {
      for (const n of knoten) {
        const aussen = vektoren(n.Contour()), f = aussen.length > 2 ? new THREE.Shape(aussen) : null;
        for (const loch of n.Childs()) { const l = vektoren(loch.Contour()); if (f && l.length > 2) f.holes.push(new THREE.Path(l)); besuche(loch.Childs()); }
        if (f) formen.push(f);
      }
    };
    besuche(baum.Childs());
  }
  const g = new THREE.ExtrudeGeometry(formen, { depth: dicke, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, z0);
  return g;
}

const TEILE = [['platte', 'Grundplatte'], ['rahmen', 'Rahmen'], ['text', 'Text'], ['symbol', 'Symbol']];

export async function filamentListe() {
  let liste = window.DRUCK3D_FILAMENTE?.filamente;
  if (!liste) liste = await fetch(new URL('./filamente.json', import.meta.url)).then(r => r.json()).then(j => j.filamente);
  return liste;
}

function symbolBild(name) {
  const pfade = symbolPfade(name), ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  if (!pfade.length) return svg;
  const m = grenzen(pfade), seite = Math.max(m.x1 - m.x0, m.y1 - m.y0), cx = (m.x0 + m.x1) / 2, cy = (m.y0 + m.y1) / 2;
  svg.setAttribute('viewBox', `${(cx - seite / 2) * S} ${(-cy - seite / 2) * S} ${seite * S} ${seite * S}`);
  svg.setAttribute('aria-hidden', 'true');
  const weg = document.createElementNS(ns, 'path');
  weg.setAttribute('d', pfade.map(p => 'M' + p.map(q => `${q.X} ${-q.Y}`).join('L') + 'Z').join(''));
  svg.append(weg);
  return svg;
}

function symbolWahl($) {
  const feld = $('sl-symbol'), knopf = $('sl-symbol-knopf'), kasten = $('sl-symbole'), reiter = $('sl-reiter'), gitter = $('sl-gitter');
  let offen = 0;
  async function zeigeKnopf() {
    const name = feld.value;
    if (name.startsWith('e:')) await ladeSymbole();
    knopf.replaceChildren(...(name ? [symbolBild(name)] : []), symbolName(name));
    knopf.setAttribute('aria-label', 'Symbol: ' + symbolName(name));
  }
  function waehle(name) {
    feld.value = name;
    zeigeKnopf();
    for (const b of gitter.children) b.setAttribute('aria-pressed', b.dataset.name === name);
    feld.dispatchEvent(new Event('change'));
  }
  const feldSuche = $('sl-suche');
  feld.addEventListener('setzen', zeigeKnopf);
  async function fuelle(k) {
    offen = k;
    const gesucht = feldSuche.value.trim();
    [...reiter.children].forEach((b, i) => b.setAttribute('aria-selected', !gesucht && i === k));
    const namen = gesucht ? suche(gesucht) : KATEGORIEN[k][2];
    if (namen.some(n => n.startsWith('e:'))) {
      gitter.textContent = 'Wird geladen …';
      try { await ladeSymbole(); } catch { gitter.textContent = 'Die Symbole konnten nicht geladen werden.'; return; }
    }
    if (offen !== k || feldSuche.value.trim() !== gesucht) return;
    if (gesucht && !namen.length) { gitter.textContent = 'Nichts gefunden. Versuche ein anderes Wort.'; return; }
    gitter.replaceChildren(...(gesucht ? namen : ['', ...namen]).map(name => {
      const b = Object.assign(document.createElement('button'), { type: 'button', title: symbolName(name) });
      b.dataset.name = name;
      b.setAttribute('aria-label', symbolName(name));
      b.setAttribute('aria-pressed', feld.value === name);
      b.append(name ? symbolBild(name) : 'ohne');
      b.onclick = () => waehle(name);
      return b;
    }));
    gitter.scrollTop = 0;
  }
  reiter.replaceChildren(...KATEGORIEN.map(([titel, bild], i) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', title: titel, textContent: bild + '\uFE0E' });
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-label', titel);
    b.onclick = () => { feldSuche.value = ''; fuelle(i); };
    return b;
  }));
  async function reiterBilder() {
    await ladeSymbole();
    KATEGORIEN.forEach(([, bild], i) => reiter.children[i].replaceChildren(symbolBild('e:' + bild)));
  }
  let warte = 0;
  feldSuche.addEventListener('input', () => { clearTimeout(warte); warte = setTimeout(() => fuelle(offen), 150); });
  let erstesMal = true;
  knopf.onclick = () => {
    kasten.hidden = !kasten.hidden;
    knopf.setAttribute('aria-expanded', !kasten.hidden);
    if (kasten.hidden) return;
    if (erstesMal) { erstesMal = false; reiterBilder().catch(() => {}); }
    fuelle(offen);
  };
  zeigeKnopf();
}

export async function start({ uebernehmen }) {
  await ladeClipper();
  const $ = id => document.getElementById(id);
  const optionen = (id, paare) => $(id).replaceChildren(...paare.map(([w, t]) => new Option(t, w)));
  optionen('sl-form', FORMEN);
  optionen('sl-schrift', SCHRIFTEN);
  symbolWahl($);

  const alleFilamente = await filamentListe();
  const pla = alleFilamente.filter(f => (f.material || 'PLA') === 'PLA');
  const filamente = pla.length ? pla : alleFilamente;
  const vorgabe = { platte: 0, rahmen: 1, text: 1, symbol: 1 };
  const hell = f => { const n = parseInt(f.farbe.slice(1), 16); return (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.6 + (n & 255) * 0.1; };
  const sortiert = [...filamente].sort((a, b) => hell(b) - hell(a));
  const start_ = [sortiert[0], sortiert[sortiert.length - 1]];
  for (const [teil] of TEILE) {
    optionen('sl-f-' + teil, filamente.map(f => [f.id, f.name]));
    $('sl-f-' + teil).value = start_[vorgabe[teil]].id;
    farbwahl($('sl-f-' + teil), id => filamente.find(f => f.id === id)?.farbe);
  }

  const leinwand = $('sl-vorschau');
  const renderer = new THREE.WebGLRenderer({ canvas: leinwand, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const szene = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(30, 2, 1, 5000);
  const licht = new THREE.DirectionalLight(0xffffff, 1.3);
  licht.position.set(-0.5, 0.6, 1);
  szene.add(new THREE.HemisphereLight(0xffffff, 0x7a8090, 1.7), licht);
  const netze = Object.fromEntries(TEILE.map(([teil]) => [teil, new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial())]));
  szene.add(...Object.values(netze));
  kamera.up.set(0, 1, 0);
  const orbit = new OrbitControls(kamera, leinwand);
  const zeichne = () => renderer.render(szene, kamera);
  orbit.addEventListener('change', zeichne);
  let mass = [160, 80];
  function ausschnitt() {
    const abstand = Math.max(mass[0] / (kamera.aspect || 2), mass[1]) * 2.15;
    kamera.position.set(abstand * 0.08, -abstand * 0.25, abstand * 0.95);
    orbit.target.set(0, 0, 0);
    orbit.update();
  }
  new ResizeObserver(() => {
    const w = leinwand.clientWidth, h = leinwand.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    kamera.aspect = w / h;
    kamera.updateProjectionMatrix();
    ausschnitt();
    zeichne();
  }).observe(leinwand);

  function faerbe() {
    const farben = new Set();
    for (const [teil] of TEILE) {
      const f = filamente.find(x => x.id === $('sl-f-' + teil).value);
      netze[teil].material.color.set(f.farbe);
      if (netze[teil].geometry.attributes.position?.count) farben.add(f.id);
    }
    $('sl-farben').textContent = `${farben.size} Farbe${farben.size === 1 ? '' : 'n'} (höchstens 5 je Auftrag)`;
    zeichne();
  }
  let lauf = 0, zuletzt = '';
  async function neu() {
    const meins = ++lauf;
    for (const id of ['sl-breite', 'sl-hoehe', 'sl-platte', 'sl-relief']) $(id + '-wert').textContent = $(id).value + ' mm';
    $('sl-textgroesse-wert').textContent = $('sl-textgroesse').value + ' %';
    const meldung = (t, fehler) => { $('sl-info').textContent = t; $('sl-info').classList.toggle('fehler', !!fehler); };
    const form = $('sl-form').value, breite = +$('sl-breite').value, hoehe = form === 'kreis' ? breite : +$('sl-hoehe').value;
    $('sl-hoehe').disabled = form === 'kreis';
    try {
      const font = await ladeSchrift($('sl-schrift').value);
      if ($('sl-symbol').value.startsWith('e:')) await ladeSymbole();
      if (meins !== lauf) return;
      const zeilen = $('sl-text').value.split('\n').map(z => z.trim()).filter(Boolean).slice(0, 3);
      const s = schild(font, { form, breite, hoehe, rahmen: $('sl-rahmen').value, zeilen, textAnteil: +$('sl-textgroesse').value / 100,
        symbol: $('sl-symbol').value, symbolOrt: $('sl-ort').value, loecher: $('sl-befestigung').value === 'loecher' });
      const dp = +$('sl-platte').value, dr = +$('sl-relief').value;
      for (const [teil] of TEILE) {
        netze[teil].geometry.dispose();
        netze[teil].geometry = koerper(s[teil], teil === 'platte' ? dp : dr, teil === 'platte' ? -dp : 0);
      }
      $('sl-ort').disabled = !$('sl-symbol').value;
      mass = [breite, hoehe];
      $('sl-los').disabled = false;
      if (zuletzt !== breite + 'x' + hoehe) { zuletzt = breite + 'x' + hoehe; ausschnitt(); }
      faerbe();
      const fehlend = [...new Set(zeilen.join('').split('').filter(z => z !== ' ' && font.charToGlyphIndex(z) === 0))];
      const masse = `${breite} × ${hoehe} × ${(dp + dr).toFixed(1).replace('.0', '')} mm`;
      const hinweise = [], klein = s.schriftMm !== null && s.schriftMm < 6;
      if (fehlend.length) hinweise.push(`Diese Zeichen kennt die Schrift nicht: ${fehlend.join(' ')}`);
      if (klein) hinweise.push(`Die Schrift ist nur ${s.schriftMm.toFixed(1)} mm hoch und wird schwer lesbar. Nimm weniger Text oder ein grösseres Schild.`);
      if (s.fein.zuFein.length) hinweise.push(`Bei dieser Grösse ist ${s.fein.zuFein.join(' und ')} zu fein, Details laufen zusammen. Nimm ein grösseres Schild oder ein einfacheres Symbol.`);
      const warnung = hinweise.length > 0;
      if (!s.fein.zuFein.length && s.fein.verstaerkt.length) hinweise.push(`Zu feine Linien ${s.fein.verstaerkt.join(' und ')} wurden verstärkt, damit sie gedruckt werden.`);
      const kopf = masse + (s.schriftMm !== null && !klein ? `, Grossbuchstaben ${Math.round(s.schriftMm)} mm` : '');
      meldung(hinweise.length ? `${kopf}. ${hinweise.join(' ')}` : kopf, warnung);
    } catch (e) {
      console.error(e);
      meldung('Das Schild konnte nicht berechnet werden.', true);
    }
  }
  let warte = 0;
  const bald = () => { clearTimeout(warte); warte = setTimeout(neu, 150); };
  for (const id of ['sl-text', 'sl-breite', 'sl-hoehe', 'sl-platte', 'sl-relief', 'sl-textgroesse']) $(id).addEventListener('input', bald);
  for (const id of ['sl-form', 'sl-rahmen', 'sl-schrift', 'sl-symbol', 'sl-ort', 'sl-befestigung']) $(id).addEventListener('change', neu);
  for (const [teil] of TEILE) $('sl-f-' + teil).addEventListener('change', faerbe);
  $('sl-los').addEventListener('click', async () => {
    const teile = TEILE.filter(([teil]) => netze[teil].geometry.attributes.position?.count);
    if (!teile.length) return;
    $('sl-los').disabled = true;
    const name = 'Schild ' + ($('sl-text').value.trim().split('\n')[0].replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 24) || '');
    await uebernehmen(new File([dreimf(teile.map(([teil, titel]) => ({ name: titel, geom: netze[teil].geometry })))], name.trim() + '.3mf', { type: 'model/3mf' }),
      { material: 'PLA', farben: teile.map(([teil]) => $('sl-f-' + teil).value) });
    $('sl-los').disabled = false;
  });
  await neu();
  return {};
}
