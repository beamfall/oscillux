// SPDX-License-Identifier: AGPL-3.0-only
// Relative luminance of an 8-bit sRGB pixel: each channel decoded to linear light, then
// weighted with the BT.709 primaries (0.2126, 0.7152, 0.0722). The flash measures use this
// (beat-lint.mjs, the web limiter, WCAG 2.2); render.mjs reports its luma with it (CORE-0118).
// Self-contained, so render.mjs can pass its source text into the page.
export function relativeLuminance(r, g, b) {
  const lin = c => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
