// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/present/present.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer PresentBlock : register(b0)
{
    float4 pu_present0 : packoffset(c0);
    float4 pu_overlay0 : packoffset(c1);
    float4 pu_overlay1 : packoffset(c2);
    float4 pu_overlay2 : packoffset(c3);
    float4 pu_overlay3 : packoffset(c4);
    float4 pu_regionRect[8] : packoffset(c5);
    float4 pu_regionShape[8] : packoffset(c13);
    float4 pu_post0 : packoffset(c21);
    float4 pu_post1 : packoffset(c22);
};

Texture2D<float4> uA : register(t0);
SamplerState uSamp : register(s0);
Texture2D<float4> uB : register(t1);
Texture2D<float4> uBloom : register(t4);
Texture2D<float4> uH : register(t2);

static float4 gl_FragCoord;
static float4 oColor;
static float2 vUV;
static float4 oHist;

struct SPIRV_Cross_Input
{
    float2 vUV : TEXCOORD0;
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    float4 oColor : SV_Target0;
    float4 oHist : SV_Target1;
};

float mod(float x, float y)
{
    return x - y * floor(x / y);
}

float2 mod(float2 x, float2 y)
{
    return x - y * floor(x / y);
}

float3 mod(float3 x, float3 y)
{
    return x - y * floor(x / y);
}

float4 mod(float4 x, float4 y)
{
    return x - y * floor(x / y);
}

float2 presentZoom(float2 p, float z)
{
    return 0.5f.xx + ((p - 0.5f.xx) / z.xx);
}

float presentLum(float3 c)
{
    return dot(c, float3(0.2125999927520751953125f, 0.715200006961822509765625f, 0.072200000286102294921875f));
}

float3 presentScene(float2 uv)
{
    float e = pu_present0.y;
    if (e >= 1.0f)
    {
        return uA.SampleLevel(uSamp, uv, 0.0f).xyz;
    }
    float2 param = uv;
    float param_1 = 1.0f + ((0.0500000007450580596923828125f * (1.0f - e)) * (1.0f - e));
    float3 a = uA.SampleLevel(uSamp, presentZoom(param, param_1), 0.0f).xyz;
    float2 param_2 = uv;
    float param_3 = 1.0f + (0.07999999821186065673828125f * e);
    float3 b = uB.SampleLevel(uSamp, presentZoom(param_2, param_3), 0.0f).xyz;
    float3 param_4 = a;
    float la = presentLum(param_4);
    la /= (1.0f + la);
    return lerp(b, a, smoothstep(0.0f, 1.0f, (((e * 1.7000000476837158203125f) - 0.300000011920928955078125f) + (0.4000000059604644775390625f * (la - 0.5f))) - (0.300000011920928955078125f * length(uv - 0.5f.xx))).xxx);
}

float presentRegionDistance(int i, float2 p, float aspect)
{
    float4 r = pu_regionRect[i];
    float2 half_ = float2(r.z * aspect, r.w) * 0.5f;
    float2 centre = float2(r.x * aspect, r.y) + half_;
    float radius = min(pu_regionShape[i].x, min(half_.x, half_.y));
    float2 q = (abs(p - centre) - half_) + radius.xx;
    return (length(max(q, 0.0f.xx)) + min(max(q.x, q.y), 0.0f)) - radius;
}

bool presentHasMode(float mode, float bit)
{
    return mod(floor(mode / bit), 2.0f) >= 1.0f;
}

float3 presentAberrated(float2 uv, float aspect)
{
    float k = pu_post0.y;
    if (k <= 0.0f)
    {
        float2 param = uv;
        return presentScene(param);
    }
    float2 d = uv - 0.5f.xx;
    float2 q = d * float2(aspect, 1.0f);
    float r2 = dot(q, q) / (0.25f * ((aspect * aspect) + 1.0f));
    float2 o = d * (k * r2);
    float2 param_1 = uv + o;
    float2 param_2 = uv;
    float2 param_3 = uv - o;
    return float3(presentScene(param_1).x, presentScene(param_2).y, presentScene(param_3).z);
}

