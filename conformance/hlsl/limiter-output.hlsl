// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/limiter/output.glsl by glslangValidator 16.6.0 + SPIRV-Cross 2026-07-06T12:43:32 (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

static const int4 _1690[256] = { int4(0, 0, 0, 0), int4(4, 14, 1, 20), int4(8, 28, 3, 40), int4(13, 43, 4, 60), int4(17, 57, 6, 80), int4(21, 71, 7, 99), int4(25, 85, 9, 119), int4(30, 100, 10, 139), int4(34, 114, 11, 159), int4(38, 128, 13, 179), int4(42, 142, 14, 199), int4(47, 157, 16, 219), int4(51, 172, 17, 241), int4(56, 189, 19, 264), int4(61, 206, 21, 288), int4(67, 224, 23, 313), int4(72, 243, 25, 340), int4(78, 263, 27, 367), int4(84, 284, 29, 396), int4(91, 305, 31, 427), int4(97, 328, 33, 458), int4(104, 351, 35, 491), int4(112, 376, 38, 526), int4(119, 402, 41, 562), int4(127, 428, 43, 599), int4(135, 456, 46, 637), int4(144, 484, 49, 677), int4(153, 514, 52, 718), int4(162, 544, 55, 761), int4(171, 576, 58, 805), int4(181, 609, 61, 851), int4(191, 642, 65, 898), int4(201, 677, 68, 947), int4(212, 713, 72, 997), int4(223, 750, 76, 1048), int4(234, 788, 80, 1101), int4(246, 827, 83, 1156), int4(258, 867, 88, 1212), int4(270, 908, 92, 1270), int4(283, 951, 96, 1330), int4(296, 995, 100, 1391), int4(309, 1039, 105, 1453), int4(323, 1085, 110, 1517), int4(337, 1132, 114, 1583), int4(351, 1181, 119, 1651), int4(366, 1230, 124, 1720), int4(381, 1281, 129, 1790), int4(396, 1332, 135, 1863), int4(412, 1385, 140, 1937), int4(428, 1440, 145, 2013), int4(444, 1495, 151, 2090), int4(461, 1552, 157, 2170), int4(478, 1610, 162, 2250), int4(496, 1669, 168, 2333), int4(514, 1729, 175, 2418), int4(532, 1791, 181, 2504), int4(551, 1854, 187, 2592), int4(570, 1918, 194, 2681), int4(590, 1983, 200, 2773), int4(609, 2050, 207, 2866), int4(630, 2118, 214, 2961), int4(650, 2187, 221, 3058), int4(671, 2258, 228, 3157), int4(693, 2330, 235, 3258), int4(714, 2403, 243, 3360), int4(736, 2478, 250, 3464), int4(759, 2554, 258, 3570), int4(782, 2631, 266, 3678), int4(805, 2709, 274, 3788), int4(829, 2789, 282, 3900), int4(853, 2871, 290, 4014), int4(878, 2953, 298, 4129), int4(903, 3037, 307, 4247), int4(928, 3123, 315, 4366), int4(954, 3210, 324, 4488), int4(980, 3298, 333, 4611), int4(1007, 3387, 342, 4736), int4(1034, 3478, 351, 4864), int4(1061, 3571, 360, 4993), int4(1089, 3665, 370, 5124), int4(1118, 3760, 380, 5257), int4(1146, 3857, 389, 5392), int4(1176, 3955, 399, 5530), int4(1205, 4054, 409, 5669), int4(1235, 4155, 419, 5810), int4(1266, 4258, 430, 5953), int4(1297, 4362, 440, 6099), int4(1328, 4467, 451, 6246), int4(1360, 4574, 462, 6395), int4(1392, 4682, 473, 6547), int4(1425, 4792, 484, 6700), int4(1458, 4903, 495, 6856), int4(1491, 5016, 506, 7014), int4(1525, 5131, 518, 7174), int4(1560, 5246, 530, 7335), int4(1594, 5364, 541, 7500), int4(1630, 5482, 553, 7666), int4(1665, 5603, 566, 7834), int4(1702, 5725, 578, 8004), int4(1738, 5848, 590, 8177), int4(1776, 5973, 603, 8352), int4(1813, 6100, 616, 8528), int4(1851, 6228, 629, 8708), int4(1890, 6357, 642, 8889), int4(1929, 6488, 655, 9072), int4(1968, 6621, 668, 9258), int4(2008, 6755, 682, 9445), int4(2048, 6891, 696, 9635), int4(2089, 7029, 710, 9828), int4(2131, 7168, 724, 10022), int4(2172, 7308, 738, 10219), int4(2215, 7451, 752, 10417), int4(2258, 7594, 767, 10619), int4(2301, 7740, 781, 10822), int4(2344, 7887, 796, 11028), int4(2389, 8036, 811, 11235), int4(2433, 8186, 826, 11446), int4(2478, 8338, 842, 11658), int4(2524, 8491, 857, 11873), int4(2570, 8646, 873, 12090), int4(2617, 8803, 889, 12309), int4(2664, 8962, 905, 12530), int4(2712, 9122, 921, 12754), int4(2760, 9284, 937, 12980), int4(2808, 9447, 954, 13209), int4(2857, 9612, 970, 13440), int4(2907, 9779, 987, 13673), int4(2957, 9947, 1004, 13909), int4(3008, 10118, 1021, 14146), int4(3059, 10289, 1039, 14387), int4(3110, 10463, 1056, 14629), int4(3162, 10638, 1074, 14874), int4(3215, 10815, 1092, 15122), int4(3268, 10994, 1110, 15371), int4(3322, 11174, 1128, 15623), int4(3376, 11356, 1146, 15878), int4(3430, 11540, 1165, 16135), int4(3485, 11725, 1184, 16394), int4(3541, 11912, 1203, 16656), int4(3597, 12101, 1222, 16920), int4(3654, 12292, 1241, 17187), int4(3711, 12484, 1260, 17456), int4(3769, 12678, 1280, 17727), int4(3827, 12874, 1300, 18001), int4(3886, 13072, 1320, 18277), int4(3945, 13271, 1340, 18556), int4(4005, 13473, 1360, 18837), int4(4065, 13675, 1381, 19121), int4(4126, 13880, 1401, 19407), int4(4187, 14087, 1422, 19696), int4(4249, 14295, 1443, 19987), int4(4312, 14505, 1464, 20281), int4(4375, 14717, 1486, 20577), int4(4438, 14930, 1507, 20876), int4(4502, 15146, 1529, 21177), int4(4567, 15363, 1551, 21481), int4(4632, 15582, 1573, 21787), int4(4698, 15803, 1595, 22096), int4(4764, 16026, 1618, 22407), int4(4831, 16250, 1640, 22721), int4(4898, 16477, 1663, 23038), int4(4966, 16705, 1686, 23357), int4(5034, 16935, 1710, 23678), int4(5103, 17166, 1733, 24002), int4(5172, 17400, 1757, 24329), int4(5242, 17636, 1780, 24658), int4(5313, 17873, 1804, 24990), int4(5384, 18112, 1828, 25325), int4(5456, 18353, 1853, 25662), int4(5528, 18596, 1877, 26001), int4(5601, 18841, 1902, 26344), int4(5674, 19088, 1927, 26688), int4(5748, 19336, 1952, 27036), int4(5822, 19587, 1977, 27386), int4(5897, 19839, 2003, 27739), int4(5973, 20093, 2028, 28094), int4(6049, 20349, 2054, 28452), int4(6126, 20607, 2080, 28813), int4(6203, 20867, 2107, 29176), int4(6281, 21129, 2133, 29542), int4(6359, 21392, 2160, 29911), int4(6438, 21658, 2186, 30282), int4(6518, 21925, 2213, 30656), int4(6598, 22195, 2241, 31033), int4(6678, 22466, 2268, 31412), int4(6759, 22739, 2296, 31794), int4(6841, 23014, 2323, 32179), int4(6924, 23292, 2351, 32567), int4(7007, 23571, 2379, 32957), int4(7090, 23852, 2408, 33350), int4(7174, 24135, 2436, 33745), int4(7259, 24419, 2465, 34143), int4(7344, 24706, 2494, 34544), int4(7430, 24995, 2523, 34948), int4(7516, 25286, 2553, 35355), int4(7603, 25578, 2582, 35764), int4(7691, 25873, 2612, 36176), int4(7779, 26170, 2642, 36591), int4(7868, 26468, 2672, 37008), int4(7957, 26769, 2702, 37429), int4(8047, 27072, 2733, 37852), int4(8138, 27376, 2764, 38278), int4(8229, 27683, 2795, 38706), int4(8321, 27991, 2826, 39138), int4(8413, 28302, 2857, 39572), int4(8506, 28614, 2889, 40009), int4(8599, 28929, 2920, 40449), int4(8693, 29245, 2952, 40891), int4(8788, 29564, 2985, 41337), int4(8883, 29885, 3017, 41785), int4(8979, 30207, 3049, 42236), int4(9076, 30532, 3082, 42690), int4(9173, 30858, 3115, 43147), int4(9271, 31187, 3148, 43606), int4(9369, 31518, 3182, 44069), int4(9468, 31851, 3215, 44534), int4(9567, 32185, 3249, 45002), int4(9668, 32522, 3283, 45473), int4(9768, 32861, 3317, 45947), int4(9870, 33202, 3352, 46423), int4(9972, 33545, 3386, 46903), int4(10074, 33890, 3421, 47385), int4(10177, 34237, 3456, 47871), int4(10281, 34586, 3492, 48359), int4(10386, 34938, 3527, 48850), int4(10491, 35291, 3563, 49344), int4(10596, 35646, 3599, 49841), int4(10702, 36004, 3635, 50341), int4(10809, 36363, 3671, 50844), int4(10917, 36725, 3707, 51349), int4(11025, 37089, 3744, 51858), int4(11134, 37454, 3781, 52369), int4(11243, 37822, 3818, 52884), int4(11353, 38192, 3856, 53401), int4(11464, 38564, 3893, 53921), int4(11575, 38939, 3931, 54445), int4(11687, 39315, 3969, 54971), int4(11799, 39693, 4007, 55500), int4(11912, 40074, 4046, 56032), int4(12026, 40457, 4084, 56567), int4(12141, 40842, 4123, 57105), int4(12256, 41228, 4162, 57646), int4(12371, 41618, 4201, 58190), int4(12487, 42009, 4241, 58737), int4(12604, 42402, 4281, 59287), int4(12722, 42798, 4320, 59840), int4(12840, 43195, 4361, 60396), int4(12959, 43595, 4401, 60955), int4(13078, 43997, 4442, 61517), int4(13199, 44401, 4482, 62082), int4(13319, 44807, 4523, 62650), int4(13441, 45215, 4565, 63221), int4(13563, 45626, 4606, 63795), int4(13685, 46039, 4648, 64372), int4(13809, 46454, 4690, 64952), int4(13933, 46871, 4732, 65535) };
static const int _2040[256] = { 0, 5092, 10185, 15277, 20369, 25462, 30554, 35646, 40739, 45831, 50923, 56146, 61682, 67524, 73676, 80144, 86931, 94043, 101483, 109255, 117364, 125813, 134607, 143749, 153244, 163095, 173306, 183880, 194821, 206133, 217819, 229883, 242327, 255157, 268373, 281981, 295983, 310382, 325182, 340386, 355996, 372016, 388449, 405298, 422565, 440255, 458369, 476910, 495881, 515286, 535127, 555406, 576126, 597291, 618902, 640963, 663476, 686443, 709868, 733752, 758099, 782910, 808189, 833938, 860159, 886854, 914027, 941680, 969814, 998433, 1027538, 1057133, 1087218, 1117798, 1148873, 1180447, 1212520, 1245097, 1278179, 1311767, 1345865, 1380475, 1415598, 1451237, 1487394, 1524071, 1561270, 1598994, 1637244, 1676023, 1715332, 1755173, 1795550, 1836463, 1877915, 1919907, 1962442, 2005522, 2049149, 2093324, 2138049, 2183328, 2229161, 2275550, 2322497, 2370005, 2418074, 2466708, 2515908, 2565675, 2616012, 2666920, 2718402, 2770458, 2823092, 2876304, 2930097, 2984472, 3039432, 3094977, 3151110, 3207832, 3265145, 3323052, 3381553, 3440650, 3500346, 3560641, 3621538, 3683038, 3745144, 3807855, 3871176, 3935106, 3999648, 4064803, 4130573, 4196960, 4263965, 4331589, 4399836, 4468706, 4538200, 4608321, 4679069, 4750448, 4822457, 4895099, 4968376, 5042288, 5116838, 5192027, 5267856, 5344328, 5421443, 5499204, 5577611, 5656667, 5736372, 5816729, 5897738, 5979402, 6061722, 6144699, 6228335, 6312631, 6397589, 6483210, 6569496, 6656448, 6744068, 6832357, 6921317, 7010948, 7101253, 7192233, 7283889, 7376223, 7469237, 7562930, 7657306, 7752366, 7848110, 7944540, 8041658, 8139465, 8237963, 8337152, 8437035, 8537612, 8638885, 8740855, 8843524, 8946893, 9050964, 9155737, 9261215, 9367397, 9474287, 9581885, 9690192, 9799210, 9908940, 10019383, 10130542, 10242416, 10355008, 10468318, 10582349, 10697100, 10812575, 10928773, 11045697, 11163346, 11281724, 11400831, 11520668, 11641236, 11762538, 11884573, 12007344, 12130852, 12255098, 12380082, 12505807, 12632274, 12759484, 12887438, 13016137, 13145583, 13275776, 13406719, 13538412, 13670857, 13804054, 13938006, 14072712, 14208175, 14344396, 14481375, 14619114, 14757615, 14896878, 15036905, 15177696, 15319253, 15461578, 15604671, 15748533, 15893166, 16038571, 16184750, 16331702, 16479430, 16627934, 16777216 };

