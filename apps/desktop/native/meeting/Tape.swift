// The saved recording: while it records, each source goes into a temporary PCM file next to the
// recording; at the end both become one .m4a, the microphone ("me") on the left channel and the
// Mac's sound ("others") on the right, so it can be transcribed again later with the speakers
// still apart.

import AVFoundation

/** One source's sound, as the transcriber gets it, in a temporary file. */
final class Tape: @unchecked Sendable {
	let url: URL
	private var file: AVAudioFile?
	private let format: AVAudioFormat
	/** A write failed: the file holds less than it got. */
	private(set) var broken = false

	/** A file next to `path`, e.g. "meeting.m4a.me.caf". */
	init(next path: String, source: String, format: AVAudioFormat) throws {
		url = URL(fileURLWithPath: "\(path).\(source).caf")
		self.format = format
		file = try AVAudioFile(
			forWriting: url, settings: Tape.pcm(format.sampleRate), commonFormat: format.commonFormat,
			interleaved: format.isInterleaved)
	}

	/** 16-bit mono PCM: what speech needs, and what the transcriber gets anyway. */
	static func pcm(_ rate: Double) -> [String: Any] {
		[
			AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1,
			AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
		]
	}

	/** Synchronous, on the source's thread; a full disk loses the rest of the file, not the text. */
	func write(_ buffer: AVAudioPCMBuffer) {
		do {
			try file?.write(from: buffer)
		} catch {
			file = nil
			broken = true
		}
	}

	func close() {
		file?.close()
		file = nil
	}

	func remove() {
		close()
		try? FileManager.default.removeItem(at: url)
	}

	/**
	 * `me` left and `others` right in `url`, as small as speech allows: HE-AAC (without parametric
	 * stereo, which would mix the channels) at 32 kbit/s for both, about 240 KB a minute; AAC-LC if
	 * the encoder refuses. The shorter source is padded with silence. Returns the seconds.
	 */
	static func encode(me: Tape, others: Tape, to url: URL) throws -> Double {
		me.close()
		others.close()
		let rate = me.format.sampleRate
		let sources = try [me, others].map {
			try AVAudioFile(forReading: $0.url, commonFormat: .pcmFormatFloat32, interleaved: false)
		}
		let length = sources.map(\.length).max() ?? 0
		let encodings: [[String: Any]] = [
			[
				AVFormatIDKey: kAudioFormatMPEG4AAC_HE, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2,
				AVEncoderBitRateKey: 32000,
			],
			[
				AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2,
				AVEncoderBitRateKey: 32000,
			],
		]
		var failure: Error?
		for settings in encodings {
			do {
				for source in sources { source.framePosition = 0 }
				try write(sources, length: length, rate: rate, to: url, settings: settings)
				return Double(length) / rate
			} catch {
				failure = error
				try? FileManager.default.removeItem(at: url)
			}
		}
		throw failure ?? AudioError.coreAudio("encode", -1)
	}

	private static func write(
		_ sources: [AVAudioFile], length: AVAudioFramePosition, rate: Double, to url: URL,
		settings: [String: Any]
	) throws {
		let out = try AVAudioFile(
			forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
		let chunk: AVAudioFrameCount = 65536
		guard
			let stereo = AVAudioPCMBuffer(pcmFormat: out.processingFormat, frameCapacity: chunk),
			let mono = AVAudioPCMBuffer(pcmFormat: sources[0].processingFormat, frameCapacity: chunk)
		else { throw AudioError.coreAudio("buffer", -1) }
		var done: AVAudioFramePosition = 0
		while done < length {
			let count = AVAudioFrameCount(min(Int64(chunk), length - done))
			stereo.frameLength = count
			for (channel, source) in sources.enumerated() {
				let target = stereo.floatChannelData![channel]
				target.update(repeating: 0, count: Int(count))
				guard source.framePosition < source.length else { continue }
				try source.read(into: mono, frameCount: count)
				target.update(from: mono.floatChannelData![0], count: Int(mono.frameLength))
			}
			try out.write(from: stereo)
			done += Int64(count)
		}
		out.close()
	}
}
