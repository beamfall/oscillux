// SPDX-License-Identifier: AGPL-3.0-only
// Neon run.
// A low, fast run down a curving, wet street between neon towers at night.
// Window grids, sign strips and holographic spectrum billboards glow in the
// palette; six lanes of flying traffic trail light through the canyon, and
// neon light gates span the street every thirty units so the speed reads as
// they flash past overhead. Past the towers a far skyline with aviation
// beacons stands in the city's glow under a cloud deck lit from below and
// swept by searchlights. The wet asphalt mirrors it all in puddles and
// stretches every light into long specular streaks; haze catches the glow.
// The camera's speed follows a 32-beat profile of cruise, build, burst, brake
// and drift; it banks into the curves and eases to a new side every eight
// beats. Audio drives the light, never the camera: tower window rows and
// billboards follow the spectrum; the roof bands, haze, alternate gates and
// searchlights pulse on the bass; the traffic glints on the treble.
// param0 = Flight Speed ; param1 = Banking ; param2 = Neon Intensity

// street centre line
float nrStreet(float z) { return 7.0 * sin(z * 0.021) + 3.0 * sin(z * 0.047 + 1.3); }

const float NR_HALF = 5.0;   // half street width
const float NR_CELL = 5.0;   // tower spacing along the street

float nrBox(vec3 p, vec3 b) {
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

// Tower half-size for a cell; id.x is the cell index along the street, id.y the side.
vec3 nrTowerSize(vec2 id) {
    float h = hash21(id * vec2(1.0, 7.31));
    float w = hash21(id * vec2(3.1, 1.7) + 4.0);
    return vec3(1.2 + 1.6 * w, 3.0 + 22.0 * h * h, 1.7 + 0.5 * hash21(id + 9.0));
}

// floorY moves the street plane; reflections drop it to march grazing rays fast.
float nrMap(vec3 p, float floorY) {
    float sx = p.x - nrStreet(p.z);
    float side = sx < 0.0 ? -1.0 : 1.0;
    float cz = floor(p.z / NR_CELL);
    vec2 id = vec2(cz, side);
    vec3 b = nrTowerSize(id);
    vec3 q = vec3(abs(sx) - NR_HALF - b.x, p.y - b.y, p.z - (cz + 0.5) * NR_CELL);
    // about one cell in four is an open plaza
    float d = hash21(id * vec2(5.3, 2.1) + 1.0) < 0.25 ? 1e3 : nrBox(q, b);
    // second, setback tier on tall towers
    float tall = step(10.0, b.y);
    d = min(d, mix(1e3, nrBox(q - vec3(0.4, b.y + 2.5, 0.0), vec3(b.x * 0.6, 2.5, b.z * 0.7)), tall));
    // the cell boundary bounds the step so neighbours are never jumped over
    float zb = (cz + 1.0) * NR_CELL - p.z;
    float za = p.z - cz * NR_CELL;
    d = min(d, max(min(za, zb), 0.0) + 0.3);
    return min(d, p.y - floorY);   // street plane at y = 0
}

vec3 nrNormal(vec3 p) {
    vec2 e = vec2(0.002, 0.0);
    return normalize(vec3(nrMap(p + e.xyy, 0.0) - nrMap(p - e.xyy, 0.0),
                          nrMap(p + e.yxy, 0.0) - nrMap(p - e.yxy, 0.0),
                          nrMap(p + e.yyx, 0.0) - nrMap(p - e.yyx, 0.0)));
}

float nrMarch(vec3 ro, vec3 rd, float tmax, int n, float floorY) {
    float t = 0.02;
    for (int i = 0; i < 128; i++) {
        if (i >= n) break;
        float d = nrMap(ro + rd * t, floorY);
        if (d < 0.002 * t) return t;
        t += d * 0.85;
        if (t > tmax) break;
    }
    return -1.0;
}

// Emission of a tower face: lit window grid, edge sign strips, a holographic
// spectrum billboard on some street faces, and the roof neon band.
// c recoloured to luminance l, negative palette channels dropped first: the
// music changes the colour of a light, not its brightness
vec3 nrAtLuma(vec3 c, float l) {
    c = max(c, vec3(0.0));
    float lc = luma(c);
    return lc < 1e-3 ? vec3(l) : c * (l / lc);
}

// fp is the width of one pixel on the facade, mv the distance the camera
// travels in one frame, and mvV the vertical motion of the facade in one frame,
// all in world units.
vec3 nrFacade(vec3 pos, vec3 n, float fp, float mv, float mvV, VisualUniforms u) {
    float sx = pos.x - nrStreet(pos.z);
    float side = sx < 0.0 ? -1.0 : 1.0;
    float cz = floor(pos.z / NR_CELL);
    vec2 id = vec2(cz, side);
    vec3 b = nrTowerSize(id);
    float hue = hash21(id + 2.7);

    // face coordinates: along the face and up
    vec2 f = abs(n.x) > 0.5 ? vec2(pos.z, pos.y) : vec2(pos.x, pos.y);
    vec2 cell = floor(f * vec2(5.0, 3.5));
    vec2 g = fract(f * vec2(5.0, 3.5));
    float win = smoothstep(0.14, 0.22, g.x) * (1.0 - smoothstep(0.78, 0.86, g.x)) *
                smoothstep(0.2, 0.3, g.y) * (1.0 - smoothstep(0.7, 0.8, g.y));
    float wr = hash21(cell + id * 13.0);
    // lit floors come in bands, so towers read as buildings rather than LED boards
    float floorOn = step(0.35, hash21(vec2(cell.y, id.x * 3.0 + id.y)));
    float on = step(0.5, wr) * floorOn;
    // most windows take the tower's hue, a few run warm or cold against it
    vec3 winCol = palVisual(hue + 0.15 * hash21(cell) + step(0.9, wr) * 0.45, u);
    // the spectrum colours window rows by height, at the windows' own
    // luminance: the same band lights a row on every tower at once, so
    // brightening it would flash a large part of the frame
    int bi = int(clamp(pos.y / max(b.y, 1.0), 0.0, 1.0) * float(NBANDS - 1));
    float wl = 0.88 * luma(max(winCol, vec3(0.0)));
    vec3 hotC = nrAtLuma(palRolePeak(hue + 0.5 + 0.1 * float(bi), u), wl);
    float hot = smoothstep(0.15, 0.85, band(u, bi));
    // keep a dark-neon architectural base on unlit wall/floor bands so moving
    // edges stay vivid without stepping from pitch-black to bright across pixels
    vec3 towerC = palVisual(hue + 0.075, u);
    float wlT = 0.88 * luma(max(towerC, vec3(0.0)));
    vec3 meanC = mix(nrAtLuma(towerC, wlT), nrAtLuma(palRolePeak(hue + 0.5 + 0.1 * float(bi), u), wlT), hot);
    vec3 col = meanC * 0.085 + mix(nrAtLuma(winCol, wl), hotC, hot) * win * on * 0.56;
    // where a window is smaller than a pixel, or the camera passes more than
    // a window in a frame, the grid would strobe as it streams past, flipping
    // much of the frame between lit and dark each frame. Along the street the
    // lit floors smear into light streaks at speed; where even the floors are
    // below a pixel or expand faster than a floor per frame, the facade glows
    // with the grid's mean.
    float along = max(fp, abs(n.x) > 0.5 ? mv : mvV) * 5.0;
    float vert = max(fp, mvV) * 3.5;
    float winY = smoothstep(0.2, 0.3, g.y) * (1.0 - smoothstep(0.7, 0.8, g.y));
    vec3 streakC = meanC * (0.085 + winY * floorOn * 0.18);
    col = mix(col, streakC, smoothstep(0.25, 0.85, along));
    col = mix(col, meanC * 0.145, smoothstep(0.25, 0.85, vert));

    // vertical sign strips on the street-facing corners: filtered over pixel
    // footprint and frame travel, shifting colour on the beat at fixed luminance
    float edge = max(abs(abs(sx) - NR_HALF), abs(abs(pos.z - (cz + 0.5) * NR_CELL) - b.z));
    float sw = max(0.07, max(fp, mv) * 1.5);
    float strip = (1.0 - smoothstep(0.0, sw, edge)) * (0.07 / sw) * step(pos.y, b.y * 1.6);
    vec3 stripBase = palRoleTrace(hue + 0.5, u);
    float sl = luma(max(stripBase, vec3(0.0)));
    vec3 stripCol = mix(nrAtLuma(stripBase, sl), nrAtLuma(palRolePeak(hue + 0.1, u), sl), u.bassImpact);
    col += stripCol * strip * 2.4;

    // holographic billboard: spectrum bars on the street face of one tower in three
    if (abs(n.x) > 0.5 && hash21(id + 17.0) < 0.34 && b.y > 5.0) {
        float zc = pos.z - (cz + 0.5) * NR_CELL;
        float y0 = b.y * 0.55;
        vec2 bp = vec2(zc / (b.z * 0.85), (pos.y - y0) / 2.6);
        if (abs(bp.x) < 1.0 && bp.y > 0.0 && bp.y < 1.0) {
            float bx = (bp.x * 0.5 + 0.5) * 16.0;
            // the board streams past along z, so its detail is filtered over the
            // pixel's footprint and the frame's travel: bars that get narrower than
            // that blend to their mean, and the rim keeps its energy as it widens
            float fz = max(fp, mv) / (b.z * 0.85);
            float bar = smoothstep(0.1, 0.2, fract(bx)) * (1.0 - smoothstep(0.8, 0.9, fract(bx)));
            bar = mix(bar, 0.7, smoothstep(0.03, 0.1, fz));
            float lv = saturate(0.08 + 1.3 * bandAt(u, floor(bx) / 16.0));
            // the spectrum fill shifts each bar from its base hue to a contrasting
            // peak hue at a fixed luminance, so rising and falling bars move colour
            // rather than flashing brightness
            float fill = 1.0 - smoothstep(lv - 0.25, lv + 0.05, bp.y);
            float scanAtt = 1.0 - smoothstep(0.05, 0.15, max(fp, mvV) * 6.0);
            float scan = 0.88 + 0.12 * sin(pos.y * 40.0 - u.time * 6.0) * scanAtt;
            vec3 bc = palVisual(hue + 0.3 + bp.y * 0.35, u);
            float bl = 0.48 * luma(max(bc, vec3(0.0)));
            vec3 barCol = mix(nrAtLuma(bc, bl), nrAtLuma(palRolePeak(hue + 0.75 + bp.y * 0.25, u), bl), fill);
            float fw = max(0.03, max(max(fp, mvV) / 2.6, fz) * 1.5);
            float frame = (1.0 - smoothstep(0.0, fw, min(1.0 - abs(bp.x), min(bp.y, 1.0 - bp.y)))) * 0.03 / fw;
            col = col * 0.25 + barCol * (bar * scan + 0.22) + palRolePeak(hue + 0.3, u) * frame * 1.2;
        }
    }

    // horizontal neon band under the roofline: filtered vertically and shifting
    // colour on the beat at fixed luminance
    float rw = max(0.12, max(fp, mvV) * 1.5);
    float roof = (1.0 - smoothstep(0.0, rw, abs(pos.y - (b.y * 2.0 - 0.6)))) * (0.12 / rw);
    vec3 roofBase = palVisual(hue + 0.25, u);
    float rl = luma(max(roofBase, vec3(0.0)));
    vec3 roofCol = mix(nrAtLuma(roofBase, rl), nrAtLuma(palRolePeak(hue + 0.75, u), rl), u.bassImpact);
    col += roofCol * roof * 1.5;
    return col;
}

// Sky over the canyon: light pollution glowing up from the horizon, a cloud
// deck lit from below in two neon hues, a far skyline of silhouetted towers
// with window dots and aviation beacons, and searchlight beams. drift is the
// flight distance, so the clouds stream past with the speed profile.
vec3 nrSky(vec3 rd, float drift, float clouds, VisualUniforms u) {
    float h = saturate(rd.y);
    vec3 warm = palVisual(0.02, u);
    vec3 cool = palVisual(0.55, u);
    // zenith deep blue-violet, horizon a hot band of city glow
    vec3 col = mix(cool * 0.08 + vec3(0.006, 0.005, 0.018), vec3(0.004, 0.004, 0.011), smoothstep(0.0, 0.7, h));
    col += warm * 0.44 * exp(-h * 9.0) + mix(warm, cool, 0.5) * 0.10 * exp(-h * 3.0);
    // cloud deck, lit from below: brighter near the horizon, two hues by density
    // (skipped in the rippled road mirror, where it would only smear)
    if (clouds > 0.5) {
        vec2 cp = rd.xz / (h + 0.12) * 0.8 + vec2(0.0, drift * 0.004);
        float cl = vnoise(cp) * 0.6 + vnoise(cp * 2.6 + vec2(4.0, -drift * 0.002)) * 0.4;
        float deck = smoothstep(0.32, 0.8, cl) * smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.4, 0.85, h));
        vec3 cBase = mix(warm, cool, smoothstep(0.45, 0.9, cl));
        float clLuma = luma(max(cBase, vec3(0.0)));
        vec3 cCol = mix(nrAtLuma(cBase, clLuma), nrAtLuma(palRolePeak(0.25 + cl * 0.5, u), clLuma), 0.55 * u.bassImpact);
        col += cCol * deck * (0.28 + 0.42 * exp(-h * 5.0));
    }
    // the far skyline: two layers of tower silhouettes along the horizon
    float a = atan2_(rd.x, rd.z);
    for (int l = 0; l < 2; l++) {
        float fl = 1.0 - float(l);           // far layer first, near layer over it
        float k = mix(24.0, 52.0, fl);
        float ca = a * k + fl * 17.0;
        float id = floor(ca);
        float hh = hash11(mod(id, 512.0) * 0.731 + fl * 3.1);
        float top = mix(0.11, 0.055, fl) * (0.3 + hh * hh);
        float bx = fract(ca) - 0.5;
        float slim = step(abs(bx), 0.3 + 0.18 * hash11(id * 1.3 + 2.0));
        if (h < top && slim > 0.5) {
            // far towers sink into the glow, near ones are dark against it;
            // windows are sub-pixel at the horizon so they glow as a soft band
            vec3 sil = mix(warm, cool, 0.35) * mix(0.02, 0.07, fl) * (1.0 + 3.0 * exp(-h * 30.0));
            float wMean = 0.25 + 0.25 * sin(h * k * 2.5 + id * 1.7);
            sil += palVisual(hash11(id * 0.37 + fl) * 0.6 + 0.2, u) * wMean * mix(0.12, 0.06, fl);
            col = sil;
        }
        // a blinking red beacon on the taller towers
        float by = (h - top) * k * 0.5;
        col += vec3(2.0, 0.25, 0.15) * step(0.72, hh) * exp(-(bx * bx + by * by) * 300.0) * (0.65 + 0.35 * sin(u.time * 3.0 + id));
    }
    // searchlight beams sweeping the cloud deck
    float beams = pow(saturate(cos(a * 7.0 + u.time * 0.4)), 60.0) * smoothstep(0.0, 0.25, h) * (1.0 - h);
    vec3 beamBase = mix(cool, warm, 0.3);
    float beamL = luma(max(beamBase, vec3(0.0)));
    vec3 beamCol = mix(nrAtLuma(beamBase, beamL), nrAtLuma(palRolePeak(0.6, u), beamL), u.bassImpact);
    col += beamCol * beams * 0.22;
    return col;
}

