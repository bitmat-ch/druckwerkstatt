import * as R from './lib/replicad.js';

export const METRISCH = { M2: 0.4, 'M2.5': 0.45, M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75, M14: 2, M16: 2, M18: 2.5, M20: 2.5, M24: 3 };
export const nenn = m => parseFloat(m.slice(1));
export const mass = (m, aussen, spiel) => aussen ? nenn(m) - spiel : +(nenn(m) - 1.0825 * METRISCH[m] + spiel).toFixed(3);
export const naechste = (d, aussen) => Object.keys(METRISCH).reduce((a, b) => Math.abs(mass(b, aussen, 0) - d) < Math.abs(mass(a, aussen, 0) - d) ? b : a);

const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mal = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const punkt = (g, z) => plus(g.o, mal(g.dir, z));

export function innen(koerper, p) {
  const w = R.makeBox(p.map(x => x - 0.02), p.map(x => x + 0.02));
  return R.measureVolume(koerper.intersect(w)) > 1e-6;
}

function gang(g, z0) {
  const oc = R.getOC(), P = METRISCH[g.M], t = 0.5413 * P, rand = Math.min(0.05, 0.03 * P), flanke = Math.tan(Math.PI / 6);
  const d = nenn(g.M) + (g.aussen ? -g.spiel : g.spiel);
  const ri = g.aussen ? d / 2 - t : mass(g.M, false, g.spiel) / 2 - rand;
  const ra = g.aussen ? d / 2 + rand : d / 2;
  const bi = g.aussen ? P / 4 : P / 8 + 2 * (ra - ri) * flanke;
  const ba = g.aussen ? P / 4 + 2 * (ra - ri) * flanke : P / 8;
  const mitte = punkt(g, z0), helix = R.makeHelix(P, P, ri, mitte, g.dir), s = helix.startPoint;
  const er = mal(plus([s.x, s.y, s.z], mal(mitte, -1)), 1 / ri);
  const ecken = [[ri, -bi / 2], [ra, -ba / 2], [ra, ba / 2], [ri, bi / 2]].map(([r, z]) => plus(plus(mitte, mal(er, r)), mal(g.dir, z)));
  const profil = R.assembleWire(ecken.map((a, i) => R.makeLine(a, ecken[(i + 1) % 4])));
  const bau = new oc.BRepOffsetAPI_MakePipeShell(helix.wrapped);
  bau.SetMode(new oc.gp_Dir(...g.dir));
  bau.Add(profil.wrapped, false, false);
  bau.Build(new oc.Message_ProgressRange());
  bau.MakeSolid();
  return R.cast(bau.Shape());
}

export const gaenge = g => Math.ceil(g.laenge / METRISCH[g.M]) + 2;

export async function gewindeSchneiden(koerper, liste, melden) {
  const gesamt = liste.reduce((s, g) => s + gaenge(g), 0);
  let nr = 0;
  for (const g of liste) {
    const P = METRISCH[g.M], r = g.aussen ? (nenn(g.M) - g.spiel) / 2 - 0.3 * P : mass(g.M, false, g.spiel) / 2 + 0.3 * P;
    const quer = Math.abs(g.dir[2]) < 0.9 ? [g.dir[1], -g.dir[0], 0] : [0, g.dir[2], -g.dir[1]];
    const seitlich = mal(quer, r / Math.hypot(...quer));
    const offen0 = !innen(koerper, plus(punkt(g, -0.2), seitlich)), offen1 = !innen(koerper, plus(punkt(g, g.laenge + 0.2), seitlich));
    const von = offen0 ? -P : P / 2, bis = offen1 ? g.laenge + P : g.laenge - P / 2;
    for (let z = von; z < bis - (offen1 ? 0 : P) + 1e-6; z += P) {
      await melden?.(++nr, gesamt);
      koerper = koerper.cut(gang(g, z));
    }
  }
  return koerper;
}

