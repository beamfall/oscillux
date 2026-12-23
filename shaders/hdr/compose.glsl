// SPDX-License-Identifier: AGPL-3.0-only
// The last pass on an HDR display: the limiter's output plus the bounded highlight, in float with
// 1.0 at SDR white. Where the highlight is zero the colour is the limiter's output.

float hdrScale(ivec2 c) { return HDR_FETCH(uCells, clamp(c, ivec2(0), HDR_GRID - 1)).b; }

void main() {
    vec4 shown = HDR_TEX(uShown, vUV);
    vec3 s = hdrDecode(shown.rgb), p = hdrDecode(HDR_TEX(uPresent, vUV).rgb);
    vec3 add = hdrHighlight(s, p, HDR_TEX(uHighlight, vUV).r, hu.hdr0.x);
    if (add.r + add.g + add.b > 0.0) {
        // The same bilinear weights as in cells.glsl.
        vec2 g = clamp(vUV * vec2(HDR_GRID) - 0.5, vec2(0.0), vec2(HDR_GRID - 1));
        ivec2 c = ivec2(floor(g));
        vec2 f = g - vec2(c);
        add *= mix(mix(hdrScale(c), hdrScale(c + ivec2(1, 0)), f.x),
            mix(hdrScale(c + ivec2(0, 1)), hdrScale(c + ivec2(1, 1)), f.x), f.y);
    }
    vec3 o = s + add;
    if (hu.hdr0.z > 0.5) {
        o = mix(1.055 * pow(max(o, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, o * 12.92,
            lessThanEqual(o, vec3(0.0031308)));
    }
    oColor = vec4(o, shown.a);
}
