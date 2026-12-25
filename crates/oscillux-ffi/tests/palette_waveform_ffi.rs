// SPDX-License-Identifier: AGPL-3.0-only
//! C boundary tests for album-art palette extraction and audio waveform envelopes: null/invalid
//! refusals, exact core parity, streaming bit-identity, and allocation-free execution paths.

use oscillux::palette_extract::*;
use oscillux::waveform::*;
use oscillux::{OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::{null, null_mut};

struct Allocator;
thread_local! {
    static ARMED: Cell<bool> = const { Cell::new(false) };
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
}
fn count() {
    if ARMED.with(Cell::get) {
        ALLOCS.with(|n| n.set(n.get() + 1));
    }
}
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count();
        System.alloc(layout)
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        count();
        System.alloc_zeroed(layout)
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        count();
        System.realloc(ptr, layout, new_size)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
}
#[global_allocator]
static ALLOCATOR: Allocator = Allocator;

fn measure_allocs(f: impl FnOnce()) -> usize {
    ALLOCS.with(|n| n.set(0));
    ARMED.with(|a| a.set(true));
    f();
    ARMED.with(|a| a.set(false));
    ALLOCS.with(Cell::get)
}

#[test]
fn palette_extract_c_abi_and_zero_alloc() {
    unsafe {
        let mut cfg = OscilluxPaletteExtractConfig::default();
        let mut bad_cfg = cfg;
        bad_cfg.struct_size = 0;
        assert_eq!(
            oscillux_palette_extract_config_default(null_mut()),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_palette_extract_config_default(&mut bad_cfg),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );
        assert_eq!(
            oscillux_palette_extract_config_default(&mut cfg),
            OSCILLUX_OK
        );

        let mut pal = OscilluxExtractedPalette::default();
        assert_eq!(
            oscillux_palette_extract(null(), 0, null(), &mut pal),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_palette_extract(null(), 0, &cfg, null_mut()),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_palette_extract(null(), 4, &cfg, &mut pal),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_palette_extract([0u8; 3].as_ptr(), 3, &cfg, &mut pal),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );

        // 16x16 gradient/two-tone RGBA cover
        let mut rgba = Vec::with_capacity(256 * 4);
        for i in 0..256 {
            if i < 192 {
                rgba.extend_from_slice(&[24, 48, 86, 255]);
            } else {
                rgba.extend_from_slice(&[244, 102, 72, 255]);
            }
        }
        let allocs = measure_allocs(|| {
            assert_eq!(
                oscillux_palette_extract(rgba.as_ptr(), rgba.len(), &cfg, &mut pal),
                OSCILLUX_OK
            );
        });
        assert_eq!(allocs, 0, "palette_extract must not allocate");
        assert!(pal.swatch_count >= 2);
        assert!(pal.ink_contrast >= 4.5);
        assert!(pal.ink_secondary_contrast >= 4.5);
        assert!(pal.accent_contrast >= 4.5);

        let mut ratio = 0.0;
        assert_eq!(
            oscillux_palette_contrast_ratio(&pal.ink, &pal.backdrop, &mut ratio),
            OSCILLUX_OK
        );
        assert!(ratio >= 4.5);
        assert_eq!(
            oscillux_palette_contrast_ratio(null(), &pal.backdrop, &mut ratio),
            OSCILLUX_ERR_NULL
        );
    }
}

