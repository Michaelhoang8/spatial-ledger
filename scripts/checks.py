"""Retain executed validation logs and hashes of the source they exercised."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--go", default=shutil.which("go"))
    parser.add_argument("--full-reference", action="store_true")
    args = parser.parse_args()
    if not args.go:
        raise SystemExit("Go 1.27.4 must be on PATH or supplied with --go")
    if not os.environ.get("SPATIAL_TEST_DSN"):
        raise SystemExit("SPATIAL_TEST_DSN required: no skipped integration proof")
    out = ROOT / "docs/validation"
    out.mkdir(parents=True, exist_ok=True)
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    files = [
        p
        for directory in [
            "cmd",
            "internal",
            "scripts",
            "sql",
            "web/src",
            "web/scripts",
            "tests",
        ]
        for p in (ROOT / directory).rglob("*")
        if p.is_file() and p.suffix in [".go", ".py", ".sql", ".ts", ".css", ".mjs"]
    ]
    files += [
        ROOT / name
        for name in [
            "go.mod",
            "go.sum",
            "requirements-gis.txt",
            "compose.yml",
            "web/package.json",
            "web/package-lock.json",
            "web/index.html",
            "web/tsconfig.json",
            ".github/workflows/test.yml",
            "spatial.py",
            "run.py",
            "app.js",
            "style.css",
            "index.html",
        ]
    ]
    before = {p.relative_to(ROOT).as_posix(): digest(p) for p in sorted(set(files))}
    commands = [
        ("go-tests", [args.go, "test", "-count=1", "-v", "./..."]),
        (
            "python-tests",
            [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
        ),
        ("frontend-build", [npm, "--prefix", "web", "run", "build"]),
        ("legacy-syntax", [npm, "run", "check"]),
    ]
    if args.full_reference:
        commands.append(
            ("spatial-reference", [sys.executable, "scripts/verify_reference.py"])
        )
    results = []
    for name, command in commands:
        completed = subprocess.run(command, cwd=ROOT, capture_output=True, timeout=600)
        log = (completed.stdout + completed.stderr).replace(b"\r\n", b"\n")
        (out / f"{name}.log").write_bytes(log)
        results.append(
            {
                "name": name,
                "command": command,
                "exit_code": completed.returncode,
                "log": f"docs/validation/{name}.log",
                "sha256": hashlib.sha256(log).hexdigest(),
            }
        )
        print(f"{name}: {completed.returncode}", flush=True)
        if completed.returncode:
            break
    after = {p.relative_to(ROOT).as_posix(): digest(p) for p in sorted(set(files))}
    passed = (
        len(results) == len(commands)
        and all(r["exit_code"] == 0 for r in results)
        and before == after
    )
    report = {
        "passed": passed,
        "executed_utc": datetime.now(timezone.utc).isoformat(),
        "source_hash_policy": "UTF-8 source bytes with CRLF normalized to LF; binary evidence uses exact bytes.",
        "source_sha256": after,
        "source_unchanged_during_checks": before == after,
        "commands": results,
    }
    (out / "checks.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    if not passed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
