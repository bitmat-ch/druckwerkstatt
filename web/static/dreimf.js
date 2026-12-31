import { zipSync, strToU8 } from './lib/fflate.js';

const esc = t => String(t).replace(/[&<>"']/g, z => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[z]));

export function dreimf(koerper) {
  let netze = '', bauteile = '';
  koerper.forEach(({ name, geom }, i) => {
    const g = geom.index ? geom.toNonIndexed() : geom, p = g.attributes.position.array;
    const nummer = new Map(), ecken = [], dreiecke = [];
    for (let t = 0; t + 8 < p.length; t += 9) {
      const d = [0, 3, 6].map(o => {
        const x = +p[t + o].toFixed(4), y = +p[t + o + 1].toFixed(4), z = +p[t + o + 2].toFixed(4), s = `${x} ${y} ${z}`;
        if (!nummer.has(s)) { nummer.set(s, ecken.length); ecken.push(`<vertex x="${x}" y="${y}" z="${z}"/>`); }
        return nummer.get(s);
      });
      if (d[0] !== d[1] && d[1] !== d[2] && d[0] !== d[2]) dreiecke.push(`<triangle v1="${d[0]}" v2="${d[1]}" v3="${d[2]}"/>`);
    }
    netze += `<object id="${i + 1}" type="model" name="${esc(name)}"><mesh><vertices>${ecken.join('')}</vertices><triangles>${dreiecke.join('')}</triangles></mesh></object>`;
    bauteile += `<component objectid="${i + 1}"/>`;
  });
  const ganz = koerper.length + 1;
  const modell = '<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
    + `<resources>${netze}<object id="${ganz}" type="model"><components>${bauteile}</components></object></resources><build><item objectid="${ganz}"/></build></model>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(modell),
  }, { level: 6 });
}
