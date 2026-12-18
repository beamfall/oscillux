// SPDX-License-Identifier: AGPL-3.0-only
// Aurora.
// A slow glide down a mountain lake at night under a sky-filling aurora. The
// curtains are a stack of thin luminous sheets, folded by a drifting warp,
// striated by vertical rays, hot at their lower rim and fading violet toward
// the top. Snow on the valley walls takes the curtains' light, and the calm
// lake mirrors the whole sky with a soft ripple. The camera rises and settles
// over a long, eased cycle; its speed follows the shared beat profile, gently.
// Audio drives the light and the curtain shape only: each band of the
// spectrum sets how far its rays reach up the sheet, the bass ripples the
// folds and warms the rim a little, each beat sends a violet front climbing
// every curtain, and the treble sparks the rim and the stars. The overall
// light follows the level rather than the kick, and the curtains drift and
// shimmer slowly, so no large area flashes. The palette never shifts with the
// beat or the timbre, and under the vivid palette tour the colours change hue
// but keep their brightness.
// param0 = Curtains (fold count) ; param1 = Sway (warp and drift) ; param2 = Altitude (curtain height)

// Spectrum at eight stops, read once per frame and blended locally.
float auSpec(float x, vec4 sa, vec4 sb) {
    float k = saturate(x) * 7.0;
    vec4 i0 = vec4(0.0, 1.0, 2.0, 3.0);
    return dot(max(1.0 - abs(vec4(k) - i0), 0.0), sa) + dot(max(1.0 - abs(vec4(k) - i0 - 4.0), 0.0), sb);
}

// The palette read without osPalVisual's per-beat and spectral-centroid hue
// nudge (common.glsl), and with its brightness evened out, so the sky never
// shifts colour with the beat or the timbre and the vivid palette tour's
// cross-fades change hue, not brightness (manifest mode has no nudge or tour).
vec3 auPalStill(float t, VisualUniforms u) {
    if (u.palette.x >= 0.0) return palVisual(t, u);
    vec3 c = palVisual(t - 0.015 * u.beatPhase - 0.08 * u.spectralCentroid, u);
    return c * pow(0.3 / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.02), 0.75);
}

float auPath(float z) { return 24.0 * sin(z * 0.0085) + 11.0 * sin(z * 0.021 + 1.7); }

// Crags: fine ridged octaves cut gullies and ledges into the slopes. The
// first is part of the marched shape; the second only shades.
float auCrag(vec2 p, float fine) {
    // stretched across the valley, so ribs and gullies run down the walls
    vec2 q = p * vec2(0.045, 0.16) + vec2(1.9, 4.2);
    q.y += 0.9 * sin(p.x * 0.06 + p.y * 0.023);
    float n1 = 1.0 - abs(2.0 * vnoise(q) - 1.0);
    float c = 5.5 * n1 * n1;
    if (fine > 0.0) {
        vec2 q2 = p * vec2(0.09, 0.42) + vec2(7.3, 2.6);
        float n2 = 1.0 - abs(2.0 * vnoise(q2) - 1.0);
        c += fine * 2.2 * n2 * n2 * (0.4 + n1);
        // a third, sharper octave of chutes and broken ledges, shading only
        vec2 q3 = p * vec2(0.23, 0.95) + vec2(2.1, 9.4) + 0.6 * vec2(n2, n1);
        float n3 = 1.0 - abs(2.0 * vnoise(q3) - 1.0);
        c += fine * 0.9 * n3 * n3 * n3 * (0.3 + n2);
    }
    return c;
}

