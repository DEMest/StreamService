import SwiftUI

struct ArchiveHighlights: Decodable {
  struct Action: Decodable {
    let actionId: String
    let points: Int
    let corner: String
    let startsAt: String
    let endsAt: String
  }

  struct Moment: Identifiable {
    let id: String
    let points: Int
    let corner: String
    let offset: TimeInterval

    var time: String {
      String(format: "%02d:%02d", Int(offset) / 60, Int(offset) % 60)
    }
  }

  let recordingAvailable: Bool
  let highlights: [Action]

  func moments(startedAt: String?, endedAt: String?) -> [Moment] {
    guard recordingAvailable, let start = Date.server(startedAt), let end = Date.server(endedAt) else { return [] }
    // Порядок задаёт организатор. Границы фрагментов уже рассчитаны на сервере.
    return Array(highlights.compactMap { action -> Moment? in
      guard action.points > 0, ["red", "blue"].contains(action.corner),
            let from = Date.server(action.startsAt), let to = Date.server(action.endsAt),
            start <= from, from < to, to <= end else { return nil }
      let offset = (from.timeIntervalSince(start) * 1000).rounded() / 1000
      return Moment(id: action.actionId, points: action.points, corner: action.corner, offset: offset)
    }.prefix(6))
  }
}

struct BoutBack: View {
  let event: Event
  let bout: Bout
  let play: (Double) -> Void

  @State private var response: ArchiveHighlights?
  @State private var failed = false
  @State private var retry = 0

  var body: some View {
    VStack(spacing: 16) {
      if bout.status == "finished", bout.video != nil {
        VStack(spacing: 16) {
          Text("Лучшие моменты").font(.headline)
          if let response {
            if response.recordingAvailable {
              grid(response.moments(startedAt: bout.startedAt, endedAt: bout.endedAt))
            } else {
              unavailable
            }
          } else if failed {
            Text("Не удалось загрузить моменты").foregroundStyle(Color.muted)
            Button("Повторить") { retry += 1 }.buttonStyle(TextAction())
          } else {
            ProgressView()
          }
          if response?.recordingAvailable != false {
            Button("Смотреть целиком", systemImage: "play.fill") { play(0) }
              .buttonStyle(PrimaryButton())
          }
        }
        .task(id: retry) { await load() }
      } else {
        unavailable
      }

      if let partner = event.partner {
        Divider()
        HStack(spacing: 12) {
          AsyncImage(url: API.media(partner.logoUrl)) { image in
            image.resizable().scaledToFit()
          } placeholder: {
            Color.clear
          }
          .frame(width: 48, height: 48)
          .clipShape(RoundedRectangle(cornerRadius: 8))
          VStack(alignment: .leading, spacing: 4) {
            Text("Партнёр турнира").font(.caption).foregroundStyle(Color.muted)
            Text(partner.text).font(.subheadline.weight(.medium))
          }
          Spacer()
          if let url = API.media(partner.link) {
            Link(destination: url) {
              Label("Перейти к партнёру", systemImage: "arrow.up.right.square")
                .labelStyle(.iconOnly).font(.title2).frame(width: 44, height: 44).contentShape(Rectangle())
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity)
  }

  private var unavailable: some View {
    Label("Запись пока недоступна", systemImage: "video.slash").foregroundStyle(Color.muted)
  }

  @ViewBuilder private func grid(_ moments: [ArchiveHighlights.Moment]) -> some View {
    if !moments.isEmpty {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3)) {
        ForEach(Array(moments.enumerated()), id: \.element.id) { index, moment in
          Button {
            play(moment.offset)
          } label: {
            VStack(spacing: 8) {
              Label("+\(moment.points)", systemImage: "play.fill")
                .font(.headline).foregroundStyle(moment.corner == "red" ? Color.red : Color.blue)
              Text(moment.time).font(.subheadline.monospacedDigit())
            }
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity)
            .background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Момент \(index + 1), \(moment.time), +\(moment.points)")
          .accessibilityIdentifier("highlight.\(index)")
        }
      }
    }
  }

  private func load() async {
    failed = false
    do {
      let result: ArchiveHighlights = try await API().request("\(event.path)/bouts/\(bout.id)/highlights")
      if !Task.isCancelled { response = result }
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}
