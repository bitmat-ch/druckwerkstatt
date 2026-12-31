import io
import json
import zipfile

import numpy as np

import bauen
import einstellungen
import pruefen
from pruefen import Abgelehnt

ROLLEN = ("platte", "rahmen", "text", "symbol")
MAX_BREITE, MAX_TIEFE, MAX_DICKE = 250.0, 200.0, 10.0
MAX_FARBEN = 5
RAND_UNTEN = 5.0
TURM_X, TURM_ABSTAND = 98.0, 8.0


def ist_schild(auftrag):
    return isinstance(auftrag, dict) and auftrag.get("art") == "schild"


def lesen(auftrag, dateien, liste):
    roh = auftrag.get("teile")
    if not isinstance(roh, list) or not 1 <= len(roh) <= len(ROLLEN):
        raise Abgelehnt("Ungültiges Schild")
    teile, slots = {}, []
    for t in roh:
        if not isinstance(t, dict) or t.get("rolle") not in ROLLEN or t["rolle"] in teile:
            raise Abgelehnt("Ungültiges Schild")
        fid, datei = t.get("filament"), t.get("datei")
        if not isinstance(fid, str) or fid not in liste:
            raise Abgelehnt("Eine Farbe ist nicht mehr verfügbar")
        if not isinstance(datei, str) or datei not in dateien:
            raise Abgelehnt("Ein Teil verweist auf eine fehlende Datei")
        netze = pruefen.lade(dateien[datei], datei)
        teile[t["rolle"]] = (np.concatenate(netze), fid)
    if "platte" not in teile:
        raise Abgelehnt("Dem Schild fehlt die Grundplatte")
    aus = [(r, *teile[r]) for r in ROLLEN if r in teile]
    for _, _, fid in aus:
        if fid not in slots:
            slots.append(fid)
    if len(slots) > MAX_FARBEN:
        raise Abgelehnt(f"Höchstens {MAX_FARBEN} Farben pro Auftrag")
    if len({liste[f]["material"] for f in slots}) > 1:
        raise Abgelehnt("Alle Farben eines Schildes müssen aus demselben Material sein")
    return aus, slots


def platzieren(teile, mehrfarbig):
    alle = np.concatenate([d.reshape(-1, 3) for _, d, _ in teile])
    lo, hi = alle.min(0), alle.max(0)
    mass = hi - lo
    if mass[0] > MAX_BREITE + 0.1 or mass[1] > MAX_TIEFE + 0.1 or mass[2] > MAX_DICKE + 0.1:
        raise Abgelehnt(f"Das Schild ist zu gross (höchstens {MAX_BREITE:.0f} × {MAX_TIEFE:.0f} × {MAX_DICKE:.0f} mm)")
    if mass[0] < 20 or mass[1] < 20 or mass[2] < 1:
        raise Abgelehnt("Das Schild ist zu klein")
    y = RAND_UNTEN if mehrfarbig else (bauen.PLATTE[1] - mass[1]) / 2
    weg = np.array([(bauen.PLATTE[0] - mass[0]) / 2, y, 0]) - lo
    turm = (TURM_X, round(float(y + mass[1] + TURM_ABSTAND), 1)) if mehrfarbig else None
    return [(r, d + weg, f) for r, d, f in teile], turm, mass


def dreimf(teile, slots):
    netze = bauen._modell_xml([d for _, d, _ in teile])
    objekte = netze[netze.index("<resources>") + len("<resources>"):netze.index("</resources>")]
    ganz = len(teile) + 1
    modell = (netze[:netze.index("<resources>")] + "<resources>" + objekte + f'<object id="{ganz}" type="model"><components>'
              + "".join(f'<component objectid="{i}"/>' for i in range(1, ganz)) + f'</components></object></resources><build><item objectid="{ganz}"/></build></model>')
    nr = [slots.index(f) + 1 for _, _, f in teile]
    cfg = (f'<?xml version="1.0" encoding="UTF-8"?><config><object id="{ganz}"><metadata key="name" value="Schild"/><metadata key="extruder" value="{nr[0]}"/>'
           + "".join(f'<part id="{i}" subtype="normal_part"><metadata key="name" value="{r}"/><metadata key="extruder" value="{n}"/></part>'
                     for i, ((r, _, _), n) in enumerate(zip(teile, nr), 1)) + "</object></config>")
    grund = bauen.baue_3mf([d for _, d, _ in teile])
    aus = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(grund)) as alt, zipfile.ZipFile(aus, "w", zipfile.ZIP_DEFLATED) as neu:
        for name in alt.namelist():
            neu.writestr(name, modell if name == "3D/3dmodel.model" else alt.read(name))
        neu.writestr("Metadata/model_settings.config", cfg)
    return aus.getvalue()


