// The pill: a small capsule at the bottom of the screen while dictating. Bars follow the
// microphone. Holding the key, that is all. Hands free, a stop button sits on the right: it ends
// the dictation and the text goes in. With the pointer over the pill, ✕ on the left throws it
// away, and the language shows next to the stop button; a click on it picks another one. While
// the text is made the bars pulse. It never takes the focus, not even when a button is clicked,
// so the text lands in the app that had it.

import AppKit
import SwiftUI

@MainActor
@Observable
final class PillModel {
	enum State: Equatable {
		case listening, handsFree, processing
		case message(String)
	}

	var state = State.listening
	/** The last levels, oldest first, 0…1. */
	var levels = [Float](repeating: 0, count: Bars.count)
	/** The app's language, for the buttons' names (VoiceOver) and the languages' names. */
	var ui = "en"
	/** The language dictation listens for (BCP 47, "de-DE"). */
	var lang = ""
	/** The pointer is over the capsule: ✕ and the language show. */
	var hovering = false
	/** The language menu is open: ✕ and the language stay. */
	var menuOpen = false
	/** Where the capsule is in the panel (top left origin), for `hovering`. */
	@ObservationIgnored var capsule = CGRect.zero
	@ObservationIgnored var stop: () -> Void = {}
	@ObservationIgnored var cancel: () -> Void = {}
	@ObservationIgnored var languages: () -> Void = {}

	/** The pointer in the panel (top left origin), nil once it left. */
	func pointer(_ point: CGPoint?) {
		let over = point.map { capsule.insetBy(dx: -6, dy: -6).contains($0) } ?? false
		if over != hovering { hovering = over }
	}
}

@MainActor
final class Pill {
	enum Flash {
		case nothing, notReady, failed, pressShortcut, needsModifier

		func text(ui: String) -> String {
			let de = ui.hasPrefix("de")
			switch self {
			case .nothing: return de ? "Nichts erkannt" : "Nothing heard"
			case .notReady: return de ? "Sprachmodell lädt noch" : "Speech model is loading"
			case .failed: return de ? "Diktieren ging nicht" : "Dictation failed"
			case .pressShortcut:
				return de ? "Neuen Kurzbefehl drücken (Esc bricht ab)" : "Press the new shortcut (Esc cancels)"
			case .needsModifier:
				return de ? "Mit ⌘, ⌥, ⌃ oder ⇧ zusammen, oder eine F-Taste" : "With ⌘, ⌥, ⌃ or ⇧, or an F key"
			}
		}
	}

	static func text(_ flash: Flash, ui: String) -> String { flash.text(ui: ui) }

	/** The panel's width; the capsule sits in it. */
	static let width: CGFloat = 380

	private let model = PillModel()
	private var panel: NSPanel?
	private var hideTimer: Timer?
	private var menu: NSMenu?
	private let picker = MenuTarget()

	/** The buttons while hands free: end and insert, or throw away. */
	var onStop: () -> Void {
		get { model.stop }
		set { model.stop = newValue }
	}
	var onCancel: () -> Void {
		get { model.cancel }
		set { model.cancel = newValue }
	}
	/** Another language picked in the pill (BCP 47). */
	var onLanguage: (String) -> Void {
		get { picker.pick }
		set { picker.pick = newValue }
	}
	var ui: String {
		get { model.ui }
		set { model.ui = newValue }
	}
	var lang: String {
		get { model.lang }
		set { model.lang = newValue }
	}
	/** The languages the speech recognition knows on this Mac (BCP 47). */
	var languages: [String] = []
	/** The language menu is open: Esc closes it rather than the dictation. */
	var menuOpen: Bool { menu != nil }

	init() {
		model.languages = { [weak self] in
			// the menu tracks the mouse until it closes: not inside the button's action
			DispatchQueue.main.async { MainActor.assumeIsolated { self?.openMenu() } }
		}
	}

	/** Makes the window before it is needed: the first dictation then starts without that wait. */
	func prepare() {
		if panel == nil { _ = make() }
	}

