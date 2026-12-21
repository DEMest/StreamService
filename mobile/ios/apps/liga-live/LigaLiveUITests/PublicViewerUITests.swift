#if !DEMO
import XCTest

// Только чтение. Никаких учётных данных, отправок форм, лайков и подписок.
@MainActor
final class PublicViewerUITests: ViewerTestCase {
  private func openApp() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["LIGA_SCREENSHOTS"] == "1",
                      "Для проверки публичных экранов нужен доступ к рабочему сайту")
    launch()
    let content = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'recording-' OR identifier BEGINSWITH 'channel-' OR identifier BEGINSWITH 'event-'"))
    XCTAssertTrue(content.firstMatch.waitForExistence(timeout: 20))
  }

  func testMainSections() throws {
    try openApp()
    capture("home", delay: 1.5)
    tab("Турниры")
    XCTAssertTrue(app.textFields["Турнир или город"].waitForExistence(timeout: 8))
    capture("events", delay: 1.2)
    tap("catalogFilters")
    capture("filters")
    tap("Отмена")
    tap("Прошедшие")
    capture("past", delay: 1)
    enter("Несуществующий турнир\n", in: app.textFields["Турнир или город"])
    wait("Турниров не найдено")
    capture("no-events")
    tap("Сбросить фильтры")
    tab("Эфир")
    capture("live", delay: 1.5)
    tab("Архив")
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'recording-'")).firstMatch.waitForExistence(timeout: 12))
    capture("archive", delay: 1.2)
    tab("Ещё")
    capture("more")
    tap("Карта турниров")
    capture("map", delay: 3)
    back()
    tap("Спортсмены")
    capture("athletes", delay: 1.2)
    tap("catalogFilters")
    capture("athletes-filters")
    tap("Отмена")
    back()
    tap("Организации")
    let orgs = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'organization-'"))
    XCTAssertTrue(orgs.firstMatch.waitForExistence(timeout: 10))
    capture("organizations")
    let org = orgs.matching(NSPredicate(format: "label CONTAINS[c] 'Лига'")).firstMatch
    (org.exists ? org : orgs.firstMatch).tap()
    let archive = app.scrollViews.buttons["Архив"].firstMatch
    XCTAssertTrue(archive.waitForExistence(timeout: 12))
    capture("organization", delay: 1.5)
    archive.tap()
    XCTAssertTrue(archive.isSelected)
    capture("organization-archive", delay: 1.5)
    back()
    back()
    tap("Вопросы и ответы")
    capture("faq")
    back()
    tap("Документы сервиса")
    capture("documents")
    back()
    tap("Обратная связь")
    capture("feedback")
    back()
    tap("openProfile")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 8))
    capture("profile")
    tap("registerMode")
    capture("register")
    back()
    tap("openProfile")
    tap("Забыли пароль?")
    capture("forgot")
  }

  func testSearchAndPlayback() throws {
    try openApp()
    tap("openSearch")
    let query = app.textFields.firstMatch
    XCTAssertTrue(query.waitForExistence(timeout: 6))
    capture("search")
    enter("нетсовпадений98317\n", in: query)
    wait("Ничего не найдено")
    XCTAssertTrue(app.buttons["Посмотреть весь архив"].firstMatch.waitForExistence(timeout: 5))
    capture("no-results")
    tap("Очистить")
    enter("mir\n", in: query)
    let item = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'recording-'")).firstMatch
    XCTAssertTrue(item.waitForExistence(timeout: 12))
    capture("results", delay: 1)
    item.tap()
    let slider = app.sliders["Позиция в записи"].firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 28))
    // Предыдущий просмотр мог сохранить вторую камеру. Каждый раз
    // проверяем переход между двумя разными участками одной записи.
    tap("Камера 1")
    XCTAssertTrue(app.buttons["Камера 1"].isSelected)
    if !slider.isHittable { frame.tap() }
    slider.adjust(toNormalizedSliderPosition: 0.28)
    XCTAssertTrue(frame.waitForExistence(timeout: 30))
    if !slider.isHittable { frame.tap() }
    let position = elapsedSeconds()
    XCTAssertGreaterThan(position, 0)
    capture("video-seek", delay: 0.6)
    XCTAssertTrue(slider.waitForNonExistence(timeout: 18))
    frame.tap()
    XCTAssertGreaterThan(elapsedSeconds(), position)
    tap("Камера 2")
    XCTAssertTrue(app.buttons["Камера 2"].isSelected)
    capture("camera-two", delay: 1)
    XCTAssertTrue(slider.waitForNonExistence(timeout: 10))
    frame.tap()
    tap("На весь экран")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(frame.waitForExistence(timeout: 12))
    capture("fullscreen", delay: 1.5)
    XCUIDevice.shared.orientation = .portrait
    // На iPad обе ориентации имеют обычную высоту. Полноэкранный
    // плеер остаётся открытым, а его панель могла скрыться за время поворота.
    let camera = app.buttons["Камера 2"].firstMatch
    if !camera.isHittable {
      if !app.buttons["Свернуть"].firstMatch.exists { frame.tap() }
      tap("Свернуть")
    }
    XCTAssertTrue(camera.isHittable)
    XCTAssertTrue(camera.isSelected)
    back()
    XCTAssertTrue(item.waitForExistence(timeout: 6))
    XCTAssertEqual(query.value as? String, "mir")
    capture("back")
  }
}
#endif
