
export const punkteVon = f => f.typ === 'zug' ? f.punkte.length : f.typ === 'kreis' ? 1 : 2;
export const linienVon = f => f.typ === 'zug' ? f.punkte.length : f.typ === 'langloch' ? 1 : 0;

function packen(formen) {
  const x = [], ab = new Map();
  for (const f of formen) {
    ab.set(f.id, x.length);
    if (f.typ === 'zug') x.push(...f.punkte.flat());
    else if (f.typ === 'kreis') x.push(f.x, f.y, f.r);
    else x.push(f.x1, f.y1, f.x2, f.y2, f.r);
  }
  return { x, ab };
}
const glatt = v => Math.round(v * 1e6) / 1e6 || 0;
function auspacken(formen, x, ab) {
  return formen.map(f => {
    const i = ab.get(f.id), v = k => glatt(x[i + k]);
    if (f.typ === 'zug') return { ...f, punkte: f.punkte.map((_, k) => [v(2 * k), v(2 * k + 1)]) };
    if (f.typ === 'kreis') return { ...f, x: v(0), y: v(1), r: Math.abs(v(2)) };
    return { ...f, x1: v(0), y1: v(1), x2: v(2), y2: v(3), r: Math.abs(v(4)) };
  });
}

function zugriff(formen, ab, extern) {
  const nach = new Map(formen.map(f => [f.id, f]));
  const punkt = (e, x) => {
    if (e.f === 'O') return [0, 0];
    const f = nach.get(e.f), i = ab.get(e.f);
    if (!f) throw new Error('fehlt');
    const p = f.typ === 'zug' ? e.p % f.punkte.length : f.typ === 'kreis' ? 0 : e.p;
    return [x[i + 2 * p], x[i + 2 * p + 1]];
  };
  const linie = (e, x) => {
    if (e.ext) { const l = extern?.(e.ext); if (!l) throw new Error('fehlt'); return l; }
    if (e.f === 'X') return [[0, 0], [1, 0]];
    if (e.f === 'Y') return [[0, 0], [0, 1]];
    const f = nach.get(e.f);
    if (!f) throw new Error('fehlt');
    return f.typ === 'zug' ? [punkt({ f: e.f, p: e.k }, x), punkt({ f: e.f, p: e.k + 1 }, x)] : [punkt({ f: e.f, p: 0 }, x), punkt({ f: e.f, p: 1 }, x)];
  };
  const radius = (e, x) => { const f = nach.get(e.f); if (!f) throw new Error('fehlt'); return x[ab.get(e.f) + (f.typ === 'kreis' ? 2 : 4)]; };
  return { punkt, linie, radius };
}

const richtung = ([a, b]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1e-9; return [dx / l, dy / l, l]; };
const seitlich = (p, l) => { const [ux, uy] = richtung(l); return ux * (p[1] - l[0][1]) - uy * (p[0] - l[0][0]); };
const winkelZwischen = (l, m) => { const u = richtung(l), v = richtung(m); return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]); };
const umlauf = w => Math.atan2(Math.sin(w), Math.cos(w));
const G = 20;

