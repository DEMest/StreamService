import SwiftUI

struct SignInForm: View {
  private enum Mode: String {
    case login = "Войти"
    case register = "Зарегистрироваться"
    case forgot = "Отправить письмо"
    case verify = "Подтвердить почту"
    case reset = "Сменить пароль"
  }

  let account: AccountSession
  @State private var mode = Mode.login
  @State private var name = ""
  @State private var email = ""
  @State private var password = ""
  @State private var link = ""
  @State private var agreed = false
  @State private var hint: String?
  @FocusState private var editing: Bool

  private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var passwordType: UITextContentType {
    #if DEMO
    // В симуляторе системная генерация пароля перекрывает поле регистрации.
    return .password
    #else
    return mode == .register || mode == .reset ? .newPassword : .password
    #endif
  }

  private var registration: Registration {
    Registration(email: address, password: password,
                 displayName: name.trimmingCharacters(in: .whitespacesAndNewlines),
                 consent: agreed, consentVersion: Registration.version ?? "")
  }

  private var valid: Bool {
    switch mode {
    case .reset, .verify:
      return !link.isEmpty && Registration.validPassword(password)
    default:
      guard address.contains("@"), address.count <= 254 else { return false }
      if mode == .register { return registration.valid }
      return mode == .forgot || !password.isEmpty
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if let hint { Text(hint).font(.callout).foregroundStyle(.secondary) }
      if mode == .register {
        TextField("Имя", text: $name)
          .textContentType(.name)
          .accessibilityIdentifier("displayName")
          .fieldStyle()
      }
      if mode == .verify || mode == .reset {
        TextField("Ссылка из письма", text: $link)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .fieldStyle()
      } else {
        TextField("Электронная почта", text: $email)
          .textContentType(.emailAddress)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .accessibilityIdentifier("email")
          .fieldStyle()
      }
      if mode != .forgot {
        SecureField(mode == .reset ? "Новый пароль" : "Пароль", text: $password)
          .textContentType(passwordType)
          #if DEMO
          // При русской раскладке XCTest пропускает латиницу в защищённом поле.
          .keyboardType(ProcessInfo.processInfo.arguments.contains("-LatinTestKeyboard") ? .asciiCapable : .default)
          #endif
          .accessibilityIdentifier("password")
          .fieldStyle()
      }
      if mode == .register || mode == .reset {
        Text(password.utf8.count > 72 ? "Пароль длиннее 72 байт" : "Не менее 8 символов")
          .font(.footnote).foregroundStyle(.secondary)
      }
      if mode == .register { Agreement(accepted: $agreed) }
      Button(mode.rawValue, action: submit)
        .buttonStyle(PrimaryButton())
        .disabled(!valid)
        .accessibilityIdentifier("submit")
      if mode == .login {
        Button("Создать аккаунт") { show(.register) }
          .accessibilityIdentifier("registerMode")
        Button("Забыли пароль?") { show(.forgot) }
        Button("Есть ссылка из письма") { show(.verify, "Вставьте ссылку и введите пароль регистрации.") }
      } else {
        if mode == .verify || mode == .forgot {
          Button("Есть ссылка для смены пароля") { show(.reset) }
        }
        Button("Вернуться ко входу") { show(.login) }
      }
    }
    .focused($editing)
    .onSubmit { if valid { submit() } }
  }

  private func show(_ next: Mode, _ info: String? = nil) {
    password = ""
    link = ""
    agreed = false
    account.message = nil
    hint = info
    mode = next
  }

  private func submit() {
    editing = false
    Task {
      await account.perform {
        switch mode {
        case .login:
          try await account.login(email: address, password: password)
        case .register:
          try await account.register(registration)
          show(.verify, "Если адрес доступен для регистрации, придёт письмо. Вставьте ссылку и повторите пароль.")
        case .forgot:
          try await account.forgotPassword(email: address)
          show(.reset, "Если аккаунт существует, придёт письмо. Вставьте ссылку и задайте новый пароль.")
        case .verify:
          try await account.finish(.verifyEmail, link: link, password: password)
        case .reset:
          try await account.finish(.resetPassword, link: link, password: password)
          show(.login, "Пароль изменён. Войдите с новым паролем.")
        }
      }
    }
  }
}

private extension View {
  func fieldStyle() -> some View {
    self.padding(16)
      .background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
  }
}
