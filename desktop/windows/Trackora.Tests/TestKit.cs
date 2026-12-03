using System.Net;
using System.Text;
using Microsoft.Extensions.Logging.Abstractions;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Core.Session;
using Trackora.Infrastructure.Http;
using Trackora.Infrastructure.Security;
using Trackora.Infrastructure.Services;

namespace Trackora.Tests;

public sealed record SeenRequest(HttpMethod Method, string Path, string? Authorization, string Body);

/// <summary>Scripted HTTP server: each call is answered by the responder; every request is recorded.</summary>
public sealed class FakeHandler : HttpMessageHandler
{
    public List<SeenRequest> Seen { get; } = new();
    public Func<SeenRequest, HttpResponseMessage> Responder { get; set; } =
        _ => new HttpResponseMessage(HttpStatusCode.NotFound);

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        var seen = new SeenRequest(request.Method, request.RequestUri!.AbsolutePath,
            request.Headers.Authorization?.ToString(), body);
        Seen.Add(seen);
        return Responder(seen);
    }
}

public sealed class TestKit
{
    public const string Base = "http://localhost:8000/api/v1/";

    public FakeHandler Handler { get; } = new();
    public InMemoryTokenStore Store { get; } = new();
    public SessionState Session { get; } = new();
    public SessionEvents Events { get; } = new();
    public int ExpiredCount { get; private set; }
    public DateTimeOffset Now { get; set; } = new(2026, 11, 4, 9, 0, 0, TimeSpan.Zero);
    public TokenManager Tokens { get; }
    public ApiClient Api { get; }
    public AuthService Auth { get; }

    public TestKit()
    {
        Events.SessionExpired += (_, _) => ExpiredCount++;
        Tokens = new TokenManager(Store, () => Now);
        var http = new HttpClient(Handler) { BaseAddress = new Uri(Base) };
        Api = new ApiClient(http, Tokens, Events, NullLogger<ApiClient>.Instance);
        Auth = new AuthService(Api, Tokens, Store, Session, NullLogger<AuthService>.Instance);
    }

    public static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    public static string TokenJson(string access = "access-1", string refresh = "refresh-1-aaaaaaaaaaaaaaaaaaaa", int expires = 1800) =>
        $$"""{"access_token":"{{access}}","token_type":"bearer","expires_in":{{expires}},"refresh_token":"{{refresh}}","refresh_expires_in":604800}""";

    public static string MeJson(bool withEmployee = true, bool active = true) =>
        $$"""
        {"id":"11111111-1111-1111-1111-111111111111","organization_id":"22222222-2222-2222-2222-222222222222",
         "email":"emp@acme.com","role":"EMPLOYEE","is_active":{{(active ? "true" : "false")}},
         "created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z",
         "organization":{"id":"22222222-2222-2222-2222-222222222222","name":"Acme","slug":"acme"},
         "employee_id":{{(withEmployee ? "\"33333333-3333-3333-3333-333333333333\"" : "null")}},
         "department_id":null}
        """;

    public static string StatusJson(string state = "NOT_CLOCKED_IN", bool ci = true, bool co = false, bool bs = false,
        bool be = false, long work = 0, long brk = 0, bool auto = false) =>
        $$"""
        {"state":"{{state}}","server_time":"2026-11-04T09:00:00Z","timezone":"Asia/Kolkata",
         "attendance_date":"2026-11-04","attendance_status":null,"first_clock_in":null,"last_clock_out":null,
         "today_work_seconds":{{work}},"today_break_seconds":{{brk}},"active_session":null,"active_break":null,
         "auto_clock_in":{{B(auto)}},
         "allowed_actions":{"clock_in":{{B(ci)}},"clock_out":{{B(co)}},"break_start":{{B(bs)}},"break_end":{{B(be)}} } }
        """;

    private static string B(bool v) => v ? "true" : "false";

    /// <summary>Standard happy-path login responder.</summary>
    public void RespondLogin(bool withEmployee = true)
    {
        Handler.Responder = r => r.Path switch
        {
            "/api/v1/auth/login" => Json(HttpStatusCode.OK, TokenJson()),
            "/api/v1/auth/me" => Json(HttpStatusCode.OK, MeJson(withEmployee)),
            "/api/v1/auth/logout" => Json(HttpStatusCode.OK, """{"message":"ok"}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
    }
}
