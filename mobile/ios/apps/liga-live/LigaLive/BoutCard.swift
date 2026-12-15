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
  @State private var athlete: Athlete?
  @State private var flipped = false
  @State private var offset: Double?
  @State private var failed = false
  @State private var prompt = false

  var body: some View {
    GeometryReader { area in
      ScrollView {
        VStack(spacing: 14) {
          HStack {
            Text("Ковёр \(bout.venueNumber)").font(.headline)
            if let weight = bout.weightClass { Text(weight).foregroundStyle(.secondary) }
            Spacer()
            status
          }
          .font(.subheadline)
          .padding(.horizontal, 18)
          HStack(alignment: .top, spacing: 4) {
            corner(bout.redAthlete, color: .red)
            score
            corner(bout.blueAthlete, color: .blue)
          }
          .padding(.horizontal, 8)
          if flipped {
            BoutBack(event: event, bout: bout) { start in
              offset = start
              flipped = false
            }
            .padding(.horizontal, 16)
          } else {
            front
          }
          Spacer(minLength: 0)
          if failed {
            Text("Не удалось изменить лайк. Попробуйте ещё раз.").font(.footnote).foregroundStyle(.red)
          }
          toolbar
        }
        .padding(.vertical, 12)
        .frame(minHeight: area.size.height)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .simultaneousGesture(DragGesture(minimumDistance: 56).onEnded { gesture in
      if abs(gesture.translation.width) > 2 * abs(gesture.translation.height),
         gesture.startLocation.y < 172 { flipped.toggle() }
    })
    .sheet(item: $athlete) { AthleteSheet(eventID: event.id, athlete: $0) }
    .alert("Войдите, чтобы поставить лайк", isPresented: $prompt) {
      Button("Войти") { viewer.tab = .profile }
      Button("Отмена", role: .cancel) {}
    }
  }

  @ViewBuilder private var status: some View {
    switch bout.status {
    case "live":
      Text("●  LIVE").font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
        .background(Color.red, in: Capsule())
    case "finished": Text("Завершена").foregroundStyle(Color.gold)
    default: Text("Ожидание").foregroundStyle(.secondary)
    }
  }

  private func corner(_ person: Athlete?, color: Color) -> some View {
    Button { athlete = person } label: {
      VStack(spacing: 6) {
        AthleteAvatar(athlete: person, color: color, size: flipped ? 44 : 66)
        Text(person?.lastName ?? "—").font(.headline).lineLimit(1).minimumScaleFactor(0.65)
        if let person, !flipped {
          Text([person.firstName, person.school].compactMap { $0 }.joined(separator: " · "))
            .font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }
      }
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.plain)
    .disabled(person == nil)
    .accessibilityLabel(person.map { "\($0.firstName) \($0.lastName)" } ?? "Участник не указан")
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
          Text(time).monospacedDigit().foregroundStyle(Color.gold).font(.subheadline.bold())
        }
      }
      if let clock = bout.clock, bout.status == "live" {
        Text("Период \(clock.period)").font(.caption).foregroundStyle(.secondary)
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
    if let video = bout.video, active, athlete == nil {
      MatchPlayer(video: video, live: bout.status == "live", startAt: offset, sound: $sound,
                  scoreboard: scoreboard, thumbnail: API.media(bout.thumbnailUrl))
        .aspectRatio(16 / 9, contentMode: .fit)
    } else if let url = API.media(bout.thumbnailUrl), bout.video != nil {
      Color.black.aspectRatio(16 / 9, contentMode: .fit)
        .overlay { AsyncImage(url: url) { image in image.resizable().scaledToFit() } placeholder: { ProgressView() } }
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
      Text(event.title).font(.headline)
      Text(event.sport).font(.subheadline).foregroundStyle(.secondary)
      if bout.status == "finished", let side = bout.winner,
         let winner = side == "red" ? bout.redAthlete : side == "blue" ? bout.blueAthlete : nil {
        Label("\(winner.firstName) \(winner.lastName)", systemImage: "trophy.fill").foregroundStyle(Color.gold)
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
          .foregroundStyle(bout.liked ? Color.red : Color.white)
      }
      .accessibilityLabel(bout.liked ? "Убрать лайк" : "Поставить лайк")
      .disabled(account.busy)
      if let partner = event.partner, !flipped {
        AsyncImage(url: API.media(partner.logoUrl)) { image in
          image.resizable().scaledToFit()
        } placeholder: { EmptyView() }
        .frame(maxWidth: 75, maxHeight: 34)
      }
      Spacer()
      Button(flipped ? "На лицевую" : "Оборот", systemImage: "arrow.triangle.2.circlepath") { flipped.toggle() }
        .accessibilityIdentifier("flipBout")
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
