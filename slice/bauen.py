import base64
import io
import math
import zipfile
import zlib

import numpy as np

from einstellungen import BAURAUM
from pruefen import MAX_DREIECKE, Abgelehnt

PLATTE = BAURAUM
TOLERANZ = 0.05
MAX_TEILE = 50
MAX_PLATTEN = 6
MIN_MASSSTAB, MAX_MASSSTAB = 0.001, 1000.0
MIN_KANTE = 0.4
MAX_KOERPER = 32
MAX_FARBEN = 5
TURM_BREIT, TURM_TIEF, TURM_ABSTAND, TURM_RAND, TURM_MITTE = 60.0, 40.0, 6.0, 5.0, 98.0


def matrix_pruefen(m, name):
    if not isinstance(m, list) or len(m) != 16 or not all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in m):
        raise Abgelehnt(f"«{name}»: ungültige Lage")
    a = np.array(m, dtype=np.float64).reshape(4, 4).T
    if not np.allclose(a[3], [0, 0, 0, 1], atol=1e-6):
        raise Abgelehnt(f"«{name}»: ungültige Lage")
    r = a[:3, :3]
    if np.linalg.det(r) <= 0:
        raise Abgelehnt(f"«{name}»: gespiegelte Teile sind nicht erlaubt")
    s = np.linalg.svd(r, compute_uv=False)
    if s.min() < MIN_MASSSTAB or s.max() > MAX_MASSSTAB:
        raise Abgelehnt(f"«{name}»: ungültiger Massstab")
    return a


def teil_platzieren(dreiecke, a, name):
    p = dreiecke @ a[:3, :3].T + a[:3, 3]
    p[..., 2] -= p[..., 2].min()
    lo, hi = p.reshape(-1, 3).min(0), p.reshape(-1, 3).max(0)
    if (hi - lo < MIN_KANTE).any():
        raise Abgelehnt(f"«{name}» ist zu klein oder zu flach zum Drucken (mindestens {MIN_KANTE} mm in jeder Richtung)")
    if (lo < -TOLERANZ).any() or (hi > np.array(PLATTE) + TOLERANZ).any():
        gross = (hi - lo > np.array(PLATTE) + TOLERANZ).any()
        raise Abgelehnt(f"«{name}» " + ("ist grösser als der Bauraum (" + " × ".join(f"{v:g}" for v in PLATTE) + " mm)" if gross else "liegt nicht ganz auf der Platte"))
    return p


MALCODE = ("", "4", "8", "0C", "1C", "2C")


def bemalung_lesen(teil, n, name):
    b = teil.get("bemalung")
    if b is None:
        return None
    fehler = Abgelehnt(f"«{name}»: ungültige Bemalung")
    if not isinstance(b, dict):
        raise fehler
    ids, daten = b.get("filamente"), b.get("daten")
    if not (isinstance(ids, list) and 1 <= len(ids) <= MAX_FARBEN and all(isinstance(f, str) for f in ids) and isinstance(daten, str)):
        raise fehler
    try:
        entpacker = zlib.decompressobj()
        roh = entpacker.decompress(base64.b64decode(daten, validate=True), n + 1)
    except (ValueError, zlib.error):
        raise fehler from None
    if len(roh) != n or not entpacker.eof:
        raise fehler
    codes = np.frombuffer(roh, dtype=np.uint8)
    if codes.max(initial=0) > len(ids):
        raise fehler
    return ids, codes


def _modell_xml(teile, malung=None):
    kopf = ('<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" '
            'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>')
    objekte, bauen = [], []
    for i, p in enumerate(teile, 1):
        pts = np.round(p.reshape(-1, 3), 4)
        eind, inv = np.unique(pts, axis=0, return_inverse=True)
        tri = inv.reshape(-1, 3)
        gueltig = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
        tri = tri[gueltig]
        if len(tri) < 4:
            raise Abgelehnt("Ein Teil hat zu wenige gültige Dreiecke")
        v = "".join(f'<vertex x="{x:.4f}" y="{y:.4f}" z="{z:.4f}"/>' for x, y, z in eind)
        if malung is None or malung[i - 1] is None:
            t = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in tri)
        else:
            t = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"' + (f' paint_color="{MALCODE[m]}"/>' if m else "/>")
                        for (a, b, c), m in zip(tri, malung[i - 1][gueltig]))
        objekte.append(f'<object id="{i}" type="model"><mesh><vertices>{v}</vertices><triangles>{t}</triangles></mesh></object>')
        bauen.append(f'<item objectid="{i}"/>')
    return kopf + "".join(objekte) + "</resources><build>" + "".join(bauen) + "</build></model>"


