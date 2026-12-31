import json
import re
import urllib.error
import urllib.request
import uuid


class Fehler(Exception):
    pass


class _OhneUmleitung(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


def _slug(*teile):
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", " ".join(t for t in teile if t).lower())).strip("-")


class Bambuddy:
    def __init__(self, url, schluessel, drucker_id):
        self.url = url.rstrip("/") + "/api/v1"
        self.schluessel, self.drucker_id = schluessel, drucker_id

    def _rufen(self, pfad, body=None, typ="application/json"):
        kopf = {"X-API-Key": self.schluessel}
        if body is not None:
            kopf["Content-Type"] = typ
        anfrage = urllib.request.Request(self.url + pfad, body, kopf)
        try:
            with urllib.request.build_opener(_OhneUmleitung).open(anfrage, timeout=120) as a:
                return json.loads(a.read(4 * 1024 * 1024))
        except urllib.error.HTTPError as e:
            raise Fehler(f"Bambuddy meldet HTTP {e.code}: {e.read(300).decode(errors='replace')}") from None
        except (urllib.error.URLError, OSError, ValueError) as e:
            raise Fehler(f"Bambuddy ist nicht erreichbar ({e})") from None

    def hochladen(self, name, inhalt):
        g = uuid.uuid4().hex
        body = (f'--{g}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                "Content-Type: model/3mf\r\n\r\n").encode() + inhalt + f"\r\n--{g}--\r\n".encode()
        return self._rufen("/library/files", body, f"multipart/form-data; boundary={g}")["id"]

    def einreihen(self, datei_id, menge=1, farben=None):
        daten = {"printer_id": self.drucker_id, "library_file_id": datei_id, "manual_start": True}
        if farben:
            daten["filament_overrides"] = farben
        if menge > 1:
            daten["quantity"] = menge
        return self._rufen("/queue/", json.dumps(daten).encode())["id"]

    def spulen(self, profile):
        spulen = self._rufen("/inventory/spools")
        spulen = spulen if isinstance(spulen, list) else spulen.get("spools", [])
        sorten = {}
        for sp in spulen:
            if sp.get("archived_at") or sp.get("archived"):
                continue
            material = (sp.get("material") or "").upper()
            farbe = (sp.get("rgba") or "")[:6]
            if material not in ("PLA", "PETG", "ABS", "ASA") or not re.fullmatch(r"[0-9A-Fa-f]{6}", farbe):
                continue
            preset = None
            for basis in (sp.get("slicer_filament_name"), f"Generic {material}"):
                treffer = sorted((p for p in profile if basis and (p == basis or p.startswith(basis + " @"))), key=len)
                if treffer:
                    preset = treffer[0]
                    break
            if not preset:
                continue
            marke = sp.get("brand") or ""
            marke = "" if marke == "Bambu Lab" else marke
            art = sp.get("subtype") or ""
            name = sp.get("color_name") or "#" + farbe.upper()
            sid = _slug(material, art, marke, name)[:80]
            titel = " ".join(x for x in (marke, material, art) if x)
            sorten[sid] = {"id": sid, "name": f"{titel} · {name}"[:80], "material": material, "farbe": "#" + farbe.upper(), "preset": preset}
        return sorted(sorten.values(), key=lambda x: (x["material"], x["name"]))[:80]
