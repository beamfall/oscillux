<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Package the existing HLSL leg

CORE-4635 verifies the Seismograph optimization across the generated shader legs for 0.2.28.
The release workflow omits the HLSL leg already supported by the generator. Include its
checked source archive in dry runs and published releases alongside the Windows binaries.
This change adds no new rendering policy or client dependency.
