import Foundation

// Только идентификатор публичного эфира и позиция. Подписанные адреса HLS не сохраняем.
struct ResumeStore {
  private struct Entry: Codable {
    let id: String
    let seconds: Double
  }

  private let storage: UserDefaults
  private let key = "archive.recent"

  init(storage: UserDefaults = .standard) { self.storage = storage }

  private var entries: [Entry] {
    guard let bytes = storage.data(forKey: key) else { return [] }
    return (try? JSONDecoder().decode([Entry].self, from: bytes)) ?? []
  }

  func position(for id: String) -> Double {
    entries.first { $0.id == id }?.seconds ?? 0
  }

  func save(_ id: String, seconds: Double, duration: Double) {
    guard seconds.isFinite, duration.isFinite, duration > 0 else { return }
    var list = entries.filter { $0.id != id }
    if seconds >= 3 && seconds < duration - 3 {
      list.insert(Entry(id: id, seconds: seconds), at: 0)
    }
    if let bytes = try? JSONEncoder().encode(Array(list.prefix(50))) { storage.set(bytes, forKey: key) }
  }
}
