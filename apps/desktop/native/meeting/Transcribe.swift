// Transcribing a saved recording again (Tape.swift: "me" left, "others" right), e.g. in another
// language. Much faster than it took to record: the transcribers read the file as fast as they can.

import AVFoundation
import Speech

enum Transcribe {
	/** Seconds at the start of the file on which the languages are tried. */
	static let firstPart = 120.0

	static func run(path: String, lang: String) async {
		guard SpeechTranscriber.isAvailable else { Out.fail("speech") }
		guard let locales = await candidates(lang) else { Out.fail("language", lang) }
		let input: AVAudioFile
		do {
			input = try AVAudioFile(forReading: URL(fileURLWithPath: path))
		} catch {
			Out.fail("file", "\(error)")
		}
		let compare = locales.count > 1
		let probes = locales.map { transcriber($0, volatile: false, compare: compare) }
		await install(probes)
		guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: probes) else {
			Out.fail("speech", "no audio format")
		}
		let total = Double(input.length) / input.processingFormat.sampleRate
		let sources = Array(["me", "others"].prefix(Int(input.processingFormat.channelCount)))

		// each channel on its own, as the transcriber wants it, in a folder next to the file: the app
		// clears its folder of recordings when it starts, also of what a killed run left
		let folder = URL(fileURLWithPath: path).deletingLastPathComponent().appendingPathComponent(
			"orbis-transcribe-\(UUID().uuidString)")
		defer { try? FileManager.default.removeItem(at: folder) }
		let tapes: [Tape]
		let first: [[AVAudioPCMBuffer]]
		do {
			try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
			tapes = try sources.map {
				try Tape(next: folder.appendingPathComponent("audio").path, source: $0, format: format)
			}
			first = try split(input, into: tapes, format: format, keep: compare ? firstPart : 0)
		} catch {
			Out.fail("file", "\(error)")
		}
		for tape in tapes { tape.close() }
		// a channel cut short (a full disk) would give a transcript with less than the old one
		if tapes.contains(where: \.broken) { Out.fail("file", "could not split the recording") }
		Out.send(["type": "progress", "done": 0, "total": round(total)])

		var winner = 0
		if compare {
			// every language hears the whole first part: all at once, one would win before the others
			// have even started
			let trial = Session(locales: locales, write: false, volatile: false, early: false)
			trial.open()
			do {
				var tracks: [Track] = []
				for (s, source) in sources.enumerated() {
					for (c, locale) in locales.enumerated() {
						let track = try await Track(
							source: source, candidate: c,
							transcriber: transcriber(locale, volatile: false, compare: true), format: format,
							session: trial)
						for buffer in first[s] { track.feed(buffer) }
						tracks.append(track)
					}
				}
				await withTaskGroup(of: Void.self) { group in
					for track in tracks { group.addTask { await track.finish() } }
				}
			} catch {
				Out.fail("speech", "\(error)")
			}
			trial.decide()
			winner = trial.winner ?? 0
		}

		// the whole file in the language that won, from the start
		let session = Session(locales: [locales[winner]], write: true, volatile: false)
		if !compare { session.open() }
		var reached = 0.0
		var said = Date.distantPast
		session.onFinal = { line in
			reached = max(reached, line.end)
			if Date().timeIntervalSince(said) >= 1 {
				said = Date()
				Out.send(["type": "progress", "done": round(reached), "total": round(total)])
			}
		}
		do {
			var tracks: [Track] = []
			for (s, source) in sources.enumerated() {
				// as Float32: read as Int16, the analyzer stops at once with "end of file"
				let file = try AVAudioFile(forReading: tapes[s].url)
				tracks.append(
					try await Track(
						source: source, candidate: 0,
						transcriber: transcriber(locales[winner], volatile: false, compare: false),
						file: file, session: session))
			}
			await withTaskGroup(of: Void.self) { group in
				for track in tracks { group.addTask { await track.finish() } }
			}
			// a part missing: better no new transcript than one that replaces the old with less
			if tracks.contains(where: \.failed) { Out.fail("speech", "a transcription broke off") }
		} catch {
			Out.fail("speech", "\(error)")
		}
		Out.send(["type": "progress", "done": round(total), "total": round(total)])
		Out.send(["type": "done"])
	}

	/**
	 * Every channel of `input` into its tape, converted for the transcriber. Returns, per channel,
	 * the converted buffers of the first `keep` seconds.
	 */
	private static func split(
		_ input: AVAudioFile, into tapes: [Tape], format: AVAudioFormat, keep: Double
	) throws -> [[AVAudioPCMBuffer]] {
		let rate = input.processingFormat.sampleRate
		let chunk: AVAudioFrameCount = 65536
		guard
			let all = AVAudioPCMBuffer(pcmFormat: input.processingFormat, frameCapacity: chunk),
			let monoFormat = AVAudioFormat(
				commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false),
			let mono = AVAudioPCMBuffer(pcmFormat: monoFormat, frameCapacity: chunk)
		else { throw AudioError.coreAudio("buffer", -1) }
		var kept: [[AVAudioPCMBuffer]] = tapes.map { _ in [] }
		var keptFrames = tapes.map { _ in 0.0 }
		let feeders = tapes.indices.map { s in
			Feeder(target: format) { buffer in
				tapes[s].write(buffer)
				if keptFrames[s] < keep * format.sampleRate {
					kept[s].append(buffer)
					keptFrames[s] += Double(buffer.frameLength)
				}
			}
		}
		while input.framePosition < input.length {
			try input.read(into: all, frameCount: chunk)
			if all.frameLength == 0 { break }
			for s in tapes.indices {
				mono.frameLength = all.frameLength
				mono.floatChannelData![0].update(
					from: all.floatChannelData![s], count: Int(all.frameLength))
				feeders[s].feed(mono)
			}
		}
		return kept
	}
}
