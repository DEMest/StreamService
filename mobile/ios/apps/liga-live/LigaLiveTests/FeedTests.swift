import Foundation
import Testing
@testable import LigaLive

@MainActor
struct FeedTests {
  @Test func refreshObsoleteCursorAndKeepCurrentItem() async throws {
    struct Row: Identifiable, Decodable { let id: String }
    let pager = CardPager<Row>()
    await pager.load { _ in PageResult(items: [Row(id: "a"), Row(id: "b")], nextCursor: "first") }
    pager.selected = "b"
    await pager.load(more: true) { cursor in
      if cursor == "first" { throw APIError(status: 409, code: "BOUT_FEED_CHANGED") }
      #expect(cursor == nil)
      return PageResult(items: [Row(id: "b"), Row(id: "c")], nextCursor: "next")
    }
    #expect(pager.selected == "b")
    await pager.load(more: true) { cursor in
      #expect(cursor == "next")
      return PageResult(items: [Row(id: "c"), Row(id: "d")], nextCursor: nil)
    }
    #expect(pager.items.map(\.id) == ["b", "c", "d"])
    #expect(!pager.failed)
  }

  @Test func refreshingLiveListPreservesPagingAndIsAtomic() async {
    struct Row: Identifiable, Decodable { let id: String }
    let pager = CardPager<Row>()
    await pager.load { _ in PageResult(items: [Row(id: "a")], nextCursor: "next") }
    await pager.load(more: true) { _ in PageResult(items: [Row(id: "b")], nextCursor: nil) }
    pager.selected = "b"
    await pager.load(keep: true, refreshPages: true) { cursor in
      if cursor != nil { throw URLError(.timedOut) }
      return PageResult(items: [Row(id: "c")], nextCursor: "another")
    }
    #expect(pager.items.map(\.id) == ["a", "b"] && pager.failed)
    await pager.load(keep: true, refreshPages: true) { cursor in
      if cursor == "another" { return PageResult(items: [Row(id: "c"), Row(id: "b")], nextCursor: nil) }
      return PageResult(items: [Row(id: "c")], nextCursor: "another")
    }
    #expect(pager.items.map(\.id) == ["c", "b"])
    #expect(pager.selected == "b" && !pager.failed && pager.pages == 2)
  }

  @Test(arguments: [401, 403, 404, 410])
  func deniedFeedReleasesSelectionAndCursor(status: Int) async {
    struct Row: Identifiable, Decodable { let id: String }
    let pager = CardPager<Row>()
    await pager.load { _ in PageResult(items: [Row(id: "live")], nextCursor: "next") }
    await pager.load(keep: true) { _ in throw APIError(status: 503, code: nil) }
    #expect(pager.current?.id == "live" && pager.cursor == "next")
    await pager.load(keep: true) { _ in throw APIError(status: status, code: nil) }
    #expect(pager.current == nil && pager.selected == nil && pager.cursor == nil)
    #expect(pager.items.isEmpty && pager.failed && !pager.loading && !pager.initial)
    await pager.load { _ in PageResult(items: [Row(id: "new")], nextCursor: nil) }
    #expect(pager.current?.id == "new" && !pager.failed)
  }

  @Test func fallbackCombinesNameAndYearOnOneAthlete() async throws {
    let events = """
      {"items":[{"id":"cup","title":"Кубок","sport":"Борьба","regionCode":"RU-NVS","startsOn":"2026-10-10",
      "endsOn":"2026-10-10","level":"local","isLive":true,"status":"live","venues":[],"subscribed":false}]}
      """
    let bouts = """
      {"items":[{"id":"match","venueNumber":1,"revision":0,"redScore":0,"blueScore":0,"status":"waiting",
      "redAthlete":{"id":"a","firstName":"Иван","lastName":"Иванов","birthYear":2011},
      "blueAthlete":{"id":"b","firstName":"Пётр","lastName":"Петров","birthYear":2012},
      "liked":false,"likeCount":0}]}
      """
    let api = API { request in
      let url = try #require(request.url)
      let response = try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
      return (Data((url.path.hasSuffix("/cup/bouts") ? bouts : events).utf8), response)
    }
    var cursor = TournamentCursor()
    var filters = FeedFilters(query: "петров", regions: ["RU-NVS"], years: ["2011"])
    #expect(filters.eventQuery.map(\.name) == ["regionCode", "birthYear"])
    #expect(filters.eventQuery.compactMap(\.value) == ["RU-NVS", "2011"])
    let mismatch = try await cursor.next(filters, access: nil, api: api)
    #expect(mismatch.items.isEmpty)
    filters.years.insert("2012")
    #expect(filters.eventQuery.map(\.name) == ["regionCode"])
    #expect(filters.years.sorted() == ["2011", "2012"])
    let match = try await cursor.next(filters, access: nil, api: api)
    #expect(match.items.first?.eventId == "cup")
    #expect(match.nextCursor == nil)
    filters.query = "иванов"
    let otherYear = try await cursor.next(filters, access: nil, api: api)
    #expect(otherYear.items.first?.redAthlete?.birthYear == 2011)
    filters.years = ["2012"]
    let missing = try await cursor.next(filters, access: nil, api: api)
    #expect(missing.items.isEmpty)
  }
}
