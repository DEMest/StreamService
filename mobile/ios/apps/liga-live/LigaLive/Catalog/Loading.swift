import Foundation
import Observation

@MainActor @Observable
final class Resource<Value> {
  private(set) var value: Value?
  private(set) var error: String?
  private(set) var loading = false
  private(set) var updatedAt = Date.distantPast
  private var generation = 0

  func reset() {
    generation += 1
    value = nil
    error = nil
    loading = false
    updatedAt = .distantPast
  }

  func load(force: Bool = false, maxAge: TimeInterval = 30,
            _ fetch: () async throws -> Value) async {
    guard force || value == nil || Date.now.timeIntervalSince(updatedAt) >= maxAge else { return }
    generation += 1
    let current = generation
    loading = true
    error = nil
    defer { if current == generation { loading = false } }
    do {
      let response = try await fetch()
      guard !Task.isCancelled, current == generation else { return }
      value = response
      updatedAt = .now
    } catch {
      guard !Task.isCancelled, current == generation else { return }
      if let api = error as? APIError, api.accessRevoked {
        // Отзыв доступа должен убрать уже открытый плеер, в отличие от потери сети.
        value = nil
        updatedAt = .distantPast
      }
      self.error = loadError(error)
    }
  }
}

func loadError(_ error: Error) -> String {
  if let code = (error as? APIError)?.status {
    if [403, 404, 410].contains(code) { return "Материал недоступен" }
    if code == 429 { return "Слишком много запросов. Попробуйте чуть позже." }
    if code == 401 { return "Войдите в аккаунт ещё раз" }
  }
  if let url = error as? URLError, url.code != .badServerResponse {
    return "Нет соединения. Проверьте подключение к интернету."
  }
  return "Не удалось загрузить данные"
}

@MainActor @Observable
final class ViewerLibrary {
  let records = Resource<[ArchiveItem]>()
  let streams = CardPager<PublicStream>()
  let headlines = Resource<[Event]>()
  let liveEvents = CardPager<Event>()
  let organizations = Resource<[Organization]>()

  func resetPersonalizedData() {
    headlines.reset()
    streams.reset()
    liveEvents.reset()
  }

  func archive(force: Bool = false) async {
    await records.load(force: force) {
      let items: [ArchiveItem] = try await API().request("public/broadcasts")
      return items.filter { $0.recording != nil }
    }
  }

  func live(_ account: AccountSession, more: Bool = false, force: Bool = false) async {
    guard more || force || streams.stale else { return }
    await streams.load(more: more, keep: true, refreshPages: true) { cursor in
      var query = [URLQueryItem]()
      query.add("cursor", cursor)
      return try await API().request("public/streams/live", access: account.personalizedAccess(), query: query)
    }
  }

  func eventsOnAir(_ account: AccountSession, more: Bool = false, force: Bool = false) async {
    guard more || force || liveEvents.stale else { return }
    await liveEvents.load(more: more, keep: true, refreshPages: true) { cursor in
      var query = [URLQueryItem(name: "mode", value: "live")]
      query.add("cursor", cursor)
      return try await API().request("public/events", access: account.personalizedAccess(), query: query)
    }
  }
}