	func show(_ state: PillModel.State) {
		hideTimer?.invalidate()
		if state != .processing, model.state == .processing || panel?.isVisible != true {
			model.levels = model.levels.map { _ in 0 }
		}
		model.state = state
		let panel = self.panel ?? make()
		// clicks only for the buttons; otherwise they go to what is under the pill
		panel.ignoresMouseEvents = state != .handsFree
		if !panel.isVisible {
			place(panel)
			panel.orderFrontRegardless()
		}
		// the pointer may be there already: no tracking event says so
		pointer()
	}

	/** Where the pointer is now, for `hovering`. */
	private func pointer() {
		guard let frame = panel?.frame else { return }
		let mouse = NSEvent.mouseLocation
		model.pointer(
			NSMouseInRect(mouse, frame, false)
				? CGPoint(x: mouse.x - frame.minX, y: frame.maxY - mouse.y) : nil)
	}

	func level(_ level: Float) {
		guard model.state == .listening || model.state == .handsFree else { return }
		model.levels.removeFirst()
		model.levels.append(level)
	}

	/** A short message, then gone. */
	func flash(_ flash: Flash, ui: String) {
		show(.message(flash.text(ui: ui)))
		hideTimer = Timer.scheduledTimer(withTimeInterval: 1.6, repeats: false) { [weak self] _ in
			MainActor.assumeIsolated { self?.hide() }
		}
	}

	/** A word joined the dictionary. */
	func note(_ word: String, ui: String) {
		show(.message(ui.hasPrefix("de") ? "Ins Wörterbuch: \(word)" : "Added to dictionary: \(word)"))
		hideTimer = Timer.scheduledTimer(withTimeInterval: 2.2, repeats: false) { [weak self] _ in
			MainActor.assumeIsolated { self?.hide() }
		}
	}

	func hide() {
		hideTimer?.invalidate()
		menu?.cancelTracking()
		model.hovering = false
		panel?.orderOut(nil)
	}

