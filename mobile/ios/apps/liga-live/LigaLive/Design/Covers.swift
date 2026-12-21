import SwiftUI

struct Cover: View {
  let image: URL?
  let badge: String
  var live = false
  var quad: Int? = nil
  var title: String? = nil
  var duration: Int? = nil
  var symbol = "video"
  var play = false
  var version = 0
  var initials: String? = nil

  var body: some View {
    Color.graphite
      .aspectRatio(16 / 9, contentMode: .fit)
      .overlay {
        RemoteImage(url: image, quad: quad, version: version) {
          ZStack {
            Color.graphite
            Circle().stroke(.white.opacity(0.09), lineWidth: 18).scaleEffect(1.4).offset(x: 80, y: 30)
            Circle().stroke(.white.opacity(0.16), lineWidth: 1).scaleEffect(1.12).offset(x: 80, y: 30)
            if let initials {
              Text(initials).font(.largeTitle.bold()).foregroundStyle(.white)
                .frame(width: 72, height: 72).background(.white.opacity(0.14), in: Circle())
            } else if !play {
              Image(systemName: symbol).font(.largeTitle).foregroundStyle(.white.opacity(0.9))
            }
          }
        }
      }
      .overlay {
        if play {
          Image(systemName: "play.fill")
            .font(title == nil ? .body : .title2)
            .foregroundStyle(Color.ink).padding(.leading, 3)
            .frame(width: title == nil ? 40 : 60, height: title == nil ? 40 : 60)
            .background(.regularMaterial, in: Circle()).accessibilityHidden(true)
        }
      }
      .overlay(alignment: .topLeading) {
        if !badge.isEmpty { LiveBadge(title: badge, active: live).padding(12) }
      }
      .overlay(alignment: .bottom) {
        HStack(alignment: .bottom, spacing: 6) {
          if let title {
            Text(title).font(.subheadline.bold()).lineLimit(2)
              .multilineTextAlignment(.leading).foregroundStyle(.white)
          }
          Spacer(minLength: 0)
          if let duration, duration > 0 {
            Text(playbackTime(duration)).font(.caption.monospacedDigit().bold()).foregroundStyle(.white)
              .padding(.horizontal, 7).padding(.vertical, 4)
              .background(.black.opacity(0.78), in: .rect(cornerRadius: 6))
          }
        }
        .padding(12)
        .background {
          if title != nil {
            LinearGradient(colors: [.clear, .black.opacity(0.8)], startPoint: .top, endPoint: .bottom)
              .padding(.top, -24)
          }
        }
      }
      .clipShape(.rect(cornerRadius: Layout.radius))
  }
}

struct EventCover: View {
  let event: Event
  var prominent = false
  var body: some View {
    let poster = API.media(event.posterUrl)
    Cover(image: poster ?? API.media(event.catalog?.thumbnailUrl),
          badge: event.badge, live: event.isLive,
          quad: poster == nil ? event.catalog?.thumbnailQuad : nil,
          title: prominent ? summary([event.title, event.city, event.dates]) : nil,
          symbol: "trophy")
  }
}

struct EventCard: View {
  let event: Event
  var prominent = false
  @Environment(Viewer.self) private var viewer

  var body: some View {
    Button { viewer.open(.event(event.id)) } label: {
      VStack(alignment: .leading, spacing: 7) {
        EventCover(event: event, prominent: prominent)
        if !prominent {
          Text(event.title).font(.headline)
          Text(event.details).font(.subheadline).foregroundStyle(Color.muted)
        }
      }
      .multilineTextAlignment(.leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("event-\(event.id)")
  }
}

struct StreamCard: View {
  let stream: PublicStream
  var prominent = false
  var updatedAt = Date.now
  @Environment(Viewer.self) private var viewer

  var body: some View {
    let active = stream.isLive != false
    Button { viewer.openChannel(stream.channel) } label: {
      VStack(alignment: .leading, spacing: 7) {
        Cover(image: API.media(stream.thumbnailUrl), badge: active ? "В эфире" : "Вне эфира",
              live: active, title: prominent ? summary([stream.orgName, stream.title]) : nil,
              play: active, version: active ? Int(updatedAt.timeIntervalSince1970 / 30) : 0)
        if !prominent {
          Text(stream.title).font(.headline)
          if stream.orgName != stream.title {
            Text(stream.orgName).font(.subheadline).foregroundStyle(Color.muted)
          }
        }
      }
      .multilineTextAlignment(.leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("channel-\(stream.id)")
  }
}

struct RecordingCard: View {
  let item: ArchiveItem
  var prominent = false
  @Environment(Viewer.self) private var viewer

  var body: some View {
    if item.ready {
      Button { viewer.open(.recording(item)) } label: { card }
        .buttonStyle(.plain)
        .accessibilityIdentifier("recording-\(item.id)")
    } else {
      card
    }
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 6) {
      Cover(image: item.preview, badge: item.status,
            title: prominent ? summary([item.orgName, item.name != item.orgName ? item.name : nil]) : nil,
            duration: item.ready ? item.recording?.duration : nil, play: item.ready)
      if !prominent {
        Text(item.name).font(.headline)
        Text(item.byline).font(.subheadline).foregroundStyle(Color.muted)
        Text(item.date).font(.footnote).foregroundStyle(Color.muted)
      }
    }
    .multilineTextAlignment(.leading)
    .contentShape(Rectangle())
  }
}
