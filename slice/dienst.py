import json
import os
import re
import threading
import time
import traceback
import urllib.parse
import uuid
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from queue import Empty, Full, Queue

import numpy as np

import bauen
import einstellungen
import pruefen
import schild
from slicer import Slicer

MAX_KOERPER = 64 * 1024 * 1024
MAX_WARTEND = int(os.environ.get("MAX_WARTEND", "4"))
LEBENSDAUER = int(os.environ.get("LEBENSDAUER", "1800"))
MAX_AUFTRAG_SEKUNDEN = int(os.environ.get("MAX_AUFTRAG_SEKUNDEN", "900"))
MAX_DATEIEN = 20
ID_RE = re.compile(r"^[0-9a-f]{32}$")

jobs, sperre = {}, threading.Lock()
warteschlange = Queue(maxsize=MAX_WARTEND)
slicer = Slicer(os.environ.get("SLICER_URL", "http://slicer:3000"))
filamente = einstellungen.lade_filamente()


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def multipart(koerper, content_type):
    msg = BytesParser(policy=policy.default).parsebytes(b"Content-Type: " + content_type.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n" + koerper)
    if not msg.is_multipart():
        raise pruefen.Abgelehnt("Ungültige Anfrage")
    teile = {}
    for t in msg.iter_parts():
        name = t.get_param("name", header="content-disposition")
        if name:
            teile[name] = t.get_payload(decode=True) or b""
    return teile


def filamente_lesen(teile):
    if "filamente" not in teile:
        return filamente
    try:
        return einstellungen.filamente_pruefen(json.loads(teile["filamente"].decode("utf-8")))
    except (ValueError, UnicodeDecodeError):
        raise pruefen.Abgelehnt("Ungültige Filamentliste")


def anfrage_lesen(teile):
    try:
        auftrag = json.loads(teile.get("auftrag", b"").decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise pruefen.Abgelehnt("Ungültiger Auftrag")
    if not isinstance(auftrag, dict) or not isinstance(auftrag.get("dateien"), list) or not 1 <= len(auftrag["dateien"]) <= MAX_DATEIEN:
        raise pruefen.Abgelehnt("Ungültiger Auftrag")
    dateien = {}
    for i, d in enumerate(auftrag["dateien"]):
        n = d.get("name") if isinstance(d, dict) else None
        if not isinstance(n, str) or f"datei{i}" not in teile:
            raise pruefen.Abgelehnt("Eine Datei fehlt")
        dateien[n] = teile[f"datei{i}"]
    platte = 1
    if "platte" in teile:
        try:
            platte = int(teile["platte"].decode("ascii"))
        except (ValueError, UnicodeDecodeError):
            raise pruefen.Abgelehnt("Ungültige Platte")
    return auftrag, dateien, filamente_lesen(teile), platte


def bearbeiten(job, auftrag, dateien, liste):
    if schild.ist_schild(auftrag):
        t0 = time.time()
        gcodes, ergebnis = schild.rechnen(job, auftrag, dateien, liste, slicer)
        ergebnis["rechenzeit_s"] = round(time.time() - t0, 1)
        return gcodes, ergebnis
    t0 = time.time()
    prozess, _, ueber, menge = einstellungen.uebersetzen(auftrag.get("einstellungen"), liste)
    standard = auftrag["einstellungen"]["filament"]
    f = liste[standard]
    platten = platten_pruefen(auftrag, dateien, liste, standard)
    job["platten"] = len(platten)
    gcodes, je, gramm = [], [], {}
    for k, platte in enumerate(platten, 1):
        job["platte"] = k
        if time.time() - t0 > MAX_AUFTRAG_SEKUNDEN:
            raise pruefen.Abgelehnt("Die Berechnung dauert zu lange. Bitte versuche es mit weniger oder kleineren Teilen.")
        gcode, kenn = platte_slicen(platte, k, liste, prozess, ueber)
        for fid, g in kenn.pop("gramm").items():
            gramm[fid] = gramm.get(fid, 0) + g
        kenn["teile"] = platte["teile"]
        kenn["farben"] = [liste[x]["name"] for x in platte["slots"]]
        gcodes.append(gcode)
        je.append(kenn)
    ergebnis = {
        "druckzeit_s": sum(k["druckzeit_s"] for k in je), "filament_g": round(sum(k["filament_g"] for k in je), 2),
        "filament_mm": round(sum(k.get("filament_mm", 0) for k in je), 1),
        "schichten": sum(k["schichten"] or 0 for k in je) if all(k["schichten"] is not None for k in je) else None,
        "teile": sum(p["teile"] for p in platten), "menge": menge, "platten": je,
        "rechenzeit_s": round(time.time() - t0, 1), "vorbereitung": einstellungen.vorbereitung(f),
    }
    if list(gramm) != [standard]:
        ergebnis["farben"] = [{"filament": x, "name": liste[x]["name"], "farbe": liste[x]["farbe"], "material": liste[x]["material"],
                               "preset": liste[x]["preset"], "g": round(g, 2)} for x, g in gramm.items()]
        ergebnis["vorbereitung"]["filament"] = ", ".join(liste[x]["name"] for x in gramm)[:100]
    return gcodes, ergebnis


def platten_pruefen(auftrag, dateien, liste, standard):
    platten = bauen.platten_bauen(auftrag, dateien, pruefen.lade_koerper, standard)
    for platte in platten:
        for x in platte["slots"]:
            if x not in liste:
                raise pruefen.Abgelehnt("Eine Farbe ist nicht mehr verfügbar")
            if liste[x]["material"] != liste[standard]["material"]:
                raise pruefen.Abgelehnt("Alle Farben eines Auftrags müssen aus demselben Material sein")
    return platten


def druckdaten(platte, nr, liste, ueber):
    objekte, slots = platte["objekte"], platte["slots"]
    if len(slots) == 1:
        return bauen.baue_3mf([np.concatenate([d for d, _ in o]) for o in objekte]), ueber
    turm = bauen.turm_platz(objekte)
    if turm is None:
        raise pruefen.Abgelehnt(f"Platte {nr}: Neben den Teilen fehlt der Platz für den Spülturm (60 × 40 mm), den mehrere Farben brauchen. "
                                "Schiebe die Teile zusammen oder verteile sie auf mehrere Platten.")
    return bauen.baue_3mf_farben(objekte, slots, platte["malung"]), {**ueber, "wipe_tower_x": [str(turm[0])], "wipe_tower_y": [str(turm[1])]}


def platte_slicen(platte, nr, liste, prozess, ueber):
    slots = platte["slots"]
    dreimf, ueber = druckdaten(platte, nr, liste, ueber)
    bett = einstellungen.platte_fuer(liste[slots[0]]["material"])
    if len(slots) == 1:
        gcode, kenn = slicer.slicen(dreimf, prozess, liste[slots[0]]["preset"], ueber, bett)
        kenn["gramm"] = {slots[0]: kenn["filament_g"]}
        return gcode, kenn
    gcode, kenn = slicer.slicen(dreimf, prozess, None, ueber, bett, farben=[(liste[x]["preset"], liste[x]["farbe"]) for x in slots])
    je = kenn.pop("je_filament_g")
    if len(je) != len(slots):
        raise pruefen.Abgelehnt("Der Slicer hat nicht jede Farbe berechnet. Bitte versuche andere Farben oder eine andere Anordnung.")
    kenn["filament_g"] = round(sum(je), 2)
    kenn["gramm"] = dict(zip(slots, je))
    return gcode, kenn


def druckauftrag(auftrag, dateien, liste, platte=1):
    if schild.ist_schild(auftrag):
        return schild.druckauftrag(auftrag, dateien, liste, slicer)
    prozess, _, ueber, menge = einstellungen.uebersetzen(auftrag.get("einstellungen"), liste)
    standard = auftrag["einstellungen"]["filament"]
    platten = platten_pruefen(auftrag, dateien, liste, standard)
    if isinstance(platte, bool) or not isinstance(platte, int) or not 1 <= platte <= len(platten):
        raise pruefen.Abgelehnt("Diese Platte gibt es nicht")
    p = platten[platte - 1]
    slots = p["slots"]
    f = liste[slots[0]]
    dreimf, ueber = druckdaten(p, platte, liste, ueber)
    bett = einstellungen.platte_fuer(f["material"])
    if len(slots) == 1:
        datei = slicer.slicen(dreimf, prozess, f["preset"], ueber, bett, als_3mf=True)
    else:
        datei = slicer.slicen(dreimf, prozess, None, ueber, bett, farben=[(liste[x]["preset"], liste[x]["farbe"]) for x in slots], als_3mf=True)
    return datei, {"menge": menge, "farben": [liste[x]["farbe"] for x in slots], "material": f["material"],
                   "platte": platte, "platten": len(platten)}


bau_sperre = threading.Lock()


def arbeiter():
    while True:
        try:
            jid, auftrag, dateien, liste = warteschlange.get(timeout=5)
        except Empty:
            aufraeumen()
            continue
        job = jobs.get(jid)
        if job is None:
            continue
        job["status"] = "laeuft"
        try:
            job["gcode"], job["ergebnis"] = bearbeiten(job, auftrag, dateien, liste)
            job["status"] = "fertig"
            log(jid[:8], "fertig", job["ergebnis"])
        except pruefen.Abgelehnt as e:
            job["status"], job["fehler"] = "fehler", str(e)
            log(jid[:8], "abgelehnt", e)
        except Exception:
            job["status"], job["fehler"] = "fehler", "Interner Fehler bei der Berechnung. Bitte versuche es später noch einmal."
            log(jid[:8], "FEHLER", traceback.format_exc())
        job["fertig_um"] = time.time()


MAX_WARTEND_BYTES = 120 * 1024 * 1024


def wartende_bytes():
    return sum(j.get("bytes", 0) for j in jobs.values() if not j.get("fertig_um"))


MAX_ERGEBNISSE = 200
MAX_ERGEBNIS_BYTES = 256 * 1024 * 1024


def gcode_bytes(job):
    return sum(len(g) for g in job.get("gcode", []))


def platz_schaffen():
    fertig = sorted((k for k, j in jobs.items() if j.get("fertig_um")), key=lambda k: jobs[k]["fertig_um"])
    gross = sum(gcode_bytes(jobs[k]) for k in fertig)
    while fertig and (len(jobs) >= MAX_ERGEBNISSE or gross > MAX_ERGEBNIS_BYTES):
        gross -= gcode_bytes(jobs[fertig[0]])
        del jobs[fertig.pop(0)]
    return len(jobs) < MAX_ERGEBNISSE


def aufraeumen():
    jetzt = time.time()
    with sperre:
        for jid in [k for k, j in jobs.items() if j.get("fertig_um") and jetzt - j["fertig_um"] > LEBENSDAUER]:
            del jobs[jid]


upload_platz = threading.BoundedSemaphore(3)


class Handler(BaseHTTPRequestHandler):
    server_version = "druck3d"
    protocol_version = "HTTP/1.1"
    timeout = 60

    def log_message(self, *a):
        pass

    def antwort(self, code, daten=None, typ="application/json", kopf=None):
        body = json.dumps(daten, ensure_ascii=False).encode() if typ == "application/json" else daten
        self.send_response(code)
        self.send_header("Content-Type", typ + ("; charset=utf-8" if typ == "application/json" else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (kopf or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/v1/drucker":
            return self.antwort(200, {"name": einstellungen.NAME, "bauraum": einstellungen.BAURAUM,
                                      "profile": einstellungen.MODELL["profile"], "filamente": list(filamente.values())})
        if self.path == "/gesund":
            return self.antwort(200, {"ok": True, "wartend": warteschlange.qsize()})
        url = urllib.parse.urlsplit(self.path)
        m = re.fullmatch(r"/v1/vorschau/([0-9a-f]{32})(/gcode)?", url.path)
        job = jobs.get(m.group(1)) if m else None
        if not job:
            return self.antwort(404, {"fehler": "unbekannt"})
        if m.group(2):
            if job["status"] != "fertig":
                return self.antwort(409, {"fehler": "noch nicht fertig"})
            wahl = urllib.parse.parse_qs(url.query, keep_blank_values=True).get("platte", ["1"])[0]
            if not wahl.isascii() or not wahl.isdigit() or not 1 <= int(wahl) <= len(job["gcode"]):
                return self.antwort(404, {"fehler": "Diese Platte gibt es nicht"})
            return self.antwort(200, job["gcode"][int(wahl) - 1], "text/plain", {"Content-Encoding": "gzip"})
        d = {"status": job["status"]}
        if job["status"] == "wartend":
            d["wartend"] = warteschlange.qsize()
        if job["status"] == "laeuft" and job.get("platten"):
            d["platte"], d["platten"] = job.get("platte", 1), job["platten"]
        if job.get("ergebnis"):
            d["ergebnis"] = job["ergebnis"]
        if job.get("fehler"):
            d["fehler"] = job["fehler"]
        self.antwort(200, d)

    def do_POST(self):
        if self.path not in ("/v1/vorschau", "/v1/druckauftrag"):
            return self.antwort(404, {"fehler": "unbekannt"})
        try:
            laenge = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self.antwort(411, {"fehler": "Länge fehlt"})
        if laenge <= 0 or laenge > MAX_KOERPER:
            self.close_connection = True
            return self.antwort(413, {"fehler": "Anfrage zu gross (höchstens 64 MB)"})
        if not upload_platz.acquire(blocking=False):
            self.close_connection = True
            return self.antwort(503, {"fehler": "ausgelastet"})
        try:
            try:
                koerper = self.rfile.read(laenge)
            except OSError:
                self.close_connection = True
                return
            try:
                auftrag, dateien, liste, platte = anfrage_lesen(multipart(koerper, self.headers.get("Content-Type", "")))
            except pruefen.Abgelehnt as e:
                return self.antwort(400, {"fehler": str(e)})
            finally:
                del koerper
        finally:
            upload_platz.release()
        if self.path == "/v1/druckauftrag":
            with bau_sperre:
                try:
                    dreimf, profil = druckauftrag(auftrag, dateien, liste, platte)
                except pruefen.Abgelehnt as e:
                    return self.antwort(422, {"fehler": str(e)})
                except Exception:
                    log("druckauftrag FEHLER", traceback.format_exc())
                    return self.antwort(500, {"fehler": "Interner Fehler"})
            return self.antwort(200, dreimf, "application/octet-stream", {"X-Profil": json.dumps(profil)})
        jid = uuid.uuid4().hex
        job = {"status": "wartend", "erstellt": time.time(), "bytes": sum(len(b) for b in dateien.values()) if isinstance(dateien, dict) else 0}
        with sperre:
            if not platz_schaffen() or wartende_bytes() + job["bytes"] > MAX_WARTEND_BYTES:
                return self.antwort(503, {"fehler": "Gerade sind viele Berechnungen offen. Bitte versuche es in einer Minute noch einmal."})
            jobs[jid] = job
        try:
            warteschlange.put_nowait((jid, auftrag, dateien, liste))
        except Full:
            with sperre:
                jobs.pop(jid, None)
            return self.antwort(503, {"fehler": "Gerade sind viele Berechnungen offen. Bitte versuche es in einer Minute noch einmal."})
        self.antwort(202, {"id": jid})


def main():
    threading.Thread(target=arbeiter, daemon=True).start()
    port = int(os.environ.get("PORT", "8780"))
    log("druck3d-slice läuft auf Port", port)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
