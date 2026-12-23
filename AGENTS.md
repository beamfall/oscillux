# Oscillux contributor and agent guide

Oscillux is a portable, audio-reactive visual core: audio analysis, flash limiting, uniform
packing, transitions and governor math behind a C interface.

## Invariants

1. Host-agnostic. No entitlements or UI policy in this repository. Hosts pass policy in as data.
   Descriptive visual metadata is allowed: each visual's name, blurb, tier, input, overlay and calm
   flags, parameter labels and the default `catalogOrder` live in `shaders/manifest.json` and ship
   as the legs' `catalog.json`. Hosts own selection, gating and defaults on top of it. The
   `android-gles` leg keeps its consumer package `com.beamfall.kit.visuals` as a contract name.
   (Owner decision 2026-11-16, CORE-2208, when beamfall-visual-shaders was retired.)
2. Conformance vectors under `conformance/` are the specification. Outputs match them within the
   stated tolerance on every supported target, including wasm32.
3. Deterministic numerics. No platform-specific floating-point paths that change results across
   targets.
4. Real-time safe on the per-frame path: no allocation, locking or I/O.
5. Oscillux is licensed under the GNU AGPL v3 only. Every source file carries
   `SPDX-License-Identifier: AGPL-3.0-only` (`LICENSING.md`).
6. Outside contributions need the contributor agreement before merge
   (`CONTRIBUTING.md`).

## Documentation

Keep docs in `README.md`, `CONTRIBUTING.md`, `LICENSING.md`, `docs/`, `openspec/` and this file.
When this repository is checked out inside the Beamfall multi-repo workspace, also follow that
workspace's `DOCUMENTATION-GOVERNANCE.md` before adding, moving or archiving a doc.

## Preview first

For routine edits, implement the request, run the smallest useful check and put the result
on an isolated preview or test device. Give the owner the link or build and a short test
step immediately. Iterate there. Fix small in-scope bugs directly without a separate ticket,
review, PR, preflight or full gate per edit. Track unresolved work in the existing queue.
Use fresh or isolated data and read-only source media. Check security, authentication,
destructive operations, migrations and contracts before exercising them.
Batch accepted changes for integration. Use scoped checks where permitted and reserve
required full gates for the combined head, high-risk changes and releases. A preview
never supplies a merge receipt. Existing spec, signing and release rules still apply.

## Corvint context

Before editing, read `corvint context --path <path>` or `corvint impact <path>...`; before choosing tests,
run `corvint affected --base <origin/main sha>`. **Integration verification:** `make gate`.

## Gate

`make gate` is the merge gate. Run it on the exact head before merging. While iterating, run the
focused target instead (`make fmt clippy test`, `make spdx`, `make shader-test`, one
`cargo test --test <name>`).

**`make gate` takes the machine gate slot** (CORE-1587, CORE-1470): it runs the fast deterministic
checks (`spdx`, `licenses`, `fmt`, `gate-slot-test`) first and stops at the first red, then runs
`gate-body` under core's machine-wide slot (`$(CORE_REPO)/script/gate-slot.py`, resolved via
`CORE_REPO`, `BEAMFALL_SERVER_REPO`, or the sibling `beamfall` checkout).

Before starting a full gate, get the commit with `git rev-parse HEAD`. Check the PR
description and comments (`gh pr view <number> --json body,comments` or the GitHub page) for
a landing owner or a recorded local gate result. Coordinate with that owner if a run
is underway. Reuse a result only when it confirms a successful full `make gate` on
this exact commit with unchanged inputs. Without that evidence, run the gate.

With a Core checkout, `python3 <core>/script/gate-slot.py --status` shows the current
holder and queue, not past results. Set `BEAMFALL_GATE_SLOT_NOWAIT=1` to refuse with
`GATE_SLOT_BUSY` (exit 69) instead of waiting. When a wrapper with a timeout runs the
gate (e.g. landings), wrap it as `python3 <core>/script/gate-slot.py -- corvint-tasks gate run ...`
so the wait happens before the timeout starts; the inner `make gate` re-enters without queueing
again. Without a core checkout (standalone clone, CI), `make gate` prints that it runs without the
machine gate slot and runs. Narrow targets do not queue.

## Spec-driven changes (OpenSpec)

New or changed behaviour needs an OpenSpec change in `openspec/changes/<id>/` committed before the
code: `proposal.md` (naming its tracking issue when there is one), the spec delta and `tasks.md`.
A fix that restores an existing requirement cites it instead. `tasks.md` is a checklist. Existing
`docs/` stay canonical; do not backfill specs. Run `openspec validate --all --strict` before review
and `openspec archive <id>` after landing. Agent commands are generated per checkout with
`openspec update`.
