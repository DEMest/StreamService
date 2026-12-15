import SwiftUI

struct BroadcastView: View {
  @Environment(Viewer.self) private var viewer
  @Environment(\.verticalSizeClass) private var vertical
  @State private var board = Scoreboard()
  @State private var events: [Event] = []
  @State private var loaded = false
  @State private var listFailed = false
  @State private var detailFailed = false
  @State private var request = 0
  @State private var expanded = false
  @State private var sound = false

  private var landscape: Bool { vertical == .compact }

  var body: some View {
    if viewer.tab == .live {
      VStack(spacing: landscape ? 4 : 16) {
        if let event = viewer.broadcast {
          let selected = event.venues.first { $0.number == viewer.selectedVenue }
          if expanded, let selected {
            detail(event, selected)
          } else {
            picker(event)
            if event.venues.isEmpty {
              ContentUnavailableView("Ковры ещё не добавлены", systemImage: "square.grid.2x2")
            } else {
              grid(event, selected)
            }
          }
        } else if !loaded {
          ProgressView().frame(maxHeight: .infinity)
        } else if !listFailed {
          ContentUnavailableView("Сейчас эфиров нет", systemImage: "dot.radiowaves.left.and.right")
          Button("Обновить") { request += 1 }
        }
        if listFailed || detailFailed {
          Button("Не удалось обновить эфир. Повторить") { request += 1 }
            .font(.subheadline)
        }
      }
      .padding(landscape ? 2 : 16)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color.ink)
      .toolbar(landscape ? .hidden : .visible, for: .tabBar)
      .task(id: request) { await loadEvents() }
      .task(id: viewer.broadcast?.id) {
        if let event = viewer.broadcast { await board.watch(event.id) }
      }
      .task(id: "\(viewer.broadcast?.id ?? "")/\(board.statusChanges)/\(request)") {
        if let event = viewer.broadcast { await watchVenues(event) }
      }
      .onChange(of: viewer.broadcast?.id) { resetSelection() }
      .onDisappear { if viewer.tab != .live { resetSelection() } }
    } else {
      Color.ink
    }
  }

  private func resetSelection() {
    expanded = false
    sound = false
    detailFailed = false
  }

  private func picker(_ event: Event) -> some View {
    HStack {
      if landscape {
        Button("Лента", systemImage: "chevron.left") { viewer.tab = .feed }
        if event.venues.contains(where: { $0.number == viewer.selectedVenue && $0.video != nil }) {
          volume.labelStyle(.iconOnly)
        }
      } else {
        Text("Эфир").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
      }
      Spacer()
      Menu {
        ForEach(events) { item in
          Button(item.title) { if item.id != event.id { viewer.watch(item) } }
        }
      } label: {
        HStack(spacing: 6) {
          Text(event.title).lineLimit(1)
          if events.count > 1 { Image(systemName: "chevron.down") }
        }
      }
      .disabled(events.count < 2)
      .accessibilityIdentifier("broadcastEvents")
    }
    .font(.subheadline.bold())
  }

  private func grid(_ event: Event, _ selected: Venue?) -> some View {
    GeometryReader { proxy in
      ScrollViewReader { reader in
        ScrollView {
          let columns = event.venues.count == 1 ? 1 : 2
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: columns), spacing: 8) {
            ForEach(event.venues) { venue in
              let active = venue.number == selected?.number
              Button {
                if active {
                  expanded = true
                } else {
                  viewer.selectedVenue = venue.number
                  sound = true
                }
              } label: {
                tile(venue, active)
                  .frame(height: landscape ? (proxy.size.height - 8) / (event.venues.count > 2 ? 2 : 1) : nil)
                  .clipShape(.rect(cornerRadius: 12))
                  .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(active ? Color.gold : .clear, lineWidth: 2) }
              }
              .buttonStyle(.plain)
              .accessibilityIdentifier("venue-\(venue.number)")
              .accessibilityAddTraits(active ? .isSelected : [])
              .accessibilityHint(active ? "Развернуть ковёр" : "Выбрать ковёр")
              .id(venue.number)
            }
          }
          if !landscape, let selected {
            panel(event, selected).padding(.top, 12)
          }
        }
        .onAppear { if let selected { reader.scrollTo(selected.number, anchor: .center) } }
      }
    }
  }

  private func tile(_ venue: Venue, _ active: Bool) -> some View {
    let audible = active && sound && venue.video != nil
    return ZStack {
      if let video = venue.video {
        MatchPlayer(video: video, live: true, compact: true, sound: .constant(audible))
          .aspectRatio(16 / 9, contentMode: .fit)
      } else {
        Color.black.aspectRatio(16 / 9, contentMode: .fit)
          .overlay { Text(venue.liveBout == nil ? "Ожидание" : "Табло").foregroundStyle(.secondary) }
      }
    }
    .padding(.vertical, landscape ? 0 : 32)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color.panel)
    .overlay(alignment: .top) {
      HStack {
        Text("Ковёр \(venue.number)")
        Spacer()
        if venue.video != nil { Image(systemName: audible ? "speaker.wave.2.fill" : "speaker.slash.fill") }
      }
      .foregroundStyle(active ? Color.gold : .white)
      .padding(.horizontal, 10).frame(height: 32)
      .background(.black.opacity(landscape ? 0.6 : 0))
    }
    .overlay(alignment: .bottom) {
      score(venue).padding(.horizontal, 8).frame(maxWidth: .infinity).frame(height: 32)
        .background(.black.opacity(landscape ? 0.6 : 0))
    }
    .font(.caption.bold())
    .contentShape(Rectangle())
  }

  private func detail(_ event: Event, _ venue: Venue) -> some View {
    VStack(spacing: 12) {
      HStack {
        Button("Все ковры", systemImage: "square.grid.2x2") { expanded = false }
          .accessibilityIdentifier("broadcastGrid")
        Spacer()
        Menu("Ковёр \(venue.number)") {
          ForEach(event.venues) { item in
            Button("Ковёр \(item.number)") { viewer.selectedVenue = item.number }
          }
        }
      }
      .font(.headline)
      if let video = venue.video {
        MatchPlayer(video: video, live: true, sound: $sound).aspectRatio(16 / 9, contentMode: .fit)
      }
      if !landscape || venue.video == nil {
        ScrollView { panel(event, venue) }
      } else {
        score(venue)
      }
    }
    .frame(maxWidth: 800, maxHeight: .infinity, alignment: .top)
  }

  private func panel(_ event: Event, _ venue: Venue) -> some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text("Ковёр \(venue.number)").font(.headline)
        Spacer()
        if venue.video == nil {
          Text("Табло").foregroundStyle(.secondary)
        } else if !expanded {
          volume
        }
      }
      score(venue).font(.title3.bold())
      Upcoming(event: event, venue: venue)
    }
    .padding(16).background(Color.panel, in: .rect(cornerRadius: 16))
  }

  private var volume: some View {
    Button(sound ? "Выключить звук" : "Включить звук",
           systemImage: sound ? "speaker.wave.2.fill" : "speaker.slash.fill") { sound.toggle() }
      .font(.subheadline)
      .accessibilityIdentifier("venueSound")
  }

  @ViewBuilder private func score(_ venue: Venue) -> some View {
    if let bout = venue.liveBout {
      let update = board.scores[bout.id]
      HStack(spacing: 4) {
        Text(bout.redAthlete?.lastName ?? "—").frame(maxWidth: .infinity, alignment: .leading)
        Text("\(update?.redScore ?? bout.redScore)").foregroundStyle(.red)
        Text(":")
        Text("\(update?.blueScore ?? bout.blueScore)").foregroundStyle(.cyan)
        Text(bout.blueAthlete?.lastName ?? "—").frame(maxWidth: .infinity, alignment: .trailing)
      }
      .lineLimit(1).minimumScaleFactor(0.7).monospacedDigit()
    } else {
      Text("Ожидание схватки").foregroundStyle(.secondary)
    }
  }

  private func loadEvents() async {
    while !Task.isCancelled {
      do {
        var items: [Event] = []
        var cursor: String?
        repeat {
          var query = [URLQueryItem(name: "mode", value: "live"), URLQueryItem(name: "limit", value: "100")]
          if let cursor { query.append(.init(name: "cursor", value: cursor)) }
          let page: PageResult<Event> = try await API().request("public/events", query: query)
          try Task.checkCancellation()
          items += page.items
          cursor = page.nextCursor
        } while cursor != nil
        events = items
        if !items.contains(where: { $0.id == viewer.broadcast?.id }) {
          viewer.selectedVenue = nil
          viewer.broadcast = items.first
        }
        listFailed = false
      } catch {
        if Task.isCancelled { return }
        listFailed = true
      }
      loaded = true
      try? await Task.sleep(for: .seconds(30))
    }
  }

  private func watchVenues(_ event: Event) async {
    // В списке турниров нет HLS. Состав ковров может измениться и без сообщения табло.
    while !Task.isCancelled {
      do {
        let current: Event = try await API().request(event.path)
        guard !Task.isCancelled, viewer.broadcast?.id == current.id else { return }
        if !current.isLive {
          viewer.broadcast = nil
          viewer.selectedVenue = nil
          request += 1
          return
        }
        viewer.broadcast = current
        if !current.venues.contains(where: { $0.number == viewer.selectedVenue }) {
          viewer.selectedVenue = nil
          resetSelection()
        }
        detailFailed = false
      } catch {
        if Task.isCancelled { return }
        detailFailed = true
      }
      try? await Task.sleep(for: .seconds(12))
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
        var query = [URLQueryItem(name: "venueNumber", value: String(venue.number)), .init(name: "limit", value: "100")]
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
