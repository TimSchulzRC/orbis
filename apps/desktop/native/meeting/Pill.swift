// The pill: a small capsule at the bottom of the screen while dictating. Bars follow the
// microphone; hands free, with the pointer over it, two buttons show: ✓ ends the dictation and
// the text goes in, ✕ throws it away. While the text is made the bars pulse. It never takes the
// focus, not even when a button is clicked, so the text lands in the app that had it.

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
	var levels = [Float](repeating: 0, count: 9)
	/** The app's language, for the buttons' names (VoiceOver). */
	var ui = "en"
	/** The pointer is over the capsule: the buttons show. */
	var hovering = false
	/** Where the capsule is in the panel (top left origin), for `hovering`. */
	@ObservationIgnored var capsule = CGRect.zero
	@ObservationIgnored var insert: () -> Void = {}
	@ObservationIgnored var cancel: () -> Void = {}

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

	private let model = PillModel()
	private var panel: NSPanel?
	private var hideTimer: Timer?

	/** The buttons while hands free: end and insert, or throw away. */
	var onInsert: () -> Void {
		get { model.insert }
		set { model.insert = newValue }
	}
	var onCancel: () -> Void {
		get { model.cancel }
		set { model.cancel = newValue }
	}
	var ui: String {
		get { model.ui }
		set { model.ui = newValue }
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
		let mouse = NSEvent.mouseLocation
		let frame = panel.frame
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
		model.hovering = false
		panel?.orderOut(nil)
	}

	private func make() -> NSPanel {
		let panel = NSPanel(
			contentRect: NSRect(x: 0, y: 0, width: 380, height: 44),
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

/** The app's yellow on the dark side (packages/ui/src/theme.css: --pal-amber). */
private let amber = Color(red: 0xF0 / 255, green: 0xB0 / 255, blue: 0x40 / 255)

private struct PillView: View {
	let model: PillModel

	var body: some View {
		HStack(spacing: 8) {
			switch model.state {
			case .message(let text):
				Text(text)
					.font(.system(size: 12, weight: .medium))
					.foregroundStyle(.white.opacity(0.85))
			case .processing:
				Pulse()
			case .listening, .handsFree:
				Bars(levels: model.levels)
				if model.state == .handsFree, model.hovering {
					let de = model.ui.hasPrefix("de")
					Button(action: model.insert) { Image(systemName: "checkmark") }
						.buttonStyle(PillButton(primary: true))
						.accessibilityLabel(de ? "Einfügen" : "Insert")
					Button(action: model.cancel) { Image(systemName: "xmark") }
						.buttonStyle(PillButton(primary: false))
						.accessibilityLabel(de ? "Abbrechen" : "Cancel")
				}
			}
		}
		.padding(.horizontal, 14)
		.frame(height: 32)
		.background(
			Capsule()
				.fill(Color(white: 0.09).opacity(0.94))
				.overlay(Capsule().strokeBorder(.white.opacity(0.14), lineWidth: 1))
		)
		.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { model.capsule = $0 }
		.frame(maxWidth: .infinity, maxHeight: .infinity)
		.animation(.easeOut(duration: 0.12), value: model.levels)
		.animation(.easeOut(duration: 0.12), value: model.hovering)
	}
}

/** ✓ in the app's yellow, ✕ quieter; both a small circle that dims while pressed. */
private struct PillButton: ButtonStyle {
	let primary: Bool

	func makeBody(configuration: Configuration) -> some View {
		configuration.label
			.font(.system(size: 10, weight: .bold))
			.foregroundStyle(primary ? Color.black.opacity(0.85) : .white.opacity(0.85))
			.frame(width: 22, height: 22)
			.background(Circle().fill(primary ? amber : .white.opacity(0.14)))
			.contentShape(Circle())
			.opacity(configuration.isPressed ? 0.65 : 1)
	}
}

private struct Bars: View {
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
