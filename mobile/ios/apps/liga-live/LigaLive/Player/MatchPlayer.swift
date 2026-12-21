import AVKit
import Combine
import SwiftUI

struct MatchPlayer: View {
  let video: Video
  let live: Bool
  var startAt: Double? = nil
  var compact = false
  var sound: Binding<Bool>? = nil
  var scoreboard: String? = nil
  var thumbnail: URL? = nil
  var archiveID: String? = nil
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  @Environment(\.scenePhase) private var phase
  @Environment(\.verticalSizeClass) private var vertical
  @State private var viewer = UUID()
  @State private var session: Playback?
  @State private var layer: AVPlayerLayer?
  @State private var picture: AVPictureInPictureController?
  @State private var fullscreen = false
  @State private var displayed = false
  @State private var controls = true
  @State private var scrub: Double?
  @State private var interaction = 0
  @State private var choosingSpeed = false
  @State private var choosingQuality = false

  private struct Source: Equatable {
    let url: URL
    let live: Bool
    let compact: Bool
  }

  var body: some View {
    Color.black
      .overlay { if !fullscreen { surface } }
      .fullScreenCover(isPresented: $fullscreen) {
        Color.black.ignoresSafeArea()
          .overlay { surface }
          .statusBarHidden()
      }
      .onAppear { if session == nil { open() } }
      .onChange(of: fullscreen) { reveal() }
      .task(id: "\(interaction)/\(session?.playing == true)/\(session?.buffering == true)/\(scrub != nil)/\(voiceOver)/\(choosingSpeed)/\(choosingQuality)") {
        guard controls, !compact, !voiceOver, !choosingSpeed, !choosingQuality, session?.playing == true,
              session?.buffering == false, scrub == nil else { return }
        try? await Task.sleep(for: .seconds(5))
        if !Task.isCancelled {
          withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { controls = false }
        }
      }
      .onDisappear { if !fullscreen { close() } }
      .onChange(of: Source(url: video.url, live: live, compact: compact)) {
        if session != nil { open() }
      }
      .onChange(of: video.quad) {
        session?.archiveCamera = video.quad
        configurePicture()
      }
      .onChange(of: sound?.wrappedValue) {
        if let sound { session?.setSound(sound.wrappedValue, for: viewer) }
      }
      .onChange(of: startAt) {
        if let startAt {
          reveal()
          session?.play(from: startAt)
        }
      }
      .onChange(of: vertical) {
        guard scoreboard != nil, !compact, session != nil else { return }
        fullscreen = vertical == .compact
      }
  }

  private func reveal() {
    controls = true
    interaction += 1
  }

  private func open() {
    close()
    displayed = false
    controls = true
    scrub = nil
    session = Playback.open(url: video.url, live: live, compact: compact, viewer: viewer,
                            sound: sound?.wrappedValue ?? (!live && !compact), startAt: startAt, archiveID: archiveID)
    session?.archiveCamera = video.quad
    if layer == nil { layer = AVPlayerLayer() }
    layer?.player = session?.player
    session?.setBackground(phase == .background)
    configurePicture()
  }

  private func close() {
    picture?.stopPictureInPicture()
    picture = nil
    layer?.player = nil
    session?.close(viewer: viewer)
    session = nil
  }

  private func configurePicture() {
    // Системный PiP выводит весь поток, включая соседние ковры композита.
    picture?.stopPictureInPicture()
    picture = nil
    guard let layer, !compact, video.quad == nil, AVPictureInPictureController.isPictureInPictureSupported() else { return }
    picture = AVPictureInPictureController(playerLayer: layer)
  }

