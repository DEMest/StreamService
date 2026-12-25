import Foundation

struct Channel: Hashable, Codable, Identifiable {
  let orgSlug: String
  let streamSlug: String

  var id: String { "\(orgSlug)/\(streamSlug)" }
  var path: String {
    "public/orgs/\(orgSlug)" + (streamSlug.isEmpty ? "" : "/streams/\(streamSlug)")
  }

  // Закрытый путь с ключом не является адресом комнаты публичного чата.
  static func live(_ url: URL?) -> Self? {
    guard let url, url.query == nil, url.fragment == nil else { return nil }
    let parts = url.pathComponents
    guard parts.prefix(5) == ["/", "api", "v1", "public", "orgs"],
          parts.suffix(3) == ["live", "hls", "master.m3u8"],
          parts.count == 9 || (parts.count == 11 && parts[6] == "streams") else { return nil }
    return Channel(orgSlug: parts[5], streamSlug: parts.count == 11 ? parts[7] : "")
  }
}

struct PublicStream: Decodable, Identifiable {
  let orgSlug: String
  let orgName: String
  let streamSlug: String
  let streamName: String
  let thumbnailUrl: String?
  let isLive: Bool?

  var id: String { channel.id }
  var channel: Channel { .init(orgSlug: orgSlug, streamSlug: streamSlug) }
  var title: String { streamName.nonEmpty ?? streamSlug.nonEmpty ?? orgName }
}

struct Organization: Decodable, Identifiable {
  let orgSlug: String
  let orgName: String
  let liveCount: Int
  let hasImage: Bool
  var id: String { orgSlug }
  var imageURL: URL? { hasImage ? API.publicURL("orgs/\(orgSlug)/image") : nil }
}

struct OrganizationDetail: Decodable {
  struct Stream: Decodable, Identifiable {
    let streamSlug: String
    let streamName: String
    let isLive: Bool
    let hasCustomPreview: Bool
    var id: String { streamSlug }
  }

  struct Layout: Decodable { let slugs: [String] }

  let orgName: String
  let orgDescription: String?
  let streams: [Stream]
  let overviewLayout: Layout?

  var liveStreams: [Stream] {
    let live = streams.filter(\.isLive)
    guard let order = overviewLayout?.slugs else { return live }
    var remaining = Dictionary(live.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    return (order + live.map(\.id)).compactMap { remaining.removeValue(forKey: $0) }
  }
}

enum FeedMode: String, Decodable { case single, composite }

struct StreamDetail: Decodable {
  let name: String
  let streamTitle: String
  let streamDescription: String?
  let streamIsPublic: Bool
  let accessDenied: Bool?
  let isLive: Bool
  let feedMode: FeedMode

  var available: Bool { streamIsPublic && accessDenied != true }
}

struct LiveSource: Decodable {
  let hlsUrl: String
  let feedMode: FeedMode
}

struct ChannelWatch {
  let detail: StreamDetail
  let video: LiveSource?
}

struct ArchiveItem: Decodable, Identifiable, Hashable {
  struct Summary: Decodable, Hashable {
    let status: String
    let duration: Int?
  }

  let id: String
  let title: String
  let description: String?
  let startedAt: String
  let hasPreview: Bool
  let recording: Summary?
  let orgSlug: String
  let orgName: String
  let streamSlug: String
  let streamName: String

  var channel: Channel { .init(orgSlug: orgSlug, streamSlug: streamSlug) }
  var preview: URL? {
    hasPreview ? API.base.appending(path: "v1/\(channel.path)/broadcasts/\(id)/preview") : nil
  }
  var ready: Bool { recording?.status == "ready" }
  var name: String { title.nonEmpty ?? streamName.nonEmpty ?? streamSlug.nonEmpty ?? orgName }
  var byline: String { summary([orgName, streamName != name ? streamName : nil]) }
  var date: String {
    Date.server(startedAt)?.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "ru_RU"))) ?? ""
  }
  var status: String {
    switch recording?.status {
    case "ready": "Запись"
    case "processing": "Обработка"
    case "failed": "Запись недоступна"
    default: "Записи нет"
    }
  }

  func matches(_ text: String) -> Bool {
    text.nonEmpty.map { summary([name, orgName, streamName]).localizedCaseInsensitiveContains($0) } ?? true
  }
}