// Flying traffic: up to six lanes of glowing craft above the street, some slots
// empty. stretch > 1 smears each light vertically, for the wet-road mirror.
// mv is the distance the camera flies in one frame.
vec3 nrTraffic(vec3 ro, vec3 rd, float tMax, float stretch, float tw, float mv, float pixAng, int lanes, VisualUniforms u) {
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 6; i++) {
        if (i >= lanes) break;
        float fi = float(i);
        float hi = step(1.5, fi);
        float lo = step(3.5, fi);
        float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
        // two mid lanes, two high lanes, and a fast low lane hugging each wall
        float yL = mix(mix(6.5, 11.0, hi), 3.6, lo);
        float off = dir * mix(mix(1.7, 3.0, hi), 3.9, lo);
        if (abs(rd.y) < 1e-3) continue;
        float tp = (yL - ro.y) / rd.y;
        if (tp < 0.0 || tp > tMax) continue;
        vec3 P = ro + rd * tp;
        float spacing = mix(mix(11.0, 15.0, hi), 9.0, lo);
        float vel = dir * mix(mix(16.0, 22.0, hi), 30.0, lo);
        float shift = vel * tw;
        // the distance a craft closes on the camera in one frame: oncoming craft
        // pass a light's width every frame, so each light is blurred along its
        // run over the frame, keeping its energy, or it would strobe
        float blur = abs(vel * (u.dt > 0.0 ? min(u.dt, 0.1) : 1.0 / 60.0) - mv);
        float k = floor((P.z - shift) / spacing + 0.5);
        for (int j = -1; j <= 1; j++) {
            float kk = k + float(j);
            float keep = step(0.5, hash21(vec2(mod(kk, 997.0), fi * 7.1 + 3.0)));
            if (keep < 0.5) continue;
            float cz = kk * spacing + shift;
            vec3 C = vec3(nrStreet(cz) + off, yL + 0.4 * sin(kk * 1.7), cz);
            vec3 w = C - ro;
            float tc = dot(w, rd);
            if (tc < 0.0 || tc > tMax) continue;
            vec3 perp = w - rd * tc;
            // each craft is a light bar with a long light trail streaming behind it
            float tz = perp.z * dir;
            float zs = tz > 0.0 ? 0.25 : 0.012;
            float r0 = 0.13 + 0.004 * tc;
            float r = max(r0, tc * pixAng);
            float rScale = (r0 * r0) / (r * r);
            float rz2 = r * r / zs;
            float rzb = rz2 + blur * blur * 0.25;
            float d2 = perp.x * perp.x + perp.z * perp.z * r * r / rzb + (perp.y / stretch) * (perp.y / stretch);
            // and it fades out over the last few units before it passes the
            // camera instead of vanishing at once
            float near = smoothstep(0.0, 3.0 + 4.0 * blur, tc);
            float core = exp(-d2 / (r * r)) * sqrt(rz2 / rzb) * rScale * near;
            float halo = r * r / (d2 + r * r) * 0.16 * rScale * near;
            // tail lights going away, headlights coming on; treble shifts hue at steady luminance
            // keep craft lights saturated neon rather than blown-out white so passing
            // blobs do not jump pixels from dark to full white in a single frame
            vec3 lc0 = dir > 0.0 ? palVisual(0.02, u) * vec3(1.5, 0.45, 0.55) : mix(palVisual(0.55, u), vec3(0.75, 0.9, 1.1), 0.45);
            float ll = 0.52 * luma(max(lc0, vec3(0.0)));
            vec3 lc = mix(nrAtLuma(lc0, ll), nrAtLuma(palRolePeak(dir > 0.0 ? 0.15 : 0.65, u), ll), saturate(u.treble));
            acc += lc * (core * 1.45 + halo * 0.9) * exp(-tc * 0.010);
        }
    }
    return acc;
}

