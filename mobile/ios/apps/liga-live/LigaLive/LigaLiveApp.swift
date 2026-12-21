import SwiftUI

enum Route: Hashable {
  case event(String)
  case feed(eventID: String?, boutID: String? = nil, recordings: Bool = false)
  case multiview(String, venue: Int? = nil)
  case channel(Channel, camera: Int = 1)
  case recording(ArchiveItem)
  case athlete(String)
  case organization(String)
  case profile, search, map, athletes, organizations, faq, documents, feedback
}

@MainActor @Observable
final class Viewer {
  enum Tab: Hashable { case home, events, live, archive, more }

  struct Live {
    let tab: Tab
    let route: Route
    let title: String
    var resumeRoute: Route?
  }

  var tab: Tab = .home
  var paths: [Tab: [Route]] = [:]
  var scrollToTop = 0
  var currentLive: Live?
  var subscriptionsChanged = 0

  func select(_ next: Tab) {
    if tab != next {
      tab = next
    } else if paths[tab]?.isEmpty == false {
      paths[tab] = []
    } else {
      scrollToTop += 1
    }
  }

  func root(_ next: Tab) {
    paths[next] = []
    tab = next
  }

  func open(_ route: Route) {
    guard paths[tab]?.last != route else { return }
    paths[tab, default: []].append(route)
  }

  func openChannel(_ channel: Channel) {
    open(channel.streamSlug.isEmpty ? .organization(channel.orgSlug) : .channel(channel))
  }

  func watch(_ event: Event, venue: Int? = nil) {
    let route = Route.multiview(event.id, venue: venue)
    open(route)
    currentLive = Live(tab: tab, route: route, title: event.title)
  }

  func resume(_ live: Live) {
    tab = live.tab
    if let index = paths[tab]?.lastIndex(of: live.route) {
      paths[tab]?.removeSubrange((index + 1)...)
    } else {
      let route = live.resumeRoute ?? live.route
      open(route)
      currentLive = Live(tab: tab, route: route, title: live.title)
    }
  }
}

private struct ViewerTabKey: EnvironmentKey {
  static let defaultValue = Viewer.Tab.home
}

extension EnvironmentValues {
  var viewerTab: Viewer.Tab {
    get { self[ViewerTabKey.self] }
    set { self[ViewerTabKey.self] = newValue }
  }
}

@main
struct LigaLiveApp: App {
  @State private var account = AccountSession()
  @State private var viewer = Viewer()
  @State private var library = ViewerLibrary()

  var body: some Scene {
    WindowGroup {
      TabView(selection: Binding(get: { viewer.tab }, set: viewer.select)) {
        ViewerStack(tab: .home) { Home() }
          .tabItem { Label("Главная", systemImage: "house") }.tag(Viewer.Tab.home)
        ViewerStack(tab: .events) { Tournaments() }
          .tabItem { Label("Турниры", systemImage: "calendar") }.tag(Viewer.Tab.events)
        ViewerStack(tab: .live) { LiveList() }
          .tabItem { Label("Эфир", systemImage: "dot.radiowaves.left.and.right") }.tag(Viewer.Tab.live)
        ViewerStack(tab: .archive) { ArchiveList() }
          .tabItem { Label("Архив", systemImage: "archivebox") }.tag(Viewer.Tab.archive)
        ViewerStack(tab: .more) { More() }
          .tabItem { Label("Ещё", systemImage: "ellipsis") }.tag(Viewer.Tab.more)
      }
      .environment(account)
      .environment(viewer)
      .environment(library)
      .environment(\.locale, Locale(identifier: "ru_RU"))
      .tint(.copper)
      .environment(\.colorScheme, .light)
      .preferredColorScheme(UIDevice.current.userInterfaceIdiom == .phone &&
                            viewer.paths[viewer.tab, default: []].isEmpty ? .dark : .light)
      .task { await account.restore() }
      .onChange(of: account.profileID) {
        viewer.subscriptionsChanged += 1
      }
      .onChange(of: viewer.subscriptionsChanged) { library.resetPersonalizedData() }
    }
  }
}

private struct ViewerStack<Root: View>: View {
  let tab: Viewer.Tab
  @ViewBuilder let root: () -> Root
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account

