#if DEMO
import XCTest

@MainActor
final class AccountUITests: ViewerTestCase {
  func testGuestCanBrowseAndRegistrationRequiresConsent() {
    openProfile()
    tap("registerMode")
    enter("Зритель", in: app.textFields["displayName"])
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
    if later.waitForExistence(timeout: 3) { later.tap() }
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
