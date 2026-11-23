using System.Net;
using System.Text.Json;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Infrastructure.Http;
using Trackora.Infrastructure.Security;
using Trackora.Infrastructure.Services;
using Microsoft.Extensions.Logging.Abstractions;

namespace Trackora.Tests;

public class AuthServiceTests
{
    [Fact]
    public async Task Login_Succeeds_StoresSessionAndSendsSlugEmailPassword()
    {
        var k = new TestKit();
        k.RespondLogin();
        var user = await k.Auth.LoginAsync("Acme", " emp@acme.com ", "pw-123", keepSignedIn: true);

        Assert.Equal("emp@acme.com", user.Email);
        Assert.True(k.Session.IsAuthenticated);
        var login = k.Handler.Seen[0];
        Assert.Equal("/api/v1/auth/login", login.Path);
        using var body = JsonDocument.Parse(login.Body);
        Assert.Equal("acme", body.RootElement.GetProperty("organization_slug").GetString());
        Assert.Equal("emp@acme.com", body.RootElement.GetProperty("email").GetString());
        Assert.Equal("pw-123", body.RootElement.GetProperty("password").GetString());
        Assert.Null(login.Authorization);                       // login is anonymous
        Assert.Equal("Bearer access-1", k.Handler.Seen[1].Authorization); // /auth/me is authenticated
    }

