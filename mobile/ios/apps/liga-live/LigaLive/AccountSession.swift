import Foundation
import Observation

@MainActor @Observable
final class AccountSession {
  enum Screen {
    case restoring, guest, unavailable
    case consent(Account), context(Account), profile(Profile, organization: String?)
  }

  private(set) var screen: Screen = .restoring
  private(set) var busy = false
  var message: String?
  private var session: Session?
  private var feedRefresh: Task<Bool, Error>?
  private let api: API
  private let token: RefreshToken

  init(api: API = API(), token: RefreshToken = RefreshToken(service: Bundle.main.bundleIdentifier!)) {
    self.api = api
    self.token = token
  }

  var isGuest: Bool {
    if case .guest = screen { return true }
    return false
  }

  var feedAccess: String? {
    if case .profile = screen { return session?.accessToken }
    return nil
  }

  // Публичный API при истечении JWT молча возвращает гостевые данные и другой порядок ленты.
  func personalizedAccess() async throws -> String? {
    guard let access = feedAccess else { return nil }
    let parts = access.split(separator: ".")
    guard parts.count == 3 else { return access }
    var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while !payload.count.isMultiple(of: 4) { payload += "=" }
    struct Expiry: Decodable { let exp: TimeInterval }
    guard let data = Data(base64Encoded: payload),
          let expiry = try? JSONDecoder().decode(Expiry.self, from: data),
          expiry.exp < Date.now.timeIntervalSince1970 + 30 else { return access }

    if let feedRefresh { return try await feedRefresh.value ? feedAccess : nil }
    guard !busy, let saved = try token.read() else { return access }
    busy = true
    defer { busy = false; feedRefresh = nil }
    let task = Task {
      guard try await rotate(saved), let current = session else { return false }
      if current.account.needsConsent {
        screen = .consent(current.account)
        return false
      }
      return true
    }
    feedRefresh = task
    return try await task.value ? feedAccess : nil
  }

  var organizations: [Account.Organization] { session?.account.organizations ?? [] }
  var organizationID: String? { session?.orgId }
  var displayName: String? {
    if case .profile(let user, _) = screen { return user.displayName }
    return nil
  }

  var profileID: String? {
    if case .profile(let user, _) = screen { return user.id }
    return nil
  }

  // У профиля один активный запрос, включая ротацию и выход.
  func perform(_ action: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    message = nil
    defer {
      busy = false
      if case .restoring = screen { screen = .unavailable }
    }
    do {
      try await action()
    } catch let error as APIError {
      switch error.code {
      case "EMAIL_VERIFICATION_REQUIRED": message = "Подтвердите почту по ссылке из письма"
      case "INVALID_ACCOUNT_LINK": message = "Проверьте пароль и срок действия ссылки"
      case "CONSENT_VERSION_CHANGED": message = "Редакция документов изменилась. Обновите приложение."
      default:
        switch error.status {
        case 401: message = "Неверная почта или пароль"
        case 400: message = "Проверьте введённые данные"
        case 409: message = "Данные уже изменились. Обновите профиль и повторите."
        case 429: message = "Слишком много попыток. Попробуйте позже."
        default: message = "Не удалось выполнить запрос. Попробуйте позже."
        }
      }
    } catch is RefreshToken.StorageError {
      message = "Нет доступа к связке ключей. Разблокируйте устройство и повторите."
    } catch is URLError {
      message = "Нет соединения с сервером"
    } catch {
      message = "Не удалось прочитать ответ сервера"
    }
  }

  func restore() async {
    await perform {
      screen = .restoring
      guard let saved = try token.read() else {
        screen = .guest
        return
      }
      if try await rotate(saved) { try await loadProfile() }
    }
  }

  func login(email: String, password: String) async throws {
    let result: Session = try await api.request("auth/login", body: .json(["login": email, "password": password]))
    try install(result)
    try await loadProfile()
  }

  func register(_ form: Registration) async throws {
    guard form.valid else { throw APIError(status: 400, code: nil) }
    let _: Receipt = try await api.request("auth/register", body: .json(form))
  }

  func forgotPassword(email: String) async throws {
    let _: Receipt = try await api.request("auth/forgot-password", body: .json(["email": email]))
  }

  func finish(_ kind: MailLink, link: String, password: String) async throws {
    guard let code = kind.token(in: link), Registration.validPassword(password) else {
      throw APIError(status: 400, code: "INVALID_ACCOUNT_LINK")
    }
    let body = ["token": code, "password": password]
    switch kind {
    case .verifyEmail:
      let result: Session = try await api.request("auth/verify-email", body: .json(body))
      try install(result)
      try await loadProfile()
    case .resetPassword:
      let _: Receipt = try await api.request("auth/reset-password", body: .json(body))
    }
  }