// Light gates: neon bars spanning the canyon every 30 units, so the run's speed
// reads as gates flashing past overhead. Each glows in its own hue; the gate a
// beat lands on shifts colour at fixed luminance. stretch smears the glow
// vertically for the wet road.
vec3 nrGates(vec3 ro, vec3 rd, float tMax, float stretch, float mv, float pixAng, int count, VisualUniforms u) {
    vec3 acc = vec3(0.0);
    if (abs(rd.z) < 1e-3) return acc;
    float k0 = floor(ro.z / 30.0);
    for (int j = 0; j < 4; j++) {
        if (j >= count) break;
        float k = k0 + float(j) + (rd.z > 0.0 ? 1.0 : 0.0) - (rd.z > 0.0 ? 0.0 : float(2 * j));
        float zk = k * 30.0;
        float tg = (zk - ro.z) / rd.z;
        if (tg < 0.0 || tg > tMax) continue;
        vec3 P = ro + rd * tg;
        float hk = hash11(mod(k, 512.0) * 0.618 + 0.2);
        float yG = 7.0 + 3.0 * hk;
        float ex = max(abs(P.x - nrStreet(zk)) - NR_HALF - 0.4, 0.0);
        float dy = (P.y - yG) / stretch;
        float r0 = 0.10 + 0.003 * tg;
        float r = max(r0, tg * pixAng);
        float dyBlur = mv * abs(yG - ro.y) / max(tg, 1.0) / stretch;
        float rb2 = r * r + dyBlur * dyBlur * 0.25;
        float d2 = dy * dy * (r * r / rb2) + ex * ex;
        float near = smoothstep(0.0, 6.0 + 4.0 * mv, tg);
        float energy = (r0 / r) * sqrt(r * r / rb2) * near;
        float glow = (exp(-d2 / (r * r)) * 1.45 + r * r / (d2 + r * r) * 0.08) * energy;
        vec3 gc0 = palVisual(hk, u);
        float gl = 0.85 * luma(max(gc0, vec3(0.0)));
        float hit = u.bassImpact * step(0.5, hash11(mod(k, 512.0) + 3.0));
        vec3 gc = mix(nrAtLuma(gc0, gl), nrAtLuma(palRolePeak(hk + 0.5, u), gl), hit);
        acc += gc * glow * exp(-tg * 0.012);
    }
    return acc;
}

