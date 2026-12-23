// SPDX-License-Identifier: AGPL-3.0-only
// Browser-safe PresentBlock post & bloom helpers shared between Node tooling and
// hosts/web/host.js (no Node built-in imports).

/** Byte offset and size of post0 and post1 in the PresentBlock (after the OverlayUniforms). */
export const PRESENT_POST_OFFSET = 336;
export const PRESENT_POST_SIZE = 32;
/** Texture index of the bloom chain's L0 in the present pass. */
export const PRESENT_BLOOM_TEXTURE = 4;

export const DEFAULT_VISUAL_POST = Object.freeze({ bloomStrength: 0, bloomThreshold: 1, chroma: 0, vignette: 0, grain: 0 });

/**
 * post0 and post1 as 8 floats, for the PresentBlock at PRESENT_POST_OFFSET. bloom multiplies the
 * chain's L0; aberration is the red/blue offset at the corners as a fraction of the distance to
 * the centre; grain the film-grain amplitude (multiplicative, display-linear); dither the
 * triangular dither amplitude in output codes (1 is the full TPDF); frame the integer frame
 * seed (wrapped to 24 bits); vignette the radial edge darkening strength in [0, 1] (`post1.y`).
 * headroom is the display's brightest value in SDR-white units (`post1.z`, read only by the pass
 * compiled with { hdr: true }); 1 or less means no highlight.
 * Under reduced motion grain is 0 (the pass also zeroes it from the packed reducedMotion flag) and
 * so is headroom.
 */
export function presentPost({
  bloom = 0, aberration = 0, grain = 0, dither = 0, frame = 0, vignette = 0, headroom = 0,
  reducedMotion = false,
} = {}) {
  const v = Number.isFinite(vignette) ? Math.min(Math.max(vignette, 0), 1) : 0;
  const h = Number.isFinite(headroom) && !reducedMotion ? Math.min(Math.max(headroom, 0), HDR_MAX_HEADROOM) : 0;
  return new Float32Array([bloom, aberration, reducedMotion ? 0 : grain, dither, frame % 16777216, v, h, 0]);
}

/** The largest headroom the HDR passes take, and the size of their cell target. */
export const HDR_MAX_HEADROOM = 16;
export const HDR_GRID = Object.freeze([32, 18]);
/** Blocks of the demand target per part and axis. */
export const HDR_BLOCKS = 12;
/** The textures of each HDR pass, in unit order. The lists differ: uCells is unit 1 in cells and
 * unit 3 in compose. */
export const HDR_TEXTURES = Object.freeze({
  demand: ['uShown', 'uPresent', 'uHighlight'],
  cells: ['uDemand', 'uCells'],
  compose: ['uShown', 'uPresent', 'uHighlight', 'uCells'],
});

/**
 * The 16-byte HdrBlock (shaders/hdr/): headroom as given to presentPost, seconds since the last
 * presented frame, and the output encoding: 'linear' (extended linear sRGB) or 'srgb' (extended
 * sRGB).
 */
export function hdrBlock({ headroom, seconds, encoding = 'linear', reducedMotion = false }) {
  if (encoding !== 'linear' && encoding !== 'srgb') throw new Error(`hdr: unknown encoding ${encoding}`);
  return new Float32Array([
    presentPost({ headroom, reducedMotion })[6], Number.isFinite(seconds) ? seconds : 0, encoding === 'srgb' ? 1 : 0, 0,
  ]);
}

/**
 * Pack `PresentBlock` post words and per-visual bloom threshold from a visual's manifest/catalog
 * `post` object (`bloomStrength`, `bloomThreshold`, `chroma`, `vignette`, `grain`).
 */
export function presentPostFromVisual(post, { dither = 1, frame = 0, headroom = 0, reducedMotion = false } = {}) {
  const src = post && typeof post === 'object' ? post : DEFAULT_VISUAL_POST;
  const threshold = Number.isFinite(src.bloomThreshold)
    ? Math.min(Math.max(src.bloomThreshold, 0), 4)
    : DEFAULT_VISUAL_POST.bloomThreshold;
  return {
    post: presentPost({
      bloom: src.bloomStrength ?? DEFAULT_VISUAL_POST.bloomStrength,
      aberration: src.chroma ?? DEFAULT_VISUAL_POST.chroma,
      grain: src.grain ?? DEFAULT_VISUAL_POST.grain,
      vignette: src.vignette ?? DEFAULT_VISUAL_POST.vignette,
      dither,
      frame,
      headroom,
      reducedMotion,
    }),
    bloomThreshold: threshold,
  };
}

