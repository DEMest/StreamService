import SwiftUI

struct Tournaments: View {
  let access: String?
  @State private var events: [Event] = []
  @State private var nextCursor: String?
  @State private var loading = false
  @State private var failed = false

  private struct EventPage: Decodable {
    let items: [Event]
    let nextCursor: String?
  }

  private struct Event: Decodable, Identifiable {
    let id: String
    let title: String
    let sport: String
    let city: String?
    let startsOn: String
    let isLive: Bool
  }

  var body: some View {
    Page(title: "Турниры") {
      ForEach(events) { event in
        VStack(alignment: .leading, spacing: 12) {
          HStack {
            Text(event.sport).foregroundStyle(Color.gold)
            Spacer()
            if event.isLive {
              Label("В эфире", systemImage: "dot.radiowaves.left.and.right")
                .foregroundStyle(.red)
            }
          }
          .font(.subheadline.weight(.semibold))
          Text(event.title).font(.title2.bold())
          Text([event.city, date(event.startsOn)].compactMap { $0 }.joined(separator: " · "))
            .font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(20)
        .background(Color.panel, in: RoundedRectangle(cornerRadius: 18))
      }
      if loading {
        ProgressView().frame(maxWidth: .infinity)
      } else if failed {
        Text("Не удалось загрузить турниры").foregroundStyle(.secondary)
        Button("Повторить") { Task { await load(cursor: nextCursor) } }
      } else if events.isEmpty {
        Text("Пока нет опубликованных турниров").foregroundStyle(.secondary)
      } else if let nextCursor {
        Button("Показать ещё") { Task { await load(cursor: nextCursor) } }
      }
    }
    .refreshable { await load() }
    .task { if events.isEmpty { await load() } }
  }

  private func date(_ day: String) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "ru_RU")
    formatter.dateFormat = "yyyy-MM-dd"
    guard let date = formatter.date(from: day) else { return day }
    formatter.dateFormat = "d MMMM yyyy"
    return formatter.string(from: date)
  }

  private func load(cursor: String? = nil) async {
    guard !loading else { return }
    loading = true
    failed = false
    defer { loading = false }
    do {
      let query = cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? []
      let page: EventPage = try await API().request("public/events", access: access, query: query)
      guard !Task.isCancelled else { return }
      events = cursor == nil ? page.items : events + page.items
      nextCursor = page.nextCursor
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}