vec3 osBody(vec2 uv, VisualUniforms u) {
    vec2 p = centered(uv, u.resolution);
    p.y = -p.y;

    float speed = mix(6.0, 22.0, u.param0);
    float detail = osDetail(u);
    float surge = 1.6 * mix(0.5, 1.5, u.param0);
    vec2 fl = osFlight(u, speed, surge);
    float z = fl.x;
    float rush = saturate((fl.y - 1.0) / 3.5);
    float lull = saturate(1.0 - fl.y);
    float alt = 1.6 + 0.6 * sin(u.time * 0.37);
    vec3 ro = vec3(nrStreet(z), alt, z);
    vec3 ta = vec3(nrStreet(z + 9.0), alt * 0.8 + 0.4, z + 9.0);

    vec3 fw = normalize(ta - ro);
    // bank into the curve: the street's curvature ahead sets the lean
    float curve = nrStreet(z + 14.0) - 2.0 * nrStreet(z + 7.0) + nrStreet(z);
    float roll = -0.08 * curve + osBank(u, mix(0.0, 0.2, u.param1));
    vec3 up = vec3(sin(roll), cos(roll), 0.0);
    vec3 rt = normalize(cross(fw, up));
    vec3 cu = cross(rt, fw);
    float fov = 1.25 - 0.18 * rush + 0.08 * lull;
    vec3 rd = normalize(p.x * rt + p.y * cu + fov * fw);
    float pixAng = 2.0 * shortSideFit(u.resolution.x / max(u.resolution.y, 1.0)) / max(u.resolution.y, 1.0) / fov;
    // the distance flown in this frame (osFlight's velocity, taking the beat at
    // 150 BPM, so slower songs are slightly over-filtered and none under-filtered
    // up to that tempo); a frame is the host's dt, or 1/60 s without a clock
    float frameDt = u.dt > 0.0 ? min(u.dt, 0.1) : 1.0 / 60.0;
    float mv = (speed * 0.2 + fl.y * 2.5 * (speed * 0.4 + surge)) * frameDt;

    float tw = mod(u.time, 600.0);
    float neon = mix(0.5, 1.6, u.param2);
    vec3 haze = palVisual(0.5, u) * 0.018 + vec3(0.002, 0.002, 0.005);
    vec3 col;
    float t = nrMarch(ro, rd, 160.0, int(mix(56.0, 88.0, detail) + 0.5), 0.0);
    float tHit = t < 0.0 ? 160.0 : t;
    if (t < 0.0) {
        col = nrSky(rd, z, 1.0, u);
        t = 160.0;
    } else {
        vec3 pos = ro + rd * t;
        vec3 n = nrNormal(pos);
        if (pos.y < 0.01 + 0.003 * t) {
            // wet asphalt: mirror puddles and rough, streaky wet patches between them.
            // ripples stay at wavelengths longer than a frame's travel so the road
            // does not strobe as it streams past; rough patches widen the reflected
            // facade's filter footprint to smear neon into smooth streaks
            float puddle = smoothstep(0.42, 0.62, vnoise(pos.xz * vec2(0.45, 0.22) + 3.0));
            float sj = vnoise(pos.xz * vec2(1.5, 0.9) + vec2(0.0, tw * 0.35)) - 0.5;
            float sx2 = vnoise(pos.xz * vec2(2.5, 0.6)) - 0.5;
            float rough = mix(1.0, 0.15, puddle);
            vec3 rn = normalize(vec3(sx2 * 0.012 * rough, 1.0, sj * 0.12 * rough));
            vec3 rr = reflect(rd, rn);
            float fres = 0.3 + 0.7 * pow(1.0 - saturate(-rd.y), 5.0);
            float t2 = nrMarch(pos + rn * 0.01, rr, 120.0, int(mix(26.0, 52.0, detail) + 0.5), -50.0);
            vec3 refl;
            if (t2 < 0.0) {
                refl = nrSky(rr, z, 0.0, u);
                t2 = 120.0;
            } else {
                vec3 p2 = pos + rr * t2;
                vec3 n2 = nrNormal(p2);
                float rBlur = t2 * rough * 0.12;
                float rFp = (t + t2) * pixAng / max(abs(dot(n2, rr)), 0.15) + rBlur;
                float rMvV = mv * abs(p2.y - ro.y) / max(t + t2, 1.0) + rBlur;
                refl = nrFacade(p2, n2, rFp, mv, rMvV, u) * neon;
                refl = mix(refl, haze, 1.0 - exp(-t2 * 0.025));
            }
            // the traffic overhead, stretched into long streaks on the wet road
            refl += nrTraffic(pos, rr, t2, mix(7.0, 2.5, puddle), tw, mv, pixAng, 4, u);
            refl += nrGates(pos, rr, t2, mix(7.0, 2.5, puddle), mv, pixAng, 2, u);
            refl *= mix(0.55, 1.0, puddle);
            // a kerb glow along both sides, filtered by the pixel footprint
            float sx = pos.x - nrStreet(pos.z);
            float kw = max(0.08, t * pixAng * 1.5);
            float kerb = (1.0 - smoothstep(0.0, kw, abs(abs(sx) - NR_HALF + 0.15))) * (0.08 / kw);
            vec3 asphalt = vec3(0.006, 0.006, 0.01) * (1.0 - puddle);
            col = refl * fres + asphalt + palRoleTrace(0.6, u) * kerb * 1.5;
        } else {
            float fp = t * pixAng / max(abs(dot(n, rd)), 0.15);
            float mvV = mv * abs(pos.y - ro.y) / max(t, 1.0);
            vec3 em = nrFacade(pos, n, fp, mv, mvV, u) * neon;
            // glossy facades pick up the street's glow at grazing angles
            float gr = pow(1.0 - saturate(abs(dot(n, rd))), 4.0);
            float amb = 0.02 + 0.03 * saturate(n.y);
            vec3 grBase = palVisual(0.5, u);
            float grL = luma(max(grBase, vec3(0.0)));
            vec3 grCol = mix(nrAtLuma(grBase, grL), nrAtLuma(palRolePeak(0.8, u), grL), u.bassImpact);
            col = em + haze * amb * 8.0 + grCol * gr * 0.06;
        }
    }
    // the traffic in the canyon, in front of whatever the ray hit
    col += nrTraffic(ro, rd, tHit, 1.0, tw, mv, pixAng, 6, u);
    col += nrGates(ro, rd, tHit, 1.0, mv, pixAng, 4, u);

    // haze: distance fog plus glow that the neon throws into the air.
    // the beat gives a gentle atmospheric breath (~1.5% relative luminance, well
    // below the 0.10 flash threshold) so the scene answers the kick cleanly.
    float fog = tHit >= 160.0 ? 0.25 : 1.0 - exp(-t * 0.018);
    col = mix(col, haze, fog);
    col += palRoleBass(0.2, u) * haze * 1.2 * u.bassImpact * fog;
    col *= 1.0 + 0.18 * u.beat;

    return col; // LINEAR HDR — post chain tonemaps
}

// Reds stay off saturated red through the vivid present (common.glsl).
vec3 visual(vec2 uv, VisualUniforms u) { return osOffRed(osBody(uv, u)); }
