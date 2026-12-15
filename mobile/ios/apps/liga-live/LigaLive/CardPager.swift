import SwiftUI

@MainActor @Observable
final class CardPager<Item: Decodable & Identifiable> where Item.ID == String {
  var items: [Item] = []
  var selected: String?
  private(set) var cursor: String?
  private(set) var loading = false
  private(set) var failed = false
  private var generation = UUID()

  var current: Item? { items.first { $0.id == selected } ?? items.first }

  func load(more: Bool = false, keep: Bool = false, fetch: (String?) async throws -> PageResult<Item>) async {
    if more && (cursor == nil || loading) { return }
    let request = UUID()
    generation = request
    if !more && !keep {
      items = []
      cursor = nil
      selected = nil
    }
    loading = true
    failed = false
    defer { if generation == request { loading = false } }
    do {
      let page: PageResult<Item>
      do {
        page = try await fetch(more ? cursor : nil)
      } catch let error as APIError where more && error.code == "BOUT_FEED_CHANGED" {
        await load(keep: true, fetch: fetch)
        return
      }
      guard !Task.isCancelled, generation == request else { return }
      var seen = Set(more ? items.map(\.id) : [])
      let incoming = page.items.filter { seen.insert($0.id).inserted }
      items = more ? items + incoming : incoming
      cursor = page.nextCursor
      if selected.map({ !seen.contains($0) }) ?? true { selected = items.first?.id }
    } catch {
      if !Task.isCancelled, generation == request { failed = true }
    }
  }
}

struct CardPages<Item: Identifiable & Decodable, Content: View>: View where Item.ID == String {
  @Bindable var pager: CardPager<Item>
  let empty: String
  let load: (Bool) async -> Void
  @ViewBuilder let content: (Item, Bool) -> Content

  var body: some View {
    if pager.items.isEmpty {
      VStack(spacing: 16) {
        if pager.loading {
          ProgressView()
        } else {
          Text(pager.failed ? "Не удалось загрузить ленту" : empty)
            .foregroundStyle(.secondary).multilineTextAlignment(.center)
          Button(pager.failed ? "Повторить" : "Обновить") { Task { await load(false) } }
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

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
      TextField(label, text: $text)
        .autocorrectionDisabled().submitLabel(.search)
        .onChange(of: text) { text = String(text.prefix(100)) }
      if !text.isEmpty {
        Button("Очистить", systemImage: "xmark.circle.fill") { text = "" }
          .labelStyle(.iconOnly).foregroundStyle(.secondary)
      }
    }
    .padding(.horizontal, 14).frame(minHeight: 44)
    .background(Color.panel, in: Capsule())
  }
}

struct AthleteAvatar: View {
  let athlete: Athlete?
  let color: Color
  let size: CGFloat

  var body: some View {
    AsyncImage(url: API.media(athlete?.photoUrl)) { phase in
      if let image = phase.image {
        image.resizable().scaledToFill()
      } else {
        Text(athlete.map { String($0.firstName.prefix(1)) + $0.lastName.prefix(1) } ?? "–")
          .font(.system(size: size * 0.32, weight: .bold))
          .foregroundStyle(.white)
      }
    }
    .frame(width: size, height: size)
    .background(color.opacity(0.18)).clipShape(Circle())
    .overlay(Circle().strokeBorder(color, lineWidth: 2))
  }
}
