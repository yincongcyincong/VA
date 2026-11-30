using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

// Windows process-tree loopback, following Microsoft's ApplicationLoopback sample.
// Never fall back to endpoint mixing when an application capture was requested.
static class WindowsProcessAudio {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct VersionInfo {
        public int size, major, minor, build, platform;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string servicePack;
    }
    [DllImport("ntdll.dll")] static extern int RtlGetVersion(ref VersionInfo version);
    public static bool Supported {
        get { var v = new VersionInfo(); v.size = Marshal.SizeOf(v); return RtlGetVersion(ref v) == 0 && v.build >= 20438; }
    }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicInfo { public IntPtr exitStatus, peb, affinity, priority, pid, parent; }
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, ref BasicInfo info, int size, out int length);
    public static Process Doubao() {
        var all = Process.GetProcessesByName("Doubao");
        var ids = all.Select(p => p.Id).ToArray();
        var roots = all.Where(p => {
            try { var b = new BasicInfo(); int length; return NtQueryInformationProcess(p.Handle, 0, ref b, Marshal.SizeOf(b), out length) == 0 && !ids.Contains(b.parent.ToInt32()); }
            catch { return false; }
        }).ToArray();
        foreach (var p in all) if (!roots.Contains(p)) p.Dispose();
        if (roots.Length != 1) {
            foreach (var p in roots) p.Dispose();
            throw new InvalidOperationException(roots.Length == 0 ? "请先打开豆包客户端。" : "检测到多个豆包实例，请仅保留需要采音的实例。");
        }
        return roots[0];
    }
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    struct PropVariant {
        [FieldOffset(0)] public ushort type;
        [FieldOffset(8)] public uint size;
        [FieldOffset(16)] public IntPtr data;
    }
    [DllImport("Mmdevapi.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    static extern int ActivateAudioInterfaceAsync(string path, ref Guid iid, ref PropVariant parameters,
        IActivateAudioInterfaceCompletionHandler callback, out IActivateAudioInterfaceAsyncOperation operation);

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    sealed class Completion : IActivateAudioInterfaceCompletionHandler, IAgileObject {
        internal readonly ManualResetEvent ready = new ManualResetEvent(false);
        internal IntPtr parameters;
        internal int result; internal object audio;
        internal void ReleaseParameters() {
            var pointer = Interlocked.Exchange(ref parameters, IntPtr.Zero);
            if (pointer != IntPtr.Zero) Marshal.FreeCoTaskMem(pointer);
        }
        public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation operation) {
            try { int hr = operation.GetActivateResult(out result, out audio); if (hr < 0) result = hr; }
            catch (Exception error) { result = Marshal.GetHRForException(error); }
            finally { ReleaseParameters(); ready.Set(); }
            return 0;
        }
    }
    public static IAudioClient Activate(uint pid) {
        if (!Supported) throw new InvalidOperationException("此系统不支持豆包独立采音，请升级 Windows 11，或明确选择扬声器混音。");
        var callback = new Completion();
        var data = Marshal.AllocCoTaskMem(12);
        callback.parameters = data;
        IActivateAudioInterfaceAsyncOperation operation = null;
        try {
            Marshal.WriteInt32(data, 0, 1); // AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK
            Marshal.WriteInt32(data, 4, checked((int)pid));
            Marshal.WriteInt32(data, 8, 0); // INCLUDE_TARGET_PROCESS_TREE
            var parameters = new PropVariant { type = 65, size = 12, data = data }; // VT_BLOB
            var iid = typeof(IAudioClient).GUID;
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, ref parameters, callback, out operation));
            if (!callback.ready.WaitOne(10000)) throw new TimeoutException("豆包独立采音初始化超时。");
            Marshal.ThrowExceptionForHR(callback.result);
            return (IAudioClient)callback.audio;
        } finally {
            GC.KeepAlive(callback);
            if (operation != null) Marshal.ReleaseComObject(operation);
            if (operation == null) callback.ReleaseParameters();
        }
    }
    public static IntPtr Format() {
        var bytes = new byte[18];
        Buffer.BlockCopy(BitConverter.GetBytes((short)1), 0, bytes, 0, 2);
        Buffer.BlockCopy(BitConverter.GetBytes((short)2), 0, bytes, 2, 2);
        Buffer.BlockCopy(BitConverter.GetBytes(44100), 0, bytes, 4, 4);
        Buffer.BlockCopy(BitConverter.GetBytes(176400), 0, bytes, 8, 4);
        Buffer.BlockCopy(BitConverter.GetBytes((short)4), 0, bytes, 12, 2);
        Buffer.BlockCopy(BitConverter.GetBytes((short)16), 0, bytes, 14, 2);
        var pointer = Marshal.AllocCoTaskMem(bytes.Length); Marshal.Copy(bytes, 0, pointer, bytes.Length); return pointer;
    }
}

[ComVisible(true), Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAgileObject {}
[ComVisible(true), Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateAudioInterfaceCompletionHandler {
    [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation operation);
}
[ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateAudioInterfaceAsyncOperation {
    [PreserveSig] int GetActivateResult(out int result, [MarshalAs(UnmanagedType.IUnknown)] out object audio);
}
