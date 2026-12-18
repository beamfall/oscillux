// SPDX-License-Identifier: AGPL-3.0-only
// Particles: a rising vortex of embers. Thousands of glowing particles
// spiral up through nested spectral attractor shells round a molten light
// column, above a black mirror floor. Embers leave the floor hot gold and
// cool to pink and cyan as they climb; every beat sends a faint ignition
// front up the column that barely warms the embers it passes. The shells
// glow with the smoothed level and a trace of their spectrum band, so the
// swarm never jumps in brightness or size on the beat. A shallow depth of
// field turns near and far particles into bokeh with hot centres, the floor
// reflects the whole column, and the swirl turns slowly at a nearly steady
// pace while the camera drifts slowly and level round it. Reds stay just off
// saturated red.
//
// Each shell is a flared cylinder whose surface is tiled into cells that
// rotate and rise with the flow; a pixel's ray meets each shell at most
// twice and checks the six nearest cells there, so the swarm is dense but
// cheap.
//
// param0 Density      -> how many cells hold a particle
// param1 Burst        -> how far the bass swells the shells outward
// param2 Trail Length -> length of each particle's motion streak

const float PT_FLOOR = -1.45;
const float PT_TOP = 2.3;

// Keeps every red just off saturated red once tonemapped: green (for warm
// reds) or blue (for pink ones) rises to at least 0.3 of red, so no red area
// can strobe, while the hue barely moves.
float ptTone(float x) { return x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14); }
float ptToneInv(float y) {
    y = clamp(y, 0.0, 0.999);
    float a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y;
    return (-b + sqrt(b * b + 0.56 * a * y)) / (2.0 * a);
}
vec3 ptOffRed(vec3 c) {
    float r = ptTone(c.r), g = ptTone(c.g), b = ptTone(c.b);
    float need = 0.3 * r - g - b;
    if (need <= 0.0) return c;
    if (c.g > c.b) c.g = max(c.g, ptToneInv(g + need));
    else c.b = max(c.b, ptToneInv(b + need));
    return c;
}

vec4 ptHash41(uint h) {
    return vec4(hashUnit(h), hashUnit(hashMix(h ^ 0x6294a626u)), hashUnit(hashMix(h ^ 0xa97a7369u)),
                hashUnit(hashMix(h ^ 0xed81fd3au)));
}

// A bokeh disc of radius r at distance d: flat body, a slightly bright rim
// when defocused, and a hot centre while it is still sharp.
float ptBokeh(float d, float r, float sharp) {
    float aa = 0.12 * r;
    float body = 1.0 - smoothstep(r - aa, r + aa, d);
    float rim = exp(-sq((d - r * 0.84) / max(r * 0.13, 1e-4))) * body;
    float hot = exp(-d * d / max(r * r * 0.08, 1e-8));
    float halo = exp(-d * d / max(r * r * 2.5, 1e-8)) * 0.12;
    return body * (0.5 + 0.3 * sharp) + rim * 0.4 * (1.0 - sharp) + hot * sharp * 5.0 + halo;
}

