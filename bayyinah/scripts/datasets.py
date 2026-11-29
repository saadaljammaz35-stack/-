#!/usr/bin/env python3
"""Fetch bounded, licence-checked evaluation data for the BAYYINAH Research Lab.

Only files listed in the registry below are downloaded, into var/datasets/
(git-ignored, never redistributed). Every source declares its licence and
access terms; sources whose terms are not explicit require --accept-terms.

    python scripts/datasets.py list
    python scripts/datasets.py fetch --source brspeech-df
    python scripts/datasets.py fetch --source ara-df-2026 --accept-terms ara-df-2026
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "var" / "datasets"
HF = "https://huggingface.co/datasets"

REGISTRY: dict[str, dict] = {
    "ara-df-2026": {
        "title": "ArA-DF-2026 Arabic speech deepfake detection dataset",
        "repo": "ArabicSpeech/ArA-DF-2026",
        "revision": "2b1f042dc166b1d372841cb0d7110661ea5b2a93",
        "license": "other (no explicit terms published in the dataset card)",
        "terms_note": (
            "Released publicly by the ArabicSpeech organisation for the ArA-DF 2026 shared task. The card does not "
            "state redistribution or commercial terms, so BAYYINAH uses it ONLY for local, non-commercial research "
            "evaluation, never redistributes audio, and must confirm terms with the owners before any other use."
        ),
        "requires_acceptance": True,
        "files": [
            "metadata/train.parquet",
            "metadata/dev.parquet",
            "metadata_labeled/track-1_development_test.parquet",
            "metadata_labeled/track-2_development_test.parquet",
            "data/train/train-000000.tar",
            "data/dev/dev-000000.tar",
            "data/track-1_development_test/track-1_development_test-000000.tar",
            "data/track-2_development_test/track-2_development_test-000000.tar",
        ],
    },
    "brspeech-df": {
        "title": "BRSpeech-DF Brazilian Portuguese speech deepfake dataset (out-of-domain test)",
        "repo": "AKCIT-Deepfake/BRSpeech-DF",
        "revision": "06fba12f6d9e6ffc169f0d6f1dc3a3b1cd12022b",
        "license": "cc-by-4.0",
        "terms_note": "CC BY 4.0 - attribution required. Used as an out-of-language generalisation test.",
        "requires_acceptance": False,
        "files": ["data/test-00001-of-00007.parquet"],
    },
    "deepguard-faceswap": {
        "title": "DeepGuard paired face-swap image dataset (InsightFace inswapper_128)",
        "repo": "Sowaiba01/Deepfake",
        "revision": "d8b189507fc026b3e0c794a06c318cb13d0c8743",
        "license": "mit (dataset card); underlying face images may carry their own licences",
        "terms_note": "Used for local evaluation of face-manipulation detection only; images are never redistributed.",
        "requires_acceptance": False,
        "files": "sample|fake/fake_{i:05d}.jpg,real/real_{i:05d}.jpg|0|60",
    },
}


def _get(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        print(f"  present {dest.relative_to(DATA)}")
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    t0 = time.time()
    req = urllib.request.Request(url, headers={"User-Agent": "bayyinah-research-lab/1.0"})  # noqa: S310 - fixed https host
    with urllib.request.urlopen(req, timeout=120) as r, tmp.open("wb") as out:  # noqa: S310 - fixed https host
        while chunk := r.read(4 * 1024 * 1024):
            out.write(chunk)
    tmp.replace(dest)
    print(f"  fetched {dest.relative_to(DATA)} ({dest.stat().st_size / 1e6:.1f} MB, {time.time() - t0:.0f}s)")


def _expand(files: list[str] | str) -> list[str]:
    if isinstance(files, list):
        return files
    # "sample|<pattern1>,<pattern2>|<start>|<stop>"  ('|' because patterns contain ':' format specs)
    _, pats, start, stop = files.split("|")
    out = []
    for i in range(int(start), int(stop)):
        for p in pats.split(","):
            out.append(p.format(i=i))
    return out


def cmd_list(_: argparse.Namespace) -> int:
    for key, src in REGISTRY.items():
        print(f"{key:20s} {src['license']}\n    {src['title']}\n    {src['terms_note']}\n")
    return 0


def cmd_fetch(args: argparse.Namespace) -> int:
    src = REGISTRY[args.source]
    if src["requires_acceptance"] and args.source not in (args.accept_terms or []):
        print(f"{args.source}: {src['terms_note']}\nRe-run with --accept-terms {args.source} to proceed.")
        return 2
    base = DATA / args.source
    files = _expand(src["files"])
    for f in files:
        _get(f"{HF}/{src['repo']}/resolve/{src['revision']}/{f}", base / f)
    manifest = {
        "source": args.source,
        "repo": src["repo"],
        "revision": src["revision"],
        "license": src["license"],
        "terms_note": src["terms_note"],
        "files": {f: hashlib.sha256((base / f).read_bytes()).hexdigest() if (base / f).stat().st_size < 50_000_000 else
                  "large-file-not-hashed" for f in files},  # fmt: skip
        "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (base / "FETCH_MANIFEST.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list").set_defaults(fn=cmd_list)
    f = sub.add_parser("fetch")
    f.add_argument("--source", required=True, choices=sorted(REGISTRY))
    f.add_argument("--accept-terms", action="append")
    f.set_defaults(fn=cmd_fetch)
    a = p.parse_args()
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