float presentAces(float v)
{
    return clamp((v * ((2.5099999904632568359375f * v) + 0.02999999932944774627685546875f)) / ((v * ((2.4300000667572021484375f * v) + 0.589999973773956298828125f)) + 0.14000000059604644775390625f), 0.0f, 1.0f);
}

float3 presentTonemap(float3 x)
{
    float3 param = x;
    float l = presentLum(param);
    if (l <= 9.9999999747524270787835121154785e-07f)
    {
        return x * 0.21428571641445159912109375f;
    }
    float param_1 = l;
    float t = presentAces(param_1);
    float3 c = x * (t / l);
    float m = max(c.x, max(c.y, c.z));
    if (m > 1.0f)
    {
        c = t.xxx + ((c - t.xxx) * ((1.0f - t) / (m - t)));
    }
    return clamp(c, 0.0f.xxx, 1.0f.xxx);
}

float presentVignette(float2 uv, float aspect, float strength)
{
    if (strength <= 0.0f)
    {
        return 1.0f;
    }
    float2 d = uv - 0.5f.xx;
    float2 q = d * float2(aspect, 1.0f);
    float r2 = dot(q, q) / (0.25f * ((aspect * aspect) + 1.0f));
    return 1.0f - (clamp(strength, 0.0f, 1.0f) * clamp(r2, 0.0f, 1.0f));
}

float3 presentContrast(inout float3 c, float flo, float cap)
{
    float3 param = c;
    float y = presentLum(param);
    if ((y < flo) && (y < 1.0f))
    {
        c += ((1.0f.xxx - c) * ((flo - y) / (1.0f - y)));
    }
    float3 param_1 = c;
    y = presentLum(param_1);
    if (y > cap)
    {
        c *= (cap / y);
    }
    return clamp(c, 0.0f.xxx, 1.0f.xxx);
}

uint presentMix(inout uint h)
{
    h ^= (h >> 16u);
    h *= 2815717851u;
    h ^= (h >> 14u);
    h *= 1990825939u;
    h ^= (h >> 16u);
    return h;
}

uint3 presentHash(uint3 v)
{
    uint param = v.x ^ 3984719162u;
    uint _399 = presentMix(param);
    uint param_1 = _399 ^ v.y;
    uint _404 = presentMix(param_1);
    uint param_2 = _404 ^ v.z;
    uint _409 = presentMix(param_2);
    uint k = _409;
    uint param_3 = k ^ 1653909030u;
    uint _414 = presentMix(param_3);
    uint param_4 = k ^ 3194173762u;
    uint _419 = presentMix(param_4);
    uint param_5 = k ^ 2843374441u;
    uint _424 = presentMix(param_5);
    return uint3(_414, _419, _424);
}

float presentUnit(uint h)
{
    return float(h >> 8u) * 5.9604644775390625e-08f;
}

float presentDither(float v, float levels, float tri, float rect)
{
    float q = v * levels;
    bool _441 = q < 0.0009765625f;
    bool _449;
    if (!_441)
    {
        _449 = q > (levels - 0.0009765625f);
    }
    else
    {
        _449 = _441;
    }
    if (_449)
    {
        return (q < (0.5f * levels)) ? 0.0f : 1.0f;
    }
    bool _460 = q < 1.0f;
    bool _468;
    if (!_460)
    {
        _468 = q > (levels - 1.0f);
    }
    else
    {
        _468 = _460;
    }
    float r = _468 ? rect : tri;
    return clamp(floor((q + 0.5f) + (pu_post0.w * r)), 0.0f, levels) / levels;
}

