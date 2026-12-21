#if DEMO
import XCTest

extension ViewerTestCase {
  // На стенде ковры синий, бирюзовый, оранжевый и фиолетовый.
  // Проверяем реальный снимок, а не только isReadyForDisplay. Во всех четырёх
  // частях окна должен быть один цвет, в том числе в полноэкранном режиме.
  func checkMat(_ number: Int, in bounds: CGRect, file: StaticString = #filePath, line: UInt = #line) {
    let image = XCUIScreen.main.screenshot().image
    for x in [0.32, 0.68] {
      for y in [0.36, 0.64] {
        let point = CGPoint(x: bounds.minX + x * bounds.width, y: bounds.minY + y * bounds.height)
        let actual = mat(in: image, at: point)
        XCTAssertEqual(actual, number, "Кадр в точке \(point), границы \(bounds)", file: file, line: line)
      }
    }
  }

  private func mat(in image: UIImage, at point: CGPoint) -> Int? {
    guard let context = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let bytes = context.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
    UIGraphicsPushContext(context)
    image.draw(at: CGPoint(x: -point.x, y: -point.y))
    UIGraphicsPopContext()
    let red = Double(bytes[0]), green = Double(bytes[1]), blue = Double(bytes[2])
    guard max(red, green, blue) > 40 else { return nil }
    // Допускаем затемнение под панелью управления и отличия цветового пространства H.264.
    if blue > 1.65 * max(red, green) { return 1 }
    if min(green, blue) > 1.3 * red { return 2 }
    if red > 1.3 * green && green > 1.7 * blue { return 3 }
    if min(red, blue) > 1.3 * green { return 4 }
    return nil
  }
}
#endif
