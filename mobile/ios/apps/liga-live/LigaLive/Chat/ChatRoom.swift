import Foundation
import Observation

struct ChatMessage: Decodable, Identifiable {
  let id: String
  let nickname: String
  let content: String
  let createdAt: String
}

enum ChatEvent: Decodable {
  case history([ChatMessage]), message(ChatMessage), enabled(Bool), ttl(Int), viewers(Int)
  case cleared, denied, changed, ignored

  init(from decoder: Decoder) throws {
    var values = try decoder.unkeyedContainer()
    switch try values.decode(String.self) {
    case "history": self = .history(try values.decode([ChatMessage].self))
    case "message": self = .message(try values.decode(ChatMessage.self))
    case "chat_enabled": self = .enabled(try values.decode(Bool.self))
    case "chat_ttl": self = .ttl(try values.decode(Int.self))
    case "viewers": self = .viewers(try values.decode(Int.self))
    case "chat_cleared": self = .cleared
    case "access_changed": self = .changed
    case "error": self = .denied
    case "auth":
      struct Auth: Decodable { let authenticated: Bool }
      self = try values.decode(Auth.self).authenticated ? .ignored : .denied
    default: self = .ignored
    }
  }

  static func parse(_ packet: String) -> Self? {
    let prefix = "42/chat,"
    guard packet.hasPrefix(prefix) else { return nil }
    return try? JSONDecoder().decode(Self.self, from: Data(packet.dropFirst(prefix.count).utf8))
  }
}

@MainActor @Observable
final class ChatRoom {
  enum State { case joining, joined, disconnected, denied }

  private(set) var messages: [ChatMessage] = []
  private(set) var viewers: Int?
  private(set) var enabled = false
  private(set) var state = State.joining
  private(set) var ttl: Int?
  private var socket: URLSessionWebSocketTask?
  private var generation = UUID()

  var canSend: Bool { state == .joined && enabled }

  func watch(channel: Channel, account: AccountSession, onRevoke: () -> Void) async {
    let run = UUID()
    generation = run
    beginJoin()
    defer {
      if generation == run {
        socket = nil
        enabled = false
        viewers = nil
      }
    }
    while !Task.isCancelled, generation == run {
      do {
        let access = try await account.personalizedAccess()
        guard !Task.isCancelled, run == generation else { return }
        let ws = API.viewerSocket()
        socket = ws
        ws.resume()
        defer { ws.cancel(with: .goingAway, reason: nil) }
        try await withTaskCancellationHandler {
          while !Task.isCancelled, generation == run {
            let frame = try await ws.receive()
            guard case .string(let value) = frame, generation == run, !Task.isCancelled else { return }
            if value == "2" {
              try await ws.send(.string("3"))
              prune()
            } else if value.hasPrefix("0{") {
              var auth = ""
              if let access { auth = try Self.json(["token": access]) }
              try await ws.send(.string("40/chat,\(auth)"))
            } else if value.hasPrefix("40/chat,") {
              beginJoin()
              try await ws.send(.string("42/chat,[\"join\",\(try Self.json(channel))]"))
            } else if let event = ChatEvent.parse(value) {
              apply(event)
              if case .changed = event { onRevoke() }
              if state == .denied { return }
            } else if value == "1" || value.hasPrefix("41/") || value.hasPrefix("44/") {
              throw URLError(.networkConnectionLost)
            }
          }
        } onCancel: { ws.cancel(with: .goingAway, reason: nil) }
        return
      } catch {
        guard run == generation, !Task.isCancelled else { return }
        socket = nil
        enabled = false
        viewers = nil
        state = .disconnected
        try? await Task.sleep(for: .seconds(4))
      }
    }
  }

  // После переподключения список заново определяет сервер. За время разрыва
  // модератор мог очистить историю, а срок жизни сообщений мог измениться.
  func beginJoin() {
    messages = []
    enabled = false
    viewers = nil
    ttl = nil
    state = .joining
  }

  func send(name: String, text: String) async throws {
    guard canSend, let ws = socket, let nickname = name.nonEmpty, nickname.utf16.count <= 32,
          let content = text.nonEmpty, content.utf16.count <= 500 else { throw URLError(.cannotWriteToFile) }
    let body = try Self.json(["nickname": nickname, "content": content])
    // У сообщения нет idempotency key. После обрыва не посылаем его повторно.
    try await ws.send(.string("42/chat,[\"message\",\(body)]"))
    guard socket === ws && canSend else { throw URLError(.networkConnectionLost) }
  }

  func apply(_ event: ChatEvent) {
    switch event {
    case .history(let items):
      var ids = Set<String>()
      messages = Array((items + messages).filter { ids.insert($0.id).inserted }.suffix(200))
      state = .joined
      prune()
    case .message(let item):
      if !messages.contains(where: { $0.id == item.id }) {
        messages.append(item)
        if messages.count > 200 { messages.removeFirst(messages.count - 200) }
      }
      prune()
    case .ttl(let minutes): ttl = minutes; prune()
    case .viewers(let count): viewers = count
    case .enabled(let value): enabled = value
    case .cleared: messages = []
    case .changed, .denied:
      state = .denied
      enabled = false
      viewers = nil
      messages = []
    case .ignored: break
    }
  }

  func prune(now: Date = .now) {
    guard let ttl else { return }
    let cutoff = now.addingTimeInterval(-Double(ttl) * 60)
    messages.removeAll { (Date.server($0.createdAt) ?? .distantPast) < cutoff }
  }

  private static func json<T: Encodable>(_ value: T) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }
}
