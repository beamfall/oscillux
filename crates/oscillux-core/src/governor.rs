// SPDX-License-Identifier: AGPL-3.0-only
//! Numeric quality governor. The host owns ladder meanings, persistence and device policy.

/// Thresholds and timing of a [`Governor`]; `ffi/include/oscillux.h` gives each range.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GovernorConfig {
    /// Target frame duration in milliseconds.
    pub target_ms: f64,
    /// Weight of each sample in the moving average.
    pub ema_alpha: f64,
    /// Stall threshold in ms. A gap at least four times this long is a pause.
    pub pause_gap_ms: f64,
    /// Samples are capped at `target_ms` times this.
    pub sample_cap_factor: f64,
    /// Per-sample growth factor of the refresh estimate toward `target_ms`.
    pub refresh_drift: f64,
    /// Lower bound of the refresh estimate in milliseconds.
    pub refresh_floor_ms: f64,
    /// An average above `target_ms` times this is slow.
    pub demote_factor: f64,
    /// An average below the refresh estimate times this is fast ...
    pub promote_refresh_factor: f64,
    /// ... as is one below `target_ms` times this.
    pub promote_target_factor: f64,
    /// Consecutive slow samples before a step down.
    pub demote_frames: u32,
    /// Consecutive fast samples before a step up.
    pub promote_frames: u32,
    /// Samples after a step that cannot cause another step.
    pub settle_frames: u32,
    /// Highest quality level.
    pub max_level: u32,
    /// Level after creation.
    pub initial_level: u32,
}
impl Default for GovernorConfig {
    fn default() -> Self {
        Self {
            target_ms: 1000.0 / 60.0,
            ema_alpha: 0.1,
            pause_gap_ms: 250.0,
            sample_cap_factor: 4.0,
            refresh_drift: 1.002,
            refresh_floor_ms: 4.0,
            demote_factor: 1.25,
            promote_refresh_factor: 1.1,
            promote_target_factor: 0.75,
            demote_frames: 45,
            promote_frames: 300,
            settle_frames: 30,
            max_level: 3,
            initial_level: 3,
        }
    }
}
/// The governor's state after a sample.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GovernorStats {
    /// Moving average of frame duration in milliseconds; valid when `has_ema` is 1.
    pub ema_ms: f64,
    /// Estimated display refresh interval in milliseconds.
    pub refresh_ms: f64,
    /// Current quality level, 0 (lowest) to `max_level`.
    pub level: u32,
    /// 0 until the first accepted sample, then 1.
    pub has_ema: u32,
}
/// A configuration was out of range or had no hysteresis.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GovernorError;
/// Multiplier on `pause_gap_ms` above which a frame is always treated as a pause.
pub const STALL_CEILING_FACTOR: f64 = 4.0;

/// Maximum exponential backoff shift applied to `promote_frames` after promotion bounce.
const MAX_PROMOTE_BACKOFF_SHIFT: u32 = 4;

