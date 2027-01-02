import Foundation

struct PageResult<T: Decodable>: Decodable {
  let items: [T]
  let nextCursor: String?
  var coverage: Coverage?
}

struct Event: Identifiable, Decodable {
  let id: String
  let title: String
  let sport: String
  let city: String?
  let regionCode: String?
  let address: String?
  let datesPending: Bool?
  let plannedStartTime: String?
  let plannedEndTime: String?
  let timeZone: String?
  let catalog: CatalogInfo?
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

  var isLocal: Bool { catalog == nil || catalog?.source == "local" }
  var discipline: String { catalog?.disciplines.joined(separator: ", ").nonEmpty ?? sport }
  var details: String { summary([dates, city ?? catalog?.country, discipline]) }
  var badge: String {
    if catalog?.marker == "broadcasting" { return "В эфире" }
    if isLive { return "Идёт турнир" }
    if status == "finished" { return "Завершён" }
    return catalog?.calendarNow == true ? "По календарю" : "Скоро"
  }

  private static let calendarDate: DateFormatter = {
    let source = DateFormatter()
    source.locale = Locale(identifier: "en_US_POSIX")
    source.timeZone = .gmt
    source.dateFormat = "yyyy-MM-dd"
    return source
  }()

  private static let visibleDate: DateFormatter = {
    let display = DateFormatter()
    display.locale = Locale(identifier: "ru_RU")
    display.timeZone = .gmt
    display.dateFormat = "d MMM yyyy"
    return display
  }()

  var dates: String {
    if datesPending == true { return "Даты уточняются" }
    func date(_ value: String) -> String {
      Self.calendarDate.date(from: value).map(Self.visibleDate.string) ?? value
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
  let name: String?
  let thumbnailUrl: String?
  var title: String { name?.nonEmpty ?? "Ковёр \(number)" }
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
  let country: String?
  let sports: [String]?
  let weightClasses: [String]?
  let hasRecordings: Bool?
  let rank: Int?
  var name: String { [firstName, lastName].filter { !$0.isEmpty }.joined(separator: " ") }
  var info: String { summary([school, country, sports?.joined(separator: ", "), weightClasses?.joined(separator: ", ")]) }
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
  let redLabel: String?
  let blueLabel: String?
  let sequence: Int?
  var winner: String?
  var victoryMethod: String?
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
    result.winner = score.winner ?? winner
    result.victoryMethod = score.victoryMethod ?? victoryMethod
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
