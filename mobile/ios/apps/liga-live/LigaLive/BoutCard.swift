import SwiftUI

struct BoutCard: View {
  let event: Event
  let bout: Bout
  let receivedAt: Date?
  let active: Bool
  @Binding var sound: Bool
  let onLike: (Bool, Int) -> Void

  @Environment(Viewer.self) private var viewer
  @Environment(AccountSession.self) private var account
  @Environment(\.dynamicTypeSize) private var type
  @State private var contentHeight: CGFloat = 0
  @State private var athlete: Athlete?
  @State private var flipped = false
  @State private var revoked = false
  @State private var offset: Double?
  @State private var failed = false
  @State private var prompt = false

  var body: some View {
    GeometryReader { area in
      let compact = area.size.height < 550 && !type.isAccessibilitySize
      ScrollView {
        VStack(spacing: compact ? 6 : 14) {
          HStack {
            let headings = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
            headings {
              Text("Ковёр \(bout.venueNumber)").font(.headline)
              if let weight = bout.weightClass { Text(weight).foregroundStyle(Color.muted) }
            }
            Spacer(minLength: 4)
            status.fixedSize(horizontal: true, vertical: false)
          }
          .font(.subheadline)
          .padding(.horizontal, 18)
          HStack(alignment: .top, spacing: 4) {
            corner(bout.redAthlete, label: bout.redLabel, color: .liveRed, compact: compact)
            if !type.isAccessibilitySize { score }
            corner(bout.blueAthlete, label: bout.blueLabel, color: .blueCorner, compact: compact)
          }
          .padding(.horizontal, 8)
          if type.isAccessibilitySize { score }
          front.padding(.horizontal, compact ? 12 : 0)
          Spacer(minLength: 0)
          if failed {
            Text("Не удалось изменить лайк. Попробуйте ещё раз.").font(.footnote).foregroundStyle(.red)
          }
          toolbar
        }
        .padding(.vertical, compact ? 4 : 12)
        .frame(minHeight: area.size.height)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
      }
      // На коротком экране не перехватываем свайп ленты, если карточка помещается целиком.
      .scrollDisabled(contentHeight <= area.size.height + 1)
      .scrollBounceBehavior(.basedOnSize)
    }
    .sensoryFeedback(.selection, trigger: bout.liked)
    .simultaneousGesture(DragGesture(minimumDistance: 56).onEnded { gesture in
      if abs(gesture.translation.width) > 2 * abs(gesture.translation.height),
         gesture.startLocation.x > 28, gesture.startLocation.y < 172, bout.status == "finished" { flipped.toggle() }
    })
    // Одну и ту же отметку можно выбрать повторно, в том числе после паузы.
    .onChange(of: flipped) { if flipped { offset = nil } }
    .sheet(isPresented: $flipped) {
      NavigationStack {
        Page(width: 620) {
          BoutBack(event: event, bout: bout) { start in
            offset = start
            flipped = false
          }
        }
        .navigationTitle("Схватка")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Закрыть") { flipped = false } }
      }
      .presentationDetents([.medium, .large])
    }
    .sheet(item: $athlete) { AthleteSheet(eventID: event.id, athlete: $0) }
    .alert("Войдите, чтобы поставить лайк", isPresented: $prompt) {
      Button("Войти") { viewer.open(.profile) }
      Button("Отмена", role: .cancel) {}
    }
  }

  @ViewBuilder private var status: some View {
    switch bout.status {
    case "live":
      LiveBadge()
    case "finished": Text("Завершена").foregroundStyle(Color.copper)
    default: Text("Ожидание").foregroundStyle(Color.muted)
    }
  }

  private func corner(_ person: Athlete?, label: String?, color: Color, compact: Bool) -> some View {
    Button { athlete = person } label: {
      VStack(spacing: compact ? 3 : 6) {
        AthleteAvatar(athlete: person, color: color, size: compact ? 46 : 66)
        Text(person?.lastName ?? label ?? "—")
          .font(.headline).lineLimit(type.isAccessibilitySize ? nil : 3).minimumScaleFactor(0.78)
          .fixedSize(horizontal: false, vertical: true)
        if let person {
          Text([person.firstName, person.school].compactMap { $0 }.joined(separator: type.isAccessibilitySize ? "\n" : " · "))
            .font(.caption).foregroundStyle(Color.muted).lineLimit(type.isAccessibilitySize ? nil : 2)
        }
      }
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.plain)
    .disabled(person == nil)
    .accessibilityLabel(person.map { "\($0.firstName) \($0.lastName)" } ?? label ?? "Участник не указан")
  }

  private var score: some View {
    VStack(spacing: 5) {
      let value = ["live", "finished"].contains(bout.status) ? "\(bout.redScore) : \(bout.blueScore)" : "—"
      Text(value)
        .font(.system(size: 42, weight: .heavy, design: .rounded)).monospacedDigit()
        .lineLimit(1).minimumScaleFactor(0.55).contentTransition(.numericText())
        .accessibilityIdentifier("boutScore")
      TimelineView(.periodic(from: .now, by: 1)) { context in
        if let time = time(at: context.date) {
          Text(time).monospacedDigit().foregroundStyle(Color.copper).font(.subheadline.bold())
        }
      }
      if let clock = bout.clock, bout.status == "live" {
        Text("Период \(clock.period)").font(.caption).foregroundStyle(Color.muted)
      }
    }
    .frame(maxWidth: .infinity)
  }

