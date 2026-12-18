// SPDX-License-Identifier: AGPL-3.0-only
// Photo Gallery. One complete print floats in front of two dim detail crops.
vec3 osBody(vec2 uv, VisualUniforms u) {
    float aspect = u.resolution.x / u.resolution.y;
    vec2 p = motionCentered(uv, u) / (min(1.0, aspect) * shortSideFit(aspect));
    float t = u.time * (0.08 + 0.18 * u.param1);
    float hit = osCalmBeat(u);
    vec3 light = osPalTour(0.76, 25, u);
    vec3 col = light * (0.023 + 0.095 * exp(-dot(p, p)));
    vec2 size = IMGSIZE / max(1.0, max(IMGSIZE.x, IMGSIZE.y));
    for (int i = 0; i < 3; ++i) {
        float side = float(i - 1) * 2.0 + 1.0;
        vec2 q = p;
        vec2 bounds = size * 0.76;
        if (i < 2) {
            q.x -= side * (0.87 + 0.10 * sin(t + side));
            q.y -= side * 0.11;
            q = rot2(-side * 0.095) * q;
            bounds = vec2(0.44, 0.57);
        } else {
            q.y -= 0.035 * sin(t) + 0.018 * u.mid;
            q = rot2(0.032 * cos(t)) * q;
        }
        vec2 crop = i < 2 ? photoCover(q * 0.43 + 0.5 + vec2(side * 0.19, 0.0), vec2(1.0), IMGSIZE)
                          : 0.5 + q * 0.5 / max(bounds, vec2(0.001));
        vec3 art = IMG(clamp(crop, vec2(0.002), vec2(0.998))).rgb;
        vec2 edge = abs(q) - bounds;
        float d = max(edge.x, edge.y);
        float power = i < 2 ? (0.065 + 0.13 * u.param0) * (0.8 + 0.32 * bandAt(u, 0.5 + side * 0.26)) : 0.63;
        col *= 1.0 - 0.8 * exp(-7.0 * max(d, 0.0));
        col = mix(col, art * power, 1.0 - smoothstep(-0.004, 0.004, d));
        col += mix(light, vec3(1.0), 0.45) * (0.12 + u.param2 * 0.42 + 0.32 * hit) *
               (i < 2 ? 0.30 : 1.0) / (1.0 + sq(d * 132.0));
    }
    return col;
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
