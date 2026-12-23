// SPDX-License-Identifier: AGPL-3.0-only
// Static/periodic spatial-pattern photosensitivity auditor (WCAG 2.1 / ISO 9241-391 / Harding).
// Scans every frame along vertical, horizontal, 45-degree, and 135-degree axes using
// prominence-based alternating extrema detection and integral-image WCAG field-window coverage.
// Zero imports so Playwright page.route and browser/CLI tools can load it directly.

// Exact Rec.709 sRGB-to-linear luminance LUT matching tools/shader/limiter-red-audit.mjs.
const LIN = Float64Array.from({ length: 256 }, (_, k) => {
  const c = k / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export const PATTERN_DEFAULTS = Object.freeze({
  fieldFraction: 1 / 3,
  areaThreshold: 0.25,
  minPairs: 5,
  minCpd: 0.5,
  maxCpd: 8.0,
  minMichelson: 0.50,
  minLumaStep: 0.20,
  maxDarkLuma: 0.80,
  minBrightLuma: 0.20,
  maxPeriodRatio: 1.5,
  minHalfPeriodPx: 2,
});

const ORIENTATIONS = Object.freeze(['vertical', 'horizontal', 'diag45', 'diag135']);

function validateOptions(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new RangeError('limiter-pattern: options object with positive integer width and height is required');
  }
  const { width, height } = opts;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError(`limiter-pattern: width and height must be positive integers (got ${width}x${height})`);
  }
  const cfg = { ...PATTERN_DEFAULTS, ...opts, width, height };
  if (!(cfg.fieldFraction > 0 && cfg.fieldFraction <= 1)) {
    throw new RangeError(`limiter-pattern: fieldFraction must be in (0, 1] (got ${cfg.fieldFraction})`);
  }
  if (!(cfg.areaThreshold >= 0 && cfg.areaThreshold <= 1)) {
    throw new RangeError(`limiter-pattern: areaThreshold must be in [0, 1] (got ${cfg.areaThreshold})`);
  }
  if (!Number.isInteger(cfg.minPairs) || cfg.minPairs < 1) {
    throw new RangeError(`limiter-pattern: minPairs must be an integer >= 1 (got ${cfg.minPairs})`);
  }
  return cfg;
}

function validateRgba(rgba, width, height) {
  const expected = width * height * 4;
  if (!rgba || typeof rgba.length !== 'number' || rgba.length !== expected) {
    throw new RangeError(`limiter-pattern: expected RGBA buffer of length ${expected}, got ${rgba?.length}`);
  }
}

