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
    let records = scope.isEmpty || scope == "records" ? result.broadcasts.filter { $0.recording != nil } : []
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
    if events.isEmpty && athletes.isEmpty && orgs.isEmpty && streams.isEmpty && records.isEmpty {
      EmptyState(title: "Ничего не найдено", description: "Попробуйте другой запрос или выберите другой раздел.")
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
  @Environment(ViewerLibrary.self) private var library
  @State private var input = ""

  var body: some View {
    Page {
      if let org = data.value {
        Heading(org.orgName)
        if let description = org.orgDescription?.nonEmpty { Text(description).foregroundStyle(Color.muted) }
        let visible = org.streams.filter { stream in
          !stream.streamSlug.isEmpty && (input.nonEmpty.map { stream.streamName.localizedCaseInsensitiveContains($0) } ?? true)
        }
        let records = library.records.value?.filter { $0.orgSlug == slug && $0.matches(input) } ?? []
        if org.streams.count > 4 { SearchBox(label: "Трансляция или запись", text: $input) }
        if !visible.isEmpty {
          SectionTitle("Трансляции")
          CatalogGrid {
            ForEach(visible) { stream in
              let channel = Channel(orgSlug: slug, streamSlug: stream.streamSlug)
              let preview = stream.isLive || stream.hasCustomPreview ? "/api/v1/\(channel.path)/thumbnail" : nil
              StreamCard(stream: PublicStream(orgSlug: slug, orgName: org.orgName, streamSlug: stream.streamSlug,
                                              streamName: stream.streamName, thumbnailUrl: preview, isLive: stream.isLive),
                         updatedAt: data.updatedAt)
            }
          }
        }
        if !records.isEmpty {
          SectionTitle("Записи")
          CatalogGrid { ForEach(records) { RecordingCard(item: $0) } }
        }
        if records.isEmpty && visible.isEmpty && library.records.value != nil {
          EmptyState(title: input.isEmpty ? "Публичных трансляций пока нет" : "Ничего не найдено")
        }
      } else if data.error == nil { LoadingIndicator() }
      if let error = data.error ?? library.records.error { RetryNotice(message: error) { await load(true) } }
    }
    .task { await load(false) }
    .refreshable { await load(true) }
  }

  private func load(_ force: Bool) async {
    async let archive: Void = library.archive(force: force)
    await data.load(force: force) { try await API().request("public/orgs/\(slug)") }
    await archive
  }
}
