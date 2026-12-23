// SPDX-License-Identifier: AGPL-3.0-only
// Fireplace — a log fire in a brick hearth, drawn to look like the real thing: charred logs on
// andirons over a bed of embers, translucent sheets of flame between them, and the light they
// throw on the firebox, the hearth stone, the mantel and the brick. Decorations hang a fir
// garland with fairy lights and baubles on the mantel, with stockings, candles and presents.
// Two catalogue entries share this body: fireplace (Decorations 0) and fireplace-festive
// (Decorations 1). The scene is ray traced once per pixel; only the logs, the andirons
// and the bed of embers are sphere traced.
// Calm by design: no beat pulse. The smoothed level breathes the height of the fire a little.
// The colours are those of a fire, so the palette is not read.
// param0 = Fire size ; param1 = Room light ; param2 = Decorations

const float FP_W = 0.86;      // half width of the opening
const float FP_H = 1.0;       // height of the opening
const float FP_BACK_W = 0.60; // half width of the back wall (the sides splay)
const float FP_D = 0.62;      // depth of the firebox
const float FP_FLOOR = -0.12; // the room floor, below the hearth stone

// Green plus blue at 0.55 of red or more, so a fire colour never presents as the saturated red
// the flash limiter counts. The same rule and constants as osOffRed in originals/common.glsl.
const float FP_GREY_BELOW = 0.006;  // below it the colour becomes exactly grey
const float FP_RED_FROM = 0.012;    // below it red is at most the larger of green and blue
const float FP_RED_FULL = 0.05;     // red's excess is whole from here, and red returned as it stands
vec3 fpOffRed(vec3 c) {
    c = mix(c, vec3(0.0), notEqual(c * 0.0, vec3(0.0)));  // NaN / Inf -> 0
    c = clamp(c, vec3(0.0), vec3(16.0));
    float s = c.g + c.b, t = 0.55 * c.r;        // gated on the rounded sum and product, so a
    if (s < t) c += vec3(0.0, 0.5 * (t - s), 0.5 * (t - s));  // colour that meets the share is kept
    float m = max(c.r, max(c.g, c.b));
    if (m < FP_GREY_BELOW) return vec3(luma(c));  // three identical channels
    float p = max(c.g, c.b);
    if (c.r > p && m < FP_RED_FULL) {           // no saturated red byte from the present dither
        float w = clamp((m - FP_RED_FROM) / (FP_RED_FULL - FP_RED_FROM), 0.0, 1.0);
        c.r = w <= 0.0 ? p : p + w * (c.r - p);  // red equal to a partner below FP_RED_FROM
    }
    return c;
}

// 1 at lo and below, 0 at hi and above: smoothstep is undefined with its edges reversed.
float fpFall(float lo, float hi, float x) { return 1.0 - smoothstep(lo, hi, x); }

// The clock runs over FP_LOOP seconds and starts again, so its precision holds however long the
// fire burns. Everything it drives repeats over the loop, so the restart does not show: noise
// moves a whole number of cells, and sines, sparks and the like run a whole number of cycles.
const float FP_LOOP = 5000.0;
const float FP_TAU = 6.2831853;
const float FP_STILL = 1e6;   // the cells of an axis time does not move

// vnoise that repeats after `cells` cells on each axis.
float fpLoopNoise(vec2 p, vec2 cells) {
    vec2 i = floor(p), f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    vec2 j = i + 1.0;
    // One period around 0. Adding whole numbers is exact, which mod() need not be on a GPU.
    i += cells * (vec2(lessThan(i, -0.5 * cells)) - vec2(greaterThanEqual(i, 0.5 * cells)));
    j += cells * (vec2(lessThan(j, -0.5 * cells)) - vec2(greaterThanEqual(j, 0.5 * cells)));
    return mix(mix(hash21(i), hash21(vec2(j.x, i.y)), w.x), mix(hash21(vec2(i.x, j.y)), hash21(j), w.x), w.y);
}
// Noise with time at `rate` cells a second along y; rate * FP_LOOP is a whole number.
float fpDrift(vec2 p, float rate) { return fpLoopNoise(p, vec2(FP_STILL, floor(rate * FP_LOOP + 0.5))); }

float fpFbm3(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.03 + 17.1) * 0.29 + vnoise(p * 4.1 + 5.7) * 0.16;
}

// The response of film to a bright warm light: each channel rolls off by itself, so orange turns
// gold and then cream as it gets hotter, the way a fire photographs. Without it the present pass
// keeps the hue of an over-bright orange and pales it to pink. What is far over white keeps part
// of its excess at the rolled-off hue: the highlights an HDR display shows.
vec3 fpFilm(vec3 c) {
    const float W = 1.10;
    float peak = max(c.r, max(c.g, c.b));
    // Partly the roll-off of the brightest channel for all three, which keeps a dull red dull red.
    vec3 each = 1.0 - exp(-c / W);
    vec3 whole = c * ((1.0 - exp(-peak / W)) / max(peak, 1e-4));
    return W * mix(each, whole, 0.55 * fpFall(0.6, 3.6, peak)) * (1.0 + 0.62 * max(peak - 1.55, 0.0));
}

// Cellular noise: x = distance to the nearest edge, y = the id of the cell.
vec2 fpCells(vec2 p) {
    vec2 ip = floor(p), fp = fract(p);
    float d1 = 8.0, d2 = 8.0, id = 0.0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 r = g + 0.15 + 0.7 * hash22(ip + g) - fp;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; id = hash21(ip + g + 31.7); }
            else if (d < d2) { d2 = d; }
        }
    }
    return vec2(sqrt(d2) - sqrt(d1), id);
}

// Glowing heat in linear HDR, dark red-orange through gold to a warm white (k from 0 to about
// 1.4). Only the hottest gas and coals go past 1, up to about 6, so a display with headroom has
// real highlights to show and an SDR one rolls them off in the present pass.
vec3 fpHeat(float k) {
    k = max(k, 0.0);
    vec3 c = vec3(0.70, 0.180, 0.034) * smoothstep(0.0, 0.42, k);
    c = mix(c, vec3(1.65, 0.49, 0.070), smoothstep(0.28, 0.85, k));
    return mix(c, vec3(2.9, 1.52, 0.36), smoothstep(0.80, 1.3, k)) * (1.0 + 1.3 * sq(smoothstep(0.80, 1.35, k)));
}

// ---- lighting ---------------------------------------------------------------------------

// The slow, uneven brightness of the whole fire, within 9 percent of 1.
float fpFlicker(float t, float seed) {
    return 0.91 + 0.18 * (0.65 * fpDrift(vec2(seed, t * 1.7), 1.7) + 0.35 * fpDrift(vec2(seed + 9.0, t * 3.4), 3.4));
}

vec3 fpPoint(vec3 q, vec3 n, vec3 l, vec3 col, float size) {
    vec3 d = l - q;
    float r2 = dot(d, d);
    float nl = dot(n, d) * inversesqrt(r2 + 1e-4);
    return col * saturate(nl * 0.85 + 0.15) / (r2 + size);
}

// Light at a point inside the firebox.
vec3 fpInside(vec3 q, vec3 n, float t, float power) {
    vec3 warm = vec3(1.0, 0.37, 0.15) * power * 0.56;
    vec3 c = fpPoint(q, n, vec3(-0.26, 0.38, 0.22), warm * 0.17 * fpFlicker(t, 3.0), 0.05);
    c += fpPoint(q, n, vec3(0.24, 0.42, 0.24), warm * 0.17 * fpFlicker(t, 41.0), 0.05);
    c += fpPoint(q, n, vec3(0.0, 0.06, 0.12), vec3(1.0, 0.33, 0.12) * power * 0.050, 0.03);
    return c;
}

