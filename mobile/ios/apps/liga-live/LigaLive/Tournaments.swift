import SwiftUI

struct Tournaments: View {
  @Environment(AccountSession.self) private var account
  @Environment(Viewer.self) private var viewer
  @Environment(\.scenePhase) private var phase
  @State private var pager = CardPager<Event>()
  @State private var filters = FeedFilters()
  @State private var options = FeedOptions()
  @State private var editing = false
  @State private var upcoming = false
  @State private var global = false
  @State private var board = Scoreboard()
  @State private var loaded: FeedFilters?
  @State private var subscriptionVersion = 0

  var body: some View {
    VStack(spacing: 0) {
      if let event = viewer.tournament {
        BoutFeed(event: event, initial: filters, options: options) { viewer.tournament = nil }
          .id(event.id)
      } else if global {
        BoutFeed(event: nil, initial: FeedFilters(), options: options) { global = false }
      } else {
        home
      }
      if let event = viewer.broadcast, viewer.tab == .feed {
        ReturnToLive(event: event)
      }
    }
    .background(Color.ink)
    .task {
      if let remote: FeedOptions = try? await API().request("public/bouts/filters") {
        options = remote
      }
    }
  }

  @ViewBuilder private var home: some View {
    VStack(spacing: 12) {
      HStack(spacing: 8) {
        Capsule().fill(Color.gold).frame(width: 24, height: 7)
        Text("ЛИГА ЛАЙВ").font(.caption.bold()).tracking(1.2)
        #if DEMO
        Text("ДЕМО").font(.caption2.bold()).foregroundStyle(Color.gold)
        #endif
        Spacer()
        Button("Все схватки", systemImage: "rectangle.stack") { global = true }
          .font(.subheadline.weight(.semibold))
      }
      Picker("Турниры", selection: $filters.archive) {
        Text("В эфире").tag(false)
        Text("Архив").tag(true)
      }
      .pickerStyle(.segmented)
      HStack {
        SearchBox(label: "Турнир или город", text: $filters.query)
        FilterButton(active: filters.hasSelection) { editing = true }
      }
      .gesture(DragGesture(minimumDistance: 48).onEnded {
        if abs($0.translation.width) > abs($0.translation.height) { editing = true }
      })
      if upcoming && !pager.items.isEmpty {
        Text("Сейчас эфиров нет · Скоро").font(.footnote.weight(.semibold))
      }
    }
    .padding(.horizontal, 18).padding(.top, 6)
    .frame(maxWidth: 620)
    .sheet(isPresented: $editing) { FilterSheet(filters: $filters, mode: .event, options: options) }
    .task(id: filters) {
      guard loaded != filters || pager.items.isEmpty || subscriptionVersion != viewer.subscriptionsChanged else { return }
      if loaded?.query != filters.query, loaded != nil { try? await Task.sleep(for: .milliseconds(350)) }
      if !Task.isCancelled { await load(false) }
    }

    CardPages(pager: pager, empty: filters != FeedFilters() ? "Турниров не найдено" : "Сейчас эфиров нет",
              load: load) { event, selected in
      TournamentCard(event: event, board: board) { subscribed in
        if let index = pager.items.firstIndex(where: { $0.id == event.id }) {
          pager.items[index].subscribed = subscribed
        }
        Task { await load(false) }
      }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }
    .task(id: liveID) { if let liveID { await board.watch(liveID) } }
    .task(id: "\(liveID ?? "")-\(board.statusChanges)") {
      guard let id = liveID,
            let refreshed: Event = try? await API().request("public/events/\(id)", access: account.personalizedAccess()),
            !Task.isCancelled, let index = pager.items.firstIndex(where: { $0.id == id }) else { return }
      if refreshed.isLive {
        pager.items[index] = refreshed
      } else {
        await load(false)
      }
    }
  }

  private var liveID: String? {
    guard viewer.tab == .feed, phase == .active, let event = pager.current, event.isLive else { return nil }
    return event.id
  }

  private func load(_ more: Bool) async {
    let requested = filters
    let version = viewer.subscriptionsChanged
    await pager.load(more: more, keep: requested == loaded) { cursor in
      func fetch(_ mode: String) async throws -> PageResult<Event> {
        var query = requested.eventQuery
        query.add("mode", mode)
        query.add("cursor", cursor)
        return try await API().request("public/events", access: account.personalizedAccess(), query: query)
      }
      var soon = more && upcoming
      var page = try await fetch(soon ? "upcoming" : requested.archive ? "archive" : "live")
      if !more && !requested.archive && page.items.isEmpty {
        soon = true
        page = try await fetch("upcoming")
      }
      if !Task.isCancelled && filters == requested {
        upcoming = soon
        loaded = requested
        subscriptionVersion = version
        options.include(page.items)
      }
      return page
    }
  }
}

private struct TournamentCard: View {
  let event: Event
  let board: Scoreboard
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  let onSubscribe: (Bool) -> Void
  @State private var failed = false

