import Foundation

struct PageResult<T: Decodable>: Decodable {
  let items: [T]
  let nextCursor: String?
}

struct Event: Identifiable, Decodable {
  let id: String
  let title: String
  let sport: String
  let city: String?
  let regionCode: String?
  let startsOn: String
  let endsOn: String
  let level: String
  let birthYearFrom: Int?
  let birthYearTo: Int?
  let isLive: Bool
  let status: String
  let posterUrl: String?
  let partner: Partner?
  let venues: [Venue]
  var subscribed: Bool

  var path: String { "public/events/\(id)" }

  var dates: String {
    let source = DateFormatter()
    source.locale = Locale(identifier: "en_US_POSIX")
    source.dateFormat = "yyyy-MM-dd"
    let display = DateFormatter()
    display.locale = Locale(identifier: "ru_RU")
    display.dateFormat = "d MMM yyyy"
    func date(_ value: String) -> String {
      source.date(from: value).map(display.string) ?? value
    }
    return startsOn == endsOn ? date(startsOn) : "\(date(startsOn)) – \(date(endsOn))"
  }
}

struct Partner: Decodable {
  let text: String
  let link: String
  let logoUrl: String
}

struct Venue: Identifiable, Decodable {
  struct Live: Decodable {
    let id: String
    let redAthlete: Athlete?
    let blueAthlete: Athlete?
    let redScore: Int
    let blueScore: Int
  }

  let id: String
  let number: Int
  let liveBout: Live?
  let hlsUrl: String?
  let quad: Int?

  var video: Video? { Video.media(hlsUrl, quad: quad) }
}

struct Athlete: Decodable, Identifiable, Hashable {
  let id: String
  let firstName: String
  let lastName: String
  let school: String?
  let birthYear: Int?
  let photoUrl: String?
}

struct Video: Hashable {
  let url: URL
  let quad: Int?

  static func media(_ raw: String?, quad: Int?) -> Self? {
    guard let url = API.media(raw), quad.map({ (1...4).contains($0) }) ?? true else { return nil }
    return Self(url: url, quad: quad)
  }
}

struct Recording: Decodable {
  let hlsUrl: String
  let quad: Int?
}

struct Bout: Identifiable, Decodable {
  let id: String
  var eventId: String?
  let venueNumber: Int
  let weightClass: String?
  let redAthlete: Athlete?
  let blueAthlete: Athlete?
  let scheduledAt: String?
  let winner: String?
  let recording: Recording?
  let hlsUrl: String?
  let quad: Int?
  let thumbnailUrl: String?
  var liked: Bool
  var likeCount: Int
  var status: String
  var revision: Int
  var redScore: Int
  var blueScore: Int
  var startedAt: String?
  var endedAt: String?
  var recentActions: [ScoreAction]?
  var clock: BoutClock?

  var video: Video? {
    if status == "live" { return Video.media(hlsUrl, quad: quad) }
    guard status == "finished", let recording else { return nil }
    return Video.media(recording.hlsUrl, quad: recording.quad)
  }

  func updating(_ score: Score?) -> Bout {
    guard let score, score.id == id, score.revision >= revision else { return self }
    var result = self
    result.revision = score.revision
    result.status = score.status
    result.redScore = score.redScore
    result.blueScore = score.blueScore
    result.startedAt = score.startedAt
    result.endedAt = score.endedAt
    result.recentActions = score.recentActions
    result.clock = score.clock
    return result
  }
}

extension Date {
  static func server(_ value: String?) -> Date? {
    guard let value else { return nil }
    return (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
      ?? (try? Date(value, strategy: .iso8601))
  }
}

extension API {
  static func media(_ raw: String?) -> URL? {
    guard let raw, !raw.isEmpty, !raw.hasPrefix("//"),
          let url = URL(string: raw, relativeTo: raw.hasPrefix("/") ? site : nil)?.absoluteURL,
          ["https", "http"].contains(url.scheme?.lowercased()), url.host != nil,
          url.user == nil, url.password == nil else { return nil }
    return url
  }
}
