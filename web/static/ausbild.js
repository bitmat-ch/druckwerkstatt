import * as THREE from 'three';
import { OrbitControls } from './lib/examples/OrbitControls.js';
import { ladeClipper, versetze, verknuepfe, grenzen, alsSTL } from './schriftzug.js';
import { filamentListe } from './schilder.js';
import { farbwahl } from './farbwahl.js';
import { dreimf } from './dreimf.js';

const S = 1000;
const PIXEL = 900;
const MAX_PUNKTE = 24000;
const MAX_DATEI = 15 * 1024 * 1024;
let C;

export async function ladeBild(datei) {
  const adresse = URL.createObjectURL(datei);
  try {
    const bild = new Image();
    bild.src = adresse;
    await bild.decode();
    const bw = bild.naturalWidth || 1000, bh = bild.naturalHeight || 1000;
    const f = PIXEL / Math.max(bw, bh);
    const w = Math.max(1, Math.round(bw * f)), h = Math.max(1, Math.round(bh * f));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const z = c.getContext('2d', { willReadFrequently: true });
    z.drawImage(bild, 0, 0, w, h);
    const d = z.getImageData(0, 0, w, h).data;
    const hell = new Float32Array(w * h), deckung = new Float32Array(w * h);
    let durchsichtig = 0;
    for (let i = 0; i < w * h; i++) {
      const a = d[i * 4 + 3] / 255;
      const y = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      hell[i] = y * a + 255 * (1 - a);
      deckung[i] = a * 255;
      if (a < 0.5) durchsichtig++;
    }
    return { w, h, hell: glaette(hell, w, h), deckung: glaette(deckung, w, h), freigestellt: durchsichtig > w * h * 0.05, klein: datei.type !== 'image/svg+xml' && Math.max(bw, bh) < 300 };
  } finally {
    URL.revokeObjectURL(adresse);
  }
}
function glaette(q, w, h) {
  const z = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++)
      for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { s += q[j * w + i]; n++; }
    z[y * w + x] = s / n;
  }
  return z;
}
export function otsu(werte) {
  const zahl = new Array(256).fill(0);
  for (const v of werte) zahl[Math.max(0, Math.min(255, Math.round(v)))]++;
  let summe = 0;
  for (let i = 0; i < 256; i++) summe += i * zahl[i];
  let n0 = 0, s0 = 0, best = -1, von = 128, bis = 128;
  for (let i = 0; i < 256; i++) {
    n0 += zahl[i]; s0 += i * zahl[i];
    const n1 = werte.length - n0;
    if (!n0 || !n1) continue;
    const q = n0 * n1 * (s0 / n0 - (summe - s0) / n1) ** 2;
    if (q > best * 1.000001) { best = q; von = bis = i; } else if (q >= best * 0.999999) bis = i;
  }
  return Math.max(1, Math.min(254, Math.round((von + bis) / 2)));
}

export function umrisse(wert, w, h) {
  const W = w + 2, H = h + 2;
  const f = (x, y) => (x < 1 || y < 1 || x > w || y > h) ? -1 : (wert((y - 1) * w + x - 1) || -0.001);
  const punkte = new Map(), nach = new Map();
  const kante = (x, y, r) => {
    const k = (y * W + x) * 2 + r;
    if (!punkte.has(k)) {
      const a = f(x, y), b = r ? f(x, y + 1) : f(x + 1, y), t = a / (a - b);
      punkte.set(k, r ? [x, y + t] : [x + t, y]);
    }
    return k;
  };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = f(x, y), b = f(x + 1, y), c = f(x + 1, y + 1), d = f(x, y + 1);
    const art = (a > 0 ? 8 : 0) | (b > 0 ? 4 : 0) | (c > 0 ? 2 : 0) | (d > 0 ? 1 : 0);
    if (art === 0 || art === 15) continue;
    const O = () => kante(x, y, 0), U = () => kante(x, y + 1, 0), L = () => kante(x, y, 1), R = () => kante(x + 1, y, 1);
    const stueck = (von, zu) => nach.set(von(), zu());
    switch (art) {
      case 1: stueck(L, U); break;          case 14: stueck(U, L); break;
      case 2: stueck(U, R); break;          case 13: stueck(R, U); break;
      case 4: stueck(R, O); break;          case 11: stueck(O, R); break;
      case 8: stueck(O, L); break;          case 7: stueck(L, O); break;
      case 3: stueck(L, R); break;          case 12: stueck(R, L); break;
      case 6: stueck(U, O); break;          case 9: stueck(O, U); break;
      case 5: stueck(L, O); stueck(R, U); break;
      case 10: stueck(O, R); stueck(U, L); break;
    }
  }
  const linien = [];
  for (const anfang of nach.keys()) {
    let k = anfang;
    const linie = [];
    while (nach.has(k)) {
      linie.push(punkte.get(k));
      const weiter = nach.get(k);
      nach.delete(k);
      k = weiter;
    }
    if (linie.length > 2) linien.push(linie);
  }
  return linien;
}