cbuffer LimiterBlock : register(b0)
{
    float4 lu_limiter0 : packoffset(c0);
    float4 lu_limiter1 : packoffset(c1);
};

Texture2D<uint4> uG : register(t3);
SamplerState uSamp : register(s0);
Texture2D<uint4> uTrack : register(t2);
Texture2D<float4> uFrame : register(t0);
Texture2D<float4> uHist : register(t1);
Texture2D<uint4> uW : register(t4);

static float4 gl_FragCoord;
static float4 oColor;
static uint4 oTrack;

struct SPIRV_Cross_Input
{
    float4 gl_FragCoord : SV_Position;
};

struct SPIRV_Cross_Output
{
    float4 oColor : SV_Target0;
    uint4 oTrack : SV_Target1;
};

uint2 spvTextureSize(Texture2D<float4> Tex, uint Level, out uint Param)
{
    uint2 ret;
    Tex.GetDimensions(Level, ret.x, ret.y, Param);
    return ret;
}

int3 limiterBytes(float3 c)
{
    return int3(round(c * 255.0f));
}

bool limiterUntracked(uint4 t)
{
    return all(bool4(t.x == uint4(0u, 8192u, 0u, 0u).x, t.y == uint4(0u, 8192u, 0u, 0u).y, t.z == uint4(0u, 8192u, 0u, 0u).z, t.w == uint4(0u, 8192u, 0u, 0u).w));
}