	/**
	 * The languages to pick from, the one in use checked: those of the Mac and the app first,
	 * the others in a submenu. Opens where the pointer is, the language in use under it.
	 */
	private func openMenu() {
		guard menu == nil, model.state == .handsFree, !languages.isEmpty else { return }
		let de = model.ui.hasPrefix("de")
		let names = Locale(identifier: model.ui)
		let name = { (tag: String) in names.localizedString(forIdentifier: tag) ?? tag }
		let byName = { (tags: [String]) in
			tags.sorted { name($0).localizedStandardCompare(name($1)) == .orderedAscending }
		}
		let first = byName(Self.firstLanguages(languages, current: model.lang, ui: model.ui))
		let menu = NSMenu()
		menu.autoenablesItems = false
		var current: NSMenuItem?
		let item = { (tag: String) -> NSMenuItem in
			let item = NSMenuItem(
				title: name(tag), action: #selector(MenuTarget.picked(_:)), keyEquivalent: "")
			item.target = self.picker
			item.representedObject = tag
			if tag == self.model.lang {
				item.state = .on
				current = item
			}
			return item
		}
		for tag in first { menu.addItem(item(tag)) }
		let rest = byName(languages.filter { !first.contains($0) })
		if !rest.isEmpty {
			menu.addItem(.separator())
			let more = NSMenuItem(
				title: de ? "Weitere Sprachen" : "More languages", action: nil, keyEquivalent: "")
			more.submenu = NSMenu()
			for tag in rest { more.submenu?.addItem(item(tag)) }
			menu.addItem(more)
		}
		self.menu = menu
		model.menuOpen = true
		// a language from the submenu: its parent item stands under the pointer instead
		let anchor = current.flatMap { $0.menu === menu ? $0 : menu.items.last }
		menu.popUp(positioning: anchor, at: NSEvent.mouseLocation, in: nil)
		self.menu = nil
		model.menuOpen = false
		pointer()
	}

	/**
	 * The languages of the Mac (System Settings › Language & Region) and of the app, as the
	 * speech recognition knows them, and the one in use. A bare language takes the Mac's region,
	 * or else its usual one (as `speechLocale` does).
	 */
	static func firstLanguages(_ all: [String], current: String, ui: String) -> [String] {
		var out: [String] = []
		let add = { (tag: String?) in
			if let tag, all.contains(tag), !out.contains(tag) { out.append(tag) }
		}
		add(current)
		for wanted in Locale.preferredLanguages + [ui] {
			if all.contains(wanted) {
				add(wanted)
				continue
			}
			let language = Locale.Language(identifier: wanted)
			guard let code = language.languageCode?.identifier else { continue }
			let usual = Locale.Language(identifier: Locale.Language(identifier: code).maximalIdentifier)
				.region?.identifier
			let regions = [language.region?.identifier, Locale.current.region?.identifier, usual]
			add(
				regions.compactMap { $0 }.map { "\(code)-\($0)" }.first(where: all.contains)
					?? all.first { Locale.Language(identifier: $0).languageCode?.identifier == code })
		}
		return out
	}

	/** The language as the pill shows it: "DE", with a region other than the usual one "DE-AT". */
	static func short(_ tag: String) -> String {
		let language = Locale.Language(identifier: tag)
		guard let code = language.languageCode?.identifier else { return tag.uppercased() }
		let usual = Locale.Language(identifier: Locale.Language(identifier: code).maximalIdentifier)
			.region?.identifier
		if let region = language.region?.identifier, region != usual {
			return "\(code)-\(region)".uppercased()
		}
		return code.uppercased()
	}

	private func make() -> NSPanel {
		let panel = NSPanel(
			contentRect: NSRect(x: 0, y: 0, width: Self.width, height: 44),
			styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
		panel.isFloatingPanel = true
		panel.level = .statusBar
		panel.backgroundColor = .clear
		panel.isOpaque = false
		panel.hasShadow = false
		panel.ignoresMouseEvents = true
		panel.hidesOnDeactivate = false
		panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
		panel.acceptsMouseMovedEvents = true
		let host = PillHost(rootView: PillView(model: model))
		host.onPointer = { [model] point in model.pointer(point) }
		panel.contentView = host
		self.panel = panel
		return panel
	}

	/** Bottom centre of the screen with the pointer, above the Dock. */
	private func place(_ panel: NSPanel) {
		let mouse = NSEvent.mouseLocation
		let screen =
			NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
		guard let frame = screen?.visibleFrame else { return }
		let size = panel.frame.size
		panel.setFrameOrigin(NSPoint(x: frame.midX - size.width / 2, y: frame.minY + 24))
	}
}

/**
 * The pill's view. A button takes the first click, though the pill is never the key window. The
 * helper is never the active app, so SwiftUI's own hover stays silent: a tracking area that is
 * always active reports the pointer instead.
 */
private final class PillHost<Content: View>: NSHostingView<Content> {
	var onPointer: (CGPoint?) -> Void = { _ in }
	private var area: NSTrackingArea?

	override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

	override func updateTrackingAreas() {
		super.updateTrackingAreas()
		if let area { removeTrackingArea(area) }
		let next = NSTrackingArea(
			rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect],
			owner: self)
		addTrackingArea(next)
		area = next
	}

	override func mouseEntered(with event: NSEvent) {
		super.mouseEntered(with: event)
		point(event)
	}

	override func mouseMoved(with event: NSEvent) {
		super.mouseMoved(with: event)
		point(event)
	}

	override func mouseExited(with event: NSEvent) {
		super.mouseExited(with: event)
		onPointer(nil)
	}

	private func point(_ event: NSEvent) {
		let p = convert(event.locationInWindow, from: nil)
		onPointer(isFlipped ? p : CGPoint(x: p.x, y: bounds.height - p.y))
	}
}

/** The menu's items call it; NSMenuItem needs an object with a selector. */
private final class MenuTarget: NSObject {
	var pick: (String) -> Void = { _ in }

	@objc func picked(_ item: NSMenuItem) {
		if let tag = item.representedObject as? String { pick(tag) }
	}
}

/** The app's yellow on the dark side (packages/ui/src/theme.css: --pal-amber). */
private let amber = Color(red: 0xF0 / 255, green: 0xB0 / 255, blue: 0x40 / 255)

private struct PillView: View {
	let model: PillModel

	/** Hands free, without the pointer over it: the bars and the stop button. */
	private static let restingWidth = 14 + Bars.width + 8 + PillButton.size + 5

