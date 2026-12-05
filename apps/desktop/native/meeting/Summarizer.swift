// Summarizing with the on-device model of Apple Intelligence (Foundation Models). Its context is
// small (about 4000 tokens for instructions, input and answer), so a long transcript goes in
// parts: each part becomes short notes, the notes of all parts become the summary. Notes that
// are still too long go round once more.

import Foundation
import FoundationModels

@Generable
struct MeetingSummary {
	@Guide(description: "Two to four sentences: what the meeting was about and what came out of it")
	var overview: String
	@Guide(description: "The main points discussed, one short sentence each, at most eight")
	var points: [String]
	@Guide(description: "Decisions that were made; empty if there were none")
	var decisions: [String]
	@Guide(
		description:
			"Tasks agreed on, each with who does it and by when if that was said; empty if there were none"
	)
	var tasks: [String]
}

/** What the model is told, in the meeting's language. */
struct Prompts {
	let instructions: String
	let condense: String
	let notesFollow: String
	let transcriptFollows: String

	init(lang: String) {
		if lang.hasPrefix("de") {
			instructions = """
				Du fasst Besprechungen zusammen. Das Transkript stammt aus automatischer Spracherkennung \
				und kann Fehler enthalten. Jede Zeile beginnt mit Uhrzeit und Sprecher: „Ich“ ist die \
				Person, die aufgenommen hat, „Andere“ sind die übrigen Teilnehmenden. Schreib auf \
				Deutsch, sachlich und knapp. Übernimm nur, was im Text steht.
				"""
			condense = """
				Fasse diesen Ausschnitt einer Besprechung in höchstens zwölf Stichpunkten zusammen: \
				Themen, Ergebnisse, Entscheidungen und Aufgaben (mit Person und Termin, wenn genannt).
				"""
			notesFollow = "Notizen zu den Abschnitten einer Besprechung, in zeitlicher Reihenfolge:"
			transcriptFollows = "Transkript einer Besprechung:"
		} else {
			instructions = """
				You summarize meetings. The transcript comes from automatic speech recognition and may \
				contain errors. Each line starts with the time and the speaker: "Me" is the person who \
				recorded it, "Others" are the other participants. Write in English, plain and short. \
				Only use what the text says.
				"""
			condense = """
				Summarize this part of a meeting in at most twelve bullet points: topics, results, \
				decisions and tasks (with person and date when named).
				"""
			notesFollow = "Notes on the parts of a meeting, in order:"
			transcriptFollows = "Transcript of a meeting:"
		}
	}
}

/** Characters per part: about 1700 tokens of German, room left for the instructions and the answer. */
let partSize = 6000

/** `text` in parts of at most `size` characters, cut between lines (or words, in a very long line). */
func parts(_ text: String, size: Int) -> [String] {
	var out: [String] = []
	var current = ""
	func add(_ piece: String) {
		if !current.isEmpty, current.count + piece.count + 1 > size {
			out.append(current)
			current = ""
		}
		current += current.isEmpty ? piece : "\n" + piece
	}
	for line in text.split(separator: "\n", omittingEmptySubsequences: true) {
		if line.count <= size {
			add(String(line))
			continue
		}
		var piece = ""
		for word in line.split(separator: " ") {
			if !piece.isEmpty, piece.count + word.count + 1 > size {
				add(piece)
				piece = ""
			}
			piece += piece.isEmpty ? String(word) : " " + word
		}
		if !piece.isEmpty { add(piece) }
	}
	if !current.isEmpty { out.append(current) }
	return out
}

/** The model's context was too small for the input (the error's name differs between SDKs). */
func tooLong(_ error: Error) -> Bool {
	let text = String(describing: error)
	return text.contains("exceededContextWindowSize") || text.contains("contextSizeExceeded")
}

enum Summarizer {
	static func run(transcript: String, lang: String) async {
		let model = SystemLanguageModel.default
		switch model.availability {
		case .available:
			break
		case .unavailable(let reason):
			switch reason {
			case .appleIntelligenceNotEnabled: Out.fail("model-off")
			case .deviceNotEligible: Out.fail("model-device")
			case .modelNotReady: Out.fail("model-not-ready")
			@unknown default: Out.fail("model-unavailable", "\(reason)")
			}
		}
		if !model.supportsLocale(Locale(identifier: lang)) { Out.fail("model-language", lang) }
		let text = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
		if text.isEmpty { Out.fail("empty") }

		let prompts = Prompts(lang: lang)
		do {
			var input = text
			var notes = false
			// each round makes the text shorter; four are enough for many hours
			for _ in 0..<4 where input.count > partSize {
				let pieces = parts(input, size: partSize)
				var condensed: [String] = []
				for (i, piece) in pieces.enumerated() {
					Out.send(["type": "progress", "done": i, "total": pieces.count])
					condensed.append(try await condense(piece, prompts))
				}
				input = condensed.joined(separator: "\n")
				notes = true
			}
			if input.count > partSize { input = String(input.prefix(partSize)) }
			let summary = try await summarize(input, notes: notes, prompts)
			Out.send([
				"type": "summary",
				"overview": summary.overview,
				"points": summary.points,
				"decisions": summary.decisions,
				"tasks": summary.tasks,
			])
		} catch {
			Out.fail("model", "\(error)")
		}
	}

	/** Short notes on one part; halved and tried again while the model says it is too long. */
	static func condense(_ piece: String, _ prompts: Prompts) async throws -> String {
		// meetings talk about anything: transforming the user's own text may touch any topic
		let session = LanguageModelSession(
			model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
			instructions: prompts.instructions)
		do {
			return try await session.respond(
				to: "\(prompts.condense)\n\n\(piece)",
				options: GenerationOptions(temperature: 0.3, maximumResponseTokens: 600)
			).content
		} catch where tooLong(error) && piece.count > 1000 {
			var out: [String] = []
			for half in parts(piece, size: piece.count / 2 + 1) {
				out.append(try await condense(half, prompts))
			}
			return out.joined(separator: "\n")
		}
	}

	static func summarize(_ input: String, notes: Bool, _ prompts: Prompts) async throws
		-> MeetingSummary
	{
		let session = LanguageModelSession(instructions: prompts.instructions)
		let prompt = "\(notes ? prompts.notesFollow : prompts.transcriptFollows)\n\n\(input)"
		do {
			return try await session.respond(
				to: prompt, generating: MeetingSummary.self,
				options: GenerationOptions(temperature: 0.3)
			).content
		} catch where String(describing: error).contains("guardrail") {
			// the structured answer has the default guardrails; as plain text the permissive ones count
			let plain = LanguageModelSession(
				model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
				instructions: prompts.instructions)
			let text = try await plain.respond(
				to: "\(prompt)\n\n\(prompts.condense)", options: GenerationOptions(temperature: 0.3)
			).content
			return MeetingSummary(overview: text, points: [], decisions: [], tasks: [])
		}
	}
}
