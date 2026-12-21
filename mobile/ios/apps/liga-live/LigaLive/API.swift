import Foundation

struct API {
  #if DEMO
  static let base = URL(string: "http://127.0.0.1:3102")!
  static let site = base
  #else
  static let base = URL(string: "https://api.liga-live.ru")!
  static let site = URL(string: "https://liga-live.ru")!
  #endif

  // Пароль и JWT нельзя пересылать при редиректе на другой адрес.
  private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
      completionHandler(nil)
    }
  }

  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = 10
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
  }()

  static func viewerSocket() -> URLSessionWebSocketTask {
    var url = URLComponents(url: base, resolvingAgainstBaseURL: false)!
    url.scheme = url.scheme == "https" ? "wss" : "ws"
    url.path = "/socket.io/"
    url.query = "EIO=4&transport=websocket"
    var request = URLRequest(url: url.url!)
    request.setValue("app", forHTTPHeaderField: "X-Client")
    request.timeoutInterval = 60
    return session.webSocketTask(with: request)
  }

  var send: (URLRequest) async throws -> (Data, URLResponse) = { try await session.data(for: $0) }

  func request<T: Decodable>(_ path: String, body: (any Encodable)? = nil, access: String? = nil,
                             query: [URLQueryItem] = [], method: String = "GET") async throws -> T {
    var url = Self.base.appending(path: "v1/\(path)")
    if !query.isEmpty { url.append(queryItems: query) }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("app", forHTTPHeaderField: "X-Client")
    if let access { request.setValue("Bearer \(access)", forHTTPHeaderField: "Authorization") }
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    let (data, response) = try await send(request)
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    let decoder = JSONDecoder()
    guard (200..<300).contains(response.statusCode) else {
      let code = try? decoder.decode(ErrorBody.self, from: data).code
      throw APIError(status: response.statusCode, code: code)
    }
    if T.self == Data.self, let bytes = data as? T { return bytes }
    return try decoder.decode(T.self, from: data)
  }

  private struct ErrorBody: Decodable { let code: String }
}

struct APIError: Error {
  let status: Int
  let code: String?

  var accessRevoked: Bool { [401, 403, 404, 410].contains(status) }
}

struct Registration: Encodable {
  let email: String
  let password: String
  let displayName: String
  let consent: Bool
  let consentVersion: String

  static let version: String? = {
    struct Legal: Decodable { let version: String }
    guard let url = Bundle.main.url(forResource: "legal-version", withExtension: "json"),
          let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(Legal.self, from: data).version
  }()

  static func validPassword(_ value: String) -> Bool {
    value.unicodeScalars.count >= 8 && value.utf8.count <= 72
  }

  var valid: Bool {
    consent && !consentVersion.isEmpty && Self.validPassword(password)
      && (1...80).contains(displayName.unicodeScalars.count)
  }
}

struct Account: Decodable {
  struct Organization: Decodable, Identifiable {
    let id: String
    let name: String
  }

  let id: String
  let needsConsent: Bool
  let consentVersion: String
  let needsContextSelection: Bool
  let organizations: [Organization]
}

struct Session: Decodable {
  let accessToken: String
  let refreshToken: String?
  let account: Account
  let orgId: String?
}

struct Profile: Decodable {
  let id: String
  let displayName: String
  let email: String
  let avatarUrl: String?
}

enum MailLink: String {
  case verifyEmail, resetPassword

  func token(in input: String) -> String? {
    let link = input.trimmingCharacters(in: .whitespacesAndNewlines)
    let prefix = API.site.appending(path: "profile").absoluteString + "#" + rawValue + "="
    guard link.hasPrefix(prefix) else { return nil }
    let token = String(link.dropFirst(prefix.count))
    guard token.count == 43, token.allSatisfy({
      $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_")
    }) else { return nil }
    return token
  }
}
