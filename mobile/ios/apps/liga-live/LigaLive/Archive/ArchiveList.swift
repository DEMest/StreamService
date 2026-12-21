import SwiftUI

struct ArchiveList: View {
  @Environment(ViewerLibrary.self) private var library
  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @State private var input = ""
  @State private var tournaments = CardPager<Event>()
  @State private var loaded: String?

  var body: some View {
    Page(title: "Архив трансляций") {
      SearchBox(label: "Название или организация", text: $input)
      if let items = library.records.value {
        let visible = items.filter { $0.matches(input) }
        if visible.isEmpty && tournaments.items.isEmpty && !tournaments.initial {
          EmptyState(title: input.nonEmpty == nil ? "Записей пока нет" : "Записи не найдены",
                     description: input.nonEmpty == nil ? "Готовые записи появятся здесь после эфира." : "Проверьте название или организацию.")
        }
        CatalogGrid { ForEach(visible) { RecordingCard(item: $0) } }
      } else if library.records.error == nil { LoadingIndicator() }
      if let error = library.records.error { RetryNotice(message: error) { await library.archive(force: true) } }
      if !tournaments.items.isEmpty {
        SectionTitle("Записи схваток")
        ForEach(tournaments.items) { event in
          Shortcut(title: event.title, symbol: "play.rectangle", subtitle: event.details) {
            viewer.open(.feed(eventID: event.id, recordings: true))
          }
          .accessibilityIdentifier("event-replays-\(event.id)")
        }
      }
      PageEnd(pager: tournaments, load: load)
    }
    .task { await library.archive() }
    .task(id: input) {
      guard loaded != input || (tournaments.stale && tournaments.pages <= 1) else { return }
      if !input.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      if !Task.isCancelled { await load(false) }
    }
    .refreshable {
      async let archive: Void = library.archive(force: true)
      await load(false)
      await archive
    }
  }

  private func load(_ more: Bool) async {
    let requested = input
    await tournaments.load(more: more, keep: requested == loaded) { cursor in
      var query = CatalogQuery(kind: .events, text: requested, values: ["recordings": "1", "sort": "recent"]).query
      query.add("cursor", cursor)
      return try await API().request("public/events", access: account.personalizedAccess(), query: query)
    }
    if !Task.isCancelled && requested == input && !tournaments.failed { loaded = requested }
  }
}

struct ReplayView: View {
  let item: ArchiveItem
  @State private var source = Resource<LiveSource>()
  @State private var camera = 1
  @Environment(\.scenePhase) private var phase
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Page(width: 920) {
      if let video = source.value {
        ChannelVideo(source: video, live: false, title: item.name, recordingID: item.id, camera: $camera)
      } else if source.error == nil { LoadingIndicator() }
      if let error = source.error { RetryNotice(message: error, retry: load) }
      VStack(alignment: .leading, spacing: 6) {
        Text(item.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
        Text(summary([item.date, item.streamName != item.name ? item.streamName : nil])).foregroundStyle(Color.muted)
        if let text = item.description?.nonEmpty { Text(text).font(.callout) }
      }
      Shortcut(title: item.orgName, symbol: "building.2") { viewer.open(.organization(item.orgSlug)) }
      if !item.streamSlug.isEmpty {
        Button("Перейти к трансляции", systemImage: "video") { viewer.openChannel(item.channel) }.buttonStyle(TextAction())
      }
    }
    .task(id: phase) { if phase == .active { await load() } }
  }

  private func load() async {
    if source.value == nil { camera = ResumeStore().camera(for: item.id) }
    await source.load(maxAge: 0) { try await API().replay(item) }
  }
}
