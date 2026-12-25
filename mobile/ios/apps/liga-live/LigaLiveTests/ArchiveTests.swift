import Foundation
import Testing
@testable import LigaLive

struct ArchiveTests {
  private let start = "2026-12-01T10:00:00Z"
  private let end = "2026-12-01T10:04:00Z"

  @Test func momentsKeepOrganizerOrderAndSeekRelativeToRecording() throws {
    let response = try JSONDecoder().decode(ArchiveHighlights.self, from: Data("""
    {"recordingAvailable":true,"highlights":[
      {"actionId":"b","points":1,"corner":"blue","startsAt":"2026-12-01T17:03:10.123+07:00","endsAt":"2026-12-01T10:03:25Z"},
      {"actionId":"a","points":3,"corner":"red","startsAt":"\(start)","endsAt":"2026-12-01T10:00:08Z"}
    ]}
    """.utf8))
    let moments = response.moments(startedAt: start, endedAt: end)
    #expect(moments.map(\.id) == ["b", "a"])
    #expect(moments.map(\.offset) == [190.123, 0])
    #expect(moments.map(\.time) == ["03:10", "00:00"])
    #expect(response.moments(startedAt: nil, endedAt: end).isEmpty)
    #expect(response.moments(startedAt: end, endedAt: start).isEmpty)
  }

  @Test func invalidIntervalsAreSkippedBeforeLimitingToSix() {
    func action(_ id: String, _ from: String, _ to: String) -> ArchiveHighlights.Action {
      .init(actionId: id, points: 2, corner: "blue", startsAt: from, endsAt: to)
    }
    let actions = [action("bad", "?", end), action("empty", start, start),
                   action("early", "2026-12-01T09:59:59Z", start), action("late", start, "2026-12-01T10:04:01Z")]
      + (1...7).map { action(String($0), start, "2026-12-01T10:00:15Z") }
    let visible = ArchiveHighlights(recordingAvailable: true, highlights: actions)
    #expect(visible.moments(startedAt: start, endedAt: end).map(\.id) == ["1", "2", "3", "4", "5", "6"])
    let hidden = ArchiveHighlights(recordingAvailable: false, highlights: actions)
    #expect(hidden.moments(startedAt: start, endedAt: end).isEmpty)
  }

  @Test func athleteKeepsOriginEventWhenLoadingOtherTournaments() async throws {
    let api = API { request in
      let url = try #require(request.url)
      #expect(url.path == "/v1/public/events/cup/athletes/ivan")
      #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
      let first = url.query == nil
      if !first { #expect(url.query == "cursor=next") }
      let body = """
      {"athlete":{"id":"ivan","firstName":"Иван","lastName":"Орлов","school":"Барс"},
       "bouts":{"nextCursor":\(first ? "\"next\"" : "null"),"items":[
         {"id":"\(first ? "a" : "b")","eventTitle":"\(first ? "Первенство" : "Кубок")","venueNumber":2,
          "status":"waiting","redAthlete":{"id":"ivan","firstName":"Иван","lastName":"Орлов"},
          "blueAthlete":null,"redScore":0,"blueScore":0}
       ]}}
      """
      let ok = try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
      return (Data(body.utf8), ok)
    }
    let first = try await AthleteHistory.load(eventID: "cup", athleteID: "ivan", cursor: nil, api: api)
    let cursor = try #require(first.bouts.nextCursor)
    let second = try await AthleteHistory.load(eventID: "cup", athleteID: "ivan", cursor: cursor, api: api)
    #expect(first.bouts.items.first?.eventTitle == "Первенство")
    #expect(first.bouts.items.first?.blueAthlete == nil)
    #expect(second.bouts.items.first?.eventTitle == "Кубок")
    #expect(second.bouts.nextCursor == nil)
  }
}
