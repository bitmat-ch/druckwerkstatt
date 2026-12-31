import * as THREE from 'three';

export const ARTEN = [
  ['Aussenwand', 0xe8a33d, [0, 2]], ['Innenwand', 0xd9783c, [1]], ['Füllung', 0xc94f3c, [3]], ['Massive Füllung', 0xb04a8a, [4]],
  ['Oberfläche', 0xf2d252, [5]], ['Boden', 0x8a6f2a, [6]], ['Brücke', 0x4aa3a3, [7]], ['Stützen', 0x4a86d9, [9, 10]],
  ['Rand', 0x6fbf73, [11, 12]], ['Sonstiges', 0x8a8f99, [8, 13, 14, 15, 16]],
];
const FARBE = new Array(17).fill(0x8a8f99);
for (const [, f, ids] of ARTEN) for (const i of ids) FARBE[i] = f;

export class Schichtansicht {
  constructor(scene) {
    this.scene = scene;
    this.gruppe = new THREE.Group();
    this.gruppe.visible = false;
    scene.add(this.gruppe);
    this.daten = null;
  }

  laden(d) {
    this.leeren();
    this.daten = d;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
    const farben = new Uint8Array(d.n * 6), c = new THREE.Color();
    for (let i = 0; i < d.n; i++) {
      c.setHex(FARBE[d.art[i]], THREE.SRGBColorSpace);
      const r = Math.round(c.r * 255), g = Math.round(c.g * 255), b = Math.round(c.b * 255);
      farben.set([r, g, b, r, g, b], i * 6);
    }
    geom.setAttribute('color', new THREE.BufferAttribute(farben, 3, true));
    this.linien = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ vertexColors: true }));
    this.linien.frustumCulled = false;
    const kopf = new THREE.BufferGeometry();
    kopf.setAttribute('position', geom.getAttribute('position'));
    this.kopf = new THREE.LineSegments(kopf, new THREE.LineBasicMaterial({ color: 0xffffff }));
    this.kopf.frustumCulled = false;
    this.gruppe.add(this.linien, this.kopf);
    this.setzeSchicht(d.schichtStart.length);
  }

  get schichten() { return this.daten ? this.daten.schichtStart.length : 0; }

  setzeSchicht(nr) {
    const d = this.daten; if (!d) return;
    nr = Math.max(1, Math.min(nr, d.schichtStart.length));
    this.aktuell = nr;
    const ende = nr < d.schichtStart.length ? d.schichtStart[nr] : d.n;
    const anfang = d.schichtStart[nr - 1];
    this.linien.geometry.setDrawRange(0, anfang * 2);
    this.kopf.geometry.setDrawRange(anfang * 2, (ende - anfang) * 2);
    return d.schichtZ[nr - 1];
  }

  zeigen(an) { this.gruppe.visible = an; }

  mitte() {
    const b = this.daten.bbox;
    return new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, b[5] / 2);
  }

  leeren() {
    for (const o of [...this.gruppe.children]) { o.geometry.dispose(); o.material.dispose(); this.gruppe.remove(o); }
    this.daten = null;
  }
}
