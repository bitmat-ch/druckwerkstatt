import json
import mimetypes
import os
import pathlib
import re
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import bambuddy
import thingiverse

STATIC = pathlib.Path(__file__).resolve().parent / "static"
ABLAGE = pathlib.Path(tempfile.gettempdir()) / "auftraege"
SLICER = os.environ.get("SLICE_URL", "http://dienst:8780")
TOKEN = os.environ.get("THINGIVERSE_TOKEN", "").strip()
MAX_KOERPER = 64 * 1024 * 1024
MAX_ENTWUERFE = 5
ID_RE = re.compile(r"[0-9a-f]{32}")

BAMBUDDY = None
if os.environ.get("BAMBUDDY_URL") and os.environ.get("BAMBUDDY_KEY"):
    BAMBUDDY = bambuddy.Bambuddy(os.environ["BAMBUDDY_URL"], os.environ["BAMBUDDY_KEY"],
                                 int(os.environ.get("BAMBUDDY_DRUCKER_ID") or 1))

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/wasm", ".wasm")
senden_sperre = threading.Lock()


def slicer_rufen(pfad, felder=None):
    body, kopf = None, {}
    if felder is not None:
        g = uuid.uuid4().hex
        body = b"".join(f'--{g}\r\nContent-Disposition: form-data; name="{n}"; filename="{n}"\r\n\r\n'.encode() + d + b"\r\n"
                        for n, d in felder) + f"--{g}--\r\n".encode()
        kopf["Content-Type"] = f"multipart/form-data; boundary={g}"
    try:
        with urllib.request.urlopen(urllib.request.Request(SLICER + pfad, body, kopf), timeout=600) as a:
            return a.status, a.read(), a.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers
    except (urllib.error.URLError, OSError):
        return 503, json.dumps({"fehler": "Der Slicer ist gerade nicht erreichbar."}).encode(), {}


def drucker():
    status, inhalt, _ = slicer_rufen("/v1/drucker")
    if status != 200:
        raise bambuddy.Fehler("Der Slicer ist noch nicht bereit. Bitte lade die Seite gleich neu.")
    return json.loads(inhalt)


def filamente(info):
    if BAMBUDDY:
        try:
            liste = BAMBUDDY.spulen(info["profile"])
            if liste:
                return liste, True
        except bambuddy.Fehler as e:
            print("Spulenlager:", e, flush=True)
    return info["filamente"], False


def ablage(jid):
    return ABLAGE / jid


def speichern(jid, teile, liste, aus_lager):
    ABLAGE.mkdir(exist_ok=True)
    for alt in sorted(ABLAGE.iterdir(), key=lambda p: p.stat().st_mtime)[:-(MAX_ENTWUERFE - 1)]:
        shutil.rmtree(alt, ignore_errors=True)
    ziel = ablage(jid)
    ziel.mkdir()
    for name, inhalt in teile.items():
        (ziel / name).write_bytes(inhalt)
    (ziel / "meta.json").write_text(json.dumps({"filamente": liste, "aus_lager": aus_lager, "dateien": list(teile)}))


def druckdatei(jid, platte):
    meta = json.loads((ablage(jid) / "meta.json").read_text())
    felder = [(n, (ablage(jid) / n).read_bytes()) for n in meta["dateien"]]
    felder.append(("filamente", json.dumps(meta["filamente"]).encode()))
    felder.append(("platte", str(platte).encode()))
    status, inhalt, kopf = slicer_rufen("/v1/druckauftrag", felder)
    if status != 200:
        try:
            text = json.loads(inhalt)["fehler"]
        except (ValueError, KeyError):
            text = f"Der Slicer meldet HTTP {status}."
        raise bambuddy.Fehler(text)
    return inhalt, {**json.loads(kopf["X-Profil"]), "aus_lager": meta["aus_lager"]}


