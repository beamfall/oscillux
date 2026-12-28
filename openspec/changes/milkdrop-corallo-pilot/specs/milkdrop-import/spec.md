<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# MilkDrop import

## ADDED Requirements

### Requirement: Curated preset compilation

Oscillux SHALL compile a supported subset of .milk files offline into a versioned,
inspectable representation of frame, pixel, waveform and shader programs. Unsupported
features SHALL produce a diagnostic before preview. The first fixture is Corallo Vivo.

#### Scenario: Imported audio response

- **WHEN** the same input sequence is replayed after reset
- **THEN** the imported equations reproduce the same envelope and trigger sequence
- **AND** the stereo point equations respond to their respective input channels

#### Scenario: Preview

- **WHEN** a supported preset is compiled
- **THEN** the preview uses its programs for feedback, waveform geometry and display
- **AND** an unsupported equation function is rejected with its source location

### Requirement: Version profiles and default rendering

Oscillux SHALL distinguish legacy files without shader bodies from versioned files,
compile supported control expressions and provide a default feedback and waveform
path. Unsupported active content SHALL produce diagnostics.

#### Scenario: Legacy preview

- **WHEN** a supported legacy file contains no custom shader bodies
- **THEN** its base wave and pixel transforms render in the preview
- **AND** import and rendered evidence are recorded separately for the pinned survey

### Requirement: Shared visual accents

The common reaction sampler SHALL offer an opt-in, allocation-free visual response
mode across the catalog. It SHALL smooth bands, adapt accent strength to recent
levels, suppress repeated triggers according to tempo and release by elapsed time.

#### Scenario: Stable playback timing

- **WHEN** a host enables accents
- **THEN** existing band, onset and bass-impact fields supply the response
- **AND** phase, beat timing and spectrum remain unchanged

#### Scenario: Reset or silence

- **WHEN** playback resets or becomes silent
- **THEN** a reset clears history and silence cannot generate new accents
- **AND** disabled mode preserves the existing reaction output

### Requirement: Custom layers and shader translation

The offline compiler SHALL support bounded custom polygons, waveform and spectrum
programs, and translate supported warp and composite stages with explicit texture
bindings. An unresolved external texture SHALL fail import.

#### Scenario: Layer evaluation

- **WHEN** a supported custom wave or shape is active
- **THEN** initialization, frame and point or instance equations control the drawn layer
- **AND** reset restores its starting state

#### Scenario: Corpus comparison

- **WHEN** the pinned 99 files run
- **THEN** report import, render and reset results separately for each pack, including Cream of the Crop

### Requirement: Local assets and extended math

The importer SHALL bind bounded, explicitly supplied local textures and evaluate extended math deterministically.

#### Scenario: External sampler

- **WHEN** a sampler names a supplied texture
- **THEN** preview generation embeds its pixels and dimensions for offline playback
- **AND** unresolved assets still fail import

#### Scenario: Extended expressions

- **WHEN** equations use floor, base-ten logarithm or seeded random values
- **THEN** replay from reset produces the same results

### Requirement: Motion vector previews

The mesh renderer SHALL draw a bounded grid of alpha-blended motion vectors into feedback, using the preset frame controls and warped coordinates.

#### Scenario: Animated vector controls

- **WHEN** a preset changes vector density, offset, length, color or opacity
- **THEN** the preview applies the change for that frame
- **AND** zero opacity or empty grids produce no vector marks
- **AND** replay after reset reproduces the same frame

### Requirement: Legacy hue and bounded shader loops

The offline preview SHALL support constant-trip shader loops and the legacy fShader amount.

#### Scenario: Bounded shader flow

- **WHEN** a supported for or while loop advances a counter to a constant limit
- **THEN** the translator preserves the iterations within a fixed work budget
- **AND** unsupported loops fail import

#### Scenario: Legacy hue

- **WHEN** the default composite has a positive fShader setting
- **THEN** animated corner colours tint the output with the requested strength
- **AND** zero strength leaves the image unchanged and reset reproduces the tint

