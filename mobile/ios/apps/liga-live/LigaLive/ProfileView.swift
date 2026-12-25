import SwiftUI

struct ProfileView: View {
  let account: AccountSession
  @State private var accepted = false

  var body: some View {
    Page(width: 620) {
      switch account.screen {
      case .restoring:
        Text("Проверяем сессию").foregroundStyle(Color.muted)
      case .guest:
        SignInForm(account: account)
        SectionTitle("Помощь")
        HelpLinks()
      case .unavailable:
        Text("Не удалось открыть профиль")
        Button("Повторить") { Task { await account.restore() } }.buttonStyle(TextAction())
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
      if let message = account.message, !account.isGuest {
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
    .foregroundStyle(Color.liveRed).buttonStyle(TextAction())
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
  @State private var editing = false
  @State private var pager = CardPager<Event>()
  @State private var loadedVersion: Int?
  @State private var preparingVersion: Int?
  @State private var unsubscribeFailed = false

  private var pendingVersion: Int? {
    // Вход обновляет версию ленты при появлении профиля. Не отменяем
    // уже начатую загрузку фото и подписок посреди запроса с авторизацией.
    if let preparingVersion { return preparingVersion }
    return account.busy ? nil : viewer.subscriptionsChanged
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 16) {
        AccountPhoto(image: avatar, name: profile.displayName, size: 72)
        VStack(alignment: .leading, spacing: 6) {
          Text(profile.displayName).font(.title2.bold())
          Text(profile.email).foregroundStyle(Color.muted)
          if let organization {
            Label(organization, systemImage: "building.2").foregroundStyle(Color.copper)
          }
        }
      }
      Button("Изменить профиль", systemImage: "pencil") {
        account.message = nil
        editing = true
      }
      .buttonStyle(PrimaryButton(outlined: true))
      .sheet(isPresented: $editing) {
        ProfileEditor(account: account, profile: profile, avatar: $avatar)
      }
      if !account.organizations.isEmpty {
        Menu {
          Button("Личный профиль") { select(nil) }
          ForEach(account.organizations) { organization in
            Button(organization.name) { select(organization.id) }
          }
        } label: {
          Label("Сменить профиль", systemImage: "person.2").frame(minHeight: 44).contentShape(Rectangle())
        }
      }
      logout
      Divider()
      Text("Подписки на турниры").font(.title3.bold())
      ForEach(pager.items) { event in
        HStack {
          Button {
            viewer.open(.event(event.id))
          } label: {
            VStack(alignment: .leading, spacing: 6) {
              Text(event.title).font(.headline)
              Text([event.city, event.dates].compactMap { $0 }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(Color.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          Button {
            Task { await unsubscribe(event) }
          } label: {
            Label("Отписаться", systemImage: "bell.slash")
              .labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .accessibilityValue(event.title)
        }
        .padding(14).background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
      }
      if unsubscribeFailed { Text("Не удалось отписаться").foregroundStyle(.red) }
      PageEnd(pager: pager) { await load(more: $0) }
      if pager.items.isEmpty && !pager.failed && !pager.initial && !pager.loading {
        Text("Вы пока не подписаны на турниры").foregroundStyle(Color.muted)
      }
    }
    .task(id: pendingVersion) {
      guard !Task.isCancelled, !account.busy, preparingVersion == nil,
            let version = pendingVersion, version != loadedVersion else { return }
      preparingVersion = version
      defer { preparingVersion = nil }
      if profile.avatarUrl != nil, avatar == nil, let bytes = try? await account.avatar() {
        avatar = UIImage(data: bytes)
      }
      guard !Task.isCancelled, account.profileID == profile.id else { return }
      await load(more: false)
      if !Task.isCancelled { loadedVersion = viewer.subscriptionsChanged }
    }
  }

  private func select(_ id: String?) {
    guard account.organizationID != id else { return }
    Task { await account.perform { try await account.select(orgId: id) } }
  }

  private func load(more: Bool) async {
    await pager.load(more: more, keep: true) { cursor in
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
      Link("Политика конфиденциальности", destination: URL(string: "https://liga-live.ru/legal/privacy")!).buttonStyle(TextAction())
      Link("Пользовательское соглашение", destination: URL(string: "https://liga-live.ru/legal/terms")!).buttonStyle(TextAction())
    }
    .font(.callout)
  }
}
