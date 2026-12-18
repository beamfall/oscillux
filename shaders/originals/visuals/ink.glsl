// SPDX-License-Identifier: AGPL-3.0-only
// Ink. Two opposed plumes roll into mushroom caps. Advection changes only
// the suspended dye, so a long passage cannot accumulate the water light.
vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = centered(uv, u.resolution);
    float t = u.time * (0.11 + 0.18 * u.param0);
    float hit = osCalmBeat(u);
    float charge = saturate(u.onset) * osBeatGate(u);
    float flow = fbm(1.8 * p + vec2(0.12 * t, t));
    vec2 curl = vec2(sin(p.y * 4.0 + t) + 2.0 * flow - 1.0, -0.8 - u.param2);
    vec2 src = uv - curl * vec2(u.resolution.y / u.resolution.x, 1.0) * min(u.dt, 0.08) * 0.052;
    // A narrow backlight catches the suspended ink on impact. Keep the
    // fast change in the water, separate from the slowly advected pigment.
    float light = exp(-sq(p.y * 1.24) - sq((abs(p.x) - 0.96) * 1.41));
    vec3 water = vec3(0.002, 0.009, 0.022) + vec3(0.002, 0.004, 0.008) * (light * hit);
    vec3 old = max(PREV(clamp(src, vec2(0.0), vec2(1.0))).rgb - water, vec3(0.0));
    vec3 dye = vec3(0.0);
    for (int i = 0; i < 2; ++i) {
        float k = float(i);
        float side = 2.0 * k - 1.0;
        vec2 q = p - vec2(side * (0.32 + 0.12 * sin(t + k)), 0.12 - k * 0.34);
        q.x += 0.14 * sin(4.2 * q.y + t + k * 4.0);
        q.y += 0.10 * sin(t * 1.4 + k) - 0.035 * u.param2 * u.level;
        q += (flow - 0.5) * vec2(0.29, 0.52);
        float r = length(q * vec2(0.8, 1.1));
        q = rot2(side * (1.3 + 0.015 * charge) * exp(-sq(2.3 * r))) * q;
        float swirl = fbm(q * 4.1 + vec2(k * 7.0, t * 0.76));
        float edge = r - (0.23 + 0.055 * k + 0.14 * swirl + 0.002 * hit);
        float cap = exp(-sq(edge * 8.0)) * smoothstep(-0.29, 0.04, q.y);
        float stem = exp(-sq(q.x * 6.0)) * (1.0 - smoothstep(-0.55, 0.23, q.y));
        vec3 hue = osPalTour(i == 0 ? 0.965 : 0.70 + 0.021 * u.spectralCentroid, 2, u);
        float silk = 0.28 + 0.72 * sq(sin(7.0 * swirl + 9.0 * edge));
        dye += hue * (0.21 * exp(-sq(2.2 * r)) + (cap + 0.48 * stem) * silk)
               * (0.22 + 0.31 * u.param1 + 0.11 * u.mid + 0.010 * hit);
    }
    return water + max(dye, old * exp(-2.2 * max(u.dt, 0.0)));
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