function ausduennen(p, toleranz) {
  const n = p.length;
  if (n < 8) return p;
  let fern = 0;
  for (let i = 1; i < n; i++) if ((p[i].X - p[0].X) ** 2 + (p[i].Y - p[0].Y) ** 2 > (p[fern].X - p[0].X) ** 2 + (p[fern].Y - p[0].Y) ** 2) fern = i;
  if (!fern) return p;
  const bleibt = new Uint8Array(n);
  bleibt[0] = bleibt[fern] = 1;
  const offen = [[0, fern], [fern, n]];
  while (offen.length) {
    const [von, bis] = offen.pop();
    const a = p[von], b = p[bis % n], dx = b.X - a.X, dy = b.Y - a.Y, l = Math.hypot(dx, dy) || 1;
    let weit = 0, wo = 0;
    for (let i = von + 1; i < bis; i++) {
      const d = Math.abs((p[i].X - a.X) * dy - (p[i].Y - a.Y) * dx) / l;
      if (d > weit) { weit = d; wo = i; }
    }
    if (weit > toleranz) { bleibt[wo] = 1; offen.push([von, wo], [wo, bis]); }
  }
  return p.filter((_, i) => bleibt[i]);
}

const gerade = pfade => verknuepfe(C.ClipType.ctUnion, pfade, null);

export function zweiKoerper(motiv, { hoehe, platte, rand }) {
  const umriss = gerade(inseln(gerade(versetze(motiv, rand))).map(i => i.aussen));
  const unten = koerper(umriss, { hoehe: platte, platte: 0 });
  const oben = koerper(motiv, { hoehe, platte: 0, ursprung: grenzen(umriss) });
  oben.geom.translate(0, 0, platte);
  return { platte: unten.geom, motiv: oben.geom, breite: unten.breite, tiefe: unten.tiefe, teile: unten.teile };
}

export function motivFlaeche(bild, { art, schwelle, seite }) {
  C ||= window.ClipperLib;
  const wert = art === 'sichtbar' ? i => bild.deckung[i] - schwelle : art === 'hell' ? i => bild.hell[i] - schwelle : i => schwelle - bild.hell[i];
  const linien = umrisse(art === 'hell' && bild.freigestellt ? i => Math.min(wert(i), bild.deckung[i] - 128) : wert, bild.w, bild.h);
  if (!linien.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of linien) for (const [x, y] of l) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const f = seite / Math.max(x1 - x0, y1 - y0, 1);
  const roh = linien.map(l => l.map(([x, y]) => ({ X: Math.round((x - x0) * f * S), Y: Math.round((y1 - y) * f * S) })));
  const c = new C.Clipper(), flaeche = new C.Paths();
  c.AddPaths(roh.map(p => ausduennen(p, 0.05 * S)).filter(p => p.length > 2), C.PolyType.ptSubject, true);
  c.Execute(C.ClipType.ctUnion, flaeche, C.PolyFillType.pftEvenOdd, C.PolyFillType.pftEvenOdd);
  return flaeche.filter(p => Math.abs(C.Clipper.Area(p)) > 0.6 * S * S);
}

