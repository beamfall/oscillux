// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/limiter/reduce.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer LimiterBlock : register(b0)
{
    float4 lu_limiter0 : packoffset(c0);
    float4 lu_limiter1 : packoffset(c1);
};

Texture2D<uint4> uRows : register(t0);
SamplerState uSamp : register(s0);

static float4 gl_FragCoord;
static uint4 oS;

struct SPIRV_Cross_Input
{
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    uint4 oS : SV_Target0;
};

uint2 spvTextureSize(Texture2D<uint4> Tex, uint Level, out uint Param)
{
    uint2 ret;
    Tex.GetDimensions(Level, ret.x, ret.y, Param);
    return ret;
}

void oscillux_limiter_reduce_inner()
{
    int2 b = int2(gl_FragCoord.xy);
    uint _33_dummy_parameter;
    int height = int2(spvTextureSize(uRows, uint(0), _33_dummy_parameter)).y;
    int y0 = (b.y * height) / 36;
    int y1 = ((b.y + 1) * height) / 36;
    uint count = 0u;
    uint bits = 0u;
    uint floorCount = 0u;
    uint4 luma = uint4(0u, 0u, 0u, 0u);
    uint4 red = uint4(0u, 0u, 0u, 0u);
    for (int y = y0; y < y1; y++)
    {
        uint4 r = uRows.Load(int3(int2(b.x, y), 0));
        count += r.x;
        bits |= (r.y & 255u);
        floorCount += (r.y >> 8u);
        luma += ((r.z.xxxx >> uint4(0u, 8u, 16u, 24u)) & uint4(255u, 255u, 255u, 255u));
        red += ((r.w.xxxx >> uint4(0u, 8u, 16u, 24u)) & uint4(255u, 255u, 255u, 255u));
    }
    int4 l = int4(luma);
    int4 c = int4(red);
    int net = (((int(floorCount) + abs(l.x - l.y)) + abs(l.z - l.w)) + abs(c.x - c.y)) + abs(c.z - c.w);
    oS = uint4(min(count, uint(net)), bits, 0u, 0u);
}

SPIRV_Cross_Output oscillux_limiter_reduce(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    oscillux_limiter_reduce_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oS = oS;
    return stage_output;
}
