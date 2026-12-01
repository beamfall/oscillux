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
    return uSrc.SampleLevel(uSamp, uv, 0.0f).xyz;
}

float3 bloomUp(float2 uv, float2 t)
{
    float2 param = uv;
    float3 s = bloomTap(param) * 4.0f;
    float2 param_1 = uv + float2(-t.x, 0.0f);
    float2 param_2 = uv + float2(t.x, 0.0f);
    float2 param_3 = uv + float2(0.0f, -t.y);
    float2 param_4 = uv + float2(0.0f, t.y);
    s += ((((bloomTap(param_1) + bloomTap(param_2)) + bloomTap(param_3)) + bloomTap(param_4)) * 2.0f);
    float2 param_5 = uv - t;
    float2 param_6 = uv + t;
    float2 param_7 = uv + float2(-t.x, t.y);
    float2 param_8 = uv + float2(t.x, -t.y);
    s += (((bloomTap(param_5) + bloomTap(param_6)) + bloomTap(param_7)) + bloomTap(param_8));
    return s * 0.0625f;
}

void oscillux_bloom_up_inner()
{
    float2 t = bu_bloom0.xy;
    float2 param = vUV;
    float2 param_1 = t * bu_bloom1.y;
    float3 c = bloomUp(param, param_1);
    oColor = float4(max(c, 0.0f.xxx), 1.0f);
}

SPIRV_Cross_Output oscillux_bloom_up(SPIRV_Cross_Input stage_input)
{
    vUV = stage_input.vUV;
    oscillux_bloom_up_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oColor = oColor;
    return stage_output;
}