### Requirement: Extended equation and recovery diagnostics

Preview generation SHALL bound equation execution and report lossy compatibility recovery.

#### Scenario: Compound programs

- **WHEN** frame equations use local buffers, conditional statements and iterative computation
- **THEN** execution stays within fixed limits and reset clears memory

#### Scenario: Diagnostic recovery

- **WHEN** malformed rows, precision conversion or runaway arithmetic require approximation
- **THEN** the preview reports the assumption and preserves the original source for comparison

### Requirement: Matched feedback geometry
The offline mesh preview SHALL evaluate pixel controls in aspect-correct coordinates, apply zoom and stretch before animated displacement, rotate and translate before undoing aspect correction, and keep display effects out of feedback. Motion vectors SHALL use the prior mesh. Reset SHALL discard prior feedback history.

#### Scenario: Non-square feedback
- **WHEN** a landscape preview uses identity controls followed by a quarter turn
- **THEN** identity preserves source positions and the turn preserves distances in pixels

#### Scenario: Paired evaluation
- **WHEN** comparing with the frozen OSC-0066 reference
- **THEN** report individual improvements and regressions on identical inputs and exclude failed captures from matches

### Requirement: Filtered history
The mesh preview SHALL keep blur levels across frames, filter the previous feedback once after warp, and apply nested preset blur ranges when encoding and sampling the levels.

#### Scenario: Reset
- **WHEN** a warp reads a blur level immediately after reset
- **THEN** previous playback does not contribute to that sample

### Requirement: Custom waveform feedback
Custom waveform layers SHALL read centered stereo samples, apply bidirectional smoothing and scaling, and initialize point coordinates from the two channel values.

#### Scenario: Constant stereo input
- **WHEN** a custom wave uses a constant input on each channel
- **THEN** smoothing retains each constant and default coordinates follow the respective scaled channels

### Requirement: Isolated random streams and waveform feedback
The offline mesh preview SHALL produce deterministic fractional random values with a minimum range of one. Frame, pixel, and separate layer contexts SHALL maintain independent sequences. Display geometry SHALL use the reference waveform sampling and orientation for supported modes.

#### Scenario: Replay after drawing multiple instances
- **WHEN** two shapes each draw multiple instances and use random values
- **THEN** each shape advances its own sequence across its instances and reset restores both sequences

#### Scenario: Stereo waveform
- **WHEN** rendering a default waveform with a non-square viewport
- **THEN** the preview applies the mode's stereo channel selection, sampling and aspect correction before feedback

### Requirement: Reproducible shader textures
The offline preview SHALL generate deterministic quality-specific noise independent of sampler order and shader animation. Blur passes SHALL use the reference downsampling schedule and feedback precision where available. Temporal history SHALL reset on replay.

#### Scenario: Reordered noise samplers
- **WHEN** the same noise map is used in different stages or beside other maps
- **THEN** its channels, spatial smoothing and repeat boundaries are identical

#### Scenario: Feedback pyramid
- **WHEN** the 960 by 540 preview requests all three blur levels
- **THEN** the output levels measure 240 by 136, 112 by 68 and 48 by 36 and use the same normalized format as feedback

#### Scenario: Custom composite reads history
- **WHEN** a translated shader samples the main image in the composite stage
- **THEN** it reads the same previous image as the blur chain before the swap and uses the reference polar coordinates, moving colors and shader constants

#### Scenario: Feedback drawing coordinates
- **WHEN** shapes, waves and motion vectors contribute to feedback
- **THEN** the preview applies the reference drawing orientation and samples motion displacement bilinearly from the preceding mesh

#### Scenario: Stroke coverage
- **WHEN** waves or motion vectors draw into a feedback texture
- **THEN** thin and thick strokes use bounded joint geometry with translucent edges and separate vector segments do not connect

