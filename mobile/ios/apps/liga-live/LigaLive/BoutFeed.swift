import SwiftUI

struct FeedDestination: View {
  let eventID: String?
  let boutID: String?
  let recordings: Bool
  @State private var detail = Resource<Event>()
  @State private var options = FeedOptions()
  @Environment(AccountSession.self) private var account

  var body: some View {
    Group {
      if let event = detail.value {
        BoutFeed(event: event, options: options, initialID: boutID, recordings: recordings)
      } else if eventID == nil {
        BoutFeed(event: nil, options: options)
      } else if let error = detail.error {
        RetryNotice(message: error, retry: load).padding()
      } else { LoadingIndicator() }
    }
    .navigationTitle(detail.value?.title ?? (eventID == nil ? "Все схватки" : "Схватки"))
    .task { if detail.value == nil { await load() } }
  }

  private func load() async {
    if let eventID {
      await detail.load { try await API().event(eventID, access: account.personalizedAccess()) }
      if let event = detail.value { options.include([event]) }
    } else if options.sports.isEmpty,
              let events: PageResult<Event> = try? await API().request("public/events", query: [.init(name: "limit", value: "100")]) {
      options.include(events.items)
    }
  }
}

struct BoutFeed: View {
  let event: Event?
  let options: FeedOptions
  var initialID: String? = nil
  var recordings = false
  @Environment(\.viewerTab) private var tab
  @Environment(AccountSession.self) private var account
  @Environment(Viewer.self) private var viewer
  @Environment(\.scenePhase) private var phase
  @FocusState private var searching: Bool
  @State private var pager = CardPager<Bout>()
  @State private var board = Scoreboard()
  @State private var filters = FeedFilters()
  @State private var boutOptions = BoutOptions()
  @State private var suggestions: [Athlete] = []
  @State private var detail: Event?
  @State private var detailFailed = false
  @State private var editing = false
  @State private var sound = false
  @State private var fallback: TournamentCursor?
  @State private var loaded: FeedFilters?

  private var currentID: String? { event?.id ?? pager.current?.eventId }
  private var currentEvent: Event? { detail?.id == currentID ? detail : event }
  private var liveBoutID: String? {
    guard let current = pager.current else { return nil }
    let bout = current.updating(board.scores[current.id])
    return bout.status == "live" && bout.video != nil ? bout.id : nil
  }

  private var watching: String? {
    guard phase == .active, viewer.tab == tab, currentEvent?.status != "finished" else { return nil }
    return currentID
  }

