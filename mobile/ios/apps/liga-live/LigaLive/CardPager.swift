import SwiftUI

@MainActor @Observable
final class CardPager<Item: Decodable & Identifiable> where Item.ID == String {
  var items: [Item] = []
  var selected: String?
  private(set) var cursor: String?
  private(set) var pages = 0
  private(set) var loading = false
  private(set) var error: String?
  private(set) var coverage: Coverage?
  private(set) var updatedAt = Date.distantPast
  var failed: Bool { error != nil }
  var stale: Bool { Date.now.timeIntervalSince(updatedAt) >= 30 }
  var initial: Bool { updatedAt == .distantPast && error == nil }

  func reset() {
    generation = UUID()
    items = []
    cursor = nil
    pages = 0
    selected = nil
    error = nil
    coverage = nil
    loading = false
    updatedAt = .distantPast
  }

  private var generation = UUID()

  var current: Item? { items.first { $0.id == selected } ?? items.first }

  func load(more: Bool = false, keep: Bool = false, refreshPages: Bool = false,
            fetch: (String?) async throws -> PageResult<Item>) async {
    if more && (cursor == nil || loading) { return }
    let request = UUID()
    generation = request
    if !more && !keep {
      items = []
      cursor = nil
      pages = 0
      selected = nil
      coverage = nil
      updatedAt = .distantPast
    }
    loading = true
    error = nil
    defer { if generation == request { loading = false } }
    do {
      var page: PageResult<Item>
      do {
        page = try await fetch(more ? cursor : nil)
      } catch let error as APIError where more && error.code == "BOUT_FEED_CHANGED" {
        guard !Task.isCancelled, generation == request else { return }
        await load(keep: true, fetch: fetch)
        return
      }
      guard !Task.isCancelled, generation == request else { return }
      // При автообновлении эфиров не схлопываем уже раскрытый список.
      // Все страницы подменяем вместе, чтобы временная ошибка сохранила весь прежний список.
      var rows = page.items
      var depth = more ? pages + 1 : 1
      while !more && refreshPages && depth < pages, let next = page.nextCursor {
        page = try await fetch(next)
        guard !Task.isCancelled, generation == request else { return }
        rows.append(contentsOf: page.items)
        depth += 1
      }
      var seen = Set(more ? items.map(\.id) : [])
      let incoming = rows.filter { seen.insert($0.id).inserted }
      items = more ? items + incoming : incoming
      pages = depth
      coverage = page.coverage
      updatedAt = .now
      cursor = page.nextCursor
      if selected.map({ !seen.contains($0) }) ?? true { selected = items.first?.id }
    } catch {
      guard !Task.isCancelled, generation == request else { return }
      if let api = error as? APIError, api.accessRevoked { reset() }
      self.error = loadError(error)
    }
  }
}

struct CardPages<Item: Identifiable & Decodable, Content: View>: View where Item.ID == String {
  @Bindable var pager: CardPager<Item>
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  let empty: String
  let load: (Bool) async -> Void
  @ViewBuilder let content: (Item, Bool) -> Content

  var body: some View {
    if pager.items.isEmpty {
      VStack(spacing: 16) {
        if pager.loading || pager.initial {
          ProgressView()
        } else {
          Text(pager.error ?? empty)
            .foregroundStyle(.secondary).multilineTextAlignment(.center)
          Button(pager.failed ? "Повторить" : "Обновить") { Task { await load(false) } }.buttonStyle(TextAction())
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      ScrollView(.vertical) {
        LazyVStack(spacing: 0) {
          ForEach(pager.items) { item in
            content(item, item.id == pager.selected)
              .frame(maxWidth: 620)
              .frame(maxWidth: .infinity)
              .containerRelativeFrame(.vertical)
              .id(item.id)
          }
        }
        .scrollTargetLayout()
      }
      .clipped()
      .scrollTargetBehavior(.paging)
      .scrollPosition(id: $pager.selected)
      .scrollIndicators(.hidden)
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if type.isAccessibilitySize || voiceOver,
           let index = pager.items.firstIndex(where: { $0.id == pager.selected }), pager.items.count > 1 {
          HStack {
            Button { pager.selected = pager.items[index - 1].id } label: { Image(systemName: "chevron.up") }
              .disabled(index == 0).accessibilityLabel("Предыдущая схватка")
            Text("\(index + 1) из \(pager.items.count)").font(.caption.monospacedDigit())
            Button { pager.selected = pager.items[index + 1].id } label: { Image(systemName: "chevron.down") }
              .disabled(index + 1 == pager.items.count).accessibilityLabel("Следующая схватка")
          }
          .buttonStyle(TextAction()).frame(maxWidth: .infinity).background(.regularMaterial)
        }
      }
      .scrollDismissesKeyboard(.immediately)
      .refreshable { await load(false) }
      .onChange(of: pager.selected, initial: true) {
        if pager.items.suffix(2).contains(where: { $0.id == pager.selected }), pager.cursor != nil {
          Task { await load(true) }
        }
      }
      .overlay(alignment: .bottom) {
        if pager.failed {
          Button("Не удалось обновить · Повторить") { Task { await load(pager.cursor != nil) } }
            .padding().background(.ultraThinMaterial, in: Capsule())
        }
      }
    }
  }
}

extension Array where Element == URLQueryItem {
  mutating func add(_ name: String, _ value: String?) {
    if let value, !value.isEmpty { append(URLQueryItem(name: name, value: value)) }
  }
}

struct SearchBox: View {
  let label: String
  @Binding var text: String

  @FocusState private var active: Bool

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").foregroundStyle(Color.muted).accessibilityHidden(true)
      TextField(label, text: $text, prompt: Text(label).foregroundColor(.muted))
        .font(.callout)
        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
        .focused($active)
        .frame(minHeight: 44).contentShape(Rectangle())
        .onTapGesture { active = true }
        .onChange(of: text) { text = String(text.prefix(100)) }
      if !text.isEmpty {
        Button { text = "" } label: {
          Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("Очистить").foregroundStyle(Color.muted)
      }
    }
    .padding(.leading, 12).padding(.trailing, text.isEmpty ? 12 : 0).frame(minHeight: 46)
    .background(Color.panel, in: .rect(cornerRadius: Layout.radius))
    .overlay { if active { RoundedRectangle(cornerRadius: Layout.radius).strokeBorder(Color.copper, lineWidth: 2) } }
  }
}

struct AthleteAvatar: View {
  let athlete: Athlete?
  let color: Color
  let size: CGFloat

  var body: some View {
    RemoteImage(url: API.media(athlete?.photoUrl), pixels: 256) {
      Text(athlete.map { String($0.firstName.prefix(1)) + $0.lastName.prefix(1) } ?? "–")
        .font(.system(size: size * 0.32, weight: .bold)).foregroundStyle(color)
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(color.opacity(0.11))
    }
    .frame(width: size, height: size).clipShape(Circle())
    .overlay(Circle().strokeBorder(color, lineWidth: 2))
  }
}
