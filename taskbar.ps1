param (
    [string]$Action = "show"
)

$source = @"
using System;
using System.Runtime.InteropServices;

public class TaskbarControl {
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public const int SW_HIDE = 0;
    public const int SW_SHOW = 5;

    public static void SetVisible(bool visible) {
        int cmd = visible ? SW_SHOW : SW_HIDE;
        IntPtr tray = FindWindow("Shell_TrayWnd", null);
        if (tray != IntPtr.Zero) ShowWindow(tray, cmd);

        IntPtr secTray = FindWindow("Shell_SecondaryTrayWnd", null);
        if (secTray != IntPtr.Zero) ShowWindow(secTray, cmd);
    }
}
"@

Add-Type -TypeDefinition $source

if ($Action -eq "hide") {
    [TaskbarControl]::SetVisible($false)
    Write-Host "Taskbar hidden"
} else {
    [TaskbarControl]::SetVisible($true)
    Write-Host "Taskbar shown"
}
