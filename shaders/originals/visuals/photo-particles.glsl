// SPDX-License-Identifier: AGPL-3.0-only
// Photo Particles. A wandering seam sheds flecks of the photograph into air.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = centered(uv, u.resolution);
    float t = u.time * 0.26;
    float hit = osCalmBeat(u);
    float seam = uv.x - 0.68 + 0.092 * sin(3.3 * p.y + t) + 0.047 * sin(p.y * 7.0 - t);
    seam += 0.078 * (vnoise(4.2 * p + t) - 0.5) + hit * 0.024;
    float fade = smoothstep(-0.13, 0.21, seam);
    vec3 art = IMG(photoCover(uv, u.resolution, IMGSIZE)).rgb;
    vec3 light = osPalTour(0.80, 25, u);
    vec3 col = art * (0.51 - 0.45 * fade) * (0.63 + 0.37 * smoothstep(0.05, 0.54, uv.y));
    col += mix(art, light, 0.51) * (0.10 + 0.09 * hit) / (1.0 + sq(seam * 23.0));
    for (int i = 0; i < 3; ++i) {
        float k = float(i);
        vec2 field = rot2(k * 1.93) * (p * (8.0 + k * 6.0) - t * vec2(1.6 + u.param1, 0.72 + k));
        vec2 cell = floor(field);
        vec2 h = hash22(cell);
        vec2 d = fract(field) - (0.22 + 0.56 * h);
        float radius = 0.027 + sq(h.x) * (0.05 + 0.103 * u.param0);
        float speck = 1.0 - smoothstep(radius * 0.52, radius + 0.04, length(d));
        vec2 source = uv - vec2(0.15 + 0.2 * u.param1 * h.y, 0.07 * h.x);
        vec3 dye = IMG(photoCover(clamp(source, vec2(0.0), vec2(1.0)), u.resolution, IMGSIZE)).rgb;
        col += mix(dye, light, u.param2 * h.y) * speck * smoothstep(-0.12, 0.08, seam)
               * (0.51 + 0.38 * hit + 0.46 * bandAt(u, 0.25 + k * 0.26));
    }
    return col;
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
