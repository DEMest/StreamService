import SwiftUI

struct LiveList: View {
  @Environment(ViewerLibrary.self) private var library
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Page(title: "Эфир") {
      let streams = library.streams
      let events = library.liveEvents
      if !events.items.isEmpty {
        SectionTitle("Турниры в эфире")
        ForEach(events.items) { event in
          Shortcut(title: event.title, symbol: "square.grid.2x2", subtitle: "Мультивью · Ковров — \(event.venues.count)") {
            viewer.watch(event)
          }
        }
      }
      PageEnd(pager: events) { await library.eventsOnAir(account, more: $0, force: true) }
      if !streams.items.isEmpty {
        if !events.items.isEmpty { SectionTitle("Все трансляции") }
        CatalogGrid {
          ForEach(streams.items) { StreamCard(stream: $0, updatedAt: streams.updatedAt) }
        }
      }
      if streams.items.isEmpty && events.items.isEmpty && !streams.initial && !events.initial && !streams.failed && !events.failed {
        EmptyState(title: "Сейчас эфиров нет",
                   description: "Когда начнётся трансляция, она появится здесь автоматически.",
                   action: "Смотреть турниры") { viewer.root(.events) }
      }
      if !streams.initial || !events.initial {
        PageEnd(pager: streams) { await library.live(account, more: $0, force: true) }
      }
    }
    .task(id: "\(phase == .active)/\(viewer.subscriptionsChanged)") {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await load()
        try? await Task.sleep(for: .seconds(15))
      }
    }
    .refreshable { await load(force: true) }
  }

  private func load(force: Bool = false) async {
    async let streams: Void = library.live(account, force: force)
    await library.eventsOnAir(account, force: force)
    await streams
  }
}

struct BroadcastView: View {
  let id: String
  @Environment(\.viewerTab) private var tab
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @Environment(\.scenePhase) private var phase
  @State private var detail = Resource<Event>()
  @State private var board = Scoreboard()
  @State private var selectedVenue: Int?
  @State private var expanded: Bool
  @State private var sound = false
  @State private var page = 0

  init(id: String, venue: Int?) {
    self.id = id
    _selectedVenue = State(initialValue: venue)
    _expanded = State(initialValue: venue != nil)
  }

