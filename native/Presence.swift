import AppKit
import CoreAudio
import Darwin
import Foundation

func property<T: FixedWidthInteger>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ initial: T) -> T? {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                             mElement: kAudioObjectPropertyElementMain)
    var value = initial
    var size = UInt32(MemoryLayout<T>.size)
    return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr ? value : nil
}

func parentProcess(_ pid: pid_t) -> pid_t? {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
    return pid_t(info.pbi_ppid)
}

func belongsTo(_ pid: pid_t, owner: pid_t) -> Bool {
    var current = pid
    for _ in 0..<16 {
        if current == owner { return true }
        guard current > 1, let parent = parentProcess(current) else { return false }
        current = parent
    }
    return false
}

func processBundle(_ object: AudioObjectID) -> String {
    var address = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyBundleID, mScope: kAudioObjectPropertyScopeGlobal,
                                             mElement: kAudioObjectPropertyElementMain)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr, let text = value?.takeRetainedValue() else { return "" }
    return text as String
}

func microphoneInUse(owner: pid_t) -> (inUse: Bool, exact: Bool) {
    if #available(macOS 14.0, *) {
        var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
                                                 mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var size: UInt32 = 0
        let system = AudioObjectID(kAudioObjectSystemObject)
        if AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr {
            var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
            if AudioObjectGetPropertyData(system, &address, 0, nil, &size, &objects) == noErr {
                let busy = objects.contains { object in
                    guard property(object, kAudioProcessPropertyIsRunningInput, UInt32(0)) == 1,
                          let pid = property(object, kAudioProcessPropertyPID, pid_t(0)) else { return false }
                    return !belongsTo(pid, owner: owner) && !processBundle(object).hasPrefix("local.va.desktop")
                }
                return (busy, true)
            }
        }
    }
    guard let device = property(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, AudioObjectID(0)),
          device != 0 else { return (false, false) }
    return (property(device, kAudioDevicePropertyDeviceIsRunningSomewhere, UInt32(0)) == 1, false)
}

let owner = CommandLine.arguments.dropFirst().first.flatMap(Int32.init) ?? getppid()
let microphone = microphoneInUse(owner: owner)
let front = NSWorkspace.shared.frontmostApplication
let result: [String: Any] = ["microphoneInUse": microphone.inUse, "microphoneExact": microphone.exact,
                             "frontApp": front?.bundleIdentifier ?? "", "frontName": front?.localizedName ?? ""]
if let data = try? JSONSerialization.data(withJSONObject: result) {
    FileHandle.standardOutput.write(data + Data([10]))
}
