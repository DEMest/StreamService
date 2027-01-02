import SwiftUI

// На длинных записях для предварительного просмотра нужно точно различать
// касание, перетаскивание и отмену жеста. Пока палец на дорожке, обновления
// времени из AVPlayer не должны передвигать бегунок.
struct RecordingSlider: UIViewRepresentable {
  let duration: Double
  let position: Double
  @Binding var preview: Double?
  let seek: (Double) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> UISlider {
    let control = UISlider()
    control.minimumTrackTintColor = .white
    control.maximumTrackTintColor = .white.withAlphaComponent(0.35)
    control.accessibilityLabel = "Позиция в записи"
    control.addTarget(context.coordinator, action: #selector(Coordinator.begin), for: .touchDown)
    control.addTarget(context.coordinator, action: #selector(Coordinator.change), for: .valueChanged)
    control.addTarget(context.coordinator, action: #selector(Coordinator.end), for: [.touchUpInside, .touchUpOutside])
    control.addTarget(context.coordinator, action: #selector(Coordinator.cancel), for: .touchCancel)
    return control
  }

  func updateUIView(_ control: UISlider, context: Context) {
    context.coordinator.parent = self
    if !control.isTracking {
      control.maximumValue = Float(duration)
      control.value = Float(position)
    }
    control.accessibilityValue = playbackTime(Int(preview ?? position))
  }

  @MainActor
  final class Coordinator: NSObject {
    var parent: RecordingSlider

    init(_ parent: RecordingSlider) {
      self.parent = parent
    }

    @objc func begin(_ slider: UISlider) { parent.preview = Double(slider.value) }

    @objc func change(_ slider: UISlider) {
      if slider.isTracking {
        parent.preview = Double(slider.value)
      } else {
        // VoiceOver меняет значение без касания.
        end(slider)
      }
    }

    @objc func end(_ slider: UISlider) {
      parent.preview = nil
      parent.seek(Double(slider.value))
    }

    @objc func cancel() { parent.preview = nil }
  }
}
