// The shortcut that dictates, and the event tap that watches for it. A shortcut is any key with
// modifiers (⌃⌥D, F5), a modifier alone (fn, right ⌘) or modifiers together (⌃⌥, fn⌃). Which one
// is chosen by pressing it: the tap reads it while recording, so fn and the side of a modifier
// count, which a web page could not see.

import AppKit
import Carbon

/** Marks the events this helper posts itself (the paste), so its key watcher lets them pass. */
let ownEvents: Int64 = 0x6F72_6269  // "orbi"

/** What packages/core/src/dictation.ts calls DictationShortcut. */
struct Shortcut: Equatable {
	var key: Int64 = 63
	/** "ctrl", "opt", "shift", "cmd": held with the key. */
	var mods: Set<String> = []
	/** What the key types, for its label. */
	var char: String?

	/** Each modifier key's bit in the event flags (NX_DEVICE…KEYMASK: left and right apart). */
	static let modifierBits: [Int64: UInt64] = [
		55: 0x08, 54: 0x10, 56: 0x02, 60: 0x04, 58: 0x20, 61: 0x40, 59: 0x01, 62: 0x2000,
		63: CGEventFlags.maskSecondaryFn.rawValue, 179: CGEventFlags.maskSecondaryFn.rawValue,
	]
	static let modifierNames: [Int64: String] = [
		55: "cmd", 54: "cmd", 56: "shift", 60: "shift", 58: "opt", 61: "opt", 59: "ctrl", 62: "ctrl",
	]
	/** F1–F20: the only keys that may dictate alone, since they type nothing. */
	static let functionKeys: Set<Int64> = [
		122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90,
	]

	var isModifier: Bool { Shortcut.modifierBits[key] != nil }
	var isFn: Bool { key == 63 || key == 179 }
	/** Modifiers together (⌃⌥, fn⌃): held in any order, on either side, and nothing else with them. */
	var isChord: Bool { isModifier && !mods.isEmpty }
	/** The chord's modifiers by name, its key's own included. */
	var chord: Set<String> { mods.union([isFn ? "fn" : Shortcut.modifierNames[key] ?? ""]) }
	/** The Globe key of newer keyboards may come as 179. */
	func matches(_ code: Int64) -> Bool { isFn ? code == 63 || code == 179 : code == key }

	init(key: Int64 = 63, mods: Set<String> = [], char: String? = nil) {
		self.key = key
		self.mods = mods
		self.char = char
	}

	/**
	 * Modifiers pressed together (`held`, by name, fn included), `last` the one that went down
	 * last: a chord with fn has fn as its key, otherwise the last one; one alone keeps its side.
	 */
	init(modifiers held: Set<String>, last: Int64) {
		let code = last == 179 ? 63 : last
		if held.count > 1, held.contains("fn") {
			self.init(key: 63, mods: held.subtracting(["fn"]))
		} else if held.count > 1, let own = Shortcut.modifierNames[code] {
			self.init(key: code, mods: held.subtracting([own]))
		} else {
			self.init(key: code)
		}
	}

	init?(json: Any?) {
		guard let object = json as? [String: Any], let key = object["key"] as? Int else { return nil }
		self.key = Int64(key)
		mods = Set((object["mods"] as? [String]) ?? [])
		char = object["char"] as? String
	}

	var json: [String: Any] {
		var out: [String: Any] = ["key": Int(key), "mods": Array(mods).sorted()]
		if let char { out["char"] = char }
		return out
	}
}

/** The modifiers held, by name; fn left out (arrows and F keys carry it on their own). */
func heldMods(_ flags: CGEventFlags) -> Set<String> {
	var out: Set<String> = []
	if flags.contains(.maskControl) { out.insert("ctrl") }
	if flags.contains(.maskAlternate) { out.insert("opt") }
	if flags.contains(.maskShift) { out.insert("shift") }
	if flags.contains(.maskCommand) { out.insert("cmd") }
	return out
}

