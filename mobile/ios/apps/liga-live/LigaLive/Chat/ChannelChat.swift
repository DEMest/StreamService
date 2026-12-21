import SwiftUI

struct ChannelChat: View {
  let channel: Channel
  let onRevoke: () -> Void
  @State private var room = ChatRoom()
  @State private var visible = false
  @Environment(AccountSession.self) private var account
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Button { visible = true } label: {
      HStack(spacing: 8) {
        Label("Чат", systemImage: "bubble.left.and.bubble.right")
        if let viewers = room.viewers {
          Label(String(viewers), systemImage: "eye").accessibilityLabel("Зрителей — \(viewers)")
        }
      }
      .font(.subheadline.bold()).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .accessibilityIdentifier("openChat")
    .sheet(isPresented: $visible) {
      ChatSheet(room: room)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
    .task(id: "\(channel.id)/\(account.profileID ?? "")/\(phase == .active)") {
      if phase == .active { await room.watch(channel: channel, account: account, onRevoke: onRevoke) }
    }
  }
}

private struct ChatSheet: View {
  let room: ChatRoom
  @Environment(AccountSession.self) private var account
  @Environment(\.dismiss) private var dismiss
  @AppStorage("chatNickname") private var nickname = ""
  @State private var input = ""
  @FocusState private var composing: Bool
  @State private var failed = false
  @State private var sending = false
  @State private var draft = ""
  @State private var editing = false

  private var name: String {
    if let display = account.displayName {
      var safe = ""
      for character in display {
        if safe.utf16.count + String(character).utf16.count > 32 { break }
        safe.append(character)
      }
      return safe
    }
    return nickname
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 8) {
        ScrollViewReader { reader in
          ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
              if let ttl = room.ttl {
                Text("Сообщения хранятся \(ttl) мин.").font(.footnote).foregroundStyle(Color.muted)
              }
              if room.state == .joined && room.messages.isEmpty {
                Text("Сообщений пока нет").foregroundStyle(Color.muted)
              }
              ForEach(room.messages) { item in
                VStack(alignment: .leading, spacing: 3) {
                  HStack {
                    Text(item.nickname).font(.subheadline.bold()).foregroundStyle(Color.copper)
                    if let date = Date.server(item.createdAt) {
                      Text(date, style: .time).font(.caption).foregroundStyle(Color.muted)
                    }
                  }
                  Text(item.content).textSelection(.enabled)
                }
                .id(item.id)
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal)
          }
          .scrollDismissesKeyboard(.interactively)
          .onChange(of: room.messages.last?.id, initial: true) {
            if let last = room.messages.last { reader.scrollTo(last.id, anchor: .bottom) }
          }
        }
        Divider()
        Group {
          switch room.state {
          case .joining: ProgressView("Подключаемся…")
          case .disconnected: Text("Нет связи. Подключаемся заново…")
          case .denied: Text("Чат недоступен")
          case .joined:
            if room.enabled { compose }
            else { Text("Организатор отключил чат") }
          }
        }
        .padding(.horizontal).padding(.bottom, 8)
      }
      .navigationTitle("Чат трансляции").navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Закрыть") { dismiss() } }
      .alert("Ваше имя в чате", isPresented: $editing) {
        TextField("До 32 символов", text: $draft)
        Button("Отмена", role: .cancel) {}
        Button("Сохранить") { nickname = draft.nonEmpty ?? "" }.disabled(draft.nonEmpty == nil || draft.utf16.count > 32)
      }
    }
  }

  @ViewBuilder private var compose: some View {
    if failed { Text("Не удалось отправить сообщение").font(.footnote).foregroundStyle(Color.liveRed) }
    // Системная панель средней высоты слегка уменьшает содержимое на iPhone.
    HStack(spacing: 4) {
      if account.displayName == nil {
        Button {
          draft = nickname
          editing = true
        } label: {
          Image(systemName: "person.crop.circle").font(.title2).frame(width: 48, height: 48).contentShape(Rectangle())
        }
        .accessibilityLabel("Имя в чате").accessibilityValue(name)
      }
      TextField("Сообщение", text: $input, prompt: Text("Сообщение").foregroundColor(.muted), axis: .vertical)
        .focused($composing)
        .lineLimit(1...4)
        .padding(.horizontal, 12)
        .inputArea(height: 48) { composing = true }
        .accessibilityLabel("Сообщение")
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatInputArea")
        .background(Color.panel, in: .rect(cornerRadius: Layout.radius))
        .disabled(sending)
      Button {
        if name.nonEmpty == nil { editing = true }
        else { Task { await send() } }
      } label: {
        Image(systemName: "arrow.up.circle.fill").font(.title).frame(width: 48, height: 48).contentShape(Rectangle())
      }
      .accessibilityLabel("Отправить сообщение")
      .disabled(input.nonEmpty == nil || input.utf16.count > 500 || sending)
    }
    if input.utf16.count > 500 { Text("Не более 500 символов").font(.footnote).foregroundStyle(Color.liveRed) }
  }

  private func send() async {
    guard !sending else { return }
    sending = true
    failed = false
    defer { sending = false }
    do {
      try await room.send(name: name, text: input)
      input = ""
    } catch { failed = true }
  }
}
