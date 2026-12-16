<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Publish the HLSL source leg

The release workflow SHALL include the generated HLSL SM 5.0 source archive and the
Windows binary archive in the checksummed bundle. A failed shader build or missing
Windows target SHALL block publication.

#### Scenario: Release dry run

- **WHEN** the release workflow assembles its dry-run artifacts
- **THEN** SHA256SUMS covers oscillux-hlsl.zip and oscillux-windows.zip with both MSVC targets

#### Scenario: Invalid shader leg

- **WHEN** the HLSL generator or compiler fails
- **THEN** the release workflow fails before publishing the archive
