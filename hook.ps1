Add-Type -AssemblyName System.Windows.Forms
$source = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public class EduTimeKeyBlocker {
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;

    [StructLayout(LayoutKind.Sequential)]
    public struct KBDLLHOOKSTRUCT {
        public int vkCode;
        public int scanCode;
        public int flags;
        public int time;
        public IntPtr dwExtraInfo;
    }

    private static LowLevelKeyboardProc _proc = HookCallback;
    private static IntPtr _hookID = IntPtr.Zero;
    public static volatile bool IsLockdown = false;
    public static volatile bool IsLabMode = false;
    private static string _flagPath = Path.Combine(Path.GetTempPath(), "edutime-lockdown.flag");
    private static string _labFlagPath = Path.Combine(Path.GetTempPath(), "edutime-labmode.flag");

    public static void RunHook() {
        // 1. Stdin Listener thread for immediate IPC commands
        var t = new Thread(() => {
            string line;
            while ((line = Console.ReadLine()) != null) {
                line = line.Trim();
                if (line == "LOCKDOWN_ON") IsLockdown = true;
                else if (line == "LOCKDOWN_OFF") IsLockdown = false;
                else if (line == "LABMODE_ON") IsLabMode = true;
                else if (line == "LABMODE_OFF") IsLabMode = false;
            }
        });
        t.IsBackground = true;
        t.Start();

        // 2. Background failsafe flag poller (Runs asynchronously, 0 disk I/O in hook callback)
        var tFlag = new Thread(() => {
            while (true) {
                try {
                    bool flag = File.Exists(_flagPath);
                    if (flag != IsLockdown) {
                        IsLockdown = flag;
                    }
                    bool labFlag = File.Exists(_labFlagPath);
                    if (labFlag != IsLabMode) {
                        IsLabMode = labFlag;
                    }
                } catch {}
                Thread.Sleep(35);
            }
        });
        tFlag.IsBackground = true;
        tFlag.Start();

        // 3. Heartbeat thread (Electron watchdog-u bununla hook-un sağ olduğunu bilir)
        var tBeat = new Thread(() => {
            string beatPath = Path.Combine(Path.GetTempPath(), "edutime-hook.heartbeat");
            while (true) {
                try { File.WriteAllText(beatPath, DateTime.UtcNow.Ticks.ToString()); } catch {}
                Thread.Sleep(500);
            }
        });
        tBeat.IsBackground = true;
        tBeat.Start();

        _hookID = SetHook(_proc);
        if (_hookID == IntPtr.Zero) {
            // HARD-LOCK v3.1 handshake: hook qurulmadı -> Electron-a xəbər ver
            try {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "edutime-hook.error"),
                    "SetWindowsHookEx returned IntPtr.Zero | PID=" + Process.GetCurrentProcess().Id +
                    " | " + DateTime.UtcNow.ToString("o"));
            } catch {}
            Environment.Exit(2); // Electron yenidən qaldıracaq
        }
        // HARD-LOCK v3.1 handshake: hook REAL olaraq quruldu
        try {
            File.WriteAllText(Path.Combine(Path.GetTempPath(), "edutime-hook.ready"),
                "PID=" + Process.GetCurrentProcess().Id + " | " + DateTime.UtcNow.ToString("o"));
        } catch {}
        try {
            Application.Run();
        } finally {
            if (_hookID != IntPtr.Zero) {
                UnhookWindowsHookEx(_hookID);
                _hookID = IntPtr.Zero;
            }
            try { File.Delete(Path.Combine(Path.GetTempPath(), "edutime-hook.ready")); } catch {}
            try { File.Delete(Path.Combine(Path.GetTempPath(), "edutime-hook.heartbeat")); } catch {}
        }
    }

    private static IntPtr SetHook(LowLevelKeyboardProc proc) {
        // HARD-LOCK v3.1: low-level hook üçün hMod MÜTLƏQ IntPtr.Zero olmalıdır.
        // GetModuleHandle(curModule.ModuleName) ilə SetWindowsHookEx uğurlu görünür,
        // amma callback-ə HEÇ BİR hadisə gəlmir (keys=0). Zero ilə hadisələr gəlir.
        return SetWindowsHookEx(WH_KEYBOARD_LL, proc, IntPtr.Zero, 0);
    }

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        try {
        int msg = (int)wParam;
        bool isKeyDown = (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN);
        bool isKeyUp = (msg == WM_KEYUP || msg == WM_SYSKEYUP);
        if (nCode >= 0 && (isKeyDown || isKeyUp)) {
            KBDLLHOOKSTRUCT kbd = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            int vk = kbd.vkCode;

            // 1. FULL EXAM LOCKDOWN (yalnız KEYDOWN/SYSKEYDOWN-da bloklanır)
            //    HARD-LOCK v3.1: normal rejimdə HEÇ BİR düymə bloklanmır.
            //    Win düyməsi bloku da artıq bu şərtin İÇİNDƏDİR.
            if (IsLockdown && isKeyDown) {
                // 1a-0. Tək ESC bloku: labMode (RHCSA vim/nano) xaricində Chromium ESC-i bloklanır
                if (vk == 0x1B && !IsLabMode) return (IntPtr)1;

                // 1a. ABSOLUTE LOCKDOWN: WINDOWS KEY (0x5B and 0x5C)
                // Block instantly (evaluated in < 5 nanoseconds)
                if (vk == 0x5B || vk == 0x5C) {
                    return (IntPtr)1;
                }

                // 1b. Block any key pressed while Win is held down (Win+D, Win+Tab, Win+R, etc.)
                bool isLWin = (GetAsyncKeyState(0x5B) & 0x8000) != 0;
                bool isRWin = (GetAsyncKeyState(0x5C) & 0x8000) != 0;
                if (isLWin || isRWin) {
                    return (IntPtr)1;
                }

                int flags = kbd.flags;
                bool isAlt = (flags & 0x20) != 0 || (GetAsyncKeyState(0x12) & 0x8000) != 0 || (GetAsyncKeyState(0xA4) & 0x8000) != 0 || (GetAsyncKeyState(0xA5) & 0x8000) != 0;
                bool isCtrl = (GetAsyncKeyState(0x11) & 0x8000) != 0;
                bool isShift = (GetAsyncKeyState(0x10) & 0x8000) != 0;

                // Panic PIN shortcut: Ctrl + Shift + K -> ALLOW
                if (isCtrl && isShift && vk == 0x4B) {
                    return CallNextHookEx(_hookID, nCode, wParam, lParam);
                }

                // Block Alt combinations (Alt+Tab, Alt+Esc, Alt+F4, Alt+Space, Alt+Enter)
                if (isAlt) {
                    if (vk == 0x09 || vk == 0x1B || vk == 0x73 || vk == 0x20 || vk == 0x0D) {
                        return (IntPtr)1;
                    }
                    if (((GetAsyncKeyState(0xA4) & 0x8000) != 0 || (GetAsyncKeyState(0xA5) & 0x8000) != 0) && vk != 0x12 && vk != 0xA4 && vk != 0xA5) {
                        return (IntPtr)1;
                    }
                }

                // Block Ctrl combinations (Ctrl+Esc, Ctrl+Shift+Esc, Ctrl+W, Ctrl+N, Ctrl+T, etc.)
                if (isCtrl) {
                    if (vk == 0x1B || vk == 0x09) return (IntPtr)1;   // Ctrl+Esc, Ctrl+Tab
                    if (isShift && vk == 0x1B) return (IntPtr)1;      // Ctrl+Shift+Esc (Task Manager)

                    // In labMode, allow Ctrl+R/W/U so Linux Bash terminal shortcuts work cleanly
                    if (!IsLabMode) {
                        if (vk == 0x4E || vk == 0x54 || vk == 0x57 || vk == 0x52 || vk == 0x4F ||
                            vk == 0x50 || vk == 0x53 || vk == 0x55 || vk == 0x48 || vk == 0x4A ||
                            vk == 0x46) {
                            return (IntPtr)1;
                        }
                    } else {
                        if (vk == 0x4E || vk == 0x54 || vk == 0x4F || vk == 0x50 || vk == 0x53 || vk == 0x48 || vk == 0x4A) {
                            return (IntPtr)1;
                        }
                    }

                    // DevTools: Ctrl+Shift+I, J, C
                    if (isShift && (vk == 0x49 || vk == 0x4A || vk == 0x43)) {
                        return (IntPtr)1;
                    }
                }

                // Block Function Keys F1 - F12
                if (vk >= 0x70 && vk <= 0x7B) {
                    return (IntPtr)1;
                }

                // Block PrintScreen (0x2C), Apps/ContextMenu (0x5D), Sleep (0x5F)
                if (vk == 0x2C || vk == 0x5D || vk == 0x5F) {
                    return (IntPtr)1;
                }

                // Block multimedia & browser keys
                if (vk >= 0xA6 && vk <= 0xB7) {
                    return (IntPtr)1;
                }
            }
        }
        } catch { }
        return CallNextHookEx(_hookID, nCode, wParam, lParam);
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);
}
'@

try {
    Add-Type -TypeDefinition $source -ReferencedAssemblies "System.Windows.Forms" -ErrorAction Stop
} catch {
    try {
        Set-Content -Path (Join-Path $env:TEMP "edutime-hook.error") `
            -Value ("Add-Type failed: " + $_.Exception.Message) -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch {}
    exit 3
}

try {
    [EduTimeKeyBlocker]::RunHook()
} catch {
    try {
        Set-Content -Path (Join-Path $env:TEMP "edutime-hook.error") `
            -Value ("RunHook failed: " + $_.Exception.Message) -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch {}
    exit 4
}
