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
        bool _78;
        if (!over)
        {
            _78 = uW.Load(int3(cell, 0)).x != 65535u;
        }
        else
        {
            _78 = over;
        }
        over = _78;
    }
    uint now = askBits & 15u;
    uint recent = askBits >> 4u;
    if (now != 0u)
    {
        bool _96 = (now & 3u) == 0u;
        bool _102;
        if (_96)
        {
            _102 = (recent & 3u) != 0u;
        }
        else
        {
            _102 = _96;
        }
        if (_102)
        {
            now |= (((recent & 1u) != 0u) ? 1u : 2u);
        }
        bool _115 = (now & 12u) == 0u;
        bool _121;
        if (_115)
        {
            _121 = (recent & 12u) != 0u;
        }
        else
        {
            _121 = _115;
        }
        if (_121)
        {
            now |= (((recent & 4u) != 0u) ? 4u : 8u);
        }
    }
    uint4 _137 = now.xxxx & uint4(1u, 2u, 4u, 8u);
    bool4 asks = bool4(_137.x != uint4(0u, 0u, 0u, 0u).x, _137.y != uint4(0u, 0u, 0u, 0u).y, _137.z != uint4(0u, 0u, 0u, 0u).z, _137.w != uint4(0u, 0u, 0u, 0u).w);
    uint4 last = uG.Load(int3(int2(0, 0), 0));
    uint previous = last.y + (((last.x >> 8u) & 1u) * 65025u);
    uint _163;
    if (previous > refill)
    {
        _163 = previous - refill;
    }
    else
    {
        _163 = 0u;
    }
    uint deficit = _163;
    uint _177;
    if (refill > previous)
    {
        _177 = refill - previous;
    }
    else
    {
        _177 = 0u;
    }
    uint credit = min(65025u, (last.w + _177));
    uint redEarned = ((last.x >> 10u) & 7u) + refill;
    uint redRefill = redEarned / 8u;
    uint _204;
    if (last.z > redRefill)
    {
        _204 = last.z - redRefill;
    }
    else
    {
        _204 = 0u;
    }
    uint redDeficit = _204;
    bool lastRedDown = ((last.x >> 9u) & 1u) != 0u;
    bool askUp = over && asks.x;
    bool askDown = over && asks.y;
    bool askRedUp = over && asks.z;
    bool askRedDown = over && asks.w;
    bool askLuma = askUp || askDown;
    bool askRed = askRedUp || askRedDown;
    bool _250 = deficit == 0u;
    bool _260;
    if (_250)
    {
        _260 = (!(askUp && askDown)) || (credit >= 65025u);
    }
    else
    {
        _260 = _250;
    }
    bool lumaReady = _260;
    bool redReady = redDeficit == 0u;
    bool _268 = (!askLuma) || lumaReady;
    bool _275;
    if (_268)
    {
        _275 = (!askRed) || redReady;
    }
    else
    {
        _275 = _268;
    }
    bool go = _275;
    bool grantUp = askUp && go;
    bool grantDown = askDown && go;
    if (grantUp || grantDown)
    {
        deficit = (grantUp && grantDown) ? 130050u : 65025u;
        credit = 0u;
    }
    bool _297 = askRedUp && go;
    bool _304;
    if (_297)
    {
        _304 = (!askRedDown) || lastRedDown;
    }
    else
    {
        _304 = _297;
    }
    bool grantRedUp = _304;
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