// Light at a point in the room: the fire seen through the opening, its bounce off the hearth,
// and a dim lamp behind the viewer.
vec3 fpRoom(vec3 q, vec3 n, float t, float power, float lamp) {
    vec3 warm = vec3(1.0, 0.46, 0.20) * power;
    vec3 c = vec3(0.0);
    for (int i = 0; i < 2; i++) {
        float s = i == 0 ? -1.0 : 1.0;
        vec3 l = vec3(0.25 * s, 0.42, 0.26);
        float k = l.z / max(l.z - q.z, 1e-3);          // where the ray crosses the wall plane
        vec2 w = mix(l.xy, q.xy, k);
        float open = fpFall(-0.12, 0.12, abs(w.x) - FP_W) * fpFall(-0.10, 0.10, w.y - FP_H);
        c += fpPoint(q, n, l, warm * 0.30 * open * fpFlicker(t, i == 0 ? 3.0 : 41.0), 0.06);
    }
    c += fpPoint(q, n, vec3(0.0, -0.02, -0.55), warm * 0.15 * fpFlicker(t, 20.0), 0.35);
    vec3 key = safeNorm(vec3(-0.45, 0.55, -0.75));
    c += vec3(0.80, 0.72, 0.62) * lamp * (0.35 + 0.65 * saturate(dot(n, key)));
    return c;
}

// ---- brick ------------------------------------------------------------------------------

// Running bond: x = height of the face, y = per-brick random, zw = position in the brick.
vec4 fpBrick(vec2 p, vec2 size, float joint) {
    vec2 g = p / size;
    float row = floor(g.y);
    g.x += 0.5 * mod(row, 2.0) + 0.06 * (hash11(row + 3.0) - 0.5);
    vec2 id = vec2(floor(g.x), row);
    vec2 f = (fract(g) - 0.5) * size;
    float rnd = hash21(id + 7.3);
    vec2 wob = vec2(vnoise(p * 38.0), vnoise(p * 38.0 + 50.0)) - 0.5;
    vec2 d = 0.5 * size - joint * 0.5 - abs(f + wob * joint * 0.55);
    float e = min(d.x, d.y);
    float h = smoothstep(-0.002, joint * 0.75, e);
    return vec4(h, rnd, f);
}

float fpBrickHeight(vec2 p, vec2 size, float joint) {
    vec4 b = fpBrick(p, size, joint);
    return b.x * (0.80 + 0.20 * b.y) + 0.30 * b.x * fpFbm3(p * 46.0 + b.y * 40.0) + 0.10 * vnoise(p * 150.0);
}

// Tangent-space bump of a brick wall: slope in the two directions of the wall.
vec2 fpBrickSlope(vec2 p, vec2 size, float joint, float depth) {
    float e = 0.0022;
    float h = fpBrickHeight(p, size, joint);
    return depth / e * vec2(h - fpBrickHeight(p + vec2(e, 0.0), size, joint),
                            h - fpBrickHeight(p + vec2(0.0, e), size, joint));
}

vec3 fpBrickAlbedo(vec2 p, vec2 size, float joint, vec3 a, vec3 b, vec3 mortar) {
    vec4 k = fpBrick(p, size, joint);
    float n = fpFbm3(p * 23.0 + k.y * 60.0);
    vec3 c = mix(a, b, saturate(k.y * 0.8 + (n - 0.5) * 0.9));
    c *= 0.62 + 0.75 * n;
    c = mix(c, c * 0.35, step(0.88, hash11(k.y * 91.0)) * 0.7);  // a few overburnt bricks
    return mix(mortar * (0.7 + 0.5 * vnoise(p * 90.0)), c, smoothstep(0.25, 0.75, k.x));
}

// ---- logs -------------------------------------------------------------------------------

// Log i: a.xyz start, a.w radius ; b.xyz end.
void fpLog(int i, out vec4 a, out vec3 b) {
    if (i == 0)      { a = vec4(-0.53, 0.155, 0.41, 0.105); b = vec3(0.51, 0.165, 0.43); }
    else if (i == 1) { a = vec4(-0.45, 0.125, 0.17, 0.082); b = vec3(0.47, 0.115, 0.20); }
    else if (i == 2) { a = vec4(-0.41, 0.265, 0.18, 0.070); b = vec3(0.30, 0.335, 0.41); }
    else if (i == 3) { a = vec4(0.43, 0.235, 0.14, 0.060);  b = vec3(-0.12, 0.425, 0.37); }
    else             { a = vec4(0.13, 0.235, 0.115, 0.043); b = vec3(0.52, 0.29, 0.36); }
}

// The direction the angle round a log is measured from: towards the viewer, so the seam it
// wraps at is round the back.
vec3 fpLogSide(vec3 ax) {
    vec3 side = safeNorm(cross(ax, vec3(0.0, 1.0, 0.0)));
    return side.z > 0.0 ? -side : side;
}

// Coordinates on a log: x along it in scene units, y around it (also scene units), z the
// distance from its axis, w the fraction along it.
vec4 fpLogCoord(vec3 q, vec4 a, vec3 b) {
    vec3 ax = b - a.xyz;
    float len = length(ax);
    ax /= len;
    vec3 d = q - a.xyz;
    float h = dot(d, ax);
    vec3 r = d - ax * h;
    vec3 side = fpLogSide(ax);
    vec3 up = cross(side, ax);
    float ang = atan2_(dot(r, up), dot(r, side));
    return vec4(h, ang * a.w, length(r), h / len);
}

// Bark relief: plates with long ragged furrows between them, broken by cross cracks.
float fpBark(vec4 c, float seed) {
    float w = vnoise(vec2(c.x * 17.0 + seed, c.y * 25.0));
    float n = vnoise(vec2(c.x * 6.0 + seed, c.y * 52.0 + seed * 3.0 + 1.1 * w));
    float r = smoothstep(0.0, 0.55, abs(2.0 * n - 1.0));
    float k = vnoise(vec2(c.x * 47.0 - seed, c.y * 38.0));
    return 0.62 * r + 0.24 * k + 0.14 * w;
}

float fpLogDist(vec3 q, int i, bool fine) {
    vec4 a; vec3 b;
    fpLog(i, a, b);
    vec3 ax = b - a.xyz;
    float len = length(ax);
    ax /= len;
    vec3 d = q - a.xyz;
    float h = dot(d, ax);
    float seed = float(i) * 13.7 + 2.0;
    // The trunk is not a perfect cylinder: it bends and swells along its length.
    vec3 bend = vec3(0.0, 0.020 * (vnoise(vec2(h * 4.0, seed)) - 0.5), 0.020 * (vnoise(vec2(h * 4.0, seed + 5.0)) - 0.5));
    float r = length(d - ax * h + bend);
    float rad = a.w * (0.90 + 0.22 * vnoise(vec2(h * 5.0, seed + 9.0)));
    vec2 e = vec2(r - rad, abs(h - 0.5 * len) - 0.5 * len);
    float dist = min(max(e.x, e.y), 0.0) + length(max(e, vec2(0.0)));
    if (fine && dist < 0.03) dist -= 0.013 * (fpBark(fpLogCoord(q, a, b), seed) - 0.4) * smoothstep(0.0, 0.07, 0.5 * len - abs(h - 0.5 * len));
    return dist;
}

float fpBedBase(vec2 xz) {
    float m = exp(-sq(xz.x / 0.50) * 1.6 - sq((xz.y - 0.25) / 0.25) * 1.3);
    m *= smoothstep(-0.01, 0.10, xz.y);
    float n = vnoise(xz * 11.0);
    // It sinks under the hearth along a ragged line, short of where the march stops at the sides.
    float out0 = smoothstep(0.58, 0.66, abs(xz.x) + 0.06 * (n - 0.5));
    return 0.090 * m + 0.030 * m * n - 0.004 - 0.014 * out0;
}

// The lumps of coal on the bed. x = height of the lump, y = how far into a gap (1 at its bottom),
// z = the id of the lump.
const float FP_COAL = 0.034;     // the tallest lump
vec3 fpCoals(vec2 xz) {
    vec2 b = xz * vec2(21.0, 23.0);
    b += 0.95 * (vec2(vnoise(b * 0.9 + 3.0), vnoise(b * 0.9 + 41.0)) - 0.5)
       + 0.24 * (vec2(vnoise(b * 4.1 + 13.0), vnoise(b * 4.1 + 57.0)) - 0.5);
    vec2 c = fpCells(b);
    float dome = 1.0 - sq(1.0 - saturate(c.x * 2.1));
    float field = fpFall(0.42, 0.66, abs(xz.x)) * smoothstep(-0.02, 0.05, xz.y);
    return vec3(FP_COAL * dome * (0.25 + 0.75 * c.y) * field, 1.0 - dome, c.y);
}