bool limiterValid(uint4 t)
{
    bool _2885 = (t.z & 2147483648u) != 0u;
    bool _2901;
    if (!_2885)
    {
        _2901 = (((t.x | t.y) | t.z) | t.w) == 0u;
    }
    else
    {
        _2901 = _2885;
    }
    return _2901;
}

int limiterLuma(int3 c)
{
    return min(65535, ((_1690[c.x].x + _1690[c.y].y) + _1690[c.z].z)) >> 1;
}

int4 limiterTrackStep(inout int ext, int dist, int up, int v, int stepSize, int dark)
{
    if (up != 0)
    {
        if (((ext - v) >= stepSize) && (v < dark))
        {
            return int4(v, 0, 0, -1);
        }
        int ref = min((ext - dist), v);
        ext = max(ext, v);
        if ((ext - ref) < stepSize)
        {
            return int4(ext, ext - ref, 1, 0);
        }
        return int4(ext, 0, 1, int(ref < dark));
    }
    if (((v - ext) >= stepSize) && (ext < dark))
    {
        return int4(v, 0, 1, 1);
    }
    int ref_1 = max((ext + dist), v);
    ext = min(ext, v);
    if ((ref_1 - ext) < stepSize)
    {
        return int4(ext, ref_1 - ext, 0, 0);
    }
    if (ext >= dark)
    {
        return int4(ext, stepSize - 1, 0, 0);
    }
    return int4(ext, 0, 0, -1);
}

int4 limiterLumaStep(uint4 t, int v)
{
    int param = int(t.x & 32767u);
    int param_1 = int(t.y & 4095u);
    int param_2 = int((t.y & 4096u) != 0u);
    int param_3 = v;
    int param_4 = 3275;
    int param_5 = 26215;
    int4 _320 = limiterTrackStep(param, param_1, param_2, param_3, param_4, param_5);
    return _320;
}

