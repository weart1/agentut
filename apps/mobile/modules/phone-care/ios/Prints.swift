import CryptoKit
import Foundation

/// Pure part without system classes. The Kotlin file next to it gives the same results.
enum Prints {
  static let width = 9
  static let height = 8

  /// 64 bits: is every point of a 9 by 8 gray picture darker than its right neighbour.
  static func look(_ gray: [UInt8]) -> String? {
    guard gray.count == width * height else { return nil }
    var bits: UInt64 = 0
    for y in 0..<height {
      for x in 0..<(width - 1) {
        bits = (bits << 1) | (gray[y * width + x] < gray[y * width + x + 1] ? 1 : 0)
      }
    }
    let hex = String(bits, radix: 16)
    return String(repeating: "0", count: 16 - hex.count) + hex
  }

  static func hex(_ digest: SHA256.Digest) -> String { digest.map { String(format: "%02x", $0) }.joined() }
}
