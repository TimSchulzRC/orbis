// Dictation in any app: hold the shortcut (Keys.swift), speak, let go, and the text goes into the
// app in front as if it was typed. A short tap instead keeps listening until the next tap (hands
// free), or until the stop button in the pill (Pill.swift); Esc or ✕ throws the dictation away.
// Another language picked in the pill counts for the dictation running, from its first word. The
// dictionary (Vocabulary.swift) puts names and terms right. Runs for as long as the desktop app
// wants dictation (`orbis-meeting dictate`), so the speech model is loaded and a transcriber
// stands ready before the key goes down.
//
// Reading the key and pasting both need the Accessibility permission (macOS asks for it in the
// name of Orbis, the app that started this helper).

import AppKit
import AVFoundation
import Speech

/**
 * One dictation's transcriber, started before it is needed: the analyzer waits for sound, so
 * the first word after the key goes down is not lost to loading.
 */
final class Take {
	let locale: Locale
	/** The format the transcriber takes. */
	let format: AVAudioFormat
	/** Sound in any format. */
	let feeder: Feeder
	/** Sound in `format`, as it comes out of a feeder. Called on the audio thread. */
	let hear: (AVAudioPCMBuffer) -> Void
	let meter: Meter
	private let analyzer: SpeechAnalyzer
	private let input: AsyncStream<AnalyzerInput>.Continuation
	private let results: Task<String, Never>
	private let fed: Heard

	init(locale: Locale, format: AVAudioFormat, words: [String]) async throws {
		let transcriber = SpeechTranscriber(
			locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
		let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
		self.input = input
		self.locale = locale
		self.format = format
		analyzer = SpeechAnalyzer(modules: [transcriber])
		let fed = Heard()
		let meter = Meter()
		self.fed = fed
		self.meter = meter
		let hear = { (buffer: AVAudioPCMBuffer) in
			fed.any = true
			input.yield(AnalyzerInput(buffer: buffer))
			meter.report(loudness(buffer))
		}
		self.hear = hear
		feeder = Feeder(target: format, deliver: hear)
		results = Task {
			var finals: [String] = []
			do {
				for try await result in transcriber.results where result.isFinal {
					finals.append(String(result.text.characters))
				}
			} catch {
				Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
			}
			return joinSpoken(finals)
		}
		// the dictionary's words: the analyzer listens for them
		if !words.isEmpty {
			let context = AnalysisContext()
			context.contextualStrings[.general] = words
			try? await analyzer.setContext(context)
		}
		try await analyzer.prepareToAnalyze(in: format)
		try await analyzer.start(inputSequence: stream)
	}

	/** Everything said so far, as text. */
	func finish() async -> String {
		input.finish()
		do {
			try await analyzer.finalizeAndFinishThroughEndOfInput()
		} catch {
			Out.send(["type": "warning", "code": "transcription", "message": "\(error)"])
		}
		// without any sound its results never end
		if fed.any { return await results.value }
		results.cancel()
		return ""
	}

	func cancel() async {
		input.finish()
		results.cancel()
		await analyzer.cancelAndFinishNow()
	}
}

/**
 * How loud the microphone is, for the pill; called on the audio thread. Sendable, so a closure
 * made on the main actor is not taken to belong to it (that would trap on the audio thread).
 */
final class Meter: @unchecked Sendable {
	var onLevel: @Sendable (Float) -> Void = { _ in }
	func report(_ level: Float) { onLevel(level) }
}

/**
 * Between the microphone and the take: keeps what it heard, so that a take in another language
 * can take over with all of it. Called on the audio thread, the hand-over from anywhere.
 */
final class Relay: @unchecked Sendable {
	private let lock = NSLock()
	private var take: Take
	/** What was heard so far, in the first take's format; nil once longer than `keep`. */
	private var heard: [AVAudioPCMBuffer]? = []
	private var frames: AVAudioFramePosition = 0
	/** Ten minutes: a hands-free dictation forgotten for an hour should not fill the memory. */
	private let keep: TimeInterval = 600

	init(_ take: Take) { self.take = take }