int2 limiterUvCode(int3 c)
{
    int s = (_2040[c.x] + _2040[c.y]) + _2040[c.z];
    int k = 0;
    for (int n = 0; n < 8; n++)
    {
        if ((s >> k) >= 262144)
        {
            k++;
        }
    }
    uint3 l = uint3(int3(_2040[c.x], _2040[c.y], _2040[c.z]) >> k.xxx);
    uint3 q = (l * uint3(16384u, 16384u, 16384u)) / ((l.x + l.y) + l.z).xxx;
    uint x = ((6757u * q.x) + (5859u * q.y)) + (2957u * q.z);
    uint y = ((3483u * q.x) + (11718u * q.y)) + (1183u * q.z);
    uint d = (((59954u * q.x) + (187485u * q.y)) + (67420u * q.z)) / 16384u;
    return int2(int((4u * x) / d), int((9u * y) / d));
}

bool limiterUvSat(int3 c)
{
    bool _2182 = any(bool3(c.x != int3(0, 0, 0).x, c.y != int3(0, 0, 0).y, c.z != int3(0, 0, 0).z));
    bool _2204;
    if (_2182)
    {
        _2204 = (_2040[c.x] + 1) >= (4 * (_2040[c.y] + _2040[c.z]));
    }
    else
    {
        _2204 = _2182;
    }
    return _2204;
}

bool limiterUvBoxFar(int2 p, int2 lo, int2 hi)
{
    int2 m = max((p - lo), (hi - p));
    return ((m.x * m.x) + (m.y * m.y)) > 10683798;
}

bool limiterUvOver(int2 p, int2 lo, int2 hi)
{
    int2 d = max(int2(0, 0), max((lo - p), (p - hi)));
    return ((d.x * d.x) + (d.y * d.y)) > 10791225;
}

bool limiterUvBoxDefinite(int2 p, int2 lo, int2 hi, int k)
{
    int2 param = p;
    int2 param_1 = lo;
    int2 param_2 = int2((lo.x + k) - 1, hi.y);
    bool _2344 = limiterUvOver(param, param_1, param_2);
    bool _2362;
    if (!_2344)
    {
        int2 param_3 = p;
        int2 param_4 = int2((hi.x - k) + 1, lo.y);
        int2 param_5 = hi;
        _2362 = limiterUvOver(param_3, param_4, param_5);
    }
    else
    {
        _2362 = _2344;
    }
    bool _2380;
    if (!_2362)
    {
        int2 param_6 = p;
        int2 param_7 = lo;
        int2 param_8 = int2(hi.x, (lo.y + k) - 1);
        _2380 = limiterUvOver(param_6, param_7, param_8);
    }
    else
    {
        _2380 = _2362;
    }
    bool _2398;
    if (!_2380)
    {
        int2 param_9 = p;
        int2 param_10 = int2(lo.x, (hi.y - k) + 1);
        int2 param_11 = hi;
        _2398 = limiterUvOver(param_9, param_10, param_11);
    }
    else
    {
        _2398 = _2380;
    }
    return _2398;
}

int2 limiterUvClip(int lo, int hi, int q, int base, int shift)
{
    int a = (q - 3285) - base;
    int b = (q + 3285) - base;
    int _2420;
    if (b < 0)
    {
        _2420 = -1;
    }
    else
    {
        _2420 = min(hi, (b >> shift));
    }
    return int2(max(lo, (max(a, 0) >> shift)), _2420);
}

int limiterUvD2(int2 a, int2 b)
{
    int2 d = a - b;
    return (d.x * d.x) + (d.y * d.y);
}

bool limiterUvFar(int2 p)
{
    int2 param = p;
    int2 param_1 = int2(7386, 8567);
    bool _2232 = limiterUvD2(param, param_1) > 10634475;
    bool _2244;
    if (!_2232)
    {
        int2 param_2 = p;
        int2 param_3 = int2(5044, 8852);
        _2244 = limiterUvD2(param_2, param_3) > 10634475;
    }
    else
    {
        _2244 = _2232;
    }
    bool _2256;
    if (!_2244)
    {
        int2 param_4 = p;
        int2 param_5 = int2(6396, 7255);
        _2256 = limiterUvD2(param_4, param_5) > 10634475;
    }
    else
    {
        _2256 = _2244;
    }
    return _2256;
}

bool limiterUvVeryFar(int2 p)
{
    int2 param = p;
    int2 param_1 = int2(7386, 8567);
    bool _2264 = limiterUvD2(param, param_1) > 12233465;
    bool _2272;
    if (_2264)
    {
        int2 param_2 = p;
        int2 param_3 = int2(5044, 8852);
        _2272 = limiterUvD2(param_2, param_3) > 12233465;
    }
    else
    {
        _2272 = _2264;
    }
    bool _2280;
    if (_2272)
    {
        int2 param_4 = p;
        int2 param_5 = int2(6396, 7255);
        _2280 = limiterUvD2(param_4, param_5) > 12233465;
    }
    else
    {
        _2280 = _2272;
    }
    return _2280;
}