// Valley walls rise beyond the lake shore into ridged, snow-capped peaks.
// The march and the normal stencil must agree on the same ridges. The
// fifth octave and the crags only contribute to shading. Keep the first
// four octaves explicit because this is the inner loop of both marches.
float auHeight(vec2 p, float dx, int oct, float fine) {
    if (dx <= 30.0) return -4.0;
    vec2 q = p * 0.010 + vec2(3.7, 1.3);
    float n0 = sq(1.0 - abs(2.0 * vnoise(q) - 1.0));
    q = FBM_OCTAVE * q;
    float n1 = sq(1.0 - abs(2.0 * vnoise(q) - 1.0));
    float r = n0 + 0.52 * n1 * saturate(n0 * 1.7);
    if (oct > 2) {
        q = FBM_OCTAVE * q;
        float n2 = sq(1.0 - abs(2.0 * vnoise(q) - 1.0));
        r += 0.2704 * n2 * saturate(n1 * 1.7);
        if (oct > 3) {
            q = FBM_OCTAVE * q;
            float n3 = sq(1.0 - abs(2.0 * vnoise(q) - 1.0));
            r += 0.140608 * n3 * saturate(n2 * 1.7);
            if (oct > 4) {
                float n4 = sq(1.0 - abs(2.0 * vnoise(FBM_OCTAVE * q) - 1.0));
                r += 0.07311616 * n4 * saturate(n3 * 1.7);
            }
        }
    }
    float wall = min(max(dx - 50.0, 0.0) * 0.42, 30.0);
    float crag = dx > 40.0 && fine >= 0.0 ? auCrag(p, fine) * smoothstep(40.0, 70.0, dx) : 0.0;
    return osSmin(wall - 4.0 + r * 52.0 * smoothstep(30.0, 110.0, dx) + crag, 70.0, 6.0);
}

float auTerrainBase(vec2 p, int oct, float fine) {
    return auHeight(p, abs(p.x - auPath(p.y)), oct, fine);
}

float auMarch(vec3 ro, vec3 rd, float tmax, int n, int oct) {
    // The lake extends at least 39 units to either side (the ridge sum
    // is below 1.931, hence the height there is still below zero).
    // The centre line has slope at most 0.435.
    float slope = max(abs(rd.x) + 0.435 * abs(rd.z), 1e-5);
    float bank = max(0.0, 39.0 - abs(ro.x - auPath(ro.z))) / slope;
    if (bank > tmax || (rd.y > 0.0 && ro.y + rd.y * bank > 72.0)) return -1.0;
    float t = max(0.5, bank);
    // Bound the crest using all four marching octaves at full strength.
    // The envelope's maximum slope is 0.42 + 102 * 1.5 / 80.
    float closeRate = 2.34 * slope - rd.y;
    float tPrev = t;
    bool hit = false;
    float nearGap = 0.0, farGap = 0.0;
    for (int i = 0; i < 35; i++) {
        if (i >= n) break;
        vec3 p = ro + rd * t;
        // above every peak and climbing: nothing left to hit
        if (p.y > 72.0 && rd.y > 0.0) break;
        float dx = abs(p.x - auPath(p.z));
        float edge = smoothstep(30.0, 110.0, dx);
        float top = min(max(dx - 50.0, 0.0) * 0.42, 30.0) - 4.0 + 102.0 * edge;
        if (p.y > top + 2.0) {
            if (closeRate <= 0.0) break;
            nearGap = p.y - top;
            tPrev = t;
            t += max((p.y - top) / closeRate, (39.0 - dx) / slope);
            if (t > tmax) break;
            continue;
        }
        float dh = p.y - auHeight(p.xz, dx, oct, -1.0);
        if (dh < 0.003 * t) { hit = true; farGap = dh; break; }
        nearGap = dh;
        tPrev = t;
        float open = (39.0 - dx) / slope;
        t += max(max(dh * 0.92, open), 0.09 + 0.022 * t);
        if (t > tmax) break;
    }
    if (!hit) return -1.0;
    // Bisect a bracketed hit, then interpolate the residual instead
    // of paying for another complete height evaluation.
    if (farGap >= 0.0) return t;
    for (int i = 0; i < 2; i++) {
        float tm = 0.5 * (t + tPrev);
        vec3 p = ro + rd * tm;
        float gap = p.y - auTerrainBase(p.xz, oct, -1.0);
        if (gap < 0.0) { t = tm; farGap = gap; }
        else { tPrev = tm; nearGap = gap; }
    }
    t = mix(tPrev, t, nearGap / max(nearGap - farGap, 1e-5));
    return t;
}

