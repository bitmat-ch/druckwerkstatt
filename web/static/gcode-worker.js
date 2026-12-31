const MERKMALE = ['Outer wall', 'Inner wall', 'Overhang wall', 'Sparse infill', 'Internal solid infill', 'Top surface', 'Bottom surface',
  'Bridge', 'Gap infill', 'Support', 'Support interface', 'Brim', 'Skirt', 'Prime tower', 'Custom', 'Floating vertical shell', 'Other'];
const IDX = new Map(MERKMALE.map((n, i) => [n.toLowerCase(), i]));
const MAX_STRECKEN = 6_000_000;

self.onmessage = async e => {
  try {
    let buf = e.data.buf;
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) {
      buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    const r = lese(new TextDecoder().decode(buf));
    self.postMessage({ ok: true, ...r }, [r.pos.buffer, r.art.buffer, r.schichtStart.buffer, r.schichtZ.buffer]);
  } catch (err) { self.postMessage({ ok: false, fehler: String(err && err.message || err) }); }
};

function lese(text) {
  let kap = 1 << 18, pos = new Float32Array(kap * 6), art = new Uint8Array(kap), n = 0;
  const schichtStart = [], schichtZ = [];
  let x = 0, y = 0, z = 0, e = 0, schichtZAktuell = 0, merkmal = IDX.get('custom'), relativ = false, eAbsolut = false, inSchicht = false;
  const bbox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let p = 0;
  const laenge = text.length;

  function strecke(x0, y0, x1, y1) {
    if (n >= MAX_STRECKEN) throw new Error('Die Vorschau ist zu gross (zu viele Strecken).');
    if (n === kap) {
      kap *= 2;
      const np = new Float32Array(kap * 6); np.set(pos); pos = np;
      const na = new Uint8Array(kap); na.set(art); art = na;
    }
    const o = n * 6;
    pos[o] = x0; pos[o + 1] = y0; pos[o + 2] = schichtZAktuell; pos[o + 3] = x1; pos[o + 4] = y1; pos[o + 5] = schichtZAktuell;
    art[n++] = merkmal;
    if (x0 < bbox[0]) bbox[0] = x0; if (x1 < bbox[0]) bbox[0] = x1;
    if (y0 < bbox[1]) bbox[1] = y0; if (y1 < bbox[1]) bbox[1] = y1;
    if (x0 > bbox[3]) bbox[3] = x0; if (x1 > bbox[3]) bbox[3] = x1;
    if (y0 > bbox[4]) bbox[4] = y0; if (y1 > bbox[4]) bbox[4] = y1;
  }

  while (p < laenge) {
    let q = text.indexOf('\n', p); if (q < 0) q = laenge;
    let zeile = text.slice(p, q); p = q + 1;
    if (!zeile) continue;
    const c0 = zeile.charCodeAt(0);
    if (c0 === 59) {                                                  // ';' Kommentar
      if (zeile.startsWith('; CHANGE_LAYER')) { schichtStart.push(n); schichtZ.push(schichtZAktuell); inSchicht = true; }
      else if (zeile.startsWith('; Z_HEIGHT:')) {
        schichtZAktuell = parseFloat(zeile.slice(11));
        if (schichtZ.length) schichtZ[schichtZ.length - 1] = schichtZAktuell;
      } else if (zeile.startsWith('; FEATURE:')) {
        merkmal = IDX.get(zeile.slice(10).trim().toLowerCase()) ?? IDX.get('other');
      }
      continue;
    }
    if (c0 !== 71 && c0 !== 77) continue;
    const k = zeile.indexOf(';'); if (k >= 0) zeile = zeile.slice(0, k);
    const t = zeile.trim().split(/\s+/);
    const befehl = t[0];
    if (befehl === 'G90') { relativ = false; continue; }
    if (befehl === 'G91') { relativ = true; continue; }
    if (befehl === 'M82') { eAbsolut = true; continue; }
    if (befehl === 'M83') { eAbsolut = false; continue; }
    if (befehl === 'G92') { for (let i = 1; i < t.length; i++) if (t[i][0] === 'E') e = parseFloat(t[i].slice(1)) || 0; continue; }
    const g1 = befehl === 'G1' || befehl === 'G0', bogen = befehl === 'G2' || befehl === 'G3';
    if (!g1 && !bogen) continue;
    let nx = x, ny = y, ne = null, I = 0, J = 0, hatXY = false;
    for (let i = 1; i < t.length; i++) {
      const w = parseFloat(t[i].slice(1)); if (Number.isNaN(w)) continue;
      switch (t[i][0]) {
        case 'X': nx = relativ ? x + w : w; hatXY = true; break;
        case 'Y': ny = relativ ? y + w : w; hatXY = true; break;
        case 'Z': z = relativ ? z + w : w; break;
        case 'E': ne = w; break;
        case 'I': I = w; break;
        case 'J': J = w; break;
      }
    }
    let material = false;
    if (ne !== null) { material = eAbsolut ? ne > e : ne > 0; if (eAbsolut) e = ne; }
    if (hatXY && material && inSchicht && !relativ) {
      if (g1) strecke(x, y, nx, ny);
      else {
        const cx = x + I, cy = y + J, r = Math.hypot(I, J);
        const a0 = Math.atan2(y - cy, x - cx), a1 = Math.atan2(ny - cy, nx - cx);
        let s = a1 - a0;
        if (befehl === 'G3') { if (s <= 1e-9) s += 2 * Math.PI; } else { if (s >= -1e-9) s -= 2 * Math.PI; }
        const schritte = Math.min(360, Math.max(1, Math.ceil(Math.abs(s) * r / 0.6)));
        let px = x, py = y;
        for (let i = 1; i <= schritte; i++) {
          const a = a0 + s * i / schritte;
          const qx = i === schritte ? nx : cx + r * Math.cos(a), qy = i === schritte ? ny : cy + r * Math.sin(a);
          strecke(px, py, qx, qy); px = qx; py = qy;
        }
      }
    }
    if (hatXY) { x = nx; y = ny; }
  }
  if (!schichtStart.length || !n) throw new Error('Im G-Code wurden keine Schichten gefunden.');
  const start = [], zs = [];
  for (let i = 0; i < schichtStart.length; i++) {
    const ende = i + 1 < schichtStart.length ? schichtStart[i + 1] : n;
    if (ende > schichtStart[i]) { start.push(schichtStart[i]); zs.push(schichtZ[i]); }
  }
  bbox[2] = 0; bbox[5] = zs[zs.length - 1];
  return { pos: pos.slice(0, n * 6), art: art.slice(0, n), schichtStart: Uint32Array.from(start), schichtZ: Float32Array.from(zs), n, bbox };
}