  var body: some View {
    Page(width: 880) {
      if let event = detail.value {
        let selected = event.venues.first { $0.number == selectedVenue }
        Text(event.title).font(.title3.bold()).accessibilityAddTraits(.isHeader)
        if event.status == "finished" {
          EmptyState(title: "Турнир завершён", action: "К результатам") { viewer.open(.event(event.id)) }
        } else if event.venues.isEmpty {
          EmptyState(title: "Ковры ещё не добавлены")
        } else {
          if expanded, let selected {
            player(event, venue: selected)
          } else {
            grid(event)
          }
          if let selected { panel(event, venue: selected) }
          else { Text("Выберите ковёр. Нажмите ещё раз, чтобы развернуть видео.").font(.callout).foregroundStyle(Color.muted) }
          Button("О турнире", systemImage: "calendar") { viewer.open(.event(event.id)) }.buttonStyle(TextAction())
        }
      } else if detail.error == nil {
        LoadingIndicator()
      }
      if let error = detail.error { RetryNotice(message: error, retry: refresh) }
    }
    .onChange(of: selectedVenue) { rememberSelection() }
    .onChange(of: expanded) { rememberSelection() }
    .task(id: phase) { if phase == .active { await board.watch(id) } }
    .task(id: "\(phase == .active)/\(board.statusChanges)") {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await refresh()
        if detail.value?.status == "finished" { return }
        try? await Task.sleep(for: .seconds(12))
      }
    }
    .refreshable { await refresh() }
    .sensoryFeedback(.selection, trigger: selectedVenue)
  }

  @ViewBuilder private func grid(_ event: Event) -> some View {
    let count = (event.venues.count + 3) / 4
    if count > 1 {
      HStack {
        Button("Назад") { page -= 1; selectedVenue = nil }.disabled(page == 0).buttonStyle(TextAction())
        Spacer()
        Text("\(page + 1) из \(count)").font(.subheadline)
        Spacer()
        Button("Далее") { page += 1; selectedVenue = nil }.disabled(page + 1 >= count).buttonStyle(TextAction())
      }
      .frame(minHeight: 44)
    }
    let columns = event.venues.count == 1 ? 1 : 2
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: columns), spacing: 10) {
      ForEach(event.venues.dropFirst(page * 4).prefix(4)) { venue in
        let active = venue.number == selectedVenue
        Button {
          if active { expanded = true }
          else { selectedVenue = venue.number; sound = true }
        } label: {
          tile(venue, active: active)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("venue-\(venue.number)")
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityHint(active ? "Развернуть ковёр" : "Выбрать ковёр")
      }
    }
  }

  private func tile(_ venue: Venue, active: Bool) -> some View {
    let audible = active && sound && venue.video != nil
    return VStack(spacing: 0) {
      HStack {
        Text(venue.title).lineLimit(1)
        Spacer()
        if venue.video != nil { Image(systemName: audible ? "speaker.wave.2.fill" : "speaker.slash.fill") }
      }
      .foregroundStyle(active ? Color.white : Color.ink)
      .padding(.horizontal, 10).frame(minHeight: 34)
      .background(active ? Color.copper : Color.panel)
      if let video = venue.video {
        MatchPlayer(video: video, live: true, compact: true, sound: .constant(audible))
          .aspectRatio(16 / 9, contentMode: .fit).allowsHitTesting(false)
      } else {
        Color.graphite.aspectRatio(16 / 9, contentMode: .fit)
          .overlay { Text(venue.liveBout == nil ? "Ожидание" : "Табло").foregroundStyle(.white) }
      }
      score(venue).lineLimit(1).minimumScaleFactor(0.7)
        .padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 36)
    }
    .font(.caption.bold())
    .background(Color.panel)
    .clipShape(.rect(cornerRadius: Layout.radius))
    .overlay { RoundedRectangle(cornerRadius: Layout.radius).strokeBorder(active ? Color.copper : .clear, lineWidth: 2) }
    .contentShape(Rectangle())
  }

  @ViewBuilder private func player(_ event: Event, venue: Venue) -> some View {
    HStack {
      Button("Все ковры", systemImage: "square.grid.2x2") { expanded = false }
        .accessibilityIdentifier("broadcastGrid").buttonStyle(TextAction())
      Spacer()
      Menu {
        ForEach(event.venues) { item in
          Button(item.title) { selectedVenue = item.number }
        }
      } label: {
        Label(venue.title, systemImage: "chevron.down")
          .labelStyle(.trailingIcon).lineLimit(2)
          .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
      }
      .accessibilityLabel("Выбрать ковёр").accessibilityValue(venue.title)
      .accessibilityIdentifier("switchMat")
    }
    .font(.subheadline.bold())
    if let video = venue.video {
      MatchPlayer(video: video, live: true, sound: $sound, scoreboard: venue.title)
        .aspectRatio(16 / 9, contentMode: .fit)
    }
  }

  private func panel(_ event: Event, venue: Venue) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text(venue.title).font(.headline)
        Spacer()
        if venue.video == nil {
          Text("Табло").foregroundStyle(Color.muted)
        } else if !expanded {
          Button(sound ? "Выключить звук" : "Включить звук",
                 systemImage: sound ? "speaker.wave.2.fill" : "speaker.slash.fill") { sound.toggle() }
            .font(.subheadline).buttonStyle(TextAction()).accessibilityIdentifier("venueSound")
        }
      }
      score(venue)
      if let live = venue.liveBout {
        Button("Открыть схватку") { viewer.open(.feed(eventID: id, boutID: live.id)) }
          .font(.subheadline.bold()).buttonStyle(TextAction())
      }
      if let channel = Channel.live(venue.video?.url) {
        ChannelChat(channel: channel) {
          detail.reset()
          Task { await refresh() }
        }
        .id(channel)
      }
      Upcoming(event: event, venue: venue)
    }
    .padding(14).background(Color.panel, in: .rect(cornerRadius: Layout.radius))
  }

  @ViewBuilder private func score(_ venue: Venue) -> some View {
    if let bout = venue.liveBout {
      let update = board.scores[bout.id]
      MatchSummary(red: bout.redAthlete?.lastName, blue: bout.blueAthlete?.lastName,
                   redScore: update?.redScore ?? bout.redScore, blueScore: update?.blueScore ?? bout.blueScore)
    } else {
      Text("Ожидание схватки").foregroundStyle(Color.muted)
    }
  }

  private func rememberSelection() {
    guard viewer.tab == tab, let route = viewer.paths[tab]?.last,
          case .multiview(id, _) = route, let event = detail.value, event.status != "finished" else { return }
    // При смене вкладки стек сохраняет сетку. После «Назад» возвращаемся к развёрнутому ковру.
    viewer.currentLive = .init(tab: tab, route: route, title: event.title,
                               resumeRoute: .multiview(id, venue: expanded ? selectedVenue : nil))
  }

  private func refresh() async {
    await detail.load(force: true) { try await API().event(id, access: account.personalizedAccess()) }
    guard !Task.isCancelled else { return }
    guard let event = detail.value, event.status != "finished" else {
      if case .multiview(id, _) = viewer.currentLive?.route, detail.value != nil { viewer.currentLive = nil }
      return
    }
    rememberSelection()
    page = min(page, max(0, (event.venues.count - 1) / 4))
    if let selected = selectedVenue {
      if let index = event.venues.firstIndex(where: { $0.number == selected }) { page = index / 4 }
      else { selectedVenue = nil; expanded = false }
    }
  }
}

private struct Upcoming: View {
  let event: Event
  let venue: Venue
  @State private var bouts: [Bout] = []

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !bouts.isEmpty {
        Divider()
        Text("Далее на ковре").font(.subheadline).foregroundStyle(.secondary)
        ForEach(bouts) { bout in
          HStack {
            Text("\(bout.redAthlete?.lastName ?? "—") — \(bout.blueAthlete?.lastName ?? "—")")
            Spacer()
            if let time = Date.server(bout.scheduledAt) { Text(time, style: .time).foregroundStyle(.secondary) }
          }
        }
      }
    }
    .task(id: "\(venue.id)/\(venue.liveBout?.id ?? "")") {
      bouts = []
      var waiting: [Bout] = []
      var cursor: String?
      repeat {
        var query = [URLQueryItem(name: "venueNumber", value: String(venue.number)),
                     .init(name: "section", value: "schedule"), .init(name: "limit", value: "10")]
        if let cursor { query.append(.init(name: "cursor", value: cursor)) }
        guard let page: PageResult<Bout> = try? await API().request("\(event.path)/bouts", query: query),
              !Task.isCancelled else { return }
        waiting += page.items.filter { $0.status == "waiting" }
        cursor = page.nextCursor
      } while waiting.count < 2 && cursor != nil
      bouts = Array(waiting.prefix(2))
    }
  }
}
