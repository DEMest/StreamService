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
  @State private var audible = false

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
      .onDisappear { if !fullscreen { close() } }
      .onChange(of: Source(url: video.url, live: live, compact: compact)) {
        if session != nil { open() }
      }
      .onChange(of: video.quad) { configurePicture() }
      .onChange(of: sound?.wrappedValue) {
        if let sound { session?.setSound(sound.wrappedValue, for: viewer) }
      }
      .onChange(of: startAt) { if let startAt { session?.play(from: startAt) } }
      .onChange(of: vertical) {
        guard scoreboard != nil, !compact, session != nil else { return }
        fullscreen = vertical == .compact
      }
  }

  private func open() {
    close()
    displayed = false
    controls = true
    scrub = nil
    audible = !live && !compact
    session = Playback.open(url: video.url, live: live, compact: compact, viewer: viewer,
                            sound: sound?.wrappedValue ?? audible, startAt: startAt)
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
          if ready && !displayed { displayed = true }
        }
        .aspectRatio(16 / 9, contentMode: .fit)
        .overlay {
          if !displayed, video.quad == nil, let thumbnail {
            AsyncImage(url: thumbnail) { image in
              image.resizable().scaledToFit()
            } placeholder: { Color.clear }
            .accessibilityHidden(true)
          }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { controls.toggle() }
        .allowsHitTesting(!compact)
        .overlay {
          if let failure = session.failure {
            if compact {
              Image(systemName: "video.slash")
            } else {
              VStack(spacing: 8) {
                Text(failure == .network ? "Нет соединения" : "Видео недоступно")
                Button("Повторить") { session.play() }.tint(.gold)
              }
              .font(.subheadline.bold()).padding().background(.black.opacity(0.8), in: .rect(cornerRadius: 12))
            }
          } else if session.buffering {
            ProgressView().tint(.white).accessibilityLabel("Загрузка видео")
          } else if !compact && !session.playing {
            icon("play.circle.fill", "Смотреть", size: 44) { session.play() }
          }
        }
        .overlay(alignment: .top) {
          if fullscreen, let scoreboard {
            Text(scoreboard)
              .font(.subheadline.bold().monospacedDigit())
              .lineLimit(1).minimumScaleFactor(0.7)
              .padding(.horizontal, 12).padding(.vertical, 6)
              .background(.black.opacity(0.7), in: Capsule())
              .padding(8)
              .allowsHitTesting(false)
          }
        }
        .overlay(alignment: .bottom) {
          if !compact && (controls || !session.playing) { toolbar(session) }
        }
        .foregroundStyle(.white)
        .buttonStyle(.plain)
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
          Text(clock(scrub ?? session.position))
          Slider(value: Binding(get: { scrub ?? session.position }, set: { scrub = $0 }),
                 in: 0...session.duration) { editing in
            if !editing, let target = scrub { session.seek(to: target); scrub = nil }
          }
          .tint(.gold).accessibilityLabel("Позиция в записи")
          Text(clock(session.duration))
        }
        .font(.caption.monospacedDigit()).padding(.horizontal, 12)
      }
      HStack(spacing: 0) {
        if session.playing { icon("pause.fill", "Пауза") { session.pause() } }
        let enabled = sound?.wrappedValue ?? audible
        icon(enabled ? "speaker.wave.2.fill" : "speaker.slash.fill", enabled ? "Выключить звук" : "Включить звук") {
          audible = !enabled
          sound?.wrappedValue = !enabled
          session.setSound(!enabled, for: viewer)
        }
        Spacer()
        if !live {
          Menu {
            ForEach([0.5, 0.75, 1, 1.25, 1.5, 2] as [Float], id: \.self) { speed in
              Button(rateLabel(speed)) { session.speed = speed }
            }
          } label: { Text(rateLabel(session.speed)).frame(minWidth: 44, minHeight: 44) }
          .accessibilityLabel("Скорость воспроизведения")
        }
        if session.sizes.count > 1 {
          Menu {
            Button("Авто") { session.resolution = .zero }
            ForEach(session.sizes, id: \.height) { size in
              Button("До \(Int(size.height))p") { session.resolution = size }
            }
          } label: {
            Text(session.resolution == .zero ? "Авто" : "\(Int(session.resolution.height))p")
              .frame(minWidth: 48, minHeight: 44)
          }
          .accessibilityLabel("Качество видео")
        }
        if let picture { PictureButton(controller: picture) }
        icon(fullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
             fullscreen ? "Свернуть" : "На весь экран") { fullscreen.toggle() }
      }
      .font(.caption.bold())
    }
    .background(.black.opacity(0.65))
  }

  private func icon(_ symbol: String, _ label: String, size: CGFloat = 17, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: size)).frame(minWidth: 44, minHeight: 44)
    }.accessibilityLabel(label)
  }

  private func rateLabel(_ value: Float) -> String { value.formatted() + "×" }

  private func clock(_ value: Double) -> String {
    let seconds = Int(value)
    return String(format: "%d:%02d", seconds / 60, seconds % 60)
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
      Image(systemName: active ? "pip.exit" : "pip.enter").font(.body).frame(width: 44, height: 44)
    }
    .disabled(!available && !active)
    .accessibilityLabel("Картинка в картинке")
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
