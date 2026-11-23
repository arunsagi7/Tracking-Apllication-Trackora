namespace Trackora.Core.Models;

public enum ApiErrorKind
{
    Network,          // no connection / DNS / TLS
    Unavailable,      // timeout or 502/503/504
    Unauthorized,     // 401 on a protected call (after refresh failed)
    InvalidCredentials, // 401 on login
    SessionExpired,   // token expired and could not be refreshed
    Forbidden,        // 403
    NotFound,         // 404
    Conflict,         // 409 (e.g. already clocked in)
    Validation,       // 400/422
    RateLimited,      // 429
    Server,           // other 5xx
    Unexpected,
}

/// <summary>Every failure of an API call. <see cref="Message"/> is safe to show to the employee.</summary>
public sealed class ApiException : Exception
{
    public ApiException(ApiErrorKind kind, string message, int? statusCode = null,
        IReadOnlyList<string>? details = null, TimeSpan? retryAfter = null, Exception? inner = null)
        : base(message, inner)
    {
        Kind = kind;
        StatusCode = statusCode;
        Details = details ?? Array.Empty<string>();
        RetryAfter = retryAfter;
    }

    public ApiErrorKind Kind { get; }
    public int? StatusCode { get; }
    public IReadOnlyList<string> Details { get; }
    public TimeSpan? RetryAfter { get; }
}
