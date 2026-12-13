#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Build every Oscillux release asset (binary artifacts, zipped shader legs, tagged manifest and
SHA256SUMS) into one directory from a clean checkout. Locates Android NDK and JDK automatically,
or fails naming ANDROID_NDK_HOME or JAVA_HOME. Nothing is tagged or published."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TARGETS = ("apple", "android", "wasm")
DEFAULT_LEGS = ("glsl300", "msl", "android-gles")
VALID_LEGS = ("glsl300", "msl", "android-gles", "hlsl")
TAG_RE = re.compile(r"^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")


def _load_artifacts():
    spec = importlib.util.spec_from_file_location("artifacts", Path(__file__).with_name("artifacts.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


artifacts = _load_artifacts()


def validate_tag(tag):
    if not TAG_RE.match(tag or ""):
        raise RuntimeError(f"release tag must match vX.Y.Z (got {tag!r})")
    return tag


def parse_selection(raw, valid, label):
    if not raw.strip():
        return []
    items = [item.strip() for item in raw.split(",")]
    if len(set(items)) != len(items) or any(item not in valid for item in items):
        raise RuntimeError(f"select unique comma-separated {label} from: {', '.join(valid)}")
    return items


def git_clean_rev(root=ROOT):
    dirty = subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=no"], cwd=root, text=True
    ).strip()
    if dirty:
        raise RuntimeError("commit source changes before building release assets")
    rev = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    if not re.fullmatch(r"[0-9a-f]{40}", rev):
        raise RuntimeError(f"unexpected git HEAD revision: {rev!r}")
    return rev


def build_shader_legs(legs, tag, rev, stage, outputs, root=ROOT, env=None):
    if not legs:
        return []
    if "glsl300" in legs or "android-gles" in legs:
        subprocess.run(["node", str(root / "tools/shader/compile-check.mjs")], cwd=root, env=env, check=True)
    zips = []
    for leg in legs:
        leg_dir = stage / "legs" / leg
        subprocess.run(
            ["node", str(root / "tools/shader/bundle-legs.mjs"), leg, str(root), str(leg_dir), tag, rev],
            cwd=root,
            env=env,
            check=True,
        )
        if not (leg_dir / "index.json").is_file():
            raise RuntimeError(f"shader leg {leg!r} did not write index.json")
        archive = outputs / f"oscillux-{leg}.zip"
        artifacts.zip_tree(leg_dir, archive)
        zips.append(archive)
    artifacts.check_host_paths(zips)
    return zips


def collect_binary_artifacts(dist_dir, outputs, tag, expected_rev):
    manifest_path = Path(dist_dir) / "manifest.json"
    if not manifest_path.is_file():
        raise RuntimeError(f"missing artifact manifest at {manifest_path}")
    manifest = json.loads(manifest_path.read_text())
    build = manifest.get("build", {})
    if build.get("sourceDirty"):
        raise RuntimeError("artifact manifest reports a dirty source tree")
    if build.get("sourceRevision") != expected_rev:
        raise RuntimeError(
            f"artifact manifest revision {build.get('sourceRevision')!r} does not match HEAD {expected_rev!r}"
        )
    copied = []
    for entry in manifest.get("artifacts", []):
        name = entry["file"]
        source = Path(dist_dir) / name
        if not source.is_file():
            raise RuntimeError(f"manifest lists missing artifact {name}")
        data = source.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != entry["sha256"] or len(data) != entry["sizeBytes"]:
            raise RuntimeError(f"artifact {name} does not match manifest sha256/size")
        dest = outputs / name
        dest.write_bytes(data)
        copied.append(dest)
    tagged_manifest = outputs / f"oscillux-{tag}.manifest.json"
    shutil.copyfile(manifest_path, tagged_manifest)
    copied.append(tagged_manifest)
    return copied


def write_sha256sums(directory):
    directory = Path(directory)
    names = sorted(p.name for p in directory.iterdir() if p.is_file() and p.name != "SHA256SUMS")
    if not names:
        raise RuntimeError("no release assets produced for SHA256SUMS")
    rows = []
    for name in names:
        digest = hashlib.sha256((directory / name).read_bytes()).hexdigest()
        rows.append((digest, name))
    (directory / "SHA256SUMS").write_text("".join(f"{digest}  {name}\n" for digest, name in rows))
    return rows


def publish_staging_dir(outputs, destination):
    destination = Path(destination)
    if destination.exists():
        shutil.rmtree(destination)
    destination.mkdir(parents=True, exist_ok=True)
    for item in sorted(Path(outputs).iterdir()):
        if item.is_file():
            shutil.copyfile(item, destination / item.name)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--targets", default=",".join(DEFAULT_TARGETS),
                        help="Comma-separated binary artifact targets (default: apple,android,wasm)")
    parser.add_argument("--legs", default=",".join(DEFAULT_LEGS),
                        help="Comma-separated shader legs (default: glsl300,msl,android-gles)")
    parser.add_argument("--tag", default=None,
                        help="Release tag vX.Y.Z (default: v<Cargo.toml workspace version>)")
    parser.add_argument("--out", default="dist/release",
                        help="Output directory for assembled release assets and SHA256SUMS")
    args = parser.parse_args(argv)

    tag = validate_tag(args.tag or ("v" + artifacts.crate_version()))
    targets = parse_selection(args.targets, artifacts.VALID_TARGETS, "targets")
    legs = parse_selection(args.legs, VALID_LEGS, "legs")
    if not targets and not legs:
        raise RuntimeError("select at least one binary target or shader leg")

    out = Path(args.out)
    if not out.is_absolute():
        out = ROOT / out
    # A failed run must not leave an older SHA256SUMS claiming success.
    if (out / "SHA256SUMS").exists():
        (out / "SHA256SUMS").unlink()

    rev = git_clean_rev(ROOT)
    env = dict(os.environ)

    # Preflight required SDKs and tools before slow builds so missing env vars fail immediately.
    if "android" in targets:
        ndk = artifacts.resolve_ndk(env)
        javac = artifacts.resolve_javac(env)
        env["ANDROID_NDK_HOME"] = str(ndk)
        print(f"release-assets: using Android NDK {ndk}", file=sys.stderr)
        print(f"release-assets: using javac {javac}", file=sys.stderr)
    if "wasm" in targets:
        artifacts.resolve_wasm_bindgen(env)
    if legs and not shutil.which("node", path=env.get("PATH", "")):
        raise RuntimeError("node not found on PATH; install Node.js to build shader legs")

    (ROOT / "target").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="release-assets-", dir=ROOT / "target") as tmp:
        stage = Path(tmp)
        outputs = stage / "out"
        outputs.mkdir()

        if legs:
            build_shader_legs(legs, tag, rev, stage, outputs, root=ROOT, env=env)
        if targets:
            subprocess.run(
                [sys.executable, str(ROOT / "tools/artifacts.py"), "--targets", ",".join(targets)],
                cwd=ROOT,
                env=env,
                check=True,
            )
            collect_binary_artifacts(ROOT / "dist", outputs, tag, rev)

        rows = write_sha256sums(outputs)
        publish_staging_dir(outputs, out)

    print(f"release-assets: wrote {len(rows)} assets + SHA256SUMS to {out}")
    print((out / "SHA256SUMS").read_text(), end="")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"release-assets: {error}", file=sys.stderr)
        sys.exit(1)
