import SwiftUI

struct SignInForm: View {
  private enum Mode: String {
    case login = "Войти"
    case register = "Зарегистрироваться"
    case forgot = "Отправить письмо"
    case verify = "Подтвердить почту"
    case reset = "Сменить пароль"
  }

  private enum Field { case name, link, email, password }

  let account: AccountSession
  @State private var mode = Mode.login
  @State private var name = ""
  @State private var email = ""
  @State private var password = ""
  @State private var link = ""
  @State private var agreed = false
  @State private var hint: String?
  @FocusState private var focus: Field?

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
    VStack(alignment: .leading, spacing: 12) {
      Text(heading).font(.title3.bold()).accessibilityAddTraits(.isHeader)
        .padding(.bottom, 4)
      if let hint { Text(hint).font(.callout).foregroundStyle(Color.muted) }
      if mode == .register {
        TextField("Имя", text: $name, prompt: Text("Имя").foregroundColor(.muted))
          .textContentType(.name)
          .accessibilityIdentifier("displayName")
          .fieldStyle($focus, .name)
      }
      if mode == .verify || mode == .reset {
        TextField("Ссылка из письма", text: $link, prompt: Text("Ссылка из письма").foregroundColor(.muted))
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .fieldStyle($focus, .link)
      } else {
        TextField("Электронная почта", text: $email, prompt: Text("Электронная почта").foregroundColor(.muted))
          .textContentType(.emailAddress)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .accessibilityIdentifier("email")
          .fieldStyle($focus, .email)
      }
      if mode != .forgot {
        let passwordLabel = mode == .reset ? "Новый пароль" : "Пароль"
        SecureField(passwordLabel, text: $password, prompt: Text(passwordLabel).foregroundColor(.muted))
          .textContentType(passwordType)
          #if DEMO
          // При русской раскладке XCTest пропускает латиницу в защищённом поле.
          .keyboardType(ProcessInfo.processInfo.arguments.contains("-LatinTestKeyboard") ? .asciiCapable : .default)
          #endif
          .accessibilityIdentifier("password")
          .fieldStyle($focus, .password)
      }
      if mode == .register || mode == .reset {
        Text(password.utf8.count > 72 ? "Пароль длиннее 72 байт" : "Не менее 8 символов")
          .font(.footnote).foregroundStyle(Color.muted)
      }
      if mode == .register { Agreement(accepted: $agreed) }
      if let message = account.message {
        Text(message).font(.subheadline).foregroundStyle(Color.liveRed)
      }
      Button(mode.rawValue, action: submit)
        .buttonStyle(PrimaryButton())
        .disabled(!valid)
        .accessibilityIdentifier("submit")
      if mode == .login {
        Button("Создать аккаунт") { show(.register) }
          .buttonStyle(PrimaryButton(outlined: true))
          .accessibilityIdentifier("registerMode")
        Button("Забыли пароль?") { show(.forgot) }.foregroundStyle(Color.copper).buttonStyle(TextAction())
          .frame(maxWidth: .infinity)
        Button("Есть ссылка из письма") { show(.verify, "Вставьте ссылку и введите пароль регистрации.") }.buttonStyle(TextAction()).frame(maxWidth: .infinity)
      } else {
        if mode == .verify || mode == .forgot {
          Button("Есть ссылка для смены пароля") { show(.reset) }.buttonStyle(TextAction()).frame(maxWidth: .infinity)
        }
        Button("Вернуться ко входу") { show(.login) }.buttonStyle(TextAction()).frame(maxWidth: .infinity)
      }
    }
    .font(.callout)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(Layout.gutter)
    .background(Color.panel, in: .rect(cornerRadius: Layout.radius))
    .onSubmit { if valid { submit() } }
  }

  private var heading: String {
    switch mode {
    case .login: "Вход в аккаунт"
    case .forgot: "Восстановление пароля"
    case .register: "Создание аккаунта"
    default: mode.rawValue
    }
  }

  private func show(_ next: Mode, _ info: String? = nil) {
    focus = nil
    password = ""
    link = ""
    agreed = false
    account.message = nil
    hint = info
    mode = next
  }

  private func submit() {
    focus = nil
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
  func fieldStyle<Field: Hashable>(_ focus: FocusState<Field?>.Binding, _ field: Field) -> some View {
    let active = focus.wrappedValue == field
    return focused(focus, equals: field)
      .padding(.horizontal, 12)
      .inputArea(height: 46) { focus.wrappedValue = field }
      .background(.white, in: .rect(cornerRadius: Layout.radius))
      .overlay {
        RoundedRectangle(cornerRadius: Layout.radius)
          .strokeBorder(active ? Color.copper : Color.line, lineWidth: active ? 2 : 1)
      }
  }
}
