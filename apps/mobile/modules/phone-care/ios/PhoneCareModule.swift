import CryptoKit
import ExpoModulesCore
import Photos
import UIKit

/// iOS does not show the list of apps to anyone, so that part of the helper exists only on Android.
public final class PhoneCareModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PhoneCare")

    AsyncFunction("prints") { (ids: [String], kind: String) async -> [[String: Any?]] in
      let local = ids.map { $0.replacingOccurrences(of: "ph://", with: "") }
      let found = PHAsset.fetchAssets(withLocalIdentifiers: local, options: nil)
      var assets: [String: PHAsset] = [:]
      found.enumerateObjects { asset, _, _ in assets[asset.localIdentifier] = asset }
      var out: [[String: Any?]] = []
      for (n, id) in local.enumerated() {
        guard let asset = assets[id] else { out.append(["id": ids[n], "size": 0, "digest": nil, "look": nil]); continue }
        let (digest, size) = await Self.read(asset, hash: kind == "photo")
        out.append(["id": ids[n], "size": Double(size), "digest": digest, "look": kind == "photo" ? await Self.look(asset) : nil])
      }
      return out
    }

    AsyncFunction("storage") { () throws -> [String: Double] in
      let v = try URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityForImportantUsageKey])
      let total = Double(v.volumeTotalCapacity ?? 0)
      return ["total": total, "used": total - Double(v.volumeAvailableCapacityForImportantUsage ?? 0)]
    }

    AsyncFunction("hasUsage") { false }
    AsyncFunction("openUsageSettings") {}
    AsyncFunction("openStorage") { false }
    AsyncFunction("apps") { () -> [[String: Any?]] in [] }
    AsyncFunction("uninstall") { (_: String) in false }
  }

  /// Photos that live only in iCloud are not downloaded for the search: their size comes from the library.
  private static func read(_ asset: PHAsset, hash: Bool) async -> (String?, Int64) {
    guard let file = PHAssetResource.assetResources(for: asset).first(where: { [.photo, .video, .fullSizePhoto, .fullSizeVideo].contains($0.type) }) else { return (nil, 0) }
    let known = (file.value(forKey: "fileSize") as? Int64) ?? 0
    guard hash else { return (nil, known) }
    return await withCheckedContinuation { done in
      var sha = SHA256(); var size: Int64 = 0
      let options = PHAssetResourceRequestOptions(); options.isNetworkAccessAllowed = false
      PHAssetResourceManager.default().requestData(for: file, options: options, dataReceivedHandler: { sha.update(data: $0); size += Int64($0.count) }, completionHandler: { error in
        done.resume(returning: error == nil ? (Prints.hex(sha.finalize()), size) : (nil, known))
      })
    }
  }

  private static func look(_ asset: PHAsset) async -> String? {
    let options = PHImageRequestOptions(); options.deliveryMode = .fastFormat; options.resizeMode = .exact; options.isNetworkAccessAllowed = false; options.isSynchronous = false
    let image: UIImage? = await withCheckedContinuation { done in
      PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 128, height: 128), contentMode: .aspectFill, options: options) { image, _ in done.resume(returning: image) }
    }
    guard let cg = image?.cgImage else { return nil }
    var gray = [UInt8](repeating: 0, count: Prints.width * Prints.height)
    guard let context = CGContext(data: &gray, width: Prints.width, height: Prints.height, bitsPerComponent: 8, bytesPerRow: Prints.width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
    context.interpolationQuality = .medium
    context.draw(cg, in: CGRect(x: 0, y: 0, width: Prints.width, height: Prints.height))
    return Prints.look(gray)
  }
}