  var body: some View {
    NavigationStack(path: Binding(get: { viewer.paths[tab] ?? [] }, set: { viewer.paths[tab] = $0 })) {
      root()
        .safeAreaInset(edge: .top, spacing: 0) { Masthead() }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(for: Route.self) { route in
          destination(route)
            .navigationBarTitleDisplayMode(.inline)
        }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if let live = viewer.currentLive, viewer.paths[tab]?.last != live.route,
         viewer.paths[tab, default: []].isEmpty {
        ReturnToLive(live: live)
      }
    }
    .environment(\.viewerTab, tab)
    .foregroundStyle(Color.ink)
    .background(Color.white)
  }

  @ViewBuilder private func destination(_ route: Route) -> some View {
    switch route {
    case let .event(id): EventDetail(id: id).navigationTitle("Турнир")
    case let .feed(eventID, boutID, recordings):
      FeedDestination(eventID: eventID, boutID: boutID, recordings: recordings)
    case let .multiview(id, venue): BroadcastView(id: id, venue: venue).navigationTitle("Мультивью")
    case let .channel(channel, camera): ChannelView(channel: channel, camera: camera).navigationTitle("Трансляция")
    case let .recording(item): ReplayView(item: item).navigationTitle("Запись")
    case let .athlete(id): AthleteDetail(id: id).navigationTitle("Спортсмен")
    case let .organization(slug): OrganizationView(slug: slug).navigationTitle("Организация")
    case .profile: ProfileView(account: account).navigationTitle("Профиль")
    case .search: GlobalSearch().navigationTitle("Поиск")
    case .map: TournamentMap().navigationTitle("Карта турниров")
    case .athletes: Athletes().navigationTitle("Спортсмены")
    case .organizations: Organizations().navigationTitle("Организации")
    case .faq: Questions().navigationTitle("Вопросы и ответы")
    case .documents: Documents().navigationTitle("Документы сервиса")
    case .feedback: Feedback().navigationTitle("Обратная связь")
    }
  }
}

private struct Masthead: View {
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account

  var body: some View {
    HStack(spacing: 0) {
      Button { viewer.root(.home) } label: {
        Text("Liga Live").font(.title3.bold()).tracking(-0.5).frame(minHeight: 44).contentShape(Rectangle())
      }
      .accessibilityLabel("Liga Live, на главную")
      #if DEMO
      Text("ДЕМО").font(.caption2.bold()).padding(.horizontal, 10)
      #endif
      Spacer(minLength: 4)
      Button { viewer.open(.search) } label: {
        Image(systemName: "magnifyingglass").frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel("Поиск").accessibilityIdentifier("openSearch")
      Button { viewer.open(.profile) } label: {
        Image(systemName: account.profileID == nil ? "person" : "person.crop.circle.fill")
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel("Профиль").accessibilityIdentifier("openProfile")
    }
    .font(.title3)
    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    .buttonStyle(.plain)
    .foregroundStyle(.white)
    .padding(.leading, Layout.gutter).padding(.trailing, 6)
    .frame(maxWidth: 1056, minHeight: 52)
    .frame(maxWidth: .infinity)
    .background(Color.graphite, ignoresSafeAreaEdges: UIDevice.current.userInterfaceIdiom == .phone ? .top : [])
  }
}

private struct ReturnToLive: View {
  let live: Viewer.Live
  @Environment(Viewer.self) private var viewer

  var body: some View {
    HStack {
      Button { viewer.resume(live) } label: {
        HStack {
          Image(systemName: "dot.radiowaves.left.and.right").foregroundStyle(Color.liveRed)
          VStack(alignment: .leading, spacing: 2) {
            Text("Вернуться в эфир").font(.subheadline.bold())
            Text(live.title).font(.caption).lineLimit(1).foregroundStyle(Color.muted)
          }
        }
        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).contentShape(Rectangle())
      }
      .accessibilityLabel("Вернуться в эфир").accessibilityValue(live.title)
      Button { viewer.currentLive = nil } label: {
        Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel("Скрыть эфир")
    }
    .buttonStyle(.plain)
    .padding(.leading, Layout.gutter).padding(.trailing, 6).padding(.vertical, 4)
    .background(.regularMaterial)
  }
}