// One shell. R(y) = r0 * (1 + flare * (y - floor)). Cells are cw wide (at
// r0) and cw tall; the shell turns at om and rises at vy per unit of flow.
// geo = (r0, flare, cw, density), mot = (om, vy, flow, seed),
// lens = (focus, aperture, energy, sizeScale).
vec3 ptShell(vec3 ro, vec3 rd, vec3 fw, vec4 geo, vec4 mot, vec4 lens, vec3 c0, vec3 c1, float lag,
             vec2 wave, vec3 cHot) {
    float r0 = geo.x, flare = geo.y, cw = geo.z, dens = geo.w;
    float A = r0 * (1.0 - flare * PT_FLOOR), B = r0 * flare;
    float qa = dot(rd.xz, rd.xz) - B * B * rd.y * rd.y;
    float k0 = A + B * ro.y;
    float qb = dot(ro.xz, rd.xz) - B * rd.y * k0;
    float qc = dot(ro.xz, ro.xz) - k0 * k0;
    float disc = qb * qb - qa * qc;
    vec3 acc = vec3(0.0);
    if (disc <= 0.0 || abs(qa) < 1e-4) return acc;
    float sqD = sqrt(disc);
    float nsec = floor(6.2831853 * r0 / cw + 0.5);
    for (int root = 0; root < 2; root++) {
        float t = (-qb + (root == 0 ? -sqD : sqD)) / qa;
        if (t < 0.05) continue;
        vec3 hp = ro + rd * t;
        if (hp.y < PT_FLOOR || hp.y > PT_TOP) continue;
        float th = atan2_(hp.z, hp.x) - mot.z * mot.x;
        // discs must stay inside the cells checked; at grazing angles
        // the surface stretches, so the allowance shrinks with incidence
        float inc = abs(dot(rd.xz, hp.xz)) / max(length(hp.xz), 1e-4);
        float rcap = cw * (0.08 + 0.5 * inc);
        // near the silhouette rays miss the shell, so fade out before discs clip
        float edge = smoothstep(0.05, 0.4, inc);
        if (edge <= 0.0) continue;
        float sx = th / 6.2831853 * nsec;
        float sy = (hp.y - mot.z * mot.y) / cw;
        // Centre the cell search slightly ahead of the pixel along the
        // motion. The two rows still straddle the rising particle column.
        vec2 base = floor(vec2(sx - 0.35, sy - 0.5));
        for (int c = 0; c < 4; c++) {
            vec2 cell = base + vec2(float(c - 2 * (c / 2)), float(c / 2));
            float ci = mod(cell.x, nsec);
            float cj = mod(cell.y, 509.0);
            float seed = ci * 7.13 + cj * 113.71 + mot.w;
            uint key = hashMix(hashBits(seed) ^ 0xbe633942u);
            if (hashUnit(key) > dens) continue;
            vec4 h = ptHash41(key);
            // particle centre inside the cell
            float pth = (cell.x + 0.2 + 0.6 * h.y) / nsec * 6.2831853 + mot.z * mot.x;
            float py = (cell.y + 0.2 + 0.6 * h.z) * cw + mot.z * mot.y;
            float fade = smoothstep(PT_FLOOR, PT_FLOOR + 0.5, py) * smoothstep(PT_TOP, PT_TOP - 1.3, py);
            // streams: density runs in slow spiral bands up the shell
            float band = 0.5 + 0.5 * sin(pth * 3.0 - py * 2.2 + mot.w);
            float keep = dens * fade * (0.35 + 0.65 * band);
            if (h.x > keep) continue;
            float pr = r0 * (1.0 + flare * (py - PT_FLOOR)) + (h.w - 0.5) * 0.08;
            vec3 P = vec3(cos(pth) * pr, py, sin(pth) * pr);
            vec3 rel = P - ro;
            // streak back along the particle's motion (turn plus rise)
            vec3 v = -vec3(-sin(pth) * pr * mot.x, mot.y, cos(pth) * pr * mot.x) * lag;
            float z = max(dot(rel, fw), 0.05);
            float sz = (0.010 + 0.014 * h.w * h.w) * lens.w;
            float rw = min(sz + lens.y * abs(z - lens.x), rcap);
            float sharp = sz / rw;
            // sharp embers draw thin streaks; defocused ones stay round discs
            float lv = length(v);
            v *= min(1.0, max(1.1 * cw - rw, 0.0) * sharp * sharp / max(lv, 1e-5));
            vec3 relp = rel - rd * dot(rel, rd);
            vec3 vp = v - rd * dot(v, rd);
            float sv = saturate(dot(relp, vp) / max(dot(vp, vp), 1e-8));
            float d = length(relp - vp * sv);
            if (d > 5.5 * rw) continue;
            float hotP = step(0.92, fract(h.y * 9.7));
            // embers leave the base hot and cool as they climb
            float hy = saturate((py - PT_FLOOR) / (PT_TOP - PT_FLOOR) + (fract(h.z * 5.3) - 0.5) * 0.35);
            vec3 pc = mix(c0, c1, smoothstep(0.1, 0.9, hy));
            pc = mix(pc, vec3(2.4, 2.1, 1.8) * luma(pc) + pc, hotP * 0.6);
            // the beat's ignition front sweeping up the column
            float wv = exp(-sq((py - wave.x) * 3.2)) * wave.y;
            pc = mix(pc, cHot, saturate(wv * 0.4));
            float gain = lens.z * edge * (0.6 + 0.8 * h.w) * sz * sz / (rw * rw) * (1.0 + 0.5 * wv);
            // the tail fades behind the head
            acc += pc * ptBokeh(d, rw, sharp) * gain * (1.0 - 0.65 * sv) / (1.0 + length(vp) / rw * 0.5);
        }
    }
    return acc;
}

vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = centered(uv, u.resolution) * mix(1.0, 1.22, smoothstep(1.0, 1.9, u.resolution.y / u.resolution.x));
    p.y = -p.y;
    float detail = osDetail(u);
    float tm = mod(u.time, 600.0);

    // ---- camera: slow drift round the column on the speed profile ----
    vec2 fc = osFlight(u, 0.035, -0.01);
    float cang = mod(fc.x, 600.0) * 0.9 + 0.6;
    float camR = 3.9 + 0.35 * sin(tm * 0.037);
    float camH = 0.55 + 0.40 * sin(tm * 0.029 + 1.3);
    vec3 ro = vec3(sin(cang) * camR, camH, cos(cang) * camR);
    vec3 ta = vec3(0.0, 0.15, 0.0);
    float roll = 0.0;
    float fov = 1.15;
    vec3 fw = normalize(ta - ro);
    vec3 upv = vec3(sin(roll), cos(roll), 0.0);
    vec3 rt = normalize(cross(fw, upv));
    vec3 cu = cross(rt, fw);
    vec3 rd = normalize(p.x * rt + p.y * cu + fov * fw);

    // focus on the column's near face, breathing slowly
    float focus = camR - 1.0 + 0.5 * sin(tm * 0.083);
    float apW = 0.038;

    // ---- flow: the swirl surges and brakes with the beat ----
    vec2 ff = osFlight(u, 0.12, -0.03);
    float flow = mod(ff.x, 600.0);
    float burst = 1.0 + (0.36 * u.level + 0.31 * u.bassImpact + 0.34 * u.onset) * mix(0.04, 0.12, saturate(u.param1));
    float pulse = 0.82 + 0.19 * u.level + 0.14 * osCalmBeat(u);
    float dens = mix(0.35, 0.85, saturate(u.param0));
    float spark = 1.0 + 0.22 * u.onset;
    float lag = mix(0.05, 0.6, saturate(u.param2)) * (0.5 + 0.5 * ff.y);
    // every beat an ignition front races up the vortex from the floor
    float bp = saturate(u.beatPhase);
    vec2 wave = vec2(PT_FLOOR - 0.3 + bp * (PT_TOP - PT_FLOOR + 1.0), 0.1 * smoothstep(0.0, 0.2, bp) * (1.0 - bp));
    vec3 cHot = peakWhite(palRolePeak(0.5, u), 0.2) * 1.3;

    // ---- floor: black mirror with a faint ripple ----
    float tf = rd.y < -1e-3 ? (PT_FLOOR - ro.y) / rd.y : -1.0;
    bool onFloor = tf > 0.0;
    vec3 fpos = ro + rd * max(tf, 0.0);
    vec3 rrd = rd;
    float fres = 0.0;
    if (onFloor) {
        vec2 rip = vec2(vnoise(fpos.xz * 1.9 + vec2(0.0, tm * 0.15)), vnoise(fpos.zx * 1.9 + 4.0)) - 0.5;
        rrd = normalize(vec3(rd.x + rip.x * 0.025, -rd.y, rd.z + rip.y * 0.025));
        fres = (0.32 + 0.55 * pow(1.0 - saturate(-rd.y), 4.0)) * exp(-tf * 0.05);
    }

    vec3 col = vec3(0.0);
    vec3 refl = vec3(0.0);
    int nShell = osSteps(3.0, 5.0, detail);
    int nRefl = osSteps(1.0, 4.0, detail);
    for (int k = 0; k < 5; k++) {
        if (k >= nShell) break;
        float fk = float(k) / 4.0;
        float r0 = (0.42 + 0.36 * float(k)) * burst;
        float e = (1.45 + 0.45 * u.level + 0.12 * bandAt(u, 0.04 + 0.8 * fk)) * pulse * (k == 4 ? spark : 1.0);
        // inner shells run hotter; every shell cools toward the top
        vec3 c0 = palVisual(0.02 + 0.22 * fk + 0.05 * u.spectralCentroid, u);
        vec3 c1 = palVisual(0.50 + 0.26 * fk, u);
        c0 = mix(c0, atLuma(c1, max(luma(c0), 1e-4)), 0.35 * u.beat);
        vec4 geo = vec4(r0, 0.14, 0.17 + 0.02 * float(k), dens * (1.0 - 0.12 * float(k)));
        vec4 mot = vec4(1.05 - 0.15 * float(k), 0.32 + 0.04 * float(k), flow, float(k) * 17.3);
        col += ptShell(ro, rd, fw, geo, mot, vec4(focus, apW, e, 1.0), c0, c1, lag, wave, cHot);
        if (onFloor && k < nRefl) {
            vec4 lensR = vec4(focus + tf, apW * 1.6, e * 0.8, 1.4);
            refl += ptShell(fpos, rrd, rrd, geo, mot, lensR, c0, c1, lag, wave, cHot);
        }
    }
    // sparse sparks in a wide outer shell and a backdrop of drifting motes
    {
        vec3 cs = palVisual(0.5, u);
        float es = (0.7 + 0.2 * u.level + 0.08 * bandAt(u, 0.85)) * spark;
        col += ptShell(ro, rd, fw, vec4(2.9, 0.08, 0.3, 0.22 * dens), vec4(0.35, 0.22, flow, 71.0),
                       vec4(focus, apW, es, 1.1), cs, palVisual(0.3, u), lag, wave, cHot);
        col += ptShell(ro, rd, fw, vec4(7.0, 0.0, 0.7, 0.45), vec4(0.04, 0.05, flow, 93.0),
                       vec4(focus, apW * 0.7, 0.45 + 0.15 * u.level, 1.8), palVisual(0.62, u), cs, lag, vec2(0.0), cHot);
    }

    // ---- the vortex's luminous core and the haze around it ----
    vec3 coreCol = palRoleBass(0.1, u);
    {
        vec2 rxz = rd.xz;
        float l2 = max(dot(rxz, rxz), 1e-5);
        float tca = max(-dot(ro.xz, rxz) / l2, 0.0);
        float dax = length(ro.xz + rxz * tca);
        float yat = ro.y + rd.y * tca;
        float span = smoothstep(PT_FLOOR, PT_FLOOR + 0.6, yat) * smoothstep(PT_TOP + 0.4, 0.2, yat);
        float eb = bandAt(u, 0.05);
        if (!onFloor || tca < tf) {
            float rise = vnoise(vec2(yat * 2.6 - flow * 2.0, dax * 3.0 + 1.7));
            float lit = (0.9 + 0.25 * u.level + 0.08 * eb) * span * (0.55 + 0.9 * rise)
                      * (1.0 + 0.6 * wave.y * exp(-sq((yat - wave.x) * 2.5)));
            col += peakWhite(coreCol, 0.25) * exp(-dax * dax * 45.0) * 0.22 * lit;
            col += coreCol * (exp(-dax * dax * 8.0) * 0.12 + exp(-dax * dax * 1.0) * 0.03) * lit;
        }
        // the haze of the chamber lit by the column, cut softly by the floor
        float hz = onFloor ? smoothstep(-1.5, 1.5, tf - tca) : 1.0;
        col += mix(coreCol, palVisual(0.6, u), 0.5) * exp(-dax * dax * 0.25) * span * hz * 0.010 * (1.0 + 0.3 * eb);
    }

    if (onFloor) {
        // light pooled round the base of the column
        float fr = length(fpos.xz);
        float eb = bandAt(u, 0.06);
        vec3 pool = coreCol * (0.8 + 0.2 * u.level + 0.08 * eb) / (fr * fr * 1.5 + 0.25)
                  + palVisual(0.45, u) * 0.3 / (sq(fr - 1.2 * burst) * 3.0 + 0.4);
        float spec = 0.7 + 0.3 * vnoise(fpos.xz * 3.3);
        vec3 flo = pool * 0.03 * spec * exp(-tf * 0.06) * pulse + refl * fres * 2.4
                  + palVisual(0.6, u) * 0.006 * exp(-rrd.y * 9.0) * fres * 2.0;
        // a faint panel seam so the mirror reads as a surface (floor only:
        // everything already in col is in front of it)
        vec2 tile = abs(fract(fpos.xz * 0.5) - 0.5);
        float seam = 1.0 - smoothstep(0.0, 0.012, min(tile.x, tile.y));
        // the far floor dissolves into the same horizon as the backdrop
        vec3 flr = flo * (1.0 - 0.5 * seam) + pool * 0.01 * seam * exp(-tf * 0.08);
        col += mix(flr, palVisual(0.6, u) * 0.006, 1.0 - exp(-tf * 0.10));
    } else {
        // a faint cool gradient behind the column
        col += palVisual(0.6, u) * 0.006 * exp(-max(rd.y, 0.0) * 9.0);
    }

    col = accentize(col, u.accent, 0.10);
    return ptOffRed(max(col, vec3(0.0))); // LINEAR HDR — post chain tonemaps
}

// Reds stay off saturated red through the vivid present (common.glsl).
vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
