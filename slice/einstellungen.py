import json
import os
import re

from pruefen import Abgelehnt

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "drucker.json"), encoding="utf-8") as _f:
    _ALLE = json.load(_f)
NAME = os.environ.get("DRUCKER") or "P2S"
if NAME not in _ALLE:
    raise SystemExit(f"DRUCKER={NAME} ist unbekannt. Möglich: {', '.join(_ALLE)}")
MODELL = _ALLE[NAME]
DRUCKER = MODELL["maschine"]
BAURAUM = tuple(float(x) for x in MODELL["bauraum"])
DUESE = "0.4 mm"
BETT = os.environ.get("DRUCKPLATTE") or "Textured PEI Plate"
PLATTEN = {"PLA": BETT}
PLATTE_SONST = os.environ.get("DRUCKPLATTE_ANDERE") or BETT
MATERIALIEN = ("PLA", "PETG", "ABS", "ASA")
QUALITAET = MODELL["prozess"]
FUELLUNG = (15, 30, 60, 100)
WAENDE = (2, 3, 4)
STUETZEN = {"aus": None, "baum": "tree(auto)", "normal": "normal(auto)"}
RAND = {
    "keiner": {"brim_type": "no_brim", "skirt_loops": "0"},
    "skirt": {"brim_type": "no_brim", "skirt_loops": "2"},
    "brim3": {"brim_type": "outer_only", "brim_width": "3", "skirt_loops": "0"},
    "brim5": {"brim_type": "outer_only", "brim_width": "5", "skirt_loops": "0"},
    "brim8": {"brim_type": "outer_only", "brim_width": "8", "skirt_loops": "0"},
}
MAX_MENGE = 20


def platte_fuer(material):
    return PLATTEN.get(material, PLATTE_SONST)


ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,79}$")
FARBE_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_FILAMENTE = 80


def filamente_pruefen(liste):
    if not isinstance(liste, list) or not 1 <= len(liste) <= MAX_FILAMENTE:
        raise Abgelehnt("Ungültige Filamentliste")
    aus = {}
    for x in liste:
        if not isinstance(x, dict):
            raise Abgelehnt("Ungültige Filamentliste")
        i, n, m, f, p = x.get("id"), x.get("name"), x.get("material"), x.get("farbe"), x.get("preset")
        if not (isinstance(i, str) and ID_RE.fullmatch(i) and isinstance(n, str) and 1 <= len(n) <= 80 and m in MATERIALIEN
                and isinstance(f, str) and FARBE_RE.fullmatch(f) and isinstance(p, str) and p in MODELL["profile"]) or i in aus:
            raise Abgelehnt("Ungültige Filamentliste")
        aus[i] = {"id": i, "name": n, "material": m, "farbe": f, "preset": p}
    return aus


def vorbereitung(fil):
    return {"duese": DUESE, "platte": platte_fuer(fil["material"]), "filament": fil["name"], "material": fil["material"],
            "farbe": fil["farbe"], "preset": fil["preset"]}


def vorgabe_filamente():
    farben = [("weiss", "Weiss", "#F2F2F2"), ("schwarz", "Schwarz", "#1C1C1C"), ("grau", "Grau", "#8A8D91"),
              ("rot", "Rot", "#C62828"), ("blau", "Blau", "#1565C0"), ("gruen", "Grün", "#2E7D32")]
    return [{"id": f"{m.lower()}-{i}", "name": f"{m} · {n}", "material": m, "farbe": c, "preset": p}
            for m, p in MODELL["filament"].items() for i, n, c in farben]


def lade_filamente():
    pfad = os.environ.get("FILAMENTE")
    if pfad and os.path.exists(pfad):
        with open(pfad, encoding="utf-8") as f:
            return filamente_pruefen(json.load(f)["filamente"])
    return filamente_pruefen(vorgabe_filamente())


def uebersetzen(e, filamente):
    if not isinstance(e, dict):
        raise Abgelehnt("Einstellungen fehlen")

    def wahl(schluessel, erlaubt):
        w = e.get(schluessel)
        if isinstance(w, bool) or w not in erlaubt:
            raise Abgelehnt(f"Ungültige Einstellung: {schluessel}")
        return w

    prozess = QUALITAET[wahl("qualitaet", QUALITAET)]
    fil = filamente.get(e.get("filament")) if isinstance(e.get("filament"), str) else None
    if not fil:
        raise Abgelehnt("Ungültige Einstellung: filament")
    fuellung = wahl("fuellung", FUELLUNG)
    ueber = {"sparse_infill_density": f"{fuellung}%", "wall_loops": str(wahl("waende", WAENDE))}
    if fuellung == 100:
        ueber["sparse_infill_pattern"] = "zig-zag"
    art = STUETZEN[wahl("stuetzen", STUETZEN)]
    if art is None:
        ueber["enable_support"] = "0"
    else:
        nur = e.get("stuetzen_nur_platte")
        if not isinstance(nur, bool):
            raise Abgelehnt("Ungültige Einstellung: stuetzen_nur_platte")
        ueber.update(enable_support="1", support_type=art, support_on_build_plate_only="1" if nur else "0")
    ueber.update(RAND[wahl("rand", RAND)])
    menge = e.get("menge")
    if isinstance(menge, bool) or not isinstance(menge, int) or not 1 <= menge <= MAX_MENGE:
        raise Abgelehnt("Ungültige Einstellung: menge")
    return prozess, fil["preset"], ueber, menge
