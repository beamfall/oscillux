// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/limiter/cells.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer LimiterBlock : register(b0)
{
    float4 lu_limiter0 : packoffset(c0);
    float4 lu_limiter1 : packoffset(c1);
};

Texture2D<uint4> uS : register(t0);
SamplerState uSamp : register(s0);

static float4 gl_FragCoord;
static uint4 oC;

struct SPIRV_Cross_Input
{
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    uint4 oC : SV_Target0;
};

uint cellsMeasure(uint4 s, int q)
{
    if (q == 0)
    {
        return s.x;
    }
    uint _31;
    if (q < 3)
    {
        _31 = s.z;
    }
    else
    {
        _31 = s.w;
    }
    uint v = _31;
    uint _46;
    if ((q & 1) != 0)
    {
        _46 = v & 65535u;
    }
    else
    {
        _46 = v >> 16u;
    }
    return _46;
}

void oscillux_limiter_cells_inner()
{
    int2 cell = int2(gl_FragCoord.xy);
    int2 b0 = cell * int2(4, 4);
    uint count = 0u;
    uint asks = 0u;
    uint4 dirs = uint4(0u, 0u, 0u, 0u);
    for (int j = 0; j < 4; j++)
    {
        for (int i = 0; i < 4; i++)
        {
            uint4 s = uS.Load(int3(b0 + int2(i, j), 0));
            count += s.x;
            asks |= s.y;
            dirs += uint4(s.z & 65535u, s.z >> 16u, s.w & 65535u, s.w >> 16u);
        }
    }
    int bc = int(lu_limiter1.z);
    int br = int(lu_limiter1.w);
    uint over = 0u;
    if ((bc > 0) && (br > 0))
    {
        uint limit = uint(lu_limiter0.z);
        int x1 = min((((b0.x + 4) - 1) + bc), 64);
        int y1 = min((((b0.y + 4) - 1) + br), 36);
        uint win[16];
        for (int q = 0; q < 5; q++)
        {
            for (int k = 0; k < 16; k++)
            {
                win[k] = 0u;
            }
            for (int x = b0.x; x < x1; x++)
            {
                uint col0 = 0u;
                uint col1 = 0u;
                uint col2 = 0u;
                uint col3 = 0u;
                for (int y = b0.y; y < y1; y++)
                {
                    uint4 param = uS.Load(int3(int2(x, y), 0));
                    int param_1 = q;
                    uint v = cellsMeasure(param, param_1);
                    int d = y - b0.y;
                    if (d < br)
                    {
                        col0 += v;
                    }
                    bool _261 = d >= 1;
                    bool _268;
                    if (_261)
                    {
                        _268 = d < (1 + br);
                    }
                    else
                    {
                        _268 = _261;
                    }
                    if (_268)
                    {
                        col1 += v;
                    }
                    bool _276 = d >= 2;
                    bool _283;
                    if (_276)
                    {
                        _283 = d < (2 + br);
                    }
                    else
                    {
                        _283 = _276;
                    }
                    if (_283)
                    {
                        col2 += v;
                    }
                    bool _290 = d >= 3;
                    bool _297;
                    if (_290)
                    {
                        _297 = d < (3 + br);
                    }
                    else
                    {
                        _297 = _290;
                    }
                    if (_297)
                    {
                        col3 += v;
                    }
                }
                for (int i_1 = 0; i_1 < 4; i_1++)
                {
                    int e = (x - b0.x) - i_1;
                    if ((e >= 0) && (e < bc))
                    {
                        win[i_1] += col0;
                        int _335 = 4 + i_1;
                        win[_335] += col1;
                        int _343 = 8 + i_1;
                        win[_343] += col2;
                        int _351 = 12 + i_1;
                        win[_351] += col3;
                    }
                }
            }
            for (int j_1 = 0; j_1 < 4; j_1++)
            {
                for (int i_2 = 0; i_2 < 4; i_2++)
                {
                    bool _383 = ((b0.x + i_2) + bc) <= 64;
                    bool _393;
                    if (_383)
                    {
                        _393 = ((b0.y + j_1) + br) <= 36;
                    }
                    else
                    {
                        _393 = _383;
                    }
                    bool _404;
                    if (_393)
                    {
                        _404 = win[(4 * j_1) + i_2] > limit;
                    }
                    else
                    {
                        _404 = _393;
                    }
                    if (_404)
                    {
                        over |= (1u << uint((4 * j_1) + i_2));
                    }
                }
            }
        }
    }
    oC = uint4(count, asks & 255u, over, max(max(dirs.x, dirs.y), max(dirs.z, dirs.w)));
}

SPIRV_Cross_Output oscillux_limiter_cells(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    oscillux_limiter_cells_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oC = oC;
    return stage_output;
}
