using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;

public static class WindowsPresence {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    const string Store = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";

    static bool Active(RegistryKey key) {
        object stop = key.GetValue("LastUsedTimeStop");
        object start = key.GetValue("LastUsedTimeStart");
        return stop is long && (long)stop == 0 && start is long && (long)start != 0;
    }

    static bool Running(string name) {
        string path = name.Replace('#', '\\');
        try {
            foreach (Process process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path))) {
                try {
                    if (string.Equals(process.MainModule.FileName, path, StringComparison.OrdinalIgnoreCase)) return true;
                } catch { return true; }
                finally { process.Dispose(); }
            }
        } catch { return true; }
        return false;
    }

    static bool Excluded(string name, string[] own) {
        string path = name.Replace('#', '\\');
        foreach (string directory in own) {
            if (path.StartsWith(directory, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    static bool Scan(RegistryKey root, string[] own) {
        if (root == null) return false;
        foreach (string name in root.GetSubKeyNames()) {
            using (RegistryKey key = root.OpenSubKey(name)) {
                if (key == null) continue;
                if (name == "NonPackaged") {
                    foreach (string app in key.GetSubKeyNames()) {
                        if (Excluded(app, own)) continue;
                        using (RegistryKey entry = key.OpenSubKey(app)) {
                            if (entry != null && Active(entry) && Running(app)) return true;
                        }
                    }
                } else if (Active(key)) return true;
            }
        }
        return false;
    }

    static string Front() {
        try {
            uint id;
            GetWindowThreadProcessId(GetForegroundWindow(), out id);
            return id == 0 ? "" : Process.GetProcessById((int)id).ProcessName;
        } catch { return ""; }
    }

    static string Quote(string text) {
        return "\"" + text.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    }

    public static int Main(string[] args) {
        string[] own = Array.ConvertAll(Array.FindAll(args, arg => arg.Length > 0),
            arg => Path.GetFullPath(arg).TrimEnd('\\') + "\\");
        bool busy = false;
        try {
            using (RegistryKey user = Registry.CurrentUser.OpenSubKey(Store)) busy = Scan(user, own);
        } catch { }
        string front = Front();
        Console.Out.Write("{\"microphoneInUse\":" + (busy ? "true" : "false") + ",\"microphoneExact\":false,\"frontApp\":"
            + Quote(front) + ",\"frontName\":" + Quote(front) + "}\n");
        return 0;
    }
}