function inseln(flaeche) {
  const aus = [];
  const besuche = knoten => {
    for (const n of knoten) {
      aus.push({ aussen: n.Contour(), loecher: n.Childs().map(l => l.Contour()) });
      for (const l of n.Childs()) besuche(l.Childs());
    }
  };
  besuche(verknuepfe(C.ClipType.ctUnion, flaeche, null, true).Childs());
  return aus;
}
const flaecheninhalt = pfade => pfade.reduce((s, p) => s + C.Clipper.Area(p), 0);
const duennAnteil = flaeche => {
  const ganz = Math.abs(flaecheninhalt(flaeche));
  return ganz ? Math.max(0, 1 - Math.abs(flaecheninhalt(versetze(versetze(flaeche, -0.4), 0.4))) / ganz) : 0;
};

export function koerper(motiv, { hoehe, platte, rand, ursprung }) {
  const teileMotiv = inseln(motiv);
  const boden = platte ? inseln(gerade(versetze(motiv, rand))).map(i => i.aussen) : null;
  const b = ursprung || grenzen(boden || motiv);
  const v2 = k => k.map(q => new THREE.Vector2(q.X / S - b.x0, q.Y / S - b.y0));
  const orte = [];
  const dreieck = (p, q, r) => orte.push(...p, ...q, ...r);
  const deckel = (aussen, loecher, z, hoch) => {
    const a = v2(aussen), l = loecher.map(v2);
    if (THREE.ShapeUtils.isClockWise(a)) a.reverse();
    for (const x of l) if (!THREE.ShapeUtils.isClockWise(x)) x.reverse();
    const alle = [a, ...l].flat();
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(a, l)) {
      const p = [alle[i].x, alle[i].y, z], q = [alle[j].x, alle[j].y, z], r = [alle[k].x, alle[k].y, z];
      hoch ? dreieck(p, q, r) : dreieck(p, r, q);
    }
  };
  const wand = (kontur, loch, z0, z1) => {
    const p = v2(kontur);
    if (THREE.ShapeUtils.isClockWise(p) !== loch) p.reverse();
    for (let i = 0; i < p.length; i++) {
      const a = p[i], e = p[(i + 1) % p.length];
      dreieck([a.x, a.y, z0], [e.x, e.y, z0], [e.x, e.y, z1]);
      dreieck([a.x, a.y, z0], [e.x, e.y, z1], [a.x, a.y, z1]);
    }
  };
  const unten = platte ? platte : 0;
  if (platte) {
    const konturen = teileMotiv.flatMap(t => [t.aussen, ...t.loecher]);
    for (const k of boden) { deckel(k, [], 0, false); wand(k, false, 0, platte); }
    for (const t of boden) {
      const c = new C.Clipper(), baum = new C.PolyTree();
      c.AddPaths([t], C.PolyType.ptSubject, true);
      c.AddPaths(konturen, C.PolyType.ptClip, true);
      c.Execute(C.ClipType.ctDifference, baum, C.PolyFillType.pftNonZero, C.PolyFillType.pftEvenOdd);
      const besuche = knoten => {
        for (const n of knoten) {
          deckel(n.Contour(), n.Childs().map(l => l.Contour()), platte, true);
          for (const l of n.Childs()) besuche(l.Childs());
        }
      };
      besuche(baum.Childs());
    }
  }
  for (const t of teileMotiv) {
    if (!platte) deckel(t.aussen, t.loecher, 0, false);
    deckel(t.aussen, t.loecher, unten + hoehe, true);
    wand(t.aussen, false, unten, unten + hoehe);
    for (const l of t.loecher) wand(l, true, unten, unten + hoehe);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(orte, 3));
  geom.computeVertexNormals();
  return { geom, breite: b.x1 - b.x0, tiefe: b.y1 - b.y0, teile: platte ? boden.length : teileMotiv.length };
}

