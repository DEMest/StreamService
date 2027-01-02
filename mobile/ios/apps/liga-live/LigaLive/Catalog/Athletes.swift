import SwiftUI

struct Athletes: View {
  @State private var filters = CatalogQuery(kind: .athletes)
  @State private var refresh = 0

  var body: some View {
    Page(width: 720) {
      CatalogControls(filters: $filters)
      AthleteList(filters: filters, refresh: refresh)
    }
    .refreshable { refresh += 1 }
  }
}

struct AthleteList: View {
  var eventID: String? = nil
  let filters: CatalogQuery
  var refresh = 0
  @State private var pager = CardPager<Athlete>()
  @State private var loaded: CatalogQuery?
  @State private var version = -1

  var body: some View {
    LazyVStack(alignment: .leading, spacing: 16) {
      ForEach(pager.items) { athlete in
        AthleteRow(athlete: athlete).separatedRow()
      }
      if !pager.initial && pager.items.isEmpty && !pager.loading && !pager.failed {
        if eventID == nil && filters.empty {
          EmptyCatalog(title: "Пока нет спортсменов",
                       detail: "Здесь появятся профили спортсменов, когда организаторы опубликуют составы турниров.",
                       tournaments: true)
        } else {
          EmptyState(title: filters.empty ? "Спортсменов пока нет" : "Спортсмены не найдены",
                     description: filters.empty ? nil : "Проверьте фамилию или измените фильтры.")
        }
      }
      PageEnd(pager: pager, load: load)
    }
    .task(id: Request(query: filters, version: refresh)) {
      guard loaded != filters || version != refresh else { return }
      if loaded?.text != filters.text && !filters.text.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      if !Task.isCancelled { await load(false) }
    }
  }

  private struct Request: Equatable {
    let query: CatalogQuery
    let version: Int
  }

  private func load(_ more: Bool) async {
    let requested = filters
    await pager.load(more: more, keep: loaded == requested) { cursor in
      var query = requested.query
      query.add("eventId", eventID)
      query.add("cursor", cursor)
      return try await API().request("public/athletes", query: query)
    }
    if !Task.isCancelled && filters == requested && !pager.failed {
      loaded = requested
      version = refresh
    }
  }
}

struct AthleteRow: View {
  let athlete: Athlete
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.open(.athlete(athlete.id)) } label: {
      HStack(spacing: 12) {
        AthleteAvatar(athlete: athlete, color: .graphite, size: 54).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 5) {
          Text(athlete.name).font(.headline)
          if !athlete.info.isEmpty { Text(athlete.info).font(.subheadline).foregroundStyle(Color.muted) }
          if athlete.hasRecordings == true {
            Label("Есть записи", systemImage: "play.rectangle").font(.footnote.bold()).foregroundStyle(Color.copper)
          }
        }
        Spacer(minLength: 0)
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.muted)
      }
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("athlete-\(athlete.id)")
  }
}

struct AthleteDetail: View {
  let id: String
  @State private var detail: AthleteProfile?
  @State private var pager = CardPager<AthleteHistory.Match>()
  @State private var part = ""
  @State private var loaded: String?
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Page(width: 720) {
      if let detail {
        let athlete = detail.athlete
        HStack(spacing: 16) {
          AthleteAvatar(athlete: athlete, color: .graphite, size: 80).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 5) {
            Text(athlete.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            if let year = athlete.birthYear { Text("\(String(year)) г. р.").font(.footnote) }
            Text(athlete.info).font(.callout).foregroundStyle(Color.muted)
          }
        }
        if let record = detail.localRecord { totals("Liga Live", record) }
        if let record = detail.internationalRecord { totals("Международные турниры", record) }
        if let url = API.media(detail.officialUrl) { Link("Официальный профиль", destination: url).buttonStyle(TextAction()) }
        SectionTitle("Схватки")
        ChoiceBar(choices: [("", "Все"), ("schedule", "Расписание"), ("recordings", "С записями")], selection: $part)
        ForEach(pager.items) { match in
          HistoryRow(match: match).separatedRow()
        }
        if pager.items.isEmpty && !pager.loading && !pager.failed {
          Text("В этом разделе пока нет схваток").foregroundStyle(Color.muted)
        }
      }
      PageEnd(pager: pager, load: load)
      if let appearances = detail?.appearances, !appearances.isEmpty {
        SectionTitle("Выступления")
        ForEach(appearances.indices, id: \.self) { i in
          let entry = appearances[i]
          VStack(alignment: .leading, spacing: 6) {
            if let eventID = entry.eventId {
              Button(entry.title) { viewer.open(.event(eventID)) }.buttonStyle(TextAction())
            } else { Text(entry.title).font(.headline) }
            Text(summary([String(entry.startsOn.prefix(4)), entry.weightClass, entry.place.map { "Место \($0.formatted())" }]))
              .font(.subheadline).foregroundStyle(Color.muted)
          }
          ProtocolMatches(matches: entry.matches)
        }
      }
    }
    .task(id: part) { if loaded != part { await load(false) } }
    .refreshable { await load(false) }
  }

  private func totals(_ label: String, _ record: AthleteProfile.Record) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.subheadline.bold()).foregroundStyle(Color.muted)
      Text("Побед — \(record.wins)  ·  Поражений — \(record.losses)").font(.headline)
    }
    .frame(maxWidth: .infinity, alignment: .leading).padding(14)
    .background(Color.panel, in: .rect(cornerRadius: Layout.radius))
  }

  private func load(_ more: Bool) async {
    let section = part
    await pager.load(more: more, keep: section == loaded) { cursor in
      var query = [URLQueryItem]()
      query.add("cursor", cursor)
      query.add("section", section)
      let response: AthleteProfile = try await API().request("public/athletes/\(id)", query: query)
      if !Task.isCancelled && section == part && !more {
        detail = response
        loaded = section
      }
      return response.bouts
    }
  }
}

struct HistoryRow: View {
  let match: AthleteHistory.Match
  var fallbackID: String? = nil
  var close: (() -> Void)? = nil
  @Environment(Viewer.self) private var viewer

  var body: some View {
    let waiting = match.status != "live" && match.status != "finished"
    Button {
      guard let id = match.eventId ?? fallbackID else { return }
      close?()
      viewer.open(.feed(eventID: id, boutID: match.id))
    } label: {
      VStack(alignment: .leading, spacing: 8) {
        Text(match.eventTitle).font(.headline)
        MatchSummary(red: match.redAthlete?.lastName, blue: match.blueAthlete?.lastName,
                     redScore: waiting ? nil : match.redScore, blueScore: waiting ? nil : match.blueScore)
        Text(summary(["Ковёр \(match.venueNumber)", match.weightClass,
                      Date.server(match.startedAt ?? match.scheduledAt)?.formatted(.dateTime.day().month().year().locale(Locale(identifier: "ru_RU")))]))
          .font(.footnote).foregroundStyle(Color.muted)
        if match.hasRecording == true {
          Label("Смотреть запись", systemImage: "play.fill").font(.subheadline.bold()).foregroundStyle(Color.copper)
        } else if match.status == "live" { LiveBadge() }
        else { Text(waiting ? "Ожидание" : "Завершена").font(.footnote).foregroundStyle(Color.muted) }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
    }
    .buttonStyle(.plain).disabled(match.eventId == nil && fallbackID == nil)
    .accessibilityIdentifier("history-\(match.id)")
  }
}
