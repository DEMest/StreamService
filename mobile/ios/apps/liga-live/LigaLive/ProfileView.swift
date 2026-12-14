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
        VStack(alignment: .leading, spacing: 8) {
          Text(profile.displayName).font(.title2.bold())
          Text(profile.email).foregroundStyle(.secondary)
          if let organization {
            Label(organization, systemImage: "building.2").foregroundStyle(Color.gold)
          }
        }
        logout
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
