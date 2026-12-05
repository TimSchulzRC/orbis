// Recording: transcribers per source, so every line knows whether it was said here ("me") or came
// through the Mac's sound ("others"). Text comes as it is recognized: volatile results first (they
// change), then the final one for each stretch of speech. With several languages to choose from,
// each source feeds one transcriber per language until the Session (Language.swift) has decided.

import AVFoundation
import Speech

/** Whether a track got any sound: one that got none never ends its results. */
private final class Fed {
	var any = false
}

/** Whether a track's transcription broke off: its text is not all there. */
final class Broken: @unchecked Sendable {
	var yes = false
}

/** One transcriber on one source, in one of the candidate languages. */
final class Track: @unchecked Sendable {
	let source: String
	let candidate: Int
	private let analyzer: SpeechAnalyzer
	private let input: AsyncStream<AnalyzerInput>.Continuation?
	private let results: Task<Void, Never>
	private let fed = Fed()
	private let broken: Broken
	/** Its transcription broke off: what it handed over is not all that was said. */
	var failed: Bool { broken.yes }

	/** Fed buffer by buffer (`feed`), from a live source or from memory. */
	init(
		source: String, candidate: Int, transcriber: SpeechTranscriber, format: AVAudioFormat,
		session: Session
	) async throws {
		self.source = source
		self.candidate = candidate
		let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
		self.input = input
		let broken = Broken()
		self.broken = broken
		results = Track.read(transcriber, source, candidate, session, broken)
		analyzer = SpeechAnalyzer(modules: [transcriber])
		try await analyzer.prepareToAnalyze(in: format)
		try await analyzer.start(inputSequence: stream)
	}

	/** Reads `file` to its end on its own, as fast as the Mac can. */
	init(
		source: String, candidate: Int, transcriber: SpeechTranscriber, file: AVAudioFile,
		session: Session
	) async throws {
		self.source = source
		self.candidate = candidate
		input = nil
		fed.any = true
		let broken = Broken()
		self.broken = broken
		results = Track.read(transcriber, source, candidate, session, broken)
		analyzer = try await SpeechAnalyzer(
			inputAudioFile: file, modules: [transcriber], finishAfterFile: true)
	}

	private static func read(
		_ transcriber: SpeechTranscriber, _ source: String, _ candidate: Int, _ session: Session,
		_ broken: Broken
	) -> Task<Void, Never> {
		Task {
			do {
				for try await result in transcriber.results {
					session.take(result, source: source, candidate: candidate)
				}
			} catch is CancellationError {
				// a language that lost
			} catch {
				broken.yes = true
				Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
			}
		}
	}

	/** Synchronous; the buffer is not changed afterwards (several tracks may get the same one). */
	func feed(_ buffer: AVAudioPCMBuffer) {
		fed.any = true
		input?.yield(AnalyzerInput(buffer: buffer))
	}

	/** Everything fed so far is transcribed and handed to the session. */
	func finish() async {
		input?.finish()
		if input != nil {
			do {
				try await analyzer.finalizeAndFinishThroughEndOfInput()
			} catch {
				broken.yes = true
				Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
			}
		}
		// without any sound (the Mac's sound not recorded) its results never end
		if fed.any { await results.value } else { results.cancel() }
	}

	/** Stops at once and lets go of the model's memory: the language lost. */
	func cancel() async {
		input?.finish()
		results.cancel()
		await analyzer.cancelAndFinishNow()
	}
}

/**
 * One source on its way to its transcribers and to the saved recording. Every source counts its
 * time from the same start: what it missed (it began later, its device restarted) becomes silence,
 * so "me" and "others" stay in step, in the text's times and in the file.
 */
final class Lane: @unchecked Sendable {
	let source: String
	private let lock = NSLock()
	private var tracks: [Track] = []
	private let tape: Tape?
	private var start: UInt64 = 0
	private var frames: Int64 = 0
	private(set) lazy var feeder = Feeder(target: format) { [unowned self] in self.take($0) }
	private let format: AVAudioFormat

	init(source: String, format: AVAudioFormat, tape: Tape?) {
		self.source = source
		self.format = format
		self.tape = tape
	}

	func add(_ track: Track) {
		lock.withLock { tracks.append(track) }
	}

	/** Its tracks for any other candidate than `winner`, which it no longer feeds. */
	func keep(_ winner: Int) -> [Track] {
		lock.withLock {
			let losers = tracks.filter { $0.candidate != winner }
			tracks.removeAll { $0.candidate != winner }
			return losers
		}
	}

	var current: [Track] { lock.withLock { tracks } }

	/** The moment (DispatchTime's uptime) that is 0 s for every source. */
	func begin(at start: UInt64) {
		lock.withLock { self.start = start }
	}

	private func take(_ buffer: AVAudioPCMBuffer) {
		lock.lock()
		defer { lock.unlock() }
		let rate = format.sampleRate
		let elapsed = Double(DispatchTime.now().uptimeNanoseconds &- start) / 1e9
		// where this buffer starts by the clock, against where the source has got to
		let behind = Int64(elapsed * rate) - Int64(buffer.frameLength) - frames
		// a little jitter is normal; a gap of half a second is sound that never came
		if behind > Int64(rate * (frames == 0 ? 0.05 : 0.5)) {
			var left = behind
			while left > 0 {
				let count = AVAudioFrameCount(min(left, Int64(rate)))
				if let silence = silence(count) { deliver(silence) }
				left -= Int64(count)
			}
		}
		deliver(buffer)
	}

	private func silence(_ count: AVAudioFrameCount) -> AVAudioPCMBuffer? {
		guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count) else { return nil }
		buffer.frameLength = count
		let list = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
		for b in list where b.mData != nil { memset(b.mData, 0, Int(b.mDataByteSize)) }
		return buffer
	}

	private func deliver(_ buffer: AVAudioPCMBuffer) {
		frames += Int64(buffer.frameLength)
		tape?.write(buffer)
		for track in tracks { track.feed(buffer) }
	}
}

