// SPDX-License-Identifier: AGPL-3.0-only
// Photo Curtain. Broad silk folds gather to the sides of the photograph.
vec3 osBody(vec2 uv, VisualUniforms u) {
    float t = u.time * (0.12 + u.param1 * 0.23);
    float aspect = u.resolution.x / u.resolution.y;
    float x = motionCentered(uv, u).x / (aspect * shortSideFit(aspect));
    float edge = smoothstep(0.24, 0.97, abs(x));
    float f = x * (6.0 + 5.0 * u.param0) + 0.8 * sin(3.4 * x + t) + 0.62 * sin(t + uv.y * 3.1);
    float fold = sin(f) + 0.31 * sin(f * 2.37 + t);
    float roll = 0.5 + 0.5 * cos(f + 0.49 * fold);
    float note = bandAt(u, abs(x));
    vec2 sampleUV = uv + edge * vec2(fold * (0.038 + 0.018 * note), (roll - 0.5) * 0.07);
    vec3 art = IMG(photoCover(clamp(sampleUV, vec2(0.0), vec2(1.0)), u.resolution, IMGSIZE)).rgb;
    float satin = sq(roll) * (0.055 + 0.051 * osCalmBeat(u) + 0.043 * note);
    vec3 pearl = mix(osPalTour(0.81, 3, u), art, 0.37);
    float shade = 0.69 + 0.31 * smoothstep(0.04, 0.54, uv.y);
    return shade * art * (0.48 - edge * (0.25 + 0.18 * u.param2) * (1.0 - 0.66 * roll)) + edge * pearl * satin;
}

vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