/** The visual's trail decay a host uploads: 0 under reduced motion. */
export const presentTrailDecay = (trailDecay, reducedMotion) => (reducedMotion ? 0 : trailDecay);

export const BLOOM_STAGES = Object.freeze(['prefilter', 'down', 'up']);
/** BloomBlock: vec4 bloom0 (1 / source size, threshold, knee), vec4 bloom1 (eased switch
 * progress, up-sample radius in source texels, 0, 0). */
export const BLOOM_BLOCK_SIZE = 32;
export const BLOOM_LEVELS = 5;
export const PRESENT_BLOOM_DEFAULTS = Object.freeze({ threshold: 1.0, knee: 0.5, radius: 1.0 });

/**
 * Pack the 32-byte BloomBlock (`bloom0`, `bloom1`) for a source size and optional per-visual
 * threshold (`[0, 4]`) and knee (`>= 1e-4`).
 */
export function presentBloom(srcWidth, srcHeight, {
  threshold = PRESENT_BLOOM_DEFAULTS.threshold,
  knee = PRESENT_BLOOM_DEFAULTS.knee,
  progress = 1,
  radius = PRESENT_BLOOM_DEFAULTS.radius,
} = {}) {
  if (!(srcWidth > 0 && srcHeight > 0)) throw new Error('presentBloom: source dimensions must be positive');
  const t = Number.isFinite(threshold) ? Math.min(Math.max(threshold, 0), 4) : PRESENT_BLOOM_DEFAULTS.threshold;
  const k = Number.isFinite(knee) ? Math.max(knee, 1e-4) : PRESENT_BLOOM_DEFAULTS.knee;
  return new Float32Array([1 / srcWidth, 1 / srcHeight, t, k, progress, radius, 0, 0]);
}

/** Size of bloom level k (0 = L0 at half size) for a width by height output. */
export function bloomLevelSize(width, height, level) {
  const d = 2 ** (level + 1);
  return [Math.max(1, Math.ceil(width / d)), Math.max(1, Math.ceil(height / d))];
}

/**
 * The present pass graph: five rgba16f levels (linear filter, clamp to edge) and the passes in
 * order. A host runs the passes as listed, each a full-target triangle; "add" blends ONE, ONE
 * onto what the level holds, "replace" overwrites it. bloom0.xy is the reciprocal size of the
 * pass's source, so it follows from the sizes. The graph is outside the v1 pass-list grammar
 * (conformance/passes): the bloom passes read BloomBlock, not VisualUniforms, and the present
 * pass writes two colour targets and reads the history.
 */
export const PRESENT_BLOOM_GRAPH = Object.freeze({
  targets: Object.freeze(Array.from({ length: BLOOM_LEVELS }, (_, k) => Object.freeze({
    id: `L${k}`, scale: 1 / 2 ** (k + 1), format: 'rgba16f', filter: 'linear', wrap: 'clamp',
  }))),
  passes: Object.freeze([
    Object.freeze({ id: 'prefilter', stage: 'prefilter', inputs: Object.freeze({ src: 'incoming', srcB: 'outgoing' }), output: 'L0', blend: 'replace' }),
    ...[1, 2, 3, 4].map(k => Object.freeze({ id: `down${k}`, stage: 'down', inputs: Object.freeze({ src: `L${k - 1}` }), output: `L${k}`, blend: 'replace' })),
    ...[3, 2, 1, 0].map(k => Object.freeze({ id: `up${k}`, stage: 'up', inputs: Object.freeze({ src: `L${k + 1}` }), output: `L${k}`, blend: 'add' })),
    Object.freeze({ id: 'present', stage: 'present', inputs: Object.freeze({ incoming: 'incoming', outgoing: 'outgoing', history: 'history', bloom: 'L0' }), output: 'screen', blend: 'replace' }),
  ]),
});
