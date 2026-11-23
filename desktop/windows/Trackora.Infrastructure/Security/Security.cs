using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Trackora.Core.Abstractions;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Security;

/// <summary>
/// Stores only the organization slug, email and rotating refresh token, encrypted with Windows DPAPI
/// (CurrentUser scope): other Windows users and other machines cannot decrypt it. No password is stored.
/// </summary>
public sealed class DpapiTokenStore : ISecureTokenStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Trackora.Desktop.Session.v1");
    private readonly string _path;

    public DpapiTokenStore(string? path = null) =>
        _path = path ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "session.bin");

    public void Save(StoredSession session)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var plain = JsonSerializer.SerializeToUtf8Bytes(session, JsonDefaults.Options);
        var protectedBytes = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
        var temp = _path + ".tmp";
        File.WriteAllBytes(temp, protectedBytes);
        File.Move(temp, _path, overwrite: true);
    }

    public StoredSession? Load()
    {
        if (!File.Exists(_path)) return null;
        try
        {
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(_path), Entropy, DataProtectionScope.CurrentUser);
            return JsonSerializer.Deserialize<StoredSession>(plain, JsonDefaults.Options);
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException or IOException)
        {
            Clear(); // corrupt or from another user/machine: discard
            return null;
        }
    }

    public void Clear()
    {
        try { if (File.Exists(_path)) File.Delete(_path); } catch (IOException) { /* best effort */ }
    }
}

public sealed class InMemoryTokenStore : ISecureTokenStore
{
    private StoredSession? _value;
    public void Save(StoredSession session) => _value = session;
    public StoredSession? Load() => _value;
    public void Clear() => _value = null;
}
