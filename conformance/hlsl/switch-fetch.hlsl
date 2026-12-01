// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/switch/switch.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

struct TransitionInputs
{
    float3 from;
    float3 to;
    float3 photo;
    float p;
    float beatPhase;
    float energy;
    float focus;
    float motion;
    float aspect;
};

cbuffer SwitchBlock : register(b0)
{
    float4 su_switch0 : packoffset(c0);
    float4 su_switch1 : packoffset(c1);
    float4 su_size : packoffset(c2);
};

Texture2D<float4> uFrom : register(t0);
SamplerState uSamp : register(s0);
Texture2D<float4> uTo : register(t1);
Texture2D<float4> uPhoto : register(t2);

static float4 gl_FragCoord;
static float4 oColor;

struct SPIRV_Cross_Input
{
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    float4 oColor : SV_Target0;
};

uint2 spvTextureSize(Texture2D<float4> Tex, uint Level, out uint Param)
{
    uint2 ret;
    Tex.GetDimensions(Level, ret.x, ret.y, Param);
    return ret;
}

float3 oscTapFrom(float2 uv)
{
    uint _83_dummy_parameter;
    int2 n = int2(spvTextureSize(uFrom, uint(0), _83_dummy_parameter));
    float2 f = (uv * float2(n)) - 0.5f.xx;
    float2 b = floor(f);
    float2 a = f - b;
    int2 i0 = clamp(int2(b), int2(0, 0), n - int2(1, 1));
    int2 i1 = clamp(int2(b) + int2(1, 1), int2(0, 0), n - int2(1, 1));
    float3 c00 = uFrom.Load(int3(int2(i0.x, i0.y), 0)).xyz;
    float3 c10 = uFrom.Load(int3(int2(i1.x, i0.y), 0)).xyz;
    float3 c01 = uFrom.Load(int3(int2(i0.x, i1.y), 0)).xyz;
    float3 c11 = uFrom.Load(int3(int2(i1.x, i1.y), 0)).xyz;
    return lerp(lerp(c00, c10, a.x.xxx), lerp(c01, c11, a.x.xxx), a.y.xxx);
}

float3 oscTapTo(float2 uv)
{
    uint _193_dummy_parameter;
    int2 n = int2(spvTextureSize(uTo, uint(0), _193_dummy_parameter));
    float2 f = (uv * float2(n)) - 0.5f.xx;
    float2 b = floor(f);
    float2 a = f - b;
    int2 i0 = clamp(int2(b), int2(0, 0), n - int2(1, 1));
    int2 i1 = clamp(int2(b) + int2(1, 1), int2(0, 0), n - int2(1, 1));
    float3 c00 = uTo.Load(int3(int2(i0.x, i0.y), 0)).xyz;
    float3 c10 = uTo.Load(int3(int2(i1.x, i0.y), 0)).xyz;
    float3 c01 = uTo.Load(int3(int2(i0.x, i1.y), 0)).xyz;
    float3 c11 = uTo.Load(int3(int2(i1.x, i1.y), 0)).xyz;
    return lerp(lerp(c00, c10, a.x.xxx), lerp(c01, c11, a.x.xxx), a.y.xxx);
}

float3 oscTapPhoto(float2 uv)
{
    uint _296_dummy_parameter;
    int2 n = int2(spvTextureSize(uPhoto, uint(0), _296_dummy_parameter));
    float2 f = (uv * float2(n)) - 0.5f.xx;
    float2 b = floor(f);
    float2 a = f - b;
    int2 i0 = clamp(int2(b), int2(0, 0), n - int2(1, 1));
    int2 i1 = clamp(int2(b) + int2(1, 1), int2(0, 0), n - int2(1, 1));
    float3 c00 = uPhoto.Load(int3(int2(i0.x, i0.y), 0)).xyz;
    float3 c10 = uPhoto.Load(int3(int2(i1.x, i0.y), 0)).xyz;
    float3 c01 = uPhoto.Load(int3(int2(i0.x, i1.y), 0)).xyz;
    float3 c11 = uPhoto.Load(int3(int2(i1.x, i1.y), 0)).xyz;
    return lerp(lerp(c00, c10, a.x.xxx), lerp(c01, c11, a.x.xxx), a.y.xxx);
}

