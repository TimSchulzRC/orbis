// orbis-meeting: records a meeting and summarizes it, all on this Mac (macOS 26 or later). The
// desktop app (apps/desktop/src/meeting.ts, calls.ts) starts it and reads one JSON object per line
// from its output.
//
//   orbis-meeting record <langs> [--audio <file.m4a>]
//                                    microphone ("me") and the Mac's sound ("others"), transcribed
//                                    with SpeechAnalyzer; ends after "stop" (or the end) on stdin.
//                                    <langs> is one language ("de", "en-GB") or several to choose
//                                    from ("auto:de,en"; Language.swift). --audio also saves the
//                                    sound: "me" left, "others" right (Tape.swift)
//   orbis-meeting transcribe <file.m4a> <langs>
//                                    such a saved recording again, faster than real time
//   orbis-meeting summarize <lang>   the transcript on stdin, summarized with the on-device model
//   orbis-meeting calls              which call app records, until stdin ends (Calls.swift)
//   orbis-meeting languages          the languages SpeechTranscriber can recognize on this Mac
//
// What it writes (apps/desktop/src/meeting.ts reads it):
//   {"type":"preparing"}                       the speech model for the language is downloading
//   {"type":"ready"}                           recording
//   {"type":"detecting","languages":["de-DE","en-US"]}   trying these; final text waits for:
//   {"type":"language","lang":"de-DE"}         the language of the text (right after "ready" with
//                                              one language; with several, once one has won, and
//                                              then the text it heard so far)
//   {"type":"warning","code":"system-audio"}   only the microphone: the Mac's sound is not recorded
//   {"type":"text","source":"me"|"others","start":s,"end":s,"text":"…","final":bool}
//                                              s: seconds since the start; "transcribe" writes
//                                              final text only
//   {"type":"audio","path":"…","seconds":n}    the saved recording (--audio)
//   {"type":"done"}                            all text is out
//   {"type":"progress","done":n,"total":n}     summarizing: parts of a long transcript;
//                                              transcribing a file: seconds of it
//   {"type":"summary","overview":"…","points":[…],"decisions":[…],"tasks":[…]}
//   {"type":"languages","languages":["de-DE","en-US",…]}   BCP 47, for "record"
//   {"type":"call","active":bool,"app":"us.zoom.xos","name":"Zoom"}   a call started or ended
//   {"type":"error","code":"…","message":"…"}  then it ends with status 1; codes include
//                                              language, assets, speech, file, microphone

import Foundation
import Speech

enum Out {
	private static let lock = NSLock()

	static func send(_ object: [String: Any]) {
		guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
		lock.lock()
		defer { lock.unlock() }
		FileHandle.standardOutput.write(data)
		FileHandle.standardOutput.write(Data([0x0A]))
	}

	static func fail(_ code: String, _ message: String = "") -> Never {
		send(["type": "error", "code": code, "message": message])
		exit(1)
	}
}

/** The first line on stdin that says "stop", or its end (the app is gone). */
func stopRequested() async {
	await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
		Thread.detachNewThread {
			while let line = readLine() {
				if line.trimmingCharacters(in: .whitespaces) == "stop" { break }
			}
			done.resume()
		}
	}
}

@main
struct Main {
	static func main() async {
		let args = Array(CommandLine.arguments.dropFirst())
		let usage = "orbis-meeting record <langs> [--audio <file>] | transcribe <file> <langs> | summarize <lang> | calls | languages"
		guard let command = args.first else { Out.fail("usage", usage) }
		let fallback = Locale.current.language.languageCode?.identifier ?? "en"
		let lang = args.count > 1 ? args[1] : fallback
		switch command {
		case "record":
			var rest = Array(args.dropFirst())
			var audio: String?
			if let flag = rest.firstIndex(of: "--audio") {
				guard flag + 1 < rest.count else { Out.fail("usage", usage) }
				audio = rest[flag + 1]
				rest.removeSubrange(flag...flag + 1)
			}
			await Recorder.run(lang: rest.first ?? fallback, audio: audio)
		case "transcribe":
			guard args.count > 2 else { Out.fail("usage", usage) }
			await Transcribe.run(path: args[1], lang: args[2])
		case "calls":
			await Calls.run()
		case "languages":
			let languages = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
			Out.send(["type": "languages", "languages": languages])
		case "summarize":
			var text = ""
			while let line = readLine(strippingNewline: false) { text += line }
			await Summarizer.run(transcript: text, lang: lang)
		default:
			Out.fail("usage", usage)
		}
		exit(0)
	}
}