/** The modifiers held, by name, fn included: in a modifier's own event fn is the key, not an arrow's. */
func heldModifiers(_ flags: CGEventFlags) -> Set<String> {
	var out = heldMods(flags)
	if flags.contains(.maskSecondaryFn) { out.insert("fn") }
	return out
}

/** What `code` types on the current keyboard layout, without modifiers. */
func keyChar(_ code: Int64) -> String? {
	guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
		let pointer = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
	else { return nil }
	let data = Unmanaged<CFData>.fromOpaque(pointer).takeUnretainedValue() as Data
	var dead: UInt32 = 0
	var chars = [UniChar](repeating: 0, count: 4)
	var length = 0
	let status = data.withUnsafeBytes { raw -> OSStatus in
		guard let layout = raw.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return -1 }
		return UCKeyTranslate(
			layout, UInt16(code), UInt16(kUCKeyActionDisplay), 0, UInt32(LMGetKbdType()),
			OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, chars.count, &length, &chars)
	}
	// F keys, arrows and ↩ give control characters: no label (the app names those keys itself)
	guard status == noErr, length > 0, chars[0] >= 0x20, chars[0] != 0x7F else { return nil }
	return String(utf16CodeUnits: chars, count: length)
}

/**
 * Watches the keyboard through an event tap: the shortcut going down and up, any other key while
 * it is down (then it was a shortcut like ⌘C, not dictation), and Esc. While `recording`, it
 * swallows every key and hands back the next shortcut pressed.
 */
final class KeyWatcher {
	var shortcut = Shortcut() {
		didSet { if shortcut != oldValue { isDown = false } }
	}
	/** With the time the key went down or up (seconds since the Mac started). */
	var down: (TimeInterval) -> Void = { _ in }
	var up: (TimeInterval) -> Void = { _ in }
	var other: () -> Void = {}
	/** Esc: true swallows it (it ended a dictation), false lets it through. */
	var escape: () -> Bool = { false }
	/** Set: the next shortcut pressed goes here (nil: Esc); a key that would type alone does not count. */
	var recording: ((Shortcut?) -> Void)? {
		didSet {
			isDown = false
			recordModifier = nil
			recordedKey = nil
		}
	}
	/** A key pressed while recording that types on its own: it needs a modifier. */
	var rejected: () -> Void = {}

	private var tap: CFMachPort?
	private var isDown = false
	/** The modifier that went down last while recording, and all modifiers held then. */
	private var recordModifier: (code: Int64, held: Set<String>)?
	/** The key just recorded, still down: its repeats and its release stay out of the app too. */
	private var recordedKey: Int64?

	var installed: Bool { tap != nil }

	/** False while Orbis may not watch the keyboard (Accessibility). */
	func install() -> Bool {
		if tap != nil { return true }
		let events: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
		let mask = events.reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
		guard
			let tap = CGEvent.tapCreate(
				tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
				eventsOfInterest: mask, callback: keyCallback,
				userInfo: Unmanaged.passUnretained(self).toOpaque())
		else { return false }
		self.tap = tap
		let source = CFMachPortCreateRunLoopSource(nil, tap, 0)
		CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
		CGEvent.tapEnable(tap: tap, enable: true)
		return true
	}

