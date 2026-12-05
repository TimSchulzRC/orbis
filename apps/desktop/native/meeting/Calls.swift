// Calls: which app holds the microphone open right now. Core Audio lists every process that uses
// audio, with its bundle ID and whether it records (IsRunningInput); reading that needs no
// permission. A call app that records for a while is in a call, until it has stopped for a while.

import AppKit
import CoreAudio

/** A call app, or a browser for calls on the web, by its bundle ID or the start of it. */
private struct CallApp {
	let prefix: String
	/** The app it counts for (a helper process counts for its app). */
	let app: String
	let name: String
}

private let callApps: [CallApp] = [
	CallApp(prefix: "com.microsoft.teams2", app: "com.microsoft.teams2", name: "Microsoft Teams"),
	CallApp(prefix: "com.microsoft.teams", app: "com.microsoft.teams", name: "Microsoft Teams"),
	CallApp(prefix: "us.zoom.xos", app: "us.zoom.xos", name: "Zoom"),
	CallApp(prefix: "Cisco-Systems.Spark", app: "Cisco-Systems.Spark", name: "Webex"),
	CallApp(prefix: "com.webex.meetingmanager", app: "com.webex.meetingmanager", name: "Webex"),
	CallApp(prefix: "com.tinyspeck.slackmacgap", app: "com.tinyspeck.slackmacgap", name: "Slack"),
	CallApp(prefix: "com.apple.FaceTime", app: "com.apple.FaceTime", name: "FaceTime"),
	// FaceTime's calls run in this daemon
	CallApp(prefix: "com.apple.avconferenced", app: "com.apple.FaceTime", name: "FaceTime"),
	CallApp(prefix: "net.whatsapp.WhatsApp", app: "net.whatsapp.WhatsApp", name: "WhatsApp"),
	CallApp(prefix: "desktop.WhatsApp", app: "desktop.WhatsApp", name: "WhatsApp"),
	CallApp(prefix: "com.hnc.Discord", app: "com.hnc.Discord", name: "Discord"),
	CallApp(prefix: "com.skype.skype", app: "com.skype.skype", name: "Skype"),
	CallApp(
		prefix: "org.whispersystems.signal-desktop", app: "org.whispersystems.signal-desktop",
		name: "Signal"),
	CallApp(prefix: "ru.keepcoder.Telegram", app: "ru.keepcoder.Telegram", name: "Telegram"),
	CallApp(prefix: "com.google.Chrome", app: "com.google.Chrome", name: "Google Chrome"),
	CallApp(prefix: "com.apple.Safari", app: "com.apple.Safari", name: "Safari"),
	// Safari records in WebKit's GPU process
	CallApp(prefix: "com.apple.WebKit.GPU", app: "com.apple.Safari", name: "Safari"),
	CallApp(prefix: "com.microsoft.edgemac", app: "com.microsoft.edgemac", name: "Microsoft Edge"),
	CallApp(prefix: "company.thebrowser.Browser", app: "company.thebrowser.Browser", name: "Arc"),
	CallApp(prefix: "com.brave.Browser", app: "com.brave.Browser", name: "Brave"),
	CallApp(prefix: "org.mozilla.firefox", app: "org.mozilla.firefox", name: "Firefox"),
]

/** One app's state: in a call or not, and since when its input changed against that. */
private struct Watch {
	var active = false
	var changed: Date?
}

final class Calls: @unchecked Sendable {
	/** Input this long makes a call: shorter is a voice message, a test of the microphone. */
	static let on = 2.0
	/** No input this long ends it: apps keep the microphone for a moment after hanging up. */
	static let off = 3.0

	private let queue = DispatchQueue(label: "orbis.meeting.calls")
	private let apps: [CallApp]
	private var watches: [String: Watch] = [:]
	private var listened: Set<AudioObjectID> = []
	private var timer: DispatchSourceTimer?
	private let own = getpid()

	init() {
		// for tests: more apps, by bundle ID or its start
		let extra = (ProcessInfo.processInfo.environment["ORBIS_CALL_APPS"] ?? "")
			.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
		apps = callApps + extra.map { CallApp(prefix: $0, app: $0, name: $0) }
	}

	static func run() async {
		let calls = Calls()
		calls.start()
		await stopRequested()
	}

