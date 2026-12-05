// The dictionary: words the recognition gets wrong otherwise (names, terms). They go to the
// analyzer as context, so it listens for them, and what it writes instead is replaced. The
// Learner adds to it: when the person fixes a word in the text right after a dictation, the
// fixed word and what was dictated become an entry.

import AppKit

/** What packages/core/src/dictation.ts calls DictationWord[]. */
struct Vocabulary: Equatable {
	struct Entry: Equatable {
		let word: String
		let heard: [String]
	}

	var entries: [Entry] = []

	init(entries: [Entry] = []) {
		self.entries = entries
	}

	init(json: Any?) {
		entries = ((json as? [[String: Any]]) ?? []).compactMap { object in
			guard let word = object["word"] as? String, !word.isEmpty else { return nil }
			return Entry(word: word, heard: (object["heard"] as? [String]) ?? [])
		}
	}

	var words: [String] { entries.map(\.word) }

	/**
	 * `text` with each entry's spellings replaced by the word, whole words only, case and the
	 * gaps between words ("See Burger", "see-burger") left open. The word itself too, so its
	 * capitals are right ("seeburger").
	 */
	func apply(_ text: String) -> String {
		var out = text
		for entry in entries {
			// the longest spelling first: "See Burger AG" before "See Burger"
			for phrase in (entry.heard + [entry.word]).sorted(by: { $0.count > $1.count }) {
				let parts = phrase.split(whereSeparator: { $0 == " " || $0 == "-" })
					.map { NSRegularExpression.escapedPattern(for: String($0)) }
				guard !parts.isEmpty else { continue }
				let pattern = "(?<![\\p{L}\\p{N}])" + parts.joined(separator: "[\\s\\-]+") + "(?![\\p{L}\\p{N}])"
				guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
				else { continue }
				out = regex.stringByReplacingMatches(
					in: out, range: NSRange(out.startIndex..., in: out),
					withTemplate: NSRegularExpression.escapedTemplate(for: entry.word))
			}
		}
		return out
	}
}

/** A word in a text, with where it is. */
struct Token {
	let text: String
	let range: Range<String.Index>
}

func tokens(_ s: String) -> [Token] {
	var out: [Token] = []
	var start: String.Index?
	var i = s.startIndex
	func isWord(_ c: Character) -> Bool { c.isLetter || c.isNumber || c == "-" || c == "'" || c == "’" }
	while i < s.endIndex {
		if isWord(s[i]) {
			if start == nil { start = i }
		} else if let from = start {
			out.append(Token(text: String(s[from..<i]), range: from..<i))
			start = nil
		}
		i = s.index(after: i)
	}
	if let from = start { out.append(Token(text: String(s[from...]), range: from..<s.endIndex)) }
	return out
}

/** Edit distance, for how alike two spellings are. */
func distance(_ a: String, _ b: String) -> Int {
	let a = Array(a), b = Array(b)
	if a.isEmpty { return b.count }
	if b.isEmpty { return a.count }
	var row = Array(0...b.count)
	for i in 1...a.count {
		var previous = row[0]
		row[0] = i
		for j in 1...b.count {
			let current = row[j]
			row[j] = min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] == b[j - 1] ? 0 : 1))
			previous = current
		}
	}
	return row[b.count]
}

/**
 * The corrections in `after` of the words of `before` in `region`: runs of up to three dictated
 * words replaced by up to two others that are spelled alike (a misheard name, not a rewrite).
 * Returns (fixed, dictated) pairs.
 */
