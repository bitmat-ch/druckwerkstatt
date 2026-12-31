import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.thingiverse.com"
BILD_HOSTS = ("cdn.thingiverse.com", "resize.thingiverse.com")
DATEI_HOST = "cdn.thingiverse.com"
MAX_DATEI = 50 * 1024 * 1024
_cache, _sperre = {}, threading.Lock()


class Fehler(Exception):
    def __init__(self, status, text):
        super().__init__(text)
        self.status = status


class _OhneUmleitung(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


def _holen(url, token=None, grenze=4 * 1024 * 1024):
    teile = urllib.parse.urlsplit(url)
    if teile.scheme != "https" or teile.netloc not in ("api.thingiverse.com", DATEI_HOST):
        raise Fehler(502, "Unerwartete Adresse von Thingiverse.")
    kopf = {"User-Agent": "Druckwerkstatt/1.0", "Accept": "application/json, */*"}
    if token:
        kopf["Authorization"] = "Bearer " + token
    try:
        with urllib.request.build_opener(_OhneUmleitung).open(urllib.request.Request(url, headers=kopf), timeout=60) as a:
            inhalt = a.read(grenze + 1)
            if len(inhalt) > grenze:
                raise Fehler(413, "Die Datei ist grösser als 50 MB.")
            return a.status, inhalt, ""
    except urllib.error.HTTPError as e:
        return e.code, b"", e.headers.get("Location", "")
    except (urllib.error.URLError, OSError):
        raise Fehler(502, "Thingiverse antwortet im Moment nicht.") from None


def _json(token, pfad, query=None, dauer=900):
    url = API + pfad + ("?" + urllib.parse.urlencode(query) if query else "")
    with _sperre:
        treffer = _cache.get(url)
        if treffer and treffer[0] > time.time():
            return treffer[1]
    status, inhalt, _ = _holen(url, token)
    if status == 404:
        raise Fehler(404, "Dieses Modell gibt es nicht (mehr).")
    if status == 401:
        raise Fehler(502, "Thingiverse lehnt das App-Token ab.")
    if status != 200:
        raise Fehler(502, f"Thingiverse meldet HTTP {status}.")
    daten = json.loads(inhalt)
    with _sperre:
        if len(_cache) > 500:
            _cache.clear()
        _cache[url] = (time.time() + dauer, daten)
    return daten


def _kurz(text, n):
    text = " ".join(re.sub(r"<[^>]*>", "", str(text or "")).split())
    return text if len(text) <= n else text[:n - 1] + "…"


def _bild(u):
    if not isinstance(u, str) or len(u) > 600:
        return None
    t = urllib.parse.urlsplit(u)
    return u if t.scheme == "https" and t.netloc in BILD_HOSTS else None


def liste(token, art, q, seite):
    seite = max(1, min(40, seite))
    q = _kurz(q, 100)
    query = {"per_page": 24, "page": seite}
    if art == "suche" and q:
        daten = _json(token, "/search/" + urllib.parse.quote(q, safe=""), {**query, "type": "things"})
    elif art in ("popular", "newest", "featured"):
        daten = _json(token, "/" + art, query)
    else:
        raise Fehler(400, "Unbekannte Liste.")
    roh = daten.get("hits") if isinstance(daten, dict) else daten
    karten = []
    for t in roh or []:
        if not isinstance(t, dict) or not isinstance(t.get("id"), int) or t.get("is_nsfw") or t.get("is_private") or t.get("is_banned"):
            continue
        karten.append({"id": t["id"], "name": _kurz(t.get("name"), 120), "bild": _bild(t.get("preview_image")) or _bild(t.get("thumbnail")),
                       "urheber": _kurz((t.get("creator") or {}).get("name"), 60), "bearbeitung": None})
    return {"karten": karten, "gesamt": daten.get("total") if isinstance(daten, dict) else None, "seite": seite, "mehr": len(roh or []) >= 24}


def modell(token, nummer):
    t = _json(token, f"/things/{nummer}", dauer=1800)
    if t.get("is_private") or t.get("is_banned") or not t.get("is_published"):
        raise Fehler(404, "Dieses Modell ist nicht öffentlich.")
    dateien = []
    for d in _json(token, f"/things/{nummer}/files", dauer=1800):
        if not isinstance(d, dict) or not isinstance(d.get("id"), int):
            continue
        name, groesse = _kurz(d.get("name"), 150), int(d.get("size") or 0)
        druckbar = name.lower().endswith((".stl", ".3mf"))
        dateien.append({"id": d["id"], "name": name, "groesse": groesse, "ok": druckbar and 0 < groesse <= MAX_DATEI,
                        "hinweis": "Kein STL oder 3MF" if not druckbar else ("Grösser als 50 MB" if groesse > MAX_DATEI else "")})
    urheber = t.get("creator") or {}
    profil = urheber.get("public_url")
    return {"id": nummer, "name": _kurz(t.get("name"), 160), "urheber": _kurz(urheber.get("name"), 60),
            "urheber_url": profil if isinstance(profil, str) and profil.startswith("https://www.thingiverse.com/") else None,
            "url": f"https://www.thingiverse.com/thing:{nummer}", "lizenz": _kurz(t.get("license"), 100),
            "erlaubt": not t.get("is_nsfw"), "grund": "Für Erwachsene gekennzeichnet." if t.get("is_nsfw") else "",
            "bild": _bild((t.get("default_image") or {}).get("url")) or _bild(t.get("thumbnail")),
            "beschreibung": _kurz(t.get("description"), 700), "dateien": dateien}


def datei(token, nummer, datei_id):
    m = modell(token, nummer)
    if not m["erlaubt"]:
        raise Fehler(403, m["grund"])
    if not any(d["id"] == datei_id and d["ok"] for d in m["dateien"]):
        raise Fehler(404, "Diese Datei gehört nicht zum Modell oder ist kein druckbares STL/3MF.")
    status, inhalt, ziel = _holen(f"{API}/files/{datei_id}/download", token, MAX_DATEI)
    if status in (301, 302, 303, 307, 308) and ziel:
        status, inhalt, _ = _holen(ziel, None, MAX_DATEI)
    if status != 200 or not inhalt:
        raise Fehler(502, "Die Datei konnte nicht geladen werden.")
    return inhalt
