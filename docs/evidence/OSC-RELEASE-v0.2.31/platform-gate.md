<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Oscillux v0.2.31 platform qualification

`make platform-gate` passed on 2026-12-23 UTC at clean revision
`7c867f5a81cdbad4722e902e6e786fc5e9deb358`. The gate built the Apple, Android and
WebAssembly artifacts locally and checked their manifest and checksums. These results
cover that source revision, whose tree is identical to the released merge commit
`e1edbe062fdf954c49ae1663e0eb32a4cdb4b3ee`. The release workflow built the published archives separately.

| Target | Result |
|---|---|
| npm under Node.js | Conformance vectors and 117 documented bindings passed, including separate player and media module checks. |
| macOS arm64 | Native C harness passed. |
| iOS 27.2 and tvOS 27.2 arm64 simulators | C harness and 298 portable Rust tests passed on each. |
| Android 14 arm64 emulator | C harness, JNI adapter smoke test and 298 portable Rust tests passed. |
| iOS and tvOS device slices, Android armeabi-v7a | Linked only. The gate had no Apple devices and its Android emulator supports only arm64. |
| Windows x86_64 and arm64 | The optional Windows runtime checks were not run. |

The C harness verified ABI 1, bit-exact digests for eight DSP fixtures and 27 region flash cases.
The build used Rust 1.98.1, wasm-bindgen 0.2.130, Xcode 27.3, Android NDK 28.2.13676358 and JDK 17.

SHA-256 of the retained local platform gate log
`a8dd9aaa0f9b8cb010815fe1d1acf7050e82bb872928f27b95a9fbe9fb9dd7b7`.

## Gate log summary

```text
  PASS         dist (apple,android,wasm)          manifest and checksums (7c867f5a81cd)
  PASS         npm (wasm32)                       execute test-wasm-package.mjs (Node) (WASM adapter: 43 DSP frames through mapping and packing, 1122 click-train frames (19 beats near 119.8 BPM; reaction onset >= 0.810, 12 locked wraps, mean |offset| 3.70 ms) through the ext beat and levels, 36 packing checkpoints, 5 limiter and 7 timeline fixtures, 27 region flash cases (620 frames), 22 overlay packs and 671 overlay flash frames, 263 curve and 18 governor cases, a 39-beat grid, 469 CD+G oracle lines, 117 documented bindings passed)
  PASS         xcframework                        expected slices (ios-arm64/arm64, ios-arm64-simulator/arm64, macos-arm64/arm64, tvos-arm64/arm64, tvos-arm64-simulator/arm64)
  PASS         aar                                expected ABIs (arm64-v8a, armeabi-v7a)
  PASS         xcframework ios-arm64 arm64        link
  LINK ONLY    xcframework ios-arm64 arm64        execute (device slice; no device attached to the gate)
  PASS         xcframework ios-arm64-simulator arm64 link
  PASS         xcframework macos-arm64 arm64      link
  PASS         xcframework macos-arm64 arm64      execute (native) (conformance_smoke: abi 1, 8 DSP fixtures (bit-exact digests), 27 region flash cases: PASS)
  PASS         xcframework tvos-arm64 arm64       link
  LINK ONLY    xcframework tvos-arm64 arm64       execute (device slice; no device attached to the gate)
  PASS         xcframework tvos-arm64-simulator arm64 link
  PASS         xcframework ios simulator arm64    execute (iOS 27.2 iPhone-Duo) (conformance_smoke: abi 1, 8 DSP fixtures (bit-exact digests), 27 region flash cases: PASS)
  PASS         rust aarch64-apple-ios-sim         portable conformance suites (298 tests passed on iOS 27.2 iPhone-Duo)
  PASS         xcframework tvos simulator arm64   execute (tvOS 27.2 Apple-TV-4K-4th-generation-4K) (conformance_smoke: abi 1, 8 DSP fixtures (bit-exact digests), 27 region flash cases: PASS)
  PASS         rust aarch64-apple-tvos-sim        portable conformance suites (298 tests passed on tvOS 27.2 Apple-TV-4K-4th-generation-4K)
  PASS         aar arm64-v8a                      link
  PASS         aar armeabi-v7a                    link
  PASS         aar arm64-v8a                      execute C harness (conformance_smoke: abi 1, 8 DSP fixtures (bit-exact digests), 27 region flash cases: PASS on Android 14 aosp_atd emulator)
  LINK ONLY    aar armeabi-v7a                    execute (Android 14 aosp_atd emulator ABIs are arm64-v8a)
  PASS         aar arm64-v8a                      execute AdapterSmoke (classes.jar + JNI) (JNI adapter DSP pinned sine fixture (behaviour versions 1 and 2), float64 PCM, pushExt descriptors, beat and levels (a 120 BPM click train) through the reaction sampler, Mapper.processExt and the relative level source, DSP-mapping-packing pipeline, curve, governor, transition scheduler, the offline beat grid (a 120 BPM click train), limiter clamp, 27 region flash cases, 469 CD+G oracle lines, overlay packing, reduced motion and the analyzer overlay and invalid buffers passed)
  PASS         rust aarch64-linux-android         portable conformance suites (298 tests passed on Android 14 aosp_atd emulator)
  NOT EXECUTED windows x86_64-pc-windows-msvc     link and execute (pass --windows-host HOST)
  NOT EXECUTED windows aarch64-pc-windows-msvc    link and execute (pass --windows-host HOST)
platform gate: PASS
```
