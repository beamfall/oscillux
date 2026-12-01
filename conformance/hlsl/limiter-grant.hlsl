// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/limiter/grant.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

cbuffer LimiterBlock : register(b0)
{
    float4 lu_limiter0 : packoffset(c0);
    float4 lu_limiter1 : packoffset(c1);
};

Texture2D<uint4> uC : register(t0);
SamplerState uSamp : register(s0);
Texture2D<uint4> uW : register(t1);
Texture2D<uint4> uG : register(t2);

static uint4 oG;

struct SPIRV_Cross_Output
{
    uint4 oG : SV_Target0;
};

void oscillux_limiter_grant_inner()
{
    uint refill = uint(lu_limiter0.w);
    uint askBits = 0u;
    bool over = false;
    for (int k = 0; k < 144; k++)
    {
        int2 cell = int2(k % 16, k / 16);
        askBits |= uC.Load(int3(cell, 0)).y;
        bool _77;
        if (!over)
        {
            _77 = uW.Load(int3(cell, 0)).x != 0u;
        }
        else
        {
            _77 = over;
        }
        over = _77;
    }
    uint now = askBits & 15u;
    uint recent = askBits >> 4u;
    if (now != 0u)
    {
        bool _95 = (now & 3u) == 0u;
        bool _101;
        if (_95)
        {
            _101 = (recent & 3u) != 0u;
        }
        else
        {
            _101 = _95;
        }
        if (_101)
        {
            now |= (((recent & 1u) != 0u) ? 1u : 2u);
        }
        bool _114 = (now & 12u) == 0u;
        bool _120;
        if (_114)
        {
            _120 = (recent & 12u) != 0u;
        }
        else
        {
            _120 = _114;
        }
        if (_120)
        {
            now |= (((recent & 4u) != 0u) ? 4u : 8u);
        }
    }
    uint4 _136 = now.xxxx & uint4(1u, 2u, 4u, 8u);
    bool4 asks = bool4(_136.x != uint4(0u, 0u, 0u, 0u).x, _136.y != uint4(0u, 0u, 0u, 0u).y, _136.z != uint4(0u, 0u, 0u, 0u).z, _136.w != uint4(0u, 0u, 0u, 0u).w);
    uint4 last = uG.Load(int3(int2(0, 0), 0));
    uint previous = last.y + (((last.x >> 8u) & 1u) * 65025u);
    uint _162;
    if (previous > refill)
    {
        _162 = previous - refill;
    }
    else
    {
        _162 = 0u;
    }
    uint deficit = _162;
    uint _176;
    if (refill > previous)
    {
        _176 = refill - previous;
    }
    else
    {
        _176 = 0u;
    }
    uint credit = min(65025u, (last.w + _176));
    uint redEarned = ((last.x >> 10u) & 7u) + refill;
    uint redRefill = redEarned / 8u;
    uint _203;
    if (last.z > redRefill)
    {
        _203 = last.z - redRefill;
    }
    else
    {
        _203 = 0u;
    }
    uint redDeficit = _203;
    bool lastRedDown = ((last.x >> 9u) & 1u) != 0u;
    bool askUp = over && asks.x;
    bool askDown = over && asks.y;
    bool askRedUp = over && asks.z;
    bool askRedDown = over && asks.w;
    bool askLuma = askUp || askDown;
    bool askRed = askRedUp || askRedDown;
    bool _249 = deficit == 0u;
    bool _259;
    if (_249)
    {
        _259 = (!(askUp && askDown)) || (credit >= 65025u);
    }
    else
    {
        _259 = _249;
    }
    bool lumaReady = _259;
    bool redReady = redDeficit == 0u;
    bool _267 = (!askLuma) || lumaReady;
    bool _274;
    if (_267)
    {
        _274 = (!askRed) || redReady;
    }
    else
    {
        _274 = _267;
    }
    bool go = _274;
    bool grantUp = askUp && go;
    bool grantDown = askDown && go;
    if (grantUp || grantDown)
    {
        deficit = (grantUp && grantDown) ? 130050u : 65025u;
        credit = 0u;
    }
    bool _296 = askRedUp && go;
    bool _303;
    if (_296)
    {
        _303 = (!askRedDown) || lastRedDown;
    }
    else
    {
        _303 = _296;
    }
    bool grantRedUp = _303;
    bool grantRedDown = (askRedDown && go) && (!grantRedUp);
    if (grantRedUp || grantRedDown)
    {
        redDeficit = 65025u;
        lastRedDown = grantRedDown;
    }
    uint admitted = ((uint((!over) || grantUp) | (((!over) || grantDown) ? 2u : 0u)) | (((!over) || grantRedUp) ? 4u : 0u)) | (((!over) || grantRedDown) ? 8u : 0u);
    uint high = uint(deficit > 65025u);
    uint held = (askBits & 15u) & (~admitted);
    oG = uint4((((admitted | (held << 4u)) | (high << 8u)) | (lastRedDown ? 512u : 0u)) | ((redEarned & 7u) << 10u), deficit - (high * 65025u), redDeficit, credit);
}

SPIRV_Cross_Output oscillux_limiter_grant()
{
    oscillux_limiter_grant_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oG = oG;
    return stage_output;
}