function gleichungen(c, z, x) {
  const P = e => z.punkt(e, x), L = e => z.linie(e, x), R = e => z.radius(e, x);
  const zweiPunkte = () => c.b ? [P(c.a), P(c.b)] : L(c.a);
  switch (c.art) {
    case 'waagrecht': { const [p, q] = zweiPunkte(); return [q[1] - p[1]]; }
    case 'senkrecht': { const [p, q] = zweiPunkte(); return [q[0] - p[0]]; }
    case 'parallel': { const u = richtung(L(c.a)), v = richtung(L(c.b)); return [(u[0] * v[1] - u[1] * v[0]) * G]; }
    case 'rechtwinklig': { const u = richtung(L(c.a)), v = richtung(L(c.b)); return [(u[0] * v[0] + u[1] * v[1]) * G]; }
    case 'gleich': return c.a.art === 'kreis' ? [R(c.a) - R(c.b)] : [richtung(L(c.a))[2] - richtung(L(c.b))[2]];
    case 'deckung': {
      if (c.b.art === 'linie') return [seitlich(P(c.a), L(c.b))];
      const p = P(c.a), q = P(c.b); return [p[0] - q[0], p[1] - q[1]];
    }
    case 'mittig': { const p = P(c.a), [a, b] = L(c.b); return [p[0] - (a[0] + b[0]) / 2, p[1] - (a[1] + b[1]) / 2]; }
    case 'tangential': return [seitlich(P({ f: c.b.f, p: 0 }), L(c.a)) - c.vz * R(c.b)];
    case 'fix': { const p = P(c.a); return [p[0] - c.wert[0], p[1] - c.wert[1]]; }
    case 'laenge': return [richtung(L(c.a))[2] - c.wert];
    case 'abstand': { const p = P(c.a), q = P(c.b); return [Math.hypot(q[0] - p[0], q[1] - p[1]) - c.wert]; }
    case 'abstandX': return [P(c.b)[0] - P(c.a)[0] - c.vz * c.wert];
    case 'abstandY': return [P(c.b)[1] - P(c.a)[1] - c.vz * c.wert];
    case 'abstandPL': return [seitlich(P(c.a), L(c.b)) - c.vz * c.wert];
    case 'abstandLL': {
      const l = L(c.a), m = L(c.b), u = richtung(l), v = richtung(m);
      return [(u[0] * v[1] - u[1] * v[0]) * G, seitlich(l[0], m) - c.vz * c.wert];
    }
    case 'winkel': return [umlauf(winkelZwischen(L(c.a), L(c.b)) - c.vz * c.wert * Math.PI / 180) * G];
    case 'durchmesser': return [2 * R(c.a) - c.wert];
    default: return [];
  }
}

export function messen(formen, c, extern) {
  const { x, ab } = packen(formen), z = zugriff(formen, ab, extern);
  const P = e => z.punkt(e, x), L = e => z.linie(e, x), mit = v => ({ wert: Math.abs(v), vz: v < 0 ? -1 : 1 });
  switch (c.art) {
    case 'laenge': return mit(richtung(L(c.a))[2]);
    case 'abstand': { const p = P(c.a), q = P(c.b); return mit(Math.hypot(q[0] - p[0], q[1] - p[1])); }
    case 'abstandX': return mit(P(c.b)[0] - P(c.a)[0]);
    case 'abstandY': return mit(P(c.b)[1] - P(c.a)[1]);
    case 'abstandPL': return mit(seitlich(P(c.a), L(c.b)));
    case 'abstandLL': return mit(seitlich(L(c.a)[0], L(c.b)));
    case 'winkel': return mit(winkelZwischen(L(c.a), L(c.b)) * 180 / Math.PI);
    case 'durchmesser': return mit(2 * z.radius(c.a, x));
    case 'tangential': return mit(seitlich(P({ f: c.b.f, p: 0 }), L(c.a)));
    case 'fix': return { wert: P(c.a).map(glatt), vz: 1 };
    default: return { vz: 1 };
  }
}

