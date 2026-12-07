// Where the sound comes from: a microphone (AVAudioEngine), the one picked or the Mac's own. It
// hands its buffers to a Feeder, which converts them into the format of its transcriber. Which
// microphones there are comes from Core Audio (InputDevices).

import AVFoundation
import CoreAudio
import Speech

/** Converts buffers of any format into `target` and passes them on. One per source. */
final class Feeder {
	private let target: AVAudioFormat
	private let deliver: (AVAudioPCMBuffer) -> Void
	private var converter: AVAudioConverter?

	init(target: AVAudioFormat, deliver: @escaping (AVAudioPCMBuffer) -> Void) {
		self.target = target
		self.deliver = deliver
	}

	/** Synchronous: `buffer` may be reused by its source right after. */
	func feed(_ buffer: AVAudioPCMBuffer) {
		guard buffer.frameLength > 0 else { return }
		if converter?.inputFormat != buffer.format {
			converter = AVAudioConverter(from: buffer.format, to: target)
			// two channels (the Mac's sound) become one
			converter?.downmix = true
		}
		guard let converter else { return }
		let ratio = target.sampleRate / buffer.format.sampleRate
		let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 1024
		guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
		var given = false
		var error: NSError?
		converter.convert(to: out, error: &error) { _, status in
			if given {
				// more comes later: the converter keeps its state for the next buffer
				status.pointee = .noDataNow
				return nil
			}
			given = true
			status.pointee = .haveData
			return buffer
		}
		if error == nil, out.frameLength > 0 { deliver(out) }
	}
}

enum AudioError: Error {
	case noMicrophone
	case coreAudio(String, OSStatus)
}

/** The microphones connected to this Mac, by their Core Audio UID (stays the same across starts). */
enum InputDevices {
	struct Device {
		let uid: String
		let name: String
		let isDefault: Bool
	}

	static func list() -> [Device] {
		let fallback = defaultDevice()
		return devices().compactMap { id in
			guard hasInput(id), !isHidden(id), let uid = string(id, kAudioDevicePropertyDeviceUID)
			else { return nil }
			let name = string(id, kAudioObjectPropertyName) ?? uid
			return Device(uid: uid, name: name, isDefault: id == fallback)
		}
	}

	/** The device with `uid`, while it is connected. */
	static func device(_ uid: String) -> AudioObjectID? {
		devices().first { hasInput($0) && string($0, kAudioDevicePropertyDeviceUID) == uid }
	}

	/** Calls `changed` on the main queue when a microphone comes or goes, or macOS takes another. */
	static func watch(_ changed: @escaping () -> Void) {
		for selector in [kAudioHardwarePropertyDevices, kAudioHardwarePropertyDefaultInputDevice] {
			var address = globalAddress(selector)
			AudioObjectAddPropertyListenerBlock(
				AudioObjectID(kAudioObjectSystemObject), &address, DispatchQueue.main
			) { _, _ in changed() }
		}
	}

	private static func globalAddress(
		_ selector: AudioObjectPropertySelector,
		scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
	) -> AudioObjectPropertyAddress {
		AudioObjectPropertyAddress(
			mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
	}

	private static func devices() -> [AudioObjectID] {
		let system = AudioObjectID(kAudioObjectSystemObject)
		var address = globalAddress(kAudioHardwarePropertyDevices)
		var size: UInt32 = 0
		guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return [] }
		var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
		guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &ids) == noErr else { return [] }
		return ids
	}

	private static func defaultDevice() -> AudioObjectID? {
		var address = globalAddress(kAudioHardwarePropertyDefaultInputDevice)
		var id = AudioObjectID(kAudioObjectUnknown)
		var size = UInt32(MemoryLayout<AudioObjectID>.size)
		let status = AudioObjectGetPropertyData(
			AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id)
		return status == noErr && id != kAudioObjectUnknown ? id : nil
	}

	/** It has an input stream: a microphone, not only speakers. */
	private static func hasInput(_ id: AudioObjectID) -> Bool {
		var address = globalAddress(kAudioDevicePropertyStreams, scope: kAudioObjectPropertyScopeInput)
		var size: UInt32 = 0
		return AudioObjectGetPropertyDataSize(id, &address, 0, nil, &size) == noErr && size > 0
	}

	private static func isHidden(_ id: AudioObjectID) -> Bool {
		var address = globalAddress(kAudioDevicePropertyIsHidden)
		var hidden: UInt32 = 0
		var size = UInt32(MemoryLayout<UInt32>.size)
		return AudioObjectGetPropertyData(id, &address, 0, nil, &size, &hidden) == noErr && hidden != 0
	}

	private static func string(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
		var address = globalAddress(selector)
		var value: Unmanaged<CFString>?
		var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
		guard AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value) == noErr, let value
		else { return nil }
		return value.takeRetainedValue() as String
	}
}

/**
 * A microphone: the one with `uid` while it is connected, otherwise the Mac's own. Starts again on
 * its own when the input changes (headphones plugged in).
 */
final class Microphone {
	private let engine = AVAudioEngine()
	private let uid: String?
	private var feeder: Feeder?
	private var observer: NSObjectProtocol?

	init(uid: String? = nil) {
		self.uid = uid
	}

	func start(_ feeder: Feeder) throws {
		self.feeder = feeder
		try install()
		observer = NotificationCenter.default.addObserver(
			forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
		) { [weak self] _ in
			guard let self else { return }
			self.engine.stop()
			try? self.install()
		}
	}

	private func install() throws {
		let input = engine.inputNode
		// for tests: another input device than the default (its Core Audio UID), e.g. a virtual
		// one that test speech is played into, instead of the room
		if let uid = ProcessInfo.processInfo.environment["ORBIS_INPUT_DEVICE"] {
			try use(uid, for: input)
		} else if let uid, InputDevices.device(uid) != nil {
			try use(uid, for: input)
		}
		input.removeTap(onBus: 0)
		let format = input.outputFormat(forBus: 0)
		guard format.sampleRate > 0, format.channelCount > 0 else { throw AudioError.noMicrophone }
		input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
			self?.feeder?.feed(buffer)
		}
		engine.prepare()
		try engine.start()
	}

	private func use(_ uid: String, for input: AVAudioInputNode) throws {
		var device = AudioObjectID(kAudioObjectUnknown)
		var cfUID = uid as CFString
		var address = AudioObjectPropertyAddress(
			mSelector: kAudioHardwarePropertyTranslateUIDToDevice,
			mScope: kAudioObjectPropertyScopeGlobal,
			mElement: kAudioObjectPropertyElementMain)
		var size = UInt32(MemoryLayout<AudioObjectID>.size)
		let status = withUnsafeMutablePointer(to: &cfUID) { uidPointer in
			AudioObjectGetPropertyData(
				AudioObjectID(kAudioObjectSystemObject), &address,
				UInt32(MemoryLayout<CFString>.size), uidPointer, &size, &device)
		}
		guard status == noErr, device != kAudioObjectUnknown, let unit = input.audioUnit else {
			throw AudioError.coreAudio("input device \(uid)", status)
		}
		let set = AudioUnitSetProperty(
			unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device,
			UInt32(MemoryLayout<AudioObjectID>.size))
		if set != noErr { throw AudioError.coreAudio("input device \(uid)", set) }
	}

	func stop() {
		if let observer { NotificationCenter.default.removeObserver(observer) }
		engine.inputNode.removeTap(onBus: 0)
		engine.stop()
	}
}
