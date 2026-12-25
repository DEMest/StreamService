import AVFoundation
import Testing
@testable import LigaLive

@MainActor
struct PlayerTests {
  @Test func compositeMatchesWebCameraOrder() {
    let size = CGSize(width: 320, height: 180)
    #expect(videoFrame(size: size, quad: nil) == CGRect(origin: .zero, size: size))
    for (index, origin) in [CGPoint.zero, CGPoint(x: -320, y: 0), CGPoint(x: 0, y: -180),
                            CGPoint(x: -320, y: -180)].enumerated() {
      #expect(videoFrame(size: size, quad: index + 1) == CGRect(origin: origin, size: CGSize(width: 640, height: 360)))
    }
  }

  @Test func automaticRetryOnlyForInterruptedLive() {
    let interrupted = NSError(domain: AVFoundationErrorDomain, code: AVError.unknown.rawValue,
                              userInfo: [NSUnderlyingErrorKey: URLError(.networkConnectionLost)])
    let network = PlaybackFailure.classify(interrupted)
    #expect(network == .network)
    #expect(network.retryDelay(live: true, playing: true, attempt: 0) == .seconds(1))
    #expect(network.retryDelay(live: true, playing: true, attempt: 2) == .seconds(4))
    #expect(network.retryDelay(live: true, playing: true, attempt: 9) == .seconds(16))
    #expect(network.retryDelay(live: false, playing: true, attempt: 0) == nil)
    #expect(network.retryDelay(live: true, playing: false, attempt: 0) == nil)
    let unavailable = PlaybackFailure.classify(URLError(.fileDoesNotExist))
    #expect(unavailable == .unavailable)
    #expect(unavailable.retryDelay(live: true, playing: true, attempt: 0) == nil)
  }

  @Test func archiveWaitsForTapOrHighlight() {
    let url = URL(filePath: "/archive.m3u8")
    let viewer = UUID()
    let archive = Playback.open(url: url, live: false, compact: false, viewer: viewer, sound: true, startAt: nil)
    #expect(!archive.playing)
    #expect(archive.player.currentItem == nil)
    archive.close(viewer: viewer)
    let highlight = Playback.open(url: url, live: false, compact: false, viewer: viewer, sound: true, startAt: 12)
    #expect(highlight.player.currentItem != nil)
    #expect(!highlight.player.isMuted)
    highlight.close(viewer: viewer)
    #expect(highlight.player.currentItem == nil)
    #expect(!highlight.playing)
  }

  @Test func gridSharesStreamAndReleasesLastViewer() {
    let url = URL(filePath: "/live.m3u8")
    let a = UUID(), b = UUID()
    let first = Playback.open(url: url, live: true, compact: true, viewer: a, sound: false, startAt: nil)
    #expect(first.player.isMuted)
    #expect(first.player.currentItem?.preferredMaximumResolution == CGSize(width: 854, height: 480))
    let second = Playback.open(url: url, live: true, compact: true, viewer: b, sound: true, startAt: nil)
    #expect(first === second)
    #expect(!first.player.isMuted)
    second.close(viewer: b)
    #expect(first.player.isMuted)
    #expect(first.player.currentItem != nil)
    first.close(viewer: a)
    #expect(first.player.currentItem == nil)
    #expect(!first.playing)
  }

  @Test func onlyOneStreamCanOwnAudio() {
    let a = UUID(), b = UUID()
    let first = Playback.open(url: URL(filePath: "/one.m3u8"), live: false, compact: false,
                              viewer: a, sound: true, startAt: nil)
    let second = Playback.open(url: URL(filePath: "/two.m3u8"), live: false, compact: false,
                               viewer: b, sound: true, startAt: nil)
    #expect(first.player.isMuted && !first.hasSound)
    #expect(!second.player.isMuted && second.hasSound)
    first.setSound(true, for: a)
    #expect(!first.player.isMuted && first.hasSound)
    #expect(second.player.isMuted && !second.hasSound)
    second.close(viewer: b)
    #expect(!first.player.isMuted)
    first.close(viewer: a)
    #expect(first.player.isMuted)
  }

  @Test func cameraBelongsToTheUnfinishedRecording() throws {
    let suite = "camera-test-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let store = ResumeStore(storage: defaults)
    defaults.set(Data(#"[{"id":"old","seconds":18}]"#.utf8), forKey: "archive.recent")
    #expect(store.position(for: "old") == 18 && store.camera(for: "old") == 1)
    store.save("match", seconds: 16, duration: 35, camera: 3)
    #expect(ResumeStore(storage: defaults).camera(for: "match") == 3)
    #expect(store.camera(for: "other") == 1)
    store.save("match", seconds: 18, duration: 35, camera: 0)
    #expect(store.camera(for: "match") == 1)
    store.save("match", seconds: 21, duration: 35, camera: 2)
    store.save("match", seconds: 34, duration: 35, camera: 2)
    #expect(store.position(for: "match") == 0 && store.camera(for: "match") == 1)
  }

  @Test func resumeOnlyIncompleteRecordingsAndBoundHistory() throws {
    let suite = "archive-test-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let store = ResumeStore(storage: defaults)
    store.save("a", seconds: 1, duration: 35)
    #expect(store.position(for: "a") == 0)
    store.save("a", seconds: 18.5, duration: 35)
    #expect(ResumeStore(storage: defaults).position(for: "a") == 18.5)
    store.save("a", seconds: .nan, duration: 35)
    #expect(store.position(for: "a") == 18.5)
    store.save("a", seconds: 34, duration: 35)
    #expect(store.position(for: "a") == 0)
    for i in 0...50 { store.save(String(i), seconds: 10, duration: 20) }
    #expect(store.position(for: "0") == 0)
    #expect(store.position(for: "1") == 10)
  }
}
