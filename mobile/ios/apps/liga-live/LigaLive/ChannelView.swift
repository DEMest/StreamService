import SwiftUI

struct ChannelView: View {
  let channel: Channel
  private struct Watch {
    let detail: StreamDetail
    let video: LiveSource?
  }

  @Environment(Viewer.self) private var viewer
  @Environment(ViewerLibrary.self) private var library
  @Environment(\.viewerTab) private var tab
  @Environment(\.scenePhase) private var phase
  @State private var model = Resource<Watch?>()
  @State private var camera: Int

  init(channel: Channel, camera: Int) {
    self.channel = channel
    _camera = State(initialValue: camera)
  }

  var body: some View {
    Page(width: 920) {
      if let watch = model.value {
        if let watch {
          let detail = watch.detail
          if let source = watch.video {
            ChannelVideo(source: source, live: true, title: detail.streamTitle, camera: $camera)
          } else {
            Cover(image: API.base.appending(path: "v1/\(channel.path)/thumbnail"), badge: "Вне эфира")
            Text("Когда эфир начнётся, видео появится автоматически.").foregroundStyle(Color.muted)
          }
          HStack {
            Text(detail.streamTitle.nonEmpty ?? detail.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Spacer()
            if watch.video != nil {
              ChannelChat(channel: channel) {
                model.reset()
                Task { await load(force: true) }
              }
              .id(channel)
            }
          }
          if let description = detail.streamDescription?.nonEmpty { Text(description).font(.callout) }
          Shortcut(title: detail.name, symbol: "building.2") { viewer.open(.organization(channel.orgSlug)) }
          let items = library.records.value?.filter { $0.channel == channel } ?? []
          if !items.isEmpty {
            SectionTitle("Записи трансляции")
            CatalogGrid { ForEach(items) { RecordingCard(item: $0) } }
          }
        } else {
          EmptyState(title: "Трансляция недоступна", description: "Доступ к этому каналу закрыт или канал удалён.")
        }
      } else if model.error == nil { LoadingIndicator() }
      if let error = model.error ?? library.records.error {
        RetryNotice(message: error) { await load(force: true) }
      }
    }
    .onChange(of: camera) { rememberSelection() }
    .task(id: phase) {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await load()
        try? await Task.sleep(for: .seconds(15))
      }
    }
    .refreshable { await load(force: true) }
  }

  private func load(force: Bool = false) async {
    async let archive: Void = library.archive(force: force)
    await model.load(force: force, maxAge: 14) {
      let api = API()
      do {
        let detail = try await api.publicChannel(channel)
        let video: LiveSource? = detail.isLive ? try await api.request("\(channel.path)/stream") : nil
        return Watch(detail: detail, video: video)
      } catch let error as APIError where error.accessRevoked {
        return nil
      }
    }
    if !Task.isCancelled { rememberSelection() }
    await archive
  }

  private func rememberSelection() {
    guard let value = model.value else { return }
    if let watch = value, let source = watch.video {
      guard viewer.tab == tab, let route = viewer.paths[tab]?.last, case .channel(channel, _) = route else { return }
      let selected = source.feedMode == .composite ? camera : 1
      viewer.currentLive = .init(tab: tab, route: route, title: watch.detail.streamTitle,
                                 resumeRoute: .channel(channel, camera: selected))
    } else if case .channel(channel, _) = viewer.currentLive?.route {
      viewer.currentLive = nil
    }
  }
}

struct ChannelVideo: View {
  let source: LiveSource
  let live: Bool
  let title: String
  var recordingID: String? = nil
  @Binding var camera: Int

  var body: some View {
    let composite = source.feedMode == .composite
    if let video = Video.media(source.hlsUrl, quad: composite ? camera : nil) {
      MatchPlayer(video: video, live: live, scoreboard: composite ? "Камера \(camera)" : title,
                  archiveID: recordingID)
        .aspectRatio(16 / 9, contentMode: .fit)
      if composite {
        HStack(spacing: 8) {
          Text("Камера").font(.subheadline.bold())
          ForEach(1...4, id: \.self) { number in
            Button { camera = number } label: {
              Text(String(number)).font(.headline).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                .foregroundStyle(camera == number ? Color.white : Color.ink)
                .background(camera == number ? Color.ink : Color.panel, in: Circle())
            }
            .accessibilityLabel("Камера \(number)").accessibilityAddTraits(camera == number ? .isSelected : [])
          }
        }
        .sensoryFeedback(.selection, trigger: camera)
      }
    } else {
      Text("Видео недоступно").foregroundStyle(Color.muted)
    }
  }
}
