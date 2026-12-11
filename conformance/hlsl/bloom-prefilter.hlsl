// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/present/bloom.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer BloomBlock : register(b0)
{
    float4 bu_bloom0 : packoffset(c0);
    float4 bu_bloom1 : packoffset(c1);
};

Texture2D<float4> uSrc : register(t0);
SamplerState uSamp : register(s0);
Texture2D<float4> uSrcB : register(t1);

static float2 vUV;
static float4 oColor;

struct SPIRV_Cross_Input
{
    float2 vUV : TEXCOORD0;
};

struct SPIRV_Cross_Output
{
    float4 oColor : SV_Target0;
};

float3 bloomTap(float2 uv)
{
    float e = bu_bloom1.x;
    float3 a = uSrc.SampleLevel(uSamp, uv, 0.0f).xyz;
    float3 _64;
    if (e >= 1.0f)
    {
        _64 = a;
    }
    else
    {
        _64 = lerp(uSrcB.SampleLevel(uSamp, uv, 0.0f).xyz, a, e.xxx);
    }
    return _64;
}

float bloomKaris(float3 c)
{
    return 1.0f / (1.0f + dot(c, float3(0.2125999927520751953125f, 0.715200006961822509765625f, 0.072200000286102294921875f)));
}

float3 bloomDown(float2 uv, float2 t, bool karis)
{
    float2 param = uv + (t * (-2.0f).xx);
    float3 a = bloomTap(param);
    float2 param_1 = uv + (t * float2(0.0f, -2.0f));
    float3 b = bloomTap(param_1);
    float2 param_2 = uv + (t * float2(2.0f, -2.0f));
    float3 c = bloomTap(param_2);
    float2 param_3 = uv + (t * (-1.0f).xx);
    float3 d = bloomTap(param_3);
    float2 param_4 = uv + (t * float2(1.0f, -1.0f));
    float3 e = bloomTap(param_4);
    float2 param_5 = uv + (t * float2(-2.0f, 0.0f));
    float3 f = bloomTap(param_5);
    float2 param_6 = uv;
    float3 g = bloomTap(param_6);
    float2 param_7 = uv + (t * float2(2.0f, 0.0f));
    float3 h = bloomTap(param_7);
    float2 param_8 = uv + (t * float2(-1.0f, 1.0f));
    float3 i = bloomTap(param_8);
    float2 param_9 = uv + (t * 1.0f.xx);
    float3 j = bloomTap(param_9);
    float2 param_10 = uv + (t * float2(-2.0f, 2.0f));
    float3 k = bloomTap(param_10);
    float2 param_11 = uv + (t * float2(0.0f, 2.0f));
    float3 l = bloomTap(param_11);
    float2 param_12 = uv + (t * 2.0f.xx);
    float3 m = bloomTap(param_12);
    float3 box0 = (((d + e) + i) + j) * 0.25f;
    float3 box1 = (((a + b) + f) + g) * 0.25f;
    float3 box2 = (((b + c) + g) + h) * 0.25f;
    float3 box3 = (((f + g) + k) + l) * 0.25f;
    float3 box4 = (((g + h) + l) + m) * 0.25f;
    float4 w = 0.125f.xxxx;
    float w0 = 0.5f;
    if (karis)
    {
        float3 param_13 = box0;
        w0 *= bloomKaris(param_13);
        float3 param_14 = box1;
        float3 param_15 = box2;
        float3 param_16 = box3;
        float3 param_17 = box4;
        w *= float4(bloomKaris(param_14), bloomKaris(param_15), bloomKaris(param_16), bloomKaris(param_17));
    }
    float3 sum = ((((box0 * w0) + (box1 * w.x)) + (box2 * w.y)) + (box3 * w.z)) + (box4 * w.w);
    return sum / ((((w0 + w.x) + w.y) + w.z) + w.w).xxx;
}

float3 bloomKnee(float3 c, float threshold, float knee)
{
    if (threshold <= 0.0f)
    {
        return max(c, 0.0f.xxx);
    }
    float k = min(knee, threshold);
    float br = max(c.x, max(c.y, c.z));
    float soft = clamp((br - threshold) + k, 0.0f, 2.0f * k);
    soft = (soft * soft) / ((4.0f * k) + 9.9999997473787516355514526367188e-06f);
    return c * (max(soft, br - threshold) / max(br, 9.9999997473787516355514526367188e-06f));
}

void oscillux_bloom_prefilter_inner()
{
    float2 t = bu_bloom0.xy;
    float2 param = vUV;
    float2 param_1 = t;
    bool param_2 = true;
    float3 param_3 = bloomDown(param, param_1, param_2);
    float param_4 = bu_bloom0.z;
    float param_5 = max(bu_bloom0.w, 9.9999997473787516355514526367188e-05f);
    float3 c = bloomKnee(param_3, param_4, param_5);
    oColor = float4(max(c, 0.0f.xxx), 1.0f);
}

SPIRV_Cross_Output oscillux_bloom_prefilter(SPIRV_Cross_Input stage_input)
{
    vUV = stage_input.vUV;
    oscillux_bloom_prefilter_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oColor = oColor;
    return stage_output;
}
