#if DEMO
import XCTest

@MainActor
final class AccountUITests: XCTestCase {
  private let app = XCUIApplication()

  func testGuestCanBrowseAndRegistrationRequiresConsent() {
    openProfile()
    app.buttons["registerMode"].tap()
    enter("Зритель", in: app.textFields["displayName"])
    enterCredentials(email: "new@example.org", password: "example-only")

    let submit = app.buttons["submit"]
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
    app.buttons["submit"].tap()
    XCTAssertTrue(app.staticTexts["Неверная почта или пароль"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["submit"].isEnabled)
  }

  func testViewerSessionSurvivesRelaunchUntilLogout() throws {
    let password = ProcessInfo.processInfo.environment["LIGA_VIEWER_PASSWORD"] ?? ""
    try XCTSkipIf(password.isEmpty, "Нужен одноразовый пароль зрителя со стенда")
    openProfile()
    enterCredentials(email: "viewer@example.org", password: password)
    app.buttons["submit"].tap()
    XCTAssertTrue(app.staticTexts["Зритель"].waitForExistence(timeout: 10))

    app.terminate()
    openProfile()
    XCTAssertTrue(app.staticTexts["Зритель"].waitForExistence(timeout: 10))
    app.buttons["Выйти"].tap()
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))

    app.terminate()
    openProfile()
    XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: 10))
  }

  private func openProfile() {
    continueAfterFailure = false
    app.launch()
    XCTAssertTrue(app.staticTexts["Кубок Сибири"].waitForExistence(timeout: 10))
    app.tabBars.buttons["Профиль"].tap()
  }

  private func enterCredentials(email: String, password: String) {
    enter(email, in: app.textFields["email"])
    enter(password, in: app.secureTextFields["password"])
  }

  private func enter(_ text: String, in field: XCUIElement) {
    field.tap()
    field.typeText(text)
  }
}
#endif