    [Fact]
    public async Task Login_KeepSignedIn_StoresOnlyRefreshToken_NotPassword()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw-123", true);
        var stored = k.Store.Load();
        Assert.NotNull(stored);
        Assert.Equal("refresh-1-aaaaaaaaaaaaaaaaaaaa", stored!.RefreshToken);
        Assert.DoesNotContain("pw-123", JsonSerializer.Serialize(stored));
    }

    [Fact]
    public async Task Login_WithoutKeepSignedIn_StoresNothing()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw-123", false);
        Assert.Null(k.Store.Load());
    }

    [Fact]
    public async Task Login_InvalidCredentials_IsRejected_AndNothingIsKept()
    {
        var k = new TestKit();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"unauthorized","message":"nope"}}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() => k.Auth.LoginAsync("acme", "emp@acme.com", "bad", true));
        Assert.Equal(ApiErrorKind.InvalidCredentials, ex.Kind);
        Assert.False(k.Session.IsAuthenticated);
        Assert.False(k.Tokens.HasSession);
        Assert.Null(k.Store.Load());
        Assert.Single(k.Handler.Seen); // no refresh attempt on a failed login
    }

    [Fact]
    public async Task Login_BadInput_NeverCallsServer()
    {
        var k = new TestKit();
        await Assert.ThrowsAsync<ApiException>(() => k.Auth.LoginAsync("", "nope", "", false));
        Assert.Empty(k.Handler.Seen);
    }

    [Fact]
    public async Task Login_AccountWithoutEmployeeProfile_IsRefusedAndRevoked()
    {
        var k = new TestKit();
        k.RespondLogin(withEmployee: false);
        var ex = await Assert.ThrowsAsync<ApiException>(() => k.Auth.LoginAsync("acme", "admin@acme.com", "pw", true));
        Assert.Equal(ApiErrorKind.Forbidden, ex.Kind);
        Assert.False(k.Session.IsAuthenticated);
        Assert.False(k.Tokens.HasSession);
        Assert.Null(k.Store.Load());
        Assert.Contains(k.Handler.Seen, r => r.Path.EndsWith("/auth/logout")); // server session revoked
    }

    [Fact]
    public async Task Login_Lockout429_ReportsRetryTime()
    {
        var k = new TestKit();
        k.Handler.Responder = _ =>
        {
            var r = TestKit.Json((HttpStatusCode)429, """{"error":{"code":"too_many_requests","message":"locked"}}""");
            r.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromMinutes(10));
            return r;
        };
        var ex = await Assert.ThrowsAsync<ApiException>(() => k.Auth.LoginAsync("acme", "emp@acme.com", "x", false));
        Assert.Equal(ApiErrorKind.RateLimited, ex.Kind);
        Assert.Contains("10 minute", ex.Message);
    }

    [Fact]
    public async Task Logout_RevokesOnServer_AndWipesEverything()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw", true);
        await k.Auth.LogoutAsync();

        var logout = k.Handler.Seen.Last();
        Assert.Equal("/api/v1/auth/logout", logout.Path);
        Assert.Contains("refresh_token", logout.Body);
        Assert.False(k.Session.IsAuthenticated);
        Assert.False(k.Tokens.HasSession);
        Assert.Null(k.Store.Load());
    }

    [Fact]
    public async Task Logout_WhenServerUnreachable_StillWipesLocalCredentials()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw", true);
        k.Handler.Responder = _ => throw new HttpRequestException("offline");
        await k.Auth.LogoutAsync();
        Assert.False(k.Tokens.HasSession);
        Assert.Null(k.Store.Load());
    }

    [Fact]
    public async Task Restore_WithNoStoredSession_ReturnsNull()
    {
        var k = new TestKit();
        Assert.Null(await k.Auth.TryRestoreAsync());
        Assert.Empty(k.Handler.Seen);
    }

    [Fact]
    public async Task Restore_UsesRefreshToken_AndStoresTheRotatedOne()
    {
        var k = new TestKit();
        k.Store.Save(new StoredSession("acme", "emp@acme.com", "old-refresh-aaaaaaaaaaaaaaaaaa"));
        k.Handler.Responder = r => r.Path switch
        {
            "/api/v1/auth/refresh" => TestKit.Json(HttpStatusCode.OK, TestKit.TokenJson("access-2", "new-refresh-bbbbbbbbbbbbbbbbbb")),
            "/api/v1/auth/me" => TestKit.Json(HttpStatusCode.OK, TestKit.MeJson()),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var user = await k.Auth.TryRestoreAsync();
        Assert.NotNull(user);
        Assert.Equal("new-refresh-bbbbbbbbbbbbbbbbbb", k.Store.Load()!.RefreshToken);
        Assert.Contains("old-refresh-aaaaaaaaaaaaaaaaaa", k.Handler.Seen[0].Body);
    }

    [Fact]
    public async Task Restore_RejectedRefreshToken_ClearsStore()
    {
        var k = new TestKit();
        k.Store.Save(new StoredSession("acme", "emp@acme.com", "old-refresh-aaaaaaaaaaaaaaaaaa"));
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"unauthorized","message":"x"}}""");
        Assert.Null(await k.Auth.TryRestoreAsync());
        Assert.Null(k.Store.Load());
    }

    [Fact]
    public async Task Restore_ServerDown_KeepsStoredSessionForNextStart()
    {
        var k = new TestKit();
        k.Store.Save(new StoredSession("acme", "emp@acme.com", "old-refresh-aaaaaaaaaaaaaaaaaa"));
        k.Handler.Responder = _ => throw new HttpRequestException("offline");
        Assert.Null(await k.Auth.TryRestoreAsync());
        Assert.NotNull(k.Store.Load());
    }
}

public class ApiClientTests
{
    private static async Task<TestKit> SignedIn()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw", true);
        k.Handler.Seen.Clear();
        return k;
    }

    [Fact]
    public async Task ExpiredAccessToken_IsRefreshedOnce_AndRequestRetried()
    {
        var k = await SignedIn();
        var first = true;
        k.Handler.Responder = r =>
        {
            if (r.Path.EndsWith("/auth/refresh"))
                return TestKit.Json(HttpStatusCode.OK, TestKit.TokenJson("access-2", "refresh-2-bbbbbbbbbbbbbbbbbbbb"));
            if (r.Authorization == "Bearer access-1" && first)
            {
                first = false;
                return TestKit.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"unauthorized","message":"expired"}}""");
            }
            return TestKit.Json(HttpStatusCode.OK, TestKit.StatusJson());
        };

        var status = await new SessionStatusService(k.Api, k.Session).GetMyStatusAsync();

        Assert.Equal(WorkState.NotClockedIn, status.State);
        Assert.Equal(3, k.Handler.Seen.Count); // 401, refresh, retry
        Assert.Equal("Bearer access-2", k.Handler.Seen[2].Authorization);
        Assert.Equal("refresh-2-bbbbbbbbbbbbbbbbbbbb", k.Store.Load()!.RefreshToken); // rotation persisted
        Assert.Equal(0, k.ExpiredCount);
    }

    [Fact]
    public async Task NearExpiryToken_IsRefreshedBeforeTheCall()
    {
        var k = await SignedIn();
        k.Now = k.Now.AddSeconds(1790); // 10 s left of 1800 s
        k.Handler.Responder = r => r.Path.EndsWith("/auth/refresh")
            ? TestKit.Json(HttpStatusCode.OK, TestKit.TokenJson("access-2", "refresh-2-bbbbbbbbbbbbbbbbbbbb"))
            : TestKit.Json(HttpStatusCode.OK, TestKit.StatusJson());
        await new SessionStatusService(k.Api, k.Session).GetMyStatusAsync();
        Assert.EndsWith("/auth/refresh", k.Handler.Seen[0].Path);
        Assert.Equal("Bearer access-2", k.Handler.Seen[1].Authorization);
    }

    [Fact]
    public async Task RefreshFailure_ExpiresSession_RaisesEvent_AndClearsTokens()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"unauthorized","message":"x"}}""");

        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());

        Assert.Equal(ApiErrorKind.SessionExpired, ex.Kind);
        Assert.Equal(1, k.ExpiredCount);
        Assert.False(k.Tokens.HasSession);
    }

    [Fact]
    public async Task ProtectedCall_WithoutSession_IsRejectedWithoutNetwork()
    {
        var k = new TestKit();
        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());
        Assert.Equal(ApiErrorKind.SessionExpired, ex.Kind);
        Assert.Empty(k.Handler.Seen);
    }

    [Fact]
    public async Task Forbidden403_IsReportedAsForbidden_NotRetried()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.Forbidden, """{"error":{"code":"forbidden","message":"Not allowed"}}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());
        Assert.Equal(ApiErrorKind.Forbidden, ex.Kind);
        Assert.Equal("Not allowed", ex.Message);
        Assert.Single(k.Handler.Seen);
    }

    [Fact]
    public async Task NetworkFailure_IsTranslated_AndKeepsTheSession()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => throw new HttpRequestException("no route");
        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());
        Assert.Equal(ApiErrorKind.Network, ex.Kind);
        Assert.True(k.Tokens.HasSession);
    }

    [Theory]
    [InlineData(503, ApiErrorKind.Unavailable)]
    [InlineData(502, ApiErrorKind.Unavailable)]
    [InlineData(500, ApiErrorKind.Server)]
    public async Task ServerErrors_AreMapped(int code, ApiErrorKind kind)
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json((HttpStatusCode)code, """{"error":{"code":"internal_error","message":"stack trace here"}}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());
        Assert.Equal(kind, ex.Kind);
        Assert.DoesNotContain("stack trace", ex.Message); // internals are never shown to the employee
    }

    [Fact]
    public async Task ValidationError422_ExposesFieldDetails()
    {
        var k = new TestKit();
        k.Handler.Responder = _ => TestKit.Json((HttpStatusCode)422,
            """{"error":{"code":"validation_error","message":"Request validation failed","details":[{"field":"body.email","message":"bad email"}]}}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() =>
            k.Api.SendAsync<TokenResponse>(HttpMethod.Post, "auth/login", new { x = 1 }, authenticated: false));
        Assert.Equal(ApiErrorKind.Validation, ex.Kind);
        Assert.Contains("body.email: bad email", ex.Details);
    }

    [Fact]
    public async Task UnreadableBody_BecomesUnexpected()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.OK, "<html>proxy page</html>");
        var ex = await Assert.ThrowsAsync<ApiException>(() => new SessionStatusService(k.Api, k.Session).GetMyStatusAsync());
        Assert.Equal(ApiErrorKind.Unexpected, ex.Kind);
    }
}

