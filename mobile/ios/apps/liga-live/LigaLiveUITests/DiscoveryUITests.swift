#if DEMO
import XCTest

@MainActor
final class DiscoveryUITests: ViewerTestCase {
  func testMapSearchRevealsLiveTournament() {
    launch()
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

  func testFeedbackRequiresConsentOnDemoServer() {
    launch()
    tab("Ещё")
    tap("Обратная связь")
    let topic = app.textFields["От 3 до 120 символов"].firstMatch
    enter("Проверка формы", in: topic)
    let message = app.textFields["Опишите вопрос или проблему"].firstMatch
    enter("Локальная проверка для симулятора", in: message)
    if !app.buttons["consent"].isHittable { app.swipeUp() }
    XCTAssertFalse(app.buttons["Отправить"].isEnabled)
    tap("consent")
    XCTAssertTrue(app.buttons["Отправить"].isEnabled)
    tap("Отправить")
    wait("Спасибо за обращение")
    tap("Готово")
    XCTAssertTrue(app.buttons["Обратная связь"].waitForExistence(timeout: 5))
  }
}
#endif
