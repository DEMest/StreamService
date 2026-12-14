import SwiftUI

@main
struct LigaLiveApp: App {
  @State private var account = AccountSession()

  var body: some Scene {
    WindowGroup {
      TabView {
        Tournaments(access: account.feedAccess)
          .id(account.profileID)
          .tabItem { Label("Лента", systemImage: "rectangle.stack.fill") }
        ProfileView(account: account)
          .tabItem { Label("Профиль", systemImage: "person.fill") }
      }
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
