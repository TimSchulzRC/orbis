// orbis-meeting: records a meeting and summarizes it, all on this Mac (macOS 26 or later). The
// desktop app (apps/desktop/src/meeting.ts) starts it and reads one JSON object per line from
// its output.
//
//   orbis-meeting record <lang>      microphone ("me") and the Mac's sound ("others"), transcribed
//                                    with SpeechAnalyzer; ends after "stop" (or the end) on stdin
//   orbis-meeting summarize <lang>   the transcript on stdin, summarized with the on-device model
//   orbis-meeting languages          the languages SpeechTranscriber can recognize on this Mac
//
// What it writes (apps/desktop/src/meeting.ts reads it):
//   {"type":"preparing"}                       the speech model for the language is downloading
//   {"type":"ready"}                           recording
//   {"type":"warning","code":"system-audio"}   only the microphone: the Mac's sound is not recorded
//   {"type":"text","source":"me"|"others","start":s,"end":s,"text":"…","final":bool}
//   {"type":"done"}                            all text is out
//   {"type":"progress","done":n,"total":n}     summarizing: parts of a long transcript
//   {"type":"summary","overview":"…","points":[…],"decisions":[…],"tasks":[…]}
//   {"type":"languages","languages":["de-DE","en-US",…]}   BCP 47, for "record"
//   {"type":"error","code":"…","message":"…"}  then it ends with status 1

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
		guard let command = args.first else { Out.fail("usage", "orbis-meeting record|summarize <lang> | languages") }
		let lang = args.count > 1 ? args[1] : Locale.current.language.languageCode?.identifier ?? "en"
		switch command {
		case "record":
			await Recorder.run(lang: lang)
		case "languages":
			let languages = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
			Out.send(["type": "languages", "languages": languages])
		case "summarize":
			var text = ""
			while let line = readLine(strippingNewline: false) { text += line }
			await Summarizer.run(transcript: text, lang: lang)
		default:
			Out.fail("usage", "orbis-meeting record|summarize <lang> | languages")
		}
		exit(0)
	}
}
