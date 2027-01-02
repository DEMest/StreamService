import SwiftUI
import ImageIO

private actor ImageCache {
  static let shared = ImageCache()

  private let memory = NSCache<NSString, UIImage>()
  private let session: URLSession

  init() {
    memory.totalCostLimit = 48 * 1024 * 1024
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.timeoutIntervalForRequest = 12
    config.urlCache = URLCache(memoryCapacity: 8 * 1024 * 1024, diskCapacity: 0)
    session = URLSession(configuration: config)
  }

  func image(for url: URL, pixels: Int, quad: Int?, version: Int) async throws -> UIImage? {
    guard quad.map({ (1...4).contains($0) }) ?? true else { return nil }
    let key = "\(url.absoluteString)#\(pixels)-\(quad ?? 0)-\(version)" as NSString
    if let hit = memory.object(forKey: key) { return hit }
    var request = URLRequest(url: url)
    if version != 0 { request.cachePolicy = .reloadIgnoringLocalCacheData }
    let (data, response) = try await session.data(for: request)
    try Task.checkCancellation()
    guard (response as? HTTPURLResponse)?.statusCode == 200,
          let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels * (quad == nil ? 1 : 2),
      kCGImageSourceShouldCacheImmediately: true
    ]
    guard var image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    if let quad {
      let width = image.width / 2, height = image.height / 2
      let rect = CGRect(x: quad.isMultiple(of: 2) ? width : 0, y: quad > 2 ? height : 0,
                        width: width, height: height)
      guard let crop = image.cropping(to: rect) else { return nil }
      image = crop
    }
    let result = UIImage(cgImage: image)
    memory.setObject(result, forKey: key, cost: image.bytesPerRow * image.height * (quad == nil ? 1 : 4))
    return result
  }
}

struct RemoteImage<Placeholder: View>: View {
  let url: URL?
  var pixels = 1200
  var quad: Int? = nil
  var version = 0
  @ViewBuilder let placeholder: () -> Placeholder
  @State private var image: UIImage?
  @State private var loadedURL: URL?
  @State private var loadedQuad: Int?

  var body: some View {
    GeometryReader { area in
      Group {
        if loadedURL == url, loadedQuad == quad, let image {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          placeholder()
        }
      }
      .frame(width: area.size.width, height: area.size.height)
      .clipped()
    }
    .accessibilityHidden(true)
    .task(id: "\(url?.absoluteString ?? "")-\(pixels)-\(quad ?? 0)-\(version)") {
      guard let url else { image = nil; return }
      let result = try? await ImageCache.shared.image(for: url, pixels: pixels, quad: quad, version: version)
      if !Task.isCancelled, let result {
        loadedURL = url
        loadedQuad = quad
        image = result
      }
    }
  }
}