def baue_3mf(teile):
    bio = io.BytesIO()
    with zipfile.ZipFile(bio, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr("3D/3dmodel.model", _modell_xml(teile))
    return bio.getvalue()


def platten_lesen(auftrag):
    teile = auftrag.get("teile")
    if not isinstance(teile, list) or not teile:
        raise Abgelehnt("Keine Teile im Auftrag")
    if len(teile) > MAX_TEILE:
        raise Abgelehnt(f"Höchstens {MAX_TEILE} Teile pro Auftrag")
    n = auftrag.get("platten", 1)
    if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= MAX_PLATTEN:
        raise Abgelehnt(f"Höchstens {MAX_PLATTEN} Platten pro Auftrag")
    platten = [[] for _ in range(n)]
    for t in teile:
        if not isinstance(t, dict):
            raise Abgelehnt("Ungültiges Teil")
        p = t.get("platte", 0)
        if isinstance(p, bool) or not isinstance(p, int) or not 0 <= p < n:
            raise Abgelehnt("Ein Teil liegt auf einer Platte, die es nicht gibt")
        platten[p].append(t)
    for k, liste in enumerate(platten, 1):
        if not liste:
            raise Abgelehnt(f"Platte {k} ist leer")
    return platten


def auftrag_zu_platten(auftrag, dateien, laden, sammeln=None):
    geladen, gesamt, aus = {}, 0, []
    for liste in platten_lesen(auftrag):
        platziert = []
        for t in liste:
            if t.get("datei") not in dateien:
                raise Abgelehnt("Ein Teil verweist auf eine fehlende Datei")
            name = str(t.get("name") or t["datei"])[:100]
            if t["datei"] not in geladen:
                geladen[t["datei"]] = laden(dateien[t["datei"]], t["datei"])
            nr = t.get("teil_in_datei", 0)
            if not isinstance(nr, int) or isinstance(nr, bool) or not 0 <= nr < len(geladen[t["datei"]]):
                raise Abgelehnt(f"«{name}»: Teil nicht in der Datei")
            d = geladen[t["datei"]][nr]
            gesamt += len(d)
            if gesamt > MAX_DREIECKE * 2:
                raise Abgelehnt("Der Auftrag ist zu umfangreich (zu viele Dreiecke insgesamt)")
            platziert.append(teil_platzieren(d, matrix_pruefen(t.get("matrix"), name), name))
        aus.append((baue_3mf(platziert), len(platziert)))
        if sammeln is not None:
            sammeln.append(platziert)
    return aus


def platten_bauen(auftrag, dateien, laden, standard, sammeln=None):
    geladen, gesamt, aus = {}, 0, []
    for nr_platte, liste in enumerate(platten_lesen(auftrag), 1):
        objekte, slots, malung, bildteile, bildfarben = [], [], [], [], []
        for t in liste:
            if t.get("datei") not in dateien:
                raise Abgelehnt("Ein Teil verweist auf eine fehlende Datei")
            name = str(t.get("name") or t["datei"])[:100]
            if t["datei"] not in geladen:
                geladen[t["datei"]] = laden(dateien[t["datei"]], t["datei"])
            nr = t.get("teil_in_datei", 0)
            if not isinstance(nr, int) or isinstance(nr, bool) or not 0 <= nr < len(geladen[t["datei"]]):
                raise Abgelehnt(f"«{name}»: Teil nicht in der Datei")
            koerper = geladen[t["datei"]][nr]
            farben = t.get("filamente")
            if farben is None:
                farben = [standard] * len(koerper)
            elif not (isinstance(farben, list) and len(farben) == len(koerper) <= MAX_KOERPER and all(isinstance(f, str) for f in farben)):
                raise Abgelehnt(f"«{name}»: ungültige Farbangaben")
            gesamt += sum(len(k) for k in koerper)
            if gesamt > MAX_DREIECKE * 2:
                raise Abgelehnt("Der Auftrag ist zu umfangreich (zu viele Dreiecke insgesamt)")
            ganz = teil_platzieren(np.concatenate(koerper), matrix_pruefen(t.get("matrix"), name), name)
            grenzen = np.cumsum([len(k) for k in koerper])[:-1]
            netze = np.split(ganz, grenzen)
            bemalt = bemalung_lesen(t, len(ganz), name)
            anstrich = np.split(bemalt[1], grenzen) if bemalt else [None] * len(netze)
            koerper_neu, mal_neu = [], []
            for d, f, a in zip(netze, farben, anstrich):
                benutzt, je = [f], None
                if a is not None and a.any():
                    wahl = [f, *bemalt[0]]
                    benutzt = list(dict.fromkeys(wahl[i] for i in np.unique(a)))
                    je = np.array([benutzt.index(x) if x in benutzt else 0 for x in wahl])[a]
                haupt = f if f in benutzt else benutzt[0]
                koerper_neu.append((d, haupt))
                mal_neu.append((benutzt, je) if len(benutzt) > 1 else None)
                for j, x in enumerate(benutzt):
                    bildteile.append(d[je == j] if len(benutzt) > 1 else d)
                    bildfarben.append(x)
                slots.extend(x for x in benutzt if x not in slots)
            objekte.append(koerper_neu)
            malung.append(mal_neu)
        if len(slots) > MAX_FARBEN:
            raise Abgelehnt(f"Platte {nr_platte} hat {len(slots)} Farben, möglich sind {MAX_FARBEN}. Lege ein Teil auf eine andere Platte.")
        aus.append({"objekte": objekte, "slots": slots, "teile": len(objekte), "malung": malung, "bildfarben": bildfarben})
        if sammeln is not None:
            sammeln.append(bildteile)
    return aus


def turm_platz(objekte):
    kisten = []
    for o in objekte:
        alle = np.concatenate([d.reshape(-1, 3) for d, _ in o])
        kisten.append((alle[:, 0].min(), alle[:, 1].min(), alle[:, 0].max(), alle[:, 1].max()))
    x_alle = [TURM_RAND + 4 * i for i in range(int((PLATTE[0] - 2 * TURM_RAND - TURM_BREIT) // 4) + 1)] + [TURM_MITTE]
    x_alle.sort(key=lambda x: (abs(x - TURM_MITTE), x))
    y = PLATTE[1] - TURM_RAND - TURM_TIEF
    while y >= TURM_RAND:
        for x in x_alle:
            if all(x + TURM_BREIT + TURM_ABSTAND <= k[0] or x >= k[2] + TURM_ABSTAND or
                   y + TURM_TIEF + TURM_ABSTAND <= k[1] or y >= k[3] + TURM_ABSTAND for k in kisten):
                return x, y
        y -= 4
    return None


def baue_3mf_farben(objekte, slots, malung=None):
    alle = [d for o in objekte for d, _ in o]
    nummern = []
    for o, m in zip(objekte, malung or [[None] * len(o) for o in objekte]):
        for (_, f), mal in zip(o, m):
            if mal is None:
                nummern.append(None)
                continue
            ids, je = mal
            nummern.append(np.array([0 if x == f else slots.index(x) + 1 for x in ids], dtype=np.uint8)[je])
    netze = _modell_xml(alle, nummern)
    anfang, ende = netze.index("<resources>") + len("<resources>"), netze.index("</resources>")
    gruppen, bauteile, cfg, nr = [], [], [], 1
    for i, o in enumerate(objekte):
        oid = len(alle) + i + 1
        gruppen.append(f'<object id="{oid}" type="model"><components>'
                       + "".join(f'<component objectid="{nr + k}"/>' for k in range(len(o))) + "</components></object>")
        bauteile.append(f'<item objectid="{oid}"/>')
        farbe = [slots.index(f) + 1 for _, f in o]
        cfg.append(f'<object id="{oid}"><metadata key="name" value="Teil {i + 1}"/><metadata key="extruder" value="{farbe[0]}"/>'
                   + "".join(f'<part id="{nr + k}" subtype="normal_part"><metadata key="name" value="Körper {k + 1}"/>'
                             f'<metadata key="extruder" value="{n}"/></part>' for k, n in enumerate(farbe)) + "</object>")
        nr += len(o)
    modell = netze[:anfang] + netze[anfang:ende] + "".join(gruppen) + "</resources><build>" + "".join(bauteile) + "</build></model>"
    grund = baue_3mf(alle[:1])
    bio = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(grund)) as alt, zipfile.ZipFile(bio, "w", zipfile.ZIP_DEFLATED) as neu:
        for name in alt.namelist():
            neu.writestr(name, modell if name == "3D/3dmodel.model" else alt.read(name))
        neu.writestr("Metadata/model_settings.config", '<?xml version="1.0" encoding="UTF-8"?><config>' + "".join(cfg) + "</config>")
    return bio.getvalue()


def auftrag_zu_3mf(auftrag, dateien, laden):
    platten = auftrag_zu_platten(auftrag, dateien, laden)
    if len(platten) != 1:
        raise Abgelehnt("Dieser Auftrag hat mehrere Platten")
    return platten[0]
