import io
import math
import re
import xml.etree.ElementTree as ET
import zipfile

import numpy as np

MAX_DATEI = 50 * 1024 * 1024
MAX_DREIECKE = 1_000_000
MAX_ZIP_EINTRAEGE = 2000
MAX_ZIP_ENTPACKT = 300 * 1024 * 1024
MAX_XML = 200 * 1024 * 1024
MAX_TIEFE = 8
EINHEIT = {"micron": 0.001, "millimeter": 1.0, "centimeter": 10.0, "inch": 25.4, "foot": 304.8, "meter": 1000.0}


class Abgelehnt(Exception):
    """Auftrag oder Datei abgelehnt; der Text wird angezeigt."""


def _endlich(a, name):
    if not np.isfinite(a).all():
        raise Abgelehnt(f"«{name}»: ungültige Zahlen in der Datei")


def lade_stl(daten, name):
    if len(daten) >= 84:
        n = int.from_bytes(daten[80:84], "little")
        if 84 + 50 * n == len(daten):
            if n > MAX_DREIECKE:
                raise Abgelehnt(f"«{name}»: zu viele Dreiecke ({n:,}), erlaubt sind {MAX_DREIECKE:,}".replace(",", "'"))
            rec = np.frombuffer(daten, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), count=n, offset=84)
            return [rec["v"].astype(np.float64)]
    kopf = daten[:512].lstrip().lower()
    if kopf.startswith(b"solid") and b"facet" in daten[:4096] + daten[-4096:]:
        zahlen = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", daten)
        if len(zahlen) % 3 or not zahlen:
            raise Abgelehnt(f"«{name}»: STL-Datei ist beschädigt")
        if len(zahlen) // 3 > MAX_DREIECKE:
            raise Abgelehnt(f"«{name}»: zu viele Dreiecke")
        try:
            v = np.array(zahlen, dtype=np.float64).reshape(-1, 3, 3)
        except ValueError:
            raise Abgelehnt(f"«{name}»: STL-Datei ist beschädigt")
        return [v]
    raise Abgelehnt(f"«{name}»: keine gültige STL-Datei")


def _lokal(tag):
    return tag.rsplit("}", 1)[-1]


def _attr(e, name):
    for k, v in e.attrib.items():
        if _lokal(k) == name:
            return v
    return None


def _matrix12(text):
    if not text:
        return None
    try:
        v = [float(x) for x in text.split()]
    except ValueError:
        raise Abgelehnt("3MF: ungültige Transformation")
    if len(v) != 12 or not all(math.isfinite(x) for x in v):
        raise Abgelehnt("3MF: ungültige Transformation")
    return np.array(v).reshape(4, 3)


def _anwenden(p, m):
    return p if m is None else p @ m[:3] + m[3]


def _lies_modell(xml, name):
    if b"<!DOCTYPE" in xml[:4096].upper() or b"<!ENTITY" in xml.upper():
        raise Abgelehnt(f"«{name}»: 3MF-Datei enthält nicht erlaubte Angaben")
    objekte, items, einheit = {}, [], "millimeter"
    verts, tris = [], []
    obj = None
    try:
        for ereignis, e in ET.iterparse(io.BytesIO(xml), events=("start", "end")):
            tag = _lokal(e.tag)
            if ereignis == "start":
                if tag == "model":
                    einheit = e.attrib.get("unit", "millimeter")
                elif tag == "object":
                    obj = {"id": e.attrib.get("id"), "name": e.attrib.get("name"), "komp": [], "mesh": None}
                    verts, tris = [], []
                continue
            if tag == "vertex":
                verts.append((float(e.attrib["x"]), float(e.attrib["y"]), float(e.attrib["z"])))
                e.clear()
            elif tag == "triangle":
                tris.append((int(e.attrib["v1"]), int(e.attrib["v2"]), int(e.attrib["v3"])))
                e.clear()
                if len(tris) > MAX_DREIECKE:
                    raise Abgelehnt(f"«{name}»: zu viele Dreiecke")
            elif tag == "component" and obj is not None:
                obj["komp"].append((e.attrib.get("objectid"), _attr(e, "path"), _matrix12(e.attrib.get("transform"))))
            elif tag == "mesh" and obj is not None:
                if verts and tris:
                    v = np.array(verts, dtype=np.float64)
                    t = np.array(tris, dtype=np.int64)
                    if t.min() < 0 or t.max() >= len(v):
                        raise Abgelehnt(f"«{name}»: ungültiger Dreiecksverweis")
                    obj["mesh"] = v[t]
                verts, tris = [], []
            elif tag == "object" and obj is not None:
                objekte[obj["id"]] = obj
                obj = None
            elif tag == "item":
                items.append((e.attrib.get("objectid"), _matrix12(e.attrib.get("transform"))))
    except ET.ParseError:
        raise Abgelehnt(f"«{name}»: 3MF-Datei ist beschädigt")
    except (KeyError, ValueError):
        raise Abgelehnt(f"«{name}»: 3MF-Datei ist beschädigt")
    if einheit not in EINHEIT:
        einheit = "millimeter"
    return objekte, items, EINHEIT[einheit]


