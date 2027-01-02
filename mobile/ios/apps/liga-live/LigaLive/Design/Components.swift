import SwiftUI

extension Color {
  static let ink = Color(rgb: 0x191A1C)
  static let muted = Color(rgb: 0x606264)
  static let panel = Color(rgb: 0xF5F5F5)
  static let line = Color(rgb: 0xE5E5E5)
  static let copper = Color(rgb: 0x995539)
  static let liveRed = Color(rgb: 0xC6293A)
  static let graphite = Color(rgb: 0x515D61)
  static let blueCorner = Color(rgb: 0x2257B8)

  private init(rgb: Int) {
    self.init(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
              blue: Double(rgb & 255) / 255)
  }
}

enum Layout {
  static let gutter: CGFloat = 16
  static let radius: CGFloat = 11
  static let gap: CGFloat = 12
  static let cardGap: CGFloat = 22
}

struct Heading: View {
  let text: String
  var large = true

  init(_ text: String, large: Bool = true) {
    self.text = text
    self.large = large
  }

  var body: some View {
    Text(text.uppercased(with: Locale(identifier: "ru_RU")))
      .font(large ? .title.weight(.black) : .title2.weight(.heavy))
      .fontWidth(.compressed)
      .foregroundStyle(Color.ink)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityLabel(text)
      .accessibilityAddTraits(.isHeader)
  }
}

struct Page<Content: View>: View {
  var title = ""
  var width: CGFloat = 1024
  @ViewBuilder let content: () -> Content
  @Environment(Viewer.self) private var viewer
  @Environment(\.viewerTab) private var tab
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ScrollViewReader { reader in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if !title.isEmpty { Heading(title) }
          content()
        }
        .frame(maxWidth: width, alignment: .leading)
        .padding(.horizontal, Layout.gutter)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity)
        .id("top")
      }
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: viewer.scrollToTop) {
        guard viewer.tab == tab else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { reader.scrollTo("top", anchor: .top) }
      }
    }
  }
}

extension View {
  // Один элемент ForEach соответствует одной строке даже при смене фильтра в LazyVStack.
  func separatedRow(spacing: CGFloat = 16) -> some View {
    padding(.bottom, spacing)
      .overlay(alignment: .bottom) { Rectangle().fill(Color.line).frame(height: 1) }
  }
}

private struct FormFieldFocus: ViewModifier {
  @FocusState private var active: Bool

  func body(content: Content) -> some View {
    content.focused($active).formField { active = true }
  }
}

extension View {
  // У TextField сама строка ввода бывает вдвое ниже белой области вокруг неё.
  // Открываем клавиатуру и при касании отступов, сохраняя системный выбор текста.
  func inputArea(height: CGFloat = 44, activate: @escaping () -> Void) -> some View {
    frame(minHeight: height).contentShape(Rectangle()).onTapGesture(perform: activate)
  }

  func formField(activate: @escaping () -> Void) -> some View {
    inputArea(height: 48, activate: activate)
      .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 2, trailing: 16))
  }

  func formField() -> some View { modifier(FormFieldFocus()) }
}

struct TextAction: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .frame(minWidth: 44, minHeight: 44)
      .contentShape(Rectangle())
      .opacity(!enabled ? 0.53 : configuration.isPressed ? 0.64 : 1)
  }
}

struct PrimaryButton: ButtonStyle {
  var outlined = false
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.subheadline.bold()).multilineTextAlignment(.center)
      .padding(.horizontal, 10).padding(.vertical, 8)
      .frame(maxWidth: .infinity, minHeight: 46)
      .foregroundStyle(enabled ? (outlined ? Color.ink : Color.white) : Color.muted)
      .background(enabled ? (outlined ? Color.white : Color.copper) : Color.line,
                  in: .rect(cornerRadius: Layout.radius))
      .overlay { if outlined { RoundedRectangle(cornerRadius: Layout.radius).strokeBorder(Color.line) } }
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.72 : 1)
  }
}

struct AdaptiveRow<Content: View>: View {
  @Environment(\.dynamicTypeSize) private var size
  @ViewBuilder let content: () -> Content

  var body: some View {
    let layout = size >= .xxLarge ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
    layout { content() }
  }
}

struct SectionTitle: View {
  let text: String
  var action: String? = nil
  var open: (() -> Void)? = nil

  init(_ text: String, action: String? = nil, open: (() -> Void)? = nil) {
    self.text = text
    self.action = action
    self.open = open
  }

  var body: some View {
    HStack {
      Text(text).font(.title3.bold()).accessibilityAddTraits(.isHeader)
      Spacer(minLength: 4)
      if let action, let open {
        Button(action, systemImage: "arrow.right", action: open)
          .labelStyle(.trailingIcon).font(.subheadline.bold()).buttonStyle(TextAction())
      }
    }
  }
}

struct TrailingIcon: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 7) { configuration.title; configuration.icon }
  }
}

extension LabelStyle where Self == TrailingIcon {
  static var trailingIcon: TrailingIcon { .init() }
}

struct ChoiceBar: View {
  let choices: [(key: String, label: String)]
  @Binding var selection: String