float oscSwitchKey(float3 c, float focus)
{
    float y = max(dot(c, float3(0.2125999927520751953125f, 0.715200006961822509765625f, 0.072200000286102294921875f)), 0.0f);
    float k = y / (y + 0.180000007152557373046875f);
    return clamp(0.5f + ((k - 0.5f) * (1.0f + (3.0f * focus))), 0.0f, 1.0f);
}

float3 oscSwitchGuard(float3 c, float3 ref)
{
    float3 d = c - ref;
    float added = dot(max(d, 0.0f.xxx), float3(0.2125999927520751953125f, 0.715200006961822509765625f, 0.072200000286102294921875f));
    float3 _431;
    if (added > 0.039999999105930328369140625f)
    {
        _431 = ref + (d * (0.039999999105930328369140625f / added));
    }
    else
    {
        _431 = c;
    }
    return _431;
}

float3 oscSwitchLumaKey(TransitionInputs t, bool photo)
{
    float3 _467;
    if (photo)
    {
        _467 = t.photo;
    }
    else
    {
        _467 = t.from;
    }
    float3 param = _467;
    float param_1 = t.focus;
    float k = oscSwitchKey(param, param_1);
    float m = clamp(t.p + (((t.motion * 0.60000002384185791015625f) * (0.5f - k)) * sin(3.1415927410125732421875f * t.p)), 0.0f, 1.0f);
    float3 ref = lerp(t.from, t.to, t.p.xxx);
    float3 c = lerp(t.from, t.to, m.xxx);
    if (photo)
    {
        float3 ph = max(t.photo, 0.0f.xxx);
        c += ((((ph / (1.0f.xxx + ph)) * ((4.0f * m) * (1.0f - m))) * t.motion) * (0.0599999986588954925537109375f + (0.0599999986588954925537109375f * t.energy)));
    }
    float3 param_2 = c;
    float3 param_3 = ref;
    return oscSwitchGuard(param_2, param_3);
}

float3 oscSwitchMelt(float2 uv, TransitionInputs t)
{
    float x = uv.x * t.aspect;
    float delay = ((0.5f + (0.25f * sin((11.0f * x) + 1.2999999523162841796875f))) + (0.1500000059604644775390625f * sin((23.0f * x) + 4.099999904632568359375f))) + (0.100000001490116119384765625f * sin((41.0f * x) + 2.2000000476837158203125f));
    float order = lerp(delay, (0.550000011920928955078125f * delay) + (0.449999988079071044921875f * uv.y), t.motion);
    float spread = 0.800000011920928955078125f + (1.2000000476837158203125f * t.focus);
    float q = clamp((t.p * (1.0f + spread)) - (order * spread), 0.0f, 1.0f);
    float sag = ((t.motion * (0.07999999821186065673828125f + (0.0599999986588954925537109375f * t.energy))) * q) * q;
    float2 param = float2(uv.x, uv.y - sag);
    float3 outgoing = oscTapFrom(param);
    float3 c = lerp(outgoing, t.to, ((q * q) * (3.0f - (2.0f * q))).xxx);
    float3 param_1 = c;
    float3 param_2 = lerp(t.from, t.to, t.p.xxx);
    return oscSwitchGuard(param_1, param_2);
}