def senden(jid):
    nummern, platte, platten = [], 1, 1
    while platte <= platten:
        inhalt, w = druckdatei(jid, platte)
        platten = w["platten"]
        name = f"werkstatt-{time.strftime('%Y%m%d-%H%M%S')}" + (f"-p{platte}" if platten > 1 else "") + ".gcode.3mf"
        farben = None
        if w["aus_lager"]:
            farben = [{"slot_id": i, "type": w["material"], "color": c, "force_color_match": True} for i, c in enumerate(w["farben"], 1)]
        try:
            nummern.append(BAMBUDDY.einreihen(BAMBUDDY.hochladen(name, inhalt), w["menge"], farben))
        except bambuddy.Fehler as e:
            davor = f" Platten 1 bis {platte - 1} stehen schon in der Warteschlange." if platte > 1 else ""
            raise bambuddy.Fehler(f"{e}{davor}") from None
        platte += 1
    return nummern


class Handler(BaseHTTPRequestHandler):
    server_version = "werkstatt"
    protocol_version = "HTTP/1.1"
    timeout = 90

    def log_message(self, *a):
        pass

    def antwort(self, code, body, typ="application/json; charset=utf-8", kopf=None):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        for k, v in (kopf or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def fehler(self, code, text):
        self.antwort(code, {"fehler": text})

    def seite(self):
        try:
            info = drucker()
        except bambuddy.Fehler as e:
            return self.antwort(503, str(e).encode(), "text/plain; charset=utf-8")
        liste, _ = filamente(info)
        config = {"DRUCK3D_BAURAUM": info["bauraum"], "DRUCK3D_DRUCKER": info["name"],
                  "DRUCK3D_FILAMENTE": {"filamente": [{k: f[k] for k in ("id", "name", "material", "farbe")} for f in liste]},
                  "DRUCK3D_THINGIVERSE": bool(TOKEN), "DRUCK3D_BAMBUDDY": BAMBUDDY is not None}
        script = "".join(f"window.{k}={json.dumps(v).replace('<', chr(92) + 'u003c')};" for k, v in config.items())
        html = (STATIC / "index.html").read_text().replace("<!--KOPF-->", f"<script>{script}</script>")
        self.antwort(200, html.encode(), "text/html; charset=utf-8")

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        pfad, query = url.path, urllib.parse.parse_qs(url.query)
        platte = query.get("platte", ["1"])[0]
        platte = int(platte) if re.fullmatch(r"[1-9]", platte) else 1
        if pfad == "/":
            return self.seite()
        if pfad.startswith("/api/thingiverse"):
            return self.thingiverse(pfad[len("/api/thingiverse"):], query)
        m = re.fullmatch(r"/api/druck3d/vorschau/([0-9a-f]{32})(/gcode|/datei)?", pfad)
        if m:
            jid, art = m.group(1), m.group(2)
            if art == "/datei":
                if not ablage(jid).is_dir():
                    return self.fehler(410, "Die Berechnung ist abgelaufen. Bitte berechne noch einmal.")
                try:
                    inhalt, _ = druckdatei(jid, platte)
                except bambuddy.Fehler as e:
                    return self.fehler(502, str(e))
                return self.antwort(200, inhalt, "model/3mf",
                                    {"Content-Disposition": f'attachment; filename="werkstatt-platte{platte}.gcode.3mf"'})
            status, inhalt, kopf = slicer_rufen(f"/v1/vorschau/{jid}" + (f"/gcode?platte={platte}" if art else ""))
            extra = {"Content-Encoding": kopf["Content-Encoding"]} if kopf and kopf.get("Content-Encoding") else None
            typ = kopf.get("Content-Type", "application/json") if kopf else "application/json"
            return self.antwort(status, inhalt, typ, extra)
        datei = (STATIC / urllib.parse.unquote(pfad).lstrip("/")).resolve()
        if datei.is_relative_to(STATIC) and datei.is_file() and datei.name != "index.html":
            return self.antwort(200, datei.read_bytes(), mimetypes.guess_type(datei.name)[0] or "application/octet-stream")
        if pfad == "/cad/index.html" or pfad == "/cad/":
            return self.antwort(200, (STATIC / "cad" / "index.html").read_bytes(), "text/html; charset=utf-8")
        self.fehler(404, "Nicht gefunden.")

    def thingiverse(self, pfad, query):
        if not TOKEN:
            return self.fehler(503, "Thingiverse ist nicht eingerichtet.")
        wert = lambda k, v: query.get(k, [v])[0]
        try:
            if pfad == "/liste":
                seite = wert("seite", "1")
                return self.antwort(200, thingiverse.liste(TOKEN, wert("art", "popular"), wert("q", ""),
                                                           int(seite) if seite.isascii() and seite.isdigit() else 1))
            if m := re.fullmatch(r"/modell/(\d{1,10})", pfad):
                return self.antwort(200, thingiverse.modell(TOKEN, int(m[1])))
            if m := re.fullmatch(r"/datei/(\d{1,10})/(\d{1,10})", pfad):
                return self.antwort(200, thingiverse.datei(TOKEN, int(m[1]), int(m[2])), "application/octet-stream")
        except thingiverse.Fehler as e:
            return self.fehler(e.status, str(e))
        self.fehler(404, "Nicht gefunden.")

    def do_POST(self):
        if self.headers.get("X-Werkstatt") != "1":
            self.close_connection = True
            return self.fehler(403, "Nicht erlaubt.")
        laenge = self.headers.get("Content-Length", "")
        if not laenge.isdigit() or not 0 < int(laenge) <= MAX_KOERPER:
            self.close_connection = True
            return self.fehler(413, "Die Dateien sind zu gross oder fehlen (höchstens 64 MB zusammen).")
        body = self.rfile.read(int(laenge))
        if self.path == "/api/druck3d/vorschau":
            return self.vorschau(body)
        if self.path == "/api/druck3d/senden":
            return self.senden(body)
        self.fehler(404, "Nicht gefunden.")

    def vorschau(self, body):
        kopf = b"Content-Type: " + self.headers.get("Content-Type", "").encode() + b"\r\nMIME-Version: 1.0\r\n\r\n"
        msg = BytesParser(policy=policy.default).parsebytes(kopf + body)
        teile = {}
        for t in msg.iter_parts() if msg.is_multipart() else []:
            name = t.get_param("name", header="content-disposition")
            if name and re.fullmatch(r"auftrag|datei\d{1,2}", name):
                teile[name] = t.get_payload(decode=True) or b""
        if "auftrag" not in teile:
            return self.fehler(400, "Der Auftrag ist unvollständig.")
        try:
            liste, aus_lager = filamente(drucker())
        except bambuddy.Fehler as e:
            return self.fehler(503, str(e))
        status, inhalt, _ = slicer_rufen("/v1/vorschau", [*teile.items(), ("filamente", json.dumps(liste).encode())])
        if status == 202:
            jid = json.loads(inhalt).get("id", "")
            if ID_RE.fullmatch(jid):
                speichern(jid, teile, liste, aus_lager)
        self.antwort(status, inhalt)

    def senden(self, body):
        if not BAMBUDDY:
            return self.fehler(503, "Bambuddy ist nicht eingerichtet.")
        try:
            jid = str(json.loads(body).get("id", ""))
        except (ValueError, AttributeError):
            jid = ""
        if not ID_RE.fullmatch(jid) or not ablage(jid).is_dir():
            return self.fehler(410, "Die Berechnung ist abgelaufen. Bitte berechne noch einmal.")
        if not senden_sperre.acquire(blocking=False):
            return self.fehler(429, "Es wird gerade schon gesendet.")
        try:
            self.antwort(200, {"nummern": senden(jid)})
        except bambuddy.Fehler as e:
            self.fehler(502, str(e))
        finally:
            senden_sperre.release()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    print("Druckwerkstatt läuft auf Port", port, flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
