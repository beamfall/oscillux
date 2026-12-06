<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: spatial-pattern photosensitivity auditing

## 1. Core Spatial-Pattern Auditor

- [x] 1.1 Create OpenSpec change `openspec/changes/spatial-pattern-audit/`
- [x] 1.2 Implement zero-import `tools/shader/limiter-pattern.mjs` (`PATTERN_DEFAULTS`, `analyzePatternFrame`, `createPatternAuditor`)

## 2. Conformance Vectors & Gate Wiring

- [x] 2.1 Add `conformance/limiter/pattern/vectors.json` and `README.md` covering all 11 scenarios
- [x] 2.2 Add `tools/shader/test-pattern.mjs` and wire it into `Makefile` `shader-test`

## 3. Red-Audit Integration & Docs

- [x] 3.1 Integrate `createPatternAuditor` and `--max-pattern-frames` (exit code 6) into `tools/shader/limiter-red-audit.mjs`
- [x] 3.2 Update `docs/shader-toolchain.md` (Commands & spatial pattern documentation)

## 4. Verification & Close

- [ ] 4.1 Run `node tools/shader/test-pattern.mjs`, `make shader-test` (Node suite), and SPDX check
- [ ] 4.2 Archive this change after CI & PR merge (`openspec archive spatial-pattern-audit`)