// The andirons: x mirrored, so one is drawn. A bar runs back under the logs.
float fpIron(vec3 q) {
    q.x = abs(q.x) - 0.565;
    vec3 p = q - vec3(0.0, 0.0, 0.055);
    float post = max(length(p.xz) - 0.0135 - 0.005 * fpFall(0.0, 0.02, abs(p.y - 0.20)), abs(p.y - 0.17) - 0.17);
    float ball = length(p - vec3(0.0, 0.365, 0.0)) - 0.033;
    float foot = length(vec2(length(p.xy - vec2(0.0, -0.015)) - 0.065, p.z)) - 0.011;
    float bar = max(max(abs(q.x) - 0.011, abs(q.y - 0.045) - 0.012), abs(q.z - 0.28) - 0.23);
    return min(min(post, ball), min(foot, bar));
}

// x = distance, y = material: 0 to 4 a log, 5 the ember bed, 6 iron.
vec2 fpMap(vec3 q, bool fine) {
    float bed = q.y - fpBedBase(q.xz);
    // The lumps are only worked out close to the bed, where the ray can meet one.
    bed = bed > FP_COAL + 0.012 ? bed - FP_COAL : (bed - fpCoals(q.xz).x) * 0.62;
    vec2 res = vec2(bed * 0.9, 5.0);
    float ir = fpIron(q);
    if (ir < res.x) res = vec2(ir, 6.0);
    for (int i = 0; i < 5; i++) {
        float d = fpLogDist(q, i, fine);
        if (d < res.x) res = vec2(d, float(i));
    }
    return res;
}

vec3 fpNormal(vec3 q) {
    vec2 e = vec2(0.0018, -0.0018);
    return safeNorm(e.xyy * fpMap(q + e.xyy, true).x + e.yyx * fpMap(q + e.yyx, true).x
                  + e.yxy * fpMap(q + e.yxy, true).x + e.xxx * fpMap(q + e.xxx, true).x);
}

// The blocks charcoal breaks into: x = distance to the nearest crack, y = the id of the block.
vec2 fpChar(vec4 c, float seed) {
    vec2 w = vec2(vnoise(vec2(c.x * 30.0, c.y * 36.0 + seed)), vnoise(vec2(c.x * 30.0 + 9.0, c.y * 36.0)));
    return fpCells(vec2(c.x * 25.0 + seed, c.y * 48.0) + 1.1 * (w - 0.5));
}

vec3 fpShadeLog(vec3 q, vec3 n, int i, float t, float power) {
    vec4 a; vec3 b;
    fpLog(i, a, b);
    vec4 c = fpLogCoord(q, a, b);
    float seed = float(i) * 13.7 + 2.0;
    float bark = fpBark(c, seed);
    vec3 ax = normalize(b - a.xyz);
    bool sawn = abs(dot(n, ax)) > 0.75 && (c.w < 0.03 || c.w > 0.97);
    // How burnt: the middle of the pile, low down, and the undersides.
    float burn = exp(-sq(q.x / 0.38)) * 0.95 + 0.55 * (fpFbm3(q.xy * 8.0 + seed) - 0.42);
    burn = saturate(burn + 0.25 * saturate(-n.y));
    float fibre = vnoise(vec2(c.x * 28.0 + seed, c.y * 260.0));
    vec3 wood = mix(vec3(0.040, 0.025, 0.016), vec3(0.215, 0.140, 0.088), bark * (0.55 + 0.45 * fibre));
    if (sawn) {
        float ring = 0.5 + 0.5 * sin(c.z * 520.0 + 5.0 * vnoise(q.yz * 40.0));
        wood = mix(vec3(0.30, 0.19, 0.10), vec3(0.46, 0.32, 0.18), ring);
        wood *= 0.55 + 0.45 * fpFall(a.w * 0.75, a.w, c.z);
    }
    float black = smoothstep(0.16, 0.50, burn);
    if (sawn) { wood *= 1.0 - 0.80 * black; black = 0.0; }
    // Where it has burnt, the surface breaks into blocks with rounded edges.
    vec2 cell = fpChar(c, seed);
    if (black > 0.0) {
        const float e = 0.0022;
        float h0 = smoothstep(0.0, 0.17, cell.x);
        float hx = smoothstep(0.0, 0.17, fpChar(c + vec4(e, 0.0, 0.0, 0.0), seed).x);
        float hy = smoothstep(0.0, 0.17, fpChar(c + vec4(0.0, e, 0.0, 0.0), seed).x);
        vec3 side = fpLogSide(ax), up = cross(side, ax);
        vec3 r = safeNorm(q - a.xyz - ax * dot(q - a.xyz, ax));
        vec3 around = up * dot(r, side) - side * dot(r, up);
        vec3 block = (ax * (hx - h0) + around * (hy - h0)) * (0.0017 / e);
        vec3 grain = (ax * (vnoise(c.xy * 95.0) - 0.5) + around * (vnoise(c.xy * 95.0 + 31.0) - 0.5)) * 0.9;
        n = safeNorm(n + (grain - block) * black);
    }
    float grit = fpFbm3(vec2(c.x * 120.0 + seed, c.y * 190.0));
    vec3 alb = mix(wood, vec3(0.017, 0.016, 0.0155) * (0.2 + 1.3 * grit), black);
    // Pale ash settles on what faces up and clings to the burnt blocks in flakes.
    float flake = fpFbm3(vec2(c.x * 19.0 + seed, c.y * 27.0));
    float ash = black * smoothstep(0.56, 0.86, flake + 0.30 * n.y + 0.22 * (cell.y - 0.5)) * smoothstep(0.02, 0.22, cell.x);
    alb = mix(alb, vec3(0.215, 0.215, 0.225) * (0.30 + 1.10 * grit), ash * 0.80);
    vec3 col = alb * fpInside(q, n, t, power) * 1.7;
    col *= 1.0 - 0.75 * black * fpFall(0.0, 0.14, cell.x);
    // It smoulders in slow patches: a dull glow through the blocks and a hotter one down the
    // cracks between them, mostly on the undersides that face the embers.
    float under = fpFall(-0.75, 0.45, n.y) * fpFall(0.10, 0.44, q.y);
    float patchy = smoothstep(0.40, 0.72, 0.6 * fpDrift(vec2(c.x * 7.0 + seed, c.y * 9.0 - t * 0.06), 0.06) + 0.4 * flake + 0.10 * (cell.y - 0.5));
    float live = smoothstep(0.30, 0.80, burn) * patchy * (0.22 + 0.95 * under);
    if (sawn) live = 0.0;      // the cracks follow the bark, and would be spokes on a cut end
    float crack = fpFall(0.0, 0.20 + 0.25 * grit, cell.x);
    col += fpHeat(live * (0.34 + 0.52 * crack)) * live * (0.16 + 0.95 * crack) * (0.55 + 0.9 * grit) * (1.0 - 0.7 * ash);
    return col;
}

// The bed: lumps of charcoal furred with ash, with the glow coming up between them and through
// the ones that are still burning.
vec3 fpShadeBed(vec3 q, float t, float power) {
    const float e = 0.004;
    vec3 c = fpCoals(q.xz);
    float hx = fpCoals(q.xz + vec2(e, 0.0)).x, hz = fpCoals(q.xz + vec2(0.0, e)).x;
    float grit = fpFbm3(q.xz * 95.0 + q.y * 60.0);
    float flake = fpFbm3(q.xz * 34.0 + c.z * 9.0);
    vec3 n = safeNorm(vec3((c.x - hx) / e + 0.8 * (flake - 0.5), 1.0, (c.x - hz) / e + 0.8 * (grit - 0.5)));
    float centre = exp(-sq(q.x / 0.52) * 1.3 - sq((q.z - 0.20) / 0.26));
    // The draught moves the heat about: slow patches that swell and fade, each lump in its own time.
    float breath = fpLoopNoise(vec2(q.x * 4.0 + t * 0.08, q.z * 6.0 - t * 0.20 + c.z * 2.0), vec2(400.0, 1000.0));
    float live = centre * (0.70 + 0.95 * breath);
    float burning = smoothstep(0.30, 0.90, c.z + 0.55 * (breath - 0.5));
    float ash = saturate((0.35 + 0.65 * n.y) * smoothstep(0.30, 0.62, flake + 0.10 * (1.0 - centre))) * (1.0 - 0.6 * c.y);
    vec3 alb = mix(vec3(0.020, 0.018, 0.017), vec3(0.17, 0.17, 0.178), ash) * (0.25 + 1.1 * grit);
    vec3 col = alb * fpInside(q + vec3(0.0, 0.02, 0.0), n, t, power) * (0.50 - 0.40 * c.y);
    float gap = c.y * c.y;
    float hot = live * (0.95 * gap + burning * (0.62 - 0.30 * ash) * (0.55 + 0.9 * grit));
    col += fpHeat(hot * 0.80) * hot * (0.40 + 1.05 * grit);
    return col;
}

