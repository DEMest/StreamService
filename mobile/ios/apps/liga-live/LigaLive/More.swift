import SwiftUI

struct More: View {
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account

  var body: some View {
    Page(title: "Ещё", width: 720) {
      VStack(spacing: 0) {
        MenuRow("Карта турниров", symbol: "map", route: .map)
        MenuRow("Спортсмены", symbol: "person.2", route: .athletes)
        MenuRow("Организации", symbol: "building.2", route: .organizations)
      }
      Divider()
      HelpLinks()
      Divider()
      MenuRow(account.displayName ?? "Войти", symbol: "person.crop.circle", route: .profile)
      if account.profileID != nil {
        Button(role: .destructive) { Task { await account.logout() } } label: {
          Label("Выйти", systemImage: "rectangle.portrait.and.arrow.right").frame(minHeight: 44).contentShape(Rectangle())
        }
        .disabled(account.busy)
      }
    }
  }
}

struct HelpLinks: View {
  var body: some View {
    VStack(spacing: 0) {
      MenuRow("Вопросы и ответы", symbol: "questionmark.circle", route: .faq)
      MenuRow("Документы сервиса", symbol: "doc.text", route: .documents)
      MenuRow("Обратная связь", symbol: "bubble.left", route: .feedback)
    }
  }
}

private struct MenuRow: View {
  let title: String
  let symbol: String
  let route: Route
  @Environment(Viewer.self) private var viewer

  init(_ title: String, symbol: String, route: Route) {
    self.title = title
    self.symbol = symbol
    self.route = route
  }