  var body: some View {
    VStack(spacing: 8) {
      controls
      CardPages(pager: pager, empty: "Схваток не найдено", load: load) { original, selected in
        if let source = currentEvent, source.id == (event?.id ?? original.eventId) {
          BoutCard(event: source, bout: original.updating(board.scores[original.id]),
                   receivedAt: board.scores[original.id]?.receivedAt,
                   active: selected && viewer.tab == tab, sound: $sound) { liked, count in
            if let index = pager.items.firstIndex(where: { $0.id == original.id }) {
              pager.items[index].liked = liked
              pager.items[index].likeCount = count
            }
          }
        } else if detailFailed {
          Button("Повторить") { Task { await loadDetail() } }.buttonStyle(TextAction())
        } else { ProgressView() }
      }
    }
    .toolbar {
      if let source = currentEvent, source.isLive, source.venues.contains(where: { $0.video != nil }) {
        Button("Мультивью", systemImage: "square.grid.2x2") { viewer.watch(source) }
          .accessibilityLabel("Мультивью")
      }
    }
    .sheet(isPresented: $editing) {
      FilterSheet(filters: $filters, mode: event == nil ? .global : .bouts, options: options,
                  bouts: boutOptions, venues: currentEvent?.venues ?? [])
    }
    .task(id: filters) {
      guard loaded != filters || pager.items.isEmpty else { return }
      if loaded != nil { try? await Task.sleep(for: .milliseconds(350)) }
      if !Task.isCancelled { await load(false) }
    }
    .task(id: currentID) { if event == nil { await loadDetail() } }
    .task {
      if let event, let values: BoutOptions = try? await API().request("\(event.path)/bout-filters") {
        boutOptions = values
      }
    }
    .onChange(of: liveBoutID) { rememberLive() }
    .onChange(of: currentEvent?.id) { rememberLive() }
    .onAppear { rememberLive() }
    .task(id: watching) { if let watching { await board.watch(watching) } }
    .task(id: board.statusChanges) {
      if board.statusChanges > 0 { await load(false) }
    }
    .onChange(of: account.profileID) {
      for index in pager.items.indices { pager.items[index].liked = false }
      Task { await load(false) }
    }
    .task(id: filters) { await suggest() }
    .task(id: watching) {
      // Видео может появиться позже табло, когда начнётся передача с камеры.
      guard watching != nil else { return }
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(12))
        guard !Task.isCancelled, let bout = pager.current, !pager.loading else { continue }
        if bout.status == "live", bout.video == nil { await load(false) }
      }
    }
  }

  private func rememberLive() {
    guard viewer.tab == tab, let route = viewer.paths[tab]?.last, case .feed = route else { return }
    if let liveBoutID, let currentID {
      viewer.currentLive = .init(tab: tab, route: route, title: currentEvent?.title ?? "Схватка",
                                 resumeRoute: .feed(eventID: currentID, boutID: liveBoutID))
    } else if viewer.currentLive?.route == route && viewer.currentLive?.tab == tab && !pager.loading {
      viewer.currentLive = nil
    }
  }

  private var controls: some View {
    VStack(spacing: 8) {
      HStack {
        if event != nil {
          SearchBox(label: "Фамилия спортсмена", text: $filters.surname)
            .focused($searching)
            .onChange(of: filters.surname) {
              if filters.athlete?.lastName != filters.surname { filters.athlete = nil }
            }
        } else {
          SearchBox(label: "Турнир, спортсмен или школа", text: $filters.query)
        }
        FilterButton(active: filters.hasSelection) { searching = false; editing = true }
      }
      if searching, !suggestions.isEmpty {
        ScrollView(.horizontal) {
          HStack {
            ForEach(suggestions) { athlete in
              Button {
                filters.athlete = athlete
                filters.surname = athlete.lastName
                searching = false
              } label: {
                Text([athlete.lastName, athlete.firstName, athlete.school].compactMap { $0 }.joined(separator: " "))
                  .font(.footnote.bold()).padding(.horizontal, 12)
              }
              .buttonStyle(TextAction()).background(Color.panel, in: Capsule())
            }
          }
        }
        .scrollIndicators(.hidden)
      }
    }
    .padding(.horizontal, 16).frame(maxWidth: 620)
  }

  private func suggest() async {
    suggestions = []
    guard let event, !filters.surname.isEmpty else { return }
    try? await Task.sleep(for: .milliseconds(240))
    guard !Task.isCancelled else { return }
    let query = filters.boutQuery.filter { $0.name != "athleteId" }
    let results: [Athlete]? = try? await API().request("\(event.path)/athlete-suggestions", query: query)
    if !Task.isCancelled { suggestions = results ?? [] }
  }

  private func loadDetail() async {
    guard let id = currentID else { return }
    detailFailed = false
    do {
      let value: Event = try await API().request("public/events/\(id)", access: account.personalizedAccess())
      if !Task.isCancelled, id == currentID { detail = value }
    } catch { if !Task.isCancelled { detailFailed = true } }
  }

  private func allBouts(filters: FeedFilters, cursor: String?) async throws -> PageResult<Bout> {
    let access = try await account.personalizedAccess()
    var source = cursor == nil ? TournamentCursor() : fallback ?? TournamentCursor()
    let page = try await source.next(filters, access: access)
    if !Task.isCancelled { fallback = source }
    return page
  }

  private func load(_ more: Bool) async {
    let requested = filters
    await pager.load(more: more, keep: loaded == requested) { cursor in
      let page: PageResult<Bout>
      var query = requested.boutQuery
      query.add("cursor", cursor)
      if let event {
        if recordings { query.add("section", "recordings") }
        if !requested.hasSelection { query.add("boutId", initialID) }
        page = try await API().request("\(event.path)/bouts", access: account.personalizedAccess(), query: query)
      } else {
        page = try await allBouts(filters: requested, cursor: cursor)
      }
      if !Task.isCancelled { loaded = requested }
      return page
    }
  }
}

// Для общей ленты идём по турнирам в порядке каталога, не загружая все записи сразу.
struct TournamentCursor {
  private var events: [Event] = []
  private var eventCursor: String?
  private var boutCursor: String?

  mutating func next(_ filters: FeedFilters, access: String?, api: API = API()) async throws -> PageResult<Bout> {
    repeat {
      try Task.checkCancellation()
      if events.isEmpty {
        var query = filters.eventQuery
        query.add("cursor", eventCursor)
        let page: PageResult<Event> = try await api.request("public/events", access: access, query: query)
        events = page.items.filter {
          (filters.sports.isEmpty || filters.sports.contains($0.sport))
            && (filters.regions.isEmpty || filters.regions.contains($0.regionCode ?? ""))
        }
        eventCursor = page.nextCursor
      }
      if let event = events.first {
        var query = [URLQueryItem(name: "limit", value: "100")]
        query.add("cursor", boutCursor)
        let page: PageResult<Bout> = try await api.request("\(event.path)/bouts", access: access, query: query)
        boutCursor = page.nextCursor
        if boutCursor == nil { events.removeFirst() }
        var bouts = page.items.filter { filters.matches($0, event: event) }
        for index in bouts.indices { bouts[index].eventId = event.id }
        if !bouts.isEmpty {
          return PageResult(items: bouts, nextCursor: boutCursor ?? events.first?.id ?? eventCursor)
        }
      }
    } while !events.isEmpty || eventCursor != nil
    return PageResult(items: [], nextCursor: nil)
  }
}
