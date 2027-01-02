import SwiftUI

struct GlobalSearch: View {
  @Environment(Viewer.self) private var viewer
  @State private var input = ""
  @State private var scope = ""
  @State private var data = Resource<SearchResults>()
  @FocusState private var focus: Bool

  private var query: String { input.nonEmpty ?? "" }

  var body: some View {
    Page(width: 720) {
      SearchBox(label: "Турнир, спортсмен или эфир", text: $input).focused($focus)
      if query.isEmpty {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 146), spacing: 10)], spacing: 10) {
          Button("Турниры") { viewer.root(.events) }
          Button("Спортсмены") { viewer.open(.athletes) }
          Button("Организации") { viewer.open(.organizations) }
          Button("Трансляции") { viewer.root(.live) }
          Button("Архив") { viewer.root(.archive) }
        }
        .buttonStyle(PrimaryButton(outlined: true))
      } else if query.count < 2 {
        Text("Введите не менее двух символов.").font(.callout).foregroundStyle(Color.muted)
      } else if let result = data.value {
        ChoiceBar(choices: [("", "Все"), ("events", "Турниры"), ("athletes", "Спортсмены"),
                            ("organizations", "Организации"), ("streams", "Трансляции"), ("records", "Записи")],
                  selection: $scope)
        if result.catalogUnavailable == true {
          Text("Часть каталога временно недоступна").font(.footnote).foregroundStyle(Color.muted)
        }
        results(result)
      } else if let error = data.error {
        RetryNotice(message: error, retry: load)
      } else { LoadingIndicator() }
    }
    .onAppear { if query.isEmpty { focus = true } }
    .task(id: query) {
      if data.value?.query == query { return }
      data.reset()
      guard query.count >= 2 else { return }
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { await load() }
    }
  }

  private func load() async {
    await data.load(force: true) {
      try await API().request("public/search", query: [.init(name: "q", value: query), .init(name: "catalog", value: "world")])
    }
  }

  @ViewBuilder private func results(_ result: SearchResults) -> some View {
    let events = scope.isEmpty || scope == "events" ? result.events ?? [] : []
    let athletes = scope.isEmpty || scope == "athletes" ? result.athletes ?? [] : []
    let orgs = scope.isEmpty || scope == "organizations" ? result.organizations : []
    let streams = scope.isEmpty || scope == "streams" ? result.streams : []
    let records = scope.isEmpty || scope == "records" ? result.broadcasts.filter(\.ready) : []
    let past = scope.isEmpty || scope == "streams" ? result.broadcasts.filter { !$0.ready } : []
    if !events.isEmpty {
      SectionTitle("Турниры")
      ForEach(events) { EventRow(event: $0) }
    }
    if !athletes.isEmpty {
      SectionTitle("Спортсмены")
      ForEach(athletes) { AthleteRow(athlete: $0) }
    }
    if !orgs.isEmpty {
      SectionTitle("Организации")
      ForEach(orgs) { OrganizationRow(org: $0) }
    }
    if !streams.isEmpty {
      SectionTitle("Трансляции")
      ForEach(streams) { ChannelRow(stream: $0) }
    }
    if !records.isEmpty {
      SectionTitle("Записи")
      CatalogGrid { ForEach(records) { RecordingCard(item: $0) } }
    }
    if !past.isEmpty {
      SectionTitle("Прошедшие эфиры")
      ForEach(past) { item in
        Shortcut(title: item.name, symbol: "clock", subtitle: summary([item.status, item.orgName, item.date])) {
          viewer.openChannel(item.channel)
        }
        .accessibilityIdentifier("past-\(item.id)")
      }
    }
    if events.isEmpty && athletes.isEmpty && orgs.isEmpty && streams.isEmpty && records.isEmpty && past.isEmpty {
      EmptyState(title: "Ничего не найдено", description: "Попробуйте другой запрос или выберите другой раздел.",
                 action: "Посмотреть весь архив") { viewer.root(.archive) }
    }
  }
}

struct Organizations: View {
  @Environment(ViewerLibrary.self) private var library
  @State private var input = ""

  var body: some View {
    Page {
      SearchBox(label: "Название организации", text: $input)
      if let list = library.organizations.value {
        let visible = list.filter { org in
          input.nonEmpty.map { org.orgName.localizedCaseInsensitiveContains($0) } ?? true
        }
        CatalogGrid { ForEach(visible) { OrganizationCard(org: $0) } }
        if visible.isEmpty { EmptyState(title: "Организации не найдены") }
      } else if library.organizations.error == nil { LoadingIndicator() }
      if let error = library.organizations.error { RetryNotice(message: error) { await load(true) } }
    }
    .task { await load(false) }
    .refreshable { await load(true) }
  }

  private func load(_ force: Bool) async {
    await library.organizations.load(force: force) { try await API().request("public/orgs") }
  }
}