#### Scenario: Mesh preview for straight-line shaders
- **WHEN** the offline importer receives `--mesh` for a supported straight-line preset
- **THEN** it uses the same mesh and feedback renderer as mixed programs without enabling recovery, changing the source hash or changing the default trace compiler

### Requirement: Accumulated feedback and equation state

The offline mesh renderer SHALL evaluate vertices in the Metal reference order, preserve private pixel scratch variables across vertices and reset them on restart. Each vertex SHALL receive fresh transform inputs. Frame equations SHALL begin with the q registers saved after initialization. Warp and blur SHALL use the reference mesh diagonal.

#### Scenario: Sequential displacement
- **WHEN** a pixel equation adds to a scratch variable and uses it for displacement
- **THEN** the next vertex sees the updated scratch variable and its own original coordinates and transform inputs
- **AND** replay from reset reproduces the original mesh and feedback

#### Scenario: Frame registers
- **WHEN** a frame equation modifies a q register
- **THEN** its new value is available to that frame's shaders and the next frame begins from the initialized value

### Requirement: Custom layers in accumulated feedback

The offline mesh preview SHALL draw custom shapes before custom waves, pack their vertex colours to the reference byte precision and compute wave sample positions with single-precision spacing. A shape SHALL share private equation scratch across successive instances while reloading its input parameters. These changes SHALL leave the straight-line trace profile unchanged.

#### Scenario: A shape traces a path
- **WHEN** a shape updates a private offset for each instance
- **THEN** the next instance continues the path with fresh drawing parameters
- **AND** a replay starts the path from its original offset

#### Scenario: Overlapping waves and shapes
- **WHEN** a custom wave crosses an opaque shape
- **THEN** the wave is visible over the shape in the history used by the next warp

#### Scenario: Spectrum drives a point
- **WHEN** a custom wave consumes a spectrum
- **THEN** its channels use the reference two-sample smoothing, periodic window and frequency weighting independently
- **AND** its point equations use single-precision trigonometric inputs and outputs

#### Scenario: Vertical angle in the mesh
- **WHEN** a legacy mesh equation takes the arctangent of a nonzero vertical displacement divided by zero horizontal displacement
- **THEN** it receives the signed right angle while stored equation results remain finite

#### Scenario: Independent wave and frame accumulators
- **WHEN** a wave and its parent frame both accumulate a variable with the same name
- **THEN** each starts with its own value and advances independently
- **AND** common inputs and q registers still reach the layer

#### Scenario: Sequential frame timing
- **WHEN** the mesh preview plays consecutive frames at 60 Hz
- **THEN** its clock advances by the reference single-precision step and returns to zero on replay

#### Scenario: Imported image orientation
- **WHEN** the offline preview uploads a decoded external image
- **THEN** it reverses the row order to match the Metal image loader
- **AND** the stored RGBA bytes, generated noise and feedback keep their original order

#### Scenario: A spectrum point falls near a byte or pixel boundary
- **WHEN** the offline preview transforms 512 stereo samples for a custom spectrum wave
- **THEN** it uses the reference 512-tap window and rounds both products of every complex multiplication to single precision before combining them
- **AND** the spectrum gain and packed opacity preserve the reference rounding order

#### Scenario: A bright point falls inside a feedback border
- **WHEN** the preview blends a border over a bright point
- **THEN** it packs the border input channels to byte precision before blending into history

#### Scenario: Feedback coordinates and blur sampling
- **WHEN** the renderer warps and blurs the previous frame
- **THEN** it preserves single-precision clip positions and the reference rounding boundaries through mesh rotation and translation
- **AND** the separable blur samples a full-screen quad independently of the warp mesh

#### Scenario: Custom polygon tint passes through the same sampling path
- **WHEN** the offline renderer draws a custom polygon
- **THEN** the fragment shader multiplies the interpolated RGB by a sampled texel, using white for untextured shapes and previous feedback for textured shapes
- **AND** only the interpolated vertex opacity controls the blend