struct ChannelBroadcast: Decodable {
  let id: String
  let hlsUrl: String?
  let recording: ArchiveItem.Summary?
}

struct SearchResults: Decodable {
  let query: String
  let events: [Event]?
  let athletes: [Athlete]?
  let organizations: [Organization]
  let streams: [PublicStream]
  let broadcasts: [ArchiveItem]
  let catalogUnavailable: Bool?
}

extension API {
  static func publicURL(_ path: String) -> URL {
    base.appending(path: "v1/public/\(path)")
  }

  func publicChannel(_ channel: Channel) async throws -> StreamDetail {
    if channel.streamSlug.isEmpty {
      // Обзор содержит только публичные каналы. Для старого пути без slug нет
      // отдельного DTO с режимом камеры, поэтому не выводим весь составной кадр.
      let org: OrganizationDetail = try await request(channel.path)
      guard let stream = org.streams.first(where: { $0.streamSlug.isEmpty }) else {
        throw APIError(status: 404, code: nil)
      }
      return StreamDetail(name: org.orgName, streamTitle: stream.streamName.nonEmpty ?? org.orgName,
                          streamDescription: nil, streamIsPublic: true, accessDenied: false,
                          isLive: stream.isLive, feedMode: .composite)
    }
    let detail: StreamDetail = try await request(channel.path)
    guard detail.available else { throw APIError(status: 404, code: nil) }
    return detail
  }

  func watch(_ channel: Channel) async throws -> ChannelWatch {
    let detail = try await publicChannel(channel)
    guard detail.isLive else { return ChannelWatch(detail: detail, video: nil) }
    return ChannelWatch(detail: detail, video: try await liveSource(channel))
  }

  // Вызываем только для публичного активного канала из обзора или publicChannel.
  func liveSource(_ channel: Channel) async throws -> LiveSource {
    if channel.streamSlug.isEmpty {
      return LiveSource(hlsUrl: "/api/v1/\(channel.path)/live/hls/master.m3u8", feedMode: .composite)
    }
    return try await request("\(channel.path)/stream")
  }

  func replay(_ item: ArchiveItem) async throws -> LiveSource {
    // Глобальный архив не содержит HLS. Повторно проверяем видимость и статус у канала.
    let mode = try await publicChannel(item.channel).feedMode
    let list: [ChannelBroadcast] = try await request("\(item.channel.path)/broadcasts")
    guard let source = list.first(where: { $0.id == item.id }), source.recording?.status == "ready",
          let url = source.hlsUrl, Self.media(url) != nil else { throw APIError(status: 404, code: nil) }
    return LiveSource(hlsUrl: url, feedMode: mode)
  }

  func headlines(access: String?) async throws -> [Event] {
    for mode in ["live", "upcoming", "archive"] {
      try Task.checkCancellation()
      let page: PageResult<Event> = try await request("public/events", access: access, query: [
        .init(name: "mode", value: mode), .init(name: "limit", value: "3")
      ])
      if !page.items.isEmpty { return page.items }
    }
    return []
  }
}

extension String {
  var nonEmpty: String? {
    let value = trimmingCharacters(in: .whitespacesAndNewlines)
    return value.isEmpty ? nil : value
  }
}

func summary(_ values: [String?]) -> String {
  values.compactMap { $0?.nonEmpty }.joined(separator: " · ")
}

func playbackTime(_ seconds: Int) -> String {
  if seconds < 3600 { return String(format: "%d:%02d", seconds / 60, seconds % 60) }
  return String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
}
