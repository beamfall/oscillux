# SPDX-License-Identifier: AGPL-3.0-only
"""Tests for tools/release-assets.py: asset list, deterministic leg zips, SHA256SUMS and preflight errors."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock
import zipfile

spec = importlib.util.spec_from_file_location("release_assets", Path(__file__).with_name("release-assets.py"))
release_assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release_assets)


REV = "2602d6ed6754a8126997c811054ce3430dd811e3"


def _write_fake_dist(dist_dir, filenames, rev=REV, dirty=False):
    dist_dir.mkdir(parents=True, exist_ok=True)
    entries = []
    for name in sorted(filenames):
        data = f"fixture payload for {name}\n".encode()
        (dist_dir / name).write_bytes(data)
        entries.append({
            "file": name,
            "sha256": hashlib.sha256(data).hexdigest(),
            "sizeBytes": len(data),
        })
    manifest = {
        "schemaVersion": 1,
        "selectedTargets": ["apple", "android", "wasm"],
        "license": "AGPL-3.0-only",
        "details": {},
        "artifacts": entries,
        "build": {"sourceRevision": rev, "sourceDirty": dirty},
    }
    (dist_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    return manifest


class ReleaseAssetsTests(unittest.TestCase):
    def test_validate_tag_and_parse_selection(self):
        self.assertEqual(release_assets.validate_tag("v0.2.8"), "v0.2.8")
        self.assertEqual(release_assets.validate_tag("v0.2.26-rc.1"), "v0.2.26-rc.1")
        for bad in ("", "0.2.8", "v0.2", "latest"):
            with self.assertRaises(RuntimeError):
                release_assets.validate_tag(bad)
        self.assertEqual(release_assets.parse_selection("", release_assets.VALID_LEGS, "legs"), [])
        self.assertEqual(
            release_assets.parse_selection("glsl300,msl,android-gles", release_assets.VALID_LEGS, "legs"),
            ["glsl300", "msl", "android-gles"],
        )
        with self.assertRaises(RuntimeError):
            release_assets.parse_selection("msl,msl", release_assets.VALID_LEGS, "legs")
        with self.assertRaises(RuntimeError):
            release_assets.parse_selection("unknown", release_assets.VALID_LEGS, "legs")

    def test_v028_asset_list_and_sha256sums_format(self):
        """Assembly matches the v0.2.8 release asset list and writes exact sha256sum lines."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stage = root / "stage"
            outputs = root / "outputs"
            dist = root / "dist"
            final = root / "release"
            stage.mkdir()
            outputs.mkdir()
            # Pre-seed stale file in destination to confirm publish_staging_dir cleans it.
            final.mkdir()
            (final / "stale.zip").write_bytes(b"stale")

            def fake_run(cmd, cwd=None, env=None, check=False):
                script = Path(cmd[1]).name
                if script == "compile-check.mjs":
                    return mock.Mock(returncode=0)
                if script == "bundle-legs.mjs":
                    leg, leg_out = cmd[2], Path(cmd[4])
                    leg_out.mkdir(parents=True, exist_ok=True)
                    if leg == "android-gles":
                        (leg_out / "AndroidGlesShaders.kt").write_text("// contract\n")
                    else:
                        (leg_out / "catalog.json").write_text("{}\n")
                    (leg_out / "index.json").write_text(json.dumps({"leg": leg, "release": cmd[5], "rev": cmd[6]}) + "\n")
                    return mock.Mock(returncode=0)
                raise AssertionError(f"unexpected command: {cmd}")

            with mock.patch.object(release_assets.subprocess, "run", side_effect=fake_run):
                release_assets.build_shader_legs(
                    ["glsl300", "msl", "android-gles"], "v0.2.8", REV, stage, outputs, root=root
                )
            _write_fake_dist(dist, ["oscillux-wasm.tgz", "oscillux-xcframework.zip", "oscillux.aar"])
            release_assets.collect_binary_artifacts(dist, outputs, "v0.2.8", REV)
            rows = release_assets.write_sha256sums(outputs)
            release_assets.publish_staging_dir(outputs, final)

            expected_assets = [
                "oscillux-android-gles.zip",
                "oscillux-glsl300.zip",
                "oscillux-msl.zip",
                "oscillux-v0.2.8.manifest.json",
                "oscillux-wasm.tgz",
                "oscillux-xcframework.zip",
                "oscillux.aar",
            ]
            actual_files = sorted(p.name for p in final.iterdir())
            self.assertEqual(actual_files, sorted(expected_assets + ["SHA256SUMS"]))
            self.assertEqual([name for _, name in rows], expected_assets)

            sums_lines = (final / "SHA256SUMS").read_text().splitlines()
            self.assertEqual(len(sums_lines), len(expected_assets))
            for line, expected_name in zip(sums_lines, expected_assets):
                digest, name = line.split("  ")
                self.assertEqual(name, expected_name)
                self.assertEqual(digest, hashlib.sha256((final / name).read_bytes()).hexdigest())

            # Shader leg zips have deterministic root-relative entries and normalized metadata.
            with zipfile.ZipFile(final / "oscillux-android-gles.zip") as zf:
                self.assertEqual(zf.namelist(), ["AndroidGlesShaders.kt", "index.json"])
                for info in zf.infolist():
                    self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))
                    self.assertEqual(info.external_attr, 0o100644 << 16)

    def test_collect_binary_artifacts_fails_on_revision_or_digest_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            dist = root / "dist"
            outputs = root / "outputs"
            outputs.mkdir()
            _write_fake_dist(dist, ["oscillux.aar"], rev=REV)
            with self.assertRaisesRegex(RuntimeError, "does not match HEAD"):
                release_assets.collect_binary_artifacts(dist, outputs, "v0.2.8", "0" * 40)
            (dist / "oscillux.aar").write_bytes(b"corrupted")
            with self.assertRaisesRegex(RuntimeError, "sha256/size"):
                release_assets.collect_binary_artifacts(dist, outputs, "v0.2.8", REV)

    def test_preflight_fails_naming_missing_ndk_or_jdk_before_building(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "release"
            out.mkdir()
            stale_sums = out / "SHA256SUMS"
            stale_sums.write_text("old\n")
            with mock.patch.object(release_assets, "git_clean_rev", return_value=REV), \
                 mock.patch.object(release_assets.artifacts, "resolve_ndk",
                                   side_effect=RuntimeError("Android NDK not found; set ANDROID_NDK_HOME")), \
                 mock.patch.object(release_assets.subprocess, "run") as mock_run:
                with self.assertRaisesRegex(RuntimeError, "ANDROID_NDK_HOME"):
                    release_assets.main(["--out", str(out), "--tag", "v0.2.8"])
                mock_run.assert_not_called()
                self.assertFalse(stale_sums.exists())

            with mock.patch.object(release_assets, "git_clean_rev", return_value=REV), \
                 mock.patch.object(release_assets.artifacts, "resolve_ndk", return_value=Path("/ndk")), \
                 mock.patch.object(release_assets.artifacts, "resolve_javac",
                                   side_effect=RuntimeError("JDK 9+ javac not found; set JAVA_HOME")), \
                 mock.patch.object(release_assets.subprocess, "run") as mock_run:
                with self.assertRaisesRegex(RuntimeError, "JAVA_HOME"):
                    release_assets.main(["--out", str(out), "--tag", "v0.2.8"])
                mock_run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
