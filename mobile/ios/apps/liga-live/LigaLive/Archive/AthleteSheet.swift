import SwiftUI

struct AthleteHistory: Decodable {
  struct Match: Decodable, Identifiable {
    let id: String
    let eventTitle: String
    let eventId: String?
    let hasRecording: Bool?
    let weightClass: String?
    let winner: String?
    let venueNumber: Int
    let status: String
    let startedAt: String?
    let scheduledAt: String?
    let redAthlete: Athlete?
    let blueAthlete: Athlete?
    let redScore: Int
    let blueScore: Int
  }

  let athlete: Athlete
  let bouts: PageResult<Match>

  static func load(eventID: String, athleteID: String, cursor: String?, api: API = API()) async throws -> Self {
    var query = [URLQueryItem]()
    query.add("cursor", cursor)
    return try await api.request("public/events/\(eventID)/athletes/\(athleteID)", query: query)
  }
}

struct AthleteSheet: View {
  let eventID: String
  let athlete: Athlete

  @Environment(Viewer.self) private var viewer
  @Environment(\.dismiss) private var dismiss
  @State private var person: Athlete?
  @State private var pager = CardPager<AthleteHistory.Match>()

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          profile(person ?? athlete)
          Button("Профиль спортсмена") {
            dismiss()
            viewer.open(.athlete(athlete.id))
          }
          .buttonStyle(TextAction())
          Text("Схватки").font(.title2.bold()).padding(.top, 12)
          ForEach(pager.items) { match in
            HistoryRow(match: match, fallbackID: eventID) { dismiss() }.separatedRow()
          }
          if pager.loading {
            ProgressView().frame(maxWidth: .infinity)
          } else if pager.failed {
            Text("Не удалось загрузить схватки").foregroundStyle(Color.muted)
            Button("Повторить") { Task { await load() } }.buttonStyle(TextAction())
          } else if pager.cursor != nil {
            Button("Показать ещё") { Task { await load() } }.buttonStyle(TextAction())
              .frame(maxWidth: .infinity, minHeight: 44)
          } else if person != nil && pager.items.isEmpty {
            Text("Пока нет схваток").foregroundStyle(Color.muted)
          }
        }
        .frame(maxWidth: 540)
        .padding(20)
        .frame(maxWidth: .infinity)
      }
      .background(Color.white)
      .navigationTitle("Спортсмен")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Закрыть") { dismiss() } }
      .task { if person == nil { await load() } }
    }
  }

  private func profile(_ person: Athlete) -> some View {
    HStack(spacing: 16) {
      AthleteAvatar(athlete: person, color: .graphite, size: 78)
      VStack(alignment: .leading, spacing: 4) {
        Text("\(person.firstName) \(person.lastName)").font(.title2.bold())
        if let school = person.school { Text(school).foregroundStyle(Color.muted) }
        if let year = person.birthYear {
          Text("\(String(year)) г. р.").font(.subheadline).foregroundStyle(Color.muted)
        }
      }
    }
  }

  private func load() async {
    await pager.load(more: pager.cursor != nil) { cursor in
      let page = try await AthleteHistory.load(eventID: eventID, athleteID: athlete.id, cursor: cursor)
      try Task.checkCancellation()
      person = page.athlete
      return page.bouts
    }
  }
}
