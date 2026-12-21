import SwiftUI

struct GridPages: View {
  let total: Int
  let page: Int
  let change: (Int) -> Void

  var body: some View {
    let count = (total + 3) / 4
    if count > 1 {
      HStack {
        Button("Назад") { change(page - 1) }.disabled(page == 0)
        Spacer()
        Text("\(page + 1) из \(count)").font(.subheadline)
        Spacer()
        Button("Далее") { change(page + 1) }.disabled(page + 1 >= count)
      }
      .buttonStyle(TextAction())
    }
  }
}

struct LiveTile<Caption: View>: View {
  let title: String
  let video: Video?
  let active: Bool
  let sound: Bool
  let unavailable: String
  var loading = false
  @ViewBuilder let caption: () -> Caption

  var body: some View {
    let audible = active && sound && video != nil
    VStack(spacing: 0) {
      HStack {
        Text(title).lineLimit(1)
        Spacer()
        if video != nil { Image(systemName: audible ? "speaker.wave.2.fill" : "speaker.slash.fill") }
      }
      .foregroundStyle(active ? Color.white : Color.ink)
      .padding(.horizontal, 10).frame(minHeight: 34)
      .background(active ? Color.copper : Color.panel)
      if let video {
        MatchPlayer(video: video, live: true, compact: true, sound: .constant(audible))
          .aspectRatio(16 / 9, contentMode: .fit).allowsHitTesting(false)
      } else {
        Color.graphite.aspectRatio(16 / 9, contentMode: .fit)
          .overlay {
            if loading { ProgressView().tint(.white) }
            else { Text(unavailable).foregroundStyle(.white) }
          }
      }
      caption()
    }
    .font(.caption.bold())
    .background(Color.panel)
    .clipShape(.rect(cornerRadius: Layout.radius))
    .overlay { RoundedRectangle(cornerRadius: Layout.radius).strokeBorder(active ? Color.copper : .clear, lineWidth: 2) }
    .contentShape(Rectangle())
  }
}

struct OrganizationGrid: View {
  let slug: String
  let streams: [OrganizationDetail.Stream]
  @State private var page = 0
  @State private var audible: String?

  var body: some View {
    let visible = streams.dropFirst(page * 4).prefix(4)
    GridPages(total: streams.count, page: page) { page = $0 }
    LazyVGrid(columns: [.init(.flexible()), .init(.flexible())], spacing: 10) {
      ForEach(visible) { stream in
        let channel = Channel(orgSlug: slug, streamSlug: stream.streamSlug)
        ChannelTile(channel: channel, title: stream.streamName.nonEmpty ?? stream.id.nonEmpty ?? slug,
                    audible: $audible)
      }
    }
    .onChange(of: streams.map(\.id)) { page = min(page, max(0, (streams.count - 1) / 4)) }
    .onChange(of: visible.map(\.id)) {
      if !visible.contains(where: { $0.id == audible }) { audible = nil }
    }
    .sensoryFeedback(.selection, trigger: audible)
    HStack {
      Text("Нажмите на канал для звука, ещё раз — для просмотра крупно.")
        .font(.footnote).foregroundStyle(Color.muted)
      if audible != nil {
        Button("Выключить звук", systemImage: "speaker.slash") { audible = nil }
          .font(.subheadline.bold()).buttonStyle(TextAction())
      }
    }
  }
}

private struct ChannelTile: View {
  let channel: Channel
  let title: String
  @Binding var audible: String?
  @Environment(Viewer.self) private var viewer
  @Environment(\.scenePhase) private var phase
  @State private var source = Resource<LiveSource>()

  var body: some View {
    let active = audible == channel.streamSlug
    let video = source.value.flatMap {
      Video.media($0.hlsUrl, quad: $0.feedMode == .composite ? 1 : nil)
    }
    Button {
      if video == nil || active { viewer.openChannel(channel) }
      else { audible = channel.streamSlug }
    } label: {
      LiveTile(title: title, video: video, active: active, sound: true,
               unavailable: "Открыть канал", loading: source.loading) {
        if video?.quad != nil {
          Text("Камера 1").frame(minHeight: 32)
        }
      }
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("tile-\(channel.id)")
    .accessibilityAddTraits(active ? .isSelected : [])
    .accessibilityHint(active || video == nil ? "Открыть канал" : "Включить звук")
    .task(id: phase) {
      guard phase == .active else { return }
      while !Task.isCancelled {
        // Обзор уже отфильтровал непубличные каналы. Конфигурация HLS
        // проверяет доступ ещё раз и может измениться при перезапуске эфира.
        await source.load(maxAge: 30) { try await API().liveSource(channel) }
        try? await Task.sleep(for: .seconds(source.value == nil ? 5 : 30))
      }
    }
  }
}
