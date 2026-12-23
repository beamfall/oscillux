// SPDX-License-Identifier: AGPL-3.0-only
//! FFI tests for Oscillux Sweet Fades crossfade planning and gain evaluation.

use oscillux::sweet_fade::{
    oscillux_sweet_fade_config_default, oscillux_sweet_fade_eval_gains, oscillux_sweet_fade_plan,
    OscilluxSweetFadeConfig, OscilluxSweetFadeGains, OscilluxSweetFadePlan, OscilluxSweetFadeTrack,
    CURVE_EQUAL_POWER, CURVE_LINEAR,
};
use oscillux::waveform::OscilluxWaveformBucket;
use oscillux::{OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};

fn bucket(amp: f32) -> OscilluxWaveformBucket {
    OscilluxWaveformBucket {
        peak: amp,
        rms: amp * 0.707,
    }
}

#[test]
fn sweet_fade_ffi_plans_crossfade_evaluates_gains_and_rejects_bad_inputs() {
    assert_eq!(
        unsafe { oscillux_sweet_fade_config_default(std::ptr::null_mut()) },
        OSCILLUX_ERR_NULL
    );

    let mut cfg = OscilluxSweetFadeConfig::default();
    assert_eq!(
        unsafe { oscillux_sweet_fade_config_default(&mut cfg) },
        OSCILLUX_OK
    );

    let mut bad_cfg = cfg;
    bad_cfg.struct_size = 4;
    assert_eq!(
        unsafe { oscillux_sweet_fade_config_default(&mut bad_cfg) },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );

    // 10 buckets over 10_000 ms => 1_000 ms/bucket.
    let mut out_buckets = [bucket(0.6); 10];
    out_buckets[7] = bucket(0.30);
    out_buckets[8] = bucket(0.10);
    out_buckets[9] = OscilluxWaveformBucket {
        peak: 0.0,
        rms: 0.0,
    };

    let mut in_buckets = [bucket(0.6); 10];
    in_buckets[0] = OscilluxWaveformBucket {
        peak: 0.0,
        rms: 0.0,
    };
    in_buckets[1] = bucket(0.10);
    in_buckets[2] = bucket(0.30);

    let outgoing = OscilluxSweetFadeTrack {
        duration_ms: 10_000.0,
        integrated_lufs: -18.0,
        true_peak_linear: 0.25,
    };
    let incoming = OscilluxSweetFadeTrack {
        duration_ms: 10_000.0,
        integrated_lufs: -10.0,
        true_peak_linear: 0.9,
    };

    let mut plan = OscilluxSweetFadePlan::default();
    assert_eq!(
        unsafe {
            oscillux_sweet_fade_plan(
                &cfg,
                &outgoing,
                out_buckets.as_ptr(),
                out_buckets.len(),
                &incoming,
                in_buckets.as_ptr(),
                in_buckets.len(),
                &mut plan,
            )
        },
        OSCILLUX_OK
    );
    assert_eq!(plan.curve, CURVE_EQUAL_POWER);
    assert_eq!(plan.is_gapless_bypass, 0);
    assert!((plan.trim_out_ms - 1_000.0).abs() < 1e-9);
    assert!((plan.out_fade_ms - 2_000.0).abs() < 1e-9);
    assert!((plan.trim_in_ms - 1_000.0).abs() < 1e-9);
    assert!((plan.in_fade_ms - 2_000.0).abs() < 1e-9);
    assert!((plan.overlap_ms - 2_000.0).abs() < 1e-9);
    assert!((plan.out_start_ms - 7_000.0).abs() < 1e-9);
    assert!(plan.out_gain > 1.0);
    assert!(plan.in_gain < 1.0);

    let mut gains = OscilluxSweetFadeGains::default();
    assert_eq!(
        unsafe { oscillux_sweet_fade_eval_gains(&plan, 0.5, &mut gains) },
        OSCILLUX_OK
    );
    let expected_mid = std::f64::consts::FRAC_PI_4.cos();
    assert!((gains.out_gain - plan.out_gain * expected_mid).abs() < 1e-12);
    assert!((gains.in_gain - plan.in_gain * expected_mid).abs() < 1e-12);

    // Linear curve check.
    cfg.curve = CURVE_LINEAR;
    assert_eq!(
        unsafe {
            oscillux_sweet_fade_plan(
                &cfg,
                &outgoing,
                out_buckets.as_ptr(),
                out_buckets.len(),
                &incoming,
                in_buckets.as_ptr(),
                in_buckets.len(),
                &mut plan,
            )
        },
        OSCILLUX_OK
    );
    assert_eq!(
        unsafe { oscillux_sweet_fade_eval_gains(&plan, 0.25, &mut gains) },
        OSCILLUX_OK
    );
    assert!((gains.out_gain - plan.out_gain * 0.75).abs() < 1e-12);
    assert!((gains.in_gain - plan.in_gain * 0.25).abs() < 1e-12);

    // Consecutive album tracks trigger seamless gapless bypass.
    cfg.consecutive_album_tracks = 1;
    assert_eq!(
        unsafe {
            oscillux_sweet_fade_plan(
                &cfg,
                &outgoing,
                out_buckets.as_ptr(),
                out_buckets.len(),
                &incoming,
                in_buckets.as_ptr(),
                in_buckets.len(),
                &mut plan,
            )
        },
        OSCILLUX_OK
    );
    assert_eq!(plan.is_gapless_bypass, 1);
    assert_eq!(plan.overlap_ms, 0.0);
    assert_eq!(plan.trim_out_ms, 0.0);
    assert_eq!(plan.trim_in_ms, 0.0);
    assert_eq!(plan.out_start_ms, 10_000.0);

    // Null / invalid rejections.
    assert_eq!(
        unsafe {
            oscillux_sweet_fade_plan(
                std::ptr::null(),
                &outgoing,
                out_buckets.as_ptr(),
                out_buckets.len(),
                &incoming,
                in_buckets.as_ptr(),
                in_buckets.len(),
                &mut plan,
            )
        },
        OSCILLUX_ERR_NULL
    );
    assert_eq!(
        unsafe { oscillux_sweet_fade_eval_gains(&plan, f64::NAN, &mut gains) },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );

    // Uninitialized output config with valid struct_size must succeed without UB,
    // and mismatched struct_size must be rejected before dereferencing the full struct.
    let mut uninit_cfg = std::mem::MaybeUninit::<OscilluxSweetFadeConfig>::uninit();
    unsafe {
        std::ptr::addr_of_mut!((*uninit_cfg.as_mut_ptr()).struct_size)
            .write(std::mem::size_of::<OscilluxSweetFadeConfig>() as u32);
        assert_eq!(
            oscillux_sweet_fade_config_default(uninit_cfg.as_mut_ptr()),
            OSCILLUX_OK
        );
        let initialized = uninit_cfg.assume_init();
        assert_eq!(initialized.struct_size, cfg.struct_size);

        let mut small_buf = [0u8; 4];
        assert_eq!(
            oscillux_sweet_fade_config_default(small_buf.as_mut_ptr().cast()),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );
        assert_eq!(
            oscillux_sweet_fade_plan(
                small_buf.as_ptr().cast(),
                &outgoing,
                out_buckets.as_ptr(),
                out_buckets.len(),
                &incoming,
                in_buckets.as_ptr(),
                in_buckets.len(),
                &mut plan,
            ),
            OSCILLUX_ERR_INVALID_ARGUMENT
        );
    }
}
