import Foundation
import Observation

struct ScoreAction: Decodable {
  let kind: String
  let redScore: Int
  let blueScore: Int
}

struct BoutClock: Decodable {
  let period: Int
  let remainingMs: Int
  let running: Bool
}

struct Score: Decodable {
  let eventId: String?
  let id: String
  let revision: Int
  let venueNumber: Int
  let redScore: Int
  let blueScore: Int
  let startedAt: String?
  let endedAt: String?
  let status: String
  let recentActions: [ScoreAction]?
  let clock: BoutClock?
  var receivedAt = Date()

  enum CodingKeys: CodingKey {
    case eventId, id, revision, venueNumber, redScore, blueScore, startedAt, endedAt, status, recentActions, clock
  }
}

// Один экземпляр на видимый турнир. Снимок и сообщения сокета могут прийти в любом порядке.
@MainActor @Observable
final class Scoreboard {
  private(set) var scores: [String: Score] = [:]
  private(set) var statusChanges = 0
  private(set) var connected = false
  private var generation = UUID()

  func apply(_ score: Score) {
    if let current = scores[score.id] {
      guard score.revision > current.revision else { return }
      if score.status != current.status { statusChanges += 1 }
    }
    scores[score.id] = score
  }

  func watch(_ eventID: String) async {
    let run = UUID()
    generation = run
    scores.removeAll()
    connected = false
    async let fallback: Void = poll(eventID, run: run)
    while !Task.isCancelled, generation == run {
      do {
        try await subscribe(eventID, run: run)
      } catch {
        guard generation == run else { break }
        connected = false
        try? await Task.sleep(for: .seconds(5))
      }
    }
    _ = await fallback
  }

  private func poll(_ id: String, run: UUID) async {
    while !Task.isCancelled, generation == run {
      if !connected { try? await snapshot(id, run: run) }
      try? await Task.sleep(for: .milliseconds(1500))
    }
  }

  private func snapshot(_ id: String, run: UUID) async throws {
    var cursor: String?
    repeat {
      var query = [URLQueryItem(name: "limit", value: "100")]
      if let cursor { query.append(.init(name: "cursor", value: cursor)) }
      let page: PageResult<Score> = try await API().request("public/events/\(id)/scoreboard", query: query)
      guard !Task.isCancelled, run == generation else { return }
      page.items.forEach(apply)
      cursor = page.nextCursor
    } while cursor != nil
  }

  private func subscribe(_ id: String, run: UUID) async throws {
    var url = URLComponents(url: API.base, resolvingAgainstBaseURL: false)!
    url.scheme = url.scheme == "https" ? "wss" : "ws"
    url.path = "/socket.io/"
    url.query = "EIO=4&transport=websocket"
    let ws = URLSession.shared.webSocketTask(with: url.url!)
    ws.resume()
    defer { ws.cancel(with: .goingAway, reason: nil) }
    try await withTaskCancellationHandler {
      while !Task.isCancelled, generation == run {
        let packet = try await ws.receive()
        guard case .string(let value) = packet, run == generation else { return }
        // Engine.IO 4: open, heartbeat, затем подключение к пространству имён Socket.IO.
        if value == "2" {
          try await ws.send(.string("3"))
        } else if value.hasPrefix("0{") {
          try await ws.send(.string("40/scoreboard,"))
        } else if value.hasPrefix("40/scoreboard,") {
          let body = try JSONEncoder().encode(["eventId": id])
          try await ws.send(.string("42/scoreboard,1[\"join\",\(String(decoding: body, as: UTF8.self))]"))
        } else if value.hasPrefix("43/scoreboard,1") {
          struct Ack: Decodable { let ok: Bool }
          let ack = Data(value.dropFirst("43/scoreboard,1".count).utf8)
          guard try JSONDecoder().decode([Ack].self, from: ack).first?.ok == true else {
            throw URLError(.badServerResponse)
          }
          try await snapshot(id, run: run)
          if run == generation { connected = true }
        } else if let score = Self.message(value, eventID: id) {
          apply(score)
        } else if value == "1" || value.hasPrefix("41/") || value.hasPrefix("44/") {
          throw URLError(.networkConnectionLost)
        }
      }
    } onCancel: { ws.cancel(with: .goingAway, reason: nil) }
  }

  static func message(_ packet: String, eventID: String) -> Score? {
    let header = "42/scoreboard,"
    guard packet.hasPrefix(header),
          let args = try? JSONSerialization.jsonObject(with: Data(packet.dropFirst(header.count).utf8)) as? [Any],
          args.count == 2, let name = args[0] as? String, ["bout_score", "bout_status"].contains(name),
          let object = args[1] as? [String: Any], let data = try? JSONSerialization.data(withJSONObject: object),
          let score = try? JSONDecoder().decode(Score.self, from: data), score.eventId == eventID else { return nil }
    return score
  }
}
