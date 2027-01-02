import Foundation

struct Coverage: Decodable {
  let unavailable: [String]
  let partial: Bool?
  let withoutCoordinates: Int?

  var notice: String? {
    if !unavailable.isEmpty { return "Часть данных каталога временно недоступна." }
    if partial == true { return "Показаны не все соревнования. Уточните фильтры." }
    if let missing = withoutCoordinates, missing > 0 { return "Без координат на карте — \(missing)." }
    return nil
  }
}

struct CatalogInfo: Decodable {
  struct Category: Decodable, Identifiable {
    let id: String
    let label: String
    let bracket: Bool?
  }

  let source: String
  let marker: String
  let calendarNow: Bool
  let country: String?
  let lat: Double?
  let lng: Double?
  let disciplines: [String]
  let ageGroups: [String]
  let participantCount: Int?
  let liveCount: Int
  let recordingCount: Int
  let firstRecordingBoutId: String?
  let boutCount: Int
  let finishedCount: Int
  let thumbnailUrl: String?
  let thumbnailQuad: Int?
  let officialUrl: String?
  let scheduleUrl: String?
  let resultsUrl: String?
  let categories: [Category]?
  let unavailable: Bool?
}

struct Competitor: Decodable {
  let id: String?
  let firstName: String
  let lastName: String
  let country: String?
  let weightClass: String?
  var name: String { [firstName, lastName].filter { !$0.isEmpty }.joined(separator: " ") }
}

struct ProtocolMatch: Decodable {
  let number: Int?
  let mat: String?
  let round: String?
  let weightClass: String?
  let red: Competitor?
  let blue: Competitor?
  let redScore: Double?
  let blueScore: Double?
  let winner: String?
  let victoryMethod: String?
  let scheduledAt: String?
  let finished: Bool
}

struct TournamentProtocol: Decodable {
  struct Standing: Decodable {
    let athlete: Competitor
    let place: Double
    let weightClass: String?
    let wins: Int?
    let losses: Int?
  }

  let participants: [Competitor]?
  let matches: [ProtocolMatch]?
  let standings: [Standing]?
}

struct AthleteProfile: Decodable {
  struct Appearance: Decodable {
    let eventId: String?
    let title: String
    let startsOn: String
    let weightClass: String?
    let place: Double?
    let matches: [ProtocolMatch]
  }

  struct Record: Decodable {
    let wins: Int
    let losses: Int
  }

  let athlete: Athlete
  let bouts: PageResult<AthleteHistory.Match>
  let appearances: [Appearance]
  let localRecord: Record?
  let internationalRecord: Record?
  let officialUrl: String?
}