// The surface of material id at h, seen along rd.
vec3 fpShade(vec3 h, vec3 rd, int id, float t, float power, float lamp) {
    if (id == 5) return fpShadeBed(h, t, power);
    vec3 n = fpNormal(h);
    if (id < 5) return fpShadeLog(h, n, id, t, power);
    vec3 r = reflect(rd, n);
    vec3 col = vec3(0.050, 0.046, 0.043) * (fpInside(h, n, t, power) + 0.7 * fpRoom(h, n, t, power * 0.3, lamp));
    col += vec3(1.0, 0.5, 0.17) * power * 0.35 * safePow(saturate(dot(r, safeNorm(vec3(0.0, 0.35, 0.3) - h))), 9.0);
    return col + vec3(0.8, 0.72, 0.6) * lamp * 0.8 * safePow(saturate(dot(r, safeNorm(vec3(-0.45, 0.55, -0.75)))), 24.0);
}

// ---- flame ------------------------------------------------------------------------------

// One sheet of flame at a fixed depth. p.x across, p.y height above the fuel. Returns
// density in x and heat in y; veil is how much burns between the filaments. Hot gas speeds up
// as it climbs, so the noise is sampled along the time a parcel took to reach that height, which
// stretches the tongues towards the tips.
const float FP_RISE = 0.55;
vec2 fpSheet(vec2 p, float seed, float t, float tall, float wide, float veil) {
    if (p.y < -0.05 || p.y > tall * 1.7 || abs(p.x) > wide * 1.15) return vec2(0.0);
    float y = max(p.y, 0.0);
    float climb = saturate(y / 0.5);
    float rise = 2.1 * sqrt(y + 0.035) - t * FP_RISE;
    // Eddies roll up the sides of the fire: they push the gas about more the higher it gets, and
    // the smaller ones ride on the larger.
    float e1 = fpDrift(vec2(p.x * 1.9 + seed, rise * 0.90), 0.90 * FP_RISE) - 0.5;
    float e2 = fpDrift(vec2(p.x * 5.0 - seed + 1.5 * e1, rise * 2.10 + 7.0), 2.10 * FP_RISE) - 0.5;
    float x = p.x + (0.34 * e1 + 0.17 * e2) * (0.10 + 0.90 * climb) * smoothstep(0.0, 0.30, y);
    rise += 0.35 * e2 * climb;
    // The tongues lean in towards the middle as the draught gathers them.
    x *= 1.0 + 0.60 * y / tall;
    float reach = tall * (0.22 + 1.45 * fpDrift(vec2(x * 4.2 + seed * 1.7, t * 0.44 + seed), 0.44));
    // Smaller tongues split a broad crest, so no flame ends in a round top.
    reach *= 0.62 + 0.76 * fpDrift(vec2(x * 11.0 - seed, t * 0.60 + seed), 0.60);
    reach *= exp(-sq(x / wide) * sq(x / wide) * 2.2);
    // No tongue starts beyond the logs, and the outer ones lean in as they climb.
    reach *= fpFall(0.70, 1.0, abs(p.x) / wide + 0.24 * y / tall);
    float k = y / max(reach, 0.02);
    // Long filaments, finer and more broken towards the tips, where they pinch off and fly.
    float n1 = fpDrift(vec2(x * 8.0 + seed, rise * 1.38), 1.38 * FP_RISE);
    float n2 = fpDrift(vec2(x * 19.0 - seed + 2.0 * e2, rise * 2.64 + 3.0), 2.64 * FP_RISE);
    float pinch = fpDrift(vec2(x * 3.0 - seed, rise * 3.00 + 5.0), 3.00 * FP_RISE);
    float body = 0.98 - 0.86 * k + (n1 - 0.5) * (0.55 + 0.90 * saturate(k)) + (n2 - 0.5) * (0.16 + 0.34 * saturate(k));
    body -= 0.85 * sq(saturate(pinch * 1.5 - 0.5)) * smoothstep(0.35, 0.9, k);
    body -= 0.9 * sq(saturate(y / 0.86));          // the tips thin out before the lintel
    body -= 2.0 * sq(saturate((y / tall - 1.10) / 0.55));   // and before the cut at 1.7 above
    float in0 = body - 0.24;                        // 0 at the skin of the flame
    if (in0 <= 0.0) return vec2(0.0);
    float edge = smoothstep(0.0, 0.10 + 0.16 * saturate(k), in0) * smoothstep(0.04, 0.16, reach);
    // Gas burns in its skin: a bright rim, a clearer inside, and folds that show as filaments.
    float fold = sq(1.0 - abs(2.0 * n1 - 1.0));
    float rim = exp(-in0 * 5.0);
    float dens = edge * (veil * (0.16 + 0.44 * rim) + 0.62 * fold * (0.55 + 0.9 * n2));
    dens *= smoothstep(-0.05, 0.12, p.y) * (0.40 + 0.60 * smoothstep(0.0, 0.14, y));
    // Hottest low down and in the folds, dull orange where it cools at the tips.
    float heat = 0.26 + 0.55 * saturate(in0 * 1.3) + 0.42 * fold - 0.30 * smoothstep(0.35, 1.25, k);
    heat *= 0.42 + 0.58 * smoothstep(0.0, 0.15, y);
    return vec2(dens, heat);
}

// All the sheets nearer than tHit, back to front over the background.
vec3 fpFlames(vec3 ro, vec3 rd, float tHit, vec3 back, float t, float size, float grow) {
    vec3 col = back;
    for (int i = 0; i < 6; i++) {              // from the back sheet to the front one
        float f = float(i);
        float z = 0.48 - 0.080 * f;
        float s = (z - ro.z) / rd.z;
        if (s > tHit) continue;
        vec3 q = ro + rd * s;
        float base = i < 2 ? 0.16 : (i == 5 ? 0.06 : (i == 4 ? 0.10 : 0.18));
        float off = i == 0 ? 0.03 : (i == 1 ? -0.16 : (i == 2 ? 0.17 : (i == 3 ? -0.07 : (i == 4 ? 0.10 : -0.12))));
        float tall = (i == 5 ? 0.30 : (i == 4 ? 0.50 : (i == 0 ? 0.86 : 0.76))) * size * grow;
        // An off-centre sheet is narrower, so every sheet ends with the logs.
        float wide = ((i > 3 ? 0.40 : 0.52) - 0.8 * abs(off)) * mix(0.75, 1.1, saturate(size - 0.4));
        vec2 fl = fpSheet(vec2(q.x - off, q.y - base), 11.0 + f * 23.7, t + f * 3.1, tall, wide, i > 3 ? 0.42 : 1.0);
        // Gas just leaving the wood burns blue before the soot in it glows.
        vec3 c = fpHeat(fl.y * 1.10) * 0.74 + vec3(0.02, 0.05, 0.11) * fpFall(0.0, 0.09, q.y - base);
        col = col * (1.0 - 0.50 * saturate(fl.x)) + c * fl.x * 0.80;
    }
    return col;
}

vec3 fpSparks(vec2 q, float t, float size) {
    vec3 col = vec3(0.0);
    for (int i = 0; i < 14; i++) {
        float f = float(i);
        float life = 2.6 + 2.2 * hash11(f + 4.0);
        float lives = floor(FP_LOOP / life + 0.5);          // whole lives in a loop
        float k = t * (lives / FP_LOOP) + hash11(f + 71.0);
        float n = floor(k);
        k = fract(k);
        if (n >= lives) n -= lives;
        vec2 h = hash22(vec2(f, n) + 3.0);
        if (h.y > 0.35 + 0.4 * size) continue;
        float y = 0.20 + (0.35 + 0.60 * h.y) * k * (1.4 - 0.4 * k) * 1.4;
        float x = (h.x - 0.5) * 0.62 * (1.0 - 0.35 * k) + 0.06 * sin(k * 7.0 + h.x * 20.0) * k
                + 0.05 * (vnoise(vec2(k * 6.0, f + n)) - 0.5);
        vec2 d = (q - vec2(x, y)) * vec2(1.0, 0.62);          // drawn out along its flight
        float g = exp(-dot(d, d) / 0.0000075) + 0.05 * exp(-dot(d, d) / 0.00016);
        col += fpHeat(1.0 - 0.6 * k) * g * smoothstep(0.0, 0.08, k) * fpFall(0.55, 1.0, k);
    }
    return col * 1.4;
}