void oscillux_present_inner()
{
    if (pu_present0.z < 0.5f)
    {
        float2 param = vUV;
        oColor = float4(presentScene(param), 1.0f);
        oHist = 0.0f.xxxx;
        return;
    }
    float aspect = pu_overlay2.w;
    float2 p = float2(vUV.x * aspect, vUV.y);
    float dilate = 0.75f / pu_overlay3.y;
    float cap = 1.0f;
    float flo = 0.0f;
    bool light = false;
    bool dark = false;
    float wDesat = 0.0f;
    float wBlur = 0.0f;
    float blurStrength = 0.0f;
    float wMotion = 0.0f;
    float wFlash = 0.0f;
    int count = int(pu_overlay0.x);
    float _695;
    for (int i = 0; i < 8; i++)
    {
        if (i >= count)
        {
            break;
        }
        float4 shape = pu_regionShape[i];
        int param_1 = i;
        float2 param_2 = p;
        float param_3 = aspect;
        float d = presentRegionDistance(param_1, param_2, param_3) - dilate;
        if (d > shape.y)
        {
            continue;
        }
        if (shape.y > 0.0f)
        {
            _695 = clamp(d / shape.y, 0.0f, 1.0f);
        }
        else
        {
            _695 = float(d > 0.0f);
        }
        float t = _695;
        float edge = (t * t) * (3.0f - (2.0f * t));
        float w = shape.z * (1.0f - edge);
        float mode = shape.w;
        float param_4 = mode;
        float param_5 = 1.0f;
        if (presentHasMode(param_4, param_5))
        {
            cap = min(cap, lerp(pu_overlay0.y, 1.0f, edge));
            light = light || (d <= 0.0f);
        }
        float param_6 = mode;
        float param_7 = 2.0f;
        if (presentHasMode(param_6, param_7))
        {
            flo = max(flo, lerp(pu_overlay0.z, 0.0f, edge));
            dark = dark || (d <= 0.0f);
        }
        float param_8 = mode;
        float param_9 = 4.0f;
        if (presentHasMode(param_8, param_9))
        {
            wDesat = max(wDesat, w);
        }
        float param_10 = mode;
        float param_11 = 8.0f;
        if (presentHasMode(param_10, param_11) && (w > wBlur))
        {
            wBlur = w;
            blurStrength = shape.z;
        }
        float param_12 = mode;
        float param_13 = 16.0f;
        if (presentHasMode(param_12, param_13))
        {
            wMotion = max(wMotion, w);
        }
        float param_14 = mode;
        float param_15 = 32.0f;
        if (presentHasMode(param_14, param_15))
        {
            wFlash = max(wFlash, w);
        }
    }
    float2 param_16 = vUV;
    float param_17 = aspect;
    float3 x = presentAberrated(param_16, param_17);
    if (wBlur > 0.0f)
    {
        float r = pu_overlay2.z * blurStrength;
        float2 o = float2(r / aspect, r);
        float3 sum = 0.0f.xxx;
        for (int j = -1; j <= 1; j++)
        {
            for (int k = -1; k <= 1; k++)
            {
                float2 param_18 = vUV + (o * float2(float(j), float(k)));
                sum += presentScene(param_18);
            }
        }
        x = lerp(x, sum / 9.0f.xxx, wBlur.xxx);
    }
    if (pu_post0.x > 0.0f)
    {
        x += (uBloom.SampleLevel(uSamp, vUV, 0.0f).xyz * pu_post0.x);
    }
    float3 param_19 = x;
    float l = presentLum(param_19);
    float mx = max(x.x, max(x.y, x.z));
    float _903;
    if (mx > 9.9999997473787516355514526367188e-05f)
    {
        _903 = clamp((mx - min(x.x, min(x.y, x.z))) / mx, 0.0f, 1.0f);
    }
    else
    {
        _903 = 1.0f;
    }
    float chroma = _903;
    x = max(l.xxx + ((x - l.xxx) * (pu_present0.x + ((pu_present0.w * (1.0f - chroma)) * (1.0f - chroma)))), 0.0f.xxx);
    float3 param_20 = x;
    float3 c = presentTonemap(param_20);
    float3 param_21 = c;
    c = lerp(c, presentLum(param_21).xxx, wDesat.xxx);
    float2 param_22 = vUV;
    float param_23 = aspect;
    float param_24 = pu_post1.y;
    c *= presentVignette(param_22, param_23, param_24);
    float4 h = uH.Load(int3(int2(gl_FragCoord.xy), 0));
    if (h.w > 0.5f)
    {
        float keep = max(pu_overlay1.y, pu_overlay2.x * wMotion);
        float stepMax = min(pu_overlay1.z, lerp(1.0f, pu_overlay2.y, wFlash));
        c = lerp(c, h.xyz, keep.xxx);
        float3 param_25 = c;
        float y = presentLum(param_25);
        float3 param_26 = h.xyz;
        float yh = presentLum(param_26);
        float hi = yh + stepMax;
        float lo = yh - stepMax;
        if (y > hi)
        {
            c *= (hi / y);
        }
        else
        {
            if ((y < lo) && (y < 1.0f))
            {
                c += ((1.0f.xxx - c) * ((lo - y) / (1.0f - y)));
            }
        }
    }
    float3 param_27 = c;
    float param_28 = flo;
    float param_29 = cap;
    float3 _1060 = presentContrast(param_27, param_28, param_29);
    float3 visual = _1060;
    float height = pu_overlay3.y;
    uint2 px = uint2(max(vUV * float2(height * aspect, height), 0.0f.xx));
    uint frame = uint(max(pu_post1.x, 0.0f));
    uint3 param_30 = uint3(px, frame);
    uint3 hd = presentHash(param_30);
    float grain = pu_post0.z * (1.0f - pu_overlay3.z);
    if (grain > 0.0f)
    {
        uint3 param_31 = uint3(px, frame ^ 2654435769u);
        uint3 hg = presentHash(param_31);
        uint param_32 = hg.x;
        uint param_33 = hg.y;
        c = clamp(c * (1.0f + (grain * ((presentUnit(param_32) + presentUnit(param_33)) - 1.0f))), 0.0f.xxx, 1.0f.xxx);
    }
    float3 _1132;
    if (grain > 0.0f)
    {
        float3 param_34 = c;
        float param_35 = flo;
        float param_36 = cap;
        float3 _1141 = presentContrast(param_34, param_35, param_36);
        _1132 = _1141;
    }
    else
    {
        _1132 = visual;
    }
    float3 s = _1132;
    float3 lo3 = s * 12.9200000762939453125f;
    float3 hi3 = (pow(max(s, 0.003130800090730190277099609375f.xxx), 0.4166666567325592041015625f.xxx) * 1.05499994754791259765625f) - 0.054999999701976776123046875f.xxx;
    bool3 _1167 = bool3(s.x <= 0.003130800090730190277099609375f.xxx.x, s.y <= 0.003130800090730190277099609375f.xxx.y, s.z <= 0.003130800090730190277099609375f.xxx.z);
    float3 e = float3(_1167.x ? lo3.x : hi3.x, _1167.y ? lo3.y : hi3.y, _1167.z ? lo3.z : hi3.z);
    float levels = pu_overlay0.w;
    if (levels > 0.0f)
    {
        if (light)
        {
            e = floor(e * levels) / levels.xxx;
        }
        else
        {
            if (dark)
            {
                e = min(ceil(e * levels) / levels.xxx, 1.0f.xxx);
            }
            else
            {
                if (pu_post0.w > 0.0f)
                {
                    uint param_37 = hd.x;
                    uint param_38 = hd.y;
                    float tri = (presentUnit(param_37) + presentUnit(param_38)) - 1.0f;
                    uint param_39 = hd.x;
                    float rect = presentUnit(param_39) - 0.5f;
                    float param_40 = e.x;
                    float param_41 = levels;
                    float param_42 = tri;
                    float param_43 = rect;
                    float param_44 = e.y;
                    float param_45 = levels;
                    float param_46 = tri;
                    float param_47 = rect;
                    float param_48 = e.z;
                    float param_49 = levels;
                    float param_50 = tri;
                    float param_51 = rect;
                    e = float3(presentDither(param_40, param_41, param_42, param_43), presentDither(param_44, param_45, param_46, param_47), presentDither(param_48, param_49, param_50, param_51));
                }
            }
        }
    }
    float _1257;
    if (light || dark)
    {
        _1257 = 1.0f;
    }
    else
    {
        _1257 = pu_overlay3.x;
    }
    float alpha = _1257;
    if (pu_overlay1.w > 0.5f)
    {
        e *= alpha;
    }
    oColor = float4(e, alpha);
    oHist = float4(visual, 1.0f);
}

SPIRV_Cross_Output oscillux_present(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    vUV = stage_input.vUV;
    oscillux_present_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oColor = oColor;
    stage_output.oHist = oHist;
    return stage_output;
}
