import AVKit
import Combine
import Observation

enum PlaybackFailure: Equatable {
  case network, unavailable

  static func classify(_ error: Error?) -> Self {
    guard let error = error as NSError? else { return .unavailable }
    if error.domain == NSURLErrorDomain {
      switch URLError.Code(rawValue: error.code) {
      case .notConnectedToInternet, .timedOut, .cannotFindHost, .cannotConnectToHost,
           .networkConnectionLost, .dnsLookupFailed: return .network
      default: return .unavailable
      }
    }
    return classify(error.userInfo[NSUnderlyingErrorKey] as? Error)
  }

  func retryDelay(live: Bool, playing: Bool, attempt: Int) -> Duration? {
    guard live, playing, self == .network else { return nil }
    return .seconds(1 << min(attempt, 4))
  }
}

@MainActor @Observable
final class Playback {
  private static var previews: [URL: Playback] = [:]

  let url: URL
  let live: Bool
  let compact: Bool
  let player = AVPlayer()
  private(set) var playing = false
  private(set) var buffering = false
  private(set) var failure: PlaybackFailure?
  private(set) var duration: Double = 0
  private(set) var position: Double = 0
  private(set) var sizes: [CGSize] = []
  var resolution: CGSize = .zero {
    didSet { player.currentItem?.preferredMaximumResolution = resolution }
  }
  var speed: Float = 1 {
    didSet { if playing { player.rate = speed } }
  }
  private var viewers: [UUID: Bool] = [:]
  private var attempt = 0
  private var ended = false
  private var resumeOnActive = false
  private var pendingSeek: Double?
  private var observations = Set<AnyCancellable>()
  private var timer: Task<Void, Never>?
  private var variants: Task<Void, Never>?

  private init(url: URL, live: Bool, compact: Bool) {
    self.url = url
    self.live = live
    self.compact = compact
    player.isMuted = true
    if compact { resolution = CGSize(width: 854, height: 480) }
  }

  // Квадранты одного эфира делят декодер и звуковую дорожку только в сетке.
  static func open(url: URL, live: Bool, compact: Bool, viewer: UUID, sound: Bool, startAt: Double?) -> Playback {
    if compact, live, let existing = previews[url] {
      existing.setSound(sound, for: viewer)
      return existing
    }
    let session = Playback(url: url, live: live, compact: compact)
    if compact && live { previews[url] = session }
    session.setSound(sound, for: viewer)
    if live || startAt != nil { session.play(from: startAt) }
    return session
  }

  func setSound(_ enabled: Bool, for viewer: UUID) {
    viewers[viewer] = enabled
    player.isMuted = !viewers.values.contains(true)
  }

  func close(viewer: UUID) {
    viewers[viewer] = nil
    player.isMuted = !viewers.values.contains(true)
    guard viewers.isEmpty else { return }
    if Self.previews[url] === self { Self.previews[url] = nil }
    observations.removeAll()
    variants?.cancel()
    pause()
    player.replaceCurrentItem(with: nil)
  }

  func setBackground(_ background: Bool) {
    if background && (playing || timer != nil) {
      pause()
      resumeOnActive = true
    } else if !background && resumeOnActive {
      resumeOnActive = false
      play()
    }
  }

  func pause() {
    timer?.cancel()
    timer = nil
    buffering = false
    playing = false
    player.pause()
  }

  func play(from offset: Double? = nil) {
    timer?.cancel()
    buffering = false
    let reload = player.currentItem == nil || failure != nil || (live && ended)
    if !live {
      if let offset { pendingSeek = offset }
      else if ended { pendingSeek = 0 }
      else if reload && pendingSeek == nil && position > 0 { pendingSeek = position }
    }
    failure = nil
    ended = false
    playing = true
    if reload { load() }
    if let target = pendingSeek { seek(to: target) }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
    player.rate = speed
    update()
  }

  func seek(to seconds: Double) {
    guard !live, seconds.isFinite, player.currentItem?.status == .readyToPlay else { return }
    pendingSeek = nil
    ended = false
    position = max(0, min(seconds, duration > 0 ? duration : seconds))
    player.seek(to: CMTime(seconds: position, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
  }

  private func load() {
    observations.removeAll()
    variants?.cancel()
    let asset = AVURLAsset(url: url)
    let item = AVPlayerItem(asset: asset)
    item.preferredMaximumResolution = resolution
    player.replaceCurrentItem(with: item)
    if !compact {
      variants = Task { [weak self] in
        let tracks = try? await asset.load(.variants)
        guard !Task.isCancelled else { return }
        let sizes = tracks?.compactMap { $0.videoAttributes?.presentationSize } ?? []
        var heights = Set<CGFloat>()
        self?.sizes = sizes.filter { $0.width > 0 && $0.height > 0 && heights.insert($0.height).inserted }
          .sorted { $0.height > $1.height }
      }
    }
    player.publisher(for: \.timeControlStatus).combineLatest(item.publisher(for: \.status))
      .receive(on: DispatchQueue.main)
      .sink { [weak self] _ in self?.update() }.store(in: &observations)
    NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification, object: item)
      .receive(on: DispatchQueue.main).sink { [weak self] _ in
        self?.ended = true
        self?.pause()
      }.store(in: &observations)
    NotificationCenter.default.publisher(for: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)
      .receive(on: DispatchQueue.main).sink { [weak self] note in
        self?.fail(.classify(note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error))
      }.store(in: &observations)
    if !live {
      Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()
        .sink { [weak self] _ in self?.progress() }.store(in: &observations)
    }
  }

  private func progress() {
    if let length = player.currentItem?.duration.seconds, length.isFinite { duration = length }
    let seconds = player.currentTime().seconds
    if seconds.isFinite { position = seconds }
  }

  private func update() {
    guard failure == nil, let item = player.currentItem else { return }
    if item.status == .failed || player.status == .failed {
      fail(.classify(item.error ?? player.error))
      return
    }
    if let pendingSeek, item.status == .readyToPlay { seek(to: pendingSeek) }
    if player.timeControlStatus == .playing {
      timer?.cancel()
      timer = nil
      buffering = false
      playing = true
      attempt = 0
    } else if playing && (item.status == .unknown || player.timeControlStatus == .waitingToPlayAtSpecifiedRate) {
      guard !buffering else { return }
      buffering = true
      timer = Task { [weak self] in
        try? await Task.sleep(for: .seconds(12))
        if !Task.isCancelled { self?.fail(.network) }
      }
    } else if playing && player.timeControlStatus == .paused {
      pause()
    }
  }

  private func fail(_ reason: PlaybackFailure) {
    guard failure == nil else { return }
    let delay = reason.retryDelay(live: live, playing: playing, attempt: attempt)
    failure = reason
    pause()
    guard let delay else { return }
    timer = Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      self?.attempt += 1
      self?.play()
    }
  }
}