	/** `buffer` is in the first take's format (the microphone's feeder converts to it). */
	func feed(_ buffer: AVAudioPCMBuffer) {
		lock.lock()
		defer { lock.unlock() }
		if heard != nil {
			frames += AVAudioFramePosition(buffer.frameLength)
			if Double(frames) / buffer.format.sampleRate > keep { heard = nil } else { heard?.append(buffer) }
		}
		pass(buffer, to: take)
	}

	/** `next` hears all heard so far, then what comes; false (and nothing changes) once too long. */
	func hand(to next: Take) -> Bool {
		lock.lock()
		defer { lock.unlock() }
		guard let heard else { return false }
		for buffer in heard { pass(buffer, to: next) }
		take = next
		return true
	}

	private func pass(_ buffer: AVAudioPCMBuffer, to take: Take) {
		if buffer.format == take.format { take.hear(buffer) } else { take.feeder.feed(buffer) }
	}
}

/** Whether a take got any sound: one that got none never ends its results. */
final class Heard: @unchecked Sendable {
	var any = false
}

/** The final results of a take as one text: punctuation at the start of a result joins the text before it. */
func joinSpoken(_ parts: [String]) -> String {
	var out = ""
	for part in parts {
		let piece = part.trimmingCharacters(in: .whitespacesAndNewlines)
		if piece.isEmpty { continue }
		if out.isEmpty || piece.first.map({ ".,;:!?)…".contains($0) }) == true {
			out += piece
		} else {
			out += " " + piece
		}
	}
	return out
}

/** RMS of a buffer, roughly 0…1 for speech. */
func loudness(_ buffer: AVAudioPCMBuffer) -> Float {
	let n = Int(buffer.frameLength)
	guard n > 0 else { return 0 }
	var sum: Float = 0
	if let data = buffer.floatChannelData?[0] {
		for i in 0..<n { sum += data[i] * data[i] }
	} else if let data = buffer.int16ChannelData?[0] {
		for i in 0..<n {
			let v = Float(data[i]) / Float(Int16.max)
			sum += v * v
		}
	} else {
		return 0
	}
	// speech sits around 0.02…0.2 RMS: stretched so a normal voice fills the bars
	return min(1, (sum / Float(n)).squareRoot() * 6)
}

/** What the desktop app sets (apps/desktop/src/dictation.ts). */
struct DictationConfig {
	var lang = "en"
	/** The microphone's Core Audio UID; nil: the one macOS uses. */
	var microphone: String?
	var shortcut = Shortcut()
	var clean = true
	var vocabulary = Vocabulary()
	/** Corrections in the text after a dictation join the dictionary. */
	var learn = true
	/** The app's language: the pill's few words. */
	var ui = "en"
}

/**
 * The dictation: the key's state, the take that is listening, and what happens when it ends.
 * Everything here runs on the main thread.
 */
@MainActor
final class Dictator {
	enum Phase {
		/** waiting for the key */
		case idle
		/** the key is down, not long enough yet to be dictation rather than a shortcut */
		case pressed
		/** listening while the key is held */
		case holding
		/** listening until the next tap */
		case handsFree
		/** turning what was said into text */
		case finishing
	}

	private var config = DictationConfig()
	private let keys = KeyWatcher()
	private let pill = Pill()
	private let learner = Learner()
	private var recordTimer: Timer?
	private var phase = Phase.idle
	/** When the key went down, from its event (seconds since the Mac started). */
	private var pressedAt: TimeInterval = 0
	private var startTimer: Timer?
	/** The next take, ready before the key goes down. */
	private var ready: Task<Take?, Never>?
	/** The take that listens, with its microphone; nil once it failed to start. */
	private var running: Task<Running?, Never>?
	/** A tap while hands free: it ends when the key comes up. */
	private var stopOnRelease = false
	private var locale: Locale?
	private var format: AVAudioFormat?
	private var permissionTimer: Timer?

	/** A tap: shorter than this from key down to key up keeps listening hands free. */
	private let tapTime: TimeInterval = 0.35
	/** Held this long without another key, it is dictation (not ⌘C); then the microphone starts. */
	private let holdTime: TimeInterval = 0.12

