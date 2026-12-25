"""Recompute the water main results from the two CSV files, without the JavaScript that made them."""

import csv
import json
import math
import shutil
import subprocess
import unittest
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "mains"
SAVED = json.loads((HERE / "results.json").read_text(encoding="utf-8"))


def load():
    with (HERE / "pipes.csv").open(encoding="utf-8", newline="") as f:
        pipes = {int(r["pipe"]): (r["material"], int(r["installed"]), float(r["length_m"]) / 1000) for r in csv.DictReader(f)}
    broke, earlier = defaultdict(list), 0
    with (HERE / "breaks.csv").open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            pipe, year = int(r["pipe"]), int(r["date"][:4])
            if year < pipes[pipe][1]:
                earlier += 1
            else:
                broke[pipe].append(year)
    return pipes, broke, earlier


PIPES, BROKE, EARLIER = load()


def count(pipe, start, end):
    return sum(start <= y <= end for y in BROKE.get(pipe, ()))


def blended(ids, year, lean):
    tally = defaultdict(lambda: [0.5, 5.0])
    for i in ids:
        material, installed, km = PIPES[i]
        tally[material, installed // 10][0] += count(i, 1997, year)
        tally[material, installed // 10][1] += km
    out = {}
    for i in ids:
        material, installed, km = PIPES[i]
        breaks, length = tally[material, installed // 10]
        out[i] = (count(i, 1997, year) + lean * breaks / length) / (km + lean)
    return out


class Mains(unittest.TestCase):
    def test_records(self):
        self.assertEqual(len(PIPES), SAVED["pipes"])
        self.assertEqual(EARLIER, SAVED["earlier"])
        self.assertEqual(sum(map(len, BROKE.values())), SAVED["breaks"])
        self.assertAlmostEqual(sum(p[2] for p in PIPES.values()), SAVED["km"], delta=0.5)

    def test_every_rule_at_every_budget(self):
        for test in SAVED["tests"]:
            year = test["year"]
            ids = [i for i, p in PIPES.items() if p[1] <= year]
            budget = sum(PIPES[i][2] for i in ids) * test["share"]
            blend = blended(ids, year, SAVED["lean"])
            rules = {
                "oldest": lambda i: PIPES[i][1],
                "breaks": lambda i: -count(i, 1997, year),
                "blend": lambda i: -blend[i],
                "best": lambda i: -count(i, year + 1, 2025) / (PIPES[i][2] + 0.001),
            }
            self.assertEqual(test["all"], sum(count(i, year + 1, 2025) for i in ids))
            for name, key in rules.items():
                spent = stopped = 0
                for i in sorted(ids, key=lambda i: (key(i), i)):
                    if spent + PIPES[i][2] > budget:
                        break
                    spent += PIPES[i][2]
                    stopped += count(i, year + 1, 2025)
                self.assertEqual(stopped, test[name], (year, test["share"], name))

    def test_blend_was_settled_before_the_test_years(self):
        ids = [i for i, p in PIPES.items() if p[1] <= 2001]

        def surprise(lean):
            rate, total = blended(ids, 2001, lean), 0
            for i in ids:
                want = rate[i] / 5 * 4 * PIPES[i][2]
                total += want - count(i, 2002, 2005) * math.log(want + 1e-12)
            return total

        self.assertEqual(min((0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5), key=surprise), SAVED["lean"])

    def test_break_rates(self):
        for kind in SAVED["kinds"]:
            ids = [i for i, p in PIPES.items() if p[0] == kind["material"] and p[1] // 10 * 10 == kind["decade"]]
            years = sum(PIPES[i][2] * sum(y >= PIPES[i][1] for y in range(2006, 2026)) for i in ids)
            self.assertAlmostEqual(kind["rate"], 100 * sum(count(i, 2006, 2025) for i in ids) / years, delta=0.051)

    def test_the_claims_in_the_readme(self):
        t = next(t for t in SAVED["tests"] if (t["year"], t["share"]) == (2010, 0.05))
        self.assertEqual([round(100 * t[k] / t["all"]) for k in ("oldest", "breaks", "blend", "best")], [9, 25, 27, 65])
        self.assertTrue(all(t["blend"] > 1.7 * t["oldest"] for t in SAVED["tests"]))

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_page_is_current(self):
        script = """
          import { readFileSync } from "node:fs";
          import { measure, page } from "./build.mjs";
          const r = measure(), read = (f) => readFileSync(f, "utf8");
          console.log(JSON.stringify([JSON.stringify(r) + "\\n" === read("results.json"), page(r) === read("index.html")]));
        """
        out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=HERE, capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(out), [True, True], "run node mains/build.mjs")


if __name__ == "__main__":
    unittest.main()
