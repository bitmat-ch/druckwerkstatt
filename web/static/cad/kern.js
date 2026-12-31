import * as R from './lib/replicad.js';
import opencascade from './lib/replicad_single.js';
import { loesen } from './loeser.js';
import { mass, zylinder, zylinderFinden, gewindeAnlegen } from './gewinde.js';

export async function kernLaden() {
  const antwort = await fetch(new URL('./lib/kern.wasmz', import.meta.url));
  if (!antwort.ok) throw new Error(`Server antwortet mit ${antwort.status}`);
  const bytes = await new Response(antwort.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const oc = await new Promise((fertig, fehler) => {
    opencascade({ instantiateWasm: (importe, los) => { WebAssembly.instantiate(bytes, importe).then(r => los(r.instance, r.module), fehler); return {}; } }).then(fertig, fehler);
  });
  R.setOC(oc);
}

export const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mal = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const skalar = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const kreuz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const laenge = a => Math.hypot(...a);
export const eins = a => mal(a, 1 / (laenge(a) || 1));
export const v3 = v => [v.x, v.y, v.z];

export function basis(ebene) {
  if (ebene.art === 'XY') return { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
  if (ebene.art === 'XZ') return { o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] };
  if (ebene.art === 'YZ') return { o: [0, 0, 0], u: [0, 1, 0], v: [0, 0, 1], n: [1, 0, 0] };
  const n = eins(ebene.normal);
  const u = Math.abs(n[2]) > 0.9 ? eins(minus([1, 0, 0], mal(n, n[0]))) : eins(kreuz([0, 0, 1], n));
  return { o: mal(n, skalar(ebene.mitte, n)), u, v: kreuz(n, u), n };
}
export const inWelt = (b, [x, y], h = 0) => plus(plus(plus(b.o, mal(b.u, x)), mal(b.v, y)), mal(b.n, h));
export const inEbene = (b, p) => { const d = minus(p, b.o); return [skalar(d, b.u), skalar(d, b.v)]; };

export function umriss(f) {
  if (f.typ === 'kreis') return Array.from({ length: 64 }, (_, i) => [f.x + f.r * Math.cos(i / 64 * 2 * Math.PI), f.y + f.r * Math.sin(i / 64 * 2 * Math.PI)]);
  if (f.typ === 'langloch') {
    const w = Math.atan2(f.y2 - f.y1, f.x2 - f.x1), bogen = (x, y, von) => Array.from({ length: 17 }, (_, i) => [x + f.r * Math.cos(von + i / 16 * Math.PI), y + f.r * Math.sin(von + i / 16 * Math.PI)]);
    return [...bogen(f.x2, f.y2, w - Math.PI / 2), ...bogen(f.x1, f.y1, w + Math.PI / 2)];
  }
  return f.punkte;
}
function innerhalb([x, y], poly) {
  let drin = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) drin = !drin;
  }
  return drin;
}
const liegtIn = (a, b) => umriss(a).every(p => innerhalb(p, umriss(b)));
export function kinder(formen, i) {
  const alle = formen.map((_, j) => j).filter(j => j !== i && liegtIn(formen[j], formen[i]));
  return alle.filter(j => !alle.some(k => k !== j && liegtIn(formen[j], formen[k])));
}

const kanten = punkte => punkte.map((p, i) => R.makeLine(p, punkte[(i + 1) % punkte.length]));
function draht(b, f) {
  if (f.typ === 'kreis') return R.assembleWire([R.makeCircle(f.r, inWelt(b, [f.x, f.y]), b.n)]);
  if (f.typ === 'langloch') {
    const w = Math.atan2(f.y2 - f.y1, f.x2 - f.x1), p = (x, y, a) => inWelt(b, [x + f.r * Math.cos(a), y + f.r * Math.sin(a)]);
    const A = p(f.x1, f.y1, w - Math.PI / 2), B = p(f.x2, f.y2, w - Math.PI / 2), C = p(f.x2, f.y2, w + Math.PI / 2), D = p(f.x1, f.y1, w + Math.PI / 2);
    return R.assembleWire([R.makeLine(A, B), R.makeThreePointArc(B, p(f.x2, f.y2, w), C), R.makeLine(C, D), R.makeThreePointArc(D, p(f.x1, f.y1, w + Math.PI), A)]);
  }
  return R.assembleWire(kanten(umriss(f).map(p => inWelt(b, p))));
}
function profilFlaechen(skizze, b, profile) {
  const gewaehlt = profile.filter(i => skizze.formen[i]);
  if (!gewaehlt.length) throw new Error('Kein Profil gewählt.');
  return gewaehlt.map(i => R.makeFace(draht(b, skizze.formen[i]), kinder(skizze.formen, i).filter(j => !gewaehlt.includes(j)).map(j => draht(b, skizze.formen[j]))));
}
function verrechnen(koerper, werkzeug, op) {
  if (op === 'ausschneiden') { if (!koerper) throw new Error('Es gibt noch nichts zum Ausschneiden.'); return koerper.cut(werkzeug); }
  return koerper ? koerper.fuse(werkzeug) : werkzeug;
}
function ebeneFinden(koerper, ref) {
  if (ref.art !== 'flaeche') return basis(ref);
  let beste = null, abstand = Infinity;
  for (const f of koerper?.faces ?? []) {
    if (f.geomType !== 'PLANE' || skalar(v3(f.normalAt()), ref.normal) < 0.999) continue;
    const d = laenge(minus(v3(f.center), ref.mitte));
    if (d < abstand) { abstand = d; beste = f; }
  }
  if (!beste) throw new Error('Die Fläche, auf der das lag, gibt es nicht mehr.');
  return basis({ art: 'flaeche', normal: ref.normal, mitte: v3(beste.center) });
}