	func run() {
		keys.down = { [weak self] time in MainActor.assumeIsolated { self?.keyDown(at: time) } }
		keys.up = { [weak self] time in MainActor.assumeIsolated { self?.keyUp(at: time) } }
		keys.other = { [weak self] in MainActor.assumeIsolated { self?.otherKey() } }
		keys.escape = { [weak self] in MainActor.assumeIsolated { self?.escape() ?? false } }
		keys.rejected = { [weak self] in
			MainActor.assumeIsolated {
				guard let self else { return }
				self.pill.show(.message(Pill.Flash.needsModifier.text(ui: self.config.ui)))
			}
		}
		// the buttons are SwiftUI's, the menu AppKit's: their actions run on the main thread
		pill.onStop = { [weak self] in
			MainActor.assumeIsolated {
				guard let self, self.phase == .handsFree else { return }
				Task { await self.finish() }
			}
		}
		pill.onCancel = { [weak self] in MainActor.assumeIsolated { _ = self?.escape() } }
		pill.onLanguage = { [weak self] tag in MainActor.assumeIsolated { self?.pick(tag) } }
		// the microphones to pick from, now and whenever one comes or goes
		Self.reportMicrophones()
		InputDevices.watch { Self.reportMicrophones() }
		learner.learned = { [weak self] word, heard in
			Out.send(["type": "learned", "word": word, "heard": heard])
			// not over a dictation that started meanwhile: the note would hide its pill
			guard let self, self.phase == .idle else { return }
			self.pill.note(word, ui: self.config.ui)
		}
		readCommands()
	}

	private nonisolated static func reportMicrophones() {
		let list = InputDevices.list().map { d -> [String: Any] in
			var entry: [String: Any] = ["id": d.uid, "name": d.name]
			if d.isDefault { entry["default"] = true }
			return entry
		}
		Out.send(["type": "microphones", "microphones": list])
	}

	// ---------- what the app says (stdin, one JSON object per line) ----------

	private func readCommands() {
		Thread.detachNewThread {
			while let line = readLine() {
				guard let data = line.data(using: .utf8),
					let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
				else { continue }
				DispatchQueue.main.async {
					MainActor.assumeIsolated { self.command(object) }
				}
			}
			// the app is gone
			exit(0)
		}
	}

	private func command(_ c: [String: Any]) {
		switch c["type"] as? String {
		case "config":
			var next = config
			if let lang = c["lang"] as? String { next.lang = lang }
			if c["microphone"] != nil { next.microphone = c["microphone"] as? String }
			if let shortcut = Shortcut(json: c["shortcut"]) { next.shortcut = shortcut }
			if let clean = c["clean"] as? Bool { next.clean = clean }
			if c["words"] != nil { next.vocabulary = Vocabulary(json: c["words"]) }
			if let learn = c["learn"] as? Bool { next.learn = learn }
			if let ui = c["ui"] as? String { next.ui = ui }
			let first = locale == nil
			let langChanged = next.lang != config.lang
			let wordsChanged = next.vocabulary != config.vocabulary
			config = next
			keys.shortcut = config.shortcut
			pill.ui = config.ui
			if !config.learn { learner.stop() }
			if first || langChanged {
				Task { await prepare() }
			} else if wordsChanged, let old = ready {
				// the next take listens for the new words
				ready = nil
				Task { await old.value?.cancel() }
				readyNext()
			}
			if first { checkPermissions(ask: false) }
		case "ask":
			checkPermissions(ask: true)
		case "toggle":
			toggle()
		case "record":
			record()
		default:
			break
		}
	}

	// ---------- permissions ----------