public class AttendanceIntegrationTests
{
    private static async Task<TestKit> SignedIn()
    {
        var k = new TestKit();
        k.RespondLogin();
        await k.Auth.LoginAsync("acme", "emp@acme.com", "pw", false);
        k.Handler.Seen.Clear();
        return k;
    }

    [Theory]
    [InlineData(AttendanceAction.ClockIn, "/api/v1/attendance/clock-in")]
    [InlineData(AttendanceAction.ClockOut, "/api/v1/attendance/clock-out")]
    [InlineData(AttendanceAction.BreakStart, "/api/v1/attendance/break-start")]
    [InlineData(AttendanceAction.BreakEnd, "/api/v1/attendance/break-end")]
    public async Task Action_PostsToTheRealEndpoint_WithoutIdentityOrTime(AttendanceAction action, string path)
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.OK, TestKit.StatusJson("WORKING", false, true, true, false, 10));
        var svc = new AttendanceService(k.Api, k.Session, NullLogger<AttendanceService>.Instance);

        var status = await svc.ExecuteAsync(action);

        var req = k.Handler.Seen.Single();
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal(path, req.Path);
        Assert.Equal(string.Empty, req.Body); // no employee id, no timestamp: the server decides
        Assert.StartsWith("Bearer ", req.Authorization);
        Assert.Equal(status, k.Session.Status); // server response is the source of truth
    }

    [Fact]
    public async Task Conflict409_SurfacesServerMessage()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.Conflict, """{"error":{"code":"conflict","message":"You are already clocked in"}}""");
        var svc = new AttendanceService(k.Api, k.Session, NullLogger<AttendanceService>.Instance);
        var ex = await Assert.ThrowsAsync<ApiException>(() => svc.ExecuteAsync(AttendanceAction.ClockIn));
        Assert.Equal(ApiErrorKind.Conflict, ex.Kind);
        Assert.Equal("You are already clocked in", ex.Message);
        Assert.Null(k.Session.Status);
    }

    [Fact]
    public async Task MyStatus_ParsesTheBackendContract()
    {
        var k = await SignedIn();
        const string json = """
        {"state":"ON_BREAK","server_time":"2026-11-04T09:00:00+00:00","timezone":"Asia/Kolkata",
         "attendance_date":"2026-11-04","attendance_status":"PRESENT","first_clock_in":"2026-11-04T03:30:00Z",
         "last_clock_out":null,"today_work_seconds":3600,"today_break_seconds":300,
         "active_session":{"id":"44444444-4444-4444-4444-444444444444","clock_in_at":"2026-11-04T03:30:00Z","work_seconds":3600,"break_seconds":300},
         "active_break":{"id":"55555555-5555-5555-5555-555555555555","break_start_at":"2026-11-04T08:55:00Z","seconds":300},
         "allowed_actions":{"clock_in":false,"clock_out":false,"break_start":false,"break_end":true}}
        """;
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.OK, json);
        var s = await new SessionStatusService(k.Api, k.Session).GetMyStatusAsync();
        Assert.Equal(WorkState.OnBreak, s.State);
        Assert.Equal("PRESENT", s.AttendanceStatus);
        Assert.Equal(3600, s.TodayWorkSeconds);
        Assert.Equal(300, s.ActiveBreak!.Seconds);
        Assert.True(s.AllowedActions.BreakEnd);
        Assert.Equal(new DateOnly(2026, 11, 4), s.AttendanceDate);
    }

    [Fact]
    public async Task EmployeeProfile_ParsesNameCodeAndDepartment()
    {
        var k = await SignedIn();
        k.Handler.Responder = _ => TestKit.Json(HttpStatusCode.OK, """
        {"id":"33333333-3333-3333-3333-333333333333","organization_id":"22222222-2222-2222-2222-222222222222",
         "user_id":"11111111-1111-1111-1111-111111111111","department_id":"66666666-6666-6666-6666-666666666666",
         "employee_code":"EMP-007","first_name":"Asha","last_name":"Rao","designation":"Engineer",
         "phone":null,"date_of_joining":"2026-01-05","employment_status":"ACTIVE",
         "created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z",
         "user":{"id":"11111111-1111-1111-1111-111111111111"},
         "department":{"id":"66666666-6666-6666-6666-666666666666","organization_id":"22222222-2222-2222-2222-222222222222","name":"Engineering","description":null,"created_at":"2026-01-01T00:00:00Z","employee_count":4}}
        """);
        var p = await new EmployeeProfileService(k.Api, k.Session).GetMyProfileAsync();
        Assert.Equal("Asha Rao", p.FullName);
        Assert.Equal("EMP-007", p.EmployeeCode);
        Assert.Equal("Engineering", p.Department!.Name);
        Assert.Equal("/api/v1/employees/me", k.Handler.Seen.Last().Path);
    }
}