int limiterUvStep(uint4 t, int3 c, int3 h, out uint4 halves, out uint known)
{
    uint4 hv = t >> uint4(16u, 16u, 16u, 16u);
    int su0 = int(hv.x & 511u);
    int su1 = int(hv.y & 511u);
    int sv0 = int(hv.z & 255u);
    int sv1 = int(hv.w & 255u);
    int fu0 = int(hv.x >> 9u);
    int fu1 = int(hv.y >> 9u);
    int fv0 = int((hv.z >> 8u) & 127u);
    int fv1 = int((hv.w >> 8u) & 127u);
    bool sbk = (t.z & 8192u) != 0u;
    bool fbk = (t.z & 16384u) != 0u;
    bool sbu = (t.z & 32768u) != 0u;
    bool fbu = (hv.w & 32768u) != 0u;
    int dir = 0;
    if (any(bool3(c.x != int3(0, 0, 0).x, c.y != int3(0, 0, 0).y, c.z != int3(0, 0, 0).z)))
    {
        int3 param = c;
        int2 p = limiterUvCode(param);
        int3 param_1 = c;
        bool sat = limiterUvSat(param_1);
        if (any(bool3(c.x != h.x, c.y != h.y, c.z != h.z)))
        {
            if (sat)
            {
                int2 lo = int2(2048, 2587) + (int2(64, 64) * (int2(127, 127) - int2(fu0, fv0)));
                int2 hi = (int2(2048, 2587) + (int2(64, 64) * int2(fu1, fv1))) - int2(1, 1);
                bool _2548 = !fbk;
                bool _2564;
                if (!_2548)
                {
                    bool _2553 = fu1 > 0;
                    bool _2563;
                    if (_2553)
                    {
                        int2 param_2 = p;
                        int2 param_3 = lo;
                        int2 param_4 = hi;
                        _2563 = limiterUvBoxFar(param_2, param_3, param_4);
                    }
                    else
                    {
                        _2563 = _2553;
                    }
                    _2564 = _2563;
                }
                else
                {
                    _2564 = _2548;
                }
                if (_2564)
                {
                    dir = 1;
                    bool _2571 = (fu1 > 0) && (!fbu);
                    bool _2582;
                    if (_2571)
                    {
                        int2 param_5 = p;
                        int2 param_6 = lo;
                        int2 param_7 = hi;
                        int param_8 = 64;
                        _2582 = limiterUvBoxDefinite(param_5, param_6, param_7, param_8);
                    }
                    else
                    {
                        _2582 = _2571;
                    }
                    if (_2582)
                    {
                        fu0 = 0;
                        fu1 = 0;
                        fv0 = 0;
                        fv1 = 0;
                        fbk = true;
                    }
                    else
                    {
                        if (fu1 > 0)
                        {
                            int param_9 = 127 - fu0;
                            int param_10 = fu1 - 1;
                            int param_11 = p.x;
                            int param_12 = 2048;
                            int param_13 = 6;
                            int2 cu = limiterUvClip(param_9, param_10, param_11, param_12, param_13);
                            int param_14 = 127 - fv0;
                            int param_15 = fv1 - 1;
                            int param_16 = p.y;
                            int param_17 = 2587;
                            int param_18 = 6;
                            int2 cv = limiterUvClip(param_14, param_15, param_16, param_17, param_18);
                            bool _2620 = cu.y < cu.x;
                            bool _2629;
                            if (!_2620)
                            {
                                _2629 = cv.y < cv.x;
                            }
                            else
                            {
                                _2629 = _2620;
                            }
                            if (_2629)
                            {
                                fu0 = 0;
                                fu1 = 0;
                                fv0 = 0;
                                fv1 = 0;
                            }
                            else
                            {
                                fu0 = 127 - cu.x;
                                fu1 = cu.y + 1;
                                fv0 = 127 - cv.x;
                                fv1 = cv.y + 1;
                            }
                        }
                    }
                    fbu = fu1 > 0;
                }
            }
            else
            {
                int2 lo_1 = int2(5044, 7254) + (int2(8, 8) * (int2(511, 255) - int2(su0, sv0)));
                int2 hi_1 = (int2(5044, 7254) + (int2(8, 8) * int2(su1, sv1))) - int2(1, 1);
                bool _2671;
                if (sbk)
                {
                    bool _2675 = su1 > 0;
                    bool _2685;
                    if (_2675)
                    {
                        int2 param_19 = p;
                        int2 param_20 = lo_1;
                        int2 param_21 = hi_1;
                        _2685 = limiterUvBoxFar(param_19, param_20, param_21);
                    }
                    else
                    {
                        _2685 = _2675;
                    }
                    _2671 = _2685;
                }
                else
                {
                    int2 param_22 = p;
                    _2671 = limiterUvFar(param_22);
                }
                if (_2671)
                {
                    dir = -1;
                    int2 param_23 = p;
                    bool _2695 = limiterUvVeryFar(param_23);
                    bool _2715;
                    if (!_2695)
                    {
                        bool _2703 = (su1 > 0) && (!sbu);
                        bool _2714;
                        if (_2703)
                        {
                            int2 param_24 = p;
                            int2 param_25 = lo_1;
                            int2 param_26 = hi_1;
                            int param_27 = 8;
                            _2714 = limiterUvBoxDefinite(param_24, param_25, param_26, param_27);
                        }
                        else
                        {
                            _2714 = _2703;
                        }
                        _2715 = _2714;
                    }
                    else
                    {
                        _2715 = _2695;
                    }
                    if (_2715)
                    {
                        su0 = 0;
                        su1 = 0;
                        sv0 = 0;
                        sv1 = 0;
                        sbk = true;
                    }
                    else
                    {
                        if (su1 > 0)
                        {
                            int param_28 = 511 - su0;
                            int param_29 = su1 - 1;
                            int param_30 = p.x;
                            int param_31 = 5044;
                            int param_32 = 3;
                            int2 cu_1 = limiterUvClip(param_28, param_29, param_30, param_31, param_32);
                            int param_33 = 255 - sv0;
                            int param_34 = sv1 - 1;
                            int param_35 = p.y;
                            int param_36 = 7254;
                            int param_37 = 3;
                            int2 cv_1 = limiterUvClip(param_33, param_34, param_35, param_36, param_37);
                            bool _2753 = cu_1.y < cu_1.x;
                            bool _2762;
                            if (!_2753)
                            {
                                _2762 = cv_1.y < cv_1.x;
                            }
                            else
                            {
                                _2762 = _2753;
                            }
                            if (_2762)
                            {
                                su0 = 0;
                                su1 = 0;
                                sv0 = 0;
                                sv1 = 0;
                            }
                            else
                            {
                                su0 = 511 - cu_1.x;
                                su1 = cu_1.y + 1;
                                sv0 = 255 - cv_1.x;
                                sv1 = cv_1.y + 1;
                            }
                        }
                    }
                    sbu = su1 > 0;
                }
            }
        }
        if (sat)
        {
            int2 i = (p - int2(5044, 7254)) >> int2(3, 3);
            su0 = max(su0, (511 - i.x));
            su1 = max(su1, (i.x + 1));
            sv0 = max(sv0, (255 - i.y));
            sv1 = max(sv1, (i.y + 1));
        }
        int2 param_38 = p;
        if (limiterUvFar(param_38))
        {
            int2 i_1 = (p - int2(2048, 2587)) >> int2(6, 6);
            fu0 = max(fu0, (127 - i_1.x));
            fu1 = max(fu1, (i_1.x + 1));
            fv0 = max(fv0, (127 - i_1.y));
            fv1 = max(fv1, (i_1.y + 1));
        }
    }
    halves = uint4(uint(su0 | (fu0 << 9)), uint(su1 | (fu1 << 9)), uint(sv0 | (fv0 << 8)) | 32768u, uint(sv1 | (fv1 << 8)) | (fbu ? 32768u : 0u));
    known = ((sbk ? 8192u : 0u) | (fbk ? 16384u : 0u)) | (sbu ? 32768u : 0u);
    return dir;
}

