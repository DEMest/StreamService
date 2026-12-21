import SwiftUI

struct CatalogQuery: Hashable {
  enum Kind { case events, athletes, map }

  let kind: Kind
  var text = ""
  var values: [String: String] = [:]

  var options: [(String, String)] {
    switch kind {
    case .events: [("", "Все"), ("broadcast", "В эфире"), ("upcoming", "Предстоящие"), ("past", "Прошедшие")]
    case .athletes: [("", "Все спортсмены"), ("local", "Наши"), ("uww", "Международные"), ("recordings", "С видеозаписями")]
    case .map: [("", "Всё время"), ("today", "Сегодня"), ("now", "Сейчас"), ("upcoming", "Ближайшие"), ("past", "Прошедшие")]
    }
  }

  var quick: String {
    get {
      if kind == .athletes { return values["recordings"] == "1" ? "recordings" : values["source"] ?? "" }
      if kind == .events && values["broadcast"] == "1" { return "broadcast" }
      return values["period"] ?? ""
    }
    set {
      if kind == .athletes {
        values["source"] = newValue == "recordings" ? nil : newValue.nonEmpty
        values["recordings"] = newValue == "recordings" ? "1" : nil
      } else {
        values["period"] = newValue == "broadcast" ? nil : newValue.nonEmpty
        if kind == .events { values["broadcast"] = newValue == "broadcast" ? "1" : nil }
      }
    }
  }

  var empty: Bool { text.nonEmpty == nil && values.isEmpty }
  var query: [URLQueryItem] {
    var items = [URLQueryItem]()
    if kind != .athletes { items.add("catalog", "world") }
    items.add("q", text.nonEmpty)
    for key in values.keys.sorted() { items.add(key, values[key]?.nonEmpty) }
    return items
  }

  var validationError: String? {
    for key in ["year", "birthYear", "birthYearFrom", "birthYearTo"] {
      if let value = values[key]?.nonEmpty {
        let minimum = key == "year" ? 1896 : 1900
        if !(minimum...2100).contains(Int(value) ?? 0) { return "Укажите год от \(minimum) до 2100" }
      }
    }
    if let from = values["from"], let to = values["to"], from > to { return "Дата окончания раньше даты начала" }
    if let from = values["birthYearFrom"], let to = values["birthYearTo"], from > to {
      return "Проверьте годы рождения"
    }
    return nil
  }
}

struct CatalogControls: View {
  @Binding var filters: CatalogQuery
  @State private var editing = false
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(spacing: Layout.gap) {
      ChoiceBar(choices: filters.options, selection: $filters.quick)
      HStack(spacing: 8) {
        SearchBox(label: filters.kind == .athletes ? "Фамилия или имя" : "Турнир или город", text: $filters.text)
        Button { editing = true } label: {
          HStack(spacing: 6) {
            Image(systemName: "slider.horizontal.3")
            if type < .xxLarge { Text("Фильтры") }
            if !filters.values.isEmpty { Text("\(filters.values.count)").foregroundStyle(Color.copper) }
          }
          .font(.subheadline.bold()).padding(.horizontal, 12).frame(minWidth: 46, minHeight: 46)
          .overlay { RoundedRectangle(cornerRadius: Layout.radius).strokeBorder(Color.line) }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Фильтры")
        .accessibilityIdentifier("catalogFilters")
      }
    }
    .sheet(isPresented: $editing) {
      CatalogFilterSheet(draft: filters) { filters = $0 }
        .presentationDragIndicator(.visible)
        .preferredColorScheme(.light)
    }
  }
}

private struct CatalogFilterSheet: View {
  @State var draft: CatalogQuery
  let apply: (CatalogQuery) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(AccountSession.self) private var account