	var body: some View {
		let handsFree = model.state == .handsFree
		let controls = handsFree && (model.hovering || model.menuOpen)
		let de = model.ui.hasPrefix("de")
		HStack(spacing: 8) {
			switch model.state {
			case .message(let text):
				Text(text)
					.font(.system(size: 12, weight: .medium))
					.foregroundStyle(.white.opacity(0.85))
			case .processing:
				Pulse()
			case .listening, .handsFree:
				if controls {
					Button(action: model.cancel) { Image(systemName: "xmark") }
						.buttonStyle(PillButton(kind: .quiet))
						.accessibilityLabel(de ? "Abbrechen" : "Cancel")
				}
				Bars(levels: model.levels)
				if controls, !model.lang.isEmpty {
					Button(action: model.languages) { Text(Pill.short(model.lang)) }
						.buttonStyle(LanguageButton())
						.accessibilityLabel(
							(de ? "Sprache: " : "Language: ")
								+ (Locale(identifier: model.ui).localizedString(forIdentifier: model.lang)
									?? model.lang))
				}
				if handsFree {
					Button(action: model.stop) {
						RoundedRectangle(cornerRadius: 2).frame(width: 8, height: 8)
					}
					.buttonStyle(PillButton(kind: .stop))
					.accessibilityLabel(de ? "Beenden und einfügen" : "Stop and insert")
				}
			}
		}
		.padding(.leading, handsFree && controls ? 5 : 14)
		.padding(.trailing, handsFree ? 5 : 14)
		.frame(height: 32)
		.background(
			Capsule()
				.fill(Color(white: 0.09).opacity(0.94))
				.overlay(Capsule().strokeBorder(.white.opacity(0.14), lineWidth: 1))
		)
		.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { model.capsule = $0 }
		// hands free its right end stays where it is: the stop button does not move away from
		// the pointer when ✕ and the language come in on the left
		.padding(.trailing, handsFree ? (Pill.width - Self.restingWidth) / 2 : 0)
		.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: handsFree ? .trailing : .center)
		.animation(.easeOut(duration: 0.12), value: model.levels)
		.animation(.easeOut(duration: 0.12), value: controls)
	}
}

/** The round buttons: stop (a square on a light circle) and ✕ (quieter, without a circle). */
private struct PillButton: ButtonStyle {
	enum Kind { case stop, quiet }
	static let size: CGFloat = 22
	let kind: Kind

	func makeBody(configuration: Configuration) -> some View {
		configuration.label
			.font(.system(size: 10, weight: .bold))
			.foregroundStyle(.white.opacity(kind == .stop ? 0.9 : 0.6))
			.frame(width: Self.size, height: Self.size)
			.background(Circle().fill(.white.opacity(kind == .stop ? 0.16 : 0)))
			.contentShape(Circle())
			.opacity(configuration.isPressed ? 0.6 : 1)
	}
}

/** The language as a small label, like the meeting pill's (apps/desktop/src/pill.ts). */
private struct LanguageButton: ButtonStyle {
	func makeBody(configuration: Configuration) -> some View {
		configuration.label
			.font(.system(size: 10, weight: .semibold))
			.tracking(0.4)
			.foregroundStyle(.white.opacity(0.55))
			.padding(.horizontal, 6)
			.frame(height: 20)
			.background(Capsule().fill(.white.opacity(0.08)))
			.contentShape(Capsule())
			.opacity(configuration.isPressed ? 0.6 : 1)
	}
}

private struct Bars: View {
	static let count = 9
	/** Bars of 3 with 3 between. */
	static let width = CGFloat(count * 3 + (count - 1) * 3)
	let levels: [Float]

	var body: some View {
		HStack(spacing: 3) {
			ForEach(levels.indices, id: \.self) { i in
				Capsule()
					.fill(amber)
					.frame(width: 3, height: 4 + CGFloat(levels[i]) * 14)
			}
		}
		.frame(height: 18)
	}
}

private struct Pulse: View {
	var body: some View {
		TimelineView(.animation) { context in
			let t = context.date.timeIntervalSinceReferenceDate
			HStack(spacing: 5) {
				ForEach(0..<3) { i in
					Circle()
						.fill(amber)
						.frame(width: 5, height: 5)
						.opacity(0.35 + 0.65 * (0.5 + 0.5 * sin(t * 6 - Double(i) * 0.8)))
				}
			}
			.frame(height: 18)
		}
	}
}
