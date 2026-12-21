import Foundation
import Testing
@testable import LigaLive

@MainActor
struct ChatTests {
  @Test func ordersHistoryPrunesAndDropsRevokedRoom() throws {
    let room = ChatRoom()
    let item = ChatMessage(id: "m", nickname: "Гость", content: "Текст", createdAt: Date.now.addingTimeInterval(-3600).ISO8601Format())
    #expect(!room.canSend)
    #expect(ChatEvent.parse("42/scoreboard,[\"history\",[]]") == nil)
    #expect(ChatEvent.parse("42/chat,[\"message\",{}]") == nil)
    room.apply(.message(item))
    room.apply(.history([item]))
    #expect(room.messages.count == 1)
    room.apply(try #require(ChatEvent.parse("42/chat,[\"chat_enabled\",true]")))
    #expect(room.canSend)
    room.apply(.enabled(false))
    #expect(!room.canSend)
    room.apply(.cleared)
    #expect(room.messages.isEmpty)
    let fresh = ChatMessage(id: "f", nickname: "Имя", content: "Сейчас",
                            createdAt: Date.now.ISO8601Format())
    room.apply(.history([item, fresh]))
    room.apply(.ttl(3))
    #expect(room.messages.map(\.id) == ["f"])
    room.prune(now: Date.now.addingTimeInterval(181))
    #expect(room.messages.isEmpty)
    room.apply(.history([fresh]))
    room.apply(.enabled(true))
    room.apply(.viewers(3))
    room.beginJoin()
    #expect(room.ttl == nil && !room.canSend && room.viewers == nil)
    room.apply(.history([]))
    #expect(room.messages.isEmpty)
    room.apply(.message(fresh))
    room.apply(.enabled(true))
    room.apply(.viewers(3))
    room.apply(try #require(ChatEvent.parse("42/chat,[\"access_changed\"]")))
    #expect(room.messages.isEmpty)
    #expect(room.viewers == nil)
    #expect(room.state == .denied)
    #expect(!room.canSend)
  }

  #if DEMO
  @Test(.enabled(if: ProcessInfo.processInfo.environment["LIGA_SCOREBOARD_TEST"] == "1"))
  func demoJoinsAndDisplaysServerEcho() async throws {
    let url = API.base
    try #require(url.host == "127.0.0.1" && url.port == 3102)
    let room = ChatRoom()
    let slug = ProcessInfo.processInfo.environment["LIGA_MODE"] == "composite" ? "composite" : "mat-1"
    let task = Task {
      await room.watch(channel: .init(orgSlug: "bars", streamSlug: slug), account: AccountSession()) {}
    }
    defer { task.cancel() }
    for _ in 0..<90 where !room.canSend { try await Task.sleep(for: .milliseconds(100)) }
    try #require(room.canSend)
    #expect((room.viewers ?? 0) > 0)
    #expect(room.ttl != nil)
    let content = "Проверка локального чата \(UUID().uuidString.prefix(5))"
    try await room.send(name: "Зритель", text: content)
    for _ in 0..<60 where room.messages.last?.content != content { try await Task.sleep(for: .milliseconds(100)) }
    #expect(room.messages.filter { $0.content == content }.count == 1)
    #expect(room.messages.last?.nickname == "Зритель")
  }
  #endif
}
