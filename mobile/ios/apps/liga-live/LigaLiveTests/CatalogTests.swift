import Foundation
import Testing
@testable import LigaLive

struct CatalogTests {
  @Test(arguments: ["live", "upcoming", "archive", "none"])
  func headlineStopsAtFirstAvailablePeriod(_ period: String) async throws {
    let periods = ["live", "upcoming", "archive"]
    final class Requests { var values: [String] = [] }
    let requests = Requests()
    let api = API { request in
      let url = try #require(request.url)
      let query = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
      let mode = try #require(query.first { $0.name == "mode" }?.value)
      requests.values.append(mode)
      #expect(request.value(forHTTPHeaderField: "X-Client") == "app")
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer viewer")
      let item = """
      {"id":"cup","title":"Кубок","sport":"Борьба","level":"regional","startsOn":"2026-01-01",
       "endsOn":"2026-01-01","datesPending":true,"isLive":false,"status":"waiting","subscribed":false,"venues":[]}
      """
      let body = "{\"items\":[\(mode == period ? item : "")]}"
      return (Data(body.utf8), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
    }
    let events = try await api.headlines(access: "viewer")
    #expect(requests.values == Array(periods.prefix((periods.firstIndex(of: period) ?? 2) + 1)))
    #expect(events.first?.dates == (period == "none" ? nil : "Даты уточняются"))
  }

  @Test func publicRoomOnlyFromLiveManifest() {
    let root = "/api/v1/public/orgs/club"
    let suffix = "/live/hls/master.m3u8"
    let stream = Channel.live(API.media("https://cdn.example.org\(root)/streams/mat\(suffix)"))
    #expect(stream == Channel(orgSlug: "club", streamSlug: "mat"))
    #expect(Channel.live(API.media(root + suffix))?.path == "public/orgs/club")
    for path in [root + "/private/key" + suffix, root + suffix + "?key=private",
                 root + "/streams/mat/recording/hls/master.m3u8", "/other" + suffix] {
      #expect(Channel.live(API.media(path)) == nil)
    }
  }

  @Test func archiveIsRevalidatedAgainstChannel() async throws {
    let record = try JSONDecoder().decode(ArchiveItem.self, from: Data("""
    {"orgSlug":"club","streamSlug":"mat","orgName":"Барс","streamName":"Ковёр","title":"Финал",
    "id":"a","hasPreview":true,"startedAt":"2026-11-18T16:30:00Z","recording":{"status":"ready","duration":3710}}
    """.utf8))
    #expect(record.matches("барс"))
    #expect(record.preview?.path == "/v1/public/orgs/club/streams/mat/broadcasts/a/preview")
    #expect(playbackTime(3710) == "1:01:50")
    let api = API { request in
      let url = try #require(request.url)
      #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
      let reply = url.path.hasSuffix("/broadcasts") ? """
      [{"id":"other","recording":{"status":"ready"},"hlsUrl":"/other.m3u8"},
       {"id":"a","recording":{"status":"processing"},"hlsUrl":"/pending.m3u8"}]
      """ : """
      {"name":"Барс","streamTitle":"Ковёр","streamIsPublic":true,"isLive":false,"feedMode":"single"}
      """
      return (Data(reply.utf8), try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)))
    }
    await #expect(throws: APIError.self) { try await api.replay(record) }
  }

  @MainActor @Test func unavailableServerIsRetryableButRevocationDropsMedia() async {
    let source = Resource<String>()
    await source.load { "Эфир" }
    await source.load(force: true) { throw APIError(status: 503, code: nil) }
    #expect(source.value == "Эфир")
    #expect(source.error == "Не удалось загрузить данные")
    await source.load(force: true) { "Продолжение" }
    #expect(source.error == nil && source.value == "Продолжение")
    for code in [401, 403, 404, 410] {
      await source.load(force: true) { throw APIError(status: code, code: nil) }
      #expect(source.value == nil && source.error != nil)
      await source.load { "Новый доступ" }
      #expect(source.value == "Новый доступ")
    }
  }

  @MainActor @Test func refreshingRetainsUsableContentAndRejectsLateResponses() async {
    let resource = Resource<String>()
    await resource.load { "Эфир" }
    await resource.load { "Лишний запрос" }
    #expect(resource.value == "Эфир")
    await resource.load(force: true) { throw URLError(.notConnectedToInternet) }
    #expect(resource.value == "Эфир")
    #expect(resource.error != nil)
    await resource.load(force: true) {
      await resource.load(force: true) { "Новое" }
      return "Устаревшее"
    }
    #expect(resource.value == "Новое")
    #expect(resource.error == nil)
    #expect(!resource.loading)
  }
}
