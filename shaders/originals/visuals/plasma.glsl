// SPDX-License-Identifier: AGPL-3.0-only
// Plasma. Fold a translucent ribbon back on itself, with a fine hot selvedge.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = motionCentered(uv, u);
    float t = u.time * 0.32;
    float hit = osCalmBeat(u);
    float x = p.x * (0.87 + 0.6 * u.param0);
    float fold = sin(2.3 * x + 0.8 * sin(3.5 * p.y + t) + t);
    float bend = 0.27 * sin(x * 1.5 - t) + (0.22 + 0.029 * hit) * fold;
    float flow = fbm(vec2(1.1 * x - t, p.y * 2.1 + 0.42 * fold));
    float y = p.y - bend + (flow - 0.5) * (0.13 + 0.28 * u.param1);
    float w = 0.16 + 0.09 * cos(x * 2.5 - t) + 0.025 * u.bass;
    vec3 cool = osPalTour(0.23, 4, u);
    vec3 fire = osPalTour(0.63, 4, u);
    vec3 pearl = osPalTour(0.91, 4, u);
    vec3 col = mix(cool, fire, flow) * (0.07 + 0.12 / (1.0 + sq(2.2 * y)));
    for (int i = 0; i < 4; ++i) {
        float k = float(i) / 3.0;
        float dy = y + w * (2.0 * k - 1.0) * cos(1.35 * x + t + k * flow);
        float silk = 1.0 / (1.0 + sq(dy * 10.0));
        float filament = 1.0 / (1.0 + sq(dy * (54.0 + 30.0 * k)));
        col += mix(fire, cool, k) * silk * (0.19 + 0.11 * u.mid);
        col += mix(fire, pearl, k) * filament * (0.13 + u.param2 * (0.21 + 0.37 * u.treble) + 0.08 * hit);
    }
    return col / (1.0 + 0.29 * col);
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
