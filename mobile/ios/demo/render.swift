import AppKit
import AVFoundation

// Двухсекундные фрагменты fMP4 используются и для прямого эфира, и для записи.
final class Segments: NSObject, AVAssetWriterDelegate {
  let directory: URL
  var count = 0
  var error: Error?

  init(_ directory: URL) { self.directory = directory }

  func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData data: Data, segmentType: AVAssetSegmentType) {
    let file = segmentType == .initialization ? "init.mp4" : "\(count).m4s"
    do { try data.write(to: directory.appendingPathComponent(file)) }
    catch { self.error = error }
    if segmentType == .separable { count += 1 }
  }
}

func draw(_ buffer: CVPixelBuffer, mat: Int, second: Int) -> CGImage? {
  CVPixelBufferLockBaseAddress(buffer, [])
  defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
  let width = CVPixelBufferGetWidth(buffer)
  let height = CVPixelBufferGetHeight(buffer)
  let context = CGContext(
    data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8,
    bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
  )!
  NSGraphicsContext.saveGraphicsState()
  defer { NSGraphicsContext.restoreGraphicsState() }
  NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
  let colors = [NSColor.systemIndigo, .systemTeal, .systemOrange, .systemPurple]
  let scale: CGFloat = mat == 0 ? 2 : 1
  let w = CGFloat(width) / scale
  let h = CGFloat(height) / scale
  for index in 0..<(mat == 0 ? 4 : 1) {
    let number = mat == 0 ? index + 1 : mat
    let x = CGFloat(index % 2) * w
    let y = CGFloat(height) - CGFloat(index / 2 + 1) * h
    context.setFillColor(colors[number - 1].cgColor)
    context.fill(CGRect(x: x, y: y, width: w, height: h))
    let label = String(format: "Ковёр %d   00:%02d", number, second) as NSString
    let style: [NSAttributedString.Key: Any] = [
      .font: NSFont.monospacedDigitSystemFont(ofSize: h / 8, weight: .bold), .foregroundColor: NSColor.white
    ]
    let size = label.size(withAttributes: style)
    label.draw(at: CGPoint(x: x + (w - size.width) / 2, y: y + (h - size.height) / 2), withAttributes: style)
  }
  return second == 0 ? context.makeImage() : nil
}

// Короткая тихая нота раз в секунду, разная для каждого отдельного потока.
func chime(mat: Int, second: Int) throws -> CMSampleBuffer {
  let rate = 48000
  guard let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1),
        let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate)),
        let samples = pcm.floatChannelData?[0] else { throw CocoaError(.fileWriteUnknown) }
  // У AAC есть задержка кодека. Не даём хвосту тишины образовать 17-й фрагмент.
  pcm.frameLength = pcm.frameCapacity - (second == 31 ? 4096 : 0)
  samples.update(repeating: 0, count: rate)
  let frequency = [330.0, 392, 440, 523, 659][mat]
  for index in 0..<(rate / 8) {
    let time = Double(index) / Double(rate)
    samples[index] = Float(0.022 * sin(.pi * time * 8) * sin(2 * .pi * frequency * time))
  }
  var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(rate)),
                                  presentationTimeStamp: CMTime(value: Int64(second), timescale: 1),
                                  decodeTimeStamp: .invalid)
  var sample: CMSampleBuffer?
  guard CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil,
                             refcon: nil, formatDescription: format.formatDescription, sampleCount: Int(pcm.frameLength),
                             sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 0,
                             sampleSizeArray: nil, sampleBufferOut: &sample) == noErr, let sample,
        CMSampleBufferSetDataBufferFromAudioBufferList(sample, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
                                                      flags: 0, bufferList: pcm.audioBufferList) == noErr,
        CMSampleBufferSetDataReady(sample) == noErr else { throw CocoaError(.fileWriteUnknown) }
  return sample
}

func render(_ root: URL, mat: Int, height: Int) throws {
  let source = mat == 0 ? "composite" : "mat-\(mat)"
  let directory = root.appendingPathComponent("\(source)/\(height)")
  try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  let segments = Segments(directory)
  let writer = AVAssetWriter(contentType: .mpeg4Movie)
  writer.delegate = segments
  writer.outputFileTypeProfile = .mpeg4AppleHLS
  writer.preferredOutputSegmentInterval = CMTime(value: 2, timescale: 1)
  writer.initialSegmentStartTime = .zero
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int((Double(height) * 8 / 9).rounded()) * 2,
    AVVideoHeightKey: height, AVVideoCompressionPropertiesKey: [
      AVVideoExpectedSourceFrameRateKey: 1, AVVideoMaxKeyFrameIntervalKey: 2, AVVideoAllowFrameReorderingKey: false
    ]
  ])
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
  ])
  let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [
    AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64000
  ])
  writer.add(input)
  guard writer.canAdd(audio) else { throw CocoaError(.fileWriteUnknown) }
  writer.add(audio)
  guard writer.startWriting() else { throw writer.error ?? CocoaError(.fileWriteUnknown) }
  writer.startSession(atSourceTime: .zero)
  for second in 0..<32 {
    while !input.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval: 0.01) }
    try autoreleasepool {
      var buffer: CVPixelBuffer?
      guard writer.status == .writing, let pool = adaptor.pixelBufferPool,
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess, let buffer else {
        throw writer.error ?? CocoaError(.fileWriteUnknown)
      }
      while !audio.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval: 0.01) }
      guard try audio.append(chime(mat: mat, second: second)) else {
        throw writer.error ?? CocoaError(.fileWriteUnknown)
      }
      if let image = draw(buffer, mat: mat, second: second), height == 360 {
        try NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [:])?
          .write(to: directory.appendingPathComponent("thumbnail.jpg"))
      }
      guard adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(second), timescale: 1)) else {
        throw writer.error ?? CocoaError(.fileWriteUnknown)
      }
    }
  }
  writer.endSession(atSourceTime: CMTime(value: 32, timescale: 1))
  input.markAsFinished()
  audio.markAsFinished()
  let done = DispatchSemaphore(value: 0)
  writer.finishWriting { done.signal() }
  done.wait()
  if let error = writer.error ?? segments.error { throw error }
  guard segments.count == 16 else { throw CocoaError(.fileWriteUnknown) }
}

let root = URL(fileURLWithPath: CommandLine.arguments[1])
for mat in CommandLine.arguments[2] == "composite" ? [0] : [1, 2, 3, 4] {
  for height in [360, [1080, 1080, 720, 720, 480][mat]] {
    try render(root, mat: mat, height: height)
  }
}