export function kantenBeschreiben(koerper) {
  if (!koerper) return [];
  const [min, max] = koerper.boundingBox.bounds;
  return koerper.edges.map(e => {
    const m = v3(e.pointAt(0.5));
    return { m, rel: m.map((x, i) => (x - min[i]) / (max[i] - min[i] || 1)), t: eins(v3(e.tangentAt(0.5))), art: e.geomType };
  });
}
export function kanteFinden(alle, ref) {
  let beste = -1, wert = Infinity;
  alle.forEach((k, i) => {
    if (k.art !== ref.art || Math.abs(skalar(k.t, ref.t)) < 0.98) return;
    const rel = laenge(minus(k.rel, ref.rel)), abs = laenge(minus(k.m, ref.m));
    const w = abs < 0.01 ? 0 : rel + abs * 1e-4;
    if (w < wert && (rel < 0.2 || abs < 0.75)) { wert = w; beste = i; }
  });
  return beste;
}

function bohrung(koerper, s) {
  if (!koerper) throw new Error('Für eine Bohrung braucht es einen Körper.');
  const b = ebeneFinden(koerper, s.ebene), P = inWelt(b, s.punkt);
  const r = s.d / 2, T = s.tiefe > 0 ? s.tiefe : 1000;
  if (!(r > 0)) throw new Error('Der Durchmesser muss grösser als 0 sein.');
  const r2 = Math.max(s.d2 || 0, s.d) / 2;
  const profil = s.art === 'zylinder' ? [[0, 1], [r2, 1], [r2, -s.t2], [r, -s.t2], [r, -T], [0, -T]]
    : s.art === 'kegel' && r2 > r ? [[0, 1], [r2 + 1, 1], [r, -(r2 - r)], [r, -T], [0, -T]]
    : [[0, 1], [r, 1], [r, -T], [0, -T]];
  const punkte = profil.map(([x, z]) => plus(plus(P, mal(b.u, x)), mal(b.n, z)));
  return koerper.cut(R.revolution(R.makeFace(R.assembleWire(kanten(punkte))), P, b.n, 360));
}
function kantenbruch(koerper, s) {
  if (!koerper) throw new Error('Es gibt noch keine Kanten.');
  if (!(s.r > 0)) throw new Error('Das Mass muss grösser als 0 sein.');
  const alle = kantenBeschreiben(koerper);
  const gewaehlt = new Set(s.kanten.map(ref => {
    const i = kanteFinden(alle, ref);
    if (i < 0) throw new Error('Eine gewählte Kante gibt es nicht mehr.');
    return i;
  }));
  if (!gewaehlt.size) throw new Error('Keine Kante gewählt.');
  const orte = [...gewaehlt].map(i => alle[i].m);
  const wahl = e => orte.some(m => laenge(minus(v3(e.pointAt(0.5)), m)) < 1e-6) ? s.r : null;
  try { return s.typ === 'radius' ? koerper.fillet(wahl) : koerper.chamfer(wahl); }
  catch { throw new Error(`${s.typ === 'radius' ? 'Radius' : 'Fase'} ${s.r} mm passt hier nicht. Versuche einen kleineren Wert.`); }
}

