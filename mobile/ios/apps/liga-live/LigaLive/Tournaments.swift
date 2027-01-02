import SwiftUI

struct Tournaments: View {
  @State private var pager = CardPager<Event>()
  @State private var filters = CatalogQuery(kind: .events)
  @State private var loaded: CatalogQuery?
  @State private var posters = false
  @State private var version = -1
  @Environment(AccountSession.self) private var account
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Page {
      HStack {
        Heading("Турниры")
        Spacer()
        Button(posters ? "Список" : "Афиши", systemImage: posters ? "list.bullet" : "square.grid.2x2") {
          posters.toggle()
        }
        .font(.subheadline.bold()).foregroundStyle(Color.copper).buttonStyle(TextAction())
      }
      CatalogControls(filters: $filters)
      if !pager.items.isEmpty {
        Button("Все схватки", systemImage: "rectangle.stack") {
          viewer.open(.feed(eventID: nil))
        }
        .font(.subheadline.bold()).foregroundStyle(Color.copper).buttonStyle(TextAction())
        if posters {
          CatalogGrid { ForEach(pager.items) { EventCard(event: $0) } }
        } else {
          ForEach(pager.items) { event in
            EventRow(event: event).separatedRow()
          }
        }
      } else if pager.error == nil && !pager.initial && !pager.loading {
        if filters.empty {
          EmptyCatalog(title: "Ждём новые турниры",
                       detail: "Здесь появятся даты и места соревнований, когда организаторы опубликуют турниры.")
        } else {
          EmptyState(title: "Турниров не найдено", description: "Измените запрос или условия поиска.",
                     action: "Сбросить фильтры") { filters = CatalogQuery(kind: .events) }
        }
      }
      PageEnd(pager: pager, load: load)
    }
    .onChange(of: account.profileID) { if account.profileID == nil { filters.values["subscriptions"] = nil } }
    .task(id: CatalogRequest(filters: filters, version: viewer.subscriptionsChanged)) {
      if filters != loaded || version != viewer.subscriptionsChanged || pager.stale && pager.pages <= 1 {
        if filters.text != loaded?.text && !filters.text.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
        if !Task.isCancelled { await load(false) }
      }
    }
    .refreshable { await load(false) }
  }

  private func load(_ more: Bool) async {
    let requested = filters
    let change = viewer.subscriptionsChanged
    await pager.load(more: more, keep: requested == loaded) { cursor in
      var query = requested.query
      query.add("cursor", cursor)
      return try await API().request("public/events", access: account.personalizedAccess(), query: query)
    }
    if !Task.isCancelled && filters == requested && !pager.failed {
      loaded = requested
      version = change
    }
  }

  private struct CatalogRequest: Equatable {
    let filters: CatalogQuery
    let version: Int
  }
}

struct EventRow: View {
  let event: Event
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.open(.event(event.id)) } label: {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 6) {
          HStack {
            if event.isLive {
              LiveBadge(title: event.badge)
            } else {
              Text(event.badge).font(.caption.bold()).foregroundStyle(Color.copper)
            }
            if event.subscribed { Image(systemName: "bell.fill").accessibilityLabel("Есть подписка") }
          }
          Text(event.title).font(.headline)
          Text(event.details).font(.subheadline).foregroundStyle(Color.muted)
          if let count = event.catalog?.recordingCount, count > 0 {
            Label("Записей схваток — \(count)", systemImage: "play.rectangle")
              .font(.footnote).foregroundStyle(Color.copper)
          }
        }
        Spacer(minLength: 0)
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.muted)
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("event-\(event.id)")
  }
}