// ---- decorations ------------------------------------------------------------------------

// The garland hangs in three swags along the front of the mantel.
float fpSwag(float x) {
    float k = 2.0 * fract((x + 1.23) / 0.82) - 1.0;
    return 1.210 - 0.100 * (1.0 - k * k);
}

// One fir sprig: a stem with needles swept towards its tip. x = cover, y = shade.
vec2 fpSprig(vec2 d, float ang, float len, float px) {
    float ca = cos(ang), sa = sin(ang);
    float a = d.x * ca + d.y * sa, b = d.y * ca - d.x * sa;
    b += 0.9 * a * a;                                      // the tip droops
    float k = a / len;
    float w = 0.021 * fpFall(0.55, 1.06, k) * smoothstep(-0.12, 0.15, k);
    float bb = abs(b);
    if (bb > w || w <= 0.0) return vec2(0.0);
    float pitch = 0.0082;
    float s = abs(fract((a - bb * 1.25) / pitch + (b > 0.0 ? 0.5 : 0.0)) - 0.5) * 2.0;
    float soft = clamp(px * 2.0 / pitch, 0.12, 0.8);
    float needle = fpFall(0.62 - soft * 0.5, 0.62 + soft * 0.5, s);
    float cover = max(needle, fpFall(0.0015, 0.003 + px, bb)) * fpFall(w * 0.8, w, bb);
    return vec2(cover, (0.40 + 0.60 * bb / 0.021) * (1.0 - 0.35 * s));
}

vec3 fpBulbColour(float h) {
    return h < 0.72 ? vec3(1.0, 0.66, 0.30) : (h < 0.86 ? vec3(1.0, 0.42, 0.20) : vec3(1.0, 0.76, 0.42));
}

// Garland, lights and baubles over col. p is in the plane just in front of the mantel.
vec3 fpGarland(vec3 col, vec2 p, float t, float power, float lamp, float px, float f) {
    if (p.y < 0.90 || p.y > 1.42 || abs(p.x) > 1.48) return col;
    vec3 lit = fpRoom(vec3(p, -0.36), safeNorm(vec3(0.0, 0.15, -1.0)), t, power, lamp * 1.3)
             + fpPoint(vec3(p, -0.36), vec3(0.0, -0.8, -0.6), vec3(0.0, 0.30, -0.25), vec3(1.0, 0.5, 0.18) * power * 0.10, 0.10);
    // Light of the nearest bulbs on the needles, and their glow in the air.
    vec3 halo = vec3(0.0), core = vec3(0.0);
    float cx = floor(p.x / 0.078);
    float coreA = 0.0;
    for (int i = -2; i <= 2; i++) {
        float id = cx + float(i);
        vec2 h = hash22(vec2(id, 5.0));
        vec2 c = vec2((id + 0.25 + 0.5 * h.x) * 0.078, 0.0);
        if (abs(c.x) > 1.24) continue;
        c.y = fpSwag(c.x) + (h.y - 0.55) * 0.105;
        float d = length(p - c);
        float turns = floor((0.5 + 0.5 * h.x) * FP_LOOP / FP_TAU + 0.5);   // whole cycles in a loop
        float tw = 0.72 + 0.28 * sin(FP_TAU * fract(t * (turns / FP_LOOP)) + h.y * 40.0);
        vec3 bc = fpBulbColour(hash21(vec2(id, 77.0))) * tw;
        halo += bc * (exp(-d * d / 0.0011) * 0.85 + exp(-d * 26.0) * 0.40);
        float g = fpFall(0.0055, 0.0085 + px, d);
        core += mix(bc, vec3(1.0, 0.9, 0.7) * tw, 0.5) * g * 3.2;
        coreA = max(coreA, g);
    }
    float shadow = fpFall(0.02, 0.13, abs(p.y + 0.030 - fpSwag(clamp(p.x, -1.23, 1.23)))) * fpFall(1.22, 1.34, abs(p.x));
    col *= 1.0 - 0.6 * shadow * f;
    // Sprigs in three passes, the back ones darker.
    float mass = abs(p.y - fpSwag(p.x)) + 0.03 * (vnoise(p * 60.0) - 0.5);
    col = mix(col, vec3(0.012, 0.026, 0.012) * (lit * 2.0 + halo), fpFall(0.030, 0.056, mass) * fpFall(1.22, 1.27, abs(p.x)) * f);
    for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float sp = 0.026;
        float c0 = floor(p.x / sp);
        for (int i = -5; i <= 5; i++) {
            float id = c0 + float(i);
            vec3 h = vec3(hash22(vec2(id, fk + 11.0)), hash21(vec2(id, fk + 31.0)));
            float x = (id + h.x) * sp;
            if (abs(x) > 1.25) continue;
            vec2 b = vec2(x, fpSwag(x) + (h.y - 0.5) * 0.045);
            float side = h.z < 0.5 ? -1.0 : 1.0;
            float ang = side * (0.35 + 0.95 * fract(h.z * 7.3)) + (h.y > 0.5 ? 0.0 : 3.14159);
            vec2 s = fpSprig(p - b, ang, 0.085 + 0.045 * fract(h.x * 9.1), px);
            vec3 green = mix(vec3(0.030, 0.095, 0.040), vec3(0.085, 0.165, 0.055), fract(h.x * 5.7));
            vec3 c = green * s.y * (0.35 + 0.40 * fk) * (lit * 2.2 + halo * 1.6 + 0.02);
            col = mix(col, c, s.x * f);
        }
    }
    // Baubles, red and gold in turn.
    float bx = floor(p.x / 0.205);
    for (int i = -1; i <= 1; i++) {
        float id = bx + float(i);
        float x = (id + 0.5) * 0.205;
        if (abs(x) > 1.2) continue;
        float r = 0.034 + 0.008 * hash11(id + 90.0);
        vec2 c = vec2(x, fpSwag(x) - 0.050 - 0.018 * hash11(id + 17.0));
        vec2 d = (p - c) / r;
        float d2 = dot(d, d);
        float cap = fpFall(-px, px, max(abs(p.x - c.x) - 0.008, abs(p.y - c.y - r - 0.003) - 0.007));
        col = mix(col, vec3(0.75, 0.52, 0.20) * (lit + 0.08), cap * f);
        float a = fpFall(1.0 - px / r, 1.0 + px / r, sqrt(d2)) * f;
        if (a <= 0.0) continue;
        vec3 n = vec3(d, -sqrt(max(1.0 - d2, 0.0)));
        vec3 tint = mod(id, 2.0) < 0.5 ? vec3(0.30, 0.012, 0.012) : vec3(0.70, 0.38, 0.07);
        vec3 rf = reflect(vec3(0.0, 0.0, 1.0), n);
        vec3 fire = vec3(1.0, 0.55, 0.2) * power * smoothstep(0.55, 0.95, dot(rf, safeNorm(vec3(-c.x * 0.5, -0.75, -0.45))));
        float win = smoothstep(0.93, 0.99, dot(rf, safeNorm(vec3(-0.5, 0.65, -0.6))));
        float rim = safePow(1.0 + n.z, 2.5);
        vec3 bc = tint * (fpRoom(vec3(c, -0.38), n, t, power, lamp * 1.6) * 1.5 + 0.7 * fire + halo * 0.25 + 0.02);
        bc += win * vec3(0.95, 0.85, 0.72) * (0.18 + 1.6 * lamp) + rim * (0.10 * tint + 0.05 * halo);
        // Points of the fairy lights in the glass.
        vec2 g = rf.xy * 5.0;
        vec2 gf = fract(g) - 0.5;
        bc += vec3(1.0, 0.7, 0.35) * fpFall(0.02, 0.16, length(gf)) * step(0.45, d2) * 0.35;
        col = mix(col, bc, a);
    }
    col = mix(col, core, coreA * f);
    return col + halo * 0.16 * f;
}

