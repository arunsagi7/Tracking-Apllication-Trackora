namespace Trackora.Core.Models;

/// <summary>Server-reported work state (backend enum WorkState, serialized as NOT_CLOCKED_IN, ...).</summary>
public enum WorkState { NotClockedIn, Working, OnBreak, ClockedOut }

public sealed record LoginRequest(string Email, string Password, string OrganizationSlug);

public sealed record RefreshRequest(string RefreshToken);

/// <summary>POST /auth/sso-handoff response: a one-time code to open the web dashboard signed in.</summary>
public sealed record SsoHandoffResponse(string Code, int ExpiresIn);

public sealed record LogoutRequest(string? RefreshToken);

/// <summary>POST /auth/login and /auth/refresh response.</summary>
public sealed record TokenResponse(
    string AccessToken, string TokenType, int ExpiresIn, string RefreshToken, int RefreshExpiresIn);

public sealed record OrganizationSummary(Guid Id, string Name, string Slug);

/// <summary>GET /auth/me response.</summary>
public sealed record CurrentUser(
    Guid Id, Guid OrganizationId, string Email, string Role, bool IsActive,
    OrganizationSummary Organization, Guid? EmployeeId, Guid? DepartmentId);

public sealed record DepartmentInfo(Guid Id, string Name);

/// <summary>GET /employees/me response (fields the desktop app needs).</summary>
public sealed record EmployeeProfile(
    Guid Id, Guid UserId, Guid? DepartmentId, string EmployeeCode, string FirstName, string? LastName,
    string? Designation, string EmploymentStatus, DepartmentInfo? Department)
{
    public string FullName => string.IsNullOrWhiteSpace(LastName) ? FirstName : $"{FirstName} {LastName}";
}

public sealed record AllowedActions(bool ClockIn, bool ClockOut, bool BreakStart, bool BreakEnd);

public sealed record ActiveSession(Guid Id, DateTimeOffset ClockInAt, long WorkSeconds, long BreakSeconds);

public sealed record ActiveBreak(Guid Id, DateTimeOffset BreakStartAt, long Seconds);

/// <summary>Response of GET /attendance/my-status and of every clock/break action.</summary>
public sealed record MyStatus(
    WorkState State, DateTimeOffset ServerTime, string Timezone, DateOnly? AttendanceDate,
    string? AttendanceStatus, DateTimeOffset? FirstClockIn, DateTimeOffset? LastClockOut,
    long TodayWorkSeconds, long TodayBreakSeconds, ActiveSession? ActiveSession, ActiveBreak? ActiveBreak,
    AllowedActions AllowedActions,
    // Org-wide automatic clock-in (maps from backend auto_clock_in). Optional for back-compat; the
    // server always sends it. The desktop only acts on it while State == NotClockedIn.
    bool AutoClockIn = false,
    // Automatic mode only (maps from backend auto_clocked_out): the last session today was closed by the
    // server because the desktop went offline (laptop off / asleep / no network), NOT a manual clock-out.
    // When true the desktop may auto clock-in again on the same day, excluding the offline gap.
    bool AutoClockedOut = false);

public enum AttendanceAction { ClockIn, ClockOut, BreakStart, BreakEnd }