	func handle(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
		// macOS turns a tap off when it is slow (or on request); it comes back on
		if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
			if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
			return Unmanaged.passUnretained(event)
		}
		if event.getIntegerValueField(.eventSourceUserData) == ownEvents {
			return Unmanaged.passUnretained(event)
		}
		if recording != nil { return record(type, event) }
		let code = event.getIntegerValueField(.keyboardEventKeycode)
		if let key = recordedKey, code == key {
			let repeats = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
			if type == .keyUp || (type == .keyDown && repeats) {
				if type == .keyUp { recordedKey = nil }
				return nil
			}
			if type == .keyDown { recordedKey = nil }
		}
		// the event's own time: the main thread may have been busy when it gets here
		let time = TimeInterval(event.timestamp) / 1_000_000_000
		if shortcut.isChord { return chord(type, code, event, time) }
		if shortcut.isModifier {
			if type == .flagsChanged {
				if shortcut.matches(code), let bit = Shortcut.modifierBits[shortcut.key] {
					let now = event.flags.rawValue & bit != 0
					if now != isDown {
						// alone: with another modifier held it is part of another shortcut
						var others = heldMods(event.flags)
						if let own = Shortcut.modifierNames[shortcut.key] { others.remove(own) }
						if !now || others.isEmpty {
							isDown = now
							now ? down(time) : up(time)
						}
					}
					// fn alone also does what System Settings says for the Globe key (emoji, input
					// source): the app in front does not see it, it dictates
					if shortcut.isFn { return nil }
				} else if isDown {
					other()
				}
			} else if type == .keyDown {
				if code == 53, escape() { return nil }
				if isDown { other() }
			}
			return Unmanaged.passUnretained(event)
		}
		// a key with modifiers (or an F key): the app in front never sees it
		if type == .keyDown {
			if shortcut.matches(code) {
				if isDown { return nil }  // held: the key repeats
				let repeats = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
				if !repeats, heldMods(event.flags) == shortcut.mods {
					isDown = true
					down(time)
					return nil
				}
			}
			if code == 53, escape() { return nil }
			if isDown { other() }
		} else if type == .keyUp, isDown, shortcut.matches(code) {
			isDown = false
			up(time)
			return nil
		}
		return Unmanaged.passUnretained(event)
	}

	/**
	 * Modifiers together: down once all of them are held (in whatever order they went down), up as
	 * soon as one of them comes up. Letting go of the others afterwards is part of the same press,
	 * not another key; one more modifier or any key while they are held is another shortcut.
	 */
	private func chord(
		_ type: CGEventType, _ code: Int64, _ event: CGEvent, _ time: TimeInterval
	) -> Unmanaged<CGEvent>? {
		if type == .flagsChanged, Shortcut.modifierBits[code] != nil {
			let held = heldModifiers(event.flags)
			let wanted = shortcut.chord
			if !isDown, held == wanted {
				isDown = true
				down(time)
			} else if isDown, !wanted.isSubset(of: held) {
				isDown = false
				up(time)
			} else if isDown, held != wanted {
				other()
			}
		} else if type == .keyDown {
			if code == 53, escape() { return nil }
			if isDown { other() }
		}
		return Unmanaged.passUnretained(event)
	}

	/**
	 * Recording: a key with its modifiers when it goes down; modifiers when the one pressed last
	 * comes up (all that were held with it: ⌃⌥, or right ⌘ alone).
	 */
	private func record(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
		let code = event.getIntegerValueField(.keyboardEventKeycode)
		switch type {
		case .flagsChanged:
			guard let bit = Shortcut.modifierBits[code] else { break }
			if event.flags.rawValue & bit != 0 {
				recordModifier = (code, heldModifiers(event.flags))
			} else if let pressed = recordModifier, pressed.code == code {
				done(Shortcut(modifiers: pressed.held, last: code))
			}
		case .keyDown:
			recordModifier = nil
			if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { break }
			let mods = heldMods(event.flags)
			if code == 53, mods.isEmpty {
				done(nil)
			} else if mods.isEmpty, !Shortcut.functionKeys.contains(code) {
				// alone it would no longer type (Space, a letter, ↩)
				rejected()
			} else {
				done(Shortcut(key: code, mods: mods, char: keyChar(code)))
				recordedKey = code
			}
		default:
			break
		}
		return nil
	}

	private func done(_ shortcut: Shortcut?) {
		let handler = recording
		recording = nil
		handler?(shortcut)
	}
}

private let keyCallback: CGEventTapCallBack = { _, type, event, info in
	guard let info else { return Unmanaged.passUnretained(event) }
	return Unmanaged<KeyWatcher>.fromOpaque(info).takeUnretainedValue().handle(type, event)
}
