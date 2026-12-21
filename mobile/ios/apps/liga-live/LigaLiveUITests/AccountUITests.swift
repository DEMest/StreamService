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
