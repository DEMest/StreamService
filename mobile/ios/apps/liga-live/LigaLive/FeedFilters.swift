import SwiftUI

struct FeedFilters: Equatable {
  var archive = false
  var query = ""
  var surname = ""
  var sports: Set<String> = []
  var regions: Set<String> = []
  var years: Set<String> = []
  var weight = ""
  var school = ""
  var venue = ""
  var athlete: Athlete?

  var hasSelection: Bool {
    !sports.isEmpty || !regions.isEmpty || !years.isEmpty || !weight.isEmpty ||
      !surname.isEmpty || !school.isEmpty || !venue.isEmpty
  }

  var eventQuery: [URLQueryItem] {
    var items = [URLQueryItem]()
    items.add("q", query)
    items.add("sport", sports.first)
    items.add("regionCode", regions.first)
    items.add("birthYear", years.first)
    items.add("weightClass", weight)
    items.add("lastName", surname)
    return items
  }

  var boutQuery: [URLQueryItem] {
    var items = [URLQueryItem]()
    items.add("q", surname)
    items.add("athleteId", athlete?.id)
    items.add("birthYear", years.first)
    items.add("venueNumber", venue)
    items.add("weightClass", weight)
    items.add("school", school)
    return items
  }

  var globalQuery: [URLQueryItem] {
    var items = [URLQueryItem]()
    items.add("q", query)
    for sport in sports.sorted() { items.add("sport", sport) }
    for region in regions.sorted() { items.add("regionCode", region) }
    for year in years.sorted() { items.add("birthYear", year) }
    return items
  }

  func matches(_ bout: Bout, event: Event) -> Bool {
    let name = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let byTitle = name.isEmpty || event.title.localizedCaseInsensitiveContains(name)
    if byTitle && years.isEmpty { return true }
    return [bout.redAthlete, bout.blueAthlete].compactMap { $0 }.contains { athlete in
      let info = [athlete.firstName, athlete.lastName, athlete.school].compactMap { $0 }.joined(separator: " ")
      return (years.isEmpty || years.contains(String(athlete.birthYear ?? 0)))
        && (byTitle || info.localizedCaseInsensitiveContains(name))
    }
  }
}

struct FeedOptions: Decodable {
  var sports: [String] = []
  var regionCodes: [String] = []
  var birthYears: [Int] = []

  mutating func include(_ events: [Event]) {
    sports = Set(sports + events.map(\.sport)).sorted()
    regionCodes = Set(regionCodes + events.compactMap(\.regionCode)).sorted()
    for event in events {
      if let start = event.birthYearFrom, let end = event.birthYearTo,
         start <= end, start >= 1900, end <= 2100 {
        birthYears = Set(birthYears + Array(start...end)).sorted(by: >)
      }
    }
  }
}

struct BoutOptions: Decodable {
  var weightClasses: [String] = []
  var schools: [String] = []
}

struct FilterButton: View {
  let active: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: "slider.horizontal.3")
        .foregroundStyle(active ? Color.white : Color.ink)
        .frame(width: 44, height: 44).contentShape(Rectangle())
        .background(active ? Color.copper : Color.panel, in: Circle())
    }
    .accessibilityLabel("Фильтры")
  }
}

struct FilterSheet: View {
  enum Mode { case event, global, bouts }
  @Binding var filters: FeedFilters
  let mode: Mode
  let options: FeedOptions
  var bouts = BoutOptions()
  var venues: [Venue] = []

  @Environment(\.dismiss) private var dismiss
  @State private var draft = FeedFilters()

  var body: some View {
    NavigationStack {
      Form {
        if mode == .event {
          TextField("Фамилия спортсмена", text: $draft.surname, prompt: Text("Фамилия спортсмена").foregroundColor(.muted))
        }
        if mode == .bouts {
          picker("Ковёр", values: venues.map { String($0.number) }, selection: $draft.venue)
          picker("Школа", values: bouts.schools, selection: $draft.school)
        }
        if mode != .global {
          picker("Весовая категория", values: bouts.weightClasses, selection: $draft.weight)
        }
        if mode != .bouts {
          choices("Вид спорта", options.sports, $draft.sports)
          choices("Регион", options.regionCodes, $draft.regions)
        }
        choices("Год рождения", options.birthYears.map(String.init), $draft.years)
        Button("Сбросить фильтры") {
          draft = FeedFilters(archive: draft.archive, query: draft.query)
        }
      }
      .navigationTitle("Фильтры").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Применить") {
            if draft.surname != filters.surname { draft.athlete = nil }
            filters = draft
            dismiss()
          }
        }
      }
      .onAppear { draft = filters }
    }
  }

  @ViewBuilder private func picker(_ label: String, values: [String], selection: Binding<String>) -> some View {
    if values.isEmpty {
      TextField(label, text: selection, prompt: Text(label).foregroundColor(.muted)).onChange(of: selection.wrappedValue) {
        selection.wrappedValue = String(selection.wrappedValue.prefix(100))
      }
    } else {
      Picker(label, selection: selection) {
        Text("Все").tag("")
        ForEach(values, id: \.self) { Text($0).tag($0) }
      }
    }
  }

  @ViewBuilder private func choices(_ title: String, _ values: [String], _ selection: Binding<Set<String>>) -> some View {
    if mode == .global && !values.isEmpty {
      Section(title) {
        ForEach(values, id: \.self) { value in
          Button {
            if !selection.wrappedValue.insert(value).inserted { selection.wrappedValue.remove(value) }
          } label: {
            HStack {
              Text(value).foregroundStyle(Color.ink)
              Spacer()
              if selection.wrappedValue.contains(value) { Image(systemName: "checkmark") }
            }
          }
        }
      }
    } else {
      picker(title, values: values, selection: Binding(
        get: { selection.wrappedValue.first ?? "" }, set: { selection.wrappedValue = $0.isEmpty ? [] : [$0] }
      ))
    }
  }
}
