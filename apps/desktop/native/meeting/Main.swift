// orbis-meeting: dictates into any app, all on this Mac (macOS 26 or later). The desktop app
// (apps/desktop/src/dictation.ts) starts it and reads one JSON object per line from its output.
//
//   orbis-meeting dictate            dictation (Dictation.swift) until stdin ends; takes JSON lines:
//                                    {"type":"config","lang":"de-DE","microphone":"<UID>"|null,
//                                     "shortcut":{"key":63,"mods":[]},
//                                     "clean":true,"words":[{"word":"…","heard":["…"]}],"learn":true,
//                                     "ui":"de"}, {"type":"ask"} (asks for the permissions),
//                                    {"type":"toggle"}, {"type":"record"} (the next shortcut pressed)
//   orbis-meeting languages          the languages SpeechTranscriber can recognize on this Mac
//
// What it writes:
//   {"type":"languages","languages":["de-DE","en-US",…]}   BCP 47
//   {"type":"error","code":"…","message":"…"}  an error; dictation goes on after one
//   {"type":"preparing"}                       the speech model for the language is downloading
//   {"type":"permission","accessibility":bool,"microphone":bool}   microphone only once known
//   {"type":"ready","lang":"de-DE","clean":bool}    the language's model is loaded; clean: tidying works
//   {"type":"state","state":"listening"|"processing"|"idle"}
//   {"type":"text","text":"…"}                      what went into the app in front
//   {"type":"shortcut","key":n,"mods":[…],"char":"D"} or {"type":"shortcut","cancelled":true}
//   {"type":"learned","word":"Seeburger","heard":"See Burger"}   a correction in the text
//   {"type":"lang","lang":"fr-FR"}                  another language, picked in the pill
//   {"type":"microphones","microphones":[{"id":"<UID>","name":"…","default":true},…]}
//                                                   at the start and whenever one comes or goes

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

@main
struct Main {
	static func main() async {
		let usage = "orbis-meeting dictate | languages"
		switch CommandLine.arguments.dropFirst().first {
		case "dictate":
			Dictation.run()
		case "languages":
			let languages = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
			Out.send(["type": "languages", "languages": languages])
		default:
			Out.fail("usage", usage)
		}
		exit(0)
	}
}