int limiterRed(int3 c)
{
    int r = _1690[c.x].w;
    int g = _1690[c.y].w;
    int b = _1690[c.z].w;
    int _1771;
    if (r > (g + b))
    {
        _1771 = ((r - g) - b) >> 8;
    }
    else
    {
        _1771 = 0;
    }
    return _1771;
}

bool limiterSat(int3 c)
{
    int r = _1690[c.x].w;
    int g = _1690[c.y].w;
    int b = _1690[c.z].w;
    bool _1735 = r > (g + b);
    bool _1745;
    if (_1735)
    {
        _1745 = (r + 4) >= (4 * (g + b));
    }
    else
    {
        _1745 = _1735;
    }
    return _1745;
}

int4 limiterRedStep(uint4 t, int rv, bool sat)
{
    int param = int(t.z & 255u);
    int param_1 = int((t.z >> 8u) & 15u);
    int param_2 = int((t.z & 4096u) != 0u);
    int param_3 = rv;
    int param_4 = 15;
    int param_5 = 256;
    int4 _351 = limiterTrackStep(param, param_1, param_2, param_3, param_4, param_5);
    int4 s = _351;
    bool hi = (t.x & 32768u) != 0u;
    bool lo = (t.y & 32768u) != 0u;
    bool unknown = (!hi) && (!lo);
    bool counted = !(hi && lo);
    bool seen = hi && (!lo);
    int count = 0;
    if (s.w != 0)
    {
        int _391;
        if ((sat || seen) || unknown)
        {
            _391 = s.w;
        }
        else
        {
            _391 = 0;
        }
        count = _391;
        counted = sat || seen;
        seen = sat;
        unknown = false;
    }
    else
    {
        if (sat)
        {
            if ((!counted) || unknown)
            {
                count = (s.z != 0) ? 1 : (-1);
            }
            counted = true;
            seen = true;
            unknown = false;
        }
    }
    int _420;
    if (unknown)
    {
        _420 = 0;
    }
    else
    {
        _420 = int((!counted) || seen);
    }
    int mhi = _420;
    int _432;
    if (unknown)
    {
        _432 = 0;
    }
    else
    {
        _432 = seen ? 0 : 1;
    }
    int mlo = _432;
    return int4((s.x | (s.y << 8)) | (s.z << 12), count, mhi, mlo);
}

uint limiterFires(uint4 t, int3 c, int3 h)
{
    uint4 param = t;
    if (limiterUntracked(param))
    {
        return 0u;
    }
    uint4 param_1 = t;
    if (!limiterValid(param_1))
    {
        return any(bool3(c.x != h.x, c.y != h.y, c.z != h.z)) ? 15u : 0u;
    }
    int3 param_2 = c;
    uint4 param_3 = t;
    int param_4 = limiterLuma(param_2);
    int fl = limiterLumaStep(param_3, param_4).w;
    uint4 param_5 = t;
    int3 param_6 = c;
    int3 param_7 = h;
    uint4 param_8;
    uint param_9;
    int _2942 = limiterUvStep(param_5, param_6, param_7, param_8, param_9);
    uint4 hv = param_8;
    uint kb = param_9;
    int fr = _2942;
    if (fr == 0)
    {
        int3 param_10 = c;
        int3 param_11 = c;
        uint4 param_12 = t;
        int param_13 = limiterRed(param_10);
        bool param_14 = limiterSat(param_11);
        fr = limiterRedStep(param_12, param_13, param_14).y;
    }
    return ((uint(fl > 0) | ((fl < 0) ? 2u : 0u)) | ((fr > 0) ? 4u : 0u)) | ((fr < 0) ? 8u : 0u);
}

int3 limiterFullGain(int3 c)
{
    int m = max(c.x, max(c.y, c.z));
    if (m == 0)
    {
        return int3(0, 0, 0);
    }
    return ((int3(510, 510, 510) * c) + m.xxx) / (2 * m).xxx;
}

int limiterNearStep(int n)
{
    int _3010;
    if (n <= 16)
    {
        _3010 = n;
    }
    else
    {
        _3010 = 16 * (n - 15);
    }
    return _3010;
}

int3 limiterMix(int3 a, int3 b, int k)
{
    return (((a * (256 - k).xxx) + (b * k.xxx)) + int3(128, 128, 128)) >> int3(8, 8, 8);
}

