using System.Security.Cryptography;
using System.Text;

namespace Trackora.Core.Recording;

public static class RecordingCrypto
{
    public const int NonceBytes = 12, TagBytes = 16, Overhead = NonceBytes + TagBytes;

    /// <summary>nonce + AES-256-GCM(video) + tag, bound to the object's name. The server opens exactly this layout.</summary>
    public static byte[] Seal(byte[] video, string keyBase64, string objectKey)
    {
        var result = new byte[video.Length + Overhead];
        RandomNumberGenerator.Fill(result.AsSpan(0, NonceBytes));
        using var aes = new AesGcm(Convert.FromBase64String(keyBase64), TagBytes);
        aes.Encrypt(result.AsSpan(0, NonceBytes), video, result.AsSpan(NonceBytes, video.Length),
            result.AsSpan(NonceBytes + video.Length, TagBytes), Encoding.UTF8.GetBytes(objectKey));
        return result;
    }
}