  @ViewBuilder private var surface: some View {
    if let session, let layer {
      VideoSurface(videoLayer: layer, quad: video.quad)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Видео")
        .accessibilityIdentifier("videoFrame")
        .accessibilityHidden(!displayed)
        .onReceive(layer.publisher(for: \.isReadyForDisplay).receive(on: DispatchQueue.main)) { ready in
          if displayed != ready { displayed = ready }
        }
        .aspectRatio(16 / 9, contentMode: .fit)
        .overlay {
          if !displayed, let thumbnail {
            RemoteImage(url: thumbnail, quad: video.quad) { Color.clear }
          }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onTapGesture {
          if controls && !voiceOver { controls = false }
          else { reveal() }
        }
        .allowsHitTesting(!compact)
        .overlay {
          if let failure = session.failure {
            if compact {
              Image(systemName: "video.slash")
            } else {
              VStack(spacing: 8) {
                Text(failure == .network ? "Нет соединения" : "Видео недоступно")
                Button("Повторить") { reveal(); session.play() }.tint(.white).buttonStyle(TextAction())
              }
              .font(.subheadline.bold()).padding().background(.black.opacity(0.8), in: .rect(cornerRadius: 12))
            }
          } else if session.buffering {
            ProgressView().tint(.white).accessibilityLabel("Загрузка видео")
          } else if !compact && !session.playing {
            icon("play.circle.fill", "Смотреть", size: 44) { session.play() }
              .padding(.bottom, !live && session.duration > 0 ? 56 : 0)
          }
        }
        .overlay(alignment: .top) {
          if fullscreen, let scoreboard, !scoreboard.isEmpty {
            Text(scoreboard)
              .font(.subheadline.bold().monospacedDigit())
              .lineLimit(1).minimumScaleFactor(0.7)
              .padding(.horizontal, 12).padding(.vertical, 6)
              .background(.black.opacity(0.7), in: Capsule())
              .padding(8)
              .padding(.horizontal, picture != nil && !live && session.sizes.count > 1 ? 44 : 0)
              .allowsHitTesting(false)
          }
        }
        .overlay(alignment: .topTrailing) {
          if let picture, !live, session.sizes.count > 1, controls || !session.playing || voiceOver {
            PictureButton(controller: picture)
          }
        }
        .overlay(alignment: .bottom) {
          if !compact && (controls || !session.playing || voiceOver) { toolbar(session) }
        }
        .foregroundStyle(.white)
        .buttonStyle(.plain)
        .onChange(of: session.speed) { reveal() }
        .onChange(of: session.resolution) { reveal() }
        .task(id: phase) {
          guard phase != .inactive else { return }
          if phase == .background, let picture, picture.isPictureInPictureActive {
            for await active in picture.publisher(for: \.isPictureInPictureActive).values {
              if !active { break }
            }
          }
          if !Task.isCancelled { session.setBackground(phase == .background) }
        }
    }
  }

  private func toolbar(_ session: Playback) -> some View {
    VStack(spacing: 0) {
      if !live, session.duration > 0, session.failure == nil {
        HStack {
          Text(clock(scrub ?? session.position)).accessibilityIdentifier("elapsed")
          Slider(value: Binding(get: { scrub ?? session.position }, set: { scrub = $0 }),
                 in: 0...session.duration) { editing in
            if !editing, let target = scrub { session.seek(to: target); scrub = nil; reveal() }
          }
          .frame(minHeight: 44).contentShape(Rectangle())
          .tint(.white).accessibilityLabel("Позиция в записи")
          .accessibilityValue(clock(scrub ?? session.position))
          Text(clock(session.duration))
        }
        .font(.caption.monospacedDigit()).padding(.horizontal, 12)
      }
      HStack(spacing: 0) {
        if session.playing { icon("pause.fill", "Пауза") { session.pause() } }
        let enabled = session.hasSound
        icon(enabled ? "speaker.wave.2.fill" : "speaker.slash.fill", enabled ? "Выключить звук" : "Включить звук") {
          sound?.wrappedValue = !enabled
          session.setSound(!enabled, for: viewer)
        }
        if live {
          if session.playing {
            Button { session.goLive(); reveal() } label: {
              Text("К эфиру").padding(.horizontal, 8).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Вернуться к прямому эфиру")
          }
        } else if session.duration > 0 {
          icon("gobackward.15", "Назад на 15 секунд") { session.seek(to: session.position - 15) }
          icon("goforward.15", "Вперёд на 15 секунд") { session.seek(to: session.position + 15) }
        }
        Spacer(minLength: 0)
        if !live {
          Button { choosingSpeed = true } label: {
            Text(rateLabel(session.speed)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }
          .accessibilityLabel("Скорость воспроизведения").accessibilityValue(rateLabel(session.speed))
          .confirmationDialog("Скорость воспроизведения", isPresented: $choosingSpeed, titleVisibility: .visible) {
            ForEach([0.5, 0.75, 1, 1.25, 1.5, 2] as [Float], id: \.self) { speed in
              Button(rateLabel(speed)) { session.speed = speed }
            }
            Button("Отмена", role: .cancel) {}
          }
        }
        if session.sizes.count > 1 {
          let current = session.resolution == .zero ? "Авто" : "\(Int(session.resolution.height))p"
          Button { choosingQuality = true } label: {
            Text(current).frame(minWidth: 48, minHeight: 44).contentShape(Rectangle())
          }
          .accessibilityLabel("Качество видео").accessibilityValue(current)
          .confirmationDialog("Качество видео", isPresented: $choosingQuality, titleVisibility: .visible) {
            Button("Авто") { session.resolution = .zero }
            ForEach(session.sizes, id: \.height) { size in
              Button("До " + String(Int(size.height)) + "p") { session.resolution = size }
            }
            Button("Отмена", role: .cancel) {}
          }
        }
        if let picture, live || session.sizes.count <= 1 { PictureButton(controller: picture) }
        icon(fullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
             fullscreen ? "Свернуть" : "На весь экран") { fullscreen.toggle() }
      }
      .font(.caption.bold())
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .background(.black.opacity(0.65))
  }

  private func icon(_ symbol: String, _ label: String, size: CGFloat = 17, action: @escaping () -> Void) -> some View {
    Button {
      reveal()
      action()
    } label: {
      Image(systemName: symbol).font(.system(size: size)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }.accessibilityLabel(label)
  }

  private func rateLabel(_ value: Float) -> String { value.formatted() + "×" }

  private func clock(_ value: Double) -> String {
    playbackTime(Int(max(0, value)))
  }
}

private struct PictureButton: View {
  let controller: AVPictureInPictureController
  @State private var available = false
  @State private var active = false

  var body: some View {
    Button {
      if active {
        controller.stopPictureInPicture()
      } else {
        controller.startPictureInPicture()
      }
    } label: {
      Image(systemName: active ? "pip.exit" : "pip.enter").font(.body).frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .background(.black.opacity(0.35), in: Circle())
    .disabled(!available && !active)
    .opacity(available || active ? 1 : 0)
    .accessibilityHidden(!available && !active)
    .accessibilityLabel("Картинка в картинке")
    .accessibilityAddTraits(active ? .isSelected : [])
    .onReceive(controller.publisher(for: \.isPictureInPicturePossible)) { available = $0 }
    .onReceive(controller.publisher(for: \.isPictureInPictureActive)) { active = $0 }
  }
}

private struct VideoSurface: UIViewRepresentable {
  let videoLayer: AVPlayerLayer
  let quad: Int?

  func makeUIView(context: Context) -> Surface {
    let view = Surface()
    view.clipsToBounds = true
    view.layer.addSublayer(videoLayer)
    return view
  }

  func updateUIView(_ view: Surface, context: Context) {
    view.quad = quad
    view.setNeedsLayout()
  }

  final class Surface: UIView {
    var quad: Int?

    override func layoutSubviews() {
      super.layoutSubviews()
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      layer.sublayers?.first?.frame = videoFrame(size: bounds.size, quad: quad)
      CATransaction.commit()
    }
  }
}

func videoFrame(size: CGSize, quad: Int?) -> CGRect {
  guard let quad, (1...4).contains(quad) else { return CGRect(origin: .zero, size: size) }
  return CGRect(x: quad.isMultiple(of: 2) ? -size.width : 0, y: quad > 2 ? -size.height : 0,
                width: size.width * 2, height: size.height * 2)
}
