#!/usr/bin/env python3
"""Download, verify and inspect BAYYINAH model weights.

Usage:
    python scripts/models.py list
    python scripts/models.py download [--model ID ...] [--all]
    python scripts/models.py verify   [--model ID ...]

Downloads use pinned upstream revisions (ai/models.yaml). Every weight file
with a published upstream SHA-256 is verified after download; a mismatch
deletes the file and fails loudly. Small config files without an upstream
checksum are hashed on first download and recorded in ai/models.lock.json so
later verifications detect changes.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inference"))

from bayyinah_inference.catalog import (  # noqa: E402
    LOCK_PATH,
    check_availability,
    load_catalog,
    models_dir,
    sha256_file,
)

HF_BASE = "https://huggingface.co"


def _download(url: str, dest: Path, expected_size: int | None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "bayyinah-model-fetcher/1.0"})  # noqa: S310 - fixed https host
    started = time.time()
    with urllib.request.urlopen(req, timeout=60) as resp, tmp.open("wb") as out:  # noqa: S310 - fixed https host
        done = 0
        while chunk := resp.read(1024 * 1024):
            out.write(chunk)
            done += len(chunk)
    if expected_size is not None and tmp.stat().st_size != expected_size:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"size mismatch for {dest.name}: got {done}, expected {expected_size}")
    tmp.replace(dest)
    print(f"    {dest.name}: {done / 1e6:.1f} MB in {time.time() - started:.1f}s")


def cmd_list(_: argparse.Namespace) -> int:
    for spec in load_catalog().values():
        rep = check_availability(spec)
        print(f"{spec.id:34s} {spec.kind:12s} {spec.license:18s} {rep.availability.value:12s} {rep.reason or ''}")
    return 0


def cmd_download(args: argparse.Namespace) -> int:
    catalog = load_catalog()
    targets = [s for s in catalog.values() if s.kind == "downloadable"]
    if args.model:
        targets = [catalog[m] for m in args.model]
    lock = json.loads(LOCK_PATH.read_text()) if LOCK_PATH.exists() else {}
    failed = 0
    for spec in targets:
        if spec.kind != "downloadable":
            print(f"skip {spec.id}: {spec.kind} model ({spec.unavailable_reason or 'no weights'})")
            continue
        print(f"==> {spec.id}  ({spec.repo}@{(spec.revision or '')[:12]}, license {spec.license})")
        entry = lock.setdefault(spec.id, {"repo": spec.repo, "revision": spec.revision, "files": {}})
        try:
            for f in spec.files:
                dest = spec.local_dir / f.name
                if dest.exists() and (f.size is None or dest.stat().st_size == f.size):
                    print(f"    {f.name}: present")
                else:
                    url = f"{HF_BASE}/{spec.repo}/resolve/{spec.revision}/{f.name}"
                    _download(url, dest, f.size)
                digest = sha256_file(dest)
                if f.sha256 and digest != f.sha256:
                    dest.unlink(missing_ok=True)
                    raise RuntimeError(f"checksum mismatch for {f.name} (expected {f.sha256}, got {digest})")
                recorded = (entry["files"].get(f.name) or {}).get("sha256")
                if recorded and recorded != digest and not f.sha256:
                    raise RuntimeError(f"{f.name} differs from the locked checksum {recorded}")
                entry["files"][f.name] = {"sha256": digest, "size": dest.stat().st_size, "verified_upstream": bool(f.sha256)}
        except Exception as exc:  # report and continue with other models
            failed += 1
            print(f"    FAILED: {exc}", file=sys.stderr)
    LOCK_PATH.write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"models dir: {models_dir()}")
    return 1 if failed else 0


def cmd_verify(args: argparse.Namespace) -> int:
    catalog = load_catalog()
    ids = args.model or [s.id for s in catalog.values()]
    bad = 0
    for mid in ids:
        rep = check_availability(catalog[mid], deep=True)
        ok = rep.availability.value == "available"
        bad += 0 if ok or catalog[mid].kind == "optional" else 1
        print(f"{'OK ' if ok else '-- '} {mid:34s} {rep.availability.value:12s} {rep.reason or ''}")
    return 1 if bad else 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list").set_defaults(fn=cmd_list)
    d = sub.add_parser("download")
    d.add_argument("--model", action="append")
    d.add_argument("--all", action="store_true")
    d.set_defaults(fn=cmd_download)
    v = sub.add_parser("verify")
    v.add_argument("--model", action="append")
    v.set_defaults(fn=cmd_verify)
    args = p.parse_args()
    return args.fn(args)


if __name__ == "__main__":
    raise SystemExit(main())