int limiterLumaToward(int3 a, int3 b, int lim)
{
    int at = 256;
    for (int n = 1; n <= 30; n++)
    {
        int param = n;
        int s = limiterNearStep(param);
        int3 param_1 = a;
        int3 param_2 = b;
        int param_3 = 256 - s;
        int3 param_4 = limiterMix(param_1, param_2, param_3);
        if (limiterLuma(param_4) >= lim)
        {
            at = s;
            break;
        }
    }
    int far = at;
    for (int n_1 = 15; n_1 >= 1; n_1--)
    {
        bool _3149 = far > 16;
        bool _3166;
        if (_3149)
        {
            int3 param_5 = a;
            int3 param_6 = b;
            int param_7 = 256 - (far - n_1);
            int3 param_8 = limiterMix(param_5, param_6, param_7);
            _3166 = limiterLuma(param_8) >= lim;
        }
        else
        {
            _3166 = _3149;
        }
        if (_3166)
        {
            at = far - n_1;
            break;
        }
    }
    return at;
}

bool limiterSafe(uint4 t, uint allowed, int3 c, int3 h)
{
    uint4 param = t;
    int3 param_1 = c;
    int3 param_2 = h;
    return ((limiterFires(param, param_1, param_2) & (~allowed)) & 15u) == 0u;
}

int3 limiterToward(uint4 t, uint allowed, int3 a, int3 b, int3 h)
{
    int at = 256;
    for (int n = 1; n <= 30; n++)
    {
        int param = n;
        int s = limiterNearStep(param);
        int3 param_1 = a;
        int3 param_2 = b;
        int param_3 = 256 - s;
        uint4 param_4 = t;
        uint param_5 = allowed;
        int3 param_6 = limiterMix(param_1, param_2, param_3);
        int3 param_7 = h;
        if (limiterSafe(param_4, param_5, param_6, param_7))
        {
            at = s;
            break;
        }
    }
    int far = at;
    for (int n_1 = 15; n_1 >= 1; n_1--)
    {
        bool _3067 = far > 16;
        bool _3088;
        if (_3067)
        {
            int3 param_8 = a;
            int3 param_9 = b;
            int param_10 = 256 - (far - n_1);
            uint4 param_11 = t;
            uint param_12 = allowed;
            int3 param_13 = limiterMix(param_8, param_9, param_10);
            int3 param_14 = h;
            _3088 = limiterSafe(param_11, param_12, param_13, param_14);
        }
        else
        {
            _3088 = _3067;
        }
        if (_3088)
        {
            at = far - n_1;
            break;
        }
    }
    int3 param_15 = a;
    int3 param_16 = b;
    int param_17 = 256 - at;
    return limiterMix(param_15, param_16, param_17);
}

int3 limiterDim(uint4 t, uint allowed, int3 c, int3 h)
{
    int ext = int(t.x & 32767u);
    int dist = int(t.y & 4095u);
    bool up = (t.y & 4096u) != 0u;
    int _3223;
    if (up)
    {
        _3223 = ext;
    }
    else
    {
        _3223 = ext + dist;
    }
    int high = _3223;
    int _3234;
    if (up)
    {
        _3234 = ext - dist;
    }
    else
    {
        _3234 = ext;
    }
    int low = _3234;
    int _3247;
    if ((allowed & 2u) != 0u)
    {
        _3247 = 0;
    }
    else
    {
        _3247 = min(((high - 3275) + 1), 26215);
    }
    int lowest = _3247;
    int _3263;
    if (((allowed & 1u) != 0u) || (low >= 26215))
    {
        _3263 = 32767;
    }
    else
    {
        _3263 = (low + 3275) - 1;
    }
    int highest = _3263;
    int3 param = c;
    int v = limiterLuma(param);
    int3 d = c;
    if (v > highest)
    {
        int3 param_1 = h;
        int was = limiterLuma(param_1);
        int top = highest;
        if (was < highest)
        {
            top = highest - (((highest - was) * ((min(256, ((768 * was) / highest)) * (v - highest)) / v)) >> 8);
        }
        int lo = 0;
        int hi = 255;
        for (int n = 0; n < 8; n++)
        {
            int mid = (lo + hi) >> 1;
            int3 param_2 = ((c * mid.xxx) + int3(127, 127, 127)) / int3(255, 255, 255);
            if (limiterLuma(param_2) <= top)
            {
                lo = mid;
            }
            else
            {
                hi = mid;
            }
        }
        d = ((c * lo.xxx) + int3(127, 127, 127)) / int3(255, 255, 255);
    }
    else
    {
        if (v < lowest)
        {
            int3 param_3 = c;
            int3 f = limiterFullGain(param_3);
            int3 param_4 = f;
            if (limiterLuma(param_4) >= lowest)
            {
                int3 param_5 = f;
                int3 param_6 = c;
                int param_7 = lowest;
                int3 param_8 = f;
                int3 param_9 = c;
                int param_10 = 256 - limiterLumaToward(param_5, param_6, param_7);
                d = limiterMix(param_8, param_9, param_10);
            }
            else
            {
                int3 param_11 = int3(255, 255, 255);
                int3 param_12 = f;
                int param_13 = lowest;
                int3 param_14 = int3(255, 255, 255);
                int3 param_15 = f;
                int param_16 = 256 - limiterLumaToward(param_11, param_12, param_13);
                d = limiterMix(param_14, param_15, param_16);
            }
        }
    }
    uint4 param_17 = t;
    uint param_18 = allowed;
    int3 param_19 = d;
    int3 param_20 = h;
    if (limiterSafe(param_17, param_18, param_19, param_20))
    {
        return d;
    }
    int3 param_21 = d;
    int w = limiterLuma(param_21);
    int lo_1 = 0;
    int hi_1 = 256;
    for (int n_1 = 0; n_1 < 8; n_1++)
    {
        int mid_1 = (lo_1 + hi_1) >> 1;
        int3 param_22 = mid_1.xxx;
        if (limiterLuma(param_22) <= w)
        {
            lo_1 = mid_1;
        }
        else
        {
            hi_1 = mid_1;
        }
    }
    int3 param_23 = lo_1.xxx;
    if (limiterLuma(param_23) < lowest)
    {
        lo_1++;
    }
    uint4 param_24 = t;
    uint param_25 = allowed;
    int3 param_26 = lo_1.xxx;
    int3 param_27 = h;
    if (limiterSafe(param_24, param_25, param_26, param_27))
    {
        uint4 param_28 = t;
        uint param_29 = allowed;
        int3 param_30 = lo_1.xxx;
        int3 param_31 = d;
        int3 param_32 = h;
        return limiterToward(param_28, param_29, param_30, param_31, param_32);
    }
    uint4 param_33 = t;
    uint param_34 = allowed;
    int3 param_35 = h;
    int3 param_36 = c;
    int3 param_37 = h;
    return limiterToward(param_33, param_34, param_35, param_36, param_37);
}