export function zylinder(face) {
  if (face.geomType !== 'CYLINDRE') return null;
  const oc = R.getOC(), a = new oc.BRepAdaptor_Surface(face.wrapped, true), zyl = a.Cylinder();
  const achse = zyl.Axis(), l = achse.Location(), d = achse.Direction(), r = zyl.Radius();
  let dir = [d.X(), d.Y(), d.Z()];
  if (dir[0] + dir[1] + dir[2] < 0) dir = mal(dir, -1);
  const ort = [l.X(), l.Y(), l.Z()], skalar = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const o = plus(ort, mal(dir, -skalar(ort, dir)));
  const hoehen = face.edges.flatMap(e => [0, 0.25, 0.5, 0.75, 1].map(t => { const p = e.pointAt(t); return skalar([p.x, p.y, p.z], dir); }));
  const p = face.pointOnSurface(0.5, 0.5), n = face.normalAt(p);
  const radial = plus([p.x, p.y, p.z], mal(punkt({ o, dir }, skalar([p.x, p.y, p.z], dir)), -1));
  a.delete();
  return { o, dir, r, von: Math.min(...hoehen), bis: Math.max(...hoehen), aussen: skalar([n.x, n.y, n.z], radial) > 0 };
}
export function zylinderFinden(koerper, ref) {
  const passend = (koerper?.faces ?? []).map(zylinder).filter(z => z && z.aussen === ref.aussen
    && z.dir.every((v, i) => Math.abs(v - ref.dir[i]) < 1e-3) && Math.hypot(...z.o.map((v, i) => v - ref.o[i])) < 0.5);
  if (!passend.length) return null;
  const abstand = z => Math.abs(z.r - ref.r) * 10 + Math.abs((z.von + z.bis) / 2 - (ref.von + ref.bis) / 2) + Math.hypot(...z.o.map((v, i) => v - ref.o[i])) * 10;
  const bester = passend.reduce((a, b) => abstand(b) < abstand(a) ? b : a);
  const gleich = passend.filter(z => Math.abs(z.r - bester.r) < 1e-4 && Math.hypot(...z.o.map((v, i) => v - bester.o[i])) < 1e-4 && z.von <= bester.bis + 1e-4 && z.bis >= bester.von - 1e-4);
  return { ...bester, von: Math.min(...gleich.map(z => z.von)), bis: Math.max(...gleich.map(z => z.bis)) };
}

const rohr = (z, ra, ri, von, bis) => {
  const voll = R.makeCylinder(ra, bis - von, punkt(z, von), z.dir);
  return ri > 0 ? voll.cut(R.makeCylinder(ri, bis - von, punkt(z, von), z.dir)) : voll;
};
export function gewindeAnlegen(koerper, z, { M, spiel = 0.2, laenge = 0, ende = 'oben' }) {
  if (!METRISCH[M]) throw new Error('Diese Gewindegrösse gibt es nicht.');
  const soll = mass(M, z.aussen, spiel) / 2, ist = z.r;
  if (Math.abs(2 * (ist - soll)) > 1.6) throw new Error(`${M} passt nicht zu ⌀ ${+(2 * ist).toFixed(2)} mm.`);
  const h = z.bis - z.von;
  if (Math.abs(ist - soll) > 1e-4) {
    const mehr = z.aussen ? ist < soll : ist > soll;
    const ring = rohr(z, Math.max(ist, soll) + (mehr ? 0 : z.aussen ? 0.001 : 0), Math.min(ist, soll) - (mehr || z.aussen ? 0 : 0.001), z.von, z.bis);
    koerper = mehr ? koerper.fuse(ring).simplify() : koerper.cut(ring);
  }
  const l = laenge > 0 ? Math.min(laenge, h) : h;
  return { koerper, gewinde: { M, spiel, aussen: z.aussen, dir: z.dir, o: punkt(z, ende === 'oben' ? z.bis - l : z.von), laenge: l, r: soll } };
}