	private func start() {
		queue.sync {
			// calls already running when it starts count at once
			check(initial: true)
			var address = Calls.address(kAudioHardwarePropertyProcessObjectList)
			AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, queue) {
				[weak self] _, _ in self?.check()
			}
			// the listeners say when input starts or stops; the timer when it has lasted long enough
			let timer = DispatchSource.makeTimerSource(queue: queue)
			timer.schedule(deadline: .now() + 0.5, repeating: 0.5)
			timer.setEventHandler { [weak self] in self?.check() }
			timer.resume()
			self.timer = timer
		}
	}

	/** On the queue: which apps record now, and what of that is news. */
	private func check(initial: Bool = false) {
		let now = Date()
		var recording: Set<String> = []
		var seen: Set<AudioObjectID> = []
		for process in Calls.processes() {
			seen.insert(process)
			if !listened.contains(process) {
				var address = Calls.address(kAudioProcessPropertyIsRunningInput)
				AudioObjectAddPropertyListenerBlock(process, &address, queue) { [weak self] _, _ in
					self?.check()
				}
				listened.insert(process)
			}
			guard Calls.read(process, kAudioProcessPropertyIsRunningInput, UInt32(0)) == 1,
				let app = app(of: process)
			else { continue }
			recording.insert(app.app)
			if watches[app.app] == nil { watches[app.app] = Watch() }
		}
		// processes that are gone take their listeners with them
		listened.formIntersection(seen)

		for (app, var watch) in watches {
			let input = recording.contains(app)
			if input == watch.active {
				watch.changed = nil
			} else {
				let since = watch.changed ?? now
				watch.changed = since
				if initial || now.timeIntervalSince(since) >= (input ? Calls.on : Calls.off) {
					watch.active = input
					watch.changed = nil
					send(app, active: input)
				}
			}
			watches[app] = watch.active || watch.changed != nil ? watch : nil
		}
	}

	private func send(_ app: String, active: Bool) {
		Out.send(["type": "call", "active": active, "app": app, "name": name(app)])
	}

	/** The call app a process belongs to; nil for any other, for Orbis and for this helper. */
	private func app(of process: AudioObjectID) -> CallApp? {
		let pid = Calls.read(process, kAudioProcessPropertyPID, pid_t(-1))
		guard pid != own, let bundle = Calls.bundle(process), !bundle.isEmpty else { return nil }
		let id = bundle.lowercased()
		if id.hasPrefix("app.orbis.desktop") { return nil }
		return apps.filter { id.hasPrefix($0.prefix.lowercased()) }
			.max { $0.prefix.count < $1.prefix.count }
	}

	/** As the app calls itself (in the Mac's language), else the name in the list. */
	private func name(_ app: String) -> String {
		if let running = NSRunningApplication.runningApplications(withBundleIdentifier: app).first,
			let name = running.localizedName
		{
			return name
		}
		if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app) {
			let name = FileManager.default.displayName(atPath: url.path)
			return name.hasSuffix(".app") ? String(name.dropLast(4)) : name
		}
		return apps.first { $0.app == app }?.name ?? app
	}

	// ---------- Core Audio ----------

	private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
		AudioObjectPropertyAddress(
			mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
			mElement: kAudioObjectPropertyElementMain)
	}

	private static func processes() -> [AudioObjectID] {
		let system = AudioObjectID(kAudioObjectSystemObject)
		var address = address(kAudioHardwarePropertyProcessObjectList)
		var size: UInt32 = 0
		guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr, size > 0
		else { return [] }
		var list = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
		guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &list) == noErr else { return [] }
		return Array(list.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
	}

	private static func read<T: BitwiseCopyable>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ fallback: T)
		-> T
	{
		var address = address(selector)
		var value = fallback
		var size = UInt32(MemoryLayout<T>.size)
		return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr ? value : fallback
	}

	private static func bundle(_ process: AudioObjectID) -> String? {
		var address = address(kAudioProcessPropertyBundleID)
		var value: Unmanaged<CFString>?
		var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
		guard AudioObjectGetPropertyData(process, &address, 0, nil, &size, &value) == noErr else {
			return nil
		}
		return value?.takeRetainedValue() as String?
	}
}
