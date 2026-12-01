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
		input.removeTap(onBus: 0)
		let format = input.outputFormat(forBus: 0)
		guard format.sampleRate > 0, format.channelCount > 0 else { throw AudioError.noMicrophone }
		input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
			self?.feeder?.feed(buffer)
		}
		engine.prepare()
		try engine.start()
	}

	func stop() {
		if let observer { NotificationCenter.default.removeObserver(observer) }
		engine.inputNode.removeTap(onBus: 0)
		engine.stop()
	}
}

/**
 * Everything the Mac plays: a tap on the sound of all processes, read through a private aggregate
 * device. macOS asks once for permission ("System Audio Recording Only"); without it the tap
 * delivers silence.
 */
final class SystemSound {
	private var tap = AudioObjectID(kAudioObjectUnknown)
	private var device = AudioObjectID(kAudioObjectUnknown)
	private var proc: AudioDeviceIOProcID?
	private var tapped: UnsafeMutableAudioBufferListPointer?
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
		guard let avFormat = AVAudioFormat(streamDescription: &format) else {
			throw AudioError.coreAudio("tap format", -1)
		}

		// one buffer for interleaved channels, else one per channel
		let tapped = AudioBufferList.allocate(
			maximumBuffers: avFormat.isInterleaved ? 1 : Int(avFormat.channelCount))
		self.tapped = tapped
		let output = try defaultOutputUID()
		let aggregate: [String: Any] = [
			kAudioAggregateDeviceNameKey: "Orbis Meeting",
			kAudioAggregateDeviceUIDKey: UUID().uuidString,
			kAudioAggregateDeviceMainSubDeviceKey: output,
			kAudioAggregateDeviceIsPrivateKey: true,
			kAudioAggregateDeviceIsStackedKey: false,
			kAudioAggregateDeviceTapAutoStartKey: true,
			kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: output]],
			kAudioAggregateDeviceTapListKey: [
				[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: description.uuid.uuidString]
			],
		]
		try check(
			"create device", AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &device))
		try check(
			"read device",
			AudioDeviceCreateIOProcIDWithBlock(&proc, device, queue) { _, input, _, _, _ in
				// the output device's own inputs (a headset's microphone) come first, the tap's
				// buffers last: only those are the Mac's sound
				let streams = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
				guard streams.count >= tapped.count else { return }
				for i in 0..<tapped.count { tapped[i] = streams[streams.count - tapped.count + i] }
				guard
					let buffer = AVAudioPCMBuffer(
						pcmFormat: avFormat, bufferListNoCopy: tapped.unsafePointer, deallocator: nil)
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
		tapped?.unsafeMutablePointer.deallocate()
		tapped = nil
	}

	private func check(_ what: String, _ status: OSStatus) throws {
		if status != noErr { throw AudioError.coreAudio(what, status) }
	}

	private func defaultOutputUID() throws -> String {
		var id = AudioObjectID(kAudioObjectUnknown)
		var size = UInt32(MemoryLayout<AudioObjectID>.size)
		var address = AudioObjectPropertyAddress(
			mSelector: kAudioHardwarePropertyDefaultSystemOutputDevice,
			mScope: kAudioObjectPropertyScopeGlobal,
			mElement: kAudioObjectPropertyElementMain)
		try check(
			"output device",
			AudioObjectGetPropertyData(
				AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id))
		address.mSelector = kAudioDevicePropertyDeviceUID
		var uid: Unmanaged<CFString>?
		size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
		try check(
			"output device uid",
			withUnsafeMutablePointer(to: &uid) {
				AudioObjectGetPropertyData(id, &address, 0, nil, &size, $0)
			})
		guard let uid else { throw AudioError.coreAudio("output device uid", -1) }
		return uid.takeRetainedValue() as String
	}
}
