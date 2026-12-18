// SPDX-License-Identifier: AGPL-3.0-only
// Helix. Evaluate the two projected rails analytically. Each pixel needs only
// its nearest cross-link, even at the maximum twist and sparkle settings.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = (uv * 2.0 - 1.0) * u.resolution / min(u.resolution.x, u.resolution.y);
    if (u.resolution.x < u.resolution.y) p = vec2(p.y, -p.x);
    p = rot2(0.29) * p;
    float t = u.time * 0.26;
    float hit = osCalmBeat(u);
    float freq = 2.25 + 1.25 * u.param0;
    float a = freq * p.x - t;
    float amp = 0.45 + 0.12 * u.param1 + 0.008 * u.bass;
    p.y -= 0.13 * sin(p.x * 1.38 + t * 0.5);
    float z = cos(a);
    float y = amp * sin(a);
    vec3 cold = osPalTour(0.23, 15, u);
    vec3 hot = osPalTour(0.95, 15, u);
    float grid = p.x * (6.5 + 0.64 * u.mid) - t;
    float x = fract(grid + 0.5) - 0.5;
    float s = bandAt(u, saturate(0.5 + (p.x - x / (6.5 + 0.64 * u.mid)) * 0.29));
    float rung = (1.0 - smoothstep(abs(y), abs(y) + 0.02, abs(p.y))) / (1.0 + sq(13.0 * x));
    vec3 col = mix(cold, hot, saturate(0.5 + 0.45 * p.y / amp)) *
               (0.027 * exp(-sq(1.4 * p.y)) + rung * (0.036 + 0.066 * s));
    for (int j = 0; j < 2; ++j) {
        float signY = float(j * 2 - 1);
        float depth = 0.5 + 0.5 * z * signY;
        float d = abs(p.y - signY * y) * inversesqrt(1.0 + sq(amp * freq * z));
        float wire = 1.0 / (1.0 + sq(d / (0.016 + 0.019 * depth)));
        float bead = exp(-sq(x * 6.2) - sq(d * 18.0));
        vec3 hue = j == 0 ? cold : hot;
        float pulse = 0.55 + 0.45 * cos(3.4 * p.x - 6.283185 * u.beatPhase);
        col *= 1.0 - 0.69 * wire * depth;
        col += hue * (0.32 + 0.70 * depth) * (0.13 / (1.0 + sq(d * 8.0)) + wire * (0.42 + 0.083 * hit));
        col += mix(hue, vec3(1.0), 0.26) * (bead * (0.12 + u.param2 * (0.54 * s + 0.19 * hit * pulse))
              + 0.13 * sq(wire)) * (0.24 + depth);
    }
    return col * (0.82 - 0.39 * smoothstep(1.0, 2.1, abs(p.x)));
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