bool limiterRecent(uint s, int unit, float deltaMs)
{
    bool _178 = (s > 0u) && (deltaMs <= 66.66666412353515625f);
    bool _192;
    if (_178)
    {
        _192 = (((unit - (int(s) - 1)) + 15) % 15) <= 5;
    }
    else
    {
        _192 = _178;
    }
    return _192;
}

void oscillux_limiter_output_inner()
{
    int2 p = int2(gl_FragCoord.xy);
    uint grant = uG.Load(int3(int2(0, 0), 0)).x;
    uint4 t = uTrack.Load(int3(p, 0));
    float3 color = uFrame.Load(int3(p, 0)).xyz;
    float3 param = color;
    int3 c = limiterBytes(param);
    float3 param_1 = uHist.Load(int3(p, 0)).xyz;
    int3 h = limiterBytes(param_1);
    uint4 param_2 = t;
    int3 param_3 = c;
    int3 param_4 = h;
    uint now = limiterFires(param_2, param_3, param_4);
    uint _3570_dummy_parameter;
    int2 size = int2(spvTextureSize(uFrame, uint(0), _3570_dummy_parameter));
    int2 b = ((int2(64, 36) * (p + int2(1, 1))) - int2(1, 1)) / size;
    uint inOver = ((~uW.Load(int3(b / int2(4, 4), 0)).x) >> uint((4 * (b.y % 4)) + (b.x % 4))) & 1u;
    if ((((now & (~grant)) & 15u) != 0u) && (inOver != 0u))
    {
        uint4 param_5 = t;
        uint param_6 = now & grant;
        int3 param_7 = c;
        int3 param_8 = h;
        c = limiterDim(param_5, param_6, param_7, param_8);
        color = float3(c) / 255.0f.xxx;
    }
    oColor = float4(color, 1.0f);
    int3 param_9 = c;
    int v = limiterLuma(param_9);
    int3 param_10 = c;
    int rv = limiterRed(param_10);
    int3 param_11 = c;
    bool sat = limiterSat(param_11);
    uint4 param_12 = t;
    uint4 hv;
    uint kb;
    if (limiterUntracked(param_12))
    {
        uint4 param_13 = uint4(0u, 0u, 24576u, 0u);
        int3 param_14 = c;
        int3 param_15 = c;
        uint4 param_16;
        uint param_17;
        int _3667 = limiterUvStep(param_13, param_14, param_15, param_16, param_17);
        hv = param_16;
        kb = param_17;
        oTrack = uint4(uint(v) | (sat ? 32768u : 0u), sat ? 0u : 32768u, uint(rv) | kb, 0u) | (hv << uint4(16u, 16u, 16u, 16u));
        return;
    }
    uint4 param_18 = t;
    if (!limiterValid(param_18))
    {
        t = uint4(0u, 0u, 0u, 0u);
    }
    uint4 param_19 = t;
    int3 param_20 = c;
    int3 param_21 = h;
    uint4 param_22;
    uint param_23;
    int _3705 = limiterUvStep(param_19, param_20, param_21, param_22, param_23);
    hv = param_22;
    kb = param_23;
    int fu = _3705;
    uint4 param_24 = t;
    int param_25 = v;
    int4 fl = limiterLumaStep(param_24, param_25);
    uint4 param_26 = t;
    int param_27 = rv;
    bool param_28 = sat;
    int4 fr = limiterRedStep(param_26, param_27, param_28);
    int _3725;
    if (fu != 0)
    {
        _3725 = fu;
    }
    else
    {
        _3725 = fr.y;
    }
    int red = _3725;
    uint fired = ((uint(fl.w > 0) | ((fl.w < 0) ? 2u : 0u)) | ((red > 0) ? 4u : 0u)) | ((red < 0) ? 8u : 0u);
    int unit = int(lu_limiter1.x) >> 4;
    float deltaMs = lu_limiter1.y;
    uint stamps = 0u;
    uint _3787;
    for (int d = 0; d < 4; d++)
    {
        uint s = (t.w >> uint(4 * d)) & 15u;
        if (((fired >> uint(d)) & 1u) != 0u)
        {
            _3787 = uint(unit + 1);
        }
        else
        {
            uint param_29 = s;
            int param_30 = unit;
            float param_31 = deltaMs;
            _3787 = limiterRecent(param_29, param_30, param_31) ? s : 0u;
        }
        uint keep = _3787;
        stamps |= (keep << uint(4 * d));
    }
    oTrack = uint4(uint(fl.x) | ((fr.z != 0) ? 32768u : 0u), (uint(fl.y) | ((fl.z != 0) ? 4096u : 0u)) | ((fr.w != 0) ? 32768u : 0u), uint(fr.x) | kb, stamps) | (hv << uint4(16u, 16u, 16u, 16u));
}

SPIRV_Cross_Output oscillux_limiter_output(SPIRV_Cross_Input stage_input)
{
    gl_FragCoord = stage_input.gl_FragCoord;
    gl_FragCoord.w = 1.0 / gl_FragCoord.w;
    oscillux_limiter_output_inner();
    SPIRV_Cross_Output stage_output;
    stage_output.oColor = oColor;
    stage_output.oTrack = oTrack;
    return stage_output;
}
