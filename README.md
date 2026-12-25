# Spatial Ledger

A city owns half a million trees and a lot of old pipe. This project works out what could go wrong with them, and what to fix first.

<p align="center"><img src="bugs/film.webp" alt="A monster movie poster. A green beetle is picked, then a map of half a million trees lights up as it spreads" width="100%"></p>

**Download the repo and open [`bugs/index.html`](bugs/index.html) in a browser.** Nothing to install.

| Try this | What it does |
| --- | --- |
| **Let one loose** | Pick a real pest and see how many of 498,959 real public trees it could attack. The ash borer could get 15% of them. The Asian longhorned beetle could go after 52%. |
| **They all grew a favourite** | Foresters worry when one kind of tree is more than a fifth of a place. In 207 of 216 neighbourhoods, one is. |
| **The sequel looks better** | The oldest trees are mostly poplar and elm. The newest ones are nearly three times as varied. |
| **Plant something else** | Pick a neighbourhood and a number of trees, and download a planting list that evens things out. |

There’s more in here: [which water main breaks next](#which-pipe-breaks-next) and [which tree records look wrong](#tree-records).

<details>
<summary>How it works, and its limits</summary>

- [`bugs/measure.py`](bugs/measure.py) goes through the city’s list and counts the trees each pest is known to attack, by place, neighbourhood and trunk size. Manchurian ash and Siberian elm are left out for the ash borer and elm disease, because they mostly survive them.
- [`bugs/bugs.js`](bugs/bugs.js) makes the planting list. It adds one tree at a time, always whatever’s rarest there, from kinds with at least 250 grown trees in the city.
- `python -m bugs.measure` counts it all again and `node bugs/build.mjs` packs the page. `node --test bugs/*.test.mjs` runs the tests.
- The way it spreads across the map is just for show. The longhorned beetle can attack all the kinds counted but likes maple best, so many of those trees would be at risk and not doomed.
- Only public trees are listed. The planting list knows nothing about soil, wires or shade, so show it to someone who does.
</details>

## Which pipe breaks next?

<p align="center"><img src="docs/screenshots/water-mains.webp" alt="A map of Kitchener’s water mains. Pipes chosen for replacement turn white, then fifteen years of breaks appear, and choosing by break history prevents far more than choosing the oldest pipes" width="100%"></p>

Kitchener, Ontario has 938 km of water main and can only dig up a little at a time. **Download the repo and open [`mains/index.html`](mains/index.html) in a browser.** Nothing to install. Go back to 2010, choose which pipes to replace, then fast-forward and see what bursts.

- **Oldest first is a poor plan.** Replacing the oldest 5% of pipe in 2010 would have prevented **9%** of the breaks up to 2025. Choosing by past breaks and the kind of pipe prevents **27%**.
- **Older isn’t worse.** Cast iron from the 1960s breaks about three times as often as cast iron from the 1920s.
- **Saved repairs rarely pay for a new pipe.** Even the worst 5% breaks about once every two years per kilometre, so replacement usually needs another reason, like flooding or a road that’s being rebuilt anyway.

<details>
<summary>How it works, and its limits</summary>

- [`mains/renew.js`](mains/renew.js) ranks pipes using only what was known at the time. A short pipe with one break is judged mostly by its kind, and a long pipe with many breaks mostly by itself. How far to lean was settled on 2002 to 2005, before any of the years used for scoring.
- Most of the gain comes from simply counting past breaks (25%). Adding the kind of pipe helps a little at larger budgets, and counting alone does slightly better at the smallest ones.
- With perfect hindsight, the same length of pipe would have prevented 65%.
- `tests/test_mains.py` repeats every rule at every budget in Python, separately from the JavaScript behind the page. Rebuild with `node mains/build.mjs`.
- The city’s list holds only pipes in the ground today. Another 508 breaks belong to pipes that are gone, and 311 happened before the current pipe was laid, so neither group is counted. That hides some of the worst old pipe. “Prevented” assumes the new pipe holds.
- Data: water mains and water main breaks. Contains information licensed under the [Open Government Licence – The Corporation of the City of Kitchener](https://www.kitchener.ca/en/council-and-city-administration/open-data-licence.aspx). The September 2026 copy came through [js3lliott/water-main-break-prediction-KW](https://github.com/js3lliott/water-main-break-prediction-KW), which studies the same network in more depth and also found that age is the wrong way to rank it. Pipe shapes are simplified for drawing. Font: Gabarito, SIL Open Font License.

</details>

## Tree records

<p align="center"><img src="docs/screenshots/trees.webp" alt="A map with one elm picked out. The list says it is in Hidden Valley and the map says Panorama Hills" width="100%"></p>

The same list has 580,938 trees, stumps and shrubs in it, and **92,037 of the records have something odd about them**. For 7,567, the list says one neighbourhood and the map says another. This tool finds them, shows each one on a map, and lets you write down what you found.

- Filter by neighbourhood or by what’s wrong, and see what else is within 50 to 250 metres.
- Suggest a better spot for a tree. The city’s own location is always kept.
- If two people save notes on the same tree, the second one is told and nothing is lost.
- Download any list as a map file that opens in QGIS.

It uses **PostGIS**, a **Go** server and **MapLibre**. You’ll need Docker, Python 3.13, Go 1.27 and Node.js 24.

```sh
python -m pip install -r requirements-gis.txt
docker compose up -d --wait
python scripts/load.py
npm --prefix web ci && npm --prefix web run build
go run ./cmd/atlas --port 8900
```

Then open http://127.0.0.1:8900. Loading takes a minute or two.

<details>
<summary>How it is checked, and its limits</summary>

- `python scripts/verify_reference.py` works out every flag for all 580,938 records again in Python and compares them with the database.
- `go test ./...` covers saving, clashes, edges and the map tiles, using a real database.
- Something odd isn’t always a mistake. The city updates its tree list and its neighbourhood map on different days, and new trees often haven’t been measured.
- Distances are good to about 4 metres. The exact rules are in [RULES.md](internal/atlas/RULES.md).
</details>

## Where the data comes from

Trees, neighbourhoods, roads and rivers: Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/u45n-7awa/), copied November 29, 2026. What the pests attack: [USDA on the longhorned beetle](https://www.aphis.usda.gov/publications/plant_health/bro-alb-an-invasive-tree-pest.508.pdf) and [Arboriculture & Urban Forestry on ash](https://auf.isa-arbor.com/content/isa/44/3/154.full.pdf).

Code is MIT. [Fonts and MapLibre](licenses) keep their own licences.
