// SPDX-License-Identifier: AGPL-3.0-only
//! FFI tests for Photo Ambient & Ken Burns and Synced-Lyrics / Karaoke stage exports.

use oscillux::lyrics_stage::{
    oscillux_lyrics_line_focus, oscillux_lyrics_stage_backdrop, oscillux_lyrics_word_sweep,
    OscilluxLyricsLineFocus, OscilluxLyricsStageBackdrop, OscilluxLyricsWordSweep,
};
use oscillux::photo_ambient::{
    oscillux_photo_display_aspect, oscillux_photo_evaluate_transition,
    oscillux_photo_evaluate_window, oscillux_photo_slide_config_default,
    oscillux_photo_transition_config_default, OscilluxPhotoSlideConfig,
    OscilluxPhotoTransitionConfig, OscilluxPhotoTransitionSample, OscilluxPhotoWindow,
    TRANSITION_BLUR_DISSOLVE, TRANSITION_CROSS_DISSOLVE,
};
use oscillux::{OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};

#[test]
fn photo_ambient_ffi_evaluates_framing_transitions_and_rejects_bad_inputs() {
    assert_eq!(
        unsafe { oscillux_photo_slide_config_default(std::ptr::null_mut()) },
        OSCILLUX_ERR_NULL
    );

    let mut slide = OscilluxPhotoSlideConfig::default();
    assert_eq!(
        unsafe { oscillux_photo_slide_config_default(&mut slide) },
        OSCILLUX_OK
    );

    let mut bad_slide = slide;
    bad_slide.struct_size = 4;
    assert_eq!(
        unsafe { oscillux_photo_slide_config_default(&mut bad_slide) },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );

    let mut win = OscilluxPhotoWindow::default();
    assert_eq!(
        unsafe { oscillux_photo_evaluate_window(&slide, 0.5, 0.25, &mut win) },
        OSCILLUX_OK
    );
    assert!(win.zoom >= 1.0 && win.half_w > 0.0 && win.half_h > 0.0);

    let mut aspect = 0.0;
    assert_eq!(
        unsafe { oscillux_photo_display_aspect(6, 4000, 3000, &mut aspect) },
        OSCILLUX_OK
    );
    assert!((aspect - 0.75).abs() < 1e-12);
    assert_eq!(
        unsafe { oscillux_photo_display_aspect(9, 4000, 3000, &mut aspect) },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );

    let mut tr = OscilluxPhotoTransitionConfig::default();
    assert_eq!(
        unsafe { oscillux_photo_transition_config_default(&mut tr) },
        OSCILLUX_OK
    );
    tr.style = TRANSITION_BLUR_DISSOLVE;
    tr.reduce_motion = 1;
    let mut sample = OscilluxPhotoTransitionSample::default();
    assert_eq!(
        unsafe { oscillux_photo_evaluate_transition(&tr, 0.5, &mut sample) },
        OSCILLUX_OK
    );
    assert_eq!(sample.effective_style, TRANSITION_CROSS_DISSOLVE);
    assert_eq!(sample.outgoing_blur, 0.0);
    assert_eq!(sample.incoming_blur, 0.0);
}

#[test]
fn lyrics_stage_ffi_evaluates_sweep_focus_and_backdrop_safely() {
    let mut sweep = OscilluxLyricsWordSweep::default();
    assert_eq!(
        unsafe { oscillux_lyrics_word_sweep(1500.0, 1000.0, 2000.0, 0.12, 0, &mut sweep) },
        OSCILLUX_OK
    );
    assert_eq!(sweep.is_active, 1);
    assert_eq!(sweep.is_sung, 0);
    assert!((sweep.progress - 0.5).abs() < 1e-12);

    assert_eq!(
        unsafe { oscillux_lyrics_word_sweep(f64::NAN, 1000.0, 2000.0, 0.12, 0, &mut sweep) },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );

    let mut focus = OscilluxLyricsLineFocus::default();
    assert_eq!(
        unsafe { oscillux_lyrics_line_focus(1500.0, 1000.0, 2000.0, 0, 0, &mut focus) },
        OSCILLUX_OK
    );
    assert_eq!(focus.focus, 1.0);
    assert_eq!(focus.opacity, 1.0);

    let mut backdrop = OscilluxLyricsStageBackdrop::default();
    assert_eq!(
        unsafe {
            oscillux_lyrics_stage_backdrop(
                0.2,
                0.3,
                0.7,
                5000.0,
                16.0 / 9.0,
                0.8,
                0.5,
                0.25,
                1,
                0,
                &mut backdrop,
            )
        },
        OSCILLUX_OK
    );
    assert!(backdrop.reactive_pulse > 0.0);
    assert_eq!(
        unsafe {
            oscillux_lyrics_stage_backdrop(
                0.2,
                0.3,
                0.7,
                5000.0,
                0.0,
                0.8,
                0.5,
                0.25,
                1,
                0,
                &mut backdrop,
            )
        },
        OSCILLUX_ERR_INVALID_ARGUMENT
    );
}
