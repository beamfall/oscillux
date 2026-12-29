# Resolve frame limiter and playback audit findings

OSC-0067 through OSC-0075 cover failed capture setup, unbounded audio work,
missed pattern reversals, stale frame decisions and performance on long inputs.
Keep existing ABI layouts, timing conventions, supported formats and limiter budgets.
Changes to published artifacts and host selection policy are outside this change.

Exercise failure cleanup, long gaps and overlapping timed text with deterministic
fixtures. Compare stripe controls and stationary columns through the model and
both rendering paths. Check numerical parity, performance and package sizes.
Roll back by reverting the integration commit before shipping affected artifacts.
