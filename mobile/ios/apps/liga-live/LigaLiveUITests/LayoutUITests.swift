#if DEMO
import XCTest

@MainActor
final class LayoutUITests: ViewerTestCase {
  func testLongNameAndMissingPortrait() {
    launch()
    tab("Эфир")
    tap("Кубок Сибири")
    tap("venue-3")
    tap("Открыть схватку")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    let label = "Иван Александров-Забайкальский"
    let athlete = app.buttons[label].firstMatch
    XCTAssertTrue(athlete.isHittable)
    XCTAssertGreaterThanOrEqual(athlete.frame.minX, 0)
    XCTAssertLessThan(athlete.frame.maxX, app.frame.midX)
    capture("long-name")
    checkMat(3, in: frame.frame)
    athlete.tap()
    wait(label)
    capture("long-athlete")
    tap("Профиль спортсмена")
    XCTAssertTrue(app.navigationBars["Спортсмен"].firstMatch.waitForExistence(timeout: 8))
    wait(label)
    XCTAssertTrue(app.buttons["history-mat-3-bout-1"].firstMatch.waitForExistence(timeout: 8))
  }

  func testLargerTextAndAccessibleTargets() {
    launch(largeText: true)
    let stream = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch
    XCTAssertTrue(stream.waitForExistence(timeout: 10))
    capture("large-home")
    let width = app.frame.width
    for name in ["openSearch", "openProfile", "Все турниры", "Архив записей"] {
      let button = app.buttons[name].firstMatch
      XCTAssertTrue(button.exists, name)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44, name)
      XCTAssertGreaterThanOrEqual(button.frame.width, 44, name)
      XCTAssertGreaterThanOrEqual(button.frame.minX, 0)
      XCTAssertLessThanOrEqual(button.frame.maxX, width)
    }
    tab("Турниры")
    let cup = app.buttons["event-siberia-cup"].firstMatch
    XCTAssertTrue(cup.waitForExistence(timeout: 10))
    capture("large-events")
    cup.tap()
    XCTAssertTrue(app.buttons["openTournament"].firstMatch.waitForExistence(timeout: 10))
    capture("large-event")
    tap("openTournament")
    wait("Ковёр 1")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    capture("large-bout")
    tap("Следующая схватка")
    wait("Ковёр 2")
    XCTAssertTrue(frame.waitForExistence(timeout: 16))
    tap("Предыдущая схватка")
    wait("Ковёр 1")
    back()
    tab("Архив")
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    capture("large-video")
    XCTAssertLessThanOrEqual(app.buttons["На весь экран"].firstMatch.frame.maxX, width)
  }
}
#endif
