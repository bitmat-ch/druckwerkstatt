import glob
import json
import os
import re
import sys

base = sys.argv[1]


def load(kind):
    found = {}
    for path in glob.glob(os.path.join(base, kind, "**", "*.json"), recursive=True):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and "name" in data:
            found[data["name"]] = data
    return found


machines, processes, filaments = load("machine"), load("process"), load("filament")


def get(table, name, key):
    while name in table:
        if key in table[name]:
            return table[name][key]
        name = table[name].get("inherits")
    return None


def usable(table, name, machine):
    return table[name].get("instantiation") == "true" and machine in (get(table, name, "compatible_printers") or [])


out = {}
for machine in sorted(machines):
    m = re.fullmatch(r"Bambu Lab (.+) 0\.4 nozzle", machine)
    if not m:
        continue
    area = [tuple(float(v) for v in p.split("x")) for p in get(machines, machine, "printable_area")]
    quality = {}
    for key, height, word in (("entwurf", "0.20mm", "Standard"), ("standard", "0.16mm", "Standard"), ("fein", "0.12mm", "High Quality")):
        hits = [n for n in processes if n.startswith(height) and usable(processes, n, machine)]
        hits.sort(key=lambda n: (word not in n, "Standard" not in n, "Optimal" not in n, len(n), n))
        quality[key] = hits[0]
    allowed = sorted(n for n in filaments if usable(filaments, n, machine))
    default = {}
    for material, names in {"PLA": ["Bambu PLA Matte", "Bambu PLA Basic", "Generic PLA"],
                            "PETG": ["Bambu PETG HF", "Bambu PETG Basic", "Generic PETG"],
                            "ABS": ["Bambu ABS", "Generic ABS"], "ASA": ["Bambu ASA", "Generic ASA"]}.items():
        for wanted in names:
            hits = sorted((n for n in allowed if n == wanted or n.startswith(wanted + " @")), key=len)
            if hits:
                default[material] = hits[0]
                break
    out[m[1]] = {"maschine": machine,
                 "bauraum": [max(p[0] for p in area), max(p[1] for p in area), float(get(machines, machine, "printable_height"))],
                 "mehrduesig": len(get(machines, machine, "nozzle_diameter")) > 1,
                 "prozess": quality, "filament": default, "profile": allowed}
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
