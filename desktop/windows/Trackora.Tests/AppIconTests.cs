using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Session;

namespace Trackora.Tests;

internal sealed class FakeIconProvider : IAppIconProvider
{
    public Dictionary<long, AppIconData?> Icons { get; } = new();
    public List<long> Asked { get; } = new();
    public AppIconData? GetIcon(long processId)
    {
        Asked.Add(processId);
        return Icons.TryGetValue(processId, out var icon) ? icon : null;
    }
}

internal sealed class FakeIconApi : IAppIconApi
{
    public List<string> Known { get; } = new();
    public Exception? Fail { get; set; }
    public int KnownCalls { get; private set; }
    public List<AppIconUploadDto> Uploads { get; } = new();
    public Task<KnownAppIconsDto> GetKnownAppIconsAsync(CancellationToken ct = default)
    {
        KnownCalls++;
        if (Fail is not null) throw Fail;
        return Task.FromResult(new KnownAppIconsDto(Known.ToList()));
    }
    public Task<AppIconResultDto> UploadAppIconsAsync(AppIconUploadDto request, CancellationToken ct = default)
    {
        if (Fail is not null) throw Fail;
        Uploads.Add(request);
        return Task.FromResult(new AppIconResultDto(request.Icons.Count, 0, new()));
    }
}

public class AppIconTests
{
    private static readonly byte[] Png = { 0x89, 0x50, 0x4E, 0x47, 1, 2, 3 };
    private readonly FakeIconProvider _icons = new();
    private readonly FakeIconApi _api = new();
    private AppIconSync Make() => new(_icons, _api);

    [Fact]
    public async Task Each_application_is_sent_once_with_its_icon_and_product_name()
    {
        var sync = Make();
        _icons.Icons[10] = new AppIconData("Google Chrome", Png);
        sync.Notice(new ForegroundApp(10, "chrome"));
        sync.Notice(new ForegroundApp(10, "chrome"));
        await sync.FlushAsync();
        sync.Notice(new ForegroundApp(11, "chrome"));             // seen again later: already sent
        await sync.FlushAsync();
        Assert.Equal(1, _api.Uploads.Count);
        var sent = _api.Uploads[0].Icons.Single();
        Assert.Equal("chrome", sent.AppName);
        Assert.Equal("Google Chrome", sent.DisplayName);
        Assert.Equal(Convert.ToBase64String(Png), sent.PngBase64);
        Assert.Equal(0, sync.Pending);
    }

    [Fact]
    public async Task Applications_the_server_already_has_are_not_read_or_sent()
    {
        var sync = Make();
        _api.Known.Add("chrome");
        _icons.Icons[10] = new AppIconData("Google Chrome", Png);
        _icons.Icons[20] = new AppIconData("Visual Studio Code", Png);
        sync.Notice(new ForegroundApp(10, "Chrome"));
        sync.Notice(new ForegroundApp(20, "Code"));
        await sync.FlushAsync();
        Assert.DoesNotContain(10L, _icons.Asked);
        Assert.Equal(new[] { "Code" }, _api.Uploads.Single().Icons.Select(i => i.AppName));
    }

    [Fact]
    public async Task Offline_upload_is_retried_on_the_next_flush()
    {
        var sync = Make();
        _icons.Icons[10] = new AppIconData(null, Png);
        sync.Notice(new ForegroundApp(10, "chrome"));
        _api.Fail = new ApiException(ApiErrorKind.Network, "offline");
        await sync.FlushAsync();
        Assert.Equal(1, sync.Pending);
        _api.Fail = null;
        await sync.FlushAsync();
        Assert.Equal(1, _api.Uploads.Count);
        Assert.Equal(0, sync.Pending);
    }

    [Fact]
    public async Task An_unreadable_program_is_given_up_after_a_few_tries_and_oversized_icons_are_never_sent()
    {
        var sync = Make();
        _icons.Icons[30] = new AppIconData("Huge", new byte[AppIconSync.MaxPngBytes + 1]);
        sync.Notice(new ForegroundApp(5, "locked"));               // no icon available (e.g. access denied)
        sync.Notice(new ForegroundApp(30, "huge"));
        for (var i = 0; i < AppIconSync.MaxAttempts; i++) await sync.FlushAsync();
        Assert.Empty(_api.Uploads);
        Assert.Equal(0, sync.Pending);
    }

    [Fact]
    public async Task Sign_out_forgets_everything_and_the_next_user_reloads_what_the_server_has()
    {
        var sync = Make();
        _icons.Icons[10] = new AppIconData(null, Png);
        sync.Notice(new ForegroundApp(10, "chrome"));
        await sync.FlushAsync();
        sync.Reset();
        sync.Notice(new ForegroundApp(10, "chrome"));
        await sync.FlushAsync();
        Assert.Equal(2, _api.KnownCalls);
        Assert.Equal(2, _api.Uploads.Count);
    }

    [Fact]
    public async Task Icons_are_only_collected_while_the_tracker_records()
    {
        var clock = new FakeClock();
        var fg = new FakeForeground { Current = new ForegroundApp(10, "chrome") };
        var queue = new InMemoryActivityQueue();
        var activity = new FakeActivityApi();
        var session = new SessionState();
        var tracker = new ActivityTracker(fg, new FakeIdle(), clock, queue);
        var sync = Make();
        _icons.Icons[10] = new AppIconData("Google Chrome", Png);
        var co = new TrackingCoordinator(session, activity, tracker, new ActivityUploader(queue, activity, clock), clock, icons: sync);

        co.Tick(); clock.Advance(5); co.Tick();                      // signed out: nothing recorded, nothing noticed
        Assert.Equal(0, sync.Pending);

        var emp = Guid.NewGuid();
        session.SignedIn(new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), "a@b.c", "EMPLOYEE", true,
            new OrganizationSummary(Guid.NewGuid(), "Org", "org"), emp, null));
        activity.Status = new TrackingStatusDto(true, "OK", "v3", true, Guid.NewGuid(), clock.UtcNow);
        await co.RefreshAsync();
        co.Tick();
        Assert.Equal(1, sync.Pending);
        await co.FlushAsync(force: true);
        Assert.Equal("chrome", _api.Uploads.Single().Icons.Single().AppName);

        fg.Current = new ForegroundApp(20, "code");
        session.Clear();                                              // sign-out stops recording and forgets
        co.Tick();
        Assert.Equal(0, sync.Pending);
    }
}