	/** Accessibility (the key, the paste) and the microphone; asks macOS for them when `ask`. */
	private func checkPermissions(ask: Bool) {
		let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue(): ask] as CFDictionary
		let trusted = AXIsProcessTrustedWithOptions(options)
		var microphone: Bool? = nil
		switch AVCaptureDevice.authorizationStatus(for: .audio) {
		case .authorized: microphone = true
		case .denied, .restricted: microphone = false
		default:
			if ask {
				Task {
					let granted = await AVCaptureDevice.requestAccess(for: .audio)
					self.report(accessibility: AXIsProcessTrusted(), microphone: granted)
				}
			}
		}
		report(accessibility: trusted, microphone: microphone)
		if trusted {
			_ = keys.install()
		} else if permissionTimer == nil {
			// granted in System Settings: the key works from then on, without a restart
			permissionTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
				MainActor.assumeIsolated {
					guard let self, AXIsProcessTrusted() else { return }
					self.permissionTimer?.invalidate()
					self.permissionTimer = nil
					self.checkPermissions(ask: false)
				}
			}
		}
	}

	private var reported: (Bool, Bool?)?
	private func report(accessibility: Bool, microphone: Bool?) {
		if let reported, reported.0 == accessibility, reported.1 == microphone { return }
		reported = (accessibility, microphone)
		var event: [String: Any] = ["type": "permission", "accessibility": accessibility]
		if let microphone { event["microphone"] = microphone }
		Out.send(event)
	}

	// ---------- the speech model ----------

	/**
	 * The language's model (downloaded once per Mac) and the first take. A dictation running
	 * goes on in this language. Another language asked for meanwhile wins: this one stops.
	 */
	private func prepare() async {
		let lang = config.lang
		guard SpeechTranscriber.isAvailable else {
			Out.send(["type": "error", "code": "speech", "message": ""])
			return
		}
		if pill.languages.isEmpty {
			pill.languages = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
		}
		guard let locale = await speechLocale(lang) else {
			Out.send(["type": "error", "code": "language", "message": lang])
			return
		}
		guard config.lang == lang else { return }
		let probe = SpeechTranscriber(
			locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
		do {
			if let request = try await AssetInventory.assetInstallationRequest(supporting: [probe]) {
				Out.send(["type": "preparing"])
				try await request.downloadAndInstall()
			}
		} catch {
			Out.send(["type": "error", "code": "assets", "message": "\(error)"])
			return
		}
		let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [probe])
		guard config.lang == lang else { return }
		guard let format else {
			Out.send(["type": "error", "code": "speech", "message": "no audio format"])
			return
		}
		self.locale = locale
		self.format = format
		pill.lang = locale.identifier(.bcp47)
		// a take of the old language may be waiting: the next one is in this language
		if let old = ready {
			ready = nil
			Task { await old.value?.cancel() }
		}
		readyNext()
		pill.prepare()
		if phase == .holding || phase == .handsFree { retake() }
		Out.send([
			"type": "ready", "lang": locale.identifier(.bcp47),
			"clean": Cleaner.available(lang: locale.identifier(.bcp47)),
		])
	}

	/** Another language from the pill: kept by the app, and the dictation running switches to it. */
	private func pick(_ tag: String) {
		guard tag != config.lang else { return }
		config.lang = tag
		pill.lang = tag
		Out.send(["type": "lang", "lang": tag])
		Task { await prepare() }
	}

	/**
	 * The dictation running goes on with the take in the new language (`ready`): it hears
	 * everything said so far, then the microphone. Longer than the relay keeps, the old take
	 * stays and the language counts from the next dictation.
	 */
	private func retake() {
		guard let next = ready, let started = running else { return }
		ready = nil
		running = Task {
			guard let run = await started.value else {
				await next.value?.cancel()
				return nil
			}
			guard let take = await next.value, take.locale != run.take.locale else {
				await next.value?.cancel()
				return run
			}
			guard run.relay.hand(to: take) else {
				await take.cancel()
				return run
			}
			take.meter.onLevel = run.take.meter.onLevel
			await run.take.cancel()
			return Running(take: take, microphone: run.microphone, relay: run.relay)
		}
		readyNext()
	}

	private func readyNext() {
		guard let locale, let format else { return }
		ready = Task {
			do {
				return try await Take(locale: locale, format: format, words: config.vocabulary.words)
			} catch {
				Out.send(["type": "error", "code": "speech", "message": "\(error)"])
				return nil
			}
		}
	}

	// ---------- the key ----------

	private func keyDown(at time: TimeInterval) {
		switch phase {
		case .idle:
			phase = .pressed
			pressedAt = time
			startTimer?.invalidate()
			// a key with modifiers is never part of another shortcut: it starts at once
			if !keys.shortcut.isModifier { return begin(.holding) }
			startTimer = Timer.scheduledTimer(withTimeInterval: holdTime, repeats: false) { [weak self] _ in
				MainActor.assumeIsolated {
					guard let self, self.phase == .pressed else { return }
					self.begin(.holding)
				}
			}
		case .handsFree:
			stopOnRelease = true
		default:
			break
		}
	}

	private func keyUp(at time: TimeInterval) {
		let held = time - pressedAt
		switch phase {
		case .pressed:
			// a tap: listening until the next one
			startTimer?.invalidate()
			begin(.handsFree)
		case .holding:
			if held < tapTime {
				phase = .handsFree
				pill.show(.handsFree)
			} else {
				Task { await finish() }
			}
		case .handsFree where stopOnRelease:
			stopOnRelease = false
			Task { await finish() }
		default:
			break
		}
	}

	/** Another key while the dictation key is down: a shortcut (fn+←, ⌘C), not dictation. */
	private func otherKey() {
		switch phase {
		case .pressed:
			startTimer?.invalidate()
			phase = .idle
		case .holding:
			Task { await cancel() }
		case .handsFree:
			// the key was part of a shortcut (right Option + L for an @ in an address), not the
			// tap that ends the dictation
			stopOnRelease = false
		default:
			break
		}
	}

	private func escape() -> Bool {
		// the pill's language menu is open: Esc closes it
		if pill.menuOpen { return false }
		switch phase {
		case .holding, .handsFree:
			Task { await cancel() }
			return true
		default:
			return false
		}
	}

	/** The next shortcut pressed becomes the one (the desktop app keeps it); Esc keeps the old one. */
	private func record() {
		guard phase == .idle, keys.installed else {
			Out.send(["type": "shortcut", "cancelled": true])
			return
		}
		pill.show(.message(Pill.Flash.pressShortcut.text(ui: config.ui)))
		let end: (Shortcut?) -> Void = { [weak self] shortcut in
			guard let self else { return }
			self.recordTimer?.invalidate()
			self.keys.recording = nil
			self.pill.hide()
			if let shortcut {
				self.config.shortcut = shortcut
				self.keys.shortcut = shortcut
				Out.send(["type": "shortcut"].merging(shortcut.json) { a, _ in a })
			} else {
				Out.send(["type": "shortcut", "cancelled": true])
			}
		}
		keys.recording = { shortcut in MainActor.assumeIsolated { end(shortcut) } }
		// nobody pressed anything: the old one stays
		recordTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: false) { _ in
			MainActor.assumeIsolated { end(nil) }
		}
	}

	/** The menu bar's "Dictate": a hands-free dictation, or the end of one. */
	private func toggle() {
		switch phase {
		case .idle: begin(.handsFree)
		case .handsFree, .holding: Task { await finish() }
		default: break
		}
	}

	// ---------- a dictation ----------

	struct Running {
		let take: Take
		let microphone: Microphone
		let relay: Relay
	}

	private func begin(_ mode: Phase) {
		guard let next = ready else {
			phase = .idle
			pill.flash(.notReady, ui: config.ui)
			return
		}
		ready = nil
		phase = mode
		pill.show(mode == .handsFree ? .handsFree : .listening)
		if config.clean { Cleaner.prewarm(lang: config.lang) }
		let uid = config.microphone
		running = Task { [weak self] in
			guard let take = await next.value else { return nil }
			take.meter.onLevel = { [weak self] level in
				DispatchQueue.main.async { MainActor.assumeIsolated { self?.pill.level(level) } }
			}
			let microphone = Microphone(uid: uid)
			let relay = Relay(take)
			let feeder = Feeder(target: take.format) { relay.feed($0) }
			do {
				// starting the input device takes up to half a second; on the main thread it would
				// hold up the key watcher and with it every key typed meanwhile (a tap came in late
				// and counted as held)
				try await Task.detached { try microphone.start(feeder) }.value
			} catch {
				Out.send(["type": "error", "code": "microphone", "message": "\(error)"])
				await take.cancel()
				return nil
			}
			return Running(take: take, microphone: microphone, relay: relay)
		}
		Out.send(["type": "state", "state": "listening"])
		// the take after this one gets ready while this one listens
		readyNext()
		// no microphone: the dictation ends here rather than listen to nothing until the next tap
		let started = running
		Task {
			guard await started?.value == nil, running == started else { return }
			running = nil
			pill.flash(.failed, ui: config.ui)
			done()
		}
	}

	private func finish() async {
		guard phase == .holding || phase == .handsFree else { return }
		phase = .finishing
		pill.show(.processing)
		Out.send(["type": "state", "state": "processing"])
		let started = running
		running = nil
		guard let run = await started?.value else {
			pill.flash(.failed, ui: config.ui)
			return done()
		}
		// the last syllable is still on its way from the microphone
		try? await Task.sleep(for: .milliseconds(150))
		run.microphone.stop()
		let vocabulary = config.vocabulary
		var text = vocabulary.apply(await run.take.finish())
		if config.clean, !text.isEmpty {
			text = vocabulary.apply(
				await Cleaner.clean(text, lang: config.lang, words: vocabulary.words))
		}
		if text.isEmpty {
			pill.flash(.nothing, ui: config.ui)
		} else {
			Inserter.insert(text)
			Out.send(["type": "text", "text": text])
			pill.hide()
			if config.learn { learner.watch(text) }
		}
		done()
	}

	private func cancel() async {
		startTimer?.invalidate()
		pill.hide()
		phase = .idle
		stopOnRelease = false
		Out.send(["type": "state", "state": "idle"])
		let started = running
		running = nil
		if let run = await started?.value {
			run.microphone.stop()
			await run.take.cancel()
		}
	}

	private func done() {
		phase = .idle
		stopOnRelease = false
		Out.send(["type": "state", "state": "idle"])
	}
}