// Curtain sheet density at a ground position for the normalised height hn,
// given the pixel's fold warp w. Writes the along-fold coordinate and the
// rim proximity.
float auCurtain(vec2 xz, float hn, float flow, vec2 w, float folds, float sway, vec4 sa, vec4 sb, float shim,
                float kick, out float along, out float rim) {
    vec2 q = xz * (0.0045 * folds) + (w - 0.5) * 2.6 * sway;
    along = q.x;
    // ripples run along the folds, quick enough to read second by second;
    // the bass deepens them
    q.y += (0.05 + 0.12 * kick) * sin(q.x * 3.1 - shim * 1.7) + 0.03 * sin(q.x * 7.3 + shim * 2.3);
    float n = vnoise(q * vec2(0.7, 2.2) + vec2(0.0, flow * 0.012));
    float ridge = 1.0 - abs(2.0 * n - 1.0);
    float sheet = ridge * ridge;
    sheet *= sheet;
    sheet *= sheet;                       // ridge^8: a thin folded sheet
    // the lower rim undulates along the fold
    float hl = hn - 0.24 * w.y - 0.05 * sin(along * 2.3 + flow * 0.05);
    rim = exp(-hl * hl * 900.0);
    // the rays reach up by the spectrum, which repeats along every fold, so
    // the curtains draw the music across the sky as rays of light
    if (sheet < 0.001 || hl < -0.015) return 0.0;
    float bnd = auSpec(abs(fract(along * 0.16) * 2.0 - 1.0), sa, sb);
    float reach = 0.75 + 0.35 * bnd;
    float vert = smoothstep(-0.015, 0.02, hl) * exp(-max(hl, 0.0) * 2.4 / reach);
    // vertical rays: the same striation at every height, shimmering
    float rays = vnoise(vec2(along * 36.0, flow * 0.08 + shim));
    rays = 0.15 + 1.1 * rays * rays;
    return sheet * vert * rays;
}

vec2 auWarp(vec2 xz, float flow, float folds) {
    vec2 q = xz * (0.0027 * folds);
    return vec2(vnoise(q + vec2(flow * 0.045, 1.3)),
                vnoise(q + vec2(5.2, 7.7) - vec2(0.0, flow * 0.035)));
}

vec3 auAurora(vec3 ro, vec3 rd, VisualUniforms u, float flow, int n, float dither, float energy, vec4 sa, vec4 sb,
              float shim, float rush) {
    if (rd.y <= 0.0) return vec3(0.0);
    float folds = mix(0.7, 1.6, u.param0);
    float sway = mix(0.4, 1.2, u.param1);
    float span = mix(45.0, 120.0, u.param2);
    float rdy = max(rd.y, 0.035);
    // one fold warp per pixel, taken at the rim height
    vec2 w = auWarp(ro.xz + rd.xz * ((60.0 - ro.y) / rdy), flow, folds);
    vec3 acc = vec3(0.0);
    float beat = u.bassImpact;
    float bc = floor(mod(u.beatCount, 64.0)) + saturate(u.beatPhase);
    vec3 fringe = peakWhite(auPalStill(0.97, u), 0.18 + 0.22 * u.onset) * (1.0 + 0.12 * u.level + 0.25 * u.beat);
    // green rim to violet crown: three palette reads per pixel, not per layer
    vec3 cLow = auPalStill(0.72, u);
    vec3 cMid = auPalStill(0.47, u);
    vec3 cTop = auPalStill(0.02, u);
    float bp = saturate(u.beatPhase);
    float front = 1.15 * safePow(bp, 0.7);
    float bAmp = 0.15 * smoothstep(0.0, 0.2, bp) * (1.0 - bp) + 0.12 * u.beat;
    for (int i = 0; i < 12; i++) {
        if (i >= n) break;
        float hn = (float(i) + dither) / float(n);
        float h = 55.0 + span * hn * hn;      // layers bunch at the rim
        float t = (h - ro.y) / rdy;
        vec2 xz = ro.xz + rd.xz * t;
        float along, rim;
        float d = auCurtain(xz, hn, flow, w, folds, sway, sa, sb, shim, 0.4 * u.level + 0.65 * u.beat, along, rim);
        if (d < 0.002) continue;
        float fade = exp(-t * 0.0016);
        // beats run as pulses along the folds
        float pd = fract(along * 0.12 - bc * 0.25) - 0.5;
        float pulse = exp(-pd * pd * 60.0);
        float hs = sqrt(hn);
        // each beat sends a bright front climbing the curtains from the rim
        float fd = hs - front;
        float climb = exp(-fd * fd * 45.0) * bAmp;
        float lit = (0.8 + 0.3 * energy) * (1.0 + 0.15 * pulse + 0.08 * u.beat) * (1.0 + 1.5 * hn);
        vec3 c = mix(mix(cLow, cMid, saturate(hs * 2.2)), cTop, saturate(hs * 1.6 - 0.6));
        c = mix(c, atLuma(cTop, max(luma(c), 1e-4)), 0.45 * beat);
        // hot magenta-white lower fringe, heated by the bass
        c += fringe * rim;
        // the climbing front glows in the crown colour, so every beat runs a
        // violet wave up through the green
        c += cTop * climb * 0.8;
        acc += c * d * lit * fade;
    }
    // looking straight up through the sheets saturates; ease it
    return acc * (2.4 / float(n)) / (1.0 + 1.6 * rd.y * rd.y);
}

