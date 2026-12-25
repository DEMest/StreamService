#if DEMO
import XCTest

@MainActor
final class DiscoveryUITests: ViewerTestCase {
  func testHomeToBoutAndInteractiveBack() {
    launch()
    let cup = app.buttons["event-siberia-cup"].firstMatch
    let lead = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch
    XCTAssertTrue(lead.waitForExistence(timeout: 10))
    for _ in 0..<6 where !cup.isHittable || cup.frame.midY > app.frame.height * 0.62 {
      let start = app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.74))
      let end = app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.42))
      start.press(forDuration: 0.08, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.4)
    }
    XCTAssertTrue(cup.isHittable)
    XCTAssertLessThan(cup.frame.midY, app.frame.height * 0.68)
    let top = cup.frame.minY
    capture("home-events")
    cup.tap()
    tap("openTournament")
    XCTAssertTrue(frame.waitForExistence(timeout: 18))
    checkMat(1, in: frame.frame)
    tap("Фильтры")
    let filters = app.navigationBars["Фильтры"].firstMatch
    XCTAssertTrue(filters.waitForExistence(timeout: 5))
    let origin = filters.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.4))
    origin.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.95)))
    XCTAssertTrue(filters.waitForNonExistence(timeout: 6))
    XCTAssertTrue(frame.waitForExistence(timeout: 6))
    checkMat(1, in: frame.frame)
    func swipeBack() {
      let start = app.coordinate(withNormalizedOffset: .init(dx: 0.004, dy: 0.44))
      let end = app.coordinate(withNormalizedOffset: .init(dx: 0.94, dy: 0.44))
      start.press(forDuration: 0.08, thenDragTo: end)
    }
    swipeBack()
    XCTAssertTrue(app.buttons["openTournament"].firstMatch.waitForExistence(timeout: 6))
    swipeBack()
    XCTAssertTrue(cup.waitForExistence(timeout: 6))
    XCTAssertEqual(cup.frame.minY, top, accuracy: 10)
    tab("Главная")
    XCTAssertTrue(lead.waitForExistence(timeout: 6))
    XCTAssertTrue(lead.isHittable)
  }

  func testMapSearchRevealsLiveTournament() {
    launch()
    tab("Ещё")
    tap("Карта турниров")
    let marker = app.descendants(matching: .any)["mapMarker"].firstMatch
    XCTAssertTrue(marker.waitForExistence(timeout: 12))
    capture("map", delay: 1.5)
    tap("Приблизить")
    tap("Весь мир")
    enter("Сибири\n", in: app.textFields["Турнир или город"])
    wait("Турниров на карте — 1")
    capture("map-filtered", delay: 0.8)
    marker.tap()
    XCTAssertTrue(app.buttons["openTournament"].firstMatch.waitForExistence(timeout: 8))
    wait("Кубок Сибири")
    back()
    XCTAssertEqual(app.textFields["Турнир или город"].value as? String, "Сибири")
  }

  func testScheduleResultsAndParticipants() {
    launch()
    tab("Турниры")
    tap("event-siberia-cup")
    XCTAssertTrue(app.buttons["openTournament"].firstMatch.waitForExistence(timeout: 10))
    app.swipeUp()
    tap("Расписание")
    let matches = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'bout-'"))
    XCTAssertTrue(matches.firstMatch.waitForExistence(timeout: 8))
    capture("schedule")
    tap("Результаты")
    XCTAssertTrue(matches.firstMatch.waitForExistence(timeout: 8))
    capture("results")
    tap("Участники")
    let athlete = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'athlete-'")).firstMatch
    XCTAssertTrue(athlete.waitForExistence(timeout: 12))
    capture("participants")
    athlete.tap()
    XCTAssertTrue(app.navigationBars["Спортсмен"].waitForExistence(timeout: 6))
  }

  func testAthletesPaginationPreservesPosition() throws {
    launch()
    tab("Ещё")
    tap("Спортсмены")
    let athletes = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'athlete-'"))
    XCTAssertTrue(athletes.firstMatch.waitForExistence(timeout: 10))
    let next = app.buttons["Показать ещё"].firstMatch
    for _ in 0..<6 where !next.isHittable { app.swipeUp() }
    XCTAssertTrue(next.isHittable)
    let anchor = try XCTUnwrap(athletes.allElementsBoundByIndex.last(where: \.isHittable)).identifier
    let athlete = app.buttons["athlete-athlete-4-3-1"].firstMatch
    XCTAssertFalse(athlete.exists)
    next.tap()
    XCTAssertTrue(next.waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.buttons[anchor].firstMatch.isHittable)
    for _ in 0..<4 where !athlete.isHittable { app.swipeUp() }
    XCTAssertTrue(athlete.isHittable)
    capture("athletes-page-two")
    athlete.tap()
    XCTAssertTrue(app.navigationBars["Спортсмен"].firstMatch.waitForExistence(timeout: 8))
    back()
    XCTAssertTrue(athlete.isHittable)
  }

  func testOrganizationArchiveAndEmptySearch() {
    launch()
    tab("Ещё")
    tap("Организации")
    tap("organization-bars")
    let archive = app.scrollViews.buttons["Архив"].firstMatch
    XCTAssertTrue(archive.waitForExistence(timeout: 10))
    let stream = app.buttons[isComposite ? "channel-bars/composite" : "channel-bars/mat-1"].firstMatch
    XCTAssertTrue(stream.waitForExistence(timeout: 8))
    capture("organization")
    if isComposite {
      XCTAssertFalse(app.buttons["allChannels"].exists)
    } else {
      tap("allChannels")
      let first = app.buttons["tile-bars/mat-1"].firstMatch
      XCTAssertTrue(first.waitForExistence(timeout: 10))
      capture("organization-grid", delay: 2)
      for n in 1...4 {
        let bounds = app.buttons["tile-bars/mat-\(n)"].firstMatch.frame
        let height = bounds.width * 9 / 16
        checkMat(n, in: CGRect(x: bounds.minX, y: bounds.maxY - height, width: bounds.width, height: height))
      }
      first.tap()
      XCTAssertTrue(first.isSelected)
      tap("Выключить звук")
      XCTAssertFalse(first.isSelected)
      let second = app.buttons["tile-bars/mat-2"].firstMatch
      second.tap()
      XCTAssertTrue(second.isSelected)
      second.tap()
      XCTAssertTrue(frame.waitForExistence(timeout: 20))
      checkMat(2, in: frame.frame)
      back()
      tap("allChannels")
      XCTAssertTrue(stream.waitForExistence(timeout: 8))
    }
    archive.tap()
    XCTAssertTrue(stream.waitForNonExistence(timeout: 6))
    let recording = app.buttons["recording-novosibirsk-open"].firstMatch
    XCTAssertTrue(recording.waitForExistence(timeout: 8))
    capture("organization-archive")
    recording.tap()
    XCTAssertTrue(frame.waitForExistence(timeout: 20))
    back()
    XCTAssertTrue(archive.isSelected)
    tap("Трансляции")
    XCTAssertTrue(stream.waitForExistence(timeout: 8))
    tab("Главная")
    tap("openSearch")
    enter("нетсовпадений98317\n", in: app.textFields.firstMatch)
    wait("Ничего не найдено")
    tap("Посмотреть весь архив")
    XCTAssertTrue(recording.waitForExistence(timeout: 8))
    tab("Главная")
    XCTAssertEqual(app.textFields.firstMatch.value as? String, "нетсовпадений98317")
  }

  func testFeedbackRequiresConsentOnDemoServer() {
    launch()
    tab("Ещё")
    tap("Обратная связь")
    let topic = app.textFields["От 3 до 120 символов"].firstMatch
    XCTAssertTrue(topic.waitForExistence(timeout: 5))
    topic.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
      .withOffset(.init(dx: 0, dy: -21)).tap()
    topic.typeText("Проверка формы")
    let message = app.textFields["Опишите вопрос или проблему"].firstMatch
    enter("Локальная проверка для симулятора", in: message)
    if app.keyboards.firstMatch.exists {
      tap("closeFeedbackKeyboard")
      XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
    }
    let submit = app.buttons["Отправить"].firstMatch
    for _ in 0..<3 where !submit.exists || submit.frame.maxY > app.frame.height - 95 {
      let start = app.coordinate(withNormalizedOffset: .init(dx: 0.06, dy: 0.75))
      let end = app.coordinate(withNormalizedOffset: .init(dx: 0.06, dy: 0.25))
      start.press(forDuration: 0.08, thenDragTo: end)
    }
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
    XCTAssertFalse(submit.isEnabled)
    tap("consent")
    XCTAssertTrue(submit.isEnabled)
    XCTAssertTrue(submit.isHittable)
    submit.tap()
    wait("Спасибо за обращение")
    tap("Готово")
    XCTAssertTrue(app.buttons["Обратная связь"].waitForExistence(timeout: 5))
  }
}
#endif
