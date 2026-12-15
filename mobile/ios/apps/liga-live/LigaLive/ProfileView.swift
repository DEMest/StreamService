import SwiftUI

struct ProfileView: View {
  let account: AccountSession
  @State private var accepted = false

  var body: some View {
    Page(title: "Профиль") {
      switch account.screen {
      case .restoring:
        Text("Проверяем сессию").foregroundStyle(.secondary)
      case .guest:
        SignInForm(account: account)
      case .unavailable:
        Text("Не удалось открыть профиль")
        Button("Повторить") { Task { await account.restore() } }
        logout
      case .consent(let user):
        Text("Документы обновились").font(.title2.bold())
        Agreement(accepted: $accepted)
        Button("Продолжить") {
          Task { await account.perform { try await account.accept(user) } }
        }
        .buttonStyle(PrimaryButton())
        .disabled(!accepted)
        logout
      case .context(let user):
        Text("Как войти?").font(.title2.bold())
        Button("Личный профиль") { select(nil) }.buttonStyle(PrimaryButton())
        ForEach(user.organizations) { organization in
          Button(organization.name) { select(organization.id) }.buttonStyle(PrimaryButton())
        }
        logout
      case .profile(let profile, let organization):
        SignedInProfile(account: account, profile: profile, organization: organization, logout: logout)
          .id(profile.id)
      }
      if account.busy { ProgressView() }
      if let message = account.message {
        Text(message).foregroundStyle(.red).font(.callout)
      }
    }
    .disabled(account.busy)
  }

  private var logout: some View {
    Button("Выйти", role: .destructive) {
      accepted = false
      Task { await account.logout() }
    }
    .frame(minHeight: 44)
  }

  private func select(_ id: String?) {
    Task { await account.perform { try await account.select(orgId: id) } }
  }
}

private struct SignedInProfile<Logout: View>: View {
  private struct Subscription: Decodable { let subscribed: Bool }

  let account: AccountSession
  let profile: Profile
  let organization: String?
  let logout: Logout

  @Environment(Viewer.self) private var viewer
  @State private var avatar: UIImage?
  @State private var pager = CardPager<Event>()
  @State private var loadedVersion: Int?
  @State private var preparing = false
  @State private var unsubscribeFailed = false

  private var pendingVersion: Int? {
    guard viewer.tab == .profile, preparing || !account.busy else { return nil }
    return viewer.subscriptionsChanged
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 16) {
        Group {
          if let avatar {
            Image(uiImage: avatar).resizable().scaledToFill()
          } else {
            let initials = profile.displayName.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first)
            Text(String(initials).uppercased()).font(.title2.bold()).foregroundStyle(Color.gold)
          }
        }
        .frame(width: 72, height: 72)
        .background(Color.gold.opacity(0.13)).clipShape(Circle())
        .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 6) {
          Text(profile.displayName).font(.title2.bold())
          Text(profile.email).foregroundStyle(.secondary)
          if let organization {
            Label(organization, systemImage: "building.2").foregroundStyle(Color.gold)
          }
        }
      }
      logout
      Divider()
      Text("Подписки на турниры").font(.title3.bold())
      ForEach(pager.items) { event in
        HStack {
          Button {
            viewer.tournament = event
            viewer.tab = .feed
          } label: {
            VStack(alignment: .leading, spacing: 6) {
              Text(event.title).font(.headline)
              Text([event.city, event.dates].compactMap { $0 }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          Button {
            Task { await unsubscribe(event) }
          } label: {
            Label("Отписаться", systemImage: "bell.slash")
              .labelStyle(.iconOnly).frame(width: 44, height: 44)
          }
          .accessibilityValue(event.title)
        }
        .padding(14).background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
      }
      if unsubscribeFailed { Text("Не удалось отписаться").foregroundStyle(.red) }
      if pager.failed {
        Button("Не удалось загрузить подписки · Повторить") { Task { await load(more: pager.cursor != nil) } }
      } else if pager.cursor != nil {
        Button("Показать ещё") { Task { await load(more: true) } }
      } else if pager.items.isEmpty && loadedVersion != nil && !pager.loading {
        Text("Вы пока не подписаны на турниры").foregroundStyle(.secondary)
      }
    }
    .task(id: pendingVersion) {
      guard let version = pendingVersion, version != loadedVersion else { return }
      preparing = true
      defer { preparing = false }
      if profile.avatarUrl != nil, avatar == nil, let bytes: Data = try? await account.viewerRequest("me/avatar") {
        avatar = UIImage(data: bytes)
      }
      guard !Task.isCancelled, account.profileID == profile.id else { return }
      await load(more: false)
      if !Task.isCancelled { loadedVersion = version }
    }
  }

  private func load(more: Bool) async {
    await pager.load(more: more) { cursor in
      var query = [URLQueryItem]()
      query.add("cursor", cursor)
      return try await account.viewerRequest("me/event-subscriptions", query: query)
    }
  }

  private func unsubscribe(_ event: Event) async {
    unsubscribeFailed = false
    do {
      let result: Subscription = try await account.viewerRequest("\(event.path)/subscription", method: "DELETE")
      guard !result.subscribed else { unsubscribeFailed = true; return }
      viewer.subscriptionsChanged += 1
    } catch { unsubscribeFailed = true }
  }
}

struct Agreement: View {
  @Binding var accepted: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Button {
        accepted.toggle()
      } label: {
        Label("Принимаю условия обоих документов", systemImage: accepted ? "checkmark.square.fill" : "square")
          .foregroundStyle(.primary)
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(accepted ? .isSelected : [])
      .accessibilityIdentifier("consent")
      Link("Политика конфиденциальности", destination: URL(string: "https://liga-live.ru/legal/privacy")!)
      Link("Пользовательское соглашение", destination: URL(string: "https://liga-live.ru/legal/terms")!)
    }
    .font(.callout)
  }
}

struct PrimaryButton: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline)
      .frame(maxWidth: .infinity, minHeight: 50)
      .foregroundStyle(enabled ? Color.ink : Color.secondary)
      .background(enabled ? Color.gold : Color.panel, in: Capsule())
      .opacity(configuration.isPressed ? 0.75 : 1)
  }
}