#### Scenario: A polygon contributes to later blur passes
- **WHEN** the preview renders a custom shape into feedback
- **THEN** it computes single-precision clip coordinates and closes the fan with its first perimeter point
- **AND** each blur pass reverses its vertical axis so the intermediate is inverted and the paired result returns to the original orientation
- **AND** the horizontal pass applies the level range and the vertical pass applies the edge fade

#### Scenario: Pixel equations truncate a multiple of the frame rate
- **WHEN** the offline preview supplies a 60 Hz single-precision time step
- **THEN** the equation frame rate is its single-precision reciprocal
- **AND** truncating five times that rate yields 299, preserving the reference random range

#### Scenario: A stroke blends into the feedback surface
- **WHEN** a dot or line is drawn without a texture
- **THEN** its RGB passes through the same white texture sample as a plain polygon and its opacity is preserved
- **AND** drawing the next textured shape or feedback pass still uses the intended input

#### Scenario: Radial zoom rounds near a single-precision boundary
- **WHEN** the 48 by 36 warp grid evaluates a radial power
- **THEN** the same mathematical inputs use the same single-precision result across hosts, including the curated reference rounding cases
- **AND** the renderer uses no preset identities, captured pixels, recorded mesh coordinates or per-frame overrides to choose the result

#### Scenario: A shader composites previous feedback for presentation
- **WHEN** a custom composite stage runs
- **THEN** it interpolates coordinates on the separate cubic 32 by 32 display grid, writes normalized eight-bit color and presents it with the reference row order
- **AND** frame-wide roaming sine and cosine values are supplied as uniforms

#### Scenario: Composite arithmetic uses a frame-wide audio oscillation
- **WHEN** a composite shader takes the sine of a direct audio band or volume input, including an attenuated input
- **THEN** the shader evaluates that sine at the vertices and passes a flat single-precision value to the fragment calculation
- **AND** spatial expressions and warp shaders retain their original evaluation stage

#### Scenario: A warp shader uses the grid radius and filtered history
- **WHEN** a custom warp shader reads rad
- **THEN** it receives the interpolated aspect-correct single-precision radius from the same grid vertices the pixel equations use
- **AND** resizing the target before initialization determines the grid aspect independently of any preset identity

#### Scenario: A shader samples normalized blur levels
- **WHEN** a warp or composite shader calls GetBlur1, GetBlur2 or GetBlur3
- **THEN** the renderer passes each level's scale and bias as single-precision uniforms, including the identity range
- **AND** the shader restores the sampled color range before further arithmetic

#### Scenario: Mesh equations use inverse sine at the unit boundary
- **WHEN** a legacy per-frame equation consumes asin or the inverse target aspect
- **THEN** its input and result use the reference single-precision boundaries, including the signed endpoint values of Darwin asinf
- **AND** finite domain clamping and the original trace compiler's double precision are preserved

#### Scenario: Composite arithmetic combines a negated vector with another term
- **WHEN** a single unqualified local float vector declaration has a comma-free initializer starting with a negated variable plus another term
- **THEN** the translation preserves the source order and the finite single-precision result at the assignment boundary
- **AND** subsequent products consume that rounded vector without clipping signed values to the display range

#### Scenario: A custom layer evaluates inverse sine independently
- **WHEN** the frame interpreter supplies shared state to a custom layer
- **THEN** the per-frame inverse sine correction does not change the layer's own inverse sine evaluation

### Requirement: Default stroke fidelity
The mesh preview SHALL preserve the reference coordinate precision and packed color semantics for the fixed thin stereo line pipeline (modes 2 and 3) and its motion vectors. Custom shaders, dots and thick strokes retain their normalized path.

#### Scenario: Stereo waveform feeds a later warp
- **WHEN** a thin stereo line in the fixed pipeline uses separate channels with a sample offset
- **THEN** sample scaling and smoothing precede placement in clip space
- **AND** the preview interpolates the stroke and expands its edges at single precision

#### Scenario: Motion vectors sample a distorted mesh
- **WHEN** a fractional vector grid in this pipeline samples the preceding warp
- **THEN** each independent segment uses the reference bilinear displacement and packed color before the next warp