/// Steps an integer quality level from frame durations.
#[derive(Clone, Debug)]
pub struct Governor {
    config: GovernorConfig,
    stats: GovernorStats,
    demote: u32,
    promote: u32,
    settle: u32,
    stall_streak: u32,
    probation: u32,
    promote_backoff_shift: u32,
}
impl GovernorConfig {
    /// Also requires a nonempty hysteresis band: each promote threshold product with
    /// `target_ms` must be strictly below the demote product. Since the refresh estimate
    /// never exceeds `target_ms`, the live promote threshold then stays below demotion.
    pub fn validate(&self) -> Result<(), GovernorError> {
        let positive = [
            self.target_ms,
            self.ema_alpha,
            self.pause_gap_ms,
            self.sample_cap_factor,
            self.refresh_drift,
            self.refresh_floor_ms,
            self.demote_factor,
            self.promote_refresh_factor,
            self.promote_target_factor,
        ];
        if positive.iter().any(|v| !v.is_finite() || *v <= 0.0)
            || self.ema_alpha > 1.0
            || self.refresh_drift < 1.0
            || self.refresh_floor_ms > self.target_ms
            || self.demote_frames == 0
            || self.promote_frames == 0
            || self.initial_level > self.max_level
            || ![
                self.sample_cap_factor,
                self.demote_factor,
                self.promote_refresh_factor,
                self.promote_target_factor,
            ]
            .iter()
            .all(|v| (self.target_ms * v).is_finite())
            || self.target_ms * self.promote_refresh_factor >= self.target_ms * self.demote_factor
            || self.target_ms * self.promote_target_factor >= self.target_ms * self.demote_factor
        {
            return Err(GovernorError);
        }
        Ok(())
    }
}
impl Governor {
    /// Validates `config` and creates a governor at `initial_level`.
    pub fn new(config: GovernorConfig) -> Result<Self, GovernorError> {
        config.validate()?;
        Ok(Self {
            stats: GovernorStats {
                ema_ms: 0.0,
                refresh_ms: config.target_ms,
                level: config.initial_level,
                has_ema: 0,
            },
            config,
            demote: 0,
            promote: 0,
            settle: 0,
            stall_streak: 0,
            probation: 0,
            promote_backoff_shift: 0,
        })
    }
    /// The current state.
    pub fn stats(&self) -> GovernorStats {
        self.stats
    }
    /// Clears the average and counters and sets `level`, clamped to `max_level`.
    pub fn reset(&mut self, level: u32) {
        self.stats = GovernorStats {
            ema_ms: 0.0,
            refresh_ms: self.config.target_ms,
            level: level.min(self.config.max_level),
            has_ema: 0,
        };
        self.demote = 0;
        self.promote = 0;
        self.settle = 0;
        self.stall_streak = 0;
        self.probation = 0;
        self.promote_backoff_shift = 0;
    }
    /// Invalid, nonpositive and pause samples are ignored, as in the reference.
    /// Consecutive frames in `[pause_gap_ms, pause_gap_ms * STALL_CEILING_FACTOR)` count
    /// as slow samples once `stall_streak >= 2`, while isolated hitches and true pauses
    /// (`>= pause_gap_ms * STALL_CEILING_FACTOR`) remain ignored.
    pub fn record(&mut self, frame_ms: f64) -> GovernorStats {
        let c = self.config;
        if !frame_ms.is_finite() || frame_ms <= 0.0 {
            return self.stats;
        }
        if frame_ms >= c.pause_gap_ms * STALL_CEILING_FACTOR {
            self.stall_streak = 0;
            return self.stats;
        }
        if frame_ms >= c.pause_gap_ms {
            self.stall_streak = self.stall_streak.saturating_add(1);
            if self.stall_streak < 2 {
                return self.stats;
            }
        } else {
            self.stall_streak = 0;
        }
        let sample = frame_ms.min(c.target_ms * c.sample_cap_factor);
        let drifted = (self.stats.refresh_ms * c.refresh_drift).min(c.target_ms);
        self.stats.refresh_ms = drifted.min(sample).max(c.refresh_floor_ms);
        self.stats.ema_ms = if self.stats.has_ema == 0 {
            sample
        } else {
            self.stats.ema_ms + c.ema_alpha * (sample - self.stats.ema_ms)
        };
        self.stats.has_ema = 1;
        if self.settle > 0 {
            self.settle -= 1;
            return self.stats;
        }
        let down = c.target_ms * c.demote_factor;
        let up = (self.stats.refresh_ms * c.promote_refresh_factor)
            .max(c.target_ms * c.promote_target_factor);
        if self.stats.ema_ms > down {
            self.demote = self.demote.saturating_add(1);
            self.promote = 0;
            if self.demote >= c.demote_frames && self.stats.level > 0 {
                self.stats.level -= 1;
                if self.probation > 0 {
                    self.promote_backoff_shift =
                        (self.promote_backoff_shift + 1).min(MAX_PROMOTE_BACKOFF_SHIFT);
                    self.probation = 0;
                }
                self.after_step();
                return self.stats;
            }
        } else if self.stats.ema_ms < up {
            self.promote = self.promote.saturating_add(1);
            self.demote = 0;
            let promote_threshold = c
                .promote_frames
                .saturating_mul(1u32 << self.promote_backoff_shift);
            if self.promote >= promote_threshold && self.stats.level < c.max_level {
                self.stats.level += 1;
                self.probation = c.promote_frames;
                self.after_step();
                return self.stats;
            }
        } else {
            self.demote = 0;
            self.promote = 0;
        }
        if self.probation > 0 {
            self.probation -= 1;
            if self.probation == 0 {
                self.promote_backoff_shift = self.promote_backoff_shift.saturating_sub(1);
            }
        }
        self.stats
    }
    fn after_step(&mut self) {
        self.demote = 0;
        self.promote = 0;
        self.settle = self.config.settle_frames;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sustained_stalls_demote_while_isolated_hitch_and_long_pause_ignored() {
        let cfg = GovernorConfig {
            demote_frames: 3,
            settle_frames: 0,
            ..GovernorConfig::default()
        };
        let mut g = Governor::new(cfg).unwrap();
        // Isolated 300 ms hitch is ignored.
        let s = g.record(300.0);
        assert_eq!(s.has_ema, 0);
        assert_eq!(s.level, 3);
        // Normal frame resets stall_streak; next 300 ms hitch is still isolated.
        g.record(10.0);
        let before = g.record(300.0);
        assert_eq!(before.ema_ms, 10.0);
        // A >= 1000 ms pause is ignored and resets stall_streak.
        let paused = g.record(1000.0);
        assert_eq!(paused.ema_ms, 10.0);
        // Consecutive 300 ms stalls count once stall_streak >= 2 and demote.
        g.record(300.0); // streak 1 (ignored)
        for _ in 0..6 {
            g.record(300.0);
        }
        assert_eq!(g.stats().level, 2);
    }

    #[test]
    fn promote_backoff_doubles_on_bounce_and_decays_after_probation() {
        let cfg = GovernorConfig {
            demote_frames: 2,
            promote_frames: 6,
            settle_frames: 0,
            initial_level: 1,
            max_level: 2,
            ..GovernorConfig::default()
        };
        let mut g = Governor::new(cfg).unwrap();
        // Promote at 6 fast frames -> enters 6-frame probation.
        for _ in 0..6 {
            g.record(5.0);
        }
        assert_eq!(g.stats().level, 2);
        // Demote during probation -> backoff shift becomes 1 (threshold 12).
        for _ in 0..6 {
            if g.stats().level == 1 {
                break;
            }
            g.record(60.0);
        }
        assert_eq!(g.stats().level, 1);
        assert_eq!(g.promote_backoff_shift, 1);
        // Bring EMA back below promote threshold, then 11 fast frames are not enough; need 12.
        g.reset(1);
        g.promote_backoff_shift = 1;
        for _ in 0..11 {
            g.record(5.0);
        }
        assert_eq!(g.stats().level, 1);
        g.record(5.0);
        assert_eq!(g.stats().level, 2);
        // Survive probation (6 frames without demoting) -> backoff shift decays to 0.
        for _ in 0..6 {
            g.record(16.0);
        }
        assert_eq!(g.promote_backoff_shift, 0);
        // Verify cap at shift 4.
        for _ in 0..6 {
            g.probation = 10;
            g.stats.level = 2;
            for _ in 0..10 {
                if g.stats().level == 1 {
                    break;
                }
                g.record(60.0);
            }
        }
        assert_eq!(g.promote_backoff_shift, 4);
    }
}