function gauss(A, b) {
  const n = b.length;
  for (let s = 0; s < n; s++) {
    let p = s;
    for (let i = s + 1; i < n; i++) if (Math.abs(A[i][s]) > Math.abs(A[p][s])) p = i;
    [A[s], A[p]] = [A[p], A[s]]; [b[s], b[p]] = [b[p], b[s]];
    if (Math.abs(A[s][s]) < 1e-14) continue;
    for (let i = s + 1; i < n; i++) {
      const f = A[i][s] / A[s][s];
      if (!f) continue;
      for (let k = s; k < n; k++) A[i][k] -= f * A[s][k];
      b[i] -= f * b[s];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = Math.abs(A[i][i]) < 1e-14 ? 0 : s / A[i][i];
  }
  return x;
}
function jacobi(f, x, r) {
  const J = r.map(() => new Array(x.length).fill(0));
  for (let k = 0; k < x.length; k++) {
    const alt = x[k];
    x[k] = alt + 1e-6; const plus = f(x); x[k] = alt;
    for (let i = 0; i < r.length; i++) J[i][k] = (plus[i] - r[i]) / 1e-6;
  }
  return J;
}
const norm = r => r.reduce((s, v) => s + v * v, 0);
function lm(f, start, runden = 80) {
  let x = [...start], r = f(x), lambda = 1e-3;
  for (let n = 0; n < runden && r.some(v => Math.abs(v) > 1e-9); n++) {
    const J = jacobi(f, x, r);
    const JtJ = x.map((_, i) => x.map((_, k) => J.reduce((s, z) => s + z[i] * z[k], 0) + (i === k ? lambda : 0)));
    const g = x.map((_, i) => -J.reduce((s, z, k) => s + z[i] * r[k], 0));
    const schritt = gauss(JtJ, g), neu = x.map((v, i) => v + schritt[i]), rn = f(neu);
    if (norm(rn) < norm(r)) { x = neu; r = rn; lambda = Math.max(lambda / 4, 1e-9); }
    else { lambda *= 8; if (lambda > 1e9) break; }
  }
  return x;
}
function bestimmte(J, n) {
  const A = J.map(z => [...z]), pivot = [];
  let zeile = 0;
  for (let s = 0; s < n && zeile < A.length; s++) {
    let p = zeile;
    for (let i = zeile + 1; i < A.length; i++) if (Math.abs(A[i][s]) > Math.abs(A[p][s])) p = i;
    if (Math.abs(A[p][s]) < 1e-5) continue;
    [A[zeile], A[p]] = [A[p], A[zeile]];
    const d = A[zeile][s];
    A[zeile] = A[zeile].map(v => v / d);
    for (let i = 0; i < A.length; i++) if (i !== zeile && A[i][s]) { const f = A[i][s]; A[i] = A[i].map((v, k) => v - f * A[zeile][k]); }
    pivot.push(s); zeile++;
  }
  const frei = [...Array(n).keys()].filter(s => !pivot.includes(s));
  return new Set(pivot.filter((s, i) => frei.every(k => Math.abs(A[i][k]) < 1e-5)));
}

export function loesen(formen, zwang = [], { extern, ziele } = {}) {
  const { x, ab } = packen(formen), z = zugriff(formen, ab, extern);
  const gueltig = [], verloren = [];
  for (const c of zwang) { try { gleichungen(c, z, x); gueltig.push(c); } catch { verloren.push(c); } }
  const hart = v => gueltig.flatMap(c => gleichungen(c, z, v));
  const weich = ziele ?? formen.flatMap(f => [{ f: f.id, i: 0, wert: x[ab.get(f.id)] }, { f: f.id, i: 1, wert: x[ab.get(f.id) + 1] }]);
  let v = x;
  if (weich.length) {
    const g = ziele ? 0.05 : 0.002;
    v = lm(w => [...hart(w), ...weich.map(s => (w[ab.get(s.f) + s.i] - s.wert) * g)], v, 40);
  }
  v = lm(hart, v);
  const r = hart(v), ok = r.every(e => Math.abs(e) < 1e-4);
  const fest = bestimmte(jacobi(hart, [...v], r), v.length);
  const bestimmt = new Set(formen.filter(f => {
    const i = ab.get(f.id), n = f.typ === 'zug' ? 2 * f.punkte.length : f.typ === 'kreis' ? 3 : 5;
    return Array.from({ length: n }, (_, k) => i + k).every(k => fest.has(k));
  }).map(f => f.id));
  return { formen: auspacken(formen, v, ab), ok, bestimmt, verloren };
}
