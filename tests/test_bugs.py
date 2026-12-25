import json
import unittest

from bugs import measure


class Bugs(unittest.TestCase):
    def test_who_eats_what(self):
        self.assertEqual(measure.targets({"genus": "FRAXINUS", "species": "PENNSYLVANICA"}), (True, False, True))
        self.assertEqual(measure.targets({"genus": "FRAXINUS", "species": "MANDSHURICA"}), (False, False, True))
        self.assertEqual(measure.targets({"genus": "ULMUS", "species": "PUMILA"}), (False, False, True))
        self.assertEqual(measure.targets({"genus": "SORBUS"}), (False, False, True))
        self.assertEqual(measure.targets({"genus": "PICEA"}), (False, False, False))

    def test_variety(self):
        self.assertAlmostEqual(measure.variety({"a": 5, "b": 5, "c": 5}), 3)
        self.assertAlmostEqual(measure.variety({"a": 100}), 1)

    def test_counts_match_the_city_list(self):
        trees, names = measure.load()
        kept = json.loads((measure.HERE / "data.json").read_text())
        self.assertEqual(kept["trees"], len(trees))
        for i in range(3):
            self.assertEqual(kept["hits"][i], sum(measure.targets(t)[i] for t in trees))
        place = next(p for p in kept["places"] if p[0] == "Highwood")
        code = next(c for c, n in names.items() if n == "HIGHWOOD")
        self.assertEqual(place[1], sum(t.get("comm_code") == code for t in trees))


if __name__ == "__main__":
    unittest.main()