def vorbereiten(auftrag, dateien, liste):
    teile, slots = lesen(auftrag, dateien, liste)
    wahl = auftrag.get("einstellungen") if isinstance(auftrag.get("einstellungen"), dict) else {}
    fest = {"qualitaet": wahl.get("qualitaet", "standard"), "menge": wahl.get("menge", 1), "filament": slots[0],
            "fuellung": 15, "waende": 3, "stuetzen": "aus", "stuetzen_nur_platte": None, "rand": "keiner"}
    prozess, preset, ueber, menge = einstellungen.uebersetzen(fest, liste)
    teile, turm, mass = platzieren(teile, len(slots) > 1)
    if turm:
        ueber.update(wipe_tower_x=[str(turm[0])], wipe_tower_y=[str(turm[1])])
    grund = liste[slots[0]]
    return {"dreimf": dreimf(teile, slots), "prozess": prozess, "filament": preset, "overrides": ueber, "menge": menge,
            "slots": slots, "grund": grund, "bett": einstellungen.platte_fuer(grund["material"]), "mass": mass, "teile": teile,
            "vorbereitung": {**einstellungen.vorbereitung(grund), "filament": ", ".join(liste[f]["name"] for f in slots)}}


def druckauftrag(auftrag, dateien, liste, slicer):
    v = vorbereiten(auftrag, dateien, liste)
    farben = [liste[f]["farbe"] for f in v["slots"]]
    datei = slicer.slicen(v["dreimf"], v["prozess"], v["filament"], v["overrides"], v["bett"],
                          farben=[(liste[f]["preset"], liste[f]["farbe"]) for f in v["slots"]], als_3mf=True)
    return datei, {"fertig": True, "drucker": einstellungen.DRUCKER, "bett": v["bett"], "farben": farben, "farbe": v["grund"]["farbe"],
                   "menge": v["menge"], "teile": 1, "platte": 1, "platten": 1, "vorbereitung": v["vorbereitung"]}


def rechnen(job, auftrag, dateien, liste, slicer):
    v = vorbereiten(auftrag, dateien, liste)
    slots, grund, menge, mass = v["slots"], v["grund"], v["menge"], v["mass"]
    job["platten"] = 1
    grund = liste[slots[0]]
    gcode, kenn = slicer.slicen(v["dreimf"], v["prozess"], v["filament"], v["overrides"], v["bett"],
                                farben=[(liste[f]["preset"], liste[f]["farbe"]) for f in slots])
    gramm = kenn.pop("je_filament_g")
    if len(gramm) != len(slots):
        raise Abgelehnt("Der Slicer hat nicht jede Farbe berechnet. Bitte versuche andere Farben oder ein kleineres Schild.")
    kenn["filament_g"] = round(sum(gramm), 2)
    kenn["teile"] = 1
    ergebnis = {
        "art": "schild", "druckzeit_s": kenn["druckzeit_s"], "filament_g": kenn["filament_g"], "filament_mm": kenn.get("filament_mm", 0),
        "schichten": kenn["schichten"], "teile": 1, "menge": menge, "platten": [kenn],
        "masse": [round(float(x), 1) for x in mass],
        "farben": [{"filament": f, "name": liste[f]["name"], "farbe": liste[f]["farbe"], "material": liste[f]["material"],
                    "preset": liste[f]["preset"], "g": g} for f, g in zip(slots, gramm)],
        "vorbereitung": v["vorbereitung"],
    }
    return [gcode], ergebnis