  var body: some View {
    ScrollViewReader { reader in
      ScrollView(.horizontal) {
        HStack(spacing: 2) {
          ForEach(choices, id: \.key) { choice in
            let active = selection == choice.key
            Button {
              selection = choice.key
            } label: {
              Text(choice.label)
                .font(.footnote.weight(.semibold))
                .fixedSize().padding(.horizontal, 10).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                .foregroundStyle(active ? Color.white : Color.ink)
                .background(active ? Color.ink : .clear, in: Capsule())
                .contentShape(Capsule())
            }
            .accessibilityAddTraits(active ? .isSelected : [])
            .id(choice.key)
          }
        }
        .padding(3)
      }
      .scrollIndicators(.hidden)
      .background(Color.panel, in: Capsule())
      .clipShape(Capsule())
      .onChange(of: selection, initial: true) { reader.scrollTo(selection) }
      .sensoryFeedback(.selection, trigger: selection)
    }
  }
}

struct LiveBadge: View {
  var title = "В эфире"
  var active = true

  var body: some View {
    HStack(spacing: 5) {
      if active { Circle().fill(.white).frame(width: 6, height: 6).accessibilityHidden(true) }
      Text(title).font(.caption.bold())
    }
    .foregroundStyle(.white)
    .padding(.horizontal, 9).padding(.vertical, 5)
    .background(active ? Color.liveRed : Color.ink.opacity(0.9), in: .rect(cornerRadius: 6))
  }
}

struct RetryNotice: View {
  let message: String
  let retry: () async -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(message).font(.subheadline).foregroundStyle(Color.muted)
      Button { Task { await retry() } } label: {
        Label("Повторить", systemImage: "arrow.clockwise").frame(minHeight: 44).contentShape(Rectangle())
      }
      .font(.subheadline.bold())
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct EmptyState: View {
  let title: String
  var description: String? = nil
  var action: String? = nil
  var open: (() -> Void)? = nil

  var body: some View {
    VStack(alignment: .leading, spacing: Layout.gap) {
      Text(title).font(.title3.bold())
      if let description { Text(description).foregroundStyle(Color.muted).font(.callout) }
      if let action, let open {
        Button(action, action: open).buttonStyle(PrimaryButton()).frame(maxWidth: 250)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.vertical, 16)
  }
}

struct EmptyCatalog: View {
  let title: String
  let detail: String
  var tournaments = false
  @Environment(Viewer.self) private var viewer

  var body: some View {
    VStack(alignment: .leading, spacing: Layout.gap) {
      Text("LIGA LIVE").font(.caption.bold()).tracking(1).foregroundStyle(Color.copper)
      Heading(title)
      Text(detail).font(.callout).foregroundStyle(Color.muted)
      AdaptiveRow {
        Button(tournaments ? "К турнирам" : "К трансляциям", systemImage: "arrow.right") {
          viewer.root(tournaments ? .events : .live)
        }
        .labelStyle(.trailingIcon).buttonStyle(PrimaryButton())
        Button("Архив записей") { viewer.root(.archive) }.buttonStyle(PrimaryButton(outlined: true))
      }
    }
    .padding(.top, 12)
  }
}

struct LoadingIndicator: View {
  var body: some View {
    ProgressView("Загрузка…").font(.subheadline)
      .frame(maxWidth: .infinity).padding(.vertical, 24)
  }
}

struct PageEnd<Item: Identifiable & Decodable>: View where Item.ID == String {
  let pager: CardPager<Item>
  let load: (Bool) async -> Void

  var body: some View {
    if let error = pager.error {
      RetryNotice(message: error) { await load(pager.cursor != nil) }
    } else if pager.initial || (pager.loading && (pager.items.isEmpty || pager.cursor != nil)) {
      LoadingIndicator()
    } else if pager.cursor != nil {
      Button("Показать ещё") { Task { await load(true) } }
        .buttonStyle(PrimaryButton(outlined: true))
    }
    if let notice = pager.coverage?.notice {
      Text(notice).font(.footnote).foregroundStyle(Color.muted)
    }
  }
}

struct CatalogGrid<Content: View>: View {
  @ViewBuilder let content: () -> Content
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.horizontalSizeClass) private var size

  var body: some View {
    let width: GridItem.Size = type.isAccessibilitySize || size == .compact ? .flexible() : .adaptive(minimum: 300)
    LazyVGrid(columns: [GridItem(width, spacing: 16)],
              alignment: .leading, spacing: Layout.cardGap) {
      content()
    }
  }
}

struct Shortcut: View {
  let title: String
  let symbol: String
  var subtitle: String? = nil
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: Layout.gap) {
        Image(systemName: symbol).font(.title3).foregroundStyle(Color.copper)
          .frame(width: 28).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(.body.weight(.semibold))
          if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(Color.muted) }
        }
        Spacer(minLength: 2)
        Image(systemName: "arrow.up.right").font(.subheadline).foregroundStyle(Color.copper).accessibilityHidden(true)
      }
      .multilineTextAlignment(.leading)
      .padding(14).frame(maxWidth: .infinity, minHeight: 52)
      .background(Color.panel, in: .rect(cornerRadius: Layout.radius))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(title)
    .accessibilityValue(subtitle ?? "")
  }
}
