// SPDX-License-Identifier: AGPL-3.0-only
// Lens. A moving mass refracts a stellar stream. The finite core transmits
// the stars behind it, without an opaque disc or a singularity at the focus.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = (uv * 2.0 - 1.0) * u.resolution / min(u.resolution.x, u.resolution.y);
    float t = u.time * 0.15;
    float hit = osCalmBeat(u);
    vec2 focus = vec2(0.28 * sin(t), 0.17 * cos(t * 2.0));
    vec2 q = p - focus;
    float r2 = dot(q, q);
    float mass = 0.16 + 0.16 * u.param0 + 0.018 * u.bass + 0.006 * hit;
    float bend = mass / (r2 + 0.062 + 0.04 * (1.0 - u.param1));
    vec2 ray = rot2(-0.44 + 0.09 * u.mid) * (p - q * bend);
    ray.x += t * 0.41;
    float cloud = fbm(ray * vec2(1.8, 3.5) + 9.0);
    float stream = ray.y - 0.15 * sin(ray.x * 1.7 + t) + 0.22 * (cloud - 0.5);
    vec3 indigo = osPalCalm(0.83, 1, u);
    vec3 ember = osPalCalm(0.28, 1, u);
    vec3 tint = mix(indigo, ember, smoothstep(-0.28, 0.13, stream + 0.22 * (cloud - 0.5)));
    vec3 col = indigo * 0.015 + tint * (0.35 + u.param2) * sq(cloud) / (1.0 + sq(stream * 4.5));
    col += tint * (0.16 + 0.061 * hit) / (1.0 + sq(stream * 35.0));
    for (int i = 0; i < 3; ++i) {
        float k = float(i);
        vec2 field = ray * (8.0 + k * 11.0) + k * 3.72;
        vec2 seed = hash22(floor(field));
        vec2 offset = fract(field) - (0.2 + seed * 0.6);
        float dist = dot(offset, offset);
        float light = sq(seed.x) * (0.74 + 0.31 * u.treble);
        col += mix(tint, vec3(1.0), seed.y) * light * (exp(-dist * 790.0) + 0.14 * exp(-dist * 102.0));
    }
    return col / (1.0 + 0.13 * dot(p, p));
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
