namespace Trackora.Infrastructure.Configuration;

/// <summary>Where the backend lives. Read from the TRACKORA_API_BASE_URL environment variable.</summary>
public sealed class ApiOptions
{
    public const string EnvironmentVariable = "TRACKORA_API_BASE_URL";
    public const string PolicyUrlVariable = "TRACKORA_MONITORING_POLICY_URL";
    public const string WebAppUrlVariable = "TRACKORA_WEB_APP_URL";
    public const string DefaultDevelopmentUrl = "http://localhost:8000";
    public const string DefaultDevelopmentWebAppUrl = "http://localhost:5173";

    public ApiOptions(Uri baseUri, Uri? monitoringPolicyUri = null, Uri? webAppUri = null)
    {
        BaseUri = baseUri;
        MonitoringPolicyUri = monitoringPolicyUri;
        WebAppUri = webAppUri;
    }

    /// <summary>Always ends with "/api/v1/" so relative paths like "auth/login" resolve correctly.</summary>
    public Uri BaseUri { get; }
    public Uri? MonitoringPolicyUri { get; }

    /// <summary>The web dashboard the employee can open from the app. Read from TRACKORA_WEB_APP_URL;
    /// defaults to the local dev server only when the API is also on this computer.</summary>
    public Uri? WebAppUri { get; }

    public bool IsSecure => BaseUri.Scheme == Uri.UriSchemeHttps;

    public static ApiOptions FromEnvironment(Func<string, string?>? getVariable = null)
    {
        getVariable ??= Environment.GetEnvironmentVariable;
        var raw = getVariable(EnvironmentVariable);
        if (string.IsNullOrWhiteSpace(raw)) raw = DefaultDevelopmentUrl;
        return Create(raw.Trim(), getVariable(PolicyUrlVariable), getVariable(WebAppUrlVariable));
    }

    public static ApiOptions Create(string baseUrl, string? policyUrl = null, string? webAppUrl = null)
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

        var webApp = ResolveWebApp(webAppUrl, uri.IsLoopback);
        return new ApiOptions(builder.Uri, policy, webApp);
    }

    private static Uri? ResolveWebApp(string? webAppUrl, bool apiIsLoopback)
    {
        if (string.IsNullOrWhiteSpace(webAppUrl))
        {
            // No explicit web URL: only assume the local dev server when the API is also on this computer.
            return apiIsLoopback && Uri.TryCreate(DefaultDevelopmentWebAppUrl, UriKind.Absolute, out var dev) ? dev : null;
        }

        if (!Uri.TryCreate(webAppUrl.Trim(), UriKind.Absolute, out var web) ||
            (web.Scheme != Uri.UriSchemeHttps && web.Scheme != Uri.UriSchemeHttp))
            throw new InvalidOperationException($"{WebAppUrlVariable} must be an absolute http(s) URL.");

        // Same rule as the API: only localhost may use plain HTTP.
        if (web.Scheme == Uri.UriSchemeHttp && !web.IsLoopback)
            throw new InvalidOperationException(
                $"{WebAppUrlVariable} must use HTTPS. Plain HTTP is only accepted for localhost.");

        return web;
    }
}