#### Scenario: Remainder inside a scaled coordinate
- **WHEN** an equation contains an unparenthesized product followed by a remainder
- **THEN** the remainder binds before multiplication and explicit parentheses still override that order

#### Scenario: Dynamic zoom or rotation lies near a rounding boundary
- **WHEN** a legacy equation computes a zoom base or the mesh rotates a displaced coordinate
- **THEN** curated single-precision cosine, sine and power inputs round as in the reference math library
- **AND** identical numeric operands produce identical results independently of preset, position, audio or frame

### Requirement: Reference composite and feedback inputs
The offline mesh preview SHALL match the pinned compiler's global initialization and display interpolation for supported presets.

#### Scenario: A grouped scalar constant has a dynamic initializer
- **WHEN** a top-level static const float declaration begins with a q register assignment and continues with simple scalar declarators
- **THEN** only the first initializer runs and the rest have the zero values of the unbound reference uniforms
- **AND** unrelated local declarations and function arguments retain their meaning

#### Scenario: A composite reads the radius
- **WHEN** the composite shader uses rad
- **THEN** it receives the interpolated corner-normalized aspect-correct radius from the cubic display grid

#### Scenario: Mode 4 and a textured outline feed a composite
- **WHEN** a thin scrolling waveform and a textured polygon outline contribute to a translated shader pair
- **THEN** the preview preserves the reference single-precision sample positions, stroke joins and packed colors

#### Scenario: Display angles and planar rotations
- **WHEN** a composite reads the polar angle
- **THEN** it receives a grid angle with separate values on each side of the positive horizontal axis and quadrant-specific center values
- **AND** a simple row-vector rotation by a two-dimensional matrix retains the reference multiplication order

### Requirement: Reference custom stroke and fixed display evaluation
The mesh preview SHALL preserve single-precision boundaries in legacy waveform powers, smoothed custom stroke positions and the warp oscillator. It SHALL use the reference draw order and byte precision for the fixed display.

#### Scenario: A waveform evaluates a large oscillating phase
- **WHEN** custom point equations raise a scalar to a power and use the result in a trigonometric expression
- **THEN** the power receives single-precision arguments and yields a single-precision result, while ordinary equation arithmetic retains double registers
- **AND** custom lines are transformed into clip space before smoothing and expansion

#### Scenario: A fixed display applies video echo, gamma and filters
- **WHEN** a preset uses the fixed display with one or more of these effects
- **THEN** the preview interpolates packed corner colors and accumulates the bounded display passes in order, including any reflected echo
- **AND** the filters operate on the preceding display result without altering feedback

#### Scenario: Duplicate shape rows during diagnostic recovery
- **WHEN** recovery is requested and the same shape field or numbered frame equation appears more than once
- **THEN** the final assignment wins and the warning reports how many earlier rows were discarded

#### Scenario: Fixed circular and rotating strokes
- **WHEN** the fixed renderer draws thin mode 0 or 5 lines
- **THEN** the preview uses single-precision resampling and clip-space joins, closes the circular stroke and applies byte-quantized center shading when requested

### Requirement: Translated feedback precision
The offline mesh preview SHALL preserve single-precision stretch, texture projection and polar-angle boundaries in translated shader pairs. Compatibility functions SHALL depend on numeric inputs and program semantics alone.

#### Scenario: A scalar difference drives a warp
- **WHEN** a warp passes a difference of absolute scalar vector components to length
- **THEN** the generated expression preserves the sign of the difference as in the pinned renderer
- **AND** length on a vector retains vector magnitude semantics

#### Scenario: Polar composite and textured feedback
- **WHEN** a translated pair samples a texture using the angle or draws a textured polygon
- **THEN** the preview rounds angles before quadrant correction and projects the polygon with single-precision trigonometry
- **AND** power and two-argument angle operations in legacy equations retain the reference single-precision argument and result boundaries
- **AND** tone mapping remains opt-in
