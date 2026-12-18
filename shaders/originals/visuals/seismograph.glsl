// SPDX-License-Identifier: AGPL-3.0-only
// Seismograph. Three recording pens, from high frequencies down to bass.
// Write only the freshly exposed strip. The reference marks and live pen lights
// stay outside the sampled history so they never accumulate in the trace.
vec3 osBody(vec2 uv, VisualUniforms u) {
    float row = min(2.0, floor(uv.y * 3.0));
    float y = uv.y * 3.0 - row - 0.5;
    // Use contiguous lanes of packed bins instead of dynamically indexing
    // the whole uniform array once per bin.
    vec4 low = u.spectrum[0] + u.spectrum[1] + u.spectrum[2] + u.spectrum[3];
    vec4 mid = u.spectrum[4] + u.spectrum[5] + u.spectrum[6] + u.spectrum[7] + u.spectrum[8] + u.spectrum[9];
    vec4 high = u.spectrum[10] + u.spectrum[11] + u.spectrum[12] + u.spectrum[13] + u.spectrum[14] + u.spectrum[15];
    float level = dot(row < 1.0 ? high / 24.0 : row < 2.0 ? mid / 24.0 : low / 16.0, vec4(1.0));
    float speed = 0.13 + 0.29 * u.param0;
    float dx = speed * clamp(u.dt, 0.0, 0.25);
    // Align the history boundary to a pixel edge. At high refresh rates
    // the paper can travel less than one pixel per frame. Always write the
    // pen column but transport the recording by the true subpixel distance.
    float pixelWidth = 1.0 / u.resolution.x;
    float head = floor(0.88 * u.resolution.x) * pixelWidth;
    float age = head - uv.x;
    float dy = y - 0.20 + saturate(level * (0.85 + u.param1)) * 0.51;
    float width = max(0.014, 2.4 / u.resolution.y);
    vec3 ink = osPalTour(0.91 - 0.27 * row, 4, u);
    vec3 paper = vec3(0.004, 0.009, 0.022);
    vec3 history = PREV(vec2(min(head - 0.5 * pixelWidth, uv.x + dx), uv.y)).rgb;
    float mark = exp(-sq(dy / width)) + u.param2 * 0.39 / (1.0 + sq(dy * 14.0));
    vec3 fresh = paper + ink * (0.34 + 0.49 * level) * mark;
    vec3 trace = age < max(pixelWidth, dx) ? fresh : max(history, paper);
    if (age < 0.0) {
        float meter = 1.0 - smoothstep(0.008, 0.013, abs(y - 0.20));
        trace = paper + ink * meter * 0.16;
        // Five rows of three bits spell H, M and L on the stationary margin.
        ivec2 cell = ivec2(floor((vec2(uv.x, y) - vec2(0.931, -0.13)) / vec2(0.012, 0.052)));
        if (cell.x >= 0 && cell.x < 3 && cell.y >= 0 && cell.y < 5) {
            int glyph = row < 1.0 ? 23533 : row < 2.0 ? 23549 : 29257;
            if (((glyph >> (cell.x + 3 * cell.y)) & 1) != 0) trace += ink * 0.44;
        }
    }
    float hit = osCalmBeat(u);
    vec2 v = vec2(age * u.resolution.x / u.resolution.y, dy / 3.0);
    float pointLight = exp(-dot(v, v) * 290.0);
    // The light sits past the history boundary. No pulse is fed back.
    if (age < 0.0) trace += ink * pointLight * (0.27 + 0.42 * hit);
    float rule = 1.0 - smoothstep(0.001, 0.009, abs(y - 0.20));
    return max(trace, paper + ink * 0.033 * rule);
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