vec3 auSky(vec3 ro, vec3 rd, VisualUniforms u, float flow, int n, float dither, float energy, vec4 sa, vec4 sb,
           float shim, float rush) {
    float h = saturate(rd.y);
    vec3 col = mix(auPalStill(0.56, u) * 0.035 + vec3(0.004, 0.006, 0.012),
                   vec3(0.002, 0.003, 0.010), pow(h, 0.45));
    // stars, twinkling with the treble
    vec2 sp = vec2(atan2_(rd.x, rd.z), rd.y) * 140.0;
    vec2 cell = floor(sp);
    vec2 sh = hash22(cell);
    float sd = length(fract(sp) - 0.2 - 0.6 * sh);
    float mag = pow(hash21(cell + 17.0), 24.0);
    float tw = 0.7 + 0.3 * sin(mod(u.time, 600.0) * (3.0 + 4.0 * sh.x) + sh.y * 30.0);
    col += vec3(0.8, 0.88, 1.0) * mag * exp(-sd * sd * 90.0) * 6.0 * tw * (0.8 + 0.1 * u.level)
         * smoothstep(0.0, 0.08, rd.y);
    // a faint milky band
    float md = rd.y - 0.45 * rd.x - 0.35;
    float mw = exp(-md * md * 18.0);
    col += auPalStill(0.2, u) * 0.03 * mw * fbm(sp * 0.04);
    col += auAurora(ro, rd, u, flow, n, dither, energy, sa, sb, shim, rush);
    return col;
}

