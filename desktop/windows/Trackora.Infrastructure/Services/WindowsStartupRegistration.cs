using Microsoft.Win32;
using Trackora.Core.Abstractions;

namespace Trackora.Infrastructure.Services;

/// <summary>
/// Launch at Windows sign-in through the per-user Run key (HKCU, no admin rights). Opens Trackora on
/// startup so the employee can enter attendance immediately; it does not clock in by itself unless the
/// organization has enabled automatic clock-in (a server-controlled setting).
/// </summary>
public sealed class WindowsStartupRegistration : IStartupRegistration
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string ValueName = "Trackora";
    private readonly string _command;

    public WindowsStartupRegistration(string executablePath) => _command = $"\"{executablePath}\"";

    public bool IsEnabled
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey, writable: false);
            return key?.GetValue(ValueName) is string;
        }
    }

    public void SetEnabled(bool enabled)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey, writable: true);
        if (enabled) key.SetValue(ValueName, _command, RegistryValueKind.String);
        else key.DeleteValue(ValueName, throwOnMissingValue: false);
    }
}