/** Puts text into the app in front: through the pasteboard and ⌘V, then the pasteboard as it was. */
enum Inserter {
	static func insert(_ text: String) {
		let board = NSPasteboard.general
		let saved = (board.pasteboardItems ?? []).map { item in
			let copy = NSPasteboardItem()
			for type in item.types {
				if let data = item.data(forType: type) { copy.setData(data, forType: type) }
			}
			return copy
		}
		board.clearContents()
		let item = NSPasteboardItem()
		// a space after a sentence: the next dictation starts as a new one
		let ends = text.last.map { ".!?:".contains($0) } ?? false
		item.setString(ends ? text + " " : text, forType: .string)
		// clipboard managers leave it out of their history (nspasteboard.org)
		item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
		item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.AutoGeneratedType"))
		board.writeObjects([item])
		let mine = board.changeCount

		paste()
		// the app reads the pasteboard when it handles ⌘V; then the old content comes back
		DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
			guard board.changeCount == mine else { return }
			board.clearContents()
			if !saved.isEmpty { board.writeObjects(saved) }
		}
	}

	/** ⌘V, as if typed; marked, so the key watcher lets it pass. */
	private static func paste() {
		let source = CGEventSource(stateID: .combinedSessionState)
		source?.userData = ownEvents
		let v: CGKeyCode = 9  // kVK_ANSI_V: V on QWERTY and QWERTZ
		for keyDown in [true, false] {
			guard let event = CGEvent(keyboardEventSource: source, virtualKey: v, keyDown: keyDown)
			else { continue }
			event.flags = .maskCommand
			event.post(tap: .cgSessionEventTap)
		}
	}
}

enum Dictation {
	/** Runs until the app closes stdin. */
	@MainActor
	static func run() -> Never {
		let app = NSApplication.shared
		// no Dock icon, no menu: only the pill
		app.setActivationPolicy(.accessory)
		let dictator = Dictator()
		dictator.run()
		app.run()
		exit(0)
	}
}
