#if DEMO
import XCTest

@MainActor
final class ViewerUITests: ViewerTestCase {
  private func tournament() {
    tab("Турниры")
    tap("event-siberia-cup")
    wait("Кубок Сибири")
  }

  func testLiveSwipeSoundAndMultiview() {
    launch()
    XCTAssertTrue(app.buttons["Эфир"].firstMatch.exists)
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch.waitForExistence(timeout: 10))
    capture("home")
    tournament()
    capture("event")
    tap("openTournament")
    wait("Ковёр 1")
    XCTAssertTrue(app.buttons["Качество видео"].firstMatch.waitForExistence(timeout: 12))
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    tap("Включить звук")
    capture("live-bout")
    checkMat(1, in: frame.frame)
    app.swipeUp()
    wait("Ковёр 2", timeout: 5)
    XCTAssertTrue(frame.waitForExistence(timeout: 12))
    capture("next-bout")
    checkMat(2, in: frame.frame)
    tap("Выключить звук")
    tap("На весь экран")
    XCTAssertTrue(frame.waitForExistence(timeout: 12))
    capture("bout-fullscreen")
    checkMat(2, in: frame.frame)
    tap("Свернуть")
    tap("Мультивью")
    tap("venue-2")
    XCTAssertTrue(app.buttons["venueSound"].waitForExistence(timeout: 8))
    capture("multiview", delay: 2)
    tap("venue-2")
    tap("broadcastGrid")
    tab("Главная")
    tap("Вернуться в эфир")
    XCTAssertTrue(app.buttons["venue-1"].waitForExistence(timeout: 8))
  }

  func testArchiveAthleteAndMoment() {
    launch()
    tab("Архив")
    XCTAssertTrue(app.buttons["recording-novosibirsk-open"].waitForExistence(timeout: 10))
    capture("archive")
    tap("event-replays-novosibirsk-open")
    tap("Иван Волков")
    wait("Схватки")
    XCTAssertTrue(app.buttons["history-mat-1-bout-0"].waitForExistence(timeout: 10))
    capture("athlete-sheet")
    tap("Закрыть")
    tap("flipBout")
    XCTAssertTrue(app.buttons["highlight.0"].waitForExistence(timeout: 8))
    capture("moments")
    tap("highlight.0")
    XCTAssertTrue(app.sliders["Позиция в записи"].firstMatch.waitForExistence(timeout: 12))
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    capture("bout-replay")
    tap("Пауза")
    XCTAssertGreaterThanOrEqual(elapsedSeconds(), 15)
    tap("Назад на 15 секунд")
    XCTAssertLessThan(elapsedSeconds(), 15)
    tap("flipBout")
    tap("highlight.0")
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertGreaterThanOrEqual(elapsedSeconds(), 15)
    tap("flipBout")
    tap("Смотреть целиком")
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertLessThan(elapsedSeconds(), 15)
    back()
    XCTAssertTrue(app.buttons["recording-novosibirsk-open"].waitForExistence(timeout: 5))
  }

  func testGlobalSearchAsGuest() {
    launch()
    tab("Турниры")
    tap("Все схватки")
    let search = app.textFields["Турнир, спортсмен или школа"]
    enter("Волков", in: search)
    XCTAssertTrue(app.buttons["Иван Волков"].firstMatch.waitForExistence(timeout: 10))
    search.typeText("\n")
    tap("Поставить лайк")
    tap("Войти")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 5))
  }
}
#endif
