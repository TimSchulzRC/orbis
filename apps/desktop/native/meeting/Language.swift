// Which language a meeting is in. The Speech framework cannot tell by itself: every transcriber
// listens for one language. So with several to choose from ("auto:de,en") each source feeds one
// transcriber per language for the first stretch of speech, and the one that fits best wins:
// sure of its words (its confidence) and writing text that reads like its language
// (NaturalLanguage). The others stop; the winner goes on alone.

import Foundation
import NaturalLanguage
import Speech

/** "de" or "auto:de,en-GB": the languages to choose from, in order. Nil if one is unknown. */
func candidates(_ langs: String) async -> [Locale]? {
	let list = langs.hasPrefix("auto:") ? String(langs.dropFirst(5)) : langs
	var out: [Locale] = []
	for lang in list.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces) })
	where !lang.isEmpty {
		guard let locale = await speechLocale(lang) else { return nil }
		if !out.contains(where: { $0.identifier(.bcp47) == locale.identifier(.bcp47) }) {
			out.append(locale)
		}
	}
	return out.isEmpty ? nil : out
}

/** A final line of one language, held back while it decides, with how much it counts. */
private struct Held {
	let line: Said
	/** Seconds of speech, times confidence, times how much the text reads like its language. */
	let worth: Double
}

/**
 * The results of all tracks, and what of them is written. While it decides, final text is held
 * back (only the language that wins writes it); volatile text of the language ahead goes out
 * so the app can show the words as they come.
 *
 * How a language fits, tried on German and English speech and on meetings that mix both: line by
 * line, the seconds it heard, times its confidence, times NaturalLanguage's probability that the
 * line is in its language (against the other candidates). Both alone fail on a mix: the German
 * transcriber writes English speech as English, sure of itself (confidence 0.7 to 0.9), so its
 * confidence and its text as a whole look German enough; but those lines are English, and count
 * nothing for German. The English transcriber writes German speech as gibberish that reads as
 * German, with low confidence. The sum is divided by the most seconds any language heard, so
 * speech a language could not make out at all counts against it.
 */
final class Session: @unchecked Sendable {
	/** Seconds of final text the language ahead needs before it wins early. */
	static let enough = 20.0
	/**
	 * How far ahead it has to be, too. One language alone: the right one scored 0.7 to 1, the other
	 * 0. A meeting that mixes them is close for its first minute and needs the whole of it.
	 */
	static let ahead = 0.25
	/** Seconds after the start when it decides with whatever there is. */
	static let longest = 60.0

	let locales: [Locale]
	private let write: Bool
	private let volatile: Bool
	private let early: Bool
	private let decided: (Int) -> Void
	private let lock = NSLock()
	private(set) var winner: Int?
	private var held: [[Held]]
	private var leading = 0
	/** Called with every final line that is written (under the lock, in order). */
	var onFinal: ((Said) -> Void)?

	/**
	 * `write`: text goes out (not while trying languages on a file's first part). `early`: decides
	 * as soon as the language ahead has `enough` text, else only on `decide()`. `decided`: called
	 * once a language won, with its index, after its text is out.
	 */
	init(
		locales: [Locale], write: Bool, volatile: Bool, early: Bool = true,
		decided: @escaping (Int) -> Void = { _ in }
	) {
		self.locales = locales
		self.write = write
		self.volatile = volatile
		self.early = early
		self.decided = decided
		held = locales.map { _ in [] }
		if locales.count == 1 { winner = 0 }
	}

	var languages: [String] { locales.map { $0.identifier(.bcp47) } }

	/** Says what it does: tries several languages, or records in the one there is. */
	func open() {
		if locales.count > 1 {
			Out.send(["type": "detecting", "languages": languages])
		} else {
			Out.send(["type": "language", "lang": languages[0]])
		}
	}

	func take(_ result: SpeechTranscriber.Result, source: String, candidate: Int) {
		guard let line = Said(result, source: source) else { return }
		var won: Int?
		lock.withLock {
			if let winner {
				guard candidate == winner, write else { return }
				Out.send(line.event(final: result.isFinal))
				if result.isFinal { onFinal?(line) }
				return
			}
			if result.isFinal {
				let seconds = max(0, line.end - line.start)
				let worth = seconds * (line.confidence ?? 0.5) * fit(line.text, candidate)
				held[candidate].append(Held(line: line, worth: worth))
				leading = best()
				if early, covered(leading) >= Session.enough, clear(leading) { won = choose(leading) }
			} else if volatile, write, candidate == leading {
				Out.send(line.event(final: false))
			}
		}
		if let won { decided(won) }
	}

	/** Decides now with what there is (the time is up, or the recording ended). */
	func decide() {
		var won: Int?
		lock.withLock {
			if winner == nil { won = choose(best()) }
		}
		if let won { decided(won) }
	}

	/** Under the lock: `candidate` wins; its text so far goes out in order. */
	private func choose(_ candidate: Int) -> Int {
		if ProcessInfo.processInfo.environment["ORBIS_DEBUG"] != nil {
			for c in locales.indices {
				let s = String(format: "%.3f", score(c) ?? -1)
				FileHandle.standardError.write(
					"\(languages[c]): score \(s), \(held[c].count) lines, \(covered(c)) s\n"
						.data(using: .utf8)!)
			}
		}
		winner = candidate
		Out.send(["type": "language", "lang": languages[candidate]])
		if write {
			for held in held[candidate].sorted(by: { $0.line.start < $1.line.start }) {
				Out.send(held.line.event(final: true))
				onFinal?(held.line)
			}
		}
		held = locales.map { _ in [] }
		return candidate
	}

	/** The candidate that fits best so far; the first one while there is no text. */
	private func best() -> Int {
		var best = 0
		var top = -Double.infinity
		for c in locales.indices {
			if let s = score(c), s > top {
				top = s
				best = c
			}
		}
		return best
	}

	/** Whether `c` is ahead of every other candidate by `ahead`. */
	private func clear(_ c: Int) -> Bool {
		let mine = score(c) ?? 0
		return locales.indices.allSatisfy { $0 == c || mine - (score($0) ?? 0) >= Session.ahead }
	}

	/** Seconds of speech in its final text. */
	private func covered(_ c: Int) -> Double {
		held[c].reduce(0) { $0 + max(0, $1.line.end - $1.line.start) }
	}

	/** 0…1; nil without final text. */
	private func score(_ c: Int) -> Double? {
		guard !held[c].isEmpty else { return nil }
		let most = locales.indices.map(covered).max() ?? 0
		return most > 0 ? held[c].reduce(0) { $0 + $1.worth } / most : 0
	}

	/** The probability that `text` is in the language of `c`, against the other candidates'. */
	private func fit(_ text: String, _ c: Int) -> Double {
		let codes = Set(locales.compactMap { $0.language.languageCode?.identifier })
		// one language in several regions: the text cannot tell them apart
		guard codes.count > 1, let code = locales[c].language.languageCode?.identifier else { return 1 }
		let recognizer = NLLanguageRecognizer()
		recognizer.languageConstraints = codes.map { NLLanguage(rawValue: $0) }
		recognizer.processString(text)
		return recognizer.languageHypotheses(withMaximum: codes.count)[NLLanguage(rawValue: code)] ?? 0
	}
}