#[test]
fn waveform_c_abi_streaming_parity_and_zero_alloc() {
    unsafe {
        let mut summary = OscilluxWaveformSummary::default();
        let mut buckets = [OscilluxWaveformBucket::default(); 16];
        assert_eq!(
            oscillux_waveform_compute_f32(null(), 0, 1, buckets.as_mut_ptr(), 16, null_mut()),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_waveform_compute_f32(null(), 4, 1, buckets.as_mut_ptr(), 16, &mut summary),
            OSCILLUX_ERR_NULL
        );
        assert_eq!(
            oscillux_waveform_compute_f32(
                [0.5f32; 4].as_ptr(),
                4,
                0,
                buckets.as_mut_ptr(),
                16,
                &mut summary
            ),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );

        let samples_i16: Vec<i16> = (0..640)
            .map(|i| (((i * 79) % 2000) as i16 - 1000) * 16)
            .collect();
        let samples_f32: Vec<f32> = samples_i16
            .iter()
            .map(|&v| f32::from(v) / 32768.0)
            .collect();

        let mut buckets_i16 = [OscilluxWaveformBucket::default(); 16];
        let mut summary_i16 = OscilluxWaveformSummary::default();
        let allocs_oneshot = measure_allocs(|| {
            assert_eq!(
                oscillux_waveform_compute_f32(
                    samples_f32.as_ptr(),
                    320,
                    2,
                    buckets.as_mut_ptr(),
                    16,
                    &mut summary
                ),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_compute_i16(
                    samples_i16.as_ptr(),
                    320,
                    2,
                    buckets_i16.as_mut_ptr(),
                    16,
                    &mut summary_i16
                ),
                OSCILLUX_OK
            );
        });
        assert_eq!(
            allocs_oneshot, 0,
            "stateless waveform calls must not allocate"
        );
        assert_eq!(buckets, buckets_i16);
        assert_eq!(summary, summary_i16);

        let mut wf = null_mut();
        assert_eq!(oscillux_waveform_create(320, 2, 16, &mut wf), OSCILLUX_OK);
        let mut streamed = [OscilluxWaveformBucket::default(); 16];
        let mut streamed_sum = OscilluxWaveformSummary::default();
        let allocs_stream = measure_allocs(|| {
            assert_eq!(
                oscillux_waveform_push_f32(wf, samples_f32.as_ptr(), 100),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_push_f32(wf, samples_f32[200..].as_ptr(), 220),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_finish(wf, streamed.as_mut_ptr(), 16, &mut streamed_sum),
                OSCILLUX_OK
            );
        });
        assert_eq!(allocs_stream, 0, "streaming push/finish must not allocate");
        assert_eq!(streamed, buckets);
        assert_eq!(streamed_sum, summary);

        let allocs_reset = measure_allocs(|| {
            assert_eq!(oscillux_waveform_reset(wf, 320, 2), OSCILLUX_OK);
            assert_eq!(
                oscillux_waveform_push_i16(wf, samples_i16.as_ptr(), 320),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_finish(wf, streamed.as_mut_ptr(), 16, &mut streamed_sum),
                OSCILLUX_OK
            );
        });
        assert_eq!(allocs_reset, 0, "reset/push_i16/finish must not allocate");
        assert_eq!(streamed, buckets);

        oscillux_waveform_destroy(wf);

        // Resample, normalize, and map markers without allocation.
        let mut down = [OscilluxWaveformBucket::default(); 4];
        let mut down_sum = OscilluxWaveformSummary::default();
        let mut scale = 0.0_f32;
        let markers = [
            OscilluxWaveformMarker {
                start_seconds: 0.0,
                end_seconds: 15.0,
                kind: MARKER_INTRO,
                reserved: 0,
            },
            OscilluxWaveformMarker {
                start_seconds: 60.0,
                end_seconds: 60.0,
                kind: MARKER_CHAPTER,
                reserved: 0,
            },
        ];
        let mut spans = [OscilluxWaveformMarkerSpan::default(); 2];
        let allocs_post = measure_allocs(|| {
            assert_eq!(
                oscillux_waveform_resample(
                    buckets.as_ptr(),
                    16,
                    down.as_mut_ptr(),
                    4,
                    &mut down_sum
                ),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_normalize(down.as_mut_ptr(), 4, &mut scale),
                OSCILLUX_OK
            );
            assert_eq!(
                oscillux_waveform_map_markers(
                    markers.as_ptr(),
                    markers.len(),
                    120.0,
                    16,
                    spans.as_mut_ptr()
                ),
                OSCILLUX_OK
            );
        });
        assert_eq!(allocs_post, 0);
        assert!(scale > 0.0);
        assert_eq!(spans[0].valid, 1);
        assert_eq!(spans[0].start_bucket, 0);
        assert_eq!(spans[0].end_bucket, 2);
        assert_eq!(spans[1].start_bucket, 8);
        assert_eq!(spans[1].end_bucket, 8);

        // Mismatched struct_size on palette config must be rejected before reading the full struct.
        let small_cfg = [0u8; 4];
        let rgba = [255u8; 16];
        let mut pal = OscilluxExtractedPalette::default();
        assert_eq!(
            oscillux_palette_extract(
                rgba.as_ptr(),
                rgba.len(),
                small_cfg.as_ptr().cast(),
                &mut pal
            ),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );

        // Excessive bucket_count must be rejected without allocating.
        let mut oversized = null_mut();
        assert_eq!(
            oscillux_waveform_create(
                100,
                1,
                oscillux_core::waveform::MAX_BUCKET_COUNT + 1,
                &mut oversized
            ),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );
        assert!(oversized.is_null());
    }
}
