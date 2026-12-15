import SwiftUI

struct AthleteHistory: Decodable {
  struct Match: Decodable, Identifiable {
    let id: String
    let eventTitle: String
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

  @Environment(\.dismiss) private var dismiss
  @State private var person: Athlete?
  @State private var pager = CardPager<AthleteHistory.Match>()

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          profile(person ?? athlete)
          Text("Схватки").font(.title2.bold()).padding(.top, 12)
          ForEach(pager.items) { match in
            row(match)
          }
          if pager.loading {
            ProgressView().frame(maxWidth: .infinity)
          } else if pager.failed {
            Text("Не удалось загрузить схватки").foregroundStyle(.secondary)
            Button("Повторить") { Task { await load() } }
          } else if pager.cursor != nil {
            Button("Показать ещё") { Task { await load() } }
              .frame(maxWidth: .infinity, minHeight: 44)
          } else if person != nil && pager.items.isEmpty {
            Text("Пока нет схваток").foregroundStyle(.secondary)
          }
        }
        .frame(maxWidth: 540)
        .padding(20)
        .frame(maxWidth: .infinity)
      }
      .background(Color.ink)
      .navigationTitle("Спортсмен")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Закрыть") { dismiss() } }
      .task { if person == nil { await load() } }
    }
  }

  private func profile(_ person: Athlete) -> some View {
    HStack(spacing: 16) {
      AthleteAvatar(athlete: person, color: .gold, size: 78)
      VStack(alignment: .leading, spacing: 4) {
        Text("\(person.firstName) \(person.lastName)").font(.title2.bold())
        if let school = person.school { Text(school).foregroundStyle(.secondary) }
        if let year = person.birthYear {
          Text("\(String(year)) г. р.").font(.subheadline).foregroundStyle(.secondary)
        }
      }
    }
  }

  private func row(_ match: AthleteHistory.Match) -> some View {
    let active = match.status == "live"
    let finished = match.status == "finished"
    return VStack(alignment: .leading, spacing: 10) {
      Text(match.eventTitle).font(.subheadline.weight(.semibold))
      HStack {
        Text(match.redAthlete?.lastName ?? "—")
          .foregroundStyle(Color.red).frame(maxWidth: .infinity, alignment: .leading)
        if active || finished {
          Text("\(match.redScore) : \(match.blueScore)").monospacedDigit()
        } else {
          Text("—").foregroundStyle(.secondary)
        }
        Text(match.blueAthlete?.lastName ?? "—")
          .foregroundStyle(Color.blue).frame(maxWidth: .infinity, alignment: .trailing)
      }
      .font(.headline)
      HStack {
        Text(active ? "LIVE" : finished ? "Завершена" : "Ожидание")
          .foregroundStyle(active ? Color.red : Color.secondary)
        Text("Ковёр \(match.venueNumber)")
        Spacer()
        if let date = Date.server(match.startedAt ?? match.scheduledAt) {
          Text(date, format: .dateTime.day().month().year().hour().minute().locale(Locale(identifier: "ru_RU")))
        }
      }
      .font(.caption).foregroundStyle(.secondary)
    }
    .padding(16)
    .background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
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
