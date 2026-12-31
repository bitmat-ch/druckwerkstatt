import gzip
import json
import re
import urllib.error
import urllib.request
import uuid

from einstellungen import BETT, DRUCKER
from pruefen import Abgelehnt

ZEITLIMIT = 150


def _post(url, daten, kopf, zeit):
    r = urllib.request.Request(url, daten, kopf)
    with urllib.request.urlopen(r, timeout=zeit) as a:
        return a.read(), dict(a.headers)


class Slicer:
    def __init__(self, url):
        self.url = url.rstrip("/")
        self._cache = {}

    def _aufloesen(self, kategorie, name, extra=None):
        schluessel = (kategorie, name, json.dumps(extra, sort_keys=True) if extra else "")
        if schluessel not in self._cache:
            profil = {"name": name, "inherits": name, **(extra or {})}
            d, _ = _post(self.url + "/profiles/resolve", json.dumps({"category": kategorie, "profile": profil}).encode(),
                         {"Content-Type": "application/json"}, 30)
            self._cache[schluessel] = json.loads(d)["profile"]
        return self._cache[schluessel]

    def slicen(self, dreimf, prozess, filament, overrides, bett=BETT, farben=None, als_3mf=False):
        try:
            drucker = self._aufloesen("machine", DRUCKER)
            q = self._aufloesen("process", prozess, {"name": "druck3d", **overrides})
            ff = [self._aufloesen("filament", p, {"filament_colour": [c]}) for p, c in farben] if farben else [self._aufloesen("filament", filament)]
            g = uuid.uuid4().hex
            felder = {"bedType": bett, "arrange": ""}
            if als_3mf:
                felder["exportType"] = "3mf"
            body = b""
            for k, v in felder.items():
                body += f'--{g}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
            for k, n, inhalt, typ in (("file", "auftrag.3mf", dreimf, "model/3mf"),
                                      ("printerProfile", "p.json", json.dumps(drucker).encode(), "application/json"),
                                      ("presetProfile", "q.json", json.dumps(q).encode(), "application/json"),
                                      *(("filamentProfile", f"f{i}.json", json.dumps(f).encode(), "application/json") for i, f in enumerate(ff))):
                body += (f'--{g}\r\nContent-Disposition: form-data; name="{k}"; filename="{n}"\r\n'
                         f'Content-Type: {typ}\r\n\r\n').encode() + inhalt + b"\r\n"
            body += f"--{g}--\r\n".encode()
            gcode, kopf = _post(self.url + "/slice", body, {"Content-Type": f"multipart/form-data; boundary={g}"}, ZEITLIMIT)
        except urllib.error.HTTPError as e:
            roh = e.read()
            print("Slicer HTTP", e.code, roh[:1500].decode("utf-8", "ignore"), flush=True)
            raise Abgelehnt(_slicer_fehler(roh)) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            raise Abgelehnt("Der Slicer ist gerade nicht erreichbar oder braucht zu lange. Bitte versuche es später noch einmal.") from None
        if als_3mf:
            if not gcode.startswith(b"PK"):
                raise Abgelehnt("Der Slicer hat keine Druckdatei geliefert")
            return gcode
        h = {k.lower(): v for k, v in kopf.items()}
        text = gcode[:20000].decode("utf-8", "ignore")
        m = re.search(r"total layer number:\s*(\d+)", text)
        kenn = {}
        if farben:
            g_je = re.search(r"total filament weight \[g\]\s*:\s*([0-9.,]+)", text)
            kenn["je_filament_g"] = [round(float(x), 2) for x in g_je.group(1).split(",")] if g_je else []
        return gzip.compress(gcode, 6), {
            **kenn,
            "druckzeit_s": int(float(h.get("x-print-time-seconds", 0))),
            "filament_g": round(float(h.get("x-filament-used-g", 0)), 2),
            "filament_mm": round(float(h.get("x-filament-used-mm", 0)), 1),
            "schichten": int(m.group(1)) if m else None,
        }


def _slicer_fehler(roh):
    t = roh.decode("utf-8", "ignore")
    if "empty or has no object fully inside" in t or "out of" in t.lower():
        return "Das Teil passt nicht auf die Platte."
    if "Invalid parameter value" in t:
        return "Diese Kombination von Einstellungen geht nicht. Bitte ändere eine Einstellung."
    return "Der Slicer konnte das Modell nicht berechnen. Das Modell ist vielleicht beschädigt oder nicht druckbar."