private func seconds(_ time: CMTime) -> Double {
	let s = time.seconds
	return s.isFinite ? (s * 10).rounded() / 10 : 0
}

/** The text of a result as one line: its times, what was said and how sure the transcriber is. */
struct Said {
	let source: String
	let start: Double
	let end: Double
	let text: String
	/** Mean confidence, weighted by length; nil when the transcriber gave none. */
	let confidence: Double?

	init?(_ result: SpeechTranscriber.Result, source: String) {
		let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
		if text.isEmpty { return nil }
		self.source = source
		self.text = text
		start = seconds(result.range.start)
		end = seconds(result.range.end)
		var sum = 0.0
		var weight = 0.0
		for run in result.text.runs {
			guard let value = run.transcriptionConfidence else { continue }
			let length = Double(result.text[run.range].characters.count)
			sum += value * length
			weight += length
		}
		confidence = weight > 0 ? sum / weight : nil
	}

	func event(final: Bool) -> [String: Any] {
		["type": "text", "source": source, "start": start, "end": end, "text": text, "final": final]
	}
}

/** A transcriber for `locale`; with confidence when there are languages to compare. */
func transcriber(_ locale: Locale, volatile: Bool, compare: Bool) -> SpeechTranscriber {
	SpeechTranscriber(
		locale: locale, transcriptionOptions: [], reportingOptions: volatile ? [.volatileResults] : [],
		attributeOptions: compare ? [.transcriptionConfidence] : [])
}

/** The speech models of these transcribers, downloaded once per Mac (the system keeps them). */
func install(_ transcribers: [SpeechTranscriber]) async {
	do {
		if let request = try await AssetInventory.assetInstallationRequest(supporting: transcribers) {
			Out.send(["type": "preparing"])
			try await request.downloadAndInstall()
		}
	} catch {
		Out.fail("assets", "\(error)")
	}
}

/** Work started from another thread that has to end before the helper does. */
final class Pending: @unchecked Sendable {
	private let lock = NSLock()
	private var tasks: [Task<Void, Never>] = []

	func add(_ task: Task<Void, Never>) {
		lock.withLock { tasks.append(task) }
	}

	func wait() async {
		for task in lock.withLock({ tasks }) { await task.value }
	}
}

enum Recorder {
	static func run(lang: String, audio: String?) async {
		guard await AVCaptureDevice.requestAccess(for: .audio) else { Out.fail("microphone") }
		guard SpeechTranscriber.isAvailable else { Out.fail("speech") }
		guard let locales = await candidates(lang) else { Out.fail("language", lang) }

		let compare = locales.count > 1
		let sources = ["me", "others"]
		// per source, one transcriber for every candidate
		let transcribers = sources.map { _ in
			locales.map { transcriber($0, volatile: true, compare: compare) }
		}
		await install(transcribers.flatMap { $0 })
		guard
			let format = await SpeechAnalyzer.bestAvailableAudioFormat(
				compatibleWith: transcribers.flatMap { $0 })
		else { Out.fail("speech", "no audio format") }

		var tapes: [Tape] = []
		if let audio {
			do {
				tapes = try sources.map { try Tape(next: audio, source: $0, format: format) }
			} catch {
				Out.fail("file", "\(error)")
			}
		}
		let lanes = sources.indices.map {
			Lane(source: sources[$0], format: format, tape: tapes.isEmpty ? nil : tapes[$0])
		}
		let cancelled = Pending()
		let session = Session(locales: locales, write: true, volatile: true) { winner in
			let losers = lanes.flatMap { $0.keep(winner) }
			// the model of a language that lost takes memory and time: gone at once
			cancelled.add(Task { for track in losers { await track.cancel() } })
		}

		let microphone = Microphone()
		let system = SystemSound()
		do {
			for (s, lane) in lanes.enumerated() {
				for (c, transcriber) in transcribers[s].enumerated() {
					lane.add(
						try await Track(
							source: lane.source, candidate: c, transcriber: transcriber, format: format,
							session: session))
				}
			}
		} catch {
			Out.fail("speech", "\(error)")
		}
		let start = DispatchTime.now().uptimeNanoseconds
		for lane in lanes { lane.begin(at: start) }
		do {
			try microphone.start(lanes[0].feeder)
		} catch {
			Out.fail("microphone", "\(error)")
		}
		do {
			try system.start(lanes[1].feeder)
		} catch {
			// a meeting in the room still works: only the microphone
			Out.send(["type": "warning", "code": "system-audio", "message": "\(error)"])
		}

		Out.send(["type": "ready"])
		session.open()
		// a minute is enough to tell, even when few words have been said
		let timeout = Task {
			try? await Task.sleep(for: .seconds(Session.longest))
			if !Task.isCancelled { session.decide() }
		}
		await stopRequested()
		timeout.cancel()
		microphone.stop()
		system.stop()
		await withTaskGroup(of: Void.self) { group in
			for track in lanes.flatMap(\.current) { group.addTask { await track.finish() } }
		}
		session.decide()
		await cancelled.wait()

		if let audio, !tapes.isEmpty {
			do {
				let seconds = try Tape.encode(me: tapes[0], others: tapes[1], to: URL(fileURLWithPath: audio))
				Out.send(["type": "audio", "path": audio, "seconds": (seconds * 10).rounded() / 10])
			} catch {
				Out.send(["type": "warning", "code": "audio", "message": "\(error)"])
			}
			for tape in tapes { tape.remove() }
		}
		Out.send(["type": "done"])
	}
}
