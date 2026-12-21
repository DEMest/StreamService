#if DEMO
import XCTest

@MainActor
final class PlaybackUITests: ViewerTestCase {
  private func playerControls() {
    if !app.buttons["На весь экран"].firstMatch.isHittable && !app.buttons["Свернуть"].firstMatch.isHittable {
      frame.tap()
    }
  }

  private func checkSelection(_ name: String, value: String, file: StaticString = #filePath, line: UInt = #line) {
    // VoiceOver обновляет значение кнопки после закрытия системного меню.
    let button = app.buttons[name].firstMatch
    let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: button)
    XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 4), .completed, file: file, line: line)
    XCTAssertEqual(button.value as? String, value, file: file, line: line)
  }

  private func position() -> Int {
    let time = app.staticTexts["elapsed"].firstMatch
    XCTAssertTrue(time.waitForExistence(timeout: 5))
    return time.label.split(separator: ":").compactMap { Int($0) }.reduce(0) { $0 * 60 + $1 }
  }

  func testArchiveSeekSpeedRotateAndResume() {
    launch()
    tab("Архив")
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    playerControls()
    let slider = app.sliders["Позиция в записи"].firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 10))
    tap("Пауза")
    tap("Выключить звук")
    XCTAssertTrue(app.buttons["Включить звук"].exists)
    tap("Включить звук")
    slider.adjust(toNormalizedSliderPosition: 0.53)
    let target = position()
    XCTAssertGreaterThan(target, 10)
    XCTAssertLessThan(target, 24)
    capture("replay-paused")
    tap("Скорость воспроизведения")
    capture("speed")
    tap("2×")
    checkSelection("Скорость воспроизведения", value: "2×")
    if isComposite {
      tap("Камера 2")
      XCTAssertTrue(app.buttons["Камера 2"].isSelected)
    }
    XCTAssertEqual(position(), target, accuracy: 1)
    tap("На весь экран")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    XCTAssertEqual(position(), target, accuracy: 1)
    XCTAssertTrue(app.buttons["Выключить звук"].exists)
    capture("archive-landscape")
    checkMat(isComposite ? 2 : 1, in: frame.frame)
    XCUIDevice.shared.orientation = .portrait
    if app.buttons["Свернуть"].firstMatch.isHittable { tap("Свернуть") }
    XCTAssertEqual(position(), target, accuracy: 1)
    back()
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    playerControls()
    tap("Пауза")
    XCTAssertGreaterThanOrEqual(position(), target - 1)
    capture("resume")
    tap("Назад на 15 секунд")
    XCTAssertLessThan(position(), target)
    tap("Вперёд на 15 секунд")
    XCTAssertGreaterThanOrEqual(position(), target - 1)
  }

  func testQuickSwitchingAndPlayerPanel() {
    launch()
    tab("Турниры")
    tap("event-siberia-cup")
    tap("openTournament")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    playerControls()
    tap("Качество видео")
    capture("quality")
    tap("До 360p")
    checkSelection("Качество видео", value: "360p")
    tap("Фильтры")
    capture("bout-filters")
    tap("Отмена")
    XCTAssertTrue(frame.waitForExistence(timeout: 5))
    app.swipeUp()
    app.swipeUp()
    app.swipeDown()
    wait("Ковёр 2")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    tab("Архив")
    tab("Главная")
    tab("Турниры")
    wait("Ковёр 2")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    capture("return-bout")
  }
}
#endif