def _koerper_arten(z, namen):
    pfad = "Metadata/model_settings.config"
    if pfad not in namen or z.getinfo(pfad).file_size > 5 * 1024 * 1024:
        return {}
    roh = z.read(pfad)
    if b"<!DOCTYPE" in roh or b"<!ENTITY" in roh:
        return {}
    try:
        wurzel = ET.fromstring(roh)
    except ET.ParseError:
        return {}
    return {(o.get("id"), p.get("id")): p.get("subtype") for o in wurzel.iter("object") for p in o.iter("part") if p.get("subtype")}


def lade_3mf(daten, name, koerper=False):
    try:
        z = zipfile.ZipFile(io.BytesIO(daten))
    except zipfile.BadZipFile:
        raise Abgelehnt(f"«{name}»: keine gültige 3MF-Datei")
    infos = z.infolist()
    if len(infos) > MAX_ZIP_EINTRAEGE:
        raise Abgelehnt(f"«{name}»: 3MF enthält zu viele Einträge")
    if sum(i.file_size for i in infos) > MAX_ZIP_ENTPACKT or any(i.file_size > MAX_XML for i in infos):
        raise Abgelehnt(f"«{name}»: 3MF ist entpackt zu gross")
    for i in infos:
        if i.filename.startswith("/") or ".." in i.filename.split("/") or "\\" in i.filename or ":" in i.filename:
            raise Abgelehnt(f"«{name}»: 3MF enthält ungültige Pfade")
    namen = {i.filename for i in infos}
    haupt = "3D/3dmodel.model"
    if "_rels/.rels" in namen:
        m = re.search(rb'Target="([^"]+)"[^>]*Type="[^"]*3dmodel"|Type="[^"]*3dmodel"[^>]*Target="([^"]+)"', z.read("_rels/.rels"))
        if m:
            haupt = (m.group(1) or m.group(2)).decode("utf-8", "replace").lstrip("/")
    if haupt not in namen:
        raise Abgelehnt(f"«{name}»: 3MF enthält kein Modell")
    modelle = {}

    def modell(pfad):
        pfad = pfad.lstrip("/")
        if pfad not in modelle:
            if pfad not in namen:
                raise Abgelehnt(f"«{name}»: 3MF verweist auf fehlende Teile")
            modelle[pfad] = _lies_modell(z.read(pfad), name)
        return modelle[pfad]

    objekte, items, einheit = modell(haupt)
    zaehler = [0]
    arten = _koerper_arten(z, namen)

    def sammle(pfad, oid, m, tiefe=0):
        if tiefe > MAX_TIEFE:
            raise Abgelehnt(f"«{name}»: 3MF ist zu tief verschachtelt")
        o = modell(pfad)[0].get(oid)
        if o is None:
            return []
        aus = []
        if o["mesh"] is not None:
            zaehler[0] += len(o["mesh"])
            if zaehler[0] > MAX_DREIECKE:
                raise Abgelehnt(f"«{name}»: zu viele Dreiecke")
            aus.append(_anwenden(o["mesh"], m))
        for kid, kpfad, km in o["komp"]:
            art = arten.get((oid, kid)) if tiefe == 0 else None
            if art == "negative_part":
                raise Abgelehnt(f"«{name}»: enthält Negativteile, das können wir noch nicht verarbeiten")
            if art not in (None, "normal_part"):
                continue
            for t in sammle(kpfad or pfad, kid, None, tiefe + 1):
                aus.append(_anwenden(_anwenden(t, km), m))
        return aus

    ergebnis = []
    for oid, m in items:
        teile = sammle(haupt, oid, m)
        if teile:
            ergebnis.append([t * einheit for t in teile] if koerper else np.concatenate(teile) * einheit)
    if not ergebnis:
        raise Abgelehnt(f"«{name}»: kein Modell in der 3MF-Datei")
    return ergebnis


def lade_koerper(daten, name):
    if len(daten) > MAX_DATEI:
        raise Abgelehnt(f"«{name}»: grösser als 50 MB")
    teile = lade_3mf(daten, name, koerper=True) if daten[:2] == b"PK" else [[t] for t in lade_stl(daten, name)]
    for koerper in teile:
        if sum(len(k) for k in koerper) < 4:
            raise Abgelehnt(f"«{name}»: zu wenige Dreiecke")
        for k in koerper:
            _endlich(k, name)
    return teile


def lade(daten, name):
    if len(daten) > MAX_DATEI:
        raise Abgelehnt(f"«{name}»: grösser als 50 MB")
    if daten[:2] == b"PK":
        teile = lade_3mf(daten, name)
    else:
        teile = lade_stl(daten, name)
    for t in teile:
        if len(t) < 4:
            raise Abgelehnt(f"«{name}»: zu wenige Dreiecke")
        _endlich(t, name)
    return teile
