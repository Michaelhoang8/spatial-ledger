"""Counts which of the city's trees each pest could attack, by place, by neighbourhood and by size.

python -m bugs.measure
"""

import collections
import gzip
import json
import math
from pathlib import Path

HERE = Path(__file__).parent
CELL = 170  # metres
# The 12 kinds the USDA lists for the Asian longhorned beetle, as far as they grow here.
LONGHORN = {"ACER", "AESCULUS", "BETULA", "FRAXINUS", "POPULUS", "SALIX", "SORBUS", "ULMUS"}
SIZES = [(1, 8), (8, 15), (15, 25), (25, 40), (40, 60), (60, 1000)]


def load():
    folder = next(HERE.parent.glob("sources/*/trees"))
    trees = []
    for part in sorted(folder.glob("0*.json.gz")):
        trees += [t for t in json.loads(gzip.open(part).read()) if t["asset_type"] == "TREE"]
    names = {}
    for part in sorted(folder.parent.glob("communities/0*.json.gz")):
        names.update({c["comm_code"]: c["name"] for c in json.loads(gzip.open(part).read())})
    return trees, names


def targets(tree):
    """Which of the three could attack this tree: ash borer, elm disease, longhorned beetle."""
    genus, species = tree.get("genus"), tree.get("species")
    return (
        genus == "FRAXINUS" and species != "MANDSHURICA",  # Manchurian ash grew up with the borer and mostly shrugs it off.
        genus == "ULMUS" and species != "PUMILA",  # Siberian elm resists Dutch elm disease.
        genus in LONGHORN,
    )


def across(tree):
    try:
        return float(tree.get("dbh_cm") or 0)
    except ValueError:
        return 0.0


def variety(counts):
    """How many kinds there would be if they were all equally common (the inverse Simpson index)."""
    total = sum(counts.values())
    return 1 / sum((n / total) ** 2 for n in counts.values())


def main():
    trees, names = load()
    kinds = [k for k, _ in collections.Counter(t["genus"] for t in trees if t.get("genus")).most_common(20)]
    index = {k: i for i, k in enumerate(kinds)}
    points = [(t["point"]["coordinates"], t) for t in trees if t.get("point")]
    west, south = min(p[0][0] for p in points), min(p[0][1] for p in points)
    kx = 111320 * math.cos(math.radians(51.03))
    cells, places = {}, {}
    for (lon, lat), tree in points:
        cell = cells.setdefault((int((lon - west) * kx / CELL), int((lat - south) * 111195 / CELL)), [0, 0, 0, 0])
        cell[0] += 1
        for i, hit in enumerate(targets(tree)):
            cell[i + 1] += hit
    total, hits = len(trees), [0, 0, 0]
    for tree in trees:
        attacked = targets(tree)
        hits = [a + b for a, b in zip(hits, attacked)]
        if tree.get("comm_code") in names:
            place = places.setdefault(tree["comm_code"], {"all": 0, "hit": [0, 0, 0], "kinds": [0] * (len(kinds) + 1)})
            place["all"] += 1
            place["hit"] = [a + b for a, b in zip(place["hit"], attacked)]
            if tree.get("genus"):
                place["kinds"][index.get(tree["genus"], len(kinds))] += 1
    sizes = []
    for low, high in SIZES:
        counts = collections.Counter(t["genus"] for t in trees if t.get("genus") and low <= across(t) < high)
        sizes.append({"from": low, "to": high, "trees": sum(counts.values()), "variety": round(variety(counts), 1), "top": [[k, round(n / sum(counts.values()), 3)] for k, n in counts.most_common(5)]})
    # Kinds with plenty of grown trees here. Russian olive is left off because it spreads where it isn’t wanted.
    big = collections.Counter(t["genus"] for t in trees if t.get("genus") and across(t) >= 20)
    kept = sorted(
        ([names[code].title() if len(code) == 3 and not code[0].isdigit() else names[code], p["all"], *p["hit"], p["kinds"]] for code, p in places.items() if sum(p["kinds"]) >= 300),
        key=lambda p: p[0],
    )
    data = {
        "trees": total, "hits": hits, "kinds": kinds, "proven": [k for k in kinds if big[k] >= 250 and k != "ELAEAGNUS"], "sizes": sizes, "places": kept,
        "crowded": sum(max(p[5]) / sum(p[5]) > 0.2 for p in kept), "cell": CELL, "cells": [[x, y, *n] for (x, y), n in sorted(cells.items())],
    }
    (HERE / "data.json").write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    print(total, hits, len(kept), data["crowded"], len(cells), data["proven"], [(s["from"], s["variety"]) for s in sizes])


if __name__ == "__main__":
    main()