float fpStockingSdf(vec2 p) {
    // The leg, then the foot turned towards +x.
    vec2 a = abs(p - vec2(0.0, -0.17)) - vec2(0.068 - 0.05 * (p.y + 0.17) * -0.35, 0.17);
    float leg = length(max(a, vec2(0.0))) + min(max(a.x, a.y), 0.0) - 0.012;
    vec2 q = p - vec2(0.005, -0.345);
    vec2 e = vec2(0.118, -0.045);
    float h = saturate(dot(q, e) / dot(e, e));
    float foot = length(q - e * h) - mix(0.072, 0.060, h);
    float k = saturate(0.5 + 0.5 * (foot - leg) / 0.05);
    return mix(foot, leg, k) - 0.05 * k * (1.0 - k);
}

vec3 fpStocking(vec3 col, vec2 p, float side, float t, float power, float lamp, float px, float f) {
    vec2 q = vec2(p.x * side, p.y);          // both toes turn outwards
    if (abs(q.x - 0.05) > 0.32 || q.y > 0.09 || q.y < -0.52) return col;
    float sh = fpStockingSdf(q + vec2(-0.022 * side, 0.030));
    col *= 1.0 - 0.55 * fpFall(-0.03, 0.05, sh) * f;
    float d = fpStockingSdf(q);
    float e = 0.004;
    vec2 g = vec2(fpStockingSdf(q + vec2(e, 0.0)) - d, fpStockingSdf(q + vec2(0.0, e)) - d) / e;
    float puff = smoothstep(-0.055, 0.0, d);
    vec3 n = safeNorm(vec3(g * puff * vec2(side, 1.0) * 1.4, -1.0));
    vec3 w = vec3(1.1 * side + p.x, 1.07 + p.y, -0.10);
    vec3 lit = fpRoom(w, n, t, power, lamp * 1.5)
             + fpPoint(w, n, vec3(0.0, 0.12, -0.55), vec3(1.0, 0.52, 0.2) * power * 0.16, 0.12);
    // Knit: columns of small V stitches.
    vec2 s = q / vec2(0.0125, 0.0105);
    float col1 = abs(fract(s.x) - 0.5) * 2.0;
    float v = abs(fract(s.y + col1 * 0.75) - 0.5) * 2.0;
    float detail = clamp(1.0 - px / 0.006, 0.0, 1.0);
    float knit = mix(0.72, (0.45 + 0.55 * smoothstep(0.0, 0.55, v)) * (0.70 + 0.30 * smoothstep(0.0, 0.3, 1.0 - col1)), detail);
    // Cream bands on the leg, cream heel and toe.
    float band = max(fpFall(0.013, 0.016, abs(q.y + 0.135)), fpFall(0.004, 0.007, abs(q.y + 0.172)));
    float toe = max(fpFall(0.062, 0.066, length(q - vec2(0.150, -0.402))), fpFall(0.058, 0.062, length(q - vec2(-0.070, -0.375))));
    vec3 alb = mix(vec3(0.21, 0.016, 0.014), vec3(0.55, 0.48, 0.36), max(band, toe));
    col = mix(col, alb * knit * lit * 1.5, fpFall(-px, px, d) * f);
    // The fleece cuff.
    float fz = fpFbm3(q * 95.0) - 0.5;
    vec2 cb = abs(q - vec2(0.0, 0.018)) - vec2(0.072, 0.026);
    float cd = length(max(cb, vec2(0.0))) + min(max(cb.x, cb.y), 0.0) - 0.020 - 0.012 * fz;
    vec3 cn = safeNorm(vec3((q.x / 0.09) * side + fz, (q.y - 0.018) / 0.05 + fz, -1.0));
    vec3 cl = fpRoom(w, cn, t, power, lamp * 1.5) + fpPoint(w, cn, vec3(0.0, 0.12, -0.55), vec3(1.0, 0.52, 0.2) * power * 0.16, 0.12);
    return mix(col, vec3(0.74, 0.69, 0.60) * cl * (0.95 + 0.9 * fz) * 1.4, fpFall(-0.003, 0.004 + px, cd) * f);
}

// A pillar candle standing on the hearth, p from the middle of its base.
vec3 fpCandle(vec3 col, vec2 p, float r, float h, float seed, float t, float lamp, float px, float f) {
    if (abs(p.x) > 0.30 || p.y > h + 0.30 || p.y < -0.02) return col;
    float sway = 0.006 * (fpDrift(vec2(seed, t * 1.1), 1.1) - 0.5);
    float glow = 0.90 + 0.20 * fpDrift(vec2(seed + 3.0, t * 1.5), 1.5);
    vec2 fp = p - vec2(0.0, h + 0.034);
    col += vec3(1.0, 0.55, 0.22) * glow * f * (0.075 * exp(-dot(fp, fp) / 0.0035) + 0.018 * exp(-length(fp) * 9.0));
    float top = h + 0.004 * sin(p.x * 60.0 + seed);
    float a = fpFall(-px, px, max(abs(p.x) - r, p.y - top)) * step(0.0, p.y);
    float nx = clamp(p.x / r, -1.0, 1.0);
    vec3 wax = vec3(0.72, 0.62, 0.46) * (lamp * (0.8 - 0.5 * nx) * sqrt(max(1.0 - nx * nx * 0.8, 0.0)));
    wax += vec3(1.0, 0.50, 0.17) * glow * (0.55 * exp((p.y - h) * 26.0) + 0.06) * (1.0 - 0.45 * nx * nx);
    col = mix(col, wax, a * f);
    float wick = fpFall(-px, px, max(abs(p.x) - 0.0016, abs(p.y - h - 0.007) - 0.008));
    col = mix(col, vec3(0.01), wick * f);
    float fy = saturate((p.y - h - 0.008) / 0.056);
    float w = 0.0100 * safePow(fy, 0.5) * (1.0 - fy) * 2.1;
    float fx = abs(p.x - sway * fy * 2.0);
    float fl = fpFall(w * 0.45, w + px, fx) * step(0.001, fy) * step(fy, 0.999);
    return col + vec3(2.3, 1.45, 0.60) * fl * glow * f * (0.35 + 0.65 * smoothstep(0.05, 0.4, fy));
}

// ---- room geometry ----------------------------------------------------------------------

// Ray against a box: x = entry distance or -1, yzw = normal.
vec4 fpBox(vec3 ro, vec3 rd, vec3 c, vec3 h) {
    vec3 inv = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-6);
    vec3 m = (c - ro) * inv, k = abs(inv) * h;
    vec3 a = m - k, b = m + k;
    float tn = max(a.x, max(a.y, a.z)), tf = min(b.x, min(b.y, b.z));
    if (tn > tf || tn < 0.0) return vec4(-1.0, 0.0, 0.0, 0.0);
    vec3 n = tn == a.x ? vec3(-sign(rd.x), 0.0, 0.0) : (tn == a.y ? vec3(0.0, -sign(rd.y), 0.0) : vec3(0.0, 0.0, -sign(rd.z)));
    return vec4(tn, n);
}

vec3 fpWood(vec2 p, vec3 dark, vec3 pale) {
    float warp = fpFbm3(p * vec2(1.6, 9.0));
    float g = fpFbm3(vec2(p.x * 3.0, p.y * 60.0 + warp * 14.0));
    float pore = vnoise(vec2(p.x * 22.0, p.y * 330.0));
    return mix(dark, pale, g) * (0.78 + 0.30 * pore);
}

// The fire mirrored softly in something polished: brightness along a ray in the wall plane.
vec3 fpMirror(vec3 q, vec3 r, float t, float power) {
    if (r.z <= 0.01) return vec3(0.0);
    vec3 w = q + r * ((0.22 - q.z) / r.z);
    vec3 e = q + r * (-q.z / r.z);
    float open = fpFall(-0.06, 0.06, abs(e.x) - FP_W) * fpFall(-0.06, 0.06, e.y - FP_H);
    return vec3(1.0, 0.46, 0.14) * power * open * exp(-sq(w.x / 0.34) - sq((w.y - 0.25) / 0.24)) * fpFlicker(t, 20.0);
}

