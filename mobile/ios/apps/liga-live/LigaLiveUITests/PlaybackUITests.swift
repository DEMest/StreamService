#if DEMO
import AVKit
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
    let target = elapsedSeconds()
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
    XCTAssertEqual(elapsedSeconds(), target, accuracy: 1)
    tap("На весь экран")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    XCTAssertEqual(elapsedSeconds(), target, accuracy: 1)
    XCTAssertTrue(app.buttons["Выключить звук"].exists)
    capture("archive-landscape")
    checkMat(isComposite ? 2 : 1, in: frame.frame)
    XCUIDevice.shared.orientation = .portrait
    if app.buttons["Свернуть"].firstMatch.isHittable { tap("Свернуть") }
    XCTAssertEqual(elapsedSeconds(), target, accuracy: 1)
    back()
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 15))
    playerControls()
    tap("Пауза")
    XCTAssertGreaterThanOrEqual(elapsedSeconds(), target - 1)
    if isComposite { XCTAssertTrue(app.buttons["Камера 2"].isSelected) }
    capture("resume")
    tap("Назад на 15 секунд")
    XCTAssertLessThan(elapsedSeconds(), target)
    tap("Вперёд на 15 секунд")
    XCTAssertGreaterThanOrEqual(elapsedSeconds(), target - 1)
    // На компактных экранах ползунок перекрывает нижние точки проверки кадра.
    tap("Смотреть")
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForExistence(timeout: 5))
    frame.coordinate(withNormalizedOffset: .init(dx: 0.2, dy: 0.2)).tap()
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForNonExistence(timeout: 3))
    checkMat(isComposite ? 2 : 1, in: frame.frame)
    capture("resume-camera")
  }

  func testSeekDuringPlaybackKeepsClockMoving() {
    launch()
    tab("Архив")
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    playerControls()
    let slider = app.sliders["Позиция в записи"].firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 6))
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.isHittable)
    slider.adjust(toNormalizedSliderPosition: 0.38)
    let target = elapsedSeconds()
    XCTAssertGreaterThan(target, 6)
    XCTAssertLessThan(target, 22)
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForNonExistence(timeout: 10))
    frame.tap()
    tap("Пауза")
    XCTAssertGreaterThan(elapsedSeconds(), target + 1)
    capture("playing-seek")
  }

  func testBackgroundPreservesPausedAndPlayingRecording() {
    launch()
    tab("Архив")
    tap("recording-novosibirsk-open")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    playerControls()
    tap("Пауза")
    let slider = app.sliders["Позиция в записи"].firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 6))
    slider.adjust(toNormalizedSliderPosition: 0.30)
    let target = elapsedSeconds()
    XCTAssertGreaterThan(target, 4)
    if isComposite { tap("Камера 3") }
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    app.activate()
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Смотреть"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertEqual(elapsedSeconds(), target, accuracy: 1)
    if isComposite { XCTAssertTrue(app.buttons["Камера 3"].isSelected) }
    capture("background-paused")
    tap("Смотреть")
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    app.activate()
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    Thread.sleep(forTimeInterval: 2)
    playerControls()
    // Читаем позицию после остановки: во время просмотра панель скрывается по таймеру.
    tap("Пауза")
    XCTAssertGreaterThan(elapsedSeconds(), target + 1)
    if isComposite { XCTAssertTrue(app.buttons["Камера 3"].isSelected) }
    tap("Смотреть")
    XCTAssertTrue(app.buttons["Пауза"].firstMatch.waitForExistence(timeout: 5))
    capture("background-playing")
  }

  func testSystemPictureInPictureOnlyForCompatibleStreams() {
    launch()
    tap(isComposite ? "channel-bars/composite" : "channel-bars/mat-1")
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    playerControls()
    let button = app.buttons["Картинка в картинке"].firstMatch
    if isComposite || !AVPictureInPictureController.isPictureInPictureSupported() {
      XCTAssertFalse(button.exists)
      checkMat(1, in: frame.frame)
      return
    }
    XCTAssertTrue(button.waitForExistence(timeout: 5))
    button.tap()
    let active = XCTNSPredicateExpectation(predicate: NSPredicate(format: "selected == true"), object: button)
    XCTAssertEqual(XCTWaiter.wait(for: [active], timeout: 5), .completed)
    capture("picture-in-picture")
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    app.activate()
    playerControls()
    XCTAssertTrue(button.isSelected)
    button.tap()
    let stopped = XCTNSPredicateExpectation(predicate: NSPredicate(format: "selected == false"), object: button)
    XCTAssertEqual(XCTWaiter.wait(for: [stopped], timeout: 5), .completed)
    XCTAssertTrue(frame.waitForExistence(timeout: 10))
    capture("picture-return", delay: 1)
    checkMat(1, in: frame.frame)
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
