# SPDX-License-Identifier: AGPL-3.0-only
"""Generate motion.js rounding cases on Apple Silicon from imported preset.json files.

Pass the curated imports as arguments. For other math inputs, pass --operands and a JSON file mapping powf, sinf
and cosf to lists of argument tuples. Only numeric inputs are consumed.
Compare Darwin powf to the rounded double result over the 16:9 warp grid.
"""
import ctypes
import json
import math
import platform
import sys
from pathlib import Path


def f(value):
    return ctypes.c_float(value).value


def grid():
    for j in range(37):
        y = f(2 * f(j / 36) - 1)
        yy = f(f(f(y * y) * 0.5625) * 0.5625)
        for i in range(49):
            x = f(2 * f(i / 48) - 1)
            radius = f(math.sqrt(f(f(x * x) + yy)))
            yield f(2 * radius - 1)


if __name__ == "__main__":
    if (sys.platform, platform.machine()) != ("darwin", "arm64") or len(sys.argv) < 2:
        sys.exit("Run on Apple Silicon with preset.json files as arguments")
    if sys.argv[1] == "--operands":
        operands = json.loads(Path(sys.argv[2]).read_text())
        for name, op, argc in [("powf", math.pow, 2), ("sinf", math.sin, 1), ("cosf", math.cos, 1)]:
            native = getattr(ctypes.CDLL(None), name)
            native.argtypes = [ctypes.c_float] * argc
            native.restype = ctypes.c_float
            for args in sorted({tuple(map(f, row)) for row in operands.get(name, [])}):
                if len(args) != argc:
                    sys.exit(f"{name} expects {argc} arguments")
                result = native(*args)
                if result != f(op(*args)):
                    print(json.dumps([name, *args, result]))
        sys.exit()
    power = ctypes.CDLL(None).powf
    power.argtypes = [ctypes.c_float, ctypes.c_float]
    power.restype = ctypes.c_float
    bases = {f(json.loads(Path(p).read_text())["settings"]["zoomexp"]) for p in sys.argv[1:]}
    exponents = sorted(set(grid()))
    print("const radialCases = new Map([")
    for base in sorted(bases):
        cases = [[y, power(base, y)] for y in exponents if power(base, y) != f(base**y)]
        if cases:
            print(f"[{base}, new Map({json.dumps(cases)})],")
    print("]);")