export function createPatternAuditor(opts) {
  const cfg = validateOptions(opts);
  const {
    width, height, fieldFraction, areaThreshold, minPairs, minCpd, maxCpd,
    minMichelson, minLumaStep, maxDarkLuma, minBrightLuma, maxPeriodRatio, minHalfPeriodPx,
  } = cfg;
  const minTransitions = 2 * minPairs;
  const nPx = width * height;
  const fw = Math.max(1, Math.round(width * fieldFraction));
  const fh = Math.max(1, Math.round(height * fieldFraction));
  const fieldPx = fw * fh;
  const degPxX = fw / 10;
  const degPxY = fh / 10;
  const degPxDiag = Math.SQRT2 / Math.hypot(1 / degPxX, 1 / degPxY);

  const maxLine = width + height;
  const luma = new Float64Array(nPx);
  const masks = {
    vertical: new Uint8Array(nPx),
    horizontal: new Uint8Array(nPx),
    diag45: new Uint8Array(nPx),
    diag135: new Uint8Array(nPx),
  };
  const unionMask = new Uint8Array(nPx);
  const sat = new Uint32Array((width + 1) * (height + 1));

  // Preallocated scratch for a single 1D scan line.
  const lineVals = new Float64Array(maxLine);
  const lineIdx = new Int32Array(maxLine);
  const extPos = new Float64Array(maxLine);
  const extVal = new Float64Array(maxLine);
  const hpBuf = new Float64Array(maxLine);
  const qualBuf = new Uint8Array(maxLine);

  let frames = 0;
  let exceedFrames = 0;
  let summaryMaxArea = 0;
  let summaryMaxAreaFrame = -1;
  let summaryMaxAreaOrientation = 'none';
  const summaryOrientations = { vertical: 0, horizontal: 0, diag45: 0, diag135: 0 };

  function scanLine(len, ds, degPx, mask, cpdStats) {
    if (len < minTransitions + 1) return;
    // Prominence-based hysteresis extremum extraction with flat-plateau midpoint locations.
    let extCount = 0;
    let phase = 0; // 0 = init, 1 = seeking max, -1 = seeking min
    let minVal = lineVals[0], minS = 0, minE = 0;
    let maxVal = lineVals[0], maxS = 0, maxE = 0;
    let bestVal = 0, bestS = 0, bestE = 0, plateauOpen = false;

    for (let t = 0; t < len; t++) {
      const v = lineVals[t];
      if (phase === 0) {
        if (v < minVal) { minVal = v; minS = t; minE = t; }
        else if (v === minVal && minE === t - 1) { minE = t; }
        if (v > maxVal) { maxVal = v; maxS = t; maxE = t; }
        else if (v === maxVal && maxE === t - 1) { maxE = t; }
        if (maxVal - minVal >= minLumaStep) {
          if (minE < maxS || (minS <= maxS && minE <= maxE && t === maxS)) {
            extPos[extCount] = (minS + minE) * 0.5;
            extVal[extCount] = minVal;
            extCount++;
            phase = 1;
            bestVal = maxVal; bestS = maxS; bestE = maxE; plateauOpen = true;
          } else {
            extPos[extCount] = (maxS + maxE) * 0.5;
            extVal[extCount] = maxVal;
            extCount++;
            phase = -1;
            bestVal = minVal; bestS = minS; bestE = minE; plateauOpen = true;
          }
        }
      } else if (phase === 1) {
        if (v > bestVal) {
          bestVal = v; bestS = t; bestE = t; plateauOpen = true;
        } else if (v === bestVal && plateauOpen) {
          bestE = t;
        } else if (v < bestVal) {
          plateauOpen = false;
          if (bestVal - v >= minLumaStep) {
            extPos[extCount] = (bestS + bestE) * 0.5;
            extVal[extCount] = bestVal;
            extCount++;
            phase = -1;
            bestVal = v; bestS = t; bestE = t; plateauOpen = true;
          }
        }
      } else {
        if (v < bestVal) {
          bestVal = v; bestS = t; bestE = t; plateauOpen = true;
        } else if (v === bestVal && plateauOpen) {
          bestE = t;
        } else if (v > bestVal) {
          plateauOpen = false;
          if (v - bestVal >= minLumaStep) {
            extPos[extCount] = (bestS + bestE) * 0.5;
            extVal[extCount] = bestVal;
            extCount++;
            phase = 1;
            bestVal = v; bestS = t; bestE = t; plateauOpen = true;
          }
        }
      }
    }
    if (phase !== 0) {
      extPos[extCount] = (bestS + bestE) * 0.5;
      extVal[extCount] = bestVal;
      extCount++;
    }
    const transCount = extCount - 1;
    if (transCount < minTransitions) return;

    for (let k = 0; k < transCount; k++) {
      const a = extVal[k], b = extVal[k + 1];
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const step = hi - lo;
      const hp = (extPos[k + 1] - extPos[k]) * ds;
      const denom = hi + lo;
      const michelson = denom > 0 ? step / denom : 0;
      const cpd = hp > 0 ? degPx / (2 * hp) : 0;
      hpBuf[k] = hp;
      qualBuf[k] = (
        hp >= minHalfPeriodPx
        && cpd >= minCpd && cpd <= maxCpd
        && step >= minLumaStep
        && michelson >= minMichelson
        && lo < maxDarkLuma
        && hi >= minBrightLuma
      ) ? 1 : 0;
    }

    let markedUpTo = -1;
    let runLen = 0;
    for (let k = 0; k <= transCount; k++) {
      const ok = k < transCount && qualBuf[k] === 1;
      if (ok) {
        runLen++;
        continue;
      }
      if (runLen >= minTransitions) {
        const runStart = k - runLen;
        const runEnd = k - 1;
        for (let w = runStart; w + minTransitions - 1 <= runEnd; w++) {
          let hpMin = Infinity, hpMax = 0;
          for (let j = w; j < w + minTransitions; j++) {
            const hp = hpBuf[j];
            if (hp < hpMin) hpMin = hp;
            if (hp > hpMax) hpMax = hp;
          }
          if (hpMax <= hpMin * maxPeriodRatio) {
            const t0 = Math.max(markedUpTo + 1, Math.max(0, Math.floor(extPos[w])));
            const t1 = Math.min(len - 1, Math.ceil(extPos[w + minTransitions]));
            for (let t = t0; t <= t1; t++) mask[lineIdx[t]] = 1;
            if (t1 > markedUpTo) markedUpTo = t1;
            const cpd = degPx / (hpMin + hpMax);
            cpdStats.sum += cpd;
            cpdStats.count++;
          }
        }
      }
      runLen = 0;
    }
  }

  function worstFieldFraction(mask) {
    const stride = width + 1;
    // Row 0 of summed-area table is already zero.
    for (let y = 0; y < height; y++) {
      let run = 0;
      const rowOff = y * width;
      const satPrev = y * stride;
      const satCur = (y + 1) * stride;
      for (let x = 0; x < width; x++) {
        run += mask[rowOff + x];
        sat[satCur + x + 1] = sat[satPrev + x + 1] + run;
      }
    }
    let best = 0;
    for (let y = 0; y + fh <= height; y++) {
      const r0 = y * stride;
      const r1 = (y + fh) * stride;
      for (let x = 0; x + fw <= width; x++) {
        const c = sat[r1 + x + fw] - sat[r1 + x] - sat[r0 + x + fw] + sat[r0 + x];
        if (c > best) best = c;
      }
    }
    return best / fieldPx;
  }

  function analyzeFrame(rgba) {
    validateRgba(rgba, width, height);
    for (let p = 0, i = 0; p < nPx; p++, i += 4) {
      luma[p] = 0.2126 * LIN[rgba[i]] + 0.7152 * LIN[rgba[i + 1]] + 0.0722 * LIN[rgba[i + 2]];
    }
    for (const o of ORIENTATIONS) masks[o].fill(0);
    const cpdByOri = {
      vertical: { sum: 0, count: 0 },
      horizontal: { sum: 0, count: 0 },
      diag45: { sum: 0, count: 0 },
      diag135: { sum: 0, count: 0 },
    };

    // vertical stripes vary horizontally across each row.
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const idx = rowOff + x;
        lineIdx[x] = idx;
        lineVals[x] = luma[idx];
      }
      scanLine(width, 1, degPxX, masks.vertical, cpdByOri.vertical);
    }

    // horizontal stripes vary vertically down each column.
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const idx = y * width + x;
        lineIdx[y] = idx;
        lineVals[y] = luma[idx];
      }
      scanLine(height, 1, degPxY, masks.horizontal, cpdByOri.horizontal);
    }

    // diag45 stripes (x - y = const) scanned perpendicular along (+1, -1).
    for (let y0 = 0; y0 < height; y0++) {
      let x = 0, y = y0, len = 0;
      while (x < width && y >= 0) {
        const idx = y * width + x;
        lineIdx[len] = idx;
        lineVals[len] = luma[idx];
        len++; x++; y--;
      }
      scanLine(len, Math.SQRT2, degPxDiag, masks.diag45, cpdByOri.diag45);
    }
    for (let x0 = 1; x0 < width; x0++) {
      let x = x0, y = height - 1, len = 0;
      while (x < width && y >= 0) {
        const idx = y * width + x;
        lineIdx[len] = idx;
        lineVals[len] = luma[idx];
        len++; x++; y--;
      }
      scanLine(len, Math.SQRT2, degPxDiag, masks.diag45, cpdByOri.diag45);
    }

    // diag135 stripes (x + y = const) scanned perpendicular along (+1, +1).
    for (let x0 = 0; x0 < width; x0++) {
      let x = x0, y = 0, len = 0;
      while (x < width && y < height) {
        const idx = y * width + x;
        lineIdx[len] = idx;
        lineVals[len] = luma[idx];
        len++; x++; y++;
      }
      scanLine(len, Math.SQRT2, degPxDiag, masks.diag135, cpdByOri.diag135);
    }
    for (let y0 = 1; y0 < height; y0++) {
      let x = 0, y = y0, len = 0;
      while (x < width && y < height) {
        const idx = y * width + x;
        lineIdx[len] = idx;
        lineVals[len] = luma[idx];
        len++; x++; y++;
      }
      scanLine(len, Math.SQRT2, degPxDiag, masks.diag135, cpdByOri.diag135);
    }

    const mv = masks.vertical, mh = masks.horizontal, m45 = masks.diag45, m135 = masks.diag135;
    for (let p = 0; p < nPx; p++) {
      unionMask[p] = (mv[p] | mh[p] | m45[p] | m135[p]) ? 1 : 0;
    }

    const orientations = {
      vertical: worstFieldFraction(mv),
      horizontal: worstFieldFraction(mh),
      diag45: worstFieldFraction(m45),
      diag135: worstFieldFraction(m135),
    };
    const maxArea = worstFieldFraction(unionMask);
    const meanCpd = o => (cpdByOri[o].count > 0 ? cpdByOri[o].sum / cpdByOri[o].count : 0);
    let maxAreaOrientation = 'none';
    let bestOriArea = 0;
    let bestOriCpd = -1;
    for (const o of ORIENTATIONS) {
      const a = orientations[o];
      const c = meanCpd(o);
      if (a > bestOriArea + 1e-9 || (a > 0 && Math.abs(a - bestOriArea) <= 1e-9 && c > bestOriCpd)) {
        bestOriArea = a;
        bestOriCpd = c;
        maxAreaOrientation = o;
      }
    }
    const exceeds = maxArea > areaThreshold;
    const totalSum = ORIENTATIONS.reduce((s, o) => s + cpdByOri[o].sum, 0);
    const totalCount = ORIENTATIONS.reduce((s, o) => s + cpdByOri[o].count, 0);
    const dominantCpd = totalCount > 0 ? totalSum / totalCount : 0;
    return {
      exceeds,
      maxArea,
      maxAreaOrientation,
      orientations,
      fieldWidth: fw,
      fieldHeight: fh,
      dominantCpd,
    };
  }

  return {
    push(rgba) {
      const r = analyzeFrame(rgba);
      if (r.exceeds) exceedFrames++;
      if (r.maxArea > summaryMaxArea) {
        summaryMaxArea = r.maxArea;
        summaryMaxAreaFrame = frames;
        summaryMaxAreaOrientation = r.maxAreaOrientation;
      }
      for (const o of ORIENTATIONS) {
        if (r.orientations[o] > summaryOrientations[o]) summaryOrientations[o] = r.orientations[o];
      }
      frames++;
      return r;
    },
    summary() {
      return {
        frames,
        exceedFrames,
        maxArea: +summaryMaxArea.toFixed(4),
        maxAreaFrame: summaryMaxAreaFrame,
        maxAreaOrientation: summaryMaxAreaOrientation,
        orientations: {
          vertical: +summaryOrientations.vertical.toFixed(4),
          horizontal: +summaryOrientations.horizontal.toFixed(4),
          diag45: +summaryOrientations.diag45.toFixed(4),
          diag135: +summaryOrientations.diag135.toFixed(4),
        },
      };
    },
  };
}

export function analyzePatternFrame(rgba, opts) {
  return createPatternAuditor(opts).push(rgba);
}