vec3 fpGift(vec3 col, inout float tHit, vec3 ro, vec3 rd, vec3 c, vec3 h, float yaw, vec3 paper, vec3 ribbon, float t, float power, float lamp) {
    mat2 m = rot2(yaw);
    vec3 o = ro - c, d = rd;
    o.xz = m * o.xz;
    d.xz = m * d.xz;
    vec4 b = fpBox(o, d, vec3(0.0), h);
    if (b.x < 0.0 || b.x > tHit) return col;
    tHit = b.x;
    vec3 q = o + d * b.x;
    vec3 n = b.yzw;
    n.xz = n.xz * m;                            // the transpose turns it back
    vec2 f = abs(b.z) > 0.5 ? q.xz : (abs(b.y) > 0.5 ? q.zy : q.xy);
    vec3 w = ro + rd * b.x;
    float rb = fpFall(0.011, 0.013, min(abs(q.x) + step(0.5, abs(b.y)), abs(q.z) + step(0.5, abs(b.w))));
    vec2 g = fract(f * 26.0) - 0.5;
    vec3 alb = mix(paper, paper * 1.9 + 0.05, fpFall(0.12, 0.17, length(g)));
    alb = mix(alb, ribbon, rb);
    vec3 lit = fpRoom(w, n, t, power, lamp * 1.4);
    vec3 s = alb * lit * 1.4 * (0.55 + 0.45 * smoothstep(-h.y, -h.y * 0.3, q.y));
    return s + fpMirror(w, reflect(rd, n), t, power) * (0.03 + 0.10 * rb);
}