  private func time(at date: Date) -> String? {
    let seconds: Int
    if bout.status == "live", let clock = bout.clock {
      let elapsed = clock.running ? date.timeIntervalSince(receivedAt ?? date) : 0
      seconds = max(0, Int(ceil(Double(clock.remainingMs) / 1000 - elapsed)))
    } else if let start = Date.server(bout.startedAt) {
      seconds = max(0, Int((Date.server(bout.endedAt) ?? date).timeIntervalSince(start)))
    } else {
      return Date.server(bout.scheduledAt)?.formatted(date: .omitted, time: .shortened)
    }
    return String(format: "%02d:%02d", seconds / 60, seconds % 60)
  }

  private var scoreboard: String {
    let red = bout.redAthlete?.lastName ?? "Красный"
    let blue = bout.blueAthlete?.lastName ?? "Синий"
    return "\(red)   \(bout.redScore) : \(bout.blueScore)   \(blue)"
  }

  @ViewBuilder private var front: some View {
    if revoked {
      Text("Трансляция недоступна").foregroundStyle(Color.muted)
    } else if let video = bout.video, active {
      MatchPlayer(video: video, live: bout.status == "live", startAt: offset, sound: $sound,
                  scoreboard: scoreboard, thumbnail: API.media(bout.thumbnailUrl))
        .aspectRatio(16 / 9, contentMode: .fit)
    } else if let url = API.media(bout.thumbnailUrl), bout.video != nil {
      Color.black.aspectRatio(16 / 9, contentMode: .fit)
        .overlay { RemoteImage(url: url, quad: bout.video?.quad) { ProgressView() } }.clipped()
    } else {
      VStack(spacing: 12) {
        if bout.status == "finished" {
          Label("Запись пока недоступна", systemImage: "video.slash")
        } else if bout.status == "live" {
          Text("Табло").font(.headline)
        } else {
          Label("Схватка ещё не началась", systemImage: "clock")
        }
        ForEach(Array((bout.recentActions ?? []).prefix(3).enumerated()), id: \.offset) { _, action in
          HStack {
            Text(action.kind == "start" ? "Начало" : action.kind == "finish" ? "Итог" : "Счёт")
            Spacer()
            Text("\(action.redScore) : \(action.blueScore)").bold().monospacedDigit()
          }
        }
      }
      .padding(22).frame(maxWidth: .infinity)
      .background(Color.panel, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, 16)
    }
    VStack(alignment: .leading, spacing: 5) {
      Text(event.title).font(.headline).lineLimit(type.isAccessibilitySize ? nil : 2)
      Text(event.sport).font(.subheadline).foregroundStyle(Color.muted)
      if bout.status == "finished", let side = bout.winner,
         let winner = side == "red" ? bout.redAthlete : side == "blue" ? bout.blueAthlete : nil {
        Label("\(winner.firstName) \(winner.lastName)", systemImage: "trophy.fill").foregroundStyle(Color.copper)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18)
  }

  private var toolbar: some View {
    HStack(spacing: 18) {
      Button {
        if account.profileID == nil { prompt = true }
        else { Task { await toggleLike() } }
      } label: {
        Label(String(bout.likeCount), systemImage: bout.liked ? "heart.fill" : "heart")
          .foregroundStyle(bout.liked ? Color.liveRed : Color.ink)
      }
      .buttonStyle(TextAction())
      .accessibilityLabel(bout.liked ? "Убрать лайк" : "Поставить лайк")
      .disabled(account.busy)
      if let partner = event.partner, !flipped {
        AsyncImage(url: API.media(partner.logoUrl)) { image in
          image.resizable().scaledToFit()
        } placeholder: { EmptyView() }
        .frame(maxWidth: 75, maxHeight: 34)
      }
      Spacer()
      if bout.status == "finished" && bout.video != nil {
        Button("Моменты", systemImage: "play.rectangle.on.rectangle") { flipped = true }
          .buttonStyle(TextAction()).accessibilityIdentifier("flipBout")
      } else if active, !revoked, bout.status == "live", let channel = Channel.live(bout.video?.url) {
        ChannelChat(channel: channel) { revoked = true }.id(channel)
      }
    }
    .font(.subheadline.bold()).frame(minHeight: 44).padding(.horizontal, 20)
  }

  private func toggleLike() async {
    struct Result: Decodable { let liked: Bool; let likeCount: Int }
    failed = false
    do {
      let result: Result = try await account.viewerRequest("\(event.path)/bouts/\(bout.id)/like",
                                                           method: bout.liked ? "DELETE" : "PUT")
      onLike(result.liked, result.likeCount)
    } catch { failed = true }
  }
}
