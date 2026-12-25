#if DEMO
import XCTest

@MainActor
final class CatalogUITests: ViewerTestCase {
  func testLookupAthleteAndOpenRecordedMatch() {
    launch()
    tap("openSearch")
    let field = app.textFields.firstMatch
    enter("Волков\n", in: field)
    tap("Спортсмены")
    XCTAssertTrue(app.buttons["athlete-athlete-1-0-0"].waitForExistence(timeout: 10))
    capture("search")
    tap("athlete-athlete-1-0-0")
    wait("Иван Волков")
    XCTAssertTrue(app.buttons["history-final"].waitForExistence(timeout: 10))
    capture("athlete")
    tap("history-final")
    wait("Ковёр 1")
    tap("Смотреть")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    back()
    wait("Иван Волков")
    back()
    XCTAssertEqual(field.value as? String, "Волков")
  }

  func testCatalogFiltersAndTabHistory() {
    launch()
    tab("Турниры")
    XCTAssertTrue(app.buttons["event-siberia-cup"].waitForExistence(timeout: 8))
    capture("events")
    tap("Афиши")
    capture("posters")
    tap("Предстоящие")
    let future = app.buttons["event-open-cup"]
    XCTAssertTrue(future.waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["event-siberia-cup"].waitForNonExistence(timeout: 5))
    tap("event-open-cup")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Открытый межрегиональный'")).firstMatch.waitForExistence(timeout: 6))
    capture("long-title")
    tab("Архив")
    XCTAssertTrue(app.buttons["recording-novosibirsk-open"].waitForExistence(timeout: 8))
    tab("Турниры")
    XCTAssertTrue(app.navigationBars["Турнир"].waitForExistence(timeout: 6))
    back()
    XCTAssertTrue(future.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["event-siberia-cup"].exists)
    tap("catalogFilters")
    capture("filters")
    let city = app.textFields["Город"].firstMatch
    XCTAssertTrue(city.waitForExistence(timeout: 4))
    XCTAssertGreaterThanOrEqual(city.frame.height, 44)
    tap("Отмена")
    enter("Кубок\n", in: app.textFields["Турнир или город"])
    wait("Турниров не найдено")
    tap("Сбросить фильтры")
    tap("event-siberia-cup")
    tab("Турниры")
    XCTAssertTrue(app.buttons["event-open-cup"].waitForExistence(timeout: 8))
  }

  func testPublicStreamChatAndBackground() {
    launch()
    let id = isComposite ? "channel-bars/composite" : "channel-bars/mat-1"
    tap(id)
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    if isComposite { tap("Камера 3") }
    capture("channel")
    checkMat(isComposite ? 3 : 1, in: frame.frame)
    tap("openChat")
    let message = app.textFields["Сообщение"].firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    capture("chat")
    // В многострочном редакторе рамка внутреннего текста имеет высоту одной строки.
    let composer = app.otherElements["chatInputArea"].firstMatch
    XCTAssertTrue(composer.waitForExistence(timeout: 5))
    XCTAssertGreaterThanOrEqual(composer.frame.height, 44)
    XCTAssertGreaterThanOrEqual(composer.frame.width, 44)
    for name in ["Имя в чате", "Отправить сообщение"] {
      let button = app.buttons[name].firstMatch
      XCTAssertTrue(button.exists, name)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44, name)
      XCTAssertGreaterThanOrEqual(button.frame.width, 44, name)
    }
    composer.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.05)).tap()
    message.typeText("Привет")
    XCTAssertEqual(message.value as? String, "Привет")
    XCTAssertTrue(app.buttons["Отправить сообщение"].isEnabled)
    tap("Закрыть")
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    back()
    tap("Вернуться в эфир")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    if isComposite { XCTAssertTrue(app.buttons["Камера 3"].isSelected) }
    checkMat(isComposite ? 3 : 1, in: frame.frame)
    capture("resume-channel")
    checkClockMoves(in: frame.frame)
  }

  func testLiveListToGridAndLandscape() {
    launch()
    tab("Эфир")
    XCTAssertTrue(app.buttons["Кубок Сибири"].firstMatch.waitForExistence(timeout: 8))
    capture("live")
    tap("Кубок Сибири")
    tap("venue-4")
    XCTAssertTrue(app.buttons["venueSound"].waitForExistence(timeout: 8))
    capture("live-grid", delay: 2)
    for number in 1...4 {
      checkMat(number, in: app.buttons["venue-\(number)"].firstMatch.frame)
    }
    tap("venue-4")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    capture("selected-mat")
    checkMat(4, in: frame.frame)
    tap("На весь экран")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(frame.waitForExistence(timeout: 12))
    capture("landscape", delay: 1.2)
    checkMat(4, in: frame.frame)
    XCUIDevice.shared.orientation = .portrait
    XCTAssertTrue(frame.waitForExistence(timeout: 12))
    if app.buttons["Свернуть"].firstMatch.isHittable { tap("Свернуть") }
    let menu = app.buttons["switchMat"].firstMatch
    XCTAssertTrue(menu.waitForExistence(timeout: 8))
    XCTAssertGreaterThanOrEqual(menu.frame.height, 44)
    XCTAssertGreaterThanOrEqual(menu.frame.width, 44)
    menu.tap()
    tap("Ковёр 2")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    capture("switched-mat", delay: 1.5)
    checkMat(2, in: frame.frame)
    back()
    tap("Вернуться в эфир")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    checkMat(2, in: frame.frame)
    tap("broadcastGrid")
    XCTAssertTrue(app.buttons["venue-1"].waitForExistence(timeout: 8))
  }
}
#endif
