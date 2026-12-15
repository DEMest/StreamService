import SwiftUI

@MainActor @Observable
final class Viewer {
  enum Tab { case feed, live, profile }

  var tab: Tab = .feed
  var tournament: Event?
  var broadcast: Event?
  var selectedVenue: Int?
  var subscriptionsChanged = 0

  func watch(_ event: Event, venue: Int? = nil) {
    broadcast = event
    selectedVenue = venue
    tab = .live
  }
}

@main
struct LigaLiveApp: App {
  @State private var account = AccountSession()
  @State private var viewer = Viewer()

  var body: some Scene {
    WindowGroup {
      TabView(selection: Binding(get: { viewer.tab }, set: { tab in
        if tab == .feed && viewer.tab == .feed { viewer.tournament = nil }
        viewer.tab = tab
      })) {
        Tournaments()
          .id(account.profileID)
          .tabItem { Label("Лента", systemImage: "rectangle.stack.fill") }
          .tag(Viewer.Tab.feed)
        BroadcastView()
          .tabItem { Label("Эфир", systemImage: "dot.radiowaves.left.and.right") }
          .tag(Viewer.Tab.live)
        ProfileView(account: account)
          .tabItem { Label("Профиль", systemImage: "person.fill") }
          .tag(Viewer.Tab.profile)
      }
      .environment(account)
      .environment(viewer)
      .tint(.gold)
      .preferredColorScheme(.dark)
      .task { await account.restore() }
    }
  }
}

extension Color {
  static let gold = Color(red: 0.97, green: 0.82, blue: 0.33)
  static let ink = Color(red: 0.05, green: 0.055, blue: 0.065)
  static let panel = Color(red: 0.095, green: 0.105, blue: 0.13)
}

struct Page<Content: View>: View {
  let title: String
  @ViewBuilder let content: () -> Content

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        HStack(spacing: 8) {
          Capsule().fill(Color.gold).frame(width: 26, height: 7)
          Text("ЛИГА ЛАЙВ").font(.caption.bold()).tracking(1.2)
          #if DEMO
          Spacer()
          Text("ДЕМО").font(.caption2.bold()).foregroundStyle(Color.gold)
          #endif
        }
        Text(title).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
        content()
      }
      .frame(maxWidth: 540, alignment: .leading)
      .padding(22)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .background(Color.ink)
  }
}