vec3 visual(vec2 uv, VisualUniforms u) {
    float aspect = u.resolution.x / max(u.resolution.y, 1.0);
    float t = mod(u.time, FP_LOOP);
    float size = mix(0.55, 1.30, saturate(u.param0));
    float lamp = 0.015 + 0.42 * sq(saturate(u.param1));
    float deco = smoothstep(0.0, 1.0, saturate(u.param2));
    // The screen is the fireplace: view is the half height of the frame at the wall, so the
    // opening nearly fills a wide screen inside a thin border of brick. With decorations it steps
    // back just enough for the garland; a narrow frame keeps the opening whole.
    float view = max(mix(0.545, 0.665, deco), mix(0.93, 1.13, deco) / max(aspect, 0.05));
    vec2 p = vec2((uv.x - 0.5) * 2.0 * aspect, (0.5 - uv.y) * 2.0) * view;
    float px = 2.0 * view / max(u.resolution.y, 1.0);
    float breath = 0.25 * saturate(u.level) * (0.5 + 0.5 * saturate(u.sensitivity));
    float grow = 0.92 + 0.6 * breath;
    float power = (0.55 + 0.55 * size) * (1.0 + 0.35 * breath);

    vec3 ro = vec3(0.0, 0.62, -2.5);
    vec3 rd = safeNorm(vec3(p.x, p.y - mix(0.125, 0.045, deco), -ro.z));
    vec3 col = vec3(0.0);
    float tHit = 0.0;

    float tw = -ro.z / rd.z;
    vec3 w = ro + rd * tw;
    bool inside = abs(w.x) < FP_W && w.y > 0.0 && w.y < FP_H;
    if (inside) {
        // The firebox: a back wall, two splayed sides and the floor.
        float tb = (FP_D - ro.z) / rd.z;
        float sx = w.x < 0.0 ? -1.0 : 1.0;
        vec3 sn = safeNorm(vec3(-sx * FP_D, 0.0, -(FP_W - FP_BACK_W)));
        float den = dot(rd, sn);
        float ts = den < -1e-4 ? dot(vec3(sx * FP_W, 0.0, 0.0) - ro, sn) / den : 1e5;
        float tf = rd.y < -1e-4 ? -ro.y / rd.y : 1e5;
        tHit = min(tb, min(ts, tf));
        vec3 q = ro + rd * tHit;
        if (tHit == tf) {
            float g = fpFbm3(q.xz * 30.0);
            vec3 n = safeNorm(vec3(0.5 * (g - 0.5), 1.0, 0.0));
            col = mix(vec3(0.060, 0.052, 0.046), vec3(0.22, 0.20, 0.18), g) * fpInside(q, n, t, power) * 0.8;
        } else {
            bool isBack = tHit == tb;
            vec2 b = isBack ? q.xy : vec2(length(q.xz - vec2(sx * FP_W, 0.0)) + 3.0, q.y);
            vec2 bs = vec2(0.215, 0.083);
            vec2 sl = fpBrickSlope(b, bs, 0.010, 0.0035);
            vec3 n0 = isBack ? vec3(0.0, 0.0, -1.0) : sn;
            vec3 tx = isBack ? vec3(1.0, 0.0, 0.0) : safeNorm(vec3(-sx * (FP_W - FP_BACK_W), 0.0, FP_D));
            vec3 n = safeNorm(n0 + tx * sl.x + vec3(0.0, 1.0, 0.0) * sl.y);
            vec3 alb = fpBrickAlbedo(b, bs, 0.010, vec3(0.34, 0.205, 0.140), vec3(0.21, 0.118, 0.080), vec3(0.15, 0.130, 0.11));
            // Soot climbs from behind the fire and fans out towards the throat.
            float plume = exp(-sq(q.x / (0.20 + 0.42 * q.y))) * smoothstep(0.12, 0.60, q.y);
            float soot = saturate(0.42 + 0.85 * plume + 0.35 * smoothstep(0.45, 1.05, q.y) + 0.5 * (fpFbm3(q.xy * 5.0 + q.z * 5.0) - 0.5));
            alb = mix(alb, vec3(0.020, 0.017, 0.015), soot * 0.93);
            float ao = smoothstep(0.0, 0.16, q.y) * 0.55 + 0.45;
            ao *= 0.55 + 0.45 * smoothstep(0.0, 0.17, isBack ? FP_BACK_W - abs(q.x) : FP_D - q.z);   // the corners
            col = alb * fpInside(q, n, t, power) * ao;
        }
        // The logs, only where the ray can meet them.
        float yA = w.y, yB = (ro + rd * tb).y;
        if (min(yA, yB) < 0.52 && abs(w.x) < 0.70) {
            float s = tw;
            vec2 m = vec2(1.0, -1.0);
            // A ray that only grazes a silhouette remembers the nearest miss, and that surface
            // covers part of the pixel: smooth outlines without a second ray.
            vec3 graze = vec3(1.0, 0.0, 0.0);      // miss in pixels, distance, material
            float cone = px * 0.45, last = 1e5;
            for (int i = 0; i < 52; i++) {
                m = fpMap(ro + rd * s, true);
                if (m.x < 0.0010 || s > tHit) break;
                float miss = m.x / cone;
                if (m.x < last && miss < graze.x) graze = vec3(miss, s, m.y);
                last = m.x;
                s += max(m.x * 0.80, 0.0012);
            }
            float base = tHit;
            if (s < tHit && m.x < 0.01) {
                tHit = s;
                col = fpShade(ro + rd * s, rd, int(m.y + 0.5), t, power, lamp);
            }
            if (graze.y > 0.0 && graze.y < tHit - 0.03 && graze.y < base) {
                vec3 c = fpShade(ro + rd * graze.y, rd, int(graze.z + 0.5), t, power, lamp);
                col = mix(col, c, 1.0 - graze.x);
            }
        }
        col = fpFlames(ro, rd, tHit, col, t, size, grow);
        vec3 fq = ro + rd * ((0.12 - ro.z) / rd.z);
        col += fpSparks(fq.xy, t, size) * step((0.12 - ro.z) / rd.z, tHit + 0.3);
        // Thin smoke curls off the tips and up the chimney, lit from below.
        float puff = 1.1 * fq.y - t * 0.36;
        float curl = fpDrift(vec2(fq.x * 3.0 + 60.0, puff * 1.5), 0.54) - 0.5;
        float smoke = fpDrift(vec2(fq.x * 9.0 + 4.5 * curl + 20.0, puff * 2.0 + curl), 0.72);
        smoke = sq(sq(1.0 - abs(2.0 * smoke - 1.0))) * smoothstep(-0.25, 0.30, curl) * smoothstep(0.38, 0.72, fq.y) * exp(-sq((fq.x + 0.25 * curl) / 0.36));
        col = col * (1.0 - 0.25 * smoke) + vec3(0.052, 0.030, 0.018) * power * smoke * fpFall(0.45, 1.25, fq.y);
        col += vec3(1.0, 0.36, 0.13) * 0.034 * power * exp(-sq(fq.x / 0.42) - sq((fq.y - 0.36) / 0.36));
    } else {
        // The brick face, with a course of upright bricks over the opening.
        tHit = tw;
        bool lintel = w.y > FP_H && w.y < 1.205 && abs(w.x) < 1.02;
        vec2 bs = lintel ? vec2(0.0745, 0.213) : vec2(0.225, 0.0765);
        vec2 b = lintel ? vec2(w.x + 4.0, w.y - FP_H + 0.213 * 2.0 + 0.004) : w.xy + vec2(8.0, 8.0 * 0.0765 * 4.0 + 0.0);
        vec2 sl = fpBrickSlope(b, bs, 0.012, 0.0042);
        vec3 n = safeNorm(vec3(sl, -1.0));
        vec3 alb = fpBrickAlbedo(b, bs, 0.012, vec3(0.33, 0.125, 0.072), vec3(0.19, 0.066, 0.042), vec3(0.30, 0.27, 0.235));
        // Soot licks out over the lintel.
        float soot = fpFall(0.0, 0.34, w.y - FP_H) * exp(-sq(w.x / 0.55)) * (0.55 + 0.5 * vnoise(w.xy * 9.0));
        alb *= 1.0 - 0.62 * soot;
        float shade = 1.0 - 0.55 * smoothstep(0.74, 1.11, w.y) * step(w.y, 1.18) * fpFall(1.30, 1.50, abs(w.x));
        vec3 lit = fpRoom(w, n, t, power, lamp * shade);
        col = alb * lit;
        // The iron bar that carries the lintel, and the lit edge of the opening.
        float ed = max(abs(w.x) - FP_W, w.y - FP_H);
        col *= 0.55 + 0.45 * smoothstep(0.0, 0.020, ed);
    }

    // The room floor, the hearth stone and the mantel beam in front.
    float tfl = rd.y < -1e-4 ? (FP_FLOOR - ro.y) / rd.y : 1e5;
    if (tfl < tHit) {
        tHit = tfl;
        vec3 q = ro + rd * tfl;
        float plank = floor(q.z / 0.13);
        float seam = smoothstep(0.0, 0.004, abs(fract(q.z / 0.13) - 0.5) * -0.13 + 0.065);
        vec3 alb = fpWood(vec2(q.x + 5.3 * hash11(plank), q.z), vec3(0.060, 0.030, 0.015), vec3(0.17, 0.090, 0.045)) * (0.7 + 0.6 * hash11(plank + 4.0));
        vec3 n = vec3(0.0, 1.0, 0.0);
        col = alb * seam * fpRoom(q, n, t, power, lamp) + fpMirror(q, reflect(rd, n), t, power) * 0.05;
    }
    vec4 slab = fpBox(ro, rd, vec3(0.0, -0.06, -0.36), vec3(1.22, 0.06, 0.36));
    if (slab.x > 0.0 && slab.x < tHit) {
        tHit = slab.x;
        vec3 q = ro + rd * slab.x;
        vec2 f = slab.z > 0.5 ? q.xz : q.xy + vec2(0.0, 3.0);
        float g = fpFbm3(f * vec2(5.0, 9.0)), g2 = fpFbm3(f * 60.0), g3 = fpFbm3(f * 60.0 + vec2(0.0, 0.2));
        float vein = fpFall(0.0, 0.06, abs(fpFbm3(f * 3.4 + g) - 0.5)) * 0.35;
        // Two joints divide the stone in three.
        float jx = abs(abs(q.x) - 0.41);
        float joint = smoothstep(0.0025, 0.006, jx);
        vec3 n = safeNorm(slab.yzw + vec3(0.25 * (g2 - 0.5), 0.0, 0.9 * (g3 - g2)));
        vec3 alb = mix(vec3(0.085, 0.080, 0.078), vec3(0.17, 0.158, 0.148), g) * (0.75 + 0.5 * g2) + vein * 0.05;
        alb *= 0.35 + 0.65 * joint;
        float ao = slab.z > 0.5 ? 0.45 + 0.55 * smoothstep(0.0, 0.10, abs(q.x) < FP_W ? 0.2 : -q.z) : 0.75;
        col = alb * fpRoom(q, n, t, power, lamp) * ao;
        float fr = 0.05 + 0.5 * safePow(1.0 - saturate(-dot(rd, slab.yzw)), 4.0);
        col += fpMirror(q, reflect(rd, n), t, power) * fr * joint * (0.7 + 0.6 * g2) * slab.z;
        col *= 1.0 + 0.8 * fpFall(0.0, 0.010, abs(q.y) + abs(q.z + 0.72));
    }
    vec4 beam = fpBox(ro, rd, vec3(0.0, 1.185, -0.14), vec3(1.36, 0.068, 0.14));
    if (beam.x > 0.0 && beam.x < tHit) {
        tHit = beam.x;
        vec3 q = ro + rd * beam.x;
        vec2 f = abs(beam.z) > 0.5 ? q.xz + 7.0 : (abs(beam.y) > 0.5 ? q.zy * vec2(6.0, 1.0) : q.xy);
        vec3 alb = fpWood(f, vec3(0.050, 0.023, 0.011), vec3(0.200, 0.100, 0.046));
        vec2 e = vec2(fpFbm3(f * vec2(6.0, 60.0)), fpFbm3(f * vec2(6.0, 60.0) + vec2(0.0, 0.25)));
        vec3 n = safeNorm(beam.yzw + vec3(0.0, 0.7 * (e.x - e.y), 0.0));
        // Worn, slightly rounded edges along the beam.
        n = safeNorm(n + vec3(0.0, 1.0, 0.0) * 0.9 * (fpFall(0.0, 0.012, 1.253 - q.y) - fpFall(0.0, 0.012, q.y - 1.117)) * step(abs(beam.z), 0.5));
        col = alb * (fpRoom(q, n, t, power, lamp * 1.25)
            + fpPoint(q, n, vec3(0.0, -0.02, -0.75), vec3(1.0, 0.52, 0.19) * power * 0.12, 0.35)) * 1.25;
    }

    if (deco > 0.0) {
        vec3 red = vec3(0.15, 0.012, 0.012), green = vec3(0.030, 0.115, 0.045), gold = vec3(0.62, 0.40, 0.12), cream = vec3(0.50, 0.44, 0.34);
        float g = max(deco, 0.05);
        col = fpGift(col, tHit, ro, rd, vec3(-0.93, 0.100 * g, -0.24), vec3(0.120, 0.100, 0.105) * g, 0.30, green, gold, t, power, lamp);
        col = fpGift(col, tHit, ro, rd, vec3(-0.80, 0.055 * g, -0.47), vec3(0.085, 0.055, 0.070) * g, -0.35, red, cream, t, power, lamp);
        col = fpGift(col, tHit, ro, rd, vec3(0.92, 0.075 * g, -0.27), vec3(0.140, 0.075, 0.105) * g, -0.25, red, gold, t, power, lamp);
        col = fpGift(col, tHit, ro, rd, vec3(0.90, 0.205 * g, -0.26), vec3(0.085, 0.055, 0.075) * g, 0.35, cream, red, t, power, lamp);
        vec2 s1 = (ro + rd * ((-0.10 - ro.z) / rd.z)).xy;
        float pw = px * 0.96;
        col = fpStocking(col, s1 - vec2(-0.955, 1.065), -1.0, t, power, lamp, pw, deco);
        col = fpStocking(col, s1 - vec2(0.955, 1.065), 1.0, t, power, lamp, pw, deco);
        vec2 c1 = (ro + rd * ((-0.50 - ro.z) / rd.z)).xy;
        col = fpCandle(col, c1 - vec2(-0.60, 0.0), 0.034, 0.165, 1.0, t, lamp, pw, deco);
        col = fpCandle(col, c1 - vec2(-0.51, -0.008), 0.030, 0.095, 2.0, t, lamp, pw, deco);
        col = fpCandle(col, c1 - vec2(0.60, 0.0), 0.034, 0.130, 3.0, t, lamp, pw, deco);
        col = fpGarland(col, (ro + rd * ((-0.34 - ro.z) / rd.z)).xy, t, power, lamp, px * 0.90, deco);
    }
    float vig = 1.0 - 0.30 * smoothstep(0.75, 1.9, length((uv - 0.5) * vec2(min(aspect, 1.8), 1.0) * 2.0));
    col *= 1.9 * vig;
    // Meet the red share with more green than blue, so a red stays warm instead of turning pink.
    col += max(0.56 * col.r - col.g - col.b, 0.0) * vec3(0.0, 0.53, 0.47);
    return fpOffRed(fpFilm(col));
}
