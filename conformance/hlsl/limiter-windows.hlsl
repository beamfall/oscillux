// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/limiter/windows.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer LimiterBlock : register(b0)
{
    float4 lu_limiter0 : packoffset(c0);
    float4 lu_limiter1 : packoffset(c1);
};

Texture2D<uint4> uC : register(t0);
SamplerState uSamp : register(s0);

static float4 gl_FragCoord;
static uint4 oW;

struct SPIRV_Cross_Input
{
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    uint4 oW : SV_Target0;
};

void oscillux_limiter_windows_inner()
{
    int2 o = int2(gl_FragCoord.xy);
    int cols = int(lu_limiter0.x);
    int rows = int(lu_limiter0.y);
    uint limit = uint(lu_limiter0.z);
    uint over = 0u;
    bool _47 = lu_limiter1.z > 0.0f;
    bool _54;
    if (_47)
    {
        _54 = lu_limiter1.w > 0.0f;
    }
    else
    {
        _54 = _47;
    }
    if (_54)
    {
        over = uC.Load(int3(o, 0)).z;
    }
    else
    {
        bool _78 = (o.x + cols) <= 16;
        bool _87;
        if (_78)
        {
            _87 = (o.y + rows) <= 9;
        }
        else
        {
            _87 = _78;
        }
        if (_87)
        {
            uint sum = 0u;
            for (int y = o.y; y < (o.y + rows); y++)
            {
                for (int x = o.x; x < (o.x + cols); x++)
                {
                    sum += uC.Load(int3(int2(x, y), 0)).x;
                }
            }
            over = uint(sum > limit);
        }
    }
    oW = uint4(over, 0u, 0u, 0u);
}

SPIRV_Cross_Output oscillux_limiter_windows(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    oscillux_limiter_windows_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oW = oW;
    return stage_output;
}
