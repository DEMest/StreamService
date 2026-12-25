import XCTest

@MainActor
class ViewerTestCase: XCTestCase {
  let app = XCUIApplication()
  var frame: XCUIElement { app.descendants(matching: .any)["videoFrame"].firstMatch }
  var isComposite: Bool { ProcessInfo.processInfo.environment["LIGA_MODE"] == "composite" }

  func launch(largeText: Bool = false) {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    app.launchArguments = ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU"]
    if largeText { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"] }
    #if DEMO
    app.launchArguments.append("-LatinTestKeyboard")
    #endif
    app.launch()
    XCTAssertTrue(app.buttons["openSearch"].waitForExistence(timeout: 12))
  }

  func tab(_ title: String, file: StaticString = #filePath, line: UInt = #line) {
    // На iPad системная панель вкладок может быть частью верхней панели без AXTabBar.
    let tab = app.tabBars.firstMatch.exists
      ? app.tabBars.buttons[title].firstMatch
      : app.buttons[title].firstMatch
    XCTAssertTrue(tab.waitForExistence(timeout: 5), title, file: file, line: line)
    tab.tap()
  }

  func tap(_ id: String, timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
    let button = app.buttons[id].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: timeout), id, file: file, line: line)
    button.tap()
  }

  func back(file: StaticString = #filePath, line: UInt = #line) {
    let button = app.navigationBars.buttons.element(boundBy: 0)
    XCTAssertTrue(button.waitForExistence(timeout: 5), file: file, line: line)
    button.tap()
  }

  func wait(_ text: String, timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(app.staticTexts[text].firstMatch.waitForExistence(timeout: timeout), text, file: file, line: line)
  }

  func elapsedSeconds() -> Int {
    let time = app.staticTexts["elapsed"].firstMatch
    XCTAssertTrue(time.waitForExistence(timeout: 5))
    return time.label.split(separator: ":").compactMap { Int($0) }.reduce(0) { $0 * 60 + $1 }
  }

  func capture(_ name: String, delay: TimeInterval = 0.4) {
    if delay > 0 { Thread.sleep(forTimeInterval: delay) }
    let screenshot = XCUIScreen.main.screenshot()
    if XCUIDevice.shared.orientation.isLandscape {
      XCTAssertGreaterThan(screenshot.image.size.width, screenshot.image.size.height)
    }
    let shot = XCTAttachment(screenshot: screenshot)
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  func enter(_ text: String, in field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(field.waitForExistence(timeout: 8), file: file, line: line)
    field.tap()
    field.typeText(text)
  }
}
