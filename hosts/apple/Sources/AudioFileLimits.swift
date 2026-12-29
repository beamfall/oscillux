// SPDX-License-Identifier: AGPL-3.0-only
// AVAudioPCMBuffer takes a UInt32 frame count. Check the byte budget by
// division so even a corrupt length cannot overflow a byte-count product.
enum AudioFileLimits {
    static let decodedMiB = 512
    private static let maxSamples = (decodedMiB << 20) / MemoryLayout<Float>.stride

    static func capacity(frames: Int64, channels: UInt32) -> UInt32? {
        guard frames > 0, channels > 0, let count = UInt32(exactly: frames),
              count <= UInt32(maxSamples) / channels else { return nil }
        return count
    }

    // Offline grid construction needs a contiguous interleaved buffer. Above
    // 256 MiB keep the live tracker and interleave one DSP chunk at a time.
    static func fitsGrid(frames: Int, channels: Int) -> Bool {
        frames <= maxSamples / 2 / channels
    }
}