  var body: some View {
    GeometryReader { area in
      VStack(spacing: 12) {
        ScrollView {
          VStack(alignment: .leading, spacing: 16) {
            poster(height: min(250, max(138, area.size.height * 0.39)))
            VStack(alignment: .leading, spacing: 12) {
              Label([event.city, event.dates].compactMap { $0 }.joined(separator: " · "), systemImage: "calendar")
                .font(.subheadline.weight(.medium))
              HStack {
                Text(event.level == "international" ? "Международный" : event.level == "regional" ? "Региональный" : "Местный")
                if let from = event.birthYearFrom, let to = event.birthYearTo {
                  Text("·  \(String(from))–\(String(to)) г. р.")
                }
              }
              .font(.footnote).foregroundStyle(.secondary)
              if !event.venues.isEmpty {
                Divider()
                ForEach(event.venues) { venue in
                  if let bout = venue.liveBout {
                    let score = board.scores[bout.id]
                    HStack(spacing: 8) {
                      Text("К\(venue.number)").font(.caption.bold()).foregroundStyle(.secondary)
                      Text(bout.redAthlete?.lastName ?? "—").frame(maxWidth: .infinity, alignment: .trailing)
                      Text("\(score?.redScore ?? bout.redScore) : \(score?.blueScore ?? bout.blueScore)")
                        .font(.headline.monospacedDigit()).foregroundStyle(Color.gold).frame(minWidth: 62)
                      Text(bout.blueAthlete?.lastName ?? "—").frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .font(.subheadline.weight(.medium)).lineLimit(1).minimumScaleFactor(0.75)
                  }
                }
              }
            }
            .padding(.horizontal, 16)
          }
          .contentShape(Rectangle())
          .onTapGesture { viewer.tournament = event }
        }
        .scrollBounceBehavior(.basedOnSize)
        if failed { Text("Не удалось изменить подписку").font(.footnote).foregroundStyle(.red) }
        HStack {
          Button("Смотреть турнир") { viewer.tournament = event }
            .buttonStyle(PrimaryButton()).accessibilityIdentifier("openTournament")
          if event.status != "finished" {
            Button {
              if account.profileID == nil { viewer.tab = .profile }
              else { Task { await subscribe() } }
            } label: {
              Image(systemName: event.subscribed ? "bell.fill" : "bell")
                .font(.title3).frame(width: 50, height: 50).background(.white.opacity(0.08), in: Circle())
            }
            .accessibilityLabel(event.subscribed ? "Отписаться" : "Подписаться")
            .disabled(account.busy)
          }
        }
        .padding(.horizontal, 14).padding(.bottom, 14)
      }
      .frame(height: area.size.height)
      .background(Color.panel, in: RoundedRectangle(cornerRadius: 22))
      .clipShape(RoundedRectangle(cornerRadius: 22))
    }
  }

  private func subscribe() async {
    struct Result: Decodable { let subscribed: Bool }
    failed = false
    do {
      let result: Result = try await account.viewerRequest("\(event.path)/subscription", method: event.subscribed ? "DELETE" : "PUT")
      viewer.subscriptionsChanged += 1
      onSubscribe(result.subscribed)
    } catch { failed = true }
  }

  private func poster(height: CGFloat) -> some View {
    ZStack(alignment: .bottomLeading) {
      LinearGradient(colors: [Color(red: 0.16, green: 0.21, blue: 0.29), .ink],
                     startPoint: .topTrailing, endPoint: .bottomLeading)
        .overlay(alignment: .topTrailing) {
          ZStack {
            Circle().stroke(Color.gold.opacity(0.20), lineWidth: 24)
            Circle().stroke(Color.gold.opacity(0.24), lineWidth: 2).padding(28)
            Circle().stroke(Color.gold.opacity(0.4), lineWidth: 2).padding(height * 0.46)
          }
          .frame(width: height * 1.24, height: height * 1.24)
          .offset(x: height * 0.28, y: -height * 0.24)
        }
        .overlay {
          if let url = API.media(event.posterUrl) {
            AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { EmptyView() }
          }
        }
        .clipped()
      LinearGradient(colors: [.black.opacity(0.12), .black.opacity(0.83)], startPoint: .top, endPoint: .bottom)
      VStack(alignment: .leading, spacing: 6) {
        if event.isLive {
          Text("●  LIVE").font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
            .background(Color.red, in: Capsule())
        }
        Spacer(minLength: 0)
        Text(event.sport).font(.subheadline.bold()).foregroundStyle(Color.gold)
        Text(event.title).font(.largeTitle.bold()).lineLimit(3).minimumScaleFactor(0.65)
      }
      .padding(18)
    }
    .frame(height: height)
  }
}

private struct ReturnToLive: View {
  let event: Event
  @Environment(Viewer.self) private var viewer

  var body: some View {
    let venue = event.venues.first { $0.number == viewer.selectedVenue } ?? event.venues.first
    HStack {
      Button {
        viewer.tab = .live
      } label: {
        HStack {
          if let video = venue?.video {
            MatchPlayer(video: video, live: true, compact: true)
              .frame(width: 72, height: 41).clipShape(.rect(cornerRadius: 7)).allowsHitTesting(false)
          }
          VStack(alignment: .leading) {
            Text("Вернуться в эфир").font(.subheadline.bold())
            Text(event.title).font(.caption).lineLimit(1).foregroundStyle(.secondary)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
      }
      .accessibilityLabel("Вернуться в эфир")
      Button("Закрыть эфир", systemImage: "xmark") {
        viewer.broadcast = nil
        viewer.selectedVenue = nil
      }
      .labelStyle(.iconOnly).frame(width: 44, height: 44)
    }
    .padding(.horizontal, 18).padding(.bottom, 4)
  }
}