  func accept(_ account: Account) async throws {
    struct Consent: Encodable {
      let consent = true
      let consentVersion: String
    }
    let body = Consent(consentVersion: account.consentVersion)
    guard let updated: Account = try await authorized("auth/consent", body: .json(body)) else { return }
    try await loadProfile(account: updated)
  }

  func select(orgId: String?) async throws {
    let body: [String: String?] = ["orgId": orgId]
    guard let result: Session = try await authorized("auth/context", body: .json(body)) else { return }
    // Смена контекста выдаёт только access. В Keychain остаётся текущий refresh.
    session = result
    try await loadProfile()
  }

  func avatar() async throws -> Data {
    try await viewerRequest("me/avatar")
  }

  enum AvatarChange {
    case keep, replace(Data), remove
  }

  func editProfile(name: String, avatar: AvatarChange) async throws {
    guard case .profile(let current, let organization) = screen else { throw URLError(.userAuthenticationRequired) }
    guard let name = name.nonEmpty, name.unicodeScalars.count <= 80 else { throw APIError(status: 400, code: nil) }
    if case .replace(let bytes) = avatar, bytes.isEmpty || bytes.count > 2 * 1024 * 1024 {
      throw APIError(status: 400, code: nil)
    }

    if name != current.displayName {
      let body = API.Body.json(["displayName": name])
      guard let updated: Profile = try await authorized("me", body: body, method: "PATCH") else { return }
      guard updated.id == current.id else { throw URLError(.badServerResponse) }
      // Имя и фото сохраняются разными запросами. При сбое второго имя уже изменено.
      screen = .profile(updated, organization: organization)
    }

    let receipt: Receipt?
    switch avatar {
    case .keep: return
    case .replace(let bytes):
      receipt = try await authorized("me/avatar", body: .avatar(bytes), method: "PUT")
    case .remove:
      receipt = try await authorized("me/avatar", method: "DELETE")
    }
    guard let receipt else { return }
    guard receipt.ok else { throw URLError(.badServerResponse) }
    guard let updated: Profile = try await authorized("me") else { return }
    guard updated.id == current.id else { throw URLError(.badServerResponse) }
    screen = .profile(updated, organization: organization)
  }

  func logout() async {
    await perform {
      let saved = try token.read()
      try clear()
      if let saved {
        let _: Receipt? = try? await api.request("auth/logout", body: .json(["refreshToken": saved]))
      }
    }
  }

  private func clear() throws {
    try token.clear()
    session = nil
    screen = .guest
  }

  private func install(_ result: Session) throws {
    guard let refresh = result.refreshToken, !refresh.isEmpty, !result.accessToken.isEmpty else {
      throw URLError(.badServerResponse)
    }
    try token.save(refresh)
    session = result
  }

  private func rotate(_ saved: String) async throws -> Bool {
    do {
      let result: Session = try await api.request("auth/refresh", body: .json(["refreshToken": saved]))
      try install(result)
      return true
    } catch let error as APIError where error.status == 401 {
      try clear()
      return false
    }
  }

  private func authorized<T: Decodable>(_ path: String, body: API.Body? = nil,
                                        method: String? = nil, query: [URLQueryItem] = []) async throws -> T? {
    guard let access = session?.accessToken else { return nil }
    // Явный T не даёт Swift вывести Optional<Data> из результата authorized
    // и передать байты закрытого аватара в декодер JSON.
    func send(_ bearer: String) async throws -> T {
      try await api.request(path, body: body, access: bearer, query: query, method: method)
    }
    do {
      return try await send(access)
    } catch let error as APIError where error.status == 401 || error.code == "CONSENT_REQUIRED" {
      guard let saved = try token.read(), try await rotate(saved), let current = session else { return nil }
      if current.account.needsConsent && path != "auth/consent" {
        screen = .consent(current.account)
        return nil
      }
      do {
        return try await send(current.accessToken)
      } catch let retry as APIError where retry.status == 401 {
        try clear()
        return nil
      }
    }
  }

  func viewerRequest<T: Decodable>(_ path: String, method: String = "GET",
                                    query: [URLQueryItem] = []) async throws -> T {
    guard !busy, profileID != nil else { throw URLError(.userAuthenticationRequired) }
    busy = true
    defer { busy = false }
    guard let result: T = try await authorized(path, method: method, query: query) else {
      throw URLError(.userAuthenticationRequired)
    }
    return result
  }

  private func loadProfile(account: Account? = nil) async throws {
    guard let account = account ?? session?.account else { return }
    if account.needsConsent {
      screen = .consent(account)
    } else if account.needsContextSelection {
      screen = .context(account)
    } else {
      screen = .restoring
      guard let profile: Profile = try await authorized("me"), profile.id == account.id else { return }
      let organization = account.organizations.first { $0.id == session?.orgId }
      screen = .profile(profile, organization: organization?.name)
    }
  }

  private struct Receipt: Decodable { let ok: Bool }
}
