<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Release manifests

Byte copies of each release's `oscillux-vX.Y.Z.manifest.json`, kept here so consumers can verify
a pin against the manifest at a known path: `OSC-RELEASE-vX.Y.Z/manifest.json`. Each manifest names
the release's source commit (`build.sourceRevision`) and the sha256 of every packaged artifact.

From v0.2.1 each release directory also holds `<leg>.index.json`, a byte copy of the `index.json`
inside each shader leg zip (`msl`, `glsl300`, `android-gles`). It names the release, the source
commit and the sha256 of every file in the leg, so a consumer can prove a vendored or generated
leg file against this repository's history without downloading the zip.

The [v0.2.31](OSC-RELEASE-v0.2.31/platform-gate.md),
[v0.2.29](OSC-RELEASE-v0.2.29/platform-gate.md) and
[v0.2.28](OSC-RELEASE-v0.2.28/platform-gate.md) platform gates record runtime coverage.
Their release directories also include the HLSL shader index, as does v0.2.30, which has no
platform gate record.

| Release | Licence | Source commit |
|---|---|---|
| v0.2.31 | AGPL-3.0-only | `e1edbe0` |
| v0.2.30 | AGPL-3.0-only | `86f773d` |
| v0.2.29 | AGPL-3.0-only | `81ae3e2` |
| v0.2.28 | AGPL-3.0-only | `6250a8b` |
| v0.2.26 | AGPL-3.0-only | `b99c254` |
| v0.2.25 | AGPL-3.0-only | `0bb559f` |
| v0.2.24 | AGPL-3.0-only | `00d18d6` |
| v0.2.23 | AGPL-3.0-only | `c4354a9` |
| v0.2.22 | AGPL-3.0-only | `4748057` |
| v0.2.21 | AGPL-3.0-only | `99aa4a7` |
| v0.2.20 | AGPL-3.0-only | `bb2f05c` |
| v0.2.19 | AGPL-3.0-only | `fc1d3be` |
| v0.2.18 | AGPL-3.0-only | `21e0cb1` |
| v0.2.17 | AGPL-3.0-only | `9a37d98` |
| v0.2.16 | AGPL-3.0-only | `46b9df6` |
| v0.2.15 | AGPL-3.0-only | `646b841` |
| v0.2.14 | AGPL-3.0-only | `b767af8` |
| v0.2.13 | AGPL-3.0-only | `9e3516c` |
| v0.2.12 | AGPL-3.0-only | `19421f5` |
| v0.2.11 | AGPL-3.0-only | `b6fcba3` |
| v0.2.10 | AGPL-3.0-only | `383abd2` |
| v0.2.9 | AGPL-3.0-only | `971d566` |
| v0.2.8 | AGPL-3.0-only | `2602d6e` |
| v0.2.7 | AGPL-3.0-only | `dfae7c1` |
| v0.2.6 | AGPL-3.0-only | `3f5f2c3` |
| v0.2.5 | AGPL-3.0-only | `59cd60a` |
| v0.2.4 | AGPL-3.0-only | `9446469` |
| v0.2.3 | AGPL-3.0-only | `d4de78d` |
| v0.2.2 | AGPL-3.0-only | `7682232` |
| v0.2.1 | AGPL-3.0-only | `6f21c91` |
| v0.2.0 | AGPL-3.0-only | `ea319a1`, this repository's first public commit |
| v0.1.1 | PolyForm-Noncommercial-1.0.0 | `a38042f`, pre-public history (not in this repository) |
| v0.1.0 | PolyForm-Noncommercial-1.0.0 | `d4a4f72`, pre-public history (not in this repository) |

The v0.1.x manifests stay until no known consumer pins those releases.
