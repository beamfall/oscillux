// SPDX-License-Identifier: AGPL-3.0-only
// Drift. A pendant lens over the cover, with a pool of reflected light below.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = (uv * 2.0 - 1.0) * u.resolution / min(u.resolution.x, u.resolution.y);
    float t = u.time * (0.12 + 0.34 * u.param0);
    float hit = osCalmBeat(u);
    vec2 q = p - vec2(0.10 * sin(t), 0.065 * cos(t * 2.0));
    float r = length(q);
    vec2 n = q / max(0.001, r);
    float wave = n.x * n.y * sin(t) + (sq(n.x) - sq(n.y)) * cos(t);
    float radius = 0.72 + (0.026 + 0.029 * hit * u.param1) * wave + 0.018 * u.param1 * hit;
    float d = r - radius;
    float thick = sqrt(saturate(1.0 - sq(r / radius)));
    vec2 glass = q * (0.66 - 0.23 * thick);
    vec2 crop = photoCover(glass + 0.5, vec2(1.0), IMGSIZE);
    vec3 art = IMG(clamp(crop, vec2(0.002), vec2(0.998))).rgb;
    vec3 base = IMG(photoCover(uv, u.resolution, IMGSIZE)).rgb;
    vec3 ice = osPalCalm(0.78, 9, u);
    vec3 blue = osPalCalm(0.37, 9, u);
    vec3 col = base * 0.053 + blue * (0.016 + 0.075 * exp(-3.0 * abs(d)));
    vec3 core = mix(blue * 0.24, art * (0.46 + 0.10 * u.level), 0.32 + 0.66 * thick);
    col = mix(col, core, 1.0 - smoothstep(-0.006, 0.006, d));
    float spec = safePow(saturate(dot(n, vec2(-0.62, -0.785))), 12.0);
    float beam = safePow(saturate(dot(n, vec2(0.47, 0.883))), 6.0);
    col += ice * (0.21 + beam + 0.24 * hit) / (1.0 + sq(38.0 * d));
    col += mix(ice, vec3(1.0), 0.65) * spec / (1.0 + sq(54.0 * (d + 0.057)));
    col += blue * (0.14 + u.param2 * u.treble) / (1.0 + sq(90.0 * (d - 0.029)));
    for (int i = 0; i < 7; ++i) {
        float k = float(i);
        vec2 b = vec2(cos(k * 2.4 + t * 0.23), sin(k * 2.4 + t * 0.23));
        vec2 v = (q - b * (0.94 + 0.18 * sin(k + t))) / (0.029 + 0.047 * sq(cos(k * 8.0)));
        col += ice * (0.18 / (1.0 + sq(5.0 * (length(v) - 1.0)))
                    + 0.55 * exp(-14.0 * dot(v + 0.42, v + 0.42)));
    }
    return col;
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
