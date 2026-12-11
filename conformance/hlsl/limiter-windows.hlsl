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
    int2 cell = int2(gl_FragCoord.xy);
    int2 b0 = cell * int2(4, 4);
    uint mask = 0u;
    int bc = int(lu_limiter1.z);
    int br = int(lu_limiter1.w);
    if ((bc > 0) && (br > 0))
    {
        int2 o0 = max(((b0 - int2(bc, br)) + int2(1, 1)), int2(0, 0)) / int2(4, 4);
        for (int oy = o0.y; (oy <= cell.y) && (mask != 65535u); oy++)
        {
            for (int ox = o0.x; (ox <= cell.x) && (mask != 65535u); ox++)
            {
                uint over = uC.Load(int3(int2(ox, oy), 0)).z;
                if (over == 0u)
                {
                    continue;
                }
                for (int k = 0; k < 16; k++)
                {
                    if (((over >> uint(k)) & 1u) == 0u)
                    {
                        continue;
                    }
                    int2 org = (int2(ox, oy) * int2(4, 4)) + int2(k % 4, k / 4);
                    int2 lo = max(org, b0) - b0;
                    int2 hi = min((org + int2(bc, br)), (b0 + int2(4, 4))) - b0;
                    bool _171 = lo.x >= hi.x;
                    bool _180;
                    if (!_171)
                    {
                        _180 = lo.y >= hi.y;
                    }
                    else
                    {
                        _180 = _171;
                    }
                    if (_180)
                    {
                        continue;
                    }
                    uint row = ((1u << uint(hi.x)) - 1u) & (~((1u << uint(lo.x)) - 1u));
                    for (int j = lo.y; j < hi.y; j++)
                    {
                        mask |= (row << uint(4 * j));
                    }
                }
            }
        }
    }
    else
    {
        int cols = int(lu_limiter0.x);
        int rows = int(lu_limiter0.y);
        uint limit = uint(lu_limiter0.z);
        int _243 = max(((cell.y - rows) + 1), 0);
        for (int oy_1 = _243; (oy_1 <= cell.y) && (mask == 0u); oy_1++)
        {
            int _262 = max(((cell.x - cols) + 1), 0);
            for (int ox_1 = _262; (ox_1 <= cell.x) && (mask == 0u); ox_1++)
            {
                bool _278 = (ox_1 + cols) > 16;
                bool _287;
                if (!_278)
                {
                    _287 = (oy_1 + rows) > 9;
                }
                else
                {
                    _287 = _278;
                }
                if (_287)
                {
                    continue;
                }
                uint sum = 0u;
                uint dirs = 0u;
                for (int y = oy_1; y < (oy_1 + rows); y++)
                {
                    for (int x = ox_1; x < (ox_1 + cols); x++)
                    {
                        uint4 c = uC.Load(int3(int2(x, y), 0));
                        sum += c.x;
                        dirs += c.w;
                    }
                }
                if ((sum > limit) || (dirs > limit))
                {
                    mask = 65535u;
                }
            }
        }
    }
    oW = uint4((~mask) & 65535u, 0u, 0u, 0u);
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
