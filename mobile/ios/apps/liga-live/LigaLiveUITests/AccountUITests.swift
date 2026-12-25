#if DEMO
import XCTest

@MainActor
final class AccountUITests: ViewerTestCase {
  func testGuestCanBrowseAndRegistrationRequiresConsent() {
    openProfile()
    tap("registerMode")
    let name = app.textFields["displayName"].firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    for field in [name, app.textFields["email"].firstMatch, app.secureTextFields["password"].firstMatch] {
      XCTAssertGreaterThanOrEqual(field.frame.height, 44)
      XCTAssertGreaterThanOrEqual(field.frame.width, 44)
    }
    // Касание у верхней границы, за пределами строки текста, тоже должно открывать клавиатуру.
    name.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.1)).tap()
    name.typeText("Зритель")
    XCTAssertEqual(name.value as? String, "Зритель")
    enterCredentials(email: "new@example.org", password: "example-only")
    let submit = app.buttons["submit"]
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
    XCTAssertFalse(submit.isEnabled)
    let consent = app.buttons["consent"]
    if !consent.isHittable { app.swipeUp() }
    consent.tap()
    XCTAssertTrue(submit.isEnabled)
    consent.tap()
    XCTAssertFalse(submit.isEnabled)
  }

  func testWrongPasswordKeepsSignInAvailable() {
    openProfile()
    enterCredentials(email: "viewer@example.org", password: "wrong-password")
    tap("submit")
    wait("Неверная почта или пароль")
    XCTAssertTrue(app.buttons["submit"].isEnabled)
  }

  func testEditNameAndCancelPhotoRemoval() throws {
    let password = ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"] ?? ""
    try XCTSkipIf(password.isEmpty, "Нужен одноразовый пароль зрителя со стенда")
    openProfile()
    if app.buttons["Выйти"].firstMatch.waitForExistence(timeout: 2) { tap("Выйти") }
    enterCredentials(email: "viewer@example.org", password: password)
    tap("submit")
    declinePasswordSaving()
    wait("Зритель")
    let photo = app.descendants(matching: .any)["profilePhoto"].firstMatch
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    wait("Вы пока не подписаны на турниры")
    XCTAssertFalse(app.buttons["Повторить"].firstMatch.exists)
    capture("before-edit")
    tap("Изменить профиль")
    let save = app.buttons["Сохранить"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 5))
    XCTAssertFalse(save.isEnabled)
    tap("Удалить фото")
    XCTAssertTrue(save.isEnabled)
    tap("Отмена")
    tap("Изменить профиль")
    XCTAssertTrue(app.buttons["Удалить фото"].waitForExistence(timeout: 5))
    XCTAssertTrue(photo.waitForExistence(timeout: 5))
    let field = app.textFields["newDisplayName"].firstMatch
    enter(" Лиги\n", in: field)
    XCTAssertTrue(save.isEnabled)
    capture("edit-profile")
    save.tap()
    wait("Зритель Лиги")
    app.terminate()
    openProfile()
    wait("Зритель Лиги")
    XCTAssertTrue(photo.waitForExistence(timeout: 8))
    capture("edited-profile")
    tap("Изменить профиль")
    enter(String(repeating: XCUIKeyboardKey.delete.rawValue, count: " Лиги".count) + "\n", in: field)
    XCTAssertEqual(field.value as? String, "Зритель")
    tap("Сохранить")
    wait("Зритель")
    tap("Выйти")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))
  }

  func testViewerSessionSurvivesRelaunchUntilLogout() throws {
    let password = ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"] ?? ""
    try XCTSkipIf(password.isEmpty, "Нужен одноразовый пароль зрителя со стенда")
    openProfile()
    enterCredentials(email: "viewer@example.org", password: password)
    tap("submit")
    declinePasswordSaving()
    wait("Зритель")
    app.terminate()
    openProfile()
    wait("Зритель")
    tab("Турниры")
    tap("event-siberia-cup")
    tap("Подписаться")
    XCTAssertTrue(app.buttons["Отписаться"].firstMatch.waitForExistence(timeout: 8))
    tap("openTournament")
    tap("Поставить лайк")
    tap("Убрать лайк")
    XCTAssertTrue(app.buttons["Поставить лайк"].firstMatch.waitForExistence(timeout: 8))
    app.terminate()
    openProfile()
    wait("Зритель")
    XCTAssertTrue(app.buttons["Отписаться"].firstMatch.waitForExistence(timeout: 8))
    capture("subscriptions")
    tap("Отписаться")
    wait("Вы пока не подписаны на турниры")
    tap("Выйти")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))
    app.terminate()
    openProfile()
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))
  }

  func testOwnerChoosesOrganizationAndReturnsToPersonalProfile() throws {
    let password = ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"] ?? ""
    try XCTSkipIf(password.isEmpty, "Нужен одноразовый пароль со стенда")
    openProfile()
    if app.buttons["Выйти"].firstMatch.waitForExistence(timeout: 2) { tap("Выйти") }
    enterCredentials(email: "owner@example.org", password: password)
    tap("submit")
    declinePasswordSaving()
    if app.buttons["consent"].waitForExistence(timeout: 4) {
      XCTAssertFalse(app.buttons["Продолжить"].isEnabled)
      capture("new-agreement")
      tap("consent")
      tap("Продолжить")
    }
    if app.buttons["Личный профиль"].waitForExistence(timeout: 4) {
      capture("context")
    } else {
      tap("Сменить профиль")
    }
    tap("Барс")
    wait("Организатор")
    wait("Барс")
    capture("organization-profile")
    app.terminate()
    openProfile()
    wait("Барс")
    tap("Сменить профиль")
    tap("Личный профиль")
    XCTAssertTrue(app.staticTexts["Барс"].firstMatch.waitForNonExistence(timeout: 6))
    wait("Организатор")
    tap("Выйти")
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))
  }

  private func declinePasswordSaving() {
    // Системный диалог Simulator перекрывает экран согласия после входа.
    let later = app.sheets.buttons.matching(NSPredicate(format: "label IN %@", ["Not Now", "Не сейчас"])).firstMatch
    guard later.waitForExistence(timeout: 4) else { return }
    // На SE первый тап может прийтись на анимацию системной панели.
    for _ in 0..<2 {
      if later.isHittable { later.tap() }
      if later.waitForNonExistence(timeout: 2) { return }
    }
    XCTAssertFalse(later.exists)
  }

  private func openProfile() {
    launch()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'channel-bars/'")).firstMatch.waitForExistence(timeout: 12))
    tap("openProfile")
  }

  private func enterCredentials(email: String, password: String) {
    enter(email, in: app.textFields["email"])
    enter(password, in: app.secureTextFields["password"])
  }
}
#endif
