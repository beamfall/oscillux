// SPDX-License-Identifier: AGPL-3.0-only
//! Radix-2 complex FFT that transforms two real frames at once: frame `a` in the real part and
//! frame `b` in the imaginary part, separated afterwards with
//! `A[k] = (Z[k] + conj Z[N-k]) / 2` and `B[k] = (Z[k] - conj Z[N-k]) / 2i`.
//!
//! Twiddles are evaluated directly with `libm`, so every target computes the same bits.

use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

pub(crate) struct PairFft {
    n: usize,
    cos: Vec<f64>,
    neg_sin: Vec<f64>,
    bit_rev: Vec<(usize, usize)>,
    re: Vec<f64>,
    im: Vec<f64>,
}

impl PairFft {
    /// `n` is a power of two of at least 4.
    pub(crate) fn new(n: usize) -> PairFft {
        let angle = |k: usize| 2.0 * PI * k as f64 / n as f64;
        let base_cos: Vec<f64> = (0..n / 2).map(|k| libm::cos(angle(k))).collect();
        let base_neg_sin: Vec<f64> = (0..n / 2).map(|k| -libm::sin(angle(k))).collect();
        // Pack twiddles sequentially per radix-2 stage (total length n - 1) so the inner
        // butterfly loop streams contiguous slices with identical twiddle bits.
        let mut cos = Vec::with_capacity(n - 1);
        let mut neg_sin = Vec::with_capacity(n - 1);
        let mut len = 2;
        while len <= n {
            let half = len / 2;
            let stride = n / len;
            for k in 0..half {
                cos.push(base_cos[k * stride]);
                neg_sin.push(base_neg_sin[k * stride]);
            }
            len <<= 1;
        }
        let bits = n.trailing_zeros();
        let mut bit_rev = Vec::with_capacity(n / 2);
        for i in 0..n {
            let j = i.reverse_bits() >> (usize::BITS - bits);
            if i < j {
                bit_rev.push((i, j));
            }
        }
        PairFft {
            n,
            cos,
            neg_sin,
            bit_rev,
            re: vec![0.0; n],
            im: vec![0.0; n],
        }
    }

    /// Input buffers: fill the real part with frame `a` and the imaginary part with frame `b`.
    pub(crate) fn inputs(&mut self) -> (&mut [f64], &mut [f64]) {
        (&mut self.re, &mut self.im)
    }

    /// Transforms the inputs and writes `|A[k]|` and `|B[k]|` for `k < mag_a.len()` (at most
    /// `N/2 + 1`).
    #[cfg(test)]
    pub(crate) fn magnitudes(&mut self, mag_a: &mut [f64], mag_b: &mut [f64]) {
        self.magnitudes_range(0..mag_a.len(), mag_a, mag_b);
    }

    /// Transforms the inputs and writes `|A[k]|` and `|B[k]|` for `k` in `range`.
    pub(crate) fn magnitudes_range(
        &mut self,
        range: core::ops::Range<usize>,
        mag_a: &mut [f64],
        mag_b: &mut [f64],
    ) {
        self.run();
        let n = self.n;
        let mask = n - 1;
        for k in range {
            let j = (n - k) & mask;
            let (zr, zi, cr, ci) = (self.re[k], self.im[k], self.re[j], -self.im[j]);
            let (ar, ai) = ((zr + cr) * 0.5, (zi + ci) * 0.5);
            // (Z - conj Z[N-k]) / 2i: (x + iy) / 2i = (y - ix) / 2
            let (dr, di) = (zr - cr, zi - ci);
            let (br, bi) = (di * 0.5, -dr * 0.5);
            mag_a[k] = libm::sqrt(ar * ar + ai * ai);
            mag_b[k] = libm::sqrt(br * br + bi * bi);
        }
    }

    fn run(&mut self) {
        let n = self.n;
        for &(i, j) in &self.bit_rev {
            self.re.swap(i, j);
            self.im.swap(i, j);
        }
        let mut len = 2;
        let mut tw = 0;
        while len <= n {
            let half = len / 2;
            let cos = &self.cos[tw..tw + half];
            let neg_sin = &self.neg_sin[tw..tw + half];
            tw += half;
            for (re_chunk, im_chunk) in self
                .re
                .chunks_exact_mut(len)
                .zip(self.im.chunks_exact_mut(len))
            {
                let (re_lo, re_hi) = re_chunk.split_at_mut(half);
                let (im_lo, im_hi) = im_chunk.split_at_mut(half);
                for k in 0..half {
                    let wr = cos[k];
                    let wi = neg_sin[k];
                    let rb = re_hi[k];
                    let ib = im_hi[k];
                    let xr = rb * wr - ib * wi;
                    let xi = rb * wi + ib * wr;
                    let ra = re_lo[k];
                    let ia = im_lo[k];
                    re_hi[k] = ra - xr;
                    im_hi[k] = ia - xi;
                    re_lo[k] = ra + xr;
                    im_lo[k] = ia + xi;
                }
            }
            len <<= 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn direct(x: &[f64], k: usize) -> f64 {
        let n = x.len();
        let (mut r, mut i) = (0.0, 0.0);
        for (t, v) in x.iter().enumerate() {
            let a = 2.0 * PI * ((k * t) % n) as f64 / n as f64;
            r += v * libm::cos(a);
            i -= v * libm::sin(a);
        }
        libm::sqrt(r * r + i * i)
    }

    #[test]
    fn pair_matches_direct_dft() {
        let n = 64;
        let a: Vec<f64> = (0..n).map(|i| libm::sin(i as f64 * 0.37) + 0.2).collect();
        let b: Vec<f64> = (0..n).map(|i| libm::cos(i as f64 * 1.9) - 0.1).collect();
        let mut fft = PairFft::new(n);
        let (re, im) = fft.inputs();
        re.copy_from_slice(&a);
        im.copy_from_slice(&b);
        let (mut ma, mut mb) = (vec![0.0; n / 2 + 1], vec![0.0; n / 2 + 1]);
        fft.magnitudes(&mut ma, &mut mb);
        for k in 0..=n / 2 {
            assert!((ma[k] - direct(&a, k)).abs() < 1e-10, "a {k}");
            assert!((mb[k] - direct(&b, k)).abs() < 1e-10, "b {k}");
        }
    }
}
