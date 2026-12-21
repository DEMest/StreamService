import SwiftUI

struct InternationalResults: View {
  let event: Event
  let catalog: CatalogInfo
  @State private var part = "standings"
  @State private var category = ""
  @State private var data = Resource<TournamentProtocol>()
  @Environment(Viewer.self) private var viewer

  var body: some View {
    if catalog.unavailable == true {
      Text("Часть данных турнира временно недоступна").foregroundStyle(Color.muted)
    }
    if let url = API.media(catalog.officialUrl) { Link("Сайт турнира", destination: url).buttonStyle(TextAction()) }
    if let url = API.media(catalog.scheduleUrl) { Link("Официальное расписание", destination: url).buttonStyle(TextAction()) }
    if let url = API.media(catalog.resultsUrl) { Link("Протоколы соревнований", destination: url).buttonStyle(TextAction()) }
    if let categories = catalog.categories, !categories.isEmpty {
      Picker("Категория", selection: $category) {
        ForEach(categories) { Text($0.label).tag($0.id) }
      }
      .frame(minHeight: 44)
      .onAppear { if category.isEmpty { category = categories[0].id } }
      ChoiceBar(choices: [("standings", "Результаты"), ("schedule", "Расписание"), ("matches", "Схватки"),
                          ("participants", "Участники")], selection: $part)
    }
    if catalog.source == "historical" || !category.isEmpty {
      SectionTitle("Протокол").task(id: "\(part)/\(category)") {
        data.reset()
        await load()
      }
      if let value = data.value {
        let standings = value.standings ?? []
        let participants = value.participants ?? []
        let matches = value.matches ?? []
        if standings.isEmpty && participants.isEmpty && matches.isEmpty {
          Text("В этом разделе пока нет данных").foregroundStyle(Color.muted)
        }
        ForEach(standings.indices, id: \.self) { i in
          competitor(standings[i].athlete, place: standings[i].place, weight: standings[i].weightClass)
        }
        ForEach(participants.indices, id: \.self) { i in competitor(participants[i]) }
        ProtocolMatches(matches: matches)
      } else if let error = data.error {
        RetryNotice(message: error, retry: load)
      } else { LoadingIndicator() }
    }
  }

  private func load() async {
    await data.load(force: true) {
      var query = [URLQueryItem(name: "part", value: part)]
      query.add("category", category)
      return try await API().request("\(event.path)/protocol", query: query)
    }
  }

  private func competitor(_ athlete: Competitor, place: Double? = nil, weight: String? = nil) -> some View {
    Button {
      if let id = athlete.id { viewer.open(.athlete(id)) }
    } label: {
      HStack {
        if let place { Text(place.formatted()).font(.headline).frame(minWidth: 32) }
        VStack(alignment: .leading) {
          Text(athlete.name).font(.headline)
          Text(summary([athlete.country, weight ?? athlete.weightClass])).font(.footnote).foregroundStyle(Color.muted)
        }
        Spacer()
        if athlete.id != nil { Image(systemName: "chevron.right") }
      }
      .frame(minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain).disabled(athlete.id == nil)
  }
}

struct ProtocolMatches: View {
  let matches: [ProtocolMatch]

  var body: some View {
    ForEach(matches.indices, id: \.self) { i in
      let match = matches[i]
      VStack(alignment: .leading, spacing: 6) {
        Text(summary([match.round, match.weightClass, match.mat,
                      Date.server(match.scheduledAt)?.formatted(.dateTime.day().month().hour().minute().locale(Locale(identifier: "ru_RU")))]))
          .font(.footnote).foregroundStyle(Color.muted)
        HStack {
          Text(match.red?.name ?? "—").frame(maxWidth: .infinity, alignment: .leading)
          if let red = match.redScore, let blue = match.blueScore {
            Text("\(red.formatted()) : \(blue.formatted())").monospacedDigit()
          } else { Text("—") }
          Text(match.blue?.name ?? "—").frame(maxWidth: .infinity, alignment: .trailing)
        }
        .font(.subheadline.bold())
        if let winner = match.winner {
          Label(summary([winner == "red" ? match.red?.name : match.blue?.name, match.victoryMethod]), systemImage: "trophy")
            .font(.footnote).foregroundStyle(Color.copper)
        }
        Divider()
      }
    }
  }
}
