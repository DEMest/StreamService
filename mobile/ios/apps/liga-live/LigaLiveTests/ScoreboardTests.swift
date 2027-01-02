import Foundation
import Testing
@testable import LigaLive

@MainActor
struct ScoreboardTests {
  private func packet(revision: Int, status: String = "live") -> String {
    let name = status == "live" ? "bout_score" : "bout_status"
    return """
    42/scoreboard,["\(name)",{"eventId":"cup","id":"a","venueNumber":1,"revision":\(revision),
      "redScore":\(revision),"blueScore":1,"status":"\(status)",
      "recentActions":[{"kind":"score","redScore":\(revision),"blueScore":1}],
      "hlsUrl":"https://example.org/other.m3u8"}]
    """
  }

  @Test func socketPacketsStayInTournamentAndKeepNewestRevision() throws {
    let board = Scoreboard()
    let message = packet(revision: 3)
    #expect(Scoreboard.message(message, eventID: "other") == nil)
    #expect(Scoreboard.message("42/scoreboard,[", eventID: "cup") == nil)
    let score = try #require(Scoreboard.message(message, eventID: "cup"))
    #expect(score.recentActions?.first?.redScore == 3)
    board.apply(score)
    board.apply(try #require(Scoreboard.message(packet(revision: 2), eventID: "cup")))
    board.apply(try #require(Scoreboard.message(packet(revision: 3, status: "finished"), eventID: "cup")))
    #expect(board.scores["a"]?.redScore == 3)
    #expect(board.scores["a"]?.status == "live")
    #expect(board.statusChanges == 0)
    board.apply(try #require(Scoreboard.message(packet(revision: 4, status: "finished"), eventID: "cup")))
    #expect(board.scores["a"]?.status == "finished")
    #expect(board.statusChanges == 1)
  }

  @Test func scoreCannotReplaceVideoSource() throws {
    let bout = try JSONDecoder().decode(Bout.self, from: Data("""
    {"id":"a","venueNumber":1,"revision":2,"redScore":2,"blueScore":1,"status":"live",
     "hlsUrl":"/api/live/master.m3u8","quad":1,"liked":false,"likeCount":0}
    """.utf8))
    let updated = bout.updating(Scoreboard.message(packet(revision: 3), eventID: "cup"))
    #expect(updated.redScore == 3)
    #expect(updated.video?.url == API.site.appending(path: "api/live/master.m3u8"))
    #expect(updated.video?.quad == 1)
    #expect(Video.media("/api/live/master.m3u8", quad: 5) == nil)
    for path in ["//example.org/file", "file:///tmp/file", "https://user@example.org/file"] {
      #expect(API.media(path) == nil)
    }
  }

  #if DEMO
  @Test(.enabled(if: ProcessInfo.processInfo.environment["LIGA_SCOREBOARD_TEST"] == "1"))
  func joinedDemoReceivesLiveScore() async throws {
    let board = Scoreboard()
    let watch = Task { await board.watch("siberia-cup") }
    defer { watch.cancel() }
    // В HTTP-снимке нет eventId. Это поле доказывает доставку через Socket.IO.
    for _ in 0..<160 {
      if board.connected, board.scores["mat-1-bout-1"]?.eventId != nil { break }
      try await Task.sleep(for: .milliseconds(100))
    }
    #expect(board.connected)
    let row = try #require(board.scores["mat-1-bout-1"])
    #expect(row.eventId == "siberia-cup")
    #expect(row.revision > 0)
    #expect(row.recentActions?.first?.kind == "score")
  }
  #endif
}