float oscSwitchSmooth(float e0, float e1, float x)
{
    float s = clamp((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return (s * s) * (3.0f - (2.0f * s));
}

float3 oscSwitchLightLeak(float2 uv, TransitionInputs t)
{
    float param = 0.0f;
    float param_1 = 0.0599999986588954925537109375f;
    float param_2 = t.p;
    float env = (oscSwitchSmooth(param, param_1, param_2) * (1.0f - t.p)) * (1.0f - t.p);
    float2 s = float2(uv.x * t.aspect, uv.y);
    float2 c0 = float2((0.1500000059604644775390625f + ((0.5f * t.motion) * t.p)) * t.aspect, 0.20000000298023223876953125f);
    float2 d0 = s - c0;
    float glow = exp((-dot(d0, d0)) / 0.180000007152557373046875f);
    float streak = exp(((-(d0.y + (0.3499999940395355224609375f * d0.x))) * (d0.y + (0.3499999940395355224609375f * d0.x))) / 0.01200000010430812835693359375f);
    float3 warm = float3(1.469352245330810546875f, 0.910998404026031494140625f, 0.4995797574520111083984375f);
    float3 leak = ((warm * ((0.699999988079071044921875f * glow) + (0.300000011920928955078125f * streak))) * env) * (0.026000000536441802978515625f + (0.01200000010430812835693359375f * t.energy));
    float3 param_3 = t.to + leak;
    float3 param_4 = t.to;
    return oscSwitchGuard(param_3, param_4);
}

float3 oscSwitchBeatIris(float2 uv, TransitionInputs t)
{
    float d = length((uv - 0.5f.xx) * float2(t.aspect, 1.0f));
    float rMax = 0.5f * sqrt((t.aspect * t.aspect) + 1.0f);
    float w = 0.039999999105930328369140625f - (0.034000001847743988037109375f * t.focus);
    float win = sin(3.1415927410125732421875f * t.p);
    float kick = 1.0f - t.beatPhase;
    float r = lerp(-w, rMax + w, t.p) + ((((t.motion * (0.0199999995529651641845703125f + (0.0199999995529651641845703125f * t.energy))) * kick) * kick) * win);
    float param = r - w;
    float param_1 = r + w;
    float param_2 = d;
    float mask = 1.0f - oscSwitchSmooth(param, param_1, param_2);
    float3 ref = lerp(t.from, t.to, mask.xxx);
    float e = (d - r) / ((2.0f * w) + 0.00999999977648258209228515625f);
    float3 rim = float3(1.095775127410888671875f, 0.98619759082794189453125f, 0.8547046184539794921875f);
    float3 param_3 = ref + (((rim * exp((-e) * e)) * win) * (0.026000000536441802978515625f + (0.01200000010430812835693359375f * t.energy)));
    float3 param_4 = ref;
    return oscSwitchGuard(param_3, param_4);
}

float3 transition(int style, float2 uv, TransitionInputs t)
{
    if (style == 1)
    {
        TransitionInputs param = t;
        bool param_1 = true;
        return oscSwitchLumaKey(param, param_1);
    }
    if (style == 2)
    {
        float2 param_2 = uv;
        TransitionInputs param_3 = t;
        return oscSwitchMelt(param_2, param_3);
    }
    if (style == 3)
    {
        float2 param_4 = uv;
        TransitionInputs param_5 = t;
        return oscSwitchLightLeak(param_4, param_5);
    }
    if (style == 4)
    {
        float2 param_6 = uv;
        TransitionInputs param_7 = t;
        return oscSwitchBeatIris(param_6, param_7);
    }
    TransitionInputs param_8 = t;
    bool param_9 = false;
    return oscSwitchLumaKey(param_8, param_9);
}

void oscillux_switch_inner()
{
    float2 uv = gl_FragCoord.xy / su_size.xy;
    float2 param = uv;
    TransitionInputs t;
    t.from = oscTapFrom(param);
    float2 param_1 = uv;
    t.to = oscTapTo(param_1);
    float2 param_2 = uv;
    t.photo = oscTapPhoto(param_2);
    t.p = su_switch0.x;
    t.beatPhase = su_switch0.y;
    t.energy = su_switch0.z;
    t.focus = su_switch0.w;
    t.motion = su_switch1.x;
    t.aspect = su_switch1.y;
    int param_3 = int(su_switch1.z + 0.5f);
    float2 param_4 = uv;
    TransitionInputs param_5 = t;
    oColor = float4(transition(param_3, param_4, param_5), 1.0f);
}

SPIRV_Cross_Output oscillux_switch(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    oscillux_switch_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oColor = oColor;
    return stage_output;
}