  var body: some View {
    NavigationStack {
      Form {
        if draft.kind != .athletes {
          Section("Даты") {
            Picker("Период", selection: field("period")) {
              Text("Всё время").tag("")
              Text("Сегодня").tag("today")
              Text("Идут сейчас").tag("now")
              Text("Предстоящие").tag("upcoming")
              Text("Прошедшие").tag("past")
              Text("Текущий месяц").tag("month")
            }
            year("Год турнира", "year")
            date("С даты", "from")
            date("По дату", "to")
          }
        }
        Section("Соревнования") {
          TextField("Страна или код", text: field("country", max: 80), prompt: Text("Страна или код").foregroundColor(.muted))
          if draft.kind != .athletes {
            TextField("Код региона", text: field("regionCode", max: 32), prompt: Text("Код региона").foregroundColor(.muted))
            TextField("Город", text: field("city"), prompt: Text("Город").foregroundColor(.muted))
            Picker("Уровень", selection: field("level")) {
              Text("Все").tag("")
              Text("Международный").tag("international")
              Text("Региональный").tag("regional")
              Text("Местный").tag("local")
            }
          }
          TextField("Вид спорта", text: field("sport"), prompt: Text("Вид спорта").foregroundColor(.muted))
          TextField("Дисциплина", text: field("discipline"), prompt: Text("Дисциплина").foregroundColor(.muted))
          TextField("Возрастная категория", text: field("ageGroup", max: 50), prompt: Text("Возрастная категория").foregroundColor(.muted))
          if draft.kind != .map { TextField("Весовая категория", text: field("weightClass"), prompt: Text("Весовая категория").foregroundColor(.muted)) }
          if draft.kind == .events {
            TextField("Фамилия", text: field("lastName"), prompt: Text("Фамилия").foregroundColor(.muted))
            year("Год рождения", "birthYear")
          }
          if draft.kind == .map {
            year("Год рождения от", "birthYearFrom")
            year("Год рождения до", "birthYearTo")
          }
        }
        Section {
          if draft.kind == .events {
            Picker("Сортировка", selection: field("sort")) {
              Text("Рекомендуемые").tag("")
              Text("Сначала ранние").tag("date")
              Text("Сначала новые").tag("recent")
            }
          }
          Picker("Источник", selection: field("source")) {
            Text("Все").tag("")
            Text("Liga Live").tag("local")
            Text("Международные").tag("uww")
            if draft.kind != .athletes { Text("Исторический архив").tag("historical") }
          }
          if draft.kind != .athletes { toggle("Только наши эфиры", "broadcast") }
          toggle("С записями", "recordings")
          if draft.kind == .events && account.profileID != nil { toggle("Подписки", "subscriptions") }
        }
        Button("Сбросить фильтры") { draft.values = [:] }
      }
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("Фильтры")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } } }
      .safeAreaInset(edge: .bottom) {
        VStack {
          if let error = draft.validationError { Text(error).font(.footnote).foregroundStyle(Color.liveRed) }
          Button("Показать") {
            draft.values = draft.values.compactMapValues(\.nonEmpty)
            apply(draft)
            dismiss()
          }
          .buttonStyle(PrimaryButton()).disabled(draft.validationError != nil)
        }
        .padding(.horizontal).padding(.vertical, 8).background(.regularMaterial)
      }
    }
  }

  private func field(_ key: String, max: Int = 100) -> Binding<String> {
    Binding(get: { draft.values[key] ?? "" }, set: { draft.values[key] = $0.isEmpty ? nil : String($0.prefix(max)) })
  }

  private func year(_ label: String, _ key: String) -> some View {
    TextField(label, text: field(key, max: 4), prompt: Text(label).foregroundColor(.muted)).keyboardType(.numberPad)
  }

  private func toggle(_ label: String, _ key: String) -> some View {
    Toggle(label, isOn: Binding(get: { draft.values[key] != nil },
                                set: { draft.values[key] = $0 ? "1" : nil }))
  }

  private func date(_ label: String, _ key: String) -> some View {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.dateFormat = "yyyy-MM-dd"
    return HStack {
      if let value = draft.values[key], let date = format.date(from: value) {
        DatePicker(label, selection: Binding(get: { date }, set: { draft.values[key] = format.string(from: $0) }),
                   in: format.date(from: "1896-01-01")!...format.date(from: "2100-12-31")!, displayedComponents: .date)
        Button { draft.values[key] = nil } label: {
          Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("Убрать «\(label)»")
      } else {
        Button(label) { draft.values[key] = format.string(from: Date()) }
      }
    }
  }
}