export function bezugsKanten(koerper, b) {
  const alle = kantenBeschreiben(koerper);
  return (koerper?.edges ?? []).flatMap((e, i) => {
    if (e.geomType !== 'LINE') return [];
    const p = [v3(e.pointAt(0)), v3(e.pointAt(1))];
    return p.every(q => Math.abs(skalar(minus(q, b.o), b.n)) < 0.01) ? [{ ref: alle[i], p: p.map(q => inEbene(b, q)) }] : [];
  });
}
export function externVon(koerper, b) {
  let alle = null;
  return ref => {
    alle ??= kantenBeschreiben(koerper);
    const i = kanteFinden(alle, ref);
    return i < 0 ? null : [0, 1].map(t => inEbene(b, v3(koerper.edges[i].pointAt(t))));
  };
}
export function angleichen(doc) {
  for (const s of doc.schritte.filter(x => x.typ === 'skizze')) {
    s.zwang ??= [];
    for (const f of s.formen) {
      f.id ??= ++doc.nr;
      if (f.typ !== 'rechteck') continue;
      Object.assign(f, { typ: 'zug', punkte: [[f.x, f.y], [f.x + f.w, f.y], [f.x + f.w, f.y + f.h], [f.x, f.y + f.h]] });
      delete f.x; delete f.y; delete f.w; delete f.h;
      for (let i = 0; i < 4; i++) s.zwang.push({ id: ++doc.nr, art: i % 2 ? 'senkrecht' : 'waagrecht', a: { art: 'linie', f: f.id, k: i } });
    }
  }
  return doc;
}

export function bauen(schritte) {
  let koerper = null;
  const fehler = new Map(), ebenen = new Map(), skizzen = new Map(), gewinde = [];
  for (const s of schritte) {
    try {
      if (s.typ === 'skizze') {
        const b = ebeneFinden(koerper, s.ebene);
        ebenen.set(s.id, b);
        const l = loesen(s.formen, s.zwang, { extern: externVon(koerper, b) });
        skizzen.set(s.id, l.ok ? l.formen : s.formen);
        if (!l.ok) throw new Error('Die Masse der Skizze widersprechen sich.');
        if (l.verloren.length) throw new Error('Ein Mass bezieht sich auf eine Kante, die es nicht mehr gibt.');
        continue;
      }
      let neu = koerper;
      if (s.typ === 'extrusion' || s.typ === 'rotation') {
        const sk = schritte.find(x => x.id === s.skizze), b = sk && ebenen.get(sk.id);
        if (!b) throw new Error('Die Skizze dazu fehlt.');
        for (const fl of profilFlaechen({ formen: skizzen.get(sk.id) }, b, s.profile)) {
          let teil;
          if (s.typ === 'rotation') teil = R.revolution(fl, b.o, s.achse === 'x' ? b.u : b.v, s.winkel);
          else {
            if (!s.abstand) throw new Error('Der Abstand darf nicht 0 sein.');
            teil = R.basicFaceExtrusion(fl, new R.Vector(mal(b.n, s.symmetrisch ? Math.abs(s.abstand) : s.abstand)));
            if (s.symmetrisch) teil = teil.translate(mal(b.n, -Math.abs(s.abstand) / 2));
          }
          neu = verrechnen(neu, teil, s.wirkung);
        }
      } else if (s.typ === 'bohrung') {
        const g = s.gewinde ? { ...s, d: mass(s.gewinde, false, s.spiel ?? 0.2) } : s;
        neu = bohrung(neu, g);
        if (s.gewinde) {
          const b = ebeneFinden(koerper, s.ebene), dir = b.n.map(Math.abs).map((v, i) => b.n[0] + b.n[1] + b.n[2] < 0 ? -b.n[i] : b.n[i]);
          const P = inWelt(b, s.punkt), o = minus(P, mal(dir, skalar(P, dir)));
          const z = zylinderFinden(neu, { o, dir, r: g.d / 2, von: skalar(P, dir), bis: skalar(P, dir), aussen: false });
          if (!z) throw new Error('Das Gewinde findet seine Bohrung nicht.');
          const ende = skalar(b.n, dir) > 0 ? 'oben' : 'unten';
          const a = gewindeAnlegen(neu, z, { M: s.gewinde, spiel: s.spiel ?? 0.2, laenge: s.glaenge ?? 0, ende });
          neu = a.koerper; gewinde.push({ ...a.gewinde, schritt: s.id });
        }
      } else if (s.typ === 'gewinde') {
        const z = zylinderFinden(neu, s.zyl);
        if (!z) throw new Error('Den Zylinder dazu gibt es nicht mehr.');
        const a = gewindeAnlegen(neu, z, s);
        neu = a.koerper; gewinde.push({ ...a.gewinde, schritt: s.id });
      } else neu = kantenbruch(neu, s);
      if (R.measureVolume(neu) < 1e-6) throw new Error('Davon bliebe nichts übrig.');
      koerper = neu;
    } catch (e) {
      fehler.set(s.id, typeof e?.message === 'string' && e.message ? e.message : 'Das lässt sich so nicht bauen.');
    }
  }
  return { koerper, fehler, ebenen, skizzen, gewinde };
}
