import Foundation
import Testing
@testable import LigaLive

@MainActor
struct AccountTests {
  private let token = RefreshToken(service: "LigaLiveTests.\(UUID())")
  private let password = "test-password"
  private let email = "test@example.org"
  private let code = String(repeating: "a", count: 43)

  @Test func registrationAndConfirmation() async throws {
    defer { try? token.clear() }
    let version = try #require(Registration.version)
    let server = Server([("auth/register", 202, Server.ok), ("auth/verify-email", 200, Server.session()),
                         ("me", 200, Server.profile)])
    let client = AccountSession(api: server.api, token: token)
    func form(_ accepted: Bool) -> Registration {
      Registration(email: email, password: password, displayName: "Тест", consent: accepted, consentVersion: version)
    }

    await client.perform { try await client.register(form(false)) }
    #expect(server.calls.isEmpty)
    #expect(!Registration.validPassword("1234567"))
    #expect(!Registration.validPassword(String(repeating: "я", count: 37)))
    try await client.register(form(true))
    #expect(server.calls[0]["consent"] as? Bool == true)
    #expect(server.calls[0]["consentVersion"] as? String == version)
    #expect(try token.read() == nil)
    let link = "\(API.site)/profile#verifyEmail=\(code)"
    #expect(MailLink.resetPassword.token(in: link) == nil)
    #expect(MailLink.verifyEmail.token(in: "https://example.org/profile#verifyEmail=\(code)") == nil)
    try await client.finish(.verifyEmail, link: link, password: password)
    #expect(server.calls[1]["token"] as? String == code)
    #expect(server.calls[1]["password"] as? String == password)
    #expect(client.feedAccess == "access")
    #expect(try token.read() == "refresh")
  }

  @Test func resetDoesNotOpenSession() async throws {
    let server = Server([("auth/forgot-password", 202, Server.ok), ("auth/reset-password", 200, Server.ok)])
    let client = AccountSession(api: server.api, token: token)
    try await client.forgotPassword(email: email)
    try await client.finish(.resetPassword, link: "\(API.site)/profile#resetPassword=\(code)", password: password)
    #expect(server.calls[0]["email"] as? String == email)
    #expect(server.calls[1]["token"] as? String == code)
    #expect(try token.read() == nil)
  }

  @Test(arguments: [nil, "club"] as [String?])
  func consentBeforeContextAndLogout(orgId: String?) async throws {
    defer { try? token.clear() }
    let server = Server([
      ("auth/login", 200, Server.session(consent: true, context: true)),
      ("auth/consent", 200, Server.account(context: true)),
      ("auth/context", 200, Server.session(access: "selected", refresh: nil)),
      ("me", 200, Server.profile),
      ("auth/logout", 200, Server.ok)
    ])
    let client = AccountSession(api: server.api, token: token)
    try await client.login(email: email, password: password)
    #expect(server.calls[0]["login"] as? String == email)
    guard case .consent(let user) = client.screen else { Issue.record("Нет запроса согласия"); return }
    try await client.accept(user)
    #expect(server.calls[1]["consentVersion"] as? String == "current")
    guard case .context = client.screen else { Issue.record("Нет выбора организации"); return }
    try await client.select(orgId: orgId)
    if let orgId {
      #expect(server.calls[2]["orgId"] as? String == orgId)
    } else {
      #expect(server.calls[2]["orgId"] is NSNull)
    }
    #expect(server.bearers[3] == "Bearer selected")
    await client.logout()
    #expect(server.calls[4]["refreshToken"] as? String == "refresh")
    #expect(try token.read() == nil)
    #expect(client.feedAccess == nil)
  }

  @Test func unauthorizedProfileRotatesOnce() async throws {
    defer { try? token.clear() }
    let server = Server([
      ("auth/login", 200, Server.session()), ("me", 401, [:]),
      ("auth/refresh", 200, Server.session(access: "renewed", refresh: "rotated")),
      ("me", 200, Server.profile)
    ])
    let client = AccountSession(api: server.api, token: token)
    try await client.login(email: email, password: password)
    #expect(server.bearers == [nil, "Bearer access", nil, "Bearer renewed"])
    #expect(server.calls[2]["refreshToken"] as? String == "refresh")
    #expect(try token.read() == "rotated")
  }

  @Test func expiredAccessIsRotatedBeforePublicFeed() async throws {
    defer { try? token.clear() }
    let payload = Data(#"{"exp":1}"#.utf8).base64EncodedString()
    let server = Server([("auth/login", 200, Server.session(access: "a.\(payload).b")),
                         ("me", 200, Server.profile), ("auth/refresh", 200, Server.session(access: "renewed"))])
    let client = AccountSession(api: server.api, token: token)
    try await client.login(email: email, password: password)
    async let events = client.personalizedAccess()
    async let bouts = client.personalizedAccess()
    let tokens = try await [events, bouts]
    #expect(tokens == ["renewed", "renewed"])
    #expect(server.calls.count == 3)
  }

  @Test func keepRefreshWhenOfflineAndClearWhenRevoked() async throws {
    defer { try? token.clear() }
    try token.save("saved")
    let offline = API { _ in throw URLError(.notConnectedToInternet) }
    let client = AccountSession(api: offline, token: token)
    await client.restore()
    #expect(try token.read() == "saved")
    let server = Server([("auth/refresh", 401, [:])])
    let next = AccountSession(api: server.api, token: token)
    await next.restore()
    #expect(try token.read() == nil)
    guard case .guest = next.screen else { Issue.record("Сессия отозвана"); return }
  }
}

private final class Server {
  typealias JSON = [String: Any]
  static let ok: JSON = ["ok": true]
  static let profile: JSON = ["id": "1", "email": "test@example.org", "displayName": "Тест"]

  static func account(consent: Bool = false, context: Bool = false) -> JSON {
    ["id": "1", "needsConsent": consent, "consentVersion": "current",
     "needsContextSelection": context, "organizations": [["id": "club", "name": "Клуб"]]]
  }

  static func session(consent: Bool = false, context: Bool = false,
                      access: String = "access", refresh: String? = "refresh") -> JSON {
    var result: JSON = ["account": account(consent: consent, context: context), "accessToken": access]
    result["refreshToken"] = refresh
    return result
  }

  private let responses: [(String, Int, JSON)]
  private(set) var calls: [JSON] = []
  private(set) var bearers: [String?] = []

  init(_ responses: [(String, Int, JSON)]) { self.responses = responses }

  var api: API {
    API { request in
      let url = try #require(request.url)
      let index = self.calls.count
      try #require(index < self.responses.count)
      let (path, status, json) = self.responses[index]
      #expect(url.path == "/v1/" + path)
      #expect(request.httpMethod == (path == "me" ? "GET" : "POST"))
      #expect(request.value(forHTTPHeaderField: "X-Client") == "app")
      self.bearers.append(request.value(forHTTPHeaderField: "Authorization"))
      let body = try request.httpBody.map { try JSONSerialization.jsonObject(with: $0) }
      self.calls.append(body as? JSON ?? [:])
      let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
      return (try JSONSerialization.data(withJSONObject: json), response)
    }
  }
}
