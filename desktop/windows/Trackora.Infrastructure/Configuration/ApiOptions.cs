namespace Trackora.Infrastructure.Configuration;

/// <summary>Where the backend lives. Read from the TRACKORA_API_BASE_URL environment variable.</summary>
public sealed class ApiOptions
{
    public const string EnvironmentVariable = "TRACKORA_API_BASE_URL";
    public const string PolicyUrlVariable = "TRACKORA_MONITORING_POLICY_URL";
    public const string DefaultDevelopmentUrl = "http://localhost:8000";

    public ApiOptions(Uri baseUri, Uri? monitoringPolicyUri = null)
    {
        BaseUri = baseUri;
        MonitoringPolicyUri = monitoringPolicyUri;
    }

    /// <summary>Always ends with "/api/v1/" so relative paths like "auth/login" resolve correctly.</summary>
    public Uri BaseUri { get; }
    public Uri? MonitoringPolicyUri { get; }
    public bool IsSecure => BaseUri.Scheme == Uri.UriSchemeHttps;

    public static ApiOptions FromEnvironment(Func<string, string?>? getVariable = null)
    {
        getVariable ??= Environment.GetEnvironmentVariable;
        var raw = getVariable(EnvironmentVariable);
        if (string.IsNullOrWhiteSpace(raw)) raw = DefaultDevelopmentUrl;
        return Create(raw.Trim(), getVariable(PolicyUrlVariable));
    }

    public static ApiOptions Create(string baseUrl, string? policyUrl = null)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            throw new InvalidOperationException($"{EnvironmentVariable} must be an absolute http(s) URL.");

        // Production traffic must be encrypted. Plain HTTP is only allowed to this computer (development).
        if (uri.Scheme == Uri.UriSchemeHttp && !uri.IsLoopback)
            throw new InvalidOperationException(
                $"{EnvironmentVariable} must use HTTPS. Plain HTTP is only accepted for localhost.");

        var path = uri.AbsolutePath.TrimEnd('/');
        if (!path.EndsWith("/api/v1", StringComparison.OrdinalIgnoreCase)) path += "/api/v1";
        var builder = new UriBuilder(uri) { Path = path + "/", Query = string.Empty, Fragment = string.Empty };

        Uri? policy = null;
        if (!string.IsNullOrWhiteSpace(policyUrl))
        {
            if (!Uri.TryCreate(policyUrl.Trim(), UriKind.Absolute, out policy) ||
                (policy.Scheme != Uri.UriSchemeHttps && !policy.IsLoopback))
                throw new InvalidOperationException($"{PolicyUrlVariable} must be an https URL.");
        }
        return new ApiOptions(builder.Uri, policy);
    }
}
