// Where the sound comes from: the microphone (AVAudioEngine) and everything the Mac plays, e.g. the
// other people in a call (a Core Audio process tap, macOS 14.2 or later). Each hands its buffers to
// a Feeder, which converts them into the format of its transcriber.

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

/** The default microphone. Starts again on its own when the input changes (headphones plugged in). */
final class Microphone {
	private let engine = AVAudioEngine()
	private var feeder: Feeder?
	private var observer: NSObjectProtocol?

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

/**
 * Everything the Mac plays: a tap on the sound of all processes, read through a private aggregate
 * device that holds only the tap (no output device, so no microphone of a headset comes along).
 * macOS asks once for permission ("System Audio Recording Only"); without it the tap delivers
 * silence.
 */
final class SystemSound {
	private var tap = AudioObjectID(kAudioObjectUnknown)
	private var device = AudioObjectID(kAudioObjectUnknown)
	private var proc: AudioDeviceIOProcID?
	private let queue = DispatchQueue(label: "orbis.meeting.system-sound")

	func start(_ feeder: Feeder) throws {
		let description = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
		description.uuid = UUID()
		description.name = "Orbis"
		description.isPrivate = true
		description.muteBehavior = .unmuted
		try check("create tap", AudioHardwareCreateProcessTap(description, &tap))

		var format = AudioStreamBasicDescription()
		var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
		var address = AudioObjectPropertyAddress(
			mSelector: kAudioTapPropertyFormat,
			mScope: kAudioObjectPropertyScopeGlobal,
			mElement: kAudioObjectPropertyElementMain)
		try check("tap format", AudioObjectGetPropertyData(tap, &address, 0, nil, &size, &format))

		let aggregate: [String: Any] = [
			kAudioAggregateDeviceNameKey: "Orbis Meeting",
			kAudioAggregateDeviceUIDKey: UUID().uuidString,
			kAudioAggregateDeviceIsPrivateKey: true,
			kAudioAggregateDeviceIsStackedKey: false,
			kAudioAggregateDeviceTapAutoStartKey: true,
			kAudioAggregateDeviceSubDeviceListKey: [] as [Any],
			kAudioAggregateDeviceTapListKey: [
				[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: description.uuid.uuidString]
			],
		]
		try check(
			"create device", AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &device))

		// Holding only the tap, the device runs at the tap's own rate, whatever the output device
		// does (tested: speakers from 48 to 44.1 kHz and back, the tap stayed at 48 kHz).
		guard let avFormat = AVAudioFormat(streamDescription: &format) else {
			throw AudioError.coreAudio("tap format", -1)
		}
		// the tap's buffers: one for interleaved channels, else one per channel
		let count = avFormat.isInterleaved ? 1 : Int(avFormat.channelCount)
		let channels = avFormat.isInterleaved ? avFormat.channelCount : 1
		try check(
			"read device",
			AudioDeviceCreateIOProcIDWithBlock(&proc, device, queue) { _, input, _, _, _ in
				// only the tap's sound, in its layout; anything else is not the Mac's sound
				let streams = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
				guard streams.count == count, streams.allSatisfy({ $0.mNumberChannels == channels }),
					let buffer = AVAudioPCMBuffer(
						pcmFormat: avFormat, bufferListNoCopy: input, deallocator: nil)
				else { return }
				feeder.feed(buffer)
			})
		try check("start device", AudioDeviceStart(device, proc))
	}

	func stop() {
		if device != kAudioObjectUnknown {
			if let proc {
				AudioDeviceStop(device, proc)
				AudioDeviceDestroyIOProcID(device, proc)
			}
			AudioHardwareDestroyAggregateDevice(device)
			device = AudioObjectID(kAudioObjectUnknown)
		}
		if tap != kAudioObjectUnknown {
			AudioHardwareDestroyProcessTap(tap)
			tap = AudioObjectID(kAudioObjectUnknown)
		}
	}

	private func check(_ what: String, _ status: OSStatus) throws {
		if status != noErr { throw AudioError.coreAudio(what, status) }
	}
}