export async function start({ uebernehmen }) {
  C = await ladeClipper();
  const $ = id => document.getElementById(id);
  const leinwand = $('ab-vorschau');
  const renderer = new THREE.WebGLRenderer({ canvas: leinwand, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const szene = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(30, 2, 1, 5000);
  const licht = new THREE.DirectionalLight(0xffffff, 1.6);
  licht.position.set(-0.4, -0.7, 1);
  szene.add(new THREE.HemisphereLight(0xffffff, 0x606878, 1.6), licht);
  const stoff = () => new THREE.MeshLambertMaterial({ color: 0x3b82f6, flatShading: true });
  const netz = new THREE.Mesh(new THREE.BufferGeometry(), stoff()), aufsatz = new THREE.Mesh(new THREE.BufferGeometry(), stoff());
  szene.add(netz, aufsatz);
  kamera.up.set(0, 1, 0);
  const orbit = new OrbitControls(kamera, leinwand);
  const zeichne = () => renderer.render(szene, kamera);
  orbit.addEventListener('change', zeichne);
  new ResizeObserver(() => {
    const w = leinwand.clientWidth, h = leinwand.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    kamera.aspect = w / h;
    kamera.updateProjectionMatrix();
    zeichne();
  }).observe(leinwand);

  let bild = null, name = '', aktuell = null, masseZuletzt = '';
  const meldung = (t, fehler) => { $('ab-info').textContent = t; $('ab-info').classList.toggle('fehler', !!fehler); };
  const setze = (n, geom) => { n.geometry.dispose(); n.geometry = geom || new THREE.BufferGeometry(); };
  const leeren = () => { setze(netz); setze(aufsatz); zeichne(); };
  const zweifarbig = () => $('ab-art').value === 'platte' && $('ab-farben').value === 'zwei';

  const alle = await filamentListe();
  const pla = alle.filter(f => (f.material || 'PLA') === 'PLA');
  const filamente = pla.length ? pla : alle;
  const hell = f => { const n = parseInt(f.farbe.slice(1), 16); return (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.6 + (n & 255) * 0.1; };
  const sortiert = [...filamente].sort((a, b) => hell(b) - hell(a));
  for (const [teil, vorgabe] of [['platte', sortiert[0]], ['text', sortiert[sortiert.length - 1]]]) {
    $('ab-f-' + teil).replaceChildren(...filamente.map(f => new Option(f.name, f.id)));
    $('ab-f-' + teil).value = vorgabe.id;
    farbwahl($('ab-f-' + teil), id => filamente.find(f => f.id === id)?.farbe);
  }
  const farbeVon = teil => filamente.find(f => f.id === $('ab-f-' + teil).value).farbe;

  function faerbe() {
    netz.material.color.set(zweifarbig() ? farbeVon('platte') : '#3b82f6');
    aufsatz.material.color.set(farbeVon('text'));
    zeichne();
  }
  const beschriften = () => {
    for (const id of ['ab-groesse', 'ab-hoehe', 'ab-platte', 'ab-rand', 'ab-staerke']) $(id + '-wert').textContent = $(id).value + ' mm';
    $('ab-schwelle-wert').textContent = Math.round($('ab-schwelle').value / 2.55) + ' %';
    const mit = $('ab-art').value === 'platte';
    for (const el of document.querySelectorAll('#ansicht-ausbild [data-nur-platte]')) el.hidden = !mit;
    for (const el of document.querySelectorAll('#ansicht-ausbild [data-nur-zwei]')) el.hidden = !zweifarbig();
  };
  function neu() {
    beschriften();
    aktuell = null;
    $('ab-los').disabled = true;
    if (!bild) return;
    try {
      const mitPlatte = $('ab-art').value === 'platte', staerke = +$('ab-staerke').value;
      let motiv = motivFlaeche(bild, { art: $('ab-motiv').value, schwelle: +$('ab-schwelle').value, seite: +$('ab-groesse').value });
      if (!motiv || !motiv.length) { leeren(); return meldung('Kein Motiv erkannt. Verschiebe die Schwelle oder wähle unter «Motiv» etwas anderes.', true); }
      if (staerke > 0) motiv = versetze(motiv, staerke);
      const punkte = motiv.reduce((s, p) => s + p.length, 0);
      if (punkte > MAX_PUNKTE) { leeren(); return meldung('Das Bild ist zu detailliert. Am besten gehen Logos, Zeichnungen und Silhouetten, keine Fotos.', true); }
      const hoehe = +$('ab-hoehe').value, platte = mitPlatte ? +$('ab-platte').value : 0;
      const zwei = zweifarbig(), mass = { hoehe, platte, rand: +$('ab-rand').value };
      const k = zwei ? zweiKoerper(motiv, mass) : koerper(motiv, mass);
      const { breite, tiefe, teile } = k;
      setze(netz, zwei ? k.platte : k.geom);
      setze(aufsatz, zwei ? k.motiv : null);
      for (const n of [netz, aufsatz]) n.position.set(-breite / 2, -tiefe / 2, -(hoehe + platte) / 2);
      faerbe();
      const masse = `${Math.round(breite)} × ${Math.round(tiefe)}`;
      if (masse !== masseZuletzt) {
        masseZuletzt = masse;
        const weg = Math.max(breite / (kamera.aspect || 2), tiefe) * 2.2 + 20;
        kamera.position.set(weg * 0.1, -weg * 0.45, weg * 0.85);
        orbit.target.set(0, 0, 0);
        orbit.update();
      }
      zeichne();
      const text = `${masse} × ${+(hoehe + platte).toFixed(1)} mm`;
      if (Math.max(breite, tiefe) > 252) return meldung(`${text}: zu gross für die Druckplatte. Mach das Motiv kleiner.`, true);
      if (teile !== 1) return meldung(mitPlatte
        ? `${text}. Die Grundplatte besteht aus ${teile} Teilen. Mach den Rand breiter.`
        : `${text}. Das Motiv besteht aus ${teile} losen Teilen. Wähle «Mit Grundplatte», damit alles zusammenhält.`, true);
      aktuell = { zwei, geom: k.geom, platte: k.platte, motiv: k.motiv };
      $('ab-los').disabled = false;
      const hinweise = [];
      if (duennAnteil(motiv) > 0.08) hinweise.push('Einige Linien sind sehr fein und können im Druck fehlen: «Linien verstärken» hilft.');
      if (bild.klein) hinweise.push('Das Bild ist klein, die Kanten können unruhig werden.');
      meldung([`${text}, ein Stück.`, ...hinweise].join(' '));
    } catch (e) {
      console.error(e);
      leeren();
      meldung('Aus diesem Bild liess sich kein Modell berechnen.', true);
    }
  }

  let quelle = null;
  async function lade(datei) {
    if (!datei) return;
    if (datei.size > MAX_DATEI) return meldung('Das Bild ist grösser als 15 MB.', true);
    meldung('Bild wird gelesen …');
    try {
      bild = await ladeBild(datei);
    } catch (e) {
      return meldung('Diese Datei lässt sich nicht als Bild öffnen. Nimm PNG, JPG oder SVG.', true);
    }
    quelle = datei;
    name = datei.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 24) || 'Bild';
    $('ab-motiv').value = bild.freigestellt ? 'sichtbar' : 'dunkel';
    $('ab-schwelle').value = bild.freigestellt ? 128 : otsu(bild.hell);
    $('ab-felder').hidden = false;
    masseZuletzt = '';
    neu();
  }
  $('ab-datei').addEventListener('change', () => { lade($('ab-datei').files[0]); $('ab-datei').value = ''; });
  const ablage = $('ansicht-ausbild');
  ablage.addEventListener('dragover', e => e.preventDefault());
  ablage.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); document.body.classList.remove('zieht'); lade(e.dataTransfer.files[0]); });
  let warte = 0;
  const bald = () => { beschriften(); clearTimeout(warte); warte = setTimeout(neu, 200); };
  for (const id of ['ab-schwelle', 'ab-groesse', 'ab-hoehe', 'ab-platte', 'ab-rand', 'ab-staerke']) $(id).addEventListener('input', bald);
  $('ab-art').addEventListener('change', neu);
  $('ab-farben').addEventListener('change', neu);
  for (const teil of ['platte', 'text']) $('ab-f-' + teil).addEventListener('change', faerbe);
  $('ab-los').addEventListener('click', async () => {
    if (!aktuell) return;
    $('ab-los').disabled = true;
    const a = aktuell;
    if (a.zwei) await uebernehmen(new File([dreimf([{ name: 'Grundplatte', geom: a.platte }, { name: 'Motiv', geom: a.motiv }])], `Bild ${name}.3mf`, { type: 'model/3mf' }),
      { material: 'PLA', farben: [$('ab-f-platte').value, $('ab-f-text').value] });
    else await uebernehmen(new File([alsSTL(a.geom)], `Bild ${name}.stl`, { type: 'model/stl' }));
    $('ab-los').disabled = false;
  });
  beschriften();
  meldung('Wähle oben ein Bild.');
  return { lade, quelle: () => quelle };
}
