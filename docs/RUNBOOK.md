# Runbook

Requires Docker with Compose, Python 3.13, Go 1.27.4 and Node.js 24. The project uses a distinct `spatial-ledger` Compose project, loopback database port 5437 and HTTP port 8900. It does not require cloud services or API keys.

```sh
python -m venv .runtime/venv
# Windows:
.runtime/venv/Scripts/python.exe -m pip install -r requirements-gis.txt
# Linux/macOS: use .runtime/venv/bin/python in subsequent commands.
docker compose up -d --wait
.runtime/venv/Scripts/python.exe scripts/load.py
npm --prefix web ci
npm --prefix web run build
go run ./cmd/atlas --port 8900
```

Open `http://127.0.0.1:8900`. The frozen source is already included; `acquire.py` is not needed for a fresh checkout. Import computes the full source geometry/QA dataset and can take a minute. First-run Go/npm downloads are dependencies, not paid services. Port conflicts should be resolved explicitly by changing the Compose host port and `SPATIAL_DSN`; do not stop unrelated database containers.

The Compose password is a public local-demo credential, bound only to loopback. Set `SPATIAL_DSN` for a different PostgreSQL connection. Do not expose this application or database as a multi-user service without adding authentication/authorization and deployment hardening.

## Verification

In PowerShell:

```powershell
$env:SPATIAL_TEST_DSN = 'postgresql://ledger:local-ledger-only@127.0.0.1:5437/spatial_ledger'
go test -v ./...
.runtime/venv/Scripts/python.exe -m unittest discover -s tests -v
.runtime/venv/Scripts/python.exe scripts/verify_reference.py
npm --prefix web run build
npm run check
```

On a POSIX shell, `export SPATIAL_TEST_DSN='postgresql://ledger:local-ledger-only@127.0.0.1:5437/spatial_ledger'` and substitute the virtual environment's `bin/python`. Integration tests create uniquely named temporary schemas in this database, never edit the accepted source/review tables, and clean their own schemas afterward. Without `SPATIAL_TEST_DSN`, the integration cases are explicitly skipped; do not report skips as executed PostGIS tests.

The full reference check compares all source assets and flags, 142 independently sampled ray-parity memberships and 48 radius cases. It writes `docs/validation/spatial-reference.json`. The fixture tests exercise analytical boundaries, overlapping polygons, quarantine, invalid polygons, hash tampering, failed-refresh preservation, import rollback, exact replay and concurrent reviews.

## Recovery and shutdown

- A failed acquisition never changes an accepted snapshot pointer. Correct the source/network issue and retry.
- A failed import rolls back; the previous active snapshot remains available. Repeating an accepted manifest is a no-op.
- A stale review returns HTTP 409. Preserve the note, reload the selected record's history and reconcile it; never silently retry with a guessed version.
- A source refresh does not transfer reviews to a new source generation. Old reviews are preserved against their original source snapshot.
- Stop the Go process with Ctrl+C. `docker compose stop` stops this project's database while retaining its local volume. `docker compose down` removes this project's container/network and retains the named volume. Do not use `-v` unless deliberately discarding local reviews.

The original application remains available through `python run.py --port 8000`; see the [preserved original documentation](legacy/README.md). Its SQLite database is separate from the municipal PostGIS application.
