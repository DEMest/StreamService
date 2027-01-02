#if DEMO
import XCTest

@MainActor
final class RecoveryUITests: ViewerTestCase {
  private func delayServer(seconds: Int) async throws {
    let endpoint = try XCTUnwrap(URL(string: "http://127.0.0.1:3102/test/outage"))
    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.setValue(String(seconds), forHTTPHeaderField: "X-Demo-Outage")
    let (_, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 204, "Запустите стенд с LIGA_NETWORK_TEST=1")
  }

  func testColdStartWithoutConnection() async throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["LIGA_NETWORK_TEST"] == "1",
                      "Для сценария нужен отдельный стенд с LIGA_NETWORK_TEST=1")
    try await delayServer(seconds: 16)
    launch()
    capture("loading")
    wait("Нет соединения. Проверьте подключение к интернету.", timeout: 20)
    let stream = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch
    XCTAssertFalse(stream.exists)
    capture("first-offline")
    tap("Повторить")
    XCTAssertTrue(stream.waitForExistence(timeout: 15))
    XCTAssertFalse(app.buttons["Повторить"].firstMatch.exists)
  }

  func testRefreshKeepsPreviousContentUntilRetry() async throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["LIGA_NETWORK_TEST"] == "1",
                      "Для сценария нужен отдельный стенд с LIGA_NETWORK_TEST=1")
    launch()
    let stream = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch
    XCTAssertTrue(stream.waitForExistence(timeout: 10))
    capture("before-outage")
    try await delayServer(seconds: 16)
    let origin = app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.22))
    let end = app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.86))
    origin.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.5)
    capture("refreshing")
    wait("Нет соединения. Проверьте подключение к интернету.", timeout: 22)
    XCTAssertTrue(stream.exists)
    capture("offline")
    tap("Повторить")
    XCTAssertTrue(app.buttons["Повторить"].firstMatch.waitForNonExistence(timeout: 15))
    XCTAssertTrue(stream.waitForExistence(timeout: 8))
    capture("recovered")
    stream.tap()
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    capture("before-live-outage")
    try await delayServer(seconds: 25)
    try await Task.sleep(for: .seconds(23))
    capture("interrupted")
    try await Task.sleep(for: .seconds(7))
    XCTAssertTrue(frame.waitForExistence(timeout: 25))
    XCTAssertFalse(app.staticTexts["Видео недоступно"].exists)
    capture("recovered-live")
    checkMat(1, in: frame.frame)
    checkClockMoves(in: frame.frame)
  }
}
#endif
