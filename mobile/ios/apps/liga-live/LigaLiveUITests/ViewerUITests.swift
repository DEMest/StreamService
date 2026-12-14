#if DEMO
import XCTest

@MainActor
final class ViewerUITests: XCTestCase {
  private let app = XCUIApplication()

  private func launch() {
    continueAfterFailure = false
    app.launch()
    XCTAssertTrue(app.staticTexts["Кубок Сибири"].waitForExistence(timeout: 12))
  }

  private func tap(_ id: String) {
    let button = app.buttons[id].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 8), id)
    button.tap()
  }

  private func capture(_ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  func testLiveSwipeSoundAndMultiview() {
    launch()
    XCTAssertTrue(app.tabBars.buttons["Эфир"].exists)
    capture("Турнир")
    tap("openTournament")
    XCTAssertTrue(app.staticTexts["Ковёр 1"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["Качество видео"].firstMatch.waitForExistence(timeout: 12))
    XCTAssertTrue(app.descendants(matching: .any)["videoFrame"].firstMatch.waitForExistence(timeout: 20))
    tap("Включить звук")
    capture("Схватка")
    app.swipeUp()
    XCTAssertTrue(app.staticTexts["Ковёр 2"].waitForExistence(timeout: 5))
    tap("Выключить звук")
    tap("На весь экран")
    tap("Свернуть")
    tap("Мультивью")
    tap("venue-2")
    XCTAssertTrue(app.buttons["venueSound"].waitForExistence(timeout: 8))
    capture("Мультивью")
    tap("venue-2")
    tap("broadcastGrid")
    app.tabBars.buttons["Лента"].tap()
    tap("Вернуться в эфир")
    XCTAssertTrue(app.buttons["venue-1"].waitForExistence(timeout: 8))
  }

  func testArchiveAthleteAndMoment() {
    launch()
    tap("Архив")
    XCTAssertTrue(app.staticTexts["Первенство Новосибирска"].waitForExistence(timeout: 8))
    tap("openTournament")
    tap("Иван Волков")
    XCTAssertTrue(app.staticTexts["Схватки"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["Кубок Сибири"].firstMatch.waitForExistence(timeout: 8))
    tap("Закрыть")
    tap("flipBout")
    XCTAssertTrue(app.buttons["highlight.0"].waitForExistence(timeout: 8))
    capture("Моменты")
    tap("highlight.0")
    XCTAssertTrue(app.sliders["Позиция в записи"].firstMatch.waitForExistence(timeout: 12))
    XCTAssertTrue(app.descendants(matching: .any)["videoFrame"].firstMatch.waitForExistence(timeout: 20))
    capture("Запись")
    tap("Назад")
    XCTAssertTrue(app.staticTexts["Первенство Новосибирска"].waitForExistence(timeout: 5))
  }

  func testGlobalSearchAsGuest() {
    launch()
    tap("Все схватки")
    let search = app.textFields["Турнир, спортсмен или школа"]
    XCTAssertTrue(search.waitForExistence(timeout: 5))
    search.tap()
    search.typeText("Волков")
    XCTAssertTrue(app.buttons["Иван Волков"].firstMatch.waitForExistence(timeout: 10))
    search.typeText("\n")
    tap("Поставить лайк")
    tap("Войти")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 5))
  }
}
#endif
