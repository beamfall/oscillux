// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the HDR passes, which run after the flash limiter and add the present pass's
// highlight (OSCILLUX_PRESENT_HDR) back on displays brighter than SDR white. README.md here
// gives the pass order and bindings; tools/shader/hdr.mjs wraps the passes and
// tools/shader/hdr-model.mjs models them.
//
// The wrapper declares hu.hdr0 = (headroom, seconds since the last frame, encoding, 0) with
// encoding 0 for extended linear sRGB and 1 for extended sRGB, and HDR_TEX, HDR_FETCH and
// HDR_SIZE.

const vec3 HDR_LUMA = vec3(0.2126, 0.7152, 0.0722);
const ivec2 HDR_GRID = ivec2(32, 18);
const int HDR_BLOCKS = 12;  // of the demand target, per part and axis; even

float hdrLuma(vec3 c) { return dot(c, HDR_LUMA); }

vec3 hdrDecode(vec3 e) {
    return mix(pow((e + 0.055) / 1.055, vec3(2.4)), e / 12.92, lessThanEqual(e, vec3(0.04045)));
}

// The highlight's colour: the hue of the shown pixel s at luminance e, dimmed by as much as the
// limiter dimmed the presented pixel p, and scaled down where a channel would pass the headroom.
vec3 hdrHighlight(vec3 s, vec3 p, float e, float headroom) {
    if (e <= 0.0) return vec3(0.0);
    float ps = max(hdrLuma(p), 0.02);
    vec3 add = s / max(ps, hdrLuma(s)) * e;
    float top = max(s.r, max(s.g, s.b)), rise = max(add.r, max(add.g, add.b));
    return add * clamp((headroom - top) / max(rise, 1e-6), 0.0, 1.0);
}
