// SPDX-License-Identifier: AGPL-3.0-only
// Exercise metadata limits without allocating a large audio file.
@main
struct AudioFileCheck {
    static func main() {
        for channels: UInt32 in [1, 2, 6, 8, 32] {
            let capacity = Int64(512 << 20) / 4 / Int64(channels)
            precondition(AudioFileLimits.capacity(frames: capacity, channels: channels) == UInt32(capacity))
            precondition(AudioFileLimits.capacity(frames: capacity + 1, channels: channels) == nil)
            let grid = Int(256 << 20) / 4 / Int(channels)
            precondition(AudioFileLimits.fitsGrid(frames: grid, channels: Int(channels)))
            precondition(!AudioFileLimits.fitsGrid(frames: grid + 1, channels: Int(channels)))
        }
        for invalid: Int64 in [-1, 0, Int64(UInt32.max) + 1, Int64.max] {
            precondition(AudioFileLimits.capacity(frames: invalid, channels: 1) == nil)
        }
        precondition(AudioFileLimits.capacity(frames: 1, channels: 0) == nil)
        print("audio file: frame conversion, decoded PCM and offline grid budgets passed")
    }
}