public class TokenStoreTests
{
    [Fact]
    public void Dpapi_RoundTrips_AndFileDoesNotContainTheToken()
    {
        if (!OperatingSystem.IsWindows()) return; // DPAPI exists only on Windows
        var path = Path.Combine(Path.GetTempPath(), $"trackora-test-{Guid.NewGuid():N}.bin");
        try
        {
            var store = new DpapiTokenStore(path);
            store.Save(new StoredSession("acme", "emp@acme.com", "super-secret-refresh-token-value"));
            Assert.DoesNotContain("super-secret-refresh-token-value", File.ReadAllText(path));
            Assert.Equal("super-secret-refresh-token-value", store.Load()!.RefreshToken);
            store.Clear();
            Assert.Null(store.Load());
        }
        finally { if (File.Exists(path)) File.Delete(path); }
    }

    [Fact]
    public void Dpapi_CorruptFile_IsDiscarded()
    {
        if (!OperatingSystem.IsWindows()) return;
        var path = Path.Combine(Path.GetTempPath(), $"trackora-test-{Guid.NewGuid():N}.bin");
        File.WriteAllBytes(path, new byte[] { 1, 2, 3, 4 });
        var store = new DpapiTokenStore(path);
        Assert.Null(store.Load());
        Assert.False(File.Exists(path));
    }
}
