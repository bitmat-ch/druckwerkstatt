# Druckwerkstatt

Im Browser ein Modell laden oder selbst gestalten, slicen und als Druckauftrag an [Bambuddy](https://github.com/maziggy/bambuddy) senden. Für Bambu-Lab-Drucker mit 0,4-mm-Düse.

> **Der Versand an Bambuddy ist ungeprüft.** Er wurde nur gegen einen Nachbau der Schnittstelle getestet, noch nie gegen ein echtes Bambuddy.

- STL und 3MF hochladen, anordnen, skalieren, bemalen, bis zu 6 Platten
- Thingiverse durchsuchen und Modelle direkt laden
- Schriftzüge, Schilder, Modelle aus Bildern und ein einfaches CAD (Beta)
- Slicen mit Bambu Studio, Vorschau Schicht für Schicht
- An die Bambuddy-Warteschlange senden (Start von Hand) oder die Druckdatei herunterladen

```mermaid
flowchart LR
  B[Browser] --> W[web]
  W --> D[dienst: prüfen und 3MF bauen]
  D --> S[slicer: Bambu Studio]
  W --> BB[(Bambuddy)]
  W --> T[Thingiverse]
```

## Nur im Heimnetz betreiben

**Es gibt keine Anmeldung.** Wer die Seite erreicht, kann slicen und Aufträge in deine Warteschlange legen. Stelle sie nicht ins Internet.

## Start

Du brauchst Docker auf einem x86-64-Rechner (das Slicer-Image gibt es nur dafür).

```bash
cp .env.example .env
```

In `.env` mindestens `DRUCKER` setzen, dann:

```bash
docker compose up -d --build
```

Danach läuft die Seite auf `http://<rechner>:8088`.

## Einstellungen (`.env`)

| Variable | Bedeutung |
|---|---|
| `DRUCKER` | `A1`, `A1 mini`, `A2L`, `P1P`, `P1S`, `P2S`, `X1`, `X1 Carbon`, `X1E`, `H2S`, `H2D`, `H2D Pro`, `H2C`, `H3C`, `X2D` |
| `BAMBUDDY_URL`, `BAMBUDDY_KEY` | Adresse und API-Schlüssel deines Bambuddy. Leer: nur Herunterladen |
| `BAMBUDDY_DRUCKER_ID` | Nummer des Druckers in Bambuddy |
| `THINGIVERSE_TOKEN` | Eigenes App-Token von [thingiverse.com/developers](https://www.thingiverse.com/developers). Leer: ohne Thingiverse |
| `DRUCKPLATTE` | Name der Platte, wie ihn Bambu Studio kennt |
| `DRUCKPLATTE_ANDERE` | Andere Platte für alles ausser PLA |

Der API-Schlüssel braucht in Bambuddy das Recht, die Bibliothek zu beschreiben, Aufträge einzureihen und das Spulenlager zu lesen.

**Filamente:** Die Farbauswahl kommt aus dem Spulenlager von Bambuddy. Dann verlangt jeder Auftrag genau diese Farben im AMS. Ist das Lager leer, gibt es eine feste Farbliste, und du ordnest das Filament in Bambuddy zu.

## Stand

- Geprüft: Slicen mit den Profilen von P2S und A1 mini, mehrfarbiges Schild, Herunterladen.
- **Ungeprüft:** der Versand an ein echtes Bambuddy (nur gegen einen Nachbau getestet).
- **Ungeprüft:** Thingiverse mit einem gültigen Token.
- Die übrigen Drucker sind ungetestet, besonders die mit zwei Düsen (H2D, H2D Pro, H2C, X2D).
- Bei P1- und X1-Druckern ist eine kleine Ecke vorne links gesperrt. Der Editor zeigt sie nicht an.
- Lies die Vorschau, bevor du einen Druck startest.

## Aktualisieren

`slice/drucker.json` stammt aus den Profilen des Slicer-Images. Nach einem Versionswechsel neu erzeugen: `python3 tools/drucker.py <Ordner profiles/BBL aus dem Image> > slice/drucker.json`.

## Lizenz

MIT für den eigenen Code. Mitgelieferte Bibliotheken und Schriften behalten ihre Lizenzen (`web/static/lib/`, `web/static/cad/lib/`): three.js, fflate, Clipper, opentype.js, replicad, Open CASCADE (LGPL 2.1), Schriften unter der OFL. Bambu Studio und Bambuddy werden nur als eigene Programme genutzt.