func corrections(before: String, after: String, region: Range<String.Index>) -> [(String, String)] {
	let old = tokens(before)
	let new = tokens(after)
	// a field of a whole document: too much to compare word by word
	guard old.count * new.count < 4_000_000 else { return [] }
	// the longest common subsequence of words, then the runs between its matches
	var lcs = Array(repeating: Array(repeating: 0, count: new.count + 1), count: old.count + 1)
	for i in stride(from: old.count - 1, through: 0, by: -1) {
		for j in stride(from: new.count - 1, through: 0, by: -1) {
			lcs[i][j] =
				old[i].text == new[j].text ? lcs[i + 1][j + 1] + 1 : max(lcs[i + 1][j], lcs[i][j + 1])
		}
	}
	var out: [(String, String)] = []
	var i = 0, j = 0
	var gone: [Token] = [], came: [Token] = []
	func close() {
		defer {
			gone = []
			came = []
		}
		guard (1...3).contains(gone.count), (1...2).contains(came.count),
			gone.allSatisfy({ region.contains($0.range.lowerBound) })
		else { return }
		let dictated = gone.map(\.text).joined(separator: " ")
		let fixed = came.map(\.text).joined(separator: " ")
		let a = dictated.lowercased().filter { $0.isLetter || $0.isNumber }
		let b = fixed.lowercased().filter { $0.isLetter || $0.isNumber }
		guard b.count >= 2, dictated != fixed else { return }
		// A grammar fix is not a misheard name, and learning one would change that word in every
		// later dictation (the dictionary replaces case-insensitively). So none of these: a capital
		// only at the start ("die" → "Die" at a sentence's start), a fix without a capital or
		// digit ("gesprochen" → "besprochen"), as many words for as many others ("haben heute"
		// → "hatten gestern"), one letter more or less at the end ("Kunde" → "Kunden"; two
		// letters stay allowed, "Seeburg" → "Seeburger" is what the recognition does to names).
		if a == b {
			if gone.count == 1, came.count == 1, dictated.dropFirst() == fixed.dropFirst() { return }
		} else {
			if !fixed.contains(where: { $0.isUppercase || $0.isNumber }) { return }
			if gone.count == came.count, gone.count > 1 { return }
			let (short, long) = a.count < b.count ? (a, b) : (b, a)
			if long.count - short.count == 1, long.hasPrefix(short) { return }
		}
		// the same letters (other capitals, written together) or spelled alike
		if a == b || Double(distance(a, b)) <= Double(max(a.count, b.count)) * 0.5 {
			out.append((fixed, dictated))
		}
	}
	while i < old.count || j < new.count {
		if i < old.count, j < new.count, old[i].text == new[j].text {
			close()
			i += 1
			j += 1
		} else if j < new.count, i == old.count || lcs[i][j + 1] >= lcs[i + 1][j] {
			came.append(new[j])
			j += 1
		} else {
			gone.append(old[i])
			i += 1
		}
	}
	close()
	return out
}

/**
 * Watches the text field a dictation went into: when its text changes and then rests, the
 * corrections of dictated words are learned. Only where the app shows its text through the
 * Accessibility interface (most native apps; browsers and Electron apps often do).
 */
@MainActor
final class Learner {
	var learned: (_ word: String, _ heard: String) -> Void = { _, _ in }

	private var element: AXUIElement?
	private var before = ""
	private var region: Range<String.Index>?
	private var last = ""
	private var changedAt: Date?
	private var startedAt = Date()
	private var timer: Timer?

	/** After `text` was pasted: the field it went into is watched for a while. */
	func watch(_ text: String) {
		stop()
		// the app handles ⌘V a moment after it was sent
		DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
			MainActor.assumeIsolated { self?.capture(text.trimmingCharacters(in: .whitespaces)) }
		}
	}

	func stop() {
		timer?.invalidate()
		timer = nil
		element = nil
		changedAt = nil
	}

	private func capture(_ text: String) {
		guard let element = Learner.focused(), let value = Learner.value(element),
			let region = value.range(of: text, options: .backwards)
		else { return }
		self.element = element
		before = value
		last = value
		self.region = region
		startedAt = Date()
		timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
			MainActor.assumeIsolated { self?.check() }
		}
	}

	private func check() {
		guard let element, let region else { return stop() }
		let value = Learner.value(element)
		if let value, value != last {
			last = value
			changedAt = Date()
		}
		let left = Learner.focused().map { !CFEqual($0, element) } ?? true
		let rested = changedAt.map { Date().timeIntervalSince($0) > 4 } ?? false
		let over = Date().timeIntervalSince(startedAt) > 120
		guard left || rested || over else { return }
		if changedAt != nil {
			for (word, heard) in corrections(before: before, after: last, region: region).prefix(3) {
				learned(word, heard)
			}
		}
		stop()
	}

	private static func focused() -> AXUIElement? {
		var focused: AnyObject?
		let system = AXUIElementCreateSystemWide()
		guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused)
			== .success, let focused
		else { return nil }
		return (focused as! AXUIElement)
	}

	private static func value(_ element: AXUIElement) -> String? {
		var value: AnyObject?
		guard AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &value) == .success
		else { return nil }
		return value as? String
	}
}
