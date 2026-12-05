// Recording: one transcriber per source, so every line knows whether it was said here ("me") or
// came through the Mac's sound ("others"). Text comes as it is recognized: volatile results first
// (they change), then the final one for each stretch of speech.

import AVFoundation
import Speech

/** Whether a track got any sound: one that got none never ends its results. */
private final class Fed {
	var any = false
}

final class Track {
	let source: String
	let feeder: Feeder
	private let analyzer: SpeechAnalyzer
	private let input: AsyncStream<AnalyzerInput>.Continuation
	private let results: Task<Void, Never>
	private let fed = Fed()

	init(source: String, transcriber: SpeechTranscriber, format: AVAudioFormat) async throws {
		self.source = source
		let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
		self.input = input
		feeder = Feeder(target: format) { [fed] in
			fed.any = true
			input.yield(AnalyzerInput(buffer: $0))
		}
		analyzer = SpeechAnalyzer(modules: [transcriber])
		results = Task {
			do {
				for try await result in transcriber.results {
					let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
					if text.isEmpty { continue }
					Out.send([
						"type": "text",
						"source": source,
						"start": seconds(result.range.start),
						"end": seconds(result.range.end),
						"text": text,
						"final": result.isFinal,
					])
				}
			} catch {
				Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
			}
		}
		try await analyzer.start(inputSequence: stream)
	}

	/** Everything fed so far is transcribed and written out. Its source is stopped. */
	func finish() async {
		input.finish()
		do {
			try await analyzer.finalizeAndFinishThroughEndOfInput()
		} catch {
			Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
		}
		// without any sound (the Mac's sound not recorded) its results never end
		if fed.any { await results.value } else { results.cancel() }
	}
}

private func seconds(_ time: CMTime) -> Double {
	let s = time.seconds
	return s.isFinite ? (s * 10).rounded() / 10 : 0
}

private func transcriber(_ locale: Locale) -> SpeechTranscriber {
	SpeechTranscriber(
		locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults],
		attributeOptions: [])
}

enum Recorder {
	static func run(lang: String) async {
		guard await AVCaptureDevice.requestAccess(for: .audio) else { Out.fail("microphone") }
		guard SpeechTranscriber.isAvailable else { Out.fail("speech") }
		guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: lang))
		else { Out.fail("language", lang) }

		let me = transcriber(locale)
		let others = transcriber(locale)
		do {
			// the speech model for this language, once per Mac (the system keeps it)
			if let request = try await AssetInventory.assetInstallationRequest(supporting: [me, others]) {
				Out.send(["type": "preparing"])
				try await request.downloadAndInstall()
			}
		} catch {
			Out.fail("assets", "\(error)")
		}
		guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [me]) else {
			Out.fail("speech", "no audio format")
		}

		let tracks: [Track]
		let microphone = Microphone()
		let system = SystemSound()
		do {
			let mine = try await Track(source: "me", transcriber: me, format: format)
			let theirs = try await Track(source: "others", transcriber: others, format: format)
			tracks = [mine, theirs]
			do {
				try microphone.start(mine.feeder)
			} catch {
				Out.fail("microphone", "\(error)")
			}
			do {
				try system.start(theirs.feeder)
			} catch {
				// a meeting in the room still works: only the microphone
				Out.send(["type": "warning", "code": "system-audio", "message": "\(error)"])
			}
		} catch {
			Out.fail("speech", "\(error)")
		}

		Out.send(["type": "ready"])
		await stopRequested()
		microphone.stop()
		system.stop()
		for track in tracks { await track.finish() }
		Out.send(["type": "done"])
	}
}
