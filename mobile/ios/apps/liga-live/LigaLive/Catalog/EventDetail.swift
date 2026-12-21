import SwiftUI

extension API {
  func event(_ id: String, access: String?) async throws -> Event {
    try await request("public/events/\(id)", access: access, query: [.init(name: "catalog", value: "world")])
  }
}

struct EventDetail: View {
  let id: String
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @Environment(\.scenePhase) private var phase
  @State private var detail = Resource<Event>()
  @State private var board = Scoreboard()
  @State private var version = -1
  @State private var subscription: Bool?
  @State private var failed = false
  @State private var part = "matches"
  @State private var refresh = 0

  var body: some View {
    Page(width: 720) {
      if let event = detail.value {
        if event.posterUrl != nil || event.catalog?.thumbnailUrl != nil {
          EventCover(event: event)
        } else {
          LiveBadge(title: event.badge, active: event.isLive)
        }
        VStack(alignment: .leading, spacing: 8) {
          Text(event.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
          Text(event.details).font(.callout).foregroundStyle(Color.muted)
          if let address = event.address?.nonEmpty {
            Label(address, systemImage: "mappin.and.ellipse").font(.subheadline)
          }
          if let from = event.birthYearFrom, let to = event.birthYearTo {
            Text("\(String(from))–\(String(to)) г. р.").font(.subheadline).foregroundStyle(Color.muted)
          }
        }
        if event.isLocal {
          actions(event)
          if !event.venues.isEmpty { venues(event) }
          if let partner = event.partner, let link = API.media(partner.link) {
            Link(partner.text, destination: link).buttonStyle(TextAction())
          }
          ChoiceBar(choices: [("matches", "Схватки"), ("schedule", "Расписание"), ("results", "Результаты"),
                              ("recordings", "Записи"), ("participants", "Участники")], selection: $part)
          if part == "participants" {
            AthleteList(eventID: event.id, filters: CatalogQuery(kind: .athletes))
          } else {
            EventBouts(event: event, board: board, part: part, refresh: refresh)
          }
        } else if let catalog = event.catalog {
          InternationalResults(event: event, catalog: catalog)
        }
        if let message = detail.error { RetryNotice(message: message) { await load(force: true) } }
      } else if let message = detail.error {
        RetryNotice(message: message) { await load(force: true) }
      } else {
        LoadingIndicator()
      }
    }
    .task(id: "\(phase == .active)/\(viewer.subscriptionsChanged)/\(board.statusChanges)") {
      guard phase == .active else { return }
      await load(force: version != viewer.subscriptionsChanged || board.statusChanges > 0)
      while !Task.isCancelled, detail.value?.isLive == true {
        try? await Task.sleep(for: .seconds(20))
        if !Task.isCancelled { await load(force: true) }
      }
    }
    .task(id: phase == .active && detail.value?.isLive == true && detail.value?.isLocal == true) {
      if phase == .active && detail.value?.isLive == true && detail.value?.isLocal == true {
        await board.watch(id)
      }
    }
    .refreshable {
      await load(force: true)
      refresh += 1
    }
  }

  @ViewBuilder private func actions(_ event: Event) -> some View {
    let subscribed = subscription ?? event.subscribed
    AdaptiveRow {
      if event.catalog?.boutCount != 0 {
        Button("Смотреть схватки", systemImage: "play.fill") {
          viewer.open(.feed(eventID: id))
        }
        .buttonStyle(PrimaryButton()).accessibilityIdentifier("openTournament")
      }
      if event.status != "finished" || subscribed {
        Button(subscribed ? "Отписаться" : "Подписаться", systemImage: subscribed ? "bell.fill" : "bell") {
          if account.profileID == nil { viewer.open(.profile) }
          else { Task { await subscribe(event, current: subscribed) } }
        }
        .buttonStyle(PrimaryButton(outlined: true)).disabled(account.busy)
        .accessibilityIdentifier("subscribe")
      }
    }
    if failed { Text("Не удалось изменить подписку").foregroundStyle(Color.liveRed).font(.subheadline) }
  }

  @ViewBuilder private func venues(_ event: Event) -> some View {
    SectionTitle("Ковры", action: event.venues.contains(where: { $0.video != nil }) ? "Мультивью" : nil) {
      viewer.watch(event)
    }
    VStack(spacing: 0) {
      ForEach(event.venues) { venue in
        let live = venue.liveBout
        let score = live.flatMap { board.scores[$0.id] }
        HStack(spacing: 10) {
          Button {
            if let live { viewer.open(.feed(eventID: id, boutID: live.id)) }
            else if venue.video != nil { viewer.watch(event, venue: venue.number) }
          } label: {
            VStack(alignment: .leading, spacing: 3) {
              Text(venue.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.muted)
              if let live {
                MatchSummary(red: live.redAthlete?.lastName, blue: live.blueAthlete?.lastName,
                             redScore: score?.redScore ?? live.redScore, blueScore: score?.blueScore ?? live.blueScore)
              } else {
                Text(venue.video == nil ? "Нет активной схватки" : "Смотреть эфир").font(.callout)
              }
            }
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .disabled(live == nil && venue.video == nil)
          if venue.video != nil {
            Button { viewer.watch(event, venue: venue.number) } label: {
              Image(systemName: "play.circle.fill").font(.title).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Смотреть \(venue.title)").accessibilityIdentifier("watchVenue-\(venue.number)")
          }
        }
        .padding(.vertical, 8)
        if venue.id != event.venues.last?.id { Divider() }
      }
    }
    .padding(.horizontal, 12).background(Color.panel, in: .rect(cornerRadius: Layout.radius))
  }

  private func load(force: Bool) async {
    let revision = viewer.subscriptionsChanged
    await detail.load(force: force) { try await API().event(id, access: account.personalizedAccess()) }
    if !Task.isCancelled, detail.error == nil {
      version = revision
      subscription = nil
    }
  }

  private func subscribe(_ event: Event, current: Bool) async {
    struct Result: Decodable { let subscribed: Bool }
    failed = false
    do {
      let result: Result = try await account.viewerRequest("\(event.path)/subscription", method: current ? "DELETE" : "PUT")
      subscription = result.subscribed
      viewer.subscriptionsChanged += 1
    } catch { failed = true }
  }
}

struct MatchSummary: View {
  let red: String?
  let blue: String?
  var redScore: Int?
  var blueScore: Int?

  var body: some View {
    HStack(spacing: 8) {
      Text(red?.nonEmpty ?? "—").foregroundStyle(Color.liveRed)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let redScore, let blueScore {
        Text("\(redScore) : \(blueScore)").monospacedDigit().fixedSize()
      } else {
        Text("—").foregroundStyle(Color.muted)
      }
      Text(blue?.nonEmpty ?? "—").foregroundStyle(Color.blueCorner)
        .frame(maxWidth: .infinity, alignment: .trailing).multilineTextAlignment(.trailing)
    }
    .font(.subheadline.bold()).accessibilityElement(children: .combine)
  }
}

private struct EventBouts: View {
  let event: Event
  let board: Scoreboard
  let part: String
  let refresh: Int
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @State private var pager = CardPager<Bout>()
  @State private var loaded: String?
  @State private var mat: Int?
  @State private var weight = ""
  @State private var options = BoutOptions()
  @State private var revision: String?
  @State private var loadedOptions = false
  private var request: String { "\(key)/\(refresh)/\(board.statusChanges)" }

  private var key: String { "\(part)/\(mat ?? 0)/\(weight)" }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack {
        if event.venues.count > 1 {
          Picker("Ковёр", selection: $mat) {
            Text("Все ковры").tag(Int?.none)
            ForEach(event.venues) { Text($0.title).tag(Optional($0.number)) }
          }
          .frame(minHeight: 44)
        }
        if !options.weightClasses.isEmpty {
          Picker("Вес", selection: $weight) {
            Text("Все веса").tag("")
            ForEach(options.weightClasses, id: \.self) { Text($0).tag($0) }
          }
          .frame(minHeight: 44)
        }
      }
      if pager.items.isEmpty && !pager.initial && !pager.failed && !pager.loading {
        Text(part == "recordings" ? "Записей пока нет" : "В этом разделе пока нет схваток").foregroundStyle(Color.muted)
      }
      LazyVStack(alignment: .leading, spacing: 14) {
        ForEach(pager.items) { item in
          let bout = item.updating(board.scores[item.id])
          Button { viewer.open(.feed(eventID: event.id, boutID: item.id)) } label: {
            VStack(alignment: .leading, spacing: 6) {
              HStack {
                Text(summary(["Ковёр \(bout.venueNumber)", bout.weightClass,
                              Date.server(bout.scheduledAt)?.formatted(.dateTime.hour().minute().locale(Locale(identifier: "ru_RU")))]))
                  .font(.footnote).foregroundStyle(Color.muted)
                Spacer()
                if bout.status == "live" { LiveBadge() }
                else if bout.recording != nil { Label("Запись", systemImage: "play.fill").font(.caption.bold()).foregroundStyle(Color.copper) }
              }
              let waiting = bout.status == "waiting"
              MatchSummary(red: bout.redAthlete?.name ?? bout.redLabel, blue: bout.blueAthlete?.name ?? bout.blueLabel,
                           redScore: waiting ? nil : bout.redScore, blueScore: waiting ? nil : bout.blueScore)
              if let winner = bout.winner {
                let name = winner == "red" ? bout.redAthlete?.name : bout.blueAthlete?.name
                Label(summary([name ?? "Победитель", bout.victoryMethod]), systemImage: "trophy")
                  .font(.footnote).foregroundStyle(Color.muted)
              }
            }
            .multilineTextAlignment(.leading).frame(minHeight: 44).contentShape(Rectangle())
          }
          .buttonStyle(.plain).accessibilityIdentifier("bout-\(item.id)")
          .separatedRow(spacing: 14)
        }
      }
      PageEnd(pager: pager, load: load)
    }
    .task {
      if !loadedOptions, let values: BoutOptions = try? await API().request("\(event.path)/bout-filters") {
        options = values
        loadedOptions = true
      }
    }
    .task(id: request) {
      guard revision != request || (pager.stale && pager.pages <= 1) else { return }
      await load(false)
    }
  }

  private func load(_ more: Bool) async {
    let requested = key
    let change = request
    await pager.load(more: more, keep: requested == loaded) { cursor in
      var query = [URLQueryItem(name: "section", value: part)]
      query.add("venueNumber", mat.map(String.init))
      query.add("weightClass", weight)
      query.add("cursor", cursor)
      return try await API().request("\(event.path)/bouts", access: account.personalizedAccess(), query: query)
    }
    if !Task.isCancelled && key == requested && !pager.failed {
      loaded = requested
      revision = change
    }
  }
}
