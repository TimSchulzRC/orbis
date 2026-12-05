// What the meeting recorder and dictation share about speech recognition.

import Foundation
import Speech

/**
 * `lang` as a locale the transcriber knows. For a bare language ("de") SpeechTranscriber's
 * `supportedLocale(equivalentTo:)` picks any of its regions (de-AT one run, de-CH the next), so
 * the Mac's region comes first, then the language's usual one (de-DE, en-US).
 */
func speechLocale(_ lang: String) async -> Locale? {
	let wanted = Locale(identifier: lang)
	if wanted.region == nil, let code = wanted.language.languageCode?.identifier {
		let supported = await SpeechTranscriber.supportedLocales
		let usual = Locale.Language(identifier: wanted.language.maximalIdentifier).region?.identifier
		for region in [Locale.current.region?.identifier, usual].compactMap({ $0 }) {
			let tag = "\(code)-\(region)"
			if let found = supported.first(where: { $0.identifier(.bcp47) == tag }) { return found }
		}
	}
	return await SpeechTranscriber.supportedLocale(equivalentTo: wanted)
}