private struct OrganizationCard: View {
  let org: Organization
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.open(.organization(org.orgSlug)) } label: {
      VStack(alignment: .leading, spacing: 8) {
        Cover(image: org.imageURL, badge: org.liveCount > 0 ? "В эфире · \(org.liveCount)" : "",
              live: org.liveCount > 0, initials: String(org.orgName.prefix(1)).uppercased())
          .accessibilityHidden(true)
        HStack {
          Text(org.orgName).font(.headline)
          Spacer()
          Image(systemName: "arrow.up.right").font(.subheadline).foregroundStyle(Color.copper)
        }
        Text("Трансляции и записи").font(.subheadline).foregroundStyle(Color.muted)
      }
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(org.orgName)
    .accessibilityValue(org.liveCount > 0 ? "В эфире — \(org.liveCount)" : "Трансляции и записи")
    .accessibilityIdentifier("organization-\(org.orgSlug)")
  }
}

private struct OrganizationRow: View {
  let org: Organization
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.open(.organization(org.orgSlug)) } label: {
      HStack(spacing: 12) {
        RemoteImage(url: org.imageURL, pixels: 200) {
          Text(String(org.orgName.prefix(1)).uppercased()).font(.title2.bold()).foregroundStyle(Color.graphite)
        }
        .frame(width: 52, height: 52).background(Color.panel).clipShape(.rect(cornerRadius: 10)).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          Text(org.orgName).font(.headline)
          if org.liveCount > 0 { LiveBadge(title: "В эфире · \(org.liveCount)") }
        }
        Spacer()
        Image(systemName: "chevron.right").foregroundStyle(Color.muted).font(.footnote.bold())
      }
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("organization-\(org.orgSlug)")
  }
}

private struct ChannelRow: View {
  let stream: PublicStream
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.openChannel(stream.channel) } label: {
      HStack(spacing: 12) {
        Image(systemName: "video").foregroundStyle(Color.graphite)
          .frame(width: 52, height: 52).background(Color.panel, in: .rect(cornerRadius: 10))
        VStack(alignment: .leading, spacing: 3) {
          Text(stream.title).font(.headline)
          Text(stream.orgName).font(.subheadline).foregroundStyle(Color.muted)
        }
        Spacer()
        if stream.isLive == true { LiveBadge() }
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.muted)
      }
      .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

struct OrganizationView: View {
  let slug: String
  @State private var data = Resource<OrganizationDetail>()
  @State private var section = "streams"
  @State private var together = false
  @Environment(\.scenePhase) private var phase
  @Environment(ViewerLibrary.self) private var library
  @State private var input = ""

  var body: some View {
    Page {
      if let org = data.value {
        Heading(org.orgName)
        if let description = org.orgDescription?.nonEmpty { Text(description).foregroundStyle(Color.muted) }
        let archive = library.records.value?.filter { $0.orgSlug == slug } ?? []
        ChoiceBar(choices: [("streams", "Трансляции"), ("archive", "Архив")], selection: $section)
        let live = org.liveStreams
        let grid = together && section == "streams" && live.count >= 2
        if section == "streams" && live.count >= 2 {
          Button(grid ? "Скрыть общий вид" : "Смотреть все вместе", systemImage: "square.grid.2x2") {
            together.toggle()
          }
          .buttonStyle(PrimaryButton(outlined: grid))
          .accessibilityIdentifier("allChannels")
        }
        if !grid && (org.streams.count > 4 || archive.count > 4) {
          SearchBox(label: "Трансляция или запись", text: $input)
        }
        if grid {
          OrganizationGrid(slug: slug, streams: live)
        } else if section == "streams" {
          let visible = org.streams.filter { stream in
            let name = stream.streamName.nonEmpty ?? stream.streamSlug.nonEmpty ?? org.orgName
            return input.nonEmpty.map { name.localizedCaseInsensitiveContains($0) } ?? true
          }
          if visible.isEmpty {
            EmptyState(title: input.nonEmpty == nil ? "Публичных трансляций пока нет" : "Трансляции не найдены")
          }
          CatalogGrid {
            ForEach(visible) { stream in
              let channel = Channel(orgSlug: slug, streamSlug: stream.streamSlug)
              let hasPreview = !stream.streamSlug.isEmpty && (stream.isLive || stream.hasCustomPreview)
              let preview = hasPreview ? "/api/v1/\(channel.path)/thumbnail" : nil
              StreamCard(stream: PublicStream(orgSlug: slug, orgName: org.orgName, streamSlug: stream.streamSlug,
                                              streamName: stream.streamName, thumbnailUrl: preview, isLive: stream.isLive),
                         updatedAt: data.updatedAt)
            }
          }
        } else if library.records.value != nil {
          let visible = archive.filter { $0.matches(input) }
          if visible.isEmpty {
            EmptyState(title: input.nonEmpty == nil ? "Записей пока нет" : "Записи не найдены")
          }
          CatalogGrid { ForEach(visible) { RecordingCard(item: $0) } }
        } else if library.records.error == nil {
          LoadingIndicator()
        }
      } else if data.error == nil { LoadingIndicator() }
      if let error = data.error ?? library.records.error { RetryNotice(message: error) { await load(true) } }
    }
    .task(id: phase) {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await load(false)
        try? await Task.sleep(for: .seconds(together && section == "streams" ? 5 : 15))
      }
    }
    .refreshable { await load(true) }
  }

  private func load(_ force: Bool) async {
    async let archive: Void = library.archive(force: force)
    let age: TimeInterval = together && section == "streams" ? 5 : 15
    await data.load(force: force, maxAge: age) { try await API().request("public/orgs/\(slug)") }
    await archive
  }
}