  var body: some View {
    Button { viewer.open(route) } label: {
      HStack(spacing: 12) {
        Image(systemName: symbol).frame(width: 26).accessibilityHidden(true)
        Text(title).font(.body.weight(.medium))
        Spacer()
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.muted).accessibilityHidden(true)
      }
      .multilineTextAlignment(.leading)
      .padding(.vertical, 8).frame(minHeight: 54).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

struct Documents: View {
  var body: some View {
    Page(width: 620) {
      document("Политика конфиденциальности", "privacy")
      document("Пользовательское соглашение", "terms")
      document("Правообладателям", "copyright")
    }
  }

  private func document(_ title: String, _ path: String) -> some View {
    Link(destination: URL(string: "https://liga-live.ru/legal/\(path)")!) {
      HStack {
        Text(title)
        Spacer()
        Image(systemName: "arrow.up.right")
      }
      .multilineTextAlignment(.leading).frame(minHeight: 44).contentShape(Rectangle())
    }
  }
}

struct Questions: View {
  var body: some View {
    Page(width: 620) {
      question("Нужна ли регистрация?",
               "Открытые эфиры и записи можно смотреть без входа. Для подписок на турниры и лайков нужен аккаунт.")
      question("Где посмотреть прошедший матч?",
               "Откройте «Архив» и введите название записи или организации. Отдельные схватки ищите в разделе «Записи» турнира и в истории спортсмена.")
      question("Как выбрать ковёр?",
               "На странице турнира нажмите кнопку просмотра рядом с ковром. В мультивью можно следить за несколькими коврами и выбрать один для просмотра крупным планом.")
      question("Как посмотреть лучшие моменты?",
               "Откройте схватку с записью и нажмите «Моменты». Организатор может выделить отдельные эпизоды. Нажмите на эпизод для перехода к нему.")
      question("Почему нет звука?",
               "В прямом эфире нажмите на видео и включите звук кнопкой с динамиком. Проверьте громкость и подключённые наушники.")
      question("Видео останавливается. Что делать?",
               "Проверьте соединение и попробуйте другую сеть. Если доступны несколько вариантов качества, откройте настройки видео и выберите меньшее разрешение.")
      question("Как смотреть на весь экран?",
               "Коснитесь видео, затем кнопки со стрелками. Для альбомного режима поверните устройство и проверьте, что блокировка ориентации выключена.")
      question("Почему пропадают сообщения?",
               "Организатор может ограничить время хранения сообщений, очистить историю или отключить чат.")
      MenuRow("Обратная связь", symbol: "bubble.left", route: .feedback)
      Link("Все вопросы на сайте Liga Live", destination: URL(string: "https://liga-live.ru/faq")!).buttonStyle(TextAction())
    }
  }

  @ViewBuilder private func question(_ title: String, _ answer: String) -> some View {
    DisclosureGroup {
      Text(answer).frame(maxWidth: .infinity, alignment: .leading).font(.callout)
        .foregroundStyle(Color.muted).padding(.top, 6)
    } label: {
      Text(title).font(.headline).frame(minHeight: 44)
    }
    Divider()
  }
}

struct Feedback: View {
  private struct Request: Encodable {
    let topic: String
    let message: String
    let contact: String?
    let consent: Bool
    let consentVersion: String

    var valid: Bool {
      consent && !consentVersion.isEmpty && (3...120).contains(topic.utf16.count)
        && (5...4000).contains(message.utf16.count) && (contact?.utf16.count ?? 0) <= 200
    }
  }

  private enum Field { case topic, message, contact }
  @FocusState private var focus: Field?
  @State private var topic = ""
  @State private var message = ""
  @State private var contact = ""
  @State private var consent = false
  @State private var sending = false
  @State private var sent = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss

  private var form: Request {
    Request(topic: topic.nonEmpty ?? "", message: message.nonEmpty ?? "", contact: contact.nonEmpty,
            consent: consent, consentVersion: Registration.version ?? "")
  }

  var body: some View {
    if sent {
      Page(width: 620) {
        EmptyState(title: "Спасибо за обращение", description: "Сообщение отправлено.", action: "Готово") { dismiss() }
      }
    } else {
      Form {
        Section("Тема") {
          TextField("От 3 до 120 символов", text: $topic, prompt: Text("От 3 до 120 символов").foregroundColor(.muted), axis: .vertical)
            .focused($focus, equals: .topic)
            .formField { focus = .topic }
        }
        Section("Сообщение") {
          TextField("Опишите вопрос или проблему", text: $message, prompt: Text("Опишите вопрос или проблему").foregroundColor(.muted), axis: .vertical).lineLimit(4...12)
            .focused($focus, equals: .message)
          Text("От 5 символов · \(message.utf16.count) из 4000").font(.footnote).foregroundStyle(Color.muted)
        }
        Section("Как с вами связаться") {
          TextField("Почта или телефон, необязательно", text: $contact, prompt: Text("Почта или телефон, необязательно").foregroundColor(.muted))
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .focused($focus, equals: .contact)
            .formField { focus = .contact }
            .submitLabel(.done).onSubmit { focus = nil }
          if contact.utf16.count > 200 { Text("Не более 200 символов").foregroundStyle(Color.liveRed) }
        }
        Section {
          Agreement(accepted: $consent)
          if let error { Text(error).foregroundStyle(Color.liveRed) }
          Button(sending ? "Отправляем…" : "Отправить") {
            Task { await submit() }
          }
          .buttonStyle(PrimaryButton()).disabled(!form.valid)
        }
      }
      .scrollDismissesKeyboard(.interactively)
      .toolbar {
        ToolbarItemGroup(placement: .keyboard) {
          Spacer()
          Button("Готово") { focus = nil }
            .accessibilityIdentifier("closeFeedbackKeyboard")
        }
      }
      .disabled(sending)
    }
  }

  private func submit() async {
    struct Result: Decodable { let ok: Bool; let id: String? }
    guard !sending, form.valid else { return }
    error = nil
    sending = true
    defer { sending = false }
    do {
      let receipt: Result = try await API().request("public/feedback", body: .json(form))
      guard receipt.ok && receipt.id != nil else { throw URLError(.badServerResponse) }
      sent = true
    } catch {
      self.error = "Не удалось отправить обращение. Проверьте данные и повторите попытку."
    }
  }
}
