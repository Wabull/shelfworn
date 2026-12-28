"""Materialize only the locked build tools from a local npm cache, inside .work."""
from pathlib import Path
import argparse
import base64
import hashlib
import io
import json
import os
import shutil
import tarfile

project = Path(__file__).resolve().parents[1]
archive = project / "orca-source"
work = project / ".work"
original = work / "orca"
lock = json.loads((archive / "package-lock.json").read_text(encoding="utf-8"))["packages"]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cache", type=Path, default=os.environ.get("SHELFWORN_NPM_CACHE") or
                    Path(os.environ["LOCALAPPDATA"]) / "npm-cache" / "_cacache")
args = parser.parse_args()


def stage(name):
    locked = lock["node_modules/" + name]
    algorithm, digest = locked["integrity"].split("-", 1)
    assert algorithm == "sha512"
    fingerprint = base64.b64decode(digest).hex()
    cached = args.cache / "content-v2" / algorithm / fingerprint[:2] / fingerprint[2:4] / fingerprint[4:]
    raw = cached.read_bytes()
    if hashlib.sha512(raw).hexdigest() != fingerprint:
        raise ValueError(f"Cached {name} fails its lockfile integrity check")
    target = original / "node_modules" / name
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as entries:
        for entry in entries:
            parts = Path(entry.name).parts
            if parts[0] != "package" or ".." in parts or (not entry.isfile() and not entry.isdir()):
                raise ValueError(f"Unexpected entry in {name}")
            if entry.isdir():
                continue
            dest = target.joinpath(*parts[1:])
            if not dest.resolve().is_relative_to(target.resolve()):
                raise ValueError(f"Out-of-package entry in {name}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(entries.extractfile(entry).read())
    print(f"{name} {locked['version']} (cache integrity verified)")


shutil.copytree(archive, original, dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("node_modules", "__pycache__"))
for dependency_file in ("images.mjs", "programs.mjs"):
    shutil.copyfile(project / "src" / "compat" / dependency_file, original / "server" / dependency_file)
for dependency in ["three", "esbuild", "@esbuild/win32-x64"]:
    stage(dependency)