// Snow and rock lit from above by the curtains overhead.
vec3 auRock(vec3 p, vec3 rd, float dist, VisualUniforms u, float flow, float energy, int oct, vec4 sa, vec4 sb,
            float shim) {
    float e = 0.06 + 0.003 * dist;
    // The reflected image is already filtered by the lake ripples.
    float fine = oct > 3 ? saturate(1.6 - dist * 0.006) : -1.0;
    float hc = auTerrainBase(p.xz, oct, fine);
    vec3 n = normalize(vec3(hc - auTerrainBase(p.xz + vec2(e, 0.0), oct, fine), e,
                            hc - auTerrainBase(p.xz + vec2(0.0, e), oct, fine)));
    // snow holds on ledges and gentle faces; steep rock stays bare
    // and the high ground is snowbound on all but the steepest faces
    float hs = 0.34 * smoothstep(14.0, 46.0, p.y);
    // ragged, crisp snow edges: two octaves of breakup and a narrow ramp
    float brk = 0.16 * (vnoise(p.xz * 0.35) - 0.5) + 0.09 * (vnoise(p.xz * vec2(1.4, 3.1) + 3.7) - 0.5);
    float snow = smoothstep(0.70 - hs, 0.78 - hs, n.y + brk)
               * smoothstep(5.0, 8.0, p.y + 4.0 * vnoise(p.xz * 0.04));
    // rock: dark strata bands warped down the slope, with lighter seams
    float sv = vnoise(p.xz * vec2(0.08, 0.3));
    float strata = 0.5 + 0.5 * sin(p.y * 1.5 + 7.0 * sv + 0.04 * p.x);
    float grit = vnoise(p.xz * vec2(0.6, 1.9) + p.y * 0.7);
    vec3 rock = vec3(0.085, 0.088, 0.105) * (0.72 + 0.28 * strata * strata) * (0.7 + 0.6 * grit)
              + vec3(0.012, 0.011, 0.01) * smoothstep(0.94, 1.0, strata);
    // wind-packed snow: faintly uneven albedo
    vec3 snowA = vec3(0.82, 0.88, 1.0) * (0.82 + 0.18 * vnoise(p.xz * vec2(0.5, 1.6)));
    vec3 alb = mix(rock, snowA, snow);
    float along, rim;
    float folds = mix(0.7, 1.6, u.param0);
    vec2 oxz = p.xz + vec2(0.0, 50.0);
    float over = auCurtain(oxz, 0.1, flow, auWarp(oxz, flow, folds), folds, mix(0.4, 1.2, u.param1), sa, sb, shim, 0.4 * u.level + 0.45 * u.beat, along, rim);
    vec3 light = mix(vec3(0.45, 0.5, 0.6), auPalStill(0.62, u), 0.6) * (0.32 + 0.25 * energy) * (0.45 + 3.2 * over) + vec3(0.02, 0.03, 0.065);
    // two-tone sky light: the curtains overhead key the upward faces in
    // green, the violet crowns and the night sky fill the rest
    vec3 ld = normalize(vec3(0.15, 1.0, -0.4));
    // crisp key: plain Lambert, so faces turn sharply from lit to shade
    float dif = saturate(dot(n, ld));
    // cavity: the shading-only crags darken the gullies they cut
    float cav = saturate(0.55 + 0.6 * n.y);
    // the whole sky is alight, so faces turned from the key still take a
    // cool fill from the crowns and a green one from the curtains ahead
    vec3 fill = auPalStill(0.02, u) * (0.26 + 0.12 * energy) + auPalStill(0.72, u) * (0.14 + 0.08 * energy) * (0.7 + 1.2 * over)
              + vec3(0.02, 0.026, 0.055);
    // the lit lake throws a soft green light up the steep lower walls
    vec3 bounce = auPalStill(0.72, u) * (0.11 + 0.07 * energy) * saturate(1.0 - n.y) * exp(-max(p.y, 0.0) * 0.04);
    vec3 col = alb * (light * (0.1 + 1.3 * dif) + fill * (0.6 + 0.4 * n.y) + bounce) * cav;
    // snow facing the camera picks up a faint glossy sheen of the curtains
    col += light * pow(1.0 - saturate(dot(-rd, n)), 5.0) * (0.012 + 0.03 * snow);
    return col;
}

vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = centered(uv, u.resolution);
    p.y = -p.y;
    float detail = osDetail(u);

    vec2 fl = osFlight(u, 1.0, -0.35);
    float z = fl.x;
    // a long, eased rise and settle, independent of the audio
    float cyc = 0.5 - 0.5 * cos(mod(u.time, 720.0) * 0.0873);
    float alt = mix(2.0, 16.0, cyc * cyc * (3.0 - 2.0 * cyc));
    vec3 ro = vec3(auPath(z), alt, z);
    vec3 ta = vec3(auPath(z + 45.0), alt * 0.5 + 17.0, z + 45.0);
    float roll = osBank(u, 0.05) - 0.004 * (auPath(z + 40.0) - auPath(z));
    vec3 rd = osCamera(ro, ta, roll, 1.25, p);

    // curtain drift: steady, with the flight's surges
    float flow = mod(u.time, 600.0) * mix(0.2, 0.5, u.param1) + fl.x * 0.008;
    int n = osSteps(8.0, 11.0, detail);
    vec4 lv4 = vec4(saturate(u.level));
    vec4 sA = mix(lv4, vec4(bandAt(u, 0.0), bandAt(u, 1.0 / 7.0), bandAt(u, 2.0 / 7.0), bandAt(u, 3.0 / 7.0)), 0.3);
    vec4 sB = mix(lv4, vec4(bandAt(u, 4.0 / 7.0), bandAt(u, 5.0 / 7.0), bandAt(u, 6.0 / 7.0), bandAt(u, 1.0)), 0.3);
    float rush = saturate((fl.y - 1.0) / 3.5);
    // the rays shimmer every few seconds, a little faster as a build gathers
    float shim = mod(u.time, 600.0) * 0.15 + fl.x * 0.015;
    // Interleave neighbouring ray samples to avoid clumps of bright noise.
    float dither = fract(52.9829189 * fract(dot(floor(uv * u.resolution), vec2(0.06711056, 0.00583715))));
    float xb = saturate(0.5 + 0.42 * rd.x / max(abs(rd.z) + abs(rd.y), 0.2));
    float energy = bandAt(u, 0.04 + 0.7 * xb) * 0.06 + 0.6 * u.level;
    int oct = detail > 0.5 ? 4 : 3;
    int steps = osSteps(22.0, 32.0, detail);

    float tw = rd.y < 0.0 ? -ro.y / rd.y : 1e5;
    float t = auMarch(ro, rd, min(tw, 420.0), steps, oct);
    vec3 col;
    vec3 haze = auPalStill(0.56, u) * 0.012 + vec3(0.002, 0.003, 0.008);
    float tt;
    if (t > 0.0) {
        col = auRock(ro + rd * t, rd, t, u, flow, energy, t < 160.0 ? oct + 1 : oct, sA, sB, shim);
        tt = t;
    } else if (tw < 420.0) {
        // calm lake: a softly rippled mirror of the sky and the walls
        vec3 pos = ro + rd * tw;
        float wt = mod(u.time, 600.0) * 0.4;

        // fine wavelets running across the view streak the mirror
        float wv = vnoise(pos.xz * vec2(0.05, 0.11) + vec2(0.0, wt * 0.2));
        float rip = sin(pos.z * 1.1 + wt * 2.0 + 6.0 * wv) * 0.6 + sin(pos.z * 2.7 - wt * 1.3 + pos.x * 0.35) * 0.3;
        vec3 wn = normalize(vec3(0.004 * sin(pos.x * 0.6 + wt), 1.0, 0.016 * rip * (0.4 + wv)));
        vec3 rr = reflect(rd, wn);
        rr.y = abs(rr.y);
        float fres = 0.2 + 0.8 * pow(1.0 - saturate(-rd.y), 4.0);
        float t2 = auMarch(pos + vec3(0.0, 0.01, 0.0), rr, 380.0, osSteps(11.0, 16.0, detail), detail > 0.45 ? 3 : 2);
        vec3 refl;
        if (t2 > 0.0) {
            refl = auRock(pos + rr * t2, rr, t2 + tw, u, flow, energy, 3, sA, sB, shim);
            refl = mix(refl, haze, 1.0 - exp(-t2 * 0.006));
        } else {
            refl = auSky(pos, rr, u, flow, max(n / 2, 6), dither, energy, sA, sB, shim, rush);
        }
        col = refl * fres + vec3(0.001, 0.002, 0.004);
        tt = tw * 0.5;
    } else {
        col = auSky(ro, rd, u, flow, n, dither, energy, sA, sB, shim, rush);
        tt = 0.0;
    }
    col = mix(col, haze, 1.0 - exp(-tt * 0.004));
    // low mist on the water, glowing with the curtains' light
    float tm = tt > 0.0 ? tt : 600.0;
    float ry = abs(rd.y) > 1e-3 ? rd.y : 1e-3;
    float mist = 2.5 * (exp(-ro.y / 2.5) - exp(-max(ro.y + ry * tm, 0.0) / 2.5)) / ry;
    col += auPalStill(0.6, u) * (0.004 + 0.012 * energy) * (1.0 - exp(-0.05 * max(mist, 0.0)));
    return col; // LINEAR HDR — post chain tonemaps
}

// Reds stay off saturated red through the vivid present (common.glsl).
vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
