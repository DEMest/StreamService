import SwiftUI

struct Home: View {
  @Environment(Viewer.self) private var viewer
  @Environment(ViewerLibrary.self) private var library
  @Environment(AccountSession.self) private var account
  @Environment(\.scenePhase) private var phase
  @Environment(\.horizontalSizeClass) private var size

  private var events: [Event] { library.headlines.value ?? [] }
  private var streams: [PublicStream] { library.streams.items }
  private var recording: ArchiveItem? {
    guard streams.isEmpty, events.isEmpty else { return nil }
    let ready = library.records.value?.filter(\.ready)
    return ready?.first(where: \.hasPreview) ?? ready?.first
  }

  var body: some View {
    Page {
      if size == .regular {
        HStack(spacing: 24) {
          intro
          lead
        }
      } else {
        lead
        intro
      }
      if let error = library.streams.error ?? library.headlines.error ?? library.records.error {
        RetryNotice(message: error) { await load(force: true) }
      }
      if streams.count > 1 {
        SectionTitle("Другие трансляции", action: "Все") { viewer.root(.live) }
        CatalogGrid {
          ForEach(streams.dropFirst().prefix(2)) { StreamCard(stream: $0, updatedAt: library.streams.updatedAt) }
        }
      }
      let moreEvents = events.dropFirst(streams.isEmpty ? 1 : 0)
      if !moreEvents.isEmpty {
        SectionTitle(streams.isEmpty ? "Другие турниры" : "Турниры", action: "Все") { viewer.root(.events) }
        CatalogGrid { ForEach(moreEvents) { EventCard(event: $0) } }
      }
      shortcuts.padding(.top, 12)
      let other = (library.records.value ?? []).filter { $0.ready && $0.id != recording?.id }
      if !other.isEmpty {
        SectionTitle("Последние записи", action: "Архив") { viewer.root(.archive) }
        CatalogGrid { ForEach(other.prefix(3)) { RecordingCard(item: $0) } }
      }
    }
    .task(id: "\(phase == .active)/\(viewer.subscriptionsChanged)") {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await load()
        try? await Task.sleep(for: .seconds(30))
      }
    }
    .refreshable { await load(force: true) }
  }

  @ViewBuilder private var lead: some View {
    if let first = streams.first {
      StreamCard(stream: first, prominent: true, updatedAt: library.streams.updatedAt)
    } else if let event = events.first {
      EventCard(event: event, prominent: true)
    } else if let recording {
      RecordingCard(item: recording, prominent: true)
    } else if library.streams.initial || library.headlines.loading || library.records.loading {
      Color.panel.aspectRatio(16 / 9, contentMode: .fit).clipShape(.rect(cornerRadius: Layout.radius))
        .overlay { ProgressView("Загрузка…") }
    }
  }

  private var intro: some View {
    VStack(alignment: .leading, spacing: 12) {
      Heading("Прямые трансляции и записи\u{00a0}турниров")
      Text("Следите за счётом на коврах, находите спортсменов и пересматривайте схватки.")
        .font(.callout).foregroundStyle(Color.muted)
      AdaptiveRow {
        Button("Все турниры", systemImage: "arrow.right") { viewer.root(.events) }
          .labelStyle(.trailingIcon).buttonStyle(PrimaryButton())
        Button("Архив записей") { viewer.root(.archive) }.buttonStyle(PrimaryButton(outlined: true))
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var shortcuts: some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 10)], spacing: 10) {
      Shortcut(title: "Прямой эфир", symbol: "dot.radiowaves.left.and.right",
               subtitle: !streams.isEmpty ? "Все трансляции" :
                library.streams.initial || library.streams.failed ? nil : "Сейчас эфиров нет") { viewer.root(.live) }
      Shortcut(title: "Карта турниров", symbol: "map",
               subtitle: library.headlines.value?.isEmpty == true ? "Пока нет турниров" : "Найти соревнования рядом") {
        viewer.open(.map)
      }
      Shortcut(title: "Спортсмены", symbol: "person.2", subtitle: "Профили и результаты") { viewer.open(.athletes) }
    }
  }

  private func load(force: Bool = false) async {
    async let live: Void = library.live(account, force: force)
    async let archive: Void = library.archive(force: force)
    await library.headlines.load(force: force) {
      try await API().headlines(access: account.personalizedAccess())
    }
    _ = await (live, archive)
  }
}
